using Infrastructure.IHelpers;
using Microsoft.Extensions.Configuration;

namespace Infrastructure.Helpers
{
	public sealed class CoreApiClient : ICoreApiClient
	{
		private readonly HttpClient _http;
		private readonly Uri _prodBaseUri;
		private readonly IHttpClientFactory _httpClientFactory;
		private readonly TimeSpan _largeUploadTimeout;

		/// <summary>Name of the HTTP client for large uploads. Needs CoreClientAuthHandler.</summary>
		public const string LargeUploadClient = "core-large-upload";
		private static readonly HttpRequestOptionsKey<bool> SkipCoreAuthKey =
        	new HttpRequestOptionsKey<bool>("SkipCoreAuth");

		public CoreApiClient(HttpClient http, IConfiguration config, IHttpClientFactory httpClientFactory)
		{
			_httpClientFactory = httpClientFactory;
			_largeUploadTimeout = BiomatchaLimits.SubmitTimeout(config);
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

			// Not buffered: a BioMATCHA labels image can be large
			return _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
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

		public Task<HttpResponseMessage> GetChangelogAsync(CancellationToken ct = default)
		{
			return _http.GetAsync("changelog", ct);
		}

		public Task<HttpResponseMessage> SubmitLargeJobAsync(MultipartFormDataContent form, CancellationToken ct = default)
		{
			var http = _httpClientFactory.CreateClient(LargeUploadClient);
			http.BaseAddress = _http.BaseAddress;
			http.Timeout = _largeUploadTimeout;
			return http.PostAsync("jobs", form, ct);
		}

		public Task<HttpResponseMessage> GetComputeUsageAsync(string userId, CancellationToken ct = default)
		{
			return _http.GetAsync($"users/me/compute-usage?endUserId={Uri.EscapeDataString(userId)}", ct);
		}

		public Task<HttpResponseMessage> GetJobOutputsAsync(string jobId, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/outputs", ct);
		}

		public Task<HttpResponseMessage> GetJobOutputFileAsync(string jobId, string name, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/outputs/{Uri.EscapeDataString(name)}", HttpCompletionOption.ResponseHeadersRead, ct);
		}

		public Task<HttpResponseMessage> CancelJobAsync(string jobId, CancellationToken ct = default)
		{
			return _http.PostAsync($"jobs/{jobId}/cancel", null, ct);
		}

		public Task<HttpResponseMessage> GetJobParticleDiametersAsync(string jobId, CancellationToken ct = default)
		{
			return _http.GetAsync($"jobs/{jobId}/particle-diameters", ct);
		}
	}
}

