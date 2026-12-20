namespace Data.Models
{
	/// <summary>
	/// Says that the particle sizes of a monolayer analysis are to be compared with those of a 3D segmentation
	/// of the same particles. Core does not know this: the link is the gateway's. One monolayer can be linked to
	/// several segmentations, for example a re-run with other settings. Deleting either job deletes the link.
	/// </summary>
	public class ParticleComparisonLink
	{
		public int Id { get; set; }
		public Guid MonolayerJobId { get; set; }
		public Job? MonolayerJob { get; set; }
		public Guid SegmentationJobId { get; set; }
		public Job? SegmentationJob { get; set; }
		public DateTime CreatedAt { get; set; }
		/// <summary>Who made the link. Can be an admin, so not always the owner of the jobs.</summary>
		public string? CreatedById { get; set; }
	}
}
