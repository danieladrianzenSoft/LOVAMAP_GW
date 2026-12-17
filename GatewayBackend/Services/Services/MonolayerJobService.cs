using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Data;
using Data.Models;
using Infrastructure.DTOs;
using Infrastructure.Helpers;
using Infrastructure.IHelpers;
using Microsoft.Extensions.Logging;
using Repositories.IRepositories;
using Services.IServices;

namespace Services.Services
{
	public class MonolayerJobService : IMonolayerJobService
	{
		private readonly ICoreApiClient _core;
		private readonly ILovamapCoreJobRepository _jobs;
		private readonly DataContext _context;
		private readonly ILogger<MonolayerJobService> _logger;

		public MonolayerJobService(ICoreApiClient core, ILovamapCoreJobRepository jobs, DataContext context,
			ILogger<MonolayerJobService> logger)
		{
			_core = core;
			_jobs = jobs;
			_context = context;
			_logger = logger;
		}

		public async Task<JobSubmitResult> SubmitAsync(MonolayerJobSubmissionDto dto, string userId)
		{
			var fileName = Path.GetFileName(dto.TifFile.FileName);
			if (Path.GetExtension(fileName).ToLowerInvariant() is not (".tif" or ".tiff"))
				return new(null, Status: 400, ErrorMessage: "Please upload a .tif or .tiff file.");

			var fields = new Dictionary<string, string>();
			foreach (var (name, label, value) in new[]
			{
				("diameterUm", "particle diameter", dto.DiameterUm), ("pixelSizeUm", "pixel size", dto.PixelSizeUm),
			})
			{
				if (string.IsNullOrWhiteSpace(value)) continue;
				if (!double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var number)
					|| !double.IsFinite(number) || number <= 0)
					return new(null, Status: 400, ErrorMessage: $"The {label} must be a number greater than 0.");
				fields[name] = value.Trim();
			}

			var method = string.IsNullOrWhiteSpace(dto.Method) ? null : dto.Method.Trim().ToLowerInvariant();
			if (method is not (null or MonolayerMethods.Cellpose or MonolayerMethods.Circles))
				return new(null, Status: 400, ErrorMessage: $"The method must be {MonolayerMethods.Cellpose} or {MonolayerMethods.Circles}.");
			if (method == MonolayerMethods.Circles && await WhyNoCirclesAsync() is { } refusal) return refusal;

			// The poller follows this job from now on, also if the answer to the submission gets lost
			var job = new Job
			{
				Id = Guid.NewGuid(),
				JobType = JobType.MonolayerAnalysis,
				SegmentationParams = JsonSerializer.SerializeToDocument(
					new Dictionary<string, string>(fields) { ["method"] = method ?? MonolayerMethods.Cellpose }),
				InputFileName = fileName,
				CreatorId = userId,
				SubmittedAt = DateTime.UtcNow,
				Status = JobStatus.Pending,
			};
			_jobs.Add(job);
			await _context.SaveChangesAsync();

			using var form = new MultipartFormDataContent();
			var file = new StreamContent(dto.TifFile.OpenReadStream());
			file.Headers.ContentType = new MediaTypeHeaderValue("image/tiff");
			form.Add(file, "file", fileName);
			form.Add(new StringContent(job.Id.ToString()), "jobId");
			// By name, because core's enum has other numbers. No uploadUrl: the poller also gets the count and warnings.
			form.Add(new StringContent("MonolayerAnalysis"), "jobType");
			foreach (var (name, value) in fields) form.Add(new StringContent(value), name);
			if (method != null) form.Add(new StringContent(method), "method");

			HttpResponseMessage response;
			try
			{
				response = await _core.SubmitJobAsync(form);
			}
			catch (Exception ex) when (CoreSubmission.NeverSent(ex))
			{
				_logger.LogError(ex, "Could not connect to core to submit monolayer job {JobId}", job.Id);
				return await RefuseAsync(job, 503, null, "The processing server could not be reached. Nothing was submitted.");
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "No answer from core for monolayer job {JobId}; looking for it from now on", job.Id);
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
				var error = CoreSubmission.ParseError(body);
				_logger.LogWarning("Core answered {Status} to monolayer job {JobId}: {Body}", response.StatusCode, job.Id, body);

				// From a proxy, or from core after it may have saved the job
				if (CoreSubmission.IsUnclear(response.StatusCode, error)) return new(job);

				// 401 and 403 are about the gateway's own login. The UI would log the user out on a 401.
				var status = response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden ? 503 : (int)response.StatusCode;
				return await RefuseAsync(job, status, error?.Code, error?.Message ?? "The processing server did not accept the job.");
			}
		}

		/// <summary>Null if core can run circle finding. Core itself accepts such a job with any version, and it fails later.</summary>
		private async Task<JobSubmitResult?> WhyNoCirclesAsync()
		{
			try
			{
				using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
				using var response = await _core.GetToolVersionsAsync(timeout.Token);
				response.EnsureSuccessStatusCode();
				using var info = JsonDocument.Parse(await response.Content.ReadAsStringAsync(timeout.Token));
				var version = info.RootElement.TryGetProperty("monolayerAnalysis", out var value)
					&& value.ValueKind == JsonValueKind.String ? value.GetString() : null;
				return MonolayerMethods.SupportsCircles(version) ? null : new(null, Status: 400,
					ErrorMessage: "The version on this server does not support circle finding. Please use Cellpose AI instead.");
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Could not ask core whether it supports circle finding");
				return new(null, Status: 503, ErrorMessage: "The processing server cannot be reached. Nothing was submitted. Please try again later.");
			}
		}

		private async Task<JobSubmitResult> RefuseAsync(Job job, int status, string? code, string message)
		{
			job.Status = JobStatus.Failed;
			job.ErrorMessage = message;
			job.CompletedAt = DateTime.UtcNow;
			await _context.SaveChangesAsync();
			return new(null, false, status, code, message);
		}
	}
}
