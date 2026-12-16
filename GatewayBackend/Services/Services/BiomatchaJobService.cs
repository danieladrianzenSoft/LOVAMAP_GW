using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Data;
using Data.Models;
using Infrastructure.DTOs;
using Infrastructure.IHelpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Repositories.IRepositories;
using Services.IServices;

namespace Services.Services
{
	public class BiomatchaJobService : IBiomatchaJobService
	{
		private readonly ICoreApiClient _core;
		private readonly ILovamapCoreJobRepository _jobs;
		private readonly DataContext _context;
		private readonly ILogger<BiomatchaJobService> _logger;

		public BiomatchaJobService(ICoreApiClient core, ILovamapCoreJobRepository jobs, DataContext context,
			ILogger<BiomatchaJobService> logger)
		{
			_core = core;
			_jobs = jobs;
			_context = context;
			_logger = logger;
		}

		public async Task<BiomatchaSubmitResult> SubmitAsync(BiomatchaJobSubmissionDto dto, string userId)
		{
			if (dto.SubmissionId is { } known && await FindSubmittedAsync(known, userId) is { } earlier) return earlier;

			var fields = new Dictionary<string, string>
			{
				["objectName"] = dto.ObjectName,
				["diameterUm"] = dto.DiameterUm,
				["dx"] = dto.Dx,
				["dz"] = dto.Dz,
				["fluorescentLabel"] = dto.FluorescentLabel,
				["resolution"] = dto.Resolution,
			};

			// Saved before sending, so the job is known whatever happens next. The poller looks for it from now on.
			var job = new Job
			{
				Id = dto.SubmissionId ?? Guid.NewGuid(),
				JobType = JobType.ParticleSegmentation,
				SegmentationMethod = SegmentationMethods.Biomatcha,
				SegmentationParams = JsonSerializer.SerializeToDocument(fields),
				InputFileName = Path.GetFileName(dto.TifFile.FileName),
				CreatorId = userId,
				SubmittedAt = DateTime.UtcNow,
				Status = JobStatus.Pending,
			};
			_jobs.Add(job);
			try
			{
				await _context.SaveChangesAsync();
			}
			catch (DbUpdateException) when (dto.SubmissionId is not null)
			{
				// The same submission arrived twice at the same time, and the other one was faster
				_context.ChangeTracker.Clear();
				if (await FindSubmittedAsync(job.Id, userId) is { } other) return other;
				throw;
			}

			using var form = new MultipartFormDataContent();
			var file = new StreamContent(dto.TifFile.OpenReadStream());
			file.Headers.ContentType = new MediaTypeHeaderValue("image/tiff");
			form.Add(file, "file", job.InputFileName);
			form.Add(new StringContent(job.Id.ToString()), "jobId");
			form.Add(new StringContent("ParticleSegmentation"), "jobType");
			form.Add(new StringContent(SegmentationMethods.Biomatcha), "segmentationMethod");
			form.Add(new StringContent(userId), "endUserId"); // whose GPU quota is used
			foreach (var (name, value) in fields) form.Add(new StringContent(value), name);

			HttpResponseMessage response;
			try
			{
				response = await _core.SubmitLargeJobAsync(form);
			}
			catch (Exception ex) when (NeverSent(ex))
			{
				_logger.LogError(ex, "Could not connect to core to submit BioMATCHA job {JobId}", job.Id);
				return await RefuseAsync(job, 503, null, "The processing server could not be reached. Nothing was submitted.");
			}
			catch (Exception ex)
			{
				// Core may or may not have the job. Sending it again could start a second billed run.
				_logger.LogWarning(ex, "No answer from core for BioMATCHA job {JobId}; looking for it from now on", job.Id);
				return new(job);
			}

			using (response)
			{
				if (response.IsSuccessStatusCode)
				{
					job.IsSubmittedToCore = true;
					await _context.SaveChangesAsync();
					return new(job, Confirmed: true);
				}

				var body = await response.Content.ReadAsStringAsync();
				var error = ParseError(body);
				_logger.LogWarning("Core answered {Status} to BioMATCHA job {JobId}: {Body}", response.StatusCode, job.Id, body);

				// A 409 for our own ID means that core already has this job. Server errors without a code of
				// core's own come from a proxy, or from core after it may have saved the job.
				var alreadyThere = response.StatusCode == HttpStatusCode.Conflict && error?.Code is null or "job_exists";
				var unclear = error?.Code == null && ((int)response.StatusCode >= 500 || response.StatusCode == HttpStatusCode.RequestTimeout);
				if (alreadyThere || unclear) return new(job);

				if (error?.Code == "end_user_not_allowed")
				{
					_logger.LogError("Core refuses endUserId. An admin must allow it once: PUT /admin/clients/{{clientId}}/can-act-for-users");
					return await RefuseAsync(job, 503, error.Code, "BioMATCHA is not set up on this server yet.");
				}
				// 401 and 403 are about the gateway's own login. The UI would log the user out on a 401.
				var status = response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden ? 503 : (int)response.StatusCode;
				return await RefuseAsync(job, status, error?.Code,
					error?.Message ?? "The processing server did not accept the job.", error?.ResetsAt);
			}
		}

		/// <summary>The job of an earlier attempt to send the same submission, if there was one.</summary>
		private async Task<BiomatchaSubmitResult?> FindSubmittedAsync(Guid id, string userId)
		{
			if (await _jobs.GetJobByIdAsync(id) is not { } job) return null;
			if (job.CreatorId != userId) return new(null, Status: 409, ErrorMessage: "This submission ID is already in use.");
			// Refused earlier, but that answer may not have reached the user
			if (job.Status == JobStatus.Failed && !job.IsSubmittedToCore)
				return new(null, Status: 409, ErrorMessage: job.ErrorMessage);
			return new(job, job.IsSubmittedToCore);
		}

		private async Task<BiomatchaSubmitResult> RefuseAsync(Job job, int status, string? code, string message, DateTime? resetsAt = null)
		{
			job.Status = JobStatus.Failed;
			job.ErrorMessage = message;
			job.CompletedAt = DateTime.UtcNow;
			await _context.SaveChangesAsync();
			return new(null, false, status, code, message, resetsAt);
		}

		/// <summary>No connection was made, or logging in to core failed, so the job was certainly not sent.</summary>
		private static bool NeverSent(Exception ex) => ex is InvalidOperationException
			|| ex is HttpRequestException { HttpRequestError: HttpRequestError.ConnectionError
				or HttpRequestError.NameResolutionError or HttpRequestError.SecureConnectionError };

		private record CoreError(string? Code, string? Message, DateTime? ResetsAt);

		private static CoreError? ParseError(string body)
		{
			try
			{
				using var json = JsonDocument.Parse(body);
				if (json.RootElement.ValueKind != JsonValueKind.Object) return null;
				string? Text(string name) => json.RootElement.TryGetProperty(name, out var value)
					&& value.ValueKind == JsonValueKind.String ? value.GetString() : null;
				return new(Text("error"), Text("message"),
					DateTime.TryParse(Text("resetsAt"), null, System.Globalization.DateTimeStyles.RoundtripKind, out var date) ? date : null);
			}
			catch (JsonException) { return null; }
		}

		public async Task<GpuUsageDto?> GetGpuUsageAsync(string userId, CancellationToken ct = default)
		{
			try
			{
				using var response = await _core.GetComputeUsageAsync(userId, ct);
				if (response.IsSuccessStatusCode) return await response.Content.ReadFromJsonAsync<GpuUsageDto>(ct);
				_logger.LogWarning("Core returned {Status} for the GPU usage of a user", response.StatusCode);
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch GPU usage from core");
			}
			return null;
		}

		public async Task<List<JobOutputDto>?> GetOutputsAsync(Job job, CancellationToken ct = default)
		{
			try
			{
				using var response = await _core.GetJobOutputsAsync(job.Id.ToString(), ct);
				if (!response.IsSuccessStatusCode) return null;
				var files = await response.Content.ReadFromJsonAsync<List<JobOutputDto>>(ct);
				files?.ForEach(f => f.DisplayName = DisplayName(job, f.Name));
				return files;
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch the output list of job {JobId}", job.Id);
				return null;
			}
		}

		public async Task<(HttpResponseMessage? Response, string DisplayName)> GetOutputFileAsync(Job job, string name, CancellationToken ct = default)
		{
			try
			{
				var response = await _core.GetJobOutputFileAsync(job.Id.ToString(), name, ct);
				if (response.IsSuccessStatusCode) return (response, DisplayName(job, name));
				response.Dispose();
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch output {Name} of job {JobId}", name, job.Id);
			}
			return (null, name);
		}

		/// <summary>Core names results after its own name for the upload, a GUID. Show the user's name instead.</summary>
		private static string DisplayName(Job job, string name) => job.InputFileName == null ? name
			: Regex.Replace(name, "^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}",
				_ => Path.GetFileNameWithoutExtension(job.InputFileName));
	}
}
