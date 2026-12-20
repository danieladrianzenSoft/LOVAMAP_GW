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
	public class ParticleComparisonService : IParticleComparisonService
	{
		/// <summary>Enough for any user's list. Older jobs can still be linked by ID.</summary>
		private const int MaxCandidates = 200;

		// A few KB to under 100 KB per job. Kept while in use, and refreshed now and then in case core was fixed.
		private static readonly MemoryCacheEntryOptions CacheOptions = new()
		{
			SlidingExpiration = TimeSpan.FromHours(1),
			AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(24),
		};

		private readonly ICoreApiClient _core;
		private readonly DataContext _context;
		private readonly IMemoryCache _cache;
		private readonly IModelMapper _mapper;
		private readonly ILogger<ParticleComparisonService> _logger;

		public ParticleComparisonService(ICoreApiClient core, DataContext context, IMemoryCache cache, IModelMapper mapper,
			ILogger<ParticleComparisonService> logger)
		{
			_core = core;
			_context = context;
			_cache = cache;
			_mapper = mapper;
			_logger = logger;
		}

		public static string CacheKey(Guid jobId) => $"particle-diameters:{jobId}";

		private static bool MaySee(Job job, string userId, bool isAdmin) => isAdmin || job.CreatorId == userId;

		public async Task<ParticleDiametersResult> GetParticleDiametersAsync(Job job, CancellationToken ct = default)
		{
			// Core would refuse these too, but this saves asking it, and the messages can be clearer
			if (job.JobType is not (JobType.ParticleSegmentation or JobType.MonolayerAnalysis))
				return new(400, null, "unsupported_job_type", "Particle sizes are only available for segmentation and monolayer jobs.");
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

		public async Task<List<ParticleComparisonLinkDto>> GetLinksAsync(Job job, string userId, bool isAdmin)
		{
			var links = await _context.ParticleComparisonLinks
				.Include(l => l.MonolayerJob)
				.Include(l => l.SegmentationJob)
				.Where(l => l.MonolayerJobId == job.Id || l.SegmentationJobId == job.Id)
				.OrderBy(l => l.CreatedAt)
				.AsNoTracking()
				.ToListAsync();

			return links
				.Where(l => MaySee(l.MonolayerJob!, userId, isAdmin) && MaySee(l.SegmentationJob!, userId, isAdmin))
				.Select(ToDto)
				.ToList();
		}

		private ParticleComparisonLinkDto ToDto(ParticleComparisonLink link) => new()
		{
			MonolayerJob = _mapper.MapToJobToReturnDto(link.MonolayerJob!),
			SegmentationJob = _mapper.MapToJobToReturnDto(link.SegmentationJob!),
			LinkedAt = link.CreatedAt,
		};

		public async Task<List<JobToReturnDto>> GetCandidatesAsync(Job monolayer)
		{
			var linked = _context.ParticleComparisonLinks
				.Where(l => l.MonolayerJobId == monolayer.Id)
				.Select(l => l.SegmentationJobId);

			// Failed and stopped jobs will never have particles
			var jobs = await _context.Jobs
				.Where(j => j.CreatorId == monolayer.CreatorId
					&& j.JobType == JobType.ParticleSegmentation
					&& j.Status != JobStatus.Failed && j.Status != JobStatus.Stopped
					&& !linked.Contains(j.Id))
				.OrderByDescending(j => j.SubmittedAt)
				.Take(MaxCandidates)
				.AsNoTracking()
				.ToListAsync();

			return jobs.Select(_mapper.MapToJobToReturnDto).ToList();
		}

		public async Task<ParticleComparisonLinkResult> LinkAsync(Job monolayer, string? segmentationJobId, string userId, bool isAdmin)
		{
			if (monolayer.JobType != JobType.MonolayerAnalysis)
				return new(400, null, "not_a_monolayer", "Only a monolayer analysis can be linked to segmentations.");
			if (!Guid.TryParse(segmentationJobId, out var segmentationId))
				return new(400, null, "invalid_job_id", "Please choose a segmentation job.");

			// A job the user may not see looks like one that does not exist
			var segmentation = await _context.Jobs.FirstOrDefaultAsync(j => j.Id == segmentationId);
			if (segmentation == null || !MaySee(segmentation, userId, isAdmin))
				return new(404, null, "job_not_found", "The segmentation job was not found.");
			if (segmentation.JobType != JobType.ParticleSegmentation)
				return new(400, null, "not_a_segmentation", "A monolayer can only be compared with a 3D segmentation job.");

			var link = await _context.ParticleComparisonLinks
				.FirstOrDefaultAsync(l => l.MonolayerJobId == monolayer.Id && l.SegmentationJobId == segmentationId);
			var isNew = link == null;
			if (link == null)
			{
				link = new ParticleComparisonLink
				{
					MonolayerJobId = monolayer.Id,
					SegmentationJobId = segmentationId,
					CreatedAt = DateTime.UtcNow,
					CreatedById = userId,
				};
				_context.ParticleComparisonLinks.Add(link);
				try
				{
					await _context.SaveChangesAsync();
				}
				catch (DbUpdateException)
				{
					// Perhaps linked at the same time by another request: then the result is the same
					_context.Entry(link).State = EntityState.Detached;
					link = await _context.ParticleComparisonLinks.AsNoTracking()
						.FirstOrDefaultAsync(l => l.MonolayerJobId == monolayer.Id && l.SegmentationJobId == segmentationId);
					if (link == null) throw;
					isNew = false;
				}
			}

			link.MonolayerJob = monolayer;
			link.SegmentationJob = segmentation;
			return new(isNew ? 201 : 200, ToDto(link));
		}

		public async Task<ParticleComparisonLinkResult> UnlinkAsync(Job monolayer, string segmentationJobId)
		{
			if (!Guid.TryParse(segmentationJobId, out var segmentationId))
				return new(400, null, "invalid_job_id", "Invalid segmentation job ID.");

			var link = await _context.ParticleComparisonLinks
				.FirstOrDefaultAsync(l => l.MonolayerJobId == monolayer.Id && l.SegmentationJobId == segmentationId);
			if (link == null)
				return new(404, null, "link_not_found", "These jobs are not linked.");

			_context.ParticleComparisonLinks.Remove(link);
			await _context.SaveChangesAsync();
			return new(204);
		}

		public async Task<ParticleComparisonDto> GetComparisonAsync(Job monolayer, string userId, bool isAdmin, CancellationToken ct = default)
		{
			var links = await _context.ParticleComparisonLinks
				.Include(l => l.SegmentationJob)
				.Where(l => l.MonolayerJobId == monolayer.Id)
				.OrderBy(l => l.CreatedAt)
				.AsNoTracking()
				.ToListAsync(ct);

			var members = new List<(Job Job, DateTime? LinkedAt)> { (monolayer, null) };
			members.AddRange(links
				.Where(l => MaySee(l.SegmentationJob!, userId, isAdmin))
				.Select(l => (l.SegmentationJob!, (DateTime?)l.CreatedAt)));

			// Core is asked for all of them at once. The database is not used from here on.
			var answers = await Task.WhenAll(members.Select(m => GetParticleDiametersAsync(m.Job, ct)));

			return new ParticleComparisonDto
			{
				MonolayerJobId = monolayer.Id.ToString(),
				Series = members.Zip(answers, (member, answer) => ToSeries(member.Job, member.LinkedAt, answer)).ToList(),
			};
		}

		private ParticleSeriesDto ToSeries(Job job, DateTime? linkedAt, ParticleDiametersResult answer)
		{
			var series = new ParticleSeriesDto { Job = _mapper.MapToJobToReturnDto(job), LinkedAt = linkedAt };
			if (answer.Status != 200)
			{
				(series.ErrorCode, series.ErrorMessage) = (answer.ErrorCode, answer.Message);
				return series;
			}

			try
			{
				using var doc = JsonDocument.Parse(answer.Json!);
				series.Diameters = doc.RootElement.Clone();
			}
			catch (JsonException ex)
			{
				_logger.LogWarning(ex, "Core's particle diameters of job {JobId} are not JSON", job.Id);
				(series.ErrorCode, series.ErrorMessage) = ("unreadable_result", "The particle sizes of this job could not be read.");
			}
			return series;
		}
	}
}
