using Infrastructure.IHelpers;
using Microsoft.Extensions.Configuration;

namespace Infrastructure.Helpers
{
	public sealed class CoreApiClient : ICoreApiClient
	{
		private readonly HttpClient _http;
		private readonly Uri _prodBaseUri;
		private static readonly HttpRequestOptionsKey<bool> SkipCoreAuthKey =
        	new HttpRequestOptionsKey<bool>("SkipCoreAuth");

		public CoreApiClient(HttpClient http, IConfiguration config)
		{
			var baseUrl = (config["LOVAMAP_CORE:URL"] ?? "").TrimEnd('/') + "/";
			_http = http;
			_http.BaseAddress = new Uri(baseUrl);
			_http.Timeout = TimeSpan.FromMinutes(5);

			// Prod base URL for debug/result pulls
			var prodUrl = (config["LOVAMAP_CORE:URL_PROD"] ?? baseUrl).TrimEnd('/') + "/";
			_prodBaseUri = new Uri(prodUrl);
		}

		public Task<HttpResponseMessage> SubmitJobAsync(MultipartFormDataContent form, CancellationToken ct = default)
		{
			Console.WriteLine($"CoreApiClient BaseAddress: {_http.BaseAddress}");
			return _http.PostAsync("jobs", form, ct);
		}

		public Task<HttpResponseMessage> GetJobStatusAsync(string jobId, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/by-jobid/{jobId}", ct);
		}

		public Task<HttpResponseMessage> GetJobMeshAsync(string jobId, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/mesh", ct);
		}

		public Task<HttpResponseMessage> GetJobChildrenAsync(string jobId, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/children", ct);
		}

		public Task<HttpResponseMessage> GetJobLogsAsync(string jobId, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/logs", ct);
		}

		public Task<HttpResponseMessage> GetJobPreviewListAsync(string jobId, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/previews", ct);
		}

		public Task<HttpResponseMessage> GetJobPreviewFileAsync(string jobId, string filename, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/previews/{filename}", ct);
		}

		public Task<HttpResponseMessage> GetJobRawResultAsync(string jobId, CancellationToken ct = default)
		{
			// Adjust this path to match whatever endpoint you add on lovamap_core
			var relativePath = $"jobs/{jobId}/raw-results";

			// Use absolute URI so we bypass BaseAddress and explicitly hit prod
			var uri = new Uri(_prodBaseUri, relativePath);
			var request = new HttpRequestMessage(HttpMethod.Get, uri);

			Console.WriteLine($"Calling core at: {uri}");

			request.Options.Set(SkipCoreAuthKey, true);

			return _http.SendAsync(request, ct);
		}

		public Task<HttpResponseMessage> GetJobInputFileAsync(string jobId, CancellationToken ct = default)
		{
			// Not buffered: these files can be up to 1 GB
			return _http.GetAsync($"jobs/{jobId}/input-file", HttpCompletionOption.ResponseHeadersRead, ct);
		}

		public Task<HttpResponseMessage> GetToolVersionsAsync(CancellationToken ct = default)
		{
			return _http.GetAsync("info", ct);
		}

		public Task<HttpResponseMessage> CancelJobAsync(string jobId, CancellationToken ct = default)
		{
			return _http.PostAsync($"jobs/{jobId}/cancel", null, ct);
		}
	}
}

