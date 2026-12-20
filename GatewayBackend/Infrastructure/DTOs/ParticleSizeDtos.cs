namespace Infrastructure.DTOs
{
	/// <summary>
	/// Particle sizes measured another way, drawn over a segmentation's or LOVAMAP job's own on its job page.
	/// Stored on the job as a copy. A LOVAMAP job made from a segmentation starts with a copy of the segmentation's.
	/// </summary>
	public class SizeReferenceDto
	{
		/// <summary>"monolayer" or "csv"</summary>
		public string Source { get; set; } = "";
		/// <summary>What the user sees: the monolayer's file name, or the CSV's.</summary>
		public string Name { get; set; } = "";
		/// <summary>Monolayer only: the job the sizes were copied from. It may have been deleted since.</summary>
		public string? MonolayerJobId { get; set; }
		/// <summary>Monolayer only: "cellpose" or "circles"</summary>
		public string? Method { get; set; }
		/// <summary>Monolayer only, as core gives it, e.g. "equivalentCircle"</summary>
		public string? DiameterDefinition { get; set; }
		/// <summary>Monolayer only: particles at the image border that the analysis left out, so they are not in Diameters.</summary>
		public int? EdgeExcludedCount { get; set; }
		/// <summary>In µm</summary>
		public List<double> Diameters { get; set; } = new();
		public DateTime SetAt { get; set; }
	}

	/// <summary>Either MonolayerJobId, or FileName and Diameters (in µm, read from a CSV by the page).</summary>
	public class SetSizeReferenceDto
	{
		public string? MonolayerJobId { get; set; }
		public string? FileName { get; set; }
		public List<double>? Diameters { get; set; }
	}

	/// <summary>A monolayer job that can be the reference of a segmentation.</summary>
	public class SizeReferenceOptionDto
	{
		public string Id { get; set; } = "";
		public string? FileName { get; set; }
		public string? Method { get; set; }
		public int? ObjectCount { get; set; }
		public DateTime SubmittedAt { get; set; }
	}
}
