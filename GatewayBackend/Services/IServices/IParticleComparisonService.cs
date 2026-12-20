using Data.Models;
using Infrastructure.DTOs;

namespace Services.IServices
{
	/// <summary>
	/// Core's answer to GET /jobs/{jobId}/particle-diameters. Json is set if Status is 200, otherwise
	/// ErrorCode and Message. ErrorCode is core's own where core gave one.
	/// </summary>
	public record ParticleDiametersResult(int Status, string? Json, string? ErrorCode = null, string? Message = null);

	/// <summary>The result of linking or unlinking. Link is set when it succeeded and there is one.</summary>
	public record ParticleComparisonLinkResult(int Status, ParticleComparisonLinkDto? Link = null, string? ErrorCode = null, string? Message = null);

	/// <summary>
	/// Compares the particle sizes of a monolayer analysis (2D) with 3D segmentations of the same particles.
	/// Core measures the particles; which jobs belong together is only known here. The callers have already
	/// checked that the user may see the job they pass in. User and isAdmin decide which other jobs they may see.
	/// </summary>
	public interface IParticleComparisonService
	{
		/// <summary>From core, kept in memory for completed jobs, whose results do not change.</summary>
		Task<ParticleDiametersResult> GetParticleDiametersAsync(Job job, CancellationToken ct = default);

		/// <summary>The links of a monolayer or a segmentation job, leaving out those to jobs the user may not see.</summary>
		Task<List<ParticleComparisonLinkDto>> GetLinksAsync(Job job, string userId, bool isAdmin);

		/// <summary>Segmentation jobs of the monolayer's owner that are not linked to it yet, newest first.</summary>
		Task<List<JobToReturnDto>> GetCandidatesAsync(Job monolayer);

		/// <summary>Links the segmentation. Linking it again changes nothing and is not an error.</summary>
		Task<ParticleComparisonLinkResult> LinkAsync(Job monolayer, string? segmentationJobId, string userId, bool isAdmin);

		Task<ParticleComparisonLinkResult> UnlinkAsync(Job monolayer, string segmentationJobId);

		/// <summary>The particle sizes of the monolayer and every linked segmentation the user may see, in one answer.</summary>
		Task<ParticleComparisonDto> GetComparisonAsync(Job monolayer, string userId, bool isAdmin, CancellationToken ct = default);
	}
}
