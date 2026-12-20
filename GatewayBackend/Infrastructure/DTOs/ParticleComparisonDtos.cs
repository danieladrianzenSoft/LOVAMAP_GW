using System.Text.Json;

namespace Infrastructure.DTOs
{
	public class LinkParticleComparisonDto
	{
		/// <summary>The gateway ID of the 3D segmentation job to compare the monolayer with.</summary>
		public string? SegmentationJobId { get; set; }
	}

	/// <summary>A monolayer job and a segmentation job whose particle sizes are compared.</summary>
	public class ParticleComparisonLinkDto
	{
		public JobToReturnDto MonolayerJob { get; set; } = null!;
		public JobToReturnDto SegmentationJob { get; set; } = null!;
		public DateTime LinkedAt { get; set; }
	}

	/// <summary>
	/// The particle sizes of one job in a comparison. Either Diameters (core's answer to particle-diameters,
	/// unchanged) or ErrorCode and ErrorMessage are set, so that one job that fails does not hide the others.
	/// </summary>
	public class ParticleSeriesDto
	{
		public JobToReturnDto Job { get; set; } = null!;
		/// <summary>When the job was linked to the monolayer. Null for the monolayer itself.</summary>
		public DateTime? LinkedAt { get; set; }
		public JsonElement? Diameters { get; set; }
		public string? ErrorCode { get; set; }
		public string? ErrorMessage { get; set; }
	}

	public class ParticleComparisonDto
	{
		public string MonolayerJobId { get; set; } = "";
		/// <summary>The monolayer first, then the linked segmentations, oldest link first.</summary>
		public List<ParticleSeriesDto> Series { get; set; } = new();
	}
}
