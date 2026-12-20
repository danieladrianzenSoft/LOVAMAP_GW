using Data.Models;
using Infrastructure.DTOs;

namespace Services.IServices
{
	/// <summary>
	/// Core's answer to GET /jobs/{jobId}/particle-diameters. Json is set if Status is 200, otherwise
	/// ErrorCode and Message. ErrorCode is core's own where core gave one.
	/// </summary>
	public record ParticleDiametersResult(int Status, string? Json, string? ErrorCode = null, string? Message = null);

	public record SizeReferenceResult(int Status, SizeReferenceDto? Reference = null, string? ErrorCode = null, string? Message = null);

	/// <summary>
	/// The particle sizes of segmentation and monolayer jobs, and the reference sizes that a segmentation's page
	/// draws over its own. The callers have already checked that the user may see the job they pass in.
	/// </summary>
	public interface IParticleSizeService
	{
		/// <summary>From core, kept in memory for completed jobs, whose results do not change.</summary>
		Task<ParticleDiametersResult> GetParticleDiametersAsync(Job job, CancellationToken ct = default);

		/// <summary>The reference of a segmentation job, or null if it has none.</summary>
		SizeReferenceDto? GetReference(Job job);

		/// <summary>Sets or replaces it, from a monolayer job the user may see or from diameters in µm.</summary>
		Task<SizeReferenceResult> SetReferenceAsync(Job segmentation, SetSizeReferenceDto dto, string userId, bool isAdmin, CancellationToken ct = default);

		Task RemoveReferenceAsync(Job segmentation);

		/// <summary>Completed monolayer jobs of the segmentation's owner, newest first.</summary>
		Task<List<SizeReferenceOptionDto>> GetReferenceOptionsAsync(Job segmentation);
	}
}
