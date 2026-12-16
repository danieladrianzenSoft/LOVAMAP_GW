using System.Collections.Generic;
using System.Threading.Tasks;
using Infrastructure.DTOs;
using Infrastructure.Helpers;
using Data.Models;
using Microsoft.AspNetCore.Http;

namespace Services.IServices
{
	public interface ILovamapCoreJobService
	{
		public string GetJobResultsDir();
		Task<Job?> GetByIdAsync(Guid jobId);
		Task<(bool Succeeded, string? ErrorMessage)> UploadJobResultAsync(
			Guid jobId,
			string resultFilePath,
			string? sha256
		);
		Task<(bool Succeeded, string? ErrorMessage, JobResultFile? File)> GetJobResultFileAsync(Guid jobId);
		Task<PagedList<JobToReturnDto>> GetJobsByCreatorIdAsync(string creatorId, PagingParams pagingParams);
		Task<PagedList<JobToReturnDto>> GetAllJobsAsync(JobFilterParams filterParams);
		Task<IEnumerable<Job>> GetActiveJobsAsync();
		Task<(bool StatusChanged, Job? Job)> SyncJobStatusAsync(Guid jobId);
		Task<(bool Succeeded, string? ErrorMessage, byte[]? LogBytes)> FetchJobLogsFromCoreAsync(Guid jobId, CancellationToken ct = default);
		Task BackfillSegmentationParamsAsync(Guid jobId, CancellationToken ct = default);
		Task<(bool Succeeded, string? ErrorMessage, string? Json)> FetchPreviewListFromCoreAsync(Guid jobId, CancellationToken ct = default);
		Task<(bool Succeeded, string? ErrorMessage, byte[]? FileBytes, string? ContentType)> FetchPreviewFileFromCoreAsync(Guid jobId, string filename, CancellationToken ct = default);
		Task<Job?> TimeoutJobAsync(Guid jobId);
		Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitJob(JobSubmissionDto jobSubmissionDto);
		Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitSegmentationJob(SegmentationJobSubmissionDto dto);
		Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitMeshJob(MeshJobSubmissionDto dto);
		Task<(bool Succeeded, string? ErrorMessage, Job? Job)> SubmitLovamapFromSourceJob(LovamapFromSourceJobDto dto);
		Task<(bool Succeeded, string? ErrorMessage, Job? Job)> MarkJobCompletedAsync(Guid jobId, string resultFilePath, string sha256);
		Task<(bool Succeeded, string? ErrorMessage, byte[]? ResultBytes)>FetchRawResultFromCoreAsync(string jobId, CancellationToken cancellationToken = default);
		Task<(bool Succeeded, string? ErrorMessage, byte[]? MeshBytes)> FetchJobMeshFromCoreAsync(string jobId, CancellationToken cancellationToken = default);
		Task<(bool Succeeded, string? ErrorMessage, byte[]? MeshBytes)> FetchJobParticleMeshFromCoreAsync(Guid jobId, CancellationToken cancellationToken = default);
		Task<(bool Succeeded, string? ErrorMessage, int? ScaffoldGroupId, int? ScaffoldId)> SaveResultAsScaffoldAsync(Guid jobId, SaveLovamapResultDto dto, string userId, bool isAdmin);
		Task<MeshStatusDto> GetMeshJobStatusesAsync(Guid jobId);
		/// <summary>The caller must dispose the response.</summary>
		Task<(HttpResponseMessage? Response, string? ErrorMessage)> FetchJobInputFileFromCoreAsync(Guid jobId, CancellationToken ct = default);
		Task<(bool Succeeded, string? ErrorMessage)> CancelJobAsync(Guid jobId, CancellationToken ct = default);
		Task SaveChangesAsync();
	}
}