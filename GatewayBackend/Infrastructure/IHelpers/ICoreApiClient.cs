
namespace Infrastructure.IHelpers
{
	public interface ICoreApiClient
	{
		Task<HttpResponseMessage> SubmitJobAsync(MultipartFormDataContent form, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobRawResultAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobStatusAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobMeshAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobChildrenAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobLogsAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobPreviewListAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobPreviewFileAsync(string jobId, string filename, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobInputFileAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetToolVersionsAsync(CancellationToken ct = default);
		/// <summary>GET /changelog: the release notes of the versions deployed in this environment.</summary>
		Task<HttpResponseMessage> GetChangelogAsync(CancellationToken ct = default);
		/// <summary>As SubmitJobAsync, with enough time for an upload of 1 GB.</summary>
		Task<HttpResponseMessage> SubmitLargeJobAsync(MultipartFormDataContent form, CancellationToken ct = default);
		Task<HttpResponseMessage> GetComputeUsageAsync(string userId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobOutputsAsync(string jobId, CancellationToken ct = default);
		Task<HttpResponseMessage> GetJobOutputFileAsync(string jobId, string name, CancellationToken ct = default);
		Task<HttpResponseMessage> CancelJobAsync(string jobId, CancellationToken ct = default);
		/// <summary>The diameter of every particle of a segmentation or monolayer job, in the same form for both.</summary>
		Task<HttpResponseMessage> GetJobParticleDiametersAsync(string jobId, CancellationToken ct = default);
	}
}