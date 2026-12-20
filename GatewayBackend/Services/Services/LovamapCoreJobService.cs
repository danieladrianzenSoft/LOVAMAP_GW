using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Data;
using Data.Models;
using Infrastructure.DTOs;
using Infrastructure.Helpers;
using Infrastructure.IHelpers;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Repositories.IRepositories;
using Microsoft.EntityFrameworkCore;
using Services.IServices;

namespace Services.Services
{	public class LovamapCoreJobService : ILovamapCoreJobService
	{
		private readonly IHttpClientFactory _httpClientFactory;
		private readonly IConfiguration _configuration;
		private readonly IJwtGeneratorHelper _jwtGeneratorHelper;
		private readonly ILovamapCoreJobRepository _jobRepository;
		private readonly ICoreApiClient _coreApiClient;
		private readonly DataContext _context;
		private readonly IModelMapper _modelMapper;
    	private readonly ILogger<LovamapCoreJobService> _logger;
		private readonly IHostEnvironment _env;
		private readonly ITifValidationService _tifValidationService;
		private readonly IScaffoldGroupService _scaffoldGroupService;
		private readonly IDomainFileService _domainFileService;

		public LovamapCoreJobService(IHttpClientFactory httpClientFactory,
			IJwtGeneratorHelper jwtGeneratorHelper,
			IConfiguration configuration,
			ILovamapCoreJobRepository jobRepository,
			IModelMapper modelMapper,
			DataContext context,
			ICoreApiClient coreApiClient,
			IHostEnvironment env,
			ILogger<LovamapCoreJobService> logger,
			ITifValidationService tifValidationService,
			IScaffoldGroupService scaffoldGroupService,
			IDomainFileService domainFileService)
		{
			_httpClientFactory = httpClientFactory;
			_configuration = configuration;
			_jwtGeneratorHelper = jwtGeneratorHelper;
			_jobRepository = jobRepository;
			_modelMapper = modelMapper;
			_coreApiClient = coreApiClient;
			_env = env;
			_context = context;
			_logger = logger;
			_tifValidationService = tifValidationService;
			_scaffoldGroupService = scaffoldGroupService;
			_domainFileService = domainFileService;
		}

		public async Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitJob(JobSubmissionDto dto)
		{
			// 0) Enforce exactly one file (Core reads only a single "file")
			var hasCsv = dto.CsvFile is not null;
			var hasDat = dto.DatFile is not null;
			var hasJson = dto.JsonFile is not null;

			var fileCount = (hasCsv ? 1 : 0) + (hasDat ? 1 : 0) + (hasJson ? 1 : 0);
			if (fileCount == 0)
				return (false, "No file supplied.", null);

			if (fileCount > 1)
				return (false, "Provide exactly one file (CSV, DAT, or JSON).", null);

			// 1) Create and save the local GW job to get job.Id (you wanted this)
			var job = _modelMapper.MapToJob(dto);
			job.InputFileName = Path.GetFileName((dto.CsvFile ?? dto.DatFile ?? dto.JsonFile)!.FileName);
			_jobRepository.Add(job);
			await _context.SaveChangesAsync();  // guarantees job.Id exists now

			// 2) Prepare upload token+URL that Core will call back to GW with
			var uploadToken = _jwtGeneratorHelper.GenerateUploadJwt(job.Id.ToString(), job.CreatorId);
			var uploadUrl = _configuration["LOVAMAP_GW:URL"] + $"/jobs/{job.Id}/upload";

			Console.WriteLine($"[DEBUG] uploadToken: {uploadToken}, uploadUrl: {uploadUrl}");

			using var form = new MultipartFormDataContent();

			// 3) Attach exactly one file under the "file" name
			if (hasCsv)
			{
				var s = dto.CsvFile!.OpenReadStream();             // stream disposed by form.Dispose()
				var content = new StreamContent(s);
				content.Headers.ContentType = new MediaTypeHeaderValue("text/csv");
				form.Add(content, "file", dto.CsvFile.FileName);
			}
			else if (hasDat)
			{
				var s = dto.DatFile!.OpenReadStream();
				var content = new StreamContent(s);
				content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
				form.Add(content, "file", dto.DatFile.FileName);
			}
			else if (hasJson)
			{
				var s = dto.JsonFile!.OpenReadStream();
				var content = new StreamContent(s);
				content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
				form.Add(content, "file", dto.JsonFile.FileName);
			}

			// 4) Required fields that Core expects
			form.Add(new StringContent(job.Id.ToString()), "jobId");
			form.Add(new StringContent(string.IsNullOrWhiteSpace(dto.Dx) ? "1" : dto.Dx), "dx");
			form.Add(new StringContent(uploadUrl), "uploadUrl");
			form.Add(new StringContent(uploadToken), "uploadToken");
			form.Add(new StringContent("true"), "generateMesh");
			form.Add(new StringContent("true"), "generateParticleMesh");
			form.Add(new StringContent(dto.ClusterExteriorPores.ToString().ToLower()), "clusterExteriorPores");

			// 5) Call Core via the typed client (auth injected by CoreClientAuthHandler)
			HttpResponseMessage response;
			try
			{
				response = await _coreApiClient.SubmitJobAsync(form);
			}
			catch (HttpRequestException ex)
			{
				_logger.LogError(ex, "Lovamap Core unreachable.");
				return (false, "Lovamap Core could not be reached", null);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Unexpected error communicating with Lovamap Core.");
				return (false, "Unexpected error communicating with Lovamap Core.", null);
			}

			var body = await response.Content.ReadAsStringAsync();

			if (!response.IsSuccessStatusCode)
			{
				var errorMsg = ParseCoreErrorMessage(response.StatusCode, body);
				_logger.LogWarning("Core returned {Status} for job: {Body}", response.StatusCode, body);
				return (false, errorMsg, null);
			}

			// 6) Map Core’s response
			CoreJobDto? coreJob;
			try
			{
				coreJob = JsonSerializer.Deserialize<CoreJobDto>(body, new JsonSerializerOptions
				{
					PropertyNameCaseInsensitive = true
				});
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Failed to deserialize Core Job DTO.");
				return (false, "Failed to deserialize Core Job.", null);
			}

			if (coreJob is null)
				return (false, "Lovamap Core returned empty body.", null);

			// 7) Mark that Core has accepted this job so the poller can start tracking it
			job.IsSubmittedToCore = true;
			await _context.SaveChangesAsync();

			// If you prefer to return a brand-new mapped Job object:
			var mapped = _modelMapper.MapToJob(coreJob);
			return (true, null, mapped);
		}

		public async Task<(bool Succeeded, string? ErrorMessage)> UploadJobResultAsync(
			Guid jobId,
			string resultFilePath,
			string? sha256)
		{
			try
			{
				var (succeeded, errorMessage, _) =
					await MarkJobCompletedAsync(jobId, resultFilePath, sha256 ?? "");

				if (!succeeded)
					return (false, errorMessage);

				return (true, null);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error storing result path for job {JobId}", jobId);
				return (false, "Internal error while storing job result path");
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage, JobResultFile? File)>
			GetJobResultFileAsync(Guid jobId)
		{
			var job = await _jobRepository.GetJobByIdAsync(jobId);
			if (job == null) return (false, "Job not found", null);

			if (string.IsNullOrWhiteSpace(job.ResultFilePath))
				return (false, "Job has no result file", null);

			// Resolve the stored path — it may be absolute (shared drive) or relative
			var storedPath = job.ResultFilePath;
			var fullFile = Path.IsPathRooted(storedPath)
				? storedPath
				: Path.GetFullPath(Path.Combine(GetJobResultsDir(), storedPath));

			var ext = Path.GetExtension(storedPath)?.ToLowerInvariant() ?? ".json";
			var (contentType, downloadName) = ext switch
			{
				".glb" => ("model/gltf-binary", $"job_{jobId}_mesh.glb"),
				".proto" => ("application/x-protobuf", $"job_{jobId}_results.proto"),
				".tif" => ("image/tiff", $"job_{jobId}_labels.tif"), // a BioMATCHA job that found no objects
				_ => ("application/json", $"job_{jobId}_results.json"),
			};

			// If the file exists locally (prod / Docker shared volume), serve from disk
			if (System.IO.File.Exists(fullFile))
			{
				return (true, null, new JobResultFile
				{
					FullPath = fullFile,
					DownloadFileName = downloadName,
					ContentType = contentType
				});
			}

			// Fallback: file not on disk (local dev against remote core) → fetch from core
			_logger.LogInformation("Result file not found locally for job {JobId}, fetching from core", jobId);

			// Write to a temp file so the controller can stream it
			var tempPath = Path.Combine(Path.GetTempPath(), $"job_{jobId}_{Guid.NewGuid():N}{ext}");
			try
			{
				using var response = await _coreApiClient.GetJobRawResultAsync(jobId.ToString());
				if (!response.IsSuccessStatusCode)
					return (false, $"lovamap_core returned {response.StatusCode} for job {jobId}", null);
				await using var tempFile = System.IO.File.Create(tempPath);
				await response.Content.CopyToAsync(tempFile);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error fetching the result of job {JobId} from core", jobId);
				System.IO.File.Delete(tempPath);
				return (false, "Result file not found locally and could not be fetched from core", null);
			}
			if (new FileInfo(tempPath).Length == 0)
			{
				System.IO.File.Delete(tempPath);
				return (false, $"Empty result for job {jobId} from lovamap_core.", null);
			}

			return (true, null, new JobResultFile
			{
				FullPath = tempPath,
				IsTemporary = true,
				DownloadFileName = downloadName,
				ContentType = contentType
			});
		}

		public async Task<Job?> GetByIdAsync(Guid jobId)
		{
			return await _jobRepository.GetJobByIdAsync(jobId);
		}

		public async Task<PagedList<JobToReturnDto>> GetJobsByCreatorIdAsync(string creatorId, PagingParams pagingParams)
		{
			var jobs = await _jobRepository.GetJobsByCreatorIdAsync(creatorId, pagingParams);
			var dtos = jobs.Select(_modelMapper.MapToJobToReturnDto).ToList();
			return new PagedList<JobToReturnDto>(dtos, jobs.TotalCount, jobs.CurrentPage, jobs.PageSize);
		}

		// 4/13 JacklynX changed - get all jobs for admin use in dataset descriptor rules
		public async Task<PagedList<JobToReturnDto>> GetAllJobsAsync(JobFilterParams filterParams)
		{
			var jobs = await _jobRepository.GetAllJobsAsync(filterParams);
			var dtos = jobs.Select(_modelMapper.MapToJobToReturnDto).ToList();
			return new PagedList<JobToReturnDto>(dtos, jobs.TotalCount, jobs.CurrentPage, jobs.PageSize);
		}

		public async Task<IEnumerable<Job>> GetActiveJobsAsync()
		{
			return await _jobRepository.GetActiveJobsAsync();
		}

		public async Task<(bool StatusChanged, Job? Job)> SyncJobStatusAsync(Guid jobId)
		{
			var job = await _jobRepository.GetJobByIdAsync(jobId);
			if (job == null) return (false, null);

			HttpResponseMessage response;
			try
			{
				response = await _coreApiClient.GetJobStatusAsync(jobId.ToString());
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch status from Core for job {JobId}", jobId);
				return (false, job);
			}

			if (!response.IsSuccessStatusCode)
			{
				// A job that core has not confirmed. It may still be uploading, or the answer got lost.
				if (response.StatusCode == System.Net.HttpStatusCode.NotFound
					&& job.IsFollowedFromTheStart() && !job.IsSubmittedToCore)
				{
					if (DateTime.UtcNow - job.SubmittedAt < BiomatchaLimits.UnclearFor(_configuration)) return (false, job);
					await _jobRepository.UpdateJobFromCoreAsync(jobId, JobStatus.Failed, null,
						job.SegmentationMethod == SegmentationMethods.Biomatcha
							? "The processing server never received this job. No GPU time was used, so you can submit it again."
							: "The processing server never received this job. Please submit it again.", DateTime.UtcNow);
					await _context.SaveChangesAsync();
					return (true, job);
				}

				_logger.LogWarning("Core returned {Status} when polling job {JobId}", response.StatusCode, jobId);

				// 404 means Core doesn't have this job yet (or it was lost).
				// Tolerate up to 10 consecutive 404s before marking as failed,
				// since Core may still be initializing the job.
				if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
				{
					job.RetryCount++;
					if (job.RetryCount >= 10)
					{
						await _jobRepository.UpdateJobFromCoreAsync(
							jobId,
							JobStatus.Failed,
							null,
							"Job not found on processing server after multiple attempts.",
							DateTime.UtcNow);
						await _context.SaveChangesAsync();
						_logger.LogInformation("Job {JobId} marked as Failed — not found on Core after {Retries} polls", jobId, job.RetryCount);
						return (true, job);
					}

					await _context.SaveChangesAsync();
					_logger.LogDebug("Job {JobId} not found on Core (attempt {Attempt}/10)", jobId, job.RetryCount);
					return (false, job);
				}

				return (false, job);
			}

			var body = await response.Content.ReadAsStringAsync();
			CoreJobDto? coreJob;
			try
			{
				coreJob = JsonSerializer.Deserialize<CoreJobDto>(body, new JsonSerializerOptions
				{
					PropertyNameCaseInsensitive = true
				});
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to deserialize Core status for job {JobId}", jobId);
				return (false, job);
			}

			if (coreJob == null) return (false, job);

			if (!job.IsSubmittedToCore)
			{
				// Found a job whose submission was unclear
				job.IsSubmittedToCore = true;
				await _context.SaveChangesAsync();
			}

			// Repeated until the job stops, because the first request may have come before core had the job.
			// Core ignores the extra ones.
			if (job.CancelRequestedAt != null && (JobStatus)coreJob.Status is JobStatus.Pending or JobStatus.Running)
				await CancelAtCoreAsync(job, CancellationToken.None);

			// Reset retry count on successful poll
			if (job.RetryCount > 0)
			{
				job.RetryCount = 0;
				await _context.SaveChangesAsync();
			}

			// Backfill segmentation params from Core if GW doesn't have them yet
			if (job.JobType == JobType.ParticleSegmentation
				&& job.SegmentationParams == null
				&& coreJob.SegmentationParams.HasValue
				&& coreJob.SegmentationParams.Value.ValueKind != JsonValueKind.Null)
			{
				try
				{
					var raw = coreJob.SegmentationParams.Value.ValueKind == JsonValueKind.String
						? coreJob.SegmentationParams.Value.GetString()!
						: coreJob.SegmentationParams.Value.GetRawText();
					job.SegmentationParams = JsonDocument.Parse(raw);
					await _context.SaveChangesAsync();
					_logger.LogInformation("Backfilled SegmentationParams from Core for job {JobId}", jobId);
				}
				catch (Exception ex)
				{
					_logger.LogWarning(ex, "Failed to backfill SegmentationParams for job {JobId}", jobId);
				}
			}

			// Not only when the status changes: core may learn the version while the job is already running, and
			// the job should keep it even if core loses the job later.
			var (version, codeVersion) = (coreJob.BiomatchaVersion ?? job.BiomatchaVersion, coreJob.BiomatchaCodeVersion ?? job.BiomatchaCodeVersion);
			if (version != job.BiomatchaVersion || codeVersion != job.BiomatchaCodeVersion)
			{
				(job.BiomatchaVersion, job.BiomatchaCodeVersion) = (version, codeVersion);
				await _context.SaveChangesAsync();
			}

			var coreStatus = (JobStatus)coreJob.Status;
			_logger.LogDebug("Job {JobId}: Core status int={CoreStatusInt} enum={CoreStatus}, GW status={GwStatus}",
				jobId, coreJob.Status, coreStatus, job.Status);
			if (coreStatus == job.Status) return (false, job);

			job.ObjectCount = coreJob.ObjectCount;
			job.Warnings = coreJob.Warnings;
			job.Coverage = coreJob.Coverage;
			job.Purity = coreJob.Purity;

			var oldStatus = job.Status;
			await _jobRepository.UpdateJobFromCoreAsync(
				jobId,
				coreStatus,
				coreJob.ResultPath,
				coreJob.ErrorMessage,
				coreJob.CompletedAt);
			await _context.SaveChangesAsync();

			_logger.LogInformation("Job {JobId} transitioned from {OldStatus} to {NewStatus}", jobId, oldStatus, coreStatus);
			return (true, job);
		}

		public async Task<(bool Succeeded, string? ErrorMessage, byte[]? LogBytes)> FetchJobLogsFromCoreAsync(Guid jobId, CancellationToken ct = default)
		{
			try
			{
				var response = await _coreApiClient.GetJobLogsAsync(jobId.ToString(), ct);

				if (!response.IsSuccessStatusCode)
				{
					var msg = $"Core returned {response.StatusCode} for logs of job {jobId}";
					_logger.LogWarning("FetchJobLogsFromCoreAsync: {Message}", msg);
					return (false, msg, null);
				}

				var bytes = await response.Content.ReadAsByteArrayAsync(ct);
				return (true, null, bytes);
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch logs from Core for job {JobId}", jobId);
				return (false, "Error connecting to processing server.", null);
			}
		}

		public async Task BackfillSegmentationParamsAsync(Guid jobId, CancellationToken ct = default)
		{
			var job = await _jobRepository.GetJobByIdAsync(jobId);
			if (job == null || job.JobType != JobType.ParticleSegmentation || job.SegmentationParams != null)
				return;

			try
			{
				var response = await _coreApiClient.GetJobStatusAsync(jobId.ToString(), ct);
				if (!response.IsSuccessStatusCode) return;

				var body = await response.Content.ReadAsStringAsync(ct);
				var coreJob = JsonSerializer.Deserialize<CoreJobDto>(body, new JsonSerializerOptions
				{
					PropertyNameCaseInsensitive = true
				});

				if (coreJob?.SegmentationParams == null
					|| !coreJob.SegmentationParams.HasValue
					|| coreJob.SegmentationParams.Value.ValueKind == JsonValueKind.Null)
					return;

				var raw = coreJob.SegmentationParams.Value.ValueKind == JsonValueKind.String
					? coreJob.SegmentationParams.Value.GetString()!
					: coreJob.SegmentationParams.Value.GetRawText();
				job.SegmentationParams = JsonDocument.Parse(raw);
				await _context.SaveChangesAsync();
				_logger.LogInformation("Backfilled SegmentationParams from Core for job {JobId}", jobId);
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to backfill SegmentationParams for job {JobId}", jobId);
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage, string? Json)> FetchPreviewListFromCoreAsync(Guid jobId, CancellationToken ct = default)
		{
			try
			{
				var response = await _coreApiClient.GetJobPreviewListAsync(jobId.ToString(), ct);

				if (!response.IsSuccessStatusCode)
				{
					var msg = $"Core returned {response.StatusCode} for previews of job {jobId}";
					_logger.LogWarning("FetchPreviewListFromCoreAsync: {Message}", msg);
					return (false, msg, null);
				}

				var json = await response.Content.ReadAsStringAsync(ct);
				return (true, null, json);
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch preview list from Core for job {JobId}", jobId);
				return (false, "Error connecting to processing server.", null);
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage, byte[]? FileBytes, string? ContentType)> FetchPreviewFileFromCoreAsync(Guid jobId, string filename, CancellationToken ct = default)
		{
			try
			{
				var response = await _coreApiClient.GetJobPreviewFileAsync(jobId.ToString(), filename, ct);

				if (!response.IsSuccessStatusCode)
				{
					var msg = $"Core returned {response.StatusCode} for preview file {filename} of job {jobId}";
					_logger.LogWarning("FetchPreviewFileFromCoreAsync: {Message}", msg);
					return (false, msg, null, null);
				}

				var bytes = await response.Content.ReadAsByteArrayAsync(ct);
				var contentType = response.Content.Headers.ContentType?.MediaType
					?? (filename.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "image/png" : "application/octet-stream");
				return (true, null, bytes, contentType);
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch preview file {Filename} from Core for job {JobId}", filename, jobId);
				return (false, "Error connecting to processing server.", null, null);
			}
		}

		public async Task<Job?> TimeoutJobAsync(Guid jobId)
		{
			var job = await _jobRepository.UpdateJobFromCoreAsync(
				jobId,
				JobStatus.Failed,
				null,
				"Job timed out — no status update received from processing server.",
				DateTime.UtcNow);
			if (job != null)
				await _context.SaveChangesAsync();
			return job;
		}

		public async Task<(HttpResponseMessage? Response, string? ErrorMessage)> FetchJobInputFileFromCoreAsync(Guid jobId, CancellationToken ct = default)
		{
			try
			{
				var response = await _coreApiClient.GetJobInputFileAsync(jobId.ToString(), ct);
				if (response.IsSuccessStatusCode) return (response, null);

				var msg = $"Core returned {response.StatusCode} for input file of job {jobId}";
				_logger.LogWarning("FetchJobInputFileFromCoreAsync: {Message}", msg);
				response.Dispose();
				return (null, msg);
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch input file from Core for job {JobId}", jobId);
				return (null, "Error connecting to processing server.");
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage)> CancelJobAsync(Guid jobId, CancellationToken ct = default)
		{
			var job = await _jobRepository.GetJobByIdAsync(jobId);
			if (job == null)
				return (false, "Job not found");

			if (job.Status != JobStatus.Pending && job.Status != JobStatus.Running)
				return (false, "Job is not cancellable (current status: " + job.Status + ")");

			if (job.IsFollowedFromTheStart())
				return await CancelAtCoreAsync(job, ct);

			try
			{
				var response = await _coreApiClient.CancelJobAsync(job.Id.ToString(), ct);
				if (!response.IsSuccessStatusCode)
				{
					var body = await response.Content.ReadAsStringAsync(ct);
					_logger.LogWarning("Core cancel for job {JobId} returned {StatusCode}: {Body}", jobId, response.StatusCode, body);
				}
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to cancel job {JobId} on Core — marking as Stopped locally", jobId);
			}

			await _jobRepository.UpdateJobFromCoreAsync(jobId, JobStatus.Stopped, null, null, DateTime.UtcNow);
			await _context.SaveChangesAsync();
			return (true, null);
		}

		/// <summary>
		/// Only asks core to stop the job. The poller then finds the final status: Stopped, or Completed if the
		/// job had just finished.
		/// </summary>
		private async Task<(bool Succeeded, string? ErrorMessage)> CancelAtCoreAsync(Job job, CancellationToken ct)
		{
			try
			{
				using var response = await _coreApiClient.CancelJobAsync(job.Id.ToString(), ct);

				// Not there yet: the poller cancels it as soon as core has it
				var notYetAtCore = response.StatusCode == System.Net.HttpStatusCode.NotFound && !job.IsSubmittedToCore;
				if (response.IsSuccessStatusCode || notYetAtCore)
				{
					job.CancelRequestedAt ??= DateTime.UtcNow;
					await _context.SaveChangesAsync();
					return (true, null);
				}

				_logger.LogWarning("Core returned {Status} when cancelling job {JobId}: {Body}",
					response.StatusCode, job.Id, await response.Content.ReadAsStringAsync(ct));
				return (false, response.StatusCode == System.Net.HttpStatusCode.BadRequest
					? "The job has already finished." : "The job could not be cancelled and may still be running. Please try again.");
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to cancel job {JobId}", job.Id);
				return (false, "The processing server did not answer. The job may still be running. Please try again.");
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage, Job? Job)> MarkJobCompletedAsync(Guid jobId, string resultFilePath, string sha256)
		{
			try
			{
				var resultingJob = await _jobRepository.MarkJobCompletedAsync(jobId, resultFilePath, sha256);
				if (resultingJob == null) return (false, "Job not found", null);

				await _context.SaveChangesAsync();
				return (true, null, resultingJob);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Failed to mark job {JobId} as completed.", jobId);
				return (false, ex.Message, null);
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage, byte[]? ResultBytes)>
			FetchRawResultFromCoreAsync(string jobId, CancellationToken cancellationToken = default)
		{
			try
			{
				var response = await _coreApiClient.GetJobRawResultAsync(jobId, cancellationToken);

				if (!response.IsSuccessStatusCode)
				{
					var msg = $"lovamap_core returned {response.StatusCode} for job {jobId}";
					_logger.LogWarning("FetchRawResultFromCoreAsync: {Message}", msg);
					return (false, msg, null);
				}

				var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);

				if (bytes == null || bytes.Length == 0)
				{
					var msg = $"Empty result for job {jobId} from lovamap_core.";
					_logger.LogWarning("FetchRawResultFromCoreAsync: {Message}", msg);
					return (false, msg, null);
				}

				return (true, null, bytes);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error fetching raw result from lovamap_core for job {JobId}", jobId);
				return (false, "Error connecting to lovamap_core or reading result.", null);
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage, byte[]? MeshBytes)>
			FetchJobMeshFromCoreAsync(string jobId, CancellationToken cancellationToken = default)
		{
			try
			{
				_logger.LogInformation("FetchJobMeshFromCoreAsync: requesting mesh from Core for id={JobId}", jobId);
				var response = await _coreApiClient.GetJobMeshAsync(jobId, cancellationToken);

				if (!response.IsSuccessStatusCode)
				{
					var msg = $"lovamap_core returned {response.StatusCode} for mesh of job {jobId}";
					_logger.LogWarning("FetchJobMeshFromCoreAsync: {Message}", msg);
					return (false, msg, null);
				}

				var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);

				if (bytes == null || bytes.Length == 0)
				{
					var msg = $"Empty mesh for job {jobId} from lovamap_core.";
					_logger.LogWarning("FetchJobMeshFromCoreAsync: {Message}", msg);
					return (false, msg, null);
				}

				return (true, null, bytes);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error fetching mesh from lovamap_core for job {JobId}", jobId);
				return (false, "Error connecting to lovamap_core or reading mesh.", null);
			}
		}

		public async Task<(bool Succeeded, string? ErrorMessage, byte[]? MeshBytes)>
			FetchJobParticleMeshFromCoreAsync(Guid jobId, CancellationToken cancellationToken = default)
		{
			var job = await _jobRepository.GetJobByIdAsync(jobId);
			if (job == null)
				return (false, "Job not found.", null);

			// Chained from ParticleSegmentation: Core resolves mesh-gen from the source job
			string meshId;
			if (!string.IsNullOrEmpty(job.SourceJobId))
				meshId = job.SourceJobId;
			else if (job.JobType == JobType.Lovamap)
				meshId = job.Id.ToString() + "-mesh-gen";
			else
				return (false, "Job does not have a particle mesh.", null);

			return await FetchJobMeshFromCoreAsync(meshId, cancellationToken);
		}

		public async Task SaveChangesAsync()
		{
			await _context.SaveChangesAsync();
		}

		public string GetJobResultsDir()
		{
			var configured =
				_configuration["OutputPaths:JobResults"]
				?? Environment.GetEnvironmentVariable("JOB_RESULTS_PATH")
				?? "Data/JobResults";

			// If absolute (Docker: /app/Data/JobResults), use as-is.
			if (Path.IsPathRooted(configured))
				return configured;

			// In local dev, API content root is .../GatewayBackend/API
			// We want .../GatewayBackend/<configured>
			var gatewayBackendRoot = Directory.GetParent(_env.ContentRootPath)!.FullName;

			return Path.GetFullPath(Path.Combine(gatewayBackendRoot, configured));
		}


		/// <summary>
		/// Parses Core's structured error response { "error": "...", "message": "..." }
		/// and returns a user-friendly message. Falls back to the raw body if parsing fails.
		/// </summary>
		private static string ParseCoreErrorMessage(System.Net.HttpStatusCode statusCode, string body)
		{
			try
			{
				using var doc = JsonDocument.Parse(body);
				var root = doc.RootElement;

				if (root.TryGetProperty("message", out var msgProp))
				{
					var message = msgProp.GetString();
					if (!string.IsNullOrWhiteSpace(message))
						return message;
				}
			}
			catch
			{
				// Not valid JSON — fall through
			}

			return $"Lovamap Core returned {(int)statusCode}: {body}";
		}

		private async Task MarkJobFailedAsync(Job job, string errorMessage)
		{
			job.Status = JobStatus.Failed;
			job.ErrorMessage = errorMessage;
			job.CompletedAt = DateTime.UtcNow;
			await _context.SaveChangesAsync();
		}

		public async Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitSegmentationJob(SegmentationJobSubmissionDto dto)
		{
			// 1) Validate the TIF file
			var validation = await _tifValidationService.ValidateAsync(dto.TifFile);
			if (!validation.IsValid)
			{
				var errorMsg = string.Join("; ", validation.Errors);
				_logger.LogWarning("TIF validation failed: {Errors}", errorMsg);
				return (false, errorMsg, null);
			}

			// 2) Create local GW job record
			var job = new Job
			{
				Id = Guid.NewGuid(),
				JobType = JobType.ParticleSegmentation,
				SegmentationMethod = SegmentationMethods.Gong,
				InputFileName = Path.GetFileName(dto.TifFile.FileName),
				CreatorId = dto.CreatorId,
				SubmittedAt = DateTime.UtcNow,
				Status = JobStatus.Pending
			};
			_jobRepository.Add(job);
			await _context.SaveChangesAsync();

			// 3) Prepare upload token + URL for Core callback
			var uploadToken = _jwtGeneratorHelper.GenerateUploadJwt(job.Id.ToString(), job.CreatorId);
			var uploadUrl = _configuration["LOVAMAP_GW:URL"] + $"/jobs/{job.Id}/upload";

			// 4) Build multipart form for Core
			using var form = new MultipartFormDataContent();

			var s = dto.TifFile.OpenReadStream();
			var fileContent = new StreamContent(s);
			fileContent.Headers.ContentType = new MediaTypeHeaderValue("image/tiff");
			form.Add(fileContent, "file", dto.TifFile.FileName);

			form.Add(new StringContent(job.Id.ToString()), "jobId");
			form.Add(new StringContent("ParticleSegmentation"), "jobType");
			form.Add(new StringContent(dto.FluorescentLabel), "fluorescentLabel");
			// Pages from before the change to diameters still send the radius
			var (sizeField, size) = string.IsNullOrWhiteSpace(dto.DiameterUm)
				? ("radiusUm", dto.RadiusUm) : ("diameterUm", dto.DiameterUm);
			if (string.IsNullOrWhiteSpace(size))
			{
				await MarkJobFailedAsync(job, "diameterUm is required.");
				return (false, "diameterUm is required.", null);
			}
			form.Add(new StringContent(size), sizeField);
			form.Add(new StringContent(uploadUrl), "uploadUrl");
			form.Add(new StringContent(uploadToken), "uploadToken");

			// Use DTO values if provided, otherwise use extracted metadata
			var dx = dto.Dx ?? validation.Dx?.ToString(System.Globalization.CultureInfo.InvariantCulture);
			var dy = dto.Dy ?? validation.Dy?.ToString(System.Globalization.CultureInfo.InvariantCulture);
			var dz = dto.Dz ?? validation.Dz?.ToString(System.Globalization.CultureInfo.InvariantCulture);

			// Validate that all voxel dimensions are present
			var missingParams = new List<string>();
			if (string.IsNullOrWhiteSpace(dx)) missingParams.Add("dx");
			if (string.IsNullOrWhiteSpace(dy)) missingParams.Add("dy");
			if (string.IsNullOrWhiteSpace(dz)) missingParams.Add("dz");

			if (missingParams.Count > 0)
			{
				var missing = string.Join(", ", missingParams);
				var errorMsg = $"Missing required voxel dimensions: {missing}. These could not be extracted from the TIF metadata — please provide them manually.";
				_logger.LogWarning("Segmentation job rejected: {Error}", errorMsg);
				return (false, errorMsg, null);
			}

			form.Add(new StringContent(dx!), "dx");
			form.Add(new StringContent(dy!), "dy");
			form.Add(new StringContent(dz!), "dz");

			var resolution = string.IsNullOrWhiteSpace(dto.Resolution) ? "normal" : dto.Resolution;
			form.Add(new StringContent(resolution), "resolution");

			// 4b) Store segmentation params on the GW job record
			var paramsDict = new Dictionary<string, string?>
			{
				["fluorescentLabel"] = dto.FluorescentLabel,
				[sizeField] = size,
				["dx"] = dx,
				["dy"] = dy,
				["dz"] = dz,
				["resolution"] = resolution
			};
			if (!string.IsNullOrWhiteSpace(dto.Th))
				paramsDict["th"] = dto.Th;
			var paramsJson = JsonSerializer.Serialize(paramsDict);
			job.SegmentationParams = JsonDocument.Parse(paramsJson);
			await _context.SaveChangesAsync();

			// 5) Call Core
			HttpResponseMessage response;
			try
			{
				response = await _coreApiClient.SubmitJobAsync(form);
			}
			catch (HttpRequestException ex)
			{
				_logger.LogError(ex, "Lovamap Core unreachable for segmentation job.");
				await MarkJobFailedAsync(job, "Lovamap Core could not be reached");
				return (false, "Lovamap Core could not be reached", null);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Unexpected error submitting segmentation job to Core.");
				await MarkJobFailedAsync(job, "Unexpected error communicating with Lovamap Core.");
				return (false, "Unexpected error communicating with Lovamap Core.", null);
			}

			var body = await response.Content.ReadAsStringAsync();

			if (!response.IsSuccessStatusCode)
			{
				var errorMsg = ParseCoreErrorMessage(response.StatusCode, body);
				_logger.LogWarning("Core returned {Status} for segmentation job: {Body}", response.StatusCode, body);
				await MarkJobFailedAsync(job, errorMsg);
				return (false, errorMsg, null);
			}

			// 6) Parse response
			CoreJobDto? coreJob;
			try
			{
				coreJob = JsonSerializer.Deserialize<CoreJobDto>(body, new JsonSerializerOptions
				{
					PropertyNameCaseInsensitive = true
				});
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Failed to deserialize Core segmentation job response.");
				await MarkJobFailedAsync(job, "Failed to deserialize Core Job.");
				return (false, "Failed to deserialize Core Job.", null);
			}

			if (coreJob is null)
			{
				await MarkJobFailedAsync(job, "Lovamap Core returned empty body.");
				return (false, "Lovamap Core returned empty body.", null);
			}

			job.IsSubmittedToCore = true;
			await _context.SaveChangesAsync();

			var mapped = _modelMapper.MapToJob(coreJob);
			mapped.JobType = JobType.ParticleSegmentation;
			return (true, null, mapped);
		}

		public async Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitMeshJob(MeshJobSubmissionDto dto)
		{
			// 1) Validate workflow value
			var validWorkflows = new[] { "mesh_generation", "unite_meshes" };
			if (!validWorkflows.Contains(dto.MeshWorkflow))
				return (false, $"Invalid mesh workflow '{dto.MeshWorkflow}'. Must be 'mesh_generation' or 'unite_meshes'.", null);

			// 2) Validate file extension
			var ext = Path.GetExtension(dto.File.FileName).ToLowerInvariant();
			var validExtensions = new[] { ".json", ".csv", ".dat" };
			if (!validExtensions.Contains(ext))
				return (false, $"Invalid file type '{ext}'. Accepted: .json, .csv, .dat.", null);

			// 3) Create local GW job record
			var job = new Job
			{
				Id = Guid.NewGuid(),
				JobType = JobType.MeshProcessing,
				InputFileName = Path.GetFileName(dto.File.FileName),
				CreatorId = dto.CreatorId,
				SubmittedAt = DateTime.UtcNow,
				Status = JobStatus.Pending
			};
			_jobRepository.Add(job);
			await _context.SaveChangesAsync();

			// 4) Prepare upload token + URL for Core callback
			var uploadToken = _jwtGeneratorHelper.GenerateUploadJwt(job.Id.ToString(), job.CreatorId);
			var uploadUrl = _configuration["LOVAMAP_GW:URL"] + $"/jobs/{job.Id}/upload";

			// 5) Build multipart form for Core
			using var form = new MultipartFormDataContent();

			var s = dto.File.OpenReadStream();
			var fileContent = new StreamContent(s);
			fileContent.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
			form.Add(fileContent, "file", dto.File.FileName);

			form.Add(new StringContent(job.Id.ToString()), "jobId");
			form.Add(new StringContent("MeshProcessing"), "jobType");
			form.Add(new StringContent(dto.MeshWorkflow), "meshWorkflow");
			form.Add(new StringContent(uploadUrl), "uploadUrl");
			form.Add(new StringContent(uploadToken), "uploadToken");

			// 6) Call Core
			HttpResponseMessage response;
			try
			{
				response = await _coreApiClient.SubmitJobAsync(form);
			}
			catch (HttpRequestException ex)
			{
				_logger.LogError(ex, "Lovamap Core unreachable for mesh job.");
				await MarkJobFailedAsync(job, "Lovamap Core could not be reached");
				return (false, "Lovamap Core could not be reached", null);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Unexpected error submitting mesh job to Core.");
				await MarkJobFailedAsync(job, "Unexpected error communicating with Lovamap Core.");
				return (false, "Unexpected error communicating with Lovamap Core.", null);
			}

			var body = await response.Content.ReadAsStringAsync();

			if (!response.IsSuccessStatusCode)
			{
				var errorMsg = ParseCoreErrorMessage(response.StatusCode, body);
				_logger.LogWarning("Core returned {Status} for mesh job: {Body}", response.StatusCode, body);
				await MarkJobFailedAsync(job, errorMsg);
				return (false, errorMsg, null);
			}

			// 7) Parse response
			CoreJobDto? coreJob;
			try
			{
				coreJob = JsonSerializer.Deserialize<CoreJobDto>(body, new JsonSerializerOptions
				{
					PropertyNameCaseInsensitive = true
				});
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Failed to deserialize Core mesh job response.");
				await MarkJobFailedAsync(job, "Failed to deserialize Core Job.");
				return (false, "Failed to deserialize Core Job.", null);
			}

			if (coreJob is null)
			{
				await MarkJobFailedAsync(job, "Lovamap Core returned empty body.");
				return (false, "Lovamap Core returned empty body.", null);
			}

			job.IsSubmittedToCore = true;
			await _context.SaveChangesAsync();

			var mapped = _modelMapper.MapToJob(coreJob);
			mapped.JobType = JobType.MeshProcessing;
			return (true, null, mapped);
		}

		public async Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitLovamapFromSourceJob(LovamapFromSourceJobDto dto)
		{
			// 1) Look up the source job
			var sourceJob = await _jobRepository.GetJobByIdAsync(dto.SourceJobId);
			if (sourceJob == null)
				return (false, "Source job not found.", null);

			// 2) Validate: must be completed ParticleSegmentation
			if (sourceJob.Status != JobStatus.Completed)
				return (false, "Source job is not completed.", null);

			if (sourceJob.JobType != JobType.ParticleSegmentation)
				return (false, "Source job is not a ParticleSegmentation job.", null);

			if (sourceJob.ObjectCount == 0)
				return (false, "The segmentation found no objects, so there is nothing to analyze.", null);

			// 3) Create new GW job record
			var job = new Job
			{
				Id = Guid.NewGuid(),
				JobType = JobType.Lovamap,
				CreatorId = dto.CreatorId,
				SubmittedAt = DateTime.UtcNow,
				Status = JobStatus.Pending,
				SourceJobId = dto.SourceJobId.ToString(),
				// Same particles, so the same reference applies. A copy: each job's can then change on its own.
				SizeReference = sourceJob.SizeReference == null ? null : JsonDocument.Parse(sourceJob.SizeReference.RootElement.GetRawText()),
			};
			_jobRepository.Add(job);
			await _context.SaveChangesAsync();

			// 4) Prepare upload token + URL for Core callback
			var uploadToken = _jwtGeneratorHelper.GenerateUploadJwt(job.Id.ToString(), job.CreatorId);
			var uploadUrl = _configuration["LOVAMAP_GW:URL"] + $"/jobs/{job.Id}/upload";

			// 5) Build multipart form for Core (no file — Core resolves from sourceJobId)
			using var form = new MultipartFormDataContent();
			form.Add(new StringContent(job.Id.ToString()), "jobId");
			form.Add(new StringContent("Lovamap"), "jobType");
			form.Add(new StringContent(dto.SourceJobId.ToString()), "sourceJobId");
			form.Add(new StringContent(string.IsNullOrWhiteSpace(dto.Dx) ? "1" : dto.Dx), "dx");
			form.Add(new StringContent(dto.GenerateMesh.ToString().ToLower()), "generateMesh");
			form.Add(new StringContent(dto.ClusterExteriorPores.ToString().ToLower()), "clusterExteriorPores");
			form.Add(new StringContent(uploadUrl), "uploadUrl");
			form.Add(new StringContent(uploadToken), "uploadToken");

			// 6) Call Core
			HttpResponseMessage response;
			try
			{
				response = await _coreApiClient.SubmitJobAsync(form);
			}
			catch (HttpRequestException ex)
			{
				_logger.LogError(ex, "Lovamap Core unreachable for lovamap-from-source job.");
				await MarkJobFailedAsync(job, "Lovamap Core could not be reached");
				return (false, "Lovamap Core could not be reached", null);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Unexpected error submitting lovamap-from-source job to Core.");
				await MarkJobFailedAsync(job, "Unexpected error communicating with Lovamap Core.");
				return (false, "Unexpected error communicating with Lovamap Core.", null);
			}

			var body = await response.Content.ReadAsStringAsync();

			if (!response.IsSuccessStatusCode)
			{
				var errorMsg = ParseCoreErrorMessage(response.StatusCode, body);
				_logger.LogWarning("Core returned {Status} for lovamap-from-source job: {Body}", response.StatusCode, body);
				await MarkJobFailedAsync(job, errorMsg);
				return (false, errorMsg, null);
			}

			// 7) Parse response
			CoreJobDto? coreJob;
			try
			{
				coreJob = JsonSerializer.Deserialize<CoreJobDto>(body, new JsonSerializerOptions
				{
					PropertyNameCaseInsensitive = true
				});
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Failed to deserialize Core lovamap-from-source job response.");
				await MarkJobFailedAsync(job, "Failed to deserialize Core Job.");
				return (false, "Failed to deserialize Core Job.", null);
			}

			if (coreJob is null)
			{
				await MarkJobFailedAsync(job, "Lovamap Core returned empty body.");
				return (false, "Lovamap Core returned empty body.", null);
			}

			job.IsSubmittedToCore = true;
			await _context.SaveChangesAsync();

			var mapped = _modelMapper.MapToJob(coreJob);
			mapped.JobType = JobType.Lovamap;
			mapped.SourceJobId = dto.SourceJobId.ToString();
			return (true, null, mapped);
		}

		public async Task<(bool Succeeded, string? ErrorMessage, int? ScaffoldGroupId, int? ScaffoldId)> SaveResultAsScaffoldAsync(
			Guid jobId, SaveLovamapResultDto dto, string userId, bool isAdmin)
		{
			// 1) Fetch and validate job
			var job = await _jobRepository.GetJobByIdAsync(jobId);
			if (job == null)
				return (false, "Job not found.", null, null);

			if (job.Status != JobStatus.Completed)
				return (false, "Job is not completed.", null, null);

			if (job.JobType == JobType.MonolayerAnalysis)
				return (false, "A monolayer analysis cannot be saved as a scaffold.", null, null);

			if (job.CreatorId != userId && !isAdmin)
				return (false, "Unauthorized.", null, null);

			// 2) Load result JSON
			var (fileOk, fileError, resultFile) = await GetJobResultFileAsync(jobId);
			if (!fileOk || resultFile == null)
				return (false, fileError ?? "Could not load job results.", null, null);

			JsonDocument resultsJson;
			try
			{
				var jsonBytes = await System.IO.File.ReadAllBytesAsync(resultFile.FullPath);
				resultsJson = JsonDocument.Parse(jsonBytes);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Failed to parse result JSON for job {JobId}", jobId);
				return (false, "Failed to parse job result JSON.", null, null);
			}

			// 2b) Extract version + runConfiguration and store on job
			job.LovamapCoreVersion = LovamapResultMapper.GetVersion(resultsJson);
			job.RunConfiguration = LovamapResultMapper.GetRunConfiguration(resultsJson);

			// 3) Map result to scaffold DTO
			var scaffoldDto = LovamapResultMapper.MapResultToScaffold(resultsJson);
			var (meanSize, stdDev) = LovamapResultMapper.GetParticleDiameterStats(resultsJson);

			// 4) Build ScaffoldGroupToCreateDto
			var particleGroups = new List<ParticlePropertyGroupToCreateDto>();
			if (dto.Particles != null && dto.Particles.Count > 0)
			{
				for (int i = 0; i < dto.Particles.Count; i++)
				{
					var p = dto.Particles[i];
					var particleMean = i == 0 ? meanSize : 0;
					var particleStdDev = i == 0 ? stdDev : 0;

					// For experimental scaffolds, auto-determine dispersity from stats
					var dispersity = p.Dispersity;
					var sizeDistType = p.SizeDistributionType;
					if (!dto.IsSimulated)
					{
						var cv = particleMean > 0 ? particleStdDev / particleMean : 0;
						dispersity = cv < 0.05 ? "monodisperse" : "polydisperse";
						sizeDistType = "unknown";
					}

					particleGroups.Add(new ParticlePropertyGroupToCreateDto
					{
						Shape = p.Shape,
						Stiffness = p.Stiffness,
						Dispersity = dispersity,
						SizeDistributionType = sizeDistType,
						Material = p.Material,
						Proportion = p.Proportion,
						MeanSize = particleMean,
						StandardDeviationSize = particleStdDev,
						YoungsModulus = p.YoungsModulus,
					});
				}
			}
			else
			{
				// Fallback: single default particle group
				var cv = meanSize > 0 ? stdDev / meanSize : 0;
				particleGroups.Add(new ParticlePropertyGroupToCreateDto
				{
					Shape = "spheres",
					Stiffness = "rigid",
					Dispersity = cv < 0.05 ? "monodisperse" : "polydisperse",
					SizeDistributionType = "unknown",
					MeanSize = meanSize,
					StandardDeviationSize = stdDev,
					Proportion = 1,
				});
			}

			var inputGroup = new InputGroupToCreateDto
			{
				ContainerShape = dto.ContainerShape,
				ContainerDimensions = dto.ContainerDimensions,
				PackingConfiguration = dto.PackingConfiguration,
				InterlinkingMechanism = dto.InterlinkingMechanism,
				ScaffoldOccupants = dto.ScaffoldOccupants,
				ImagingMethod = dto.ImagingMethod,
				ParticlePropertyGroups = particleGroups
			};

			var sgDto = new ScaffoldGroupToCreateDto
			{
				IsSimulated = dto.IsSimulated,
				InputGroup = inputGroup,
				Scaffolds = new List<ScaffoldToCreateDto> { scaffoldDto }
			};

			int scaffoldGroupId;

			if (dto.ScaffoldGroupId == null)
			{
				// 5a) Create new group
				var (created, createError, createdGroup) =
					await _scaffoldGroupService.CreateScaffoldGroup(sgDto, userId);

				if (!created || createdGroup == null)
					return (false, createError ?? "Failed to create scaffold group.", null, null);

				scaffoldGroupId = createdGroup.Id;

				// Mark new group as private
				var groupEntity = await _context.ScaffoldGroups.FindAsync(scaffoldGroupId);
				if (groupEntity != null)
				{
					groupEntity.IsPublic = false;
					groupEntity.OriginalFileName = $"LOVAMAP Job {jobId}";
				}
			}
			else
			{
				// 5b) Append to existing group
				scaffoldGroupId = dto.ScaffoldGroupId.Value;

				var (appended, appendError, _) =
					await _scaffoldGroupService.AppendScaffoldsToGroup(scaffoldGroupId, sgDto, userId);

				if (!appended)
					return (false, appendError ?? "Failed to append scaffold to group.", null, null);

				// Update the group's InputGroup particle properties
				var groupEntity = await _context.ScaffoldGroups
					.Include(g => g.InputGroup)
						.ThenInclude(ig => ig.ParticlePropertyGroups)
					.FirstOrDefaultAsync(g => g.Id == scaffoldGroupId);

				if (groupEntity?.InputGroup != null)
				{
					groupEntity.InputGroup.InterlinkingMechanism = dto.InterlinkingMechanism;
					groupEntity.InputGroup.ScaffoldOccupants = dto.ScaffoldOccupants;
					groupEntity.InputGroup.ImagingMethod = dto.ImagingMethod;

					// Update particle property groups from DTO
					if (dto.Particles != null && dto.Particles.Count > 0)
					{
						var existingPpgs = groupEntity.InputGroup.ParticlePropertyGroups.ToList();
						for (int i = 0; i < dto.Particles.Count; i++)
						{
							var p = dto.Particles[i];
							if (i < existingPpgs.Count)
							{
								existingPpgs[i].Shape = p.Shape;
								existingPpgs[i].Stiffness = p.Stiffness;
								existingPpgs[i].Dispersity = p.Dispersity;
								existingPpgs[i].Material = p.Material;
								existingPpgs[i].YoungsModulus = p.YoungsModulus;
								existingPpgs[i].MeanSize = i == 0 ? meanSize : existingPpgs[i].MeanSize;
								existingPpgs[i].StandardDeviationSize = i == 0 ? stdDev : existingPpgs[i].StandardDeviationSize;
							}
						}
					}
				}
			}

			// 6) Link job ↔ scaffold
			var scaffold = await _context.Scaffolds
				.Where(s => s.ScaffoldGroupId == scaffoldGroupId)
				.OrderByDescending(s => s.Id)
				.FirstOrDefaultAsync();

			if (scaffold != null)
			{
				scaffold.LatestJobId = jobId;
				job.ScaffoldId = scaffold.Id;
			}

			await _context.SaveChangesAsync();

			// 7) Auto-create domain entities from job meshes
			if (scaffold != null)
			{
				await CreateDomainsFromJobMeshesAsync(job, scaffold.Id, resultsJson);
			}

			return (true, null, scaffoldGroupId, scaffold?.Id);
		}

		public async Task<MeshStatusDto> GetMeshJobStatusesAsync(Guid jobId)
		{
			var job = await _jobRepository.GetJobByIdAsync(jobId);
			if (job == null)
				return new MeshStatusDto();

			var result = new MeshStatusDto();

			// Fetch children of the lovamap job (pore mesh-unite, and possibly mesh-gen for standalone)
			var lovamapChildren = await FetchChildJobsFromCoreAsync(jobId.ToString());

			if (lovamapChildren == null)
			{
				// Core is unreachable — report as unavailable
				result.PoreMeshStatus = "Unavailable";
				result.ParticleMeshStatus = "Unavailable";
				return result;
			}

			// Pore mesh: child whose jobId contains "mesh-unite"
			var poreMeshChild = lovamapChildren.FirstOrDefault(c =>
				c.JobId != null && c.JobId.Contains("mesh-unite"));
			result.PoreMeshStatus = poreMeshChild != null
				? ((JobStatus)poreMeshChild.Status).ToString()
				: null;

			// Particle mesh: depends on whether this is a chained or standalone job
			if (!string.IsNullOrEmpty(job.SourceJobId))
			{
				// Chained from segmentation — particle mesh is a child of the source job
				var sourceChildren = await FetchChildJobsFromCoreAsync(job.SourceJobId);
				if (sourceChildren == null)
				{
					result.ParticleMeshStatus = "Unavailable";
				}
				else
				{
					var particleMeshChild = sourceChildren.FirstOrDefault(c =>
						c.JobId != null && c.JobId.Contains("mesh-gen"));
					result.ParticleMeshStatus = particleMeshChild != null
						? ((JobStatus)particleMeshChild.Status).ToString()
						: null;
				}
			}
			else
			{
				// Standalone — particle mesh is a child of the lovamap job itself
				var particleMeshChild = lovamapChildren.FirstOrDefault(c =>
					c.JobId != null && c.JobId.Contains("mesh-gen"));
				result.ParticleMeshStatus = particleMeshChild != null
					? ((JobStatus)particleMeshChild.Status).ToString()
					: null;
			}

			return result;
		}

		private async Task<List<CoreJobDto>?> FetchChildJobsFromCoreAsync(string parentJobId)
		{
			try
			{
				var response = await _coreApiClient.GetJobChildrenAsync(parentJobId);

				if (!response.IsSuccessStatusCode)
				{
					_logger.LogWarning("Core returned {Status} for children of job {JobId}", response.StatusCode, parentJobId);
					return response.StatusCode == System.Net.HttpStatusCode.NotFound
						? new List<CoreJobDto>()
						: null;
				}

				var body = await response.Content.ReadAsStringAsync();
				var children = JsonSerializer.Deserialize<List<CoreJobDto>>(body, new JsonSerializerOptions
				{
					PropertyNameCaseInsensitive = true
				});

				return children ?? new List<CoreJobDto>();
			}
			catch (HttpRequestException ex)
			{
				_logger.LogWarning(ex, "Core unreachable when fetching children for job {JobId}", parentJobId);
				return null; // Core is down
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to fetch children for job {JobId}", parentJobId);
				return null;
			}
		}

		private async Task CreateDomainsFromJobMeshesAsync(Job job, int scaffoldId, JsonDocument resultsJson)
		{
			var domainSize = LovamapResultMapper.GetDomainSize(resultsJson) ?? "N/A";
			var voxelSize = LovamapResultMapper.GetDx(resultsJson);
			var voxelCount = LovamapResultMapper.GetNumVoxels(resultsJson);

			// Pore mesh: fetch from Core using the LOVAMAP job ID
			try
			{
				var (poreOk, _, poreMeshBytes) = await FetchJobMeshFromCoreAsync(job.Id.ToString());
				if (poreOk && poreMeshBytes != null && poreMeshBytes.Length > 0)
				{
					var (_, finalPath) = await _domainFileService.SaveGLBToStaging(poreMeshBytes, scaffoldId);
					var poreDomain = new Domain
					{
						ScaffoldId = scaffoldId,
						Category = DomainCategory.Pores,
						MeshFilePath = finalPath,
						MeshPendingTransfer = true,
						DomainSize = domainSize,
						VoxelSize = voxelSize,
						VoxelCount = voxelCount,
						CreatedAt = DateTime.UtcNow,
						OriginalFileName = $"job_{job.Id}_pore_mesh.glb",
						Metadata = LovamapResultMapper.BuildPoreDomainMetadata(resultsJson),
					};
					_context.Domains.Add(poreDomain);
					_logger.LogInformation("Created Pores domain for scaffold {ScaffoldId} from job {JobId}", scaffoldId, job.Id);
				}
				else
				{
					_logger.LogWarning("Could not fetch pore mesh for job {JobId} — skipping Pores domain", job.Id);
				}
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to create Pores domain for scaffold {ScaffoldId}", scaffoldId);
			}

			// Particle mesh: from source ParticleSegmentation job or standalone Lovamap auto-gen
			string? particleMeshId = null;
			if (!string.IsNullOrEmpty(job.SourceJobId))
				particleMeshId = job.SourceJobId;
			else if (job.JobType == JobType.Lovamap)
				particleMeshId = job.Id.ToString() + "-mesh-gen";

			if (particleMeshId != null)
			{
				try
				{
					var (particleOk, _, particleMeshBytes) = await FetchJobMeshFromCoreAsync(particleMeshId);
					if (particleOk && particleMeshBytes != null && particleMeshBytes.Length > 0)
					{
						var (_, finalPath) = await _domainFileService.SaveGLBToStaging(particleMeshBytes, scaffoldId);
						var particleDomain = new Domain
						{
							ScaffoldId = scaffoldId,
							Category = DomainCategory.Particles,
							MeshFilePath = finalPath,
							MeshPendingTransfer = true,
							DomainSize = domainSize,
							VoxelSize = voxelSize,
							VoxelCount = voxelCount,
							CreatedAt = DateTime.UtcNow,
							OriginalFileName = $"job_{job.Id}_particle_mesh.glb",
							Metadata = LovamapResultMapper.BuildParticleDomainMetadata(resultsJson),
						};
						_context.Domains.Add(particleDomain);
						_logger.LogInformation("Created Particles domain for scaffold {ScaffoldId} from mesh {MeshId}", scaffoldId, particleMeshId);
					}
					else
					{
						_logger.LogWarning("Could not fetch particle mesh {MeshId} — skipping Particles domain", particleMeshId);
					}
				}
				catch (Exception ex)
				{
					_logger.LogWarning(ex, "Failed to create Particles domain for scaffold {ScaffoldId}", scaffoldId);
				}
			}

			try
			{
				await _context.SaveChangesAsync();
			}
			catch (Exception ex)
			{
				_logger.LogWarning(ex, "Failed to persist domain entities for scaffold {ScaffoldId}", scaffoldId);
			}
		}

		// public async Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitJob(
		// 	JobSubmissionDto dto)
		// {
		// 	var client = _httpClientFactory.CreateClient();
		// 	var lovamapCoreUrl = _configuration["LOVAMAP_CORE:URL"];
		// 	var requestUrl = lovamapCoreUrl + "/jobs";
		// 	using var form = new MultipartFormDataContent();

		// 	if (dto.CsvFile != null)
		// 	{
		// 		var csvStream = dto.CsvFile.OpenReadStream();
		// 		var csvContent = new StreamContent(csvStream);
		// 		csvContent.Headers.ContentType = new MediaTypeHeaderValue("text/csv");
		// 		form.Add(csvContent, "file", dto.CsvFile.FileName);
		// 	}

		// 	if (dto.DatFile != null)
		// 	{
		// 		var datStream = dto.DatFile.OpenReadStream();
		// 		var datContent = new StreamContent(datStream);
		// 		datContent.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
		// 		form.Add(datContent, "file", dto.DatFile.FileName);
		// 	}

		// 	var job = _modelMapper.MapToJob(dto);
		// 	_jobRepository.Add(job);
		// 	await _context.SaveChangesAsync();

		// 	var uploadToken = _jwtGeneratorHelper.GenerateUploadJwt(job.Id.ToString(), job.CreatorId);
		// 	var uploadUrl = _configuration["LOVAMAP_GW:URL"] + $"/jobs/{job.Id}/upload";

		// 	Console.WriteLine($"[DEBUG] uploadToken: {uploadToken}, uploadUrl: {uploadUrl}");

		// 	// Add form parameters: jobId, dxValue, uploadUrl and token
		// 	form.Add(new StringContent(job.Id.ToString()), "jobId");
		// 	form.Add(new StringContent(string.IsNullOrWhiteSpace(dto.Dx) ? "1" : dto.Dx), "dx");
		// 	form.Add(new StringContent(uploadUrl), "uploadUrl");
    	// 	form.Add(new StringContent(uploadToken), "uploadToken");

		// 	try
		// 	{
		// 		Console.WriteLine($"[DEBUG] Sent job submission to {requestUrl}");
		// 		var response = await client.PostAsync(requestUrl, form);

		// 		if (response.IsSuccessStatusCode)
		// 		{
		// 			var responseContent = await response.Content.ReadAsStringAsync();

		// 			try
		// 			{
		// 				var coreJob = JsonSerializer.Deserialize<CoreJobDto>(responseContent, new JsonSerializerOptions
		// 				{
		// 					PropertyNameCaseInsensitive = true
		// 				});

		// 				if (coreJob == null)
		// 				{
		// 					_logger.LogWarning("Lovamap Core returned empty body.");
		// 					return (false, "Lovamap Core returned empty body.", null);
		// 				}

		// 				var mappedJob = _modelMapper.MapToJob(coreJob);

		// 				return (true, null, mappedJob);
		// 			}
		// 			catch (Exception ex)
		// 			{
		// 				_logger.LogError(ex, "Failed to deserialize job from Lovamap Core.");
		// 				return (false, "Failed to deserialize job from Lovamap Core.", null);
		// 			}
		// 		}
		// 		else
		// 		{
		// 			var content = await response.Content.ReadAsStringAsync();
		// 			_logger.LogWarning($"Lovamap Core returned {response.StatusCode}: {content}");
		// 			return (false, $"Lovamap Core returned {response.StatusCode}: {content}", null);
		// 		}

		// 	}
		// 	catch (HttpRequestException ex)
		// 	{
		// 		_logger.LogError(ex, $"Lovamap Core could not be reached at {requestUrl}");
		// 		return (false, $"Lovamap Core could not be reached at {requestUrl}", null);
		// 	}
		// 	catch (Exception ex)
		// 	{
		// 		_logger.LogError(ex, "Unexpected error communicating with Lovamap Core.");
		// 		return (false, "Unexpected error communicating with Lovamap Core.", null);
		// 	}
		// }
	}
}