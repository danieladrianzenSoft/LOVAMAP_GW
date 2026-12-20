using Microsoft.AspNetCore.Mvc;
using Infrastructure.DTOs;
using Infrastructure.Helpers;
using Services.IServices;
using API.Models;
using API.Extensions;
using Data.Models;
using Microsoft.AspNetCore.Authorization;
using Infrastructure.IHelpers;

namespace API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class JobsController : ControllerBase
{
	private readonly ILogger<JobsController> _logger;
	private readonly ILovamapCoreJobService _jobService;
	private readonly IConfiguration _configuration;
	private readonly IUserService _userService;
	private readonly IUserAuthHelper _userAuthHelper;
	private readonly IModelMapper _modelMapper;
	private readonly IBiomatchaJobService _biomatcha;
	private readonly IMonolayerJobService _monolayer;
	private readonly IParticleComparisonService _comparison;

	public JobsController(ILogger<JobsController> logger, ILovamapCoreJobService jobService, IConfiguration configuration, IUserService userService, IUserAuthHelper userAuthHelper, IModelMapper modelMapper, IBiomatchaJobService biomatcha, IMonolayerJobService monolayer, IParticleComparisonService comparison)
	{
		_comparison = comparison;
		_logger = logger;
		_jobService = jobService;
		_configuration = configuration;
		_userService = userService;
		_userAuthHelper = userAuthHelper;
		_modelMapper = modelMapper;
		_biomatcha = biomatcha;
		_monolayer = monolayer;
	}

	/// <summary>
	/// The job, if it belongs to the signed-in user or the user is an admin. Use this in every route
	/// that takes a job ID. Other people's jobs look like missing ones. Not 401: the UI logs out on that.
	/// </summary>
	private async Task<(Job? Job, IActionResult? Error)> FindMyJobAsync(string jobId)
	{
		if (!Guid.TryParse(jobId, out var jobGuid))
			return (null, BadRequest(new ApiResponse<string>(400, "Invalid jobId")));

		var currentUserId = _userService.GetCurrentUserId();
		if (currentUserId == null)
			return (null, Unauthorized(new ApiResponse<string>(401, "Unauthorized")));

		var job = await _jobService.GetByIdAsync(jobGuid);
		if (job == null || (job.CreatorId != currentUserId && !await _userAuthHelper.IsInRole(currentUserId, "administrator")))
			return (null, NotFound(new ApiResponse<string>(404, "Job not found")));

		return (job, null);
	}

	[AllowAnonymous]
	[HttpGet("config")]
	public IActionResult GetJobConfig()
	{
		var maxFileSizeMb = _configuration.GetValue<int>("Upload:MaxFileSizeMb", 500);
		return Ok(new { maxFileSizeMb, biomatchaMaxFileSizeMb = BiomatchaLimits.MaxFileBytes / 1_000_000 });
	}

	[AllowAnonymous]
	[HttpGet("tool-versions")]
	public async Task<IActionResult> GetToolVersions(CancellationToken ct)
	{
		try
		{
			var coreApiClient = HttpContext.RequestServices.GetRequiredService<ICoreApiClient>();
			var response = await coreApiClient.GetToolVersionsAsync(ct);

			if (!response.IsSuccessStatusCode)
			{
				_logger.LogWarning("Core /info returned {StatusCode}", response.StatusCode);
				return StatusCode(503, new ApiResponse<string>(503, "Could not retrieve tool versions from Core"));
			}

			var json = await response.Content.ReadAsStringAsync(ct);
			return Content(json, "application/json");
		}
		catch (Exception ex)
		{
			_logger.LogWarning(ex, "Failed to reach Core /info");
			return StatusCode(503, new ApiResponse<string>(503, "Core service is unavailable"));
		}
	}

	[HttpPost("submit-job")]
	public async Task<IActionResult> SubmitJob([FromForm] JobSubmissionDto jobSubmission)
	{

        var currentUserId = _userService.GetCurrentUserId();

		if (!ModelState.IsValid)
		{
			return BadRequest(new ApiResponse<string>(400, "Model state not valid"));
		}

		jobSubmission.CreatorId = currentUserId;

		var (succeeded, errorMessage, job) = await _jobService.SubmitJob(jobSubmission);

		if (succeeded && job != null)
		{
			return Ok(new ApiResponse<Job>(201, "Job submitted", job));
		}

		// Core connectivity errors → 503
		if (!string.IsNullOrEmpty(errorMessage) && errorMessage.Contains("could not be reached"))
		{
			return StatusCode(503, new ApiResponse<string>(503, errorMessage));
		}

		if (!string.IsNullOrEmpty(errorMessage))
		{
			return BadRequest(new ApiResponse<string>(400, $"Lovamap Error - {errorMessage}"));
		}

		return StatusCode(503, new ApiResponse<string>(503, "Lovamap Core did not respond"));
	}

	[HttpPost("submit-segmentation-job")]
	public async Task<IActionResult> SubmitSegmentationJob([FromForm] SegmentationJobSubmissionDto dto)
	{
		var currentUserId = _userService.GetCurrentUserId();

		if (!ModelState.IsValid)
		{
			return BadRequest(new ApiResponse<string>(400, "Model state not valid"));
		}

		dto.CreatorId = currentUserId;

		var (succeeded, errorMessage, job) = await _jobService.SubmitSegmentationJob(dto);

		if (succeeded && job != null)
		{
			return Ok(new ApiResponse<Job>(201, "Segmentation job submitted", job));
		}

		// Core connectivity errors → 503
		if (!string.IsNullOrEmpty(errorMessage) && errorMessage.Contains("could not be reached"))
		{
			return StatusCode(503, new ApiResponse<string>(503, errorMessage));
		}

		// Validation errors (bad TIF, etc.) → 400
		if (!string.IsNullOrEmpty(errorMessage))
		{
			return BadRequest(new ApiResponse<string>(400, errorMessage));
		}

		return StatusCode(503, new ApiResponse<string>(503, "Lovamap Core did not respond"));
	}

	/// <summary>
	/// 201: core has the job. 202: core did not answer, but may have it. The job is then saved as Pending and
	/// the poller finds out, so the user must not submit again. Anything else: there is no run.
	/// </summary>
	[HttpPost("submit-biomatcha-job")]
	[RequestSizeLimit(BiomatchaLimits.MaxRequestBytes)]
	[RequestFormLimits(MultipartBodyLengthLimit = BiomatchaLimits.MaxFileBytes)]
	public async Task<IActionResult> SubmitBiomatchaJob([FromForm] BiomatchaJobSubmissionDto dto)
	{
		var currentUserId = _userService.GetCurrentUserId();
		if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

		return SubmitAnswer(await _biomatcha.SubmitAsync(dto, currentUserId), "Segmentation job submitted");
	}

	/// <summary>The status codes mean the same as for BioMATCHA jobs.</summary>
	[HttpPost("submit-monolayer-job")]
	public async Task<IActionResult> SubmitMonolayerJob([FromForm] MonolayerJobSubmissionDto dto)
	{
		var currentUserId = _userService.GetCurrentUserId();
		if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

		return SubmitAnswer(await _monolayer.SubmitAsync(dto, currentUserId), "Monolayer job submitted");
	}

	private IActionResult SubmitAnswer(JobSubmitResult result, string submitted)
	{
		if (result.Job == null)
			return StatusCode(result.Status, new ApiResponse<object>(result.Status, result.ErrorMessage,
				new { resetsAt = result.QuotaResetsAt }) { ErrorCode = result.ErrorCode });

		var job = _modelMapper.MapToJobToReturnDto(result.Job);
		return result.Confirmed
			? StatusCode(201, new ApiResponse<JobToReturnDto>(201, submitted, job))
			: StatusCode(202, new ApiResponse<JobToReturnDto>(202,
				"The processing server has not confirmed this job yet. Please do not submit it again.", job));
	}

	/// <summary>Cloud GPU time that the signed-in user has left this month.</summary>
	[HttpGet("gpu-usage")]
	public async Task<IActionResult> GetGpuUsage(CancellationToken ct)
	{
		var currentUserId = _userService.GetCurrentUserId();
		if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

		var usage = await _biomatcha.GetGpuUsageAsync(currentUserId, ct);
		return usage == null
			? StatusCode(503, new ApiResponse<string>(503, "GPU usage is not available"))
			: Ok(new ApiResponse<GpuUsageDto>(200, "", usage));
	}

	[HttpPost("submit-mesh-job")]
	public async Task<IActionResult> SubmitMeshJob([FromForm] MeshJobSubmissionDto dto)
	{
		var currentUserId = _userService.GetCurrentUserId();

		if (!ModelState.IsValid)
		{
			return BadRequest(new ApiResponse<string>(400, "Model state not valid"));
		}

		dto.CreatorId = currentUserId;

		var (succeeded, errorMessage, job) = await _jobService.SubmitMeshJob(dto);

		if (succeeded && job != null)
		{
			return Ok(new ApiResponse<Job>(201, "Mesh job submitted", job));
		}

		if (!string.IsNullOrEmpty(errorMessage) && errorMessage.Contains("could not be reached"))
		{
			return StatusCode(503, new ApiResponse<string>(503, errorMessage));
		}

		if (!string.IsNullOrEmpty(errorMessage))
		{
			return BadRequest(new ApiResponse<string>(400, errorMessage));
		}

		return StatusCode(503, new ApiResponse<string>(503, "Lovamap Core did not respond"));
	}

	[HttpPost("submit-lovamap-from-source")]
	public async Task<IActionResult> SubmitLovamapFromSource([FromBody] LovamapFromSourceJobDto dto)
	{
		var currentUserId = _userService.GetCurrentUserId();

		if (!ModelState.IsValid)
		{
			return BadRequest(new ApiResponse<string>(400, "Model state not valid"));
		}

		var (sourceJob, sourceError) = await FindMyJobAsync(dto.SourceJobId.ToString());
		if (sourceJob == null) return sourceError!;

		dto.CreatorId = currentUserId;

		var (succeeded, errorMessage, job) = await _jobService.SubmitLovamapFromSourceJob(dto);

		if (succeeded && job != null)
		{
			return Ok(new ApiResponse<Job>(201, "Lovamap job submitted from source", job));
		}

		if (!string.IsNullOrEmpty(errorMessage) && errorMessage.Contains("could not be reached"))
		{
			return StatusCode(503, new ApiResponse<string>(503, errorMessage));
		}

		if (!string.IsNullOrEmpty(errorMessage))
		{
			return BadRequest(new ApiResponse<string>(400, errorMessage));
		}

		return StatusCode(503, new ApiResponse<string>(503, "Lovamap Core did not respond"));
	}

	[Authorize]
	[HttpPut("{jobId}/upload")]
	public async Task<IActionResult> UploadResult([FromRoute] string jobId, [FromBody] JobResultUploadDto body)
	{
		// 1) Sanity check: token jobId vs route
		var tokenJobId = User.FindFirst("jobId")?.Value;
		if (string.IsNullOrEmpty(tokenJobId) || tokenJobId != jobId)
		{
			_logger.LogWarning("Upload rejected: token jobId mismatch (token:{TokenJobId}, route:{RouteJobId})", tokenJobId, jobId);
			return Forbid();
		}

		if (!Guid.TryParse(jobId, out var jobGuid))
		{
			_logger.LogWarning("UploadResult: jobId {JobId} is not a valid GUID", jobId);
			return BadRequest(new { error = "Invalid jobId" });
		}

		if (string.IsNullOrWhiteSpace(body.ResultPath))
			return BadRequest(new { error = "resultPath is required" });

		var (succeeded, errorMessage) = await _jobService.UploadJobResultAsync(
			jobGuid,
			body.ResultPath,
			body.Sha256
		);

		if (!succeeded)
		{
			_logger.LogWarning("Failed to store result path for job {JobId}: {Error}", jobId, errorMessage);
			return BadRequest(new { jobId, error = errorMessage });
		}

		_logger.LogInformation("Stored result path for job {JobId}: {Path}", jobId, body.ResultPath);

		return Ok(new { jobId, path = body.ResultPath, stored = true });
	}

	[Authorize]
	[HttpGet("{jobId}/result")]
	public async Task<IActionResult> DownloadJobResult([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var (succeeded, errorMessage, file) =
			await _jobService.GetJobResultFileAsync(jobGuid);

		if (!succeeded)
			return NotFound(new { jobId, error = errorMessage });

		// Stream it to avoid loading into memory
		var stream = new FileStream(file!.FullPath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920,
			FileOptions.Asynchronous | (file.IsTemporary ? FileOptions.DeleteOnClose : FileOptions.None));
		return File(stream, file.ContentType, file.DownloadFileName);
	}

	[Authorize]
	[HttpGet("{jobId}/mesh")]
	public async Task<IActionResult> DownloadJobMesh([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var (succeeded, errorMessage, meshBytes) =
			await _jobService.FetchJobMeshFromCoreAsync(jobId, ct);

		if (!succeeded || meshBytes == null)
			return NotFound(new { jobId, error = errorMessage });

		return File(meshBytes, "model/gltf-binary", $"job_{jobId}_mesh.glb");
	}

	[Authorize]
	[HttpGet("{jobId}/particle-mesh")]
	public async Task<IActionResult> DownloadJobParticleMesh([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var (succeeded, errorMessage, meshBytes) =
			await _jobService.FetchJobParticleMeshFromCoreAsync(jobGuid, ct);

		if (!succeeded || meshBytes == null)
			return NotFound(new { jobId, error = errorMessage });

		return File(meshBytes, "model/gltf-binary", $"job_{jobId}_particle_mesh.glb");
	}

	[HttpGet("{jobId}")]
    public async Task<IActionResult> GetJob(Guid jobId, CancellationToken ct)
    {
        var (job, error) = await FindMyJobAsync(jobId.ToString());
        if (job == null) return error!;

        // One-time backfill of segmentation params from Core for old jobs
        if (job.JobType == JobType.ParticleSegmentation && job.SegmentationParams == null)
        {
            await _jobService.BackfillSegmentationParamsAsync(jobId, ct);
            job = await _jobService.GetByIdAsync(jobId);
            if (job == null) return NotFound();
        }

        return Ok(_modelMapper.MapToJobToReturnDto(job));
    }

	// 4/13 JacklynX changed - get all jobs for admin to select specific job in dataset descriptor rules
	[Authorize(Roles = "administrator")]
	[HttpGet("all")]
	public async Task<IActionResult> GetAllJobs([FromQuery] JobFilterParams filterParams)
	{
		try
		{
			var jobs = await _jobService.GetAllJobsAsync(filterParams);
			Response.AddPaginationHeader(new Pagination
			{
				CurrentPage = jobs.CurrentPage,
				ItemsPerPage = jobs.PageSize,
				TotalItems = jobs.TotalCount,
				TotalPages = jobs.TotalPages
			});
			return Ok(new ApiResponse<IEnumerable<JobToReturnDto>>(200, "", jobs));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get all jobs");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting all jobs"));
		}
	}

	[HttpPost("{jobId}/save-scaffold")]
	public async Task<IActionResult> SaveJobAsScaffold([FromRoute] string jobId, [FromBody] SaveLovamapResultDto dto)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;

		var currentUserId = _userService.GetCurrentUserId()!;
		var isAdmin = await _userAuthHelper.IsInRole(currentUserId, "administrator");

		var (succeeded, errorMessage, scaffoldGroupId, scaffoldId) =
			await _jobService.SaveResultAsScaffoldAsync(job.Id, dto, currentUserId, isAdmin);

		if (!succeeded)
			return BadRequest(new ApiResponse<string>(400, errorMessage ?? "Failed to save scaffold"));

		return Ok(new ApiResponse<object>(200, "Scaffold saved", new { scaffoldGroupId, scaffoldId }));
	}

	[HttpGet("{jobId}/mesh-status")]
	public async Task<IActionResult> GetMeshStatus([FromRoute] string jobId)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var status = await _jobService.GetMeshJobStatusesAsync(jobGuid);
		return Ok(new ApiResponse<object>(200, "", status));
	}

	[HttpGet("{jobId}/previews")]
	public async Task<IActionResult> GetJobPreviews([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var (succeeded, errorMessage, json) = await _jobService.FetchPreviewListFromCoreAsync(jobGuid, ct);

		if (!succeeded || json == null)
			return NotFound(new ApiResponse<string>(404, errorMessage ?? "Previews not available"));

		return Content(json, "application/json");
	}

	[HttpGet("{jobId}/previews/{filename}")]
	public async Task<IActionResult> GetJobPreviewFile([FromRoute] string jobId, [FromRoute] string filename, CancellationToken ct)
	{
		// Path traversal protection
		if (filename.Contains('/') || filename.Contains('\\') || filename.Contains(".."))
			return BadRequest(new ApiResponse<string>(400, "Invalid filename"));

		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var (succeeded, errorMessage, fileBytes, contentType) = await _jobService.FetchPreviewFileFromCoreAsync(jobGuid, filename, ct);

		if (!succeeded || fileBytes == null)
			return NotFound(new ApiResponse<string>(404, errorMessage ?? "Preview file not available"));

		return File(fileBytes, contentType ?? "application/octet-stream", filename);
	}

	[HttpGet("{jobId}/input")]
	public async Task<IActionResult> DownloadJobInput([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var (response, errorMessage) = await _jobService.FetchJobInputFileFromCoreAsync(jobGuid, ct);
		if (response == null)
			return NotFound(new ApiResponse<string>(404, errorMessage ?? "Input file not available"));

		// Core only knows its own name for the file. Old jobs have no original name.
		HttpContext.Response.RegisterForDispose(response);
		var extension = Path.GetExtension(response.Content.Headers.ContentDisposition?.FileName?.Trim('"'));
		return File(await response.Content.ReadAsStreamAsync(ct),
			response.Content.Headers.ContentType?.MediaType ?? "image/tiff",
			job.InputFileName ?? $"job_{jobId}_input{(string.IsNullOrEmpty(extension) ? ".tif" : extension)}");
	}

	[HttpGet("{jobId}/outputs")]
	public async Task<IActionResult> GetJobOutputs([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;

		var outputs = await _biomatcha.GetOutputsAsync(job, ct);
		return outputs == null
			? NotFound(new ApiResponse<string>(404, "Output files not available"))
			: Ok(new ApiResponse<List<JobOutputDto>>(200, "", outputs));
	}

	[HttpGet("{jobId}/outputs/{name}")]
	public async Task<IActionResult> DownloadJobOutput([FromRoute] string jobId, [FromRoute] string name, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;

		// Core also only accepts names from its own list
		if (name.Contains('/') || name.Contains('\\') || name.Contains(".."))
			return BadRequest(new ApiResponse<string>(400, "Invalid filename"));

		var (response, displayName) = await _biomatcha.GetOutputFileAsync(job, name, ct);
		if (response == null)
			return NotFound(new ApiResponse<string>(404, "Output file not available"));

		HttpContext.Response.RegisterForDispose(response);
		return File(await response.Content.ReadAsStreamAsync(ct),
			response.Content.Headers.ContentType?.MediaType ?? "application/octet-stream", displayName);
	}

	[HttpPost("{jobId}/cancel")]
	public async Task<IActionResult> CancelJob([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		var (succeeded, errorMessage) = await _jobService.CancelJobAsync(jobGuid, ct);

		if (!succeeded)
			return BadRequest(new ApiResponse<string>(400, errorMessage ?? "Cannot cancel job"));

		// 202: the final status follows
		return job.IsFollowedFromTheStart()
			? StatusCode(202, new ApiResponse<string>(202, "Cancelling the job"))
			: Ok(new ApiResponse<string>(200, "Job cancelled"));
	}

	// ---- Particle size comparison: a monolayer (2D) against 3D segmentations of the same particles ----

	private async Task<bool> IsAdminAsync(string userId) => await _userAuthHelper.IsInRole(userId, "administrator");

	private ObjectResult Failure(int status, string? errorCode, string? message) =>
		StatusCode(status, ApiResponse<string>.Fail(status, errorCode ?? "error", message ?? "Action failed"));

	/// <summary>Core's particle-diameters answer, unchanged. Kept in memory once the job has completed.</summary>
	[HttpGet("{jobId}/particle-diameters")]
	public async Task<IActionResult> GetParticleDiameters([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;

		var result = await _comparison.GetParticleDiametersAsync(job, ct);
		return result.Status == 200
			? Content(result.Json!, "application/json")
			: Failure(result.Status, result.ErrorCode, result.Message);
	}

	/// <summary>The particle sizes of a monolayer and of every segmentation linked to it, in one answer.</summary>
	[HttpGet("{jobId}/particle-comparison")]
	public async Task<IActionResult> GetParticleComparison([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		if (job.JobType != JobType.MonolayerAnalysis)
			return Failure(400, "not_a_monolayer", "Comparisons are made from a monolayer analysis.");

		var userId = _userService.GetCurrentUserId()!;
		var comparison = await _comparison.GetComparisonAsync(job, userId, await IsAdminAsync(userId), ct);
		return Ok(new ApiResponse<ParticleComparisonDto>(200, "", comparison));
	}

	/// <summary>For a monolayer: the segmentations it is compared with. For a segmentation: the monolayers.</summary>
	[HttpGet("{jobId}/comparison-links")]
	public async Task<IActionResult> GetComparisonLinks([FromRoute] string jobId)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;

		var userId = _userService.GetCurrentUserId()!;
		var links = await _comparison.GetLinksAsync(job, userId, await IsAdminAsync(userId));
		return Ok(new ApiResponse<List<ParticleComparisonLinkDto>>(200, "", links));
	}

	/// <summary>Segmentation jobs of the monolayer's owner that can still be linked to it.</summary>
	[HttpGet("{jobId}/comparison-candidates")]
	public async Task<IActionResult> GetComparisonCandidates([FromRoute] string jobId)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		if (job.JobType != JobType.MonolayerAnalysis)
			return Failure(400, "not_a_monolayer", "Only a monolayer analysis can be linked to segmentations.");

		return Ok(new ApiResponse<List<JobToReturnDto>>(200, "", await _comparison.GetCandidatesAsync(job)));
	}

	[HttpPost("{jobId}/comparison-links")]
	public async Task<IActionResult> LinkForComparison([FromRoute] string jobId, [FromBody] LinkParticleComparisonDto dto)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;

		var userId = _userService.GetCurrentUserId()!;
		var result = await _comparison.LinkAsync(job, dto.SegmentationJobId, userId, await IsAdminAsync(userId));
		return result.Link != null
			? StatusCode(result.Status, new ApiResponse<ParticleComparisonLinkDto>(result.Status, result.Status == 201 ? "Linked" : "Already linked", result.Link))
			: Failure(result.Status, result.ErrorCode, result.Message);
	}

	[HttpDelete("{jobId}/comparison-links/{segmentationJobId}")]
	public async Task<IActionResult> UnlinkFromComparison([FromRoute] string jobId, [FromRoute] string segmentationJobId)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;

		var result = await _comparison.UnlinkAsync(job, segmentationJobId);
		return result.Status == 204 ? NoContent() : Failure(result.Status, result.ErrorCode, result.Message);
	}

	[HttpGet("{jobId}/logs")]
	public async Task<IActionResult> GetJobLogs([FromRoute] string jobId, CancellationToken ct)
	{
		var (job, error) = await FindMyJobAsync(jobId);
		if (job == null) return error!;
		var jobGuid = job.Id;

		// Proxy Core's logs endpoint
		var (succeeded, errorMessage, logBytes) = await _jobService.FetchJobLogsFromCoreAsync(jobGuid, ct);

		if (!succeeded || logBytes == null)
			return NotFound(new ApiResponse<string>(404, errorMessage ?? "Logs not available"));

		return File(logBytes, "text/plain", $"job_{jobId}_logs.txt");
	}

	[HttpGet("me")]
	public async Task<IActionResult> GetJobsSubmittedByUser([FromQuery] PagingParams pagingParams)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var jobs = await _jobService.GetJobsByCreatorIdAsync(currentUserId, pagingParams);

			Response.AddPaginationHeader(new Pagination
			{
				CurrentPage = jobs.CurrentPage,
				ItemsPerPage = jobs.PageSize,
				TotalItems = jobs.TotalCount,
				TotalPages = jobs.TotalPages
			});

			return Ok(new ApiResponse<IEnumerable<JobToReturnDto>>(200, "", jobs));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the user's jobs");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the user's jobs"));
		}
	}

	[Authorize(Roles = "administrator")]
	[HttpPost("{jobId}/transfer")]
	public async Task<IActionResult> TransferJob([FromRoute] string jobId, [FromBody] TransferJobDto dto)
	{
		if (!Guid.TryParse(jobId, out var jobGuid))
			return BadRequest(new ApiResponse<string>(400, "Invalid jobId"));

		var job = await _jobService.GetByIdAsync(jobGuid);
		if (job == null)
			return NotFound(new ApiResponse<string>(404, "Job not found"));

		var targetUser = await _userAuthHelper.GetUserById(dto.TargetUserId);
		if (targetUser == null)
			return BadRequest(new ApiResponse<string>(400, "Target user not found"));

		job.CreatorId = targetUser.Id;
		await _jobService.SaveChangesAsync();

		return Ok(new ApiResponse<string>(200, $"Job transferred to {targetUser.Email}"));
	}

	[Authorize(Roles = "administrator")]
	[HttpGet("users/search")]
	public async Task<IActionResult> SearchUsers([FromQuery] string q)
	{
		if (string.IsNullOrWhiteSpace(q) || q.Length < 2)
			return Ok(new ApiResponse<IEnumerable<UserSearchResultDto>>(200, "", Array.Empty<UserSearchResultDto>()));

		var results = await _userAuthHelper.SearchUsersByEmailAsync(q.Trim(), 10);
		var dtos = results.Select(r => new UserSearchResultDto { Id = r.Id, Email = r.Email });
		return Ok(new ApiResponse<IEnumerable<UserSearchResultDto>>(200, "", dtos));
	}
}
