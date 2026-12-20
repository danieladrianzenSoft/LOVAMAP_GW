using System.Text.Json;
using Data;
using Data.Models;
using Infrastructure.DTOs;
using Infrastructure.IHelpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;
using Services.IServices;

namespace Services.Services
{
	public class ParticleSizeService : IParticleSizeService
	{
		/// <summary>More than any image has. Keeps the stored copy small.</summary>
		public const int MaxReferenceDiameters = 100_000;
		private const int MaxOptions = 200;

		// A few KB to under 100 KB per job. Kept while in use, and refreshed now and then in case core was fixed.
		private static readonly MemoryCacheEntryOptions CacheOptions = new()
		{
			SlidingExpiration = TimeSpan.FromHours(1),
			AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(24),
		};

		private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

		private readonly ICoreApiClient _core;
		private readonly DataContext _context;
		private readonly IMemoryCache _cache;
		private readonly ILogger<ParticleSizeService> _logger;

		public ParticleSizeService(ICoreApiClient core, DataContext context, IMemoryCache cache, ILogger<ParticleSizeService> logger)
		{
			_core = core;
			_context = context;
			_cache = cache;
			_logger = logger;
		}

		/// <summary>The jobs core measures particles for. Mesh processing jobs have none.</summary>
		public static bool HasParticleSizes(Job job) =>
			job.JobType is JobType.ParticleSegmentation or JobType.Lovamap or JobType.MonolayerAnalysis;

		/// <summary>The jobs whose own sizes can be compared with a reference: the 3D ones.</summary>
		public static bool CanHaveReference(Job job) => job.JobType is JobType.ParticleSegmentation or JobType.Lovamap;

		public static string CacheKey(Guid jobId) => $"particle-diameters:{jobId}";

		public async Task<ParticleDiametersResult> GetParticleDiametersAsync(Job job, CancellationToken ct = default)
		{
			// Core would refuse these too, but this saves asking it, and the messages can be clearer
			if (!HasParticleSizes(job))
				return new(400, null, "unsupported_job_type", "Particle sizes are only available for segmentation, LOVAMAP and monolayer jobs.");
			if (job.Status != JobStatus.Completed)
				return new(400, null, "job_not_completed", "The job has not completed, so there are no particle sizes yet.");

			var key = CacheKey(job.Id);
			if (_cache.TryGetValue(key, out string? cached) && cached != null)
				return new(200, cached);

			try
			{
				using var response = await _core.GetJobParticleDiametersAsync(job.Id.ToString(), ct);
				var body = await response.Content.ReadAsStringAsync(ct);
				if (response.IsSuccessStatusCode)
				{
					_cache.Set(key, body, CacheOptions); // completed jobs do not change
					return new(200, body);
				}

				var (code, message) = ReadCoreError(body);
				var status = (int)response.StatusCode;
				_logger.LogWarning("Core answered {Status} {Code} for the particle diameters of job {JobId}", status, code, job.Id);
				return status switch
				{
					400 => new(400, null, code ?? "refused_by_core", message ?? "The processing server cannot give the particle sizes of this job."),
					404 => new(404, null, code ?? "not_found_in_core", message ?? "The processing server does not have this job."),
					_ => new(502, null, code ?? "core_error", message ?? $"The processing server answered {status}."),
				};
			}
			catch (Exception ex) when (!ct.IsCancellationRequested)
			{
				_logger.LogWarning(ex, "Failed to get the particle diameters of job {JobId} from core", job.Id);
				return new(503, null, "core_unavailable", "The processing server could not be reached. Please try again later.");
			}
		}

		/// <summary>Core's errors are { error, message }. Some 404s have no body.</summary>
		private static (string? Code, string? Message) ReadCoreError(string body)
		{
			try
			{
				using var doc = JsonDocument.Parse(body);
				var root = doc.RootElement;
				if (root.ValueKind != JsonValueKind.Object) return (null, null);
				string? Text(string name) => root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
					? value.GetString() : null;
				return (Text("error"), Text("message"));
			}
			catch (JsonException)
			{
				return (null, null);
			}
		}

		public SizeReferenceDto? GetReference(Job job)
		{
			if (job.SizeReference == null) return null;
			try
			{
				return job.SizeReference.Deserialize<SizeReferenceDto>(Json);
			}
			catch (JsonException ex)
			{
				_logger.LogWarning(ex, "The size reference of job {JobId} cannot be read", job.Id);
				return null;
			}
		}

		public async Task<SizeReferenceResult> SetReferenceAsync(Job segmentation, SetSizeReferenceDto dto, string userId, bool isAdmin,
			CancellationToken ct = default)
		{
			// The code predates LOVAMAP jobs having a reference, and is kept for the page
			if (!CanHaveReference(segmentation))
				return new(400, null, "not_a_segmentation", "Only a 3D segmentation or a LOVAMAP job can have reference particle sizes.");

			var hasMonolayer = !string.IsNullOrWhiteSpace(dto.MonolayerJobId);
			if (hasMonolayer == (dto.Diameters != null))
				return new(400, null, "invalid_reference", "Choose a monolayer analysis job or upload a CSV file.");

			var (reference, error) = hasMonolayer
				? await FromMonolayerAsync(dto.MonolayerJobId!, userId, isAdmin, ct)
				: FromDiameters(dto.FileName, dto.Diameters!);
			if (reference == null) return error!;

			var job = await _context.Jobs.FirstAsync(j => j.Id == segmentation.Id, ct);
			job.SizeReference = JsonSerializer.SerializeToDocument(reference, Json);
			await _context.SaveChangesAsync(ct);
			return new(200, reference);
		}

		private async Task<(SizeReferenceDto? Reference, SizeReferenceResult? Error)> FromMonolayerAsync(string monolayerJobId, string userId,
			bool isAdmin, CancellationToken ct)
		{
			// A job the user may not see looks like one that does not exist
			var monolayer = Guid.TryParse(monolayerJobId, out var id) ? await _context.Jobs.AsNoTracking().FirstOrDefaultAsync(j => j.Id == id, ct) : null;
			if (monolayer == null || (!isAdmin && monolayer.CreatorId != userId))
				return (null, new(404, null, "job_not_found", "The monolayer analysis job was not found."));
			if (monolayer.JobType != JobType.MonolayerAnalysis)
				return (null, new(400, null, "not_a_monolayer", "Choose a monolayer analysis job."));

			var answer = await GetParticleDiametersAsync(monolayer, ct);
			if (answer.Status != 200) return (null, new(answer.Status, null, answer.ErrorCode, answer.Message));

			using var doc = JsonDocument.Parse(answer.Json!);
			var root = doc.RootElement;
			string? Text(string name) => root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

			if (Text("unit") == "px")
				return (null, new(400, null, "pixel_units",
					"The pixel size of this monolayer is unknown, so its sizes are in pixels. Run it again with the pixel size."));

			var diameters = root.TryGetProperty("particles", out var particles) && particles.ValueKind == JsonValueKind.Array
				? particles.EnumerateArray()
					.Where(p => p.ValueKind == JsonValueKind.Object && p.TryGetProperty("diameter", out var d) && d.ValueKind == JsonValueKind.Number)
					.Select(p => p.GetProperty("diameter").GetDouble())
					.Where(d => double.IsFinite(d) && d > 0)
					.ToList()
				: new List<double>();
			if (diameters.Count == 0)
				return (null, new(400, null, "no_particles", "No particles were measured in this monolayer."));

			return (new SizeReferenceDto
			{
				Source = "monolayer",
				Name = monolayer.InputFileName ?? monolayer.Id.ToString()[..8],
				MonolayerJobId = monolayer.Id.ToString(),
				Method = Text("method"),
				DiameterDefinition = Text("diameterDefinition"),
				EdgeExcludedCount = root.TryGetProperty("edgeExcludedCount", out var excluded) && excluded.ValueKind == JsonValueKind.Number
					? excluded.GetInt32() : null,
				Diameters = diameters,
				SetAt = DateTime.UtcNow,
			}, null);
		}

		private static (SizeReferenceDto? Reference, SizeReferenceResult? Error) FromDiameters(string? fileName, List<double> diameters)
		{
			if (diameters.Count == 0)
				return (null, new(400, null, "invalid_diameters", "The file has no diameters."));
			if (diameters.Count > MaxReferenceDiameters)
				return (null, new(400, null, "invalid_diameters", $"The file has more than {MaxReferenceDiameters:N0} diameters."));
			if (diameters.Any(d => !double.IsFinite(d) || d <= 0))
				return (null, new(400, null, "invalid_diameters", "All diameters must be numbers greater than 0."));

			// Only the name, also from a Windows path, which Path.GetFileName does not split on Linux
			var name = (fileName ?? "").Trim().Split('/', '\\').Last();
			return (new SizeReferenceDto
			{
				Source = "csv",
				Name = string.IsNullOrEmpty(name) ? "Uploaded file" : name.Length > 200 ? name[..200] : name,
				Diameters = diameters,
				SetAt = DateTime.UtcNow,
			}, null);
		}

		public async Task RemoveReferenceAsync(Job segmentation)
		{
			var job = await _context.Jobs.FirstAsync(j => j.Id == segmentation.Id);
			job.SizeReference = null;
			await _context.SaveChangesAsync();
		}

		public async Task<List<SizeReferenceOptionDto>> GetReferenceOptionsAsync(Job segmentation)
		{
			var jobs = await _context.Jobs.AsNoTracking()
				.Where(j => j.CreatorId == segmentation.CreatorId && j.JobType == JobType.MonolayerAnalysis && j.Status == JobStatus.Completed)
				.OrderByDescending(j => j.SubmittedAt)
				.Take(MaxOptions)
				.ToListAsync();

			return jobs.Select(j => new SizeReferenceOptionDto
			{
				Id = j.Id.ToString(),
				FileName = j.InputFileName,
				Method = j.SegmentationParams?.RootElement.TryGetProperty("method", out var method) == true ? method.GetString() : "cellpose",
				ObjectCount = j.ObjectCount,
				SubmittedAt = j.SubmittedAt,
			}).ToList();
		}
	}
}
