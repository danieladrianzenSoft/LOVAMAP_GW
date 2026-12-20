
using System.Text.Json;

namespace Data.Models
{
	public class Job
	{
		public Guid Id { get; set; }
		public JobType JobType { get; set; } = JobType.Lovamap;
		public int? CoreJobId { get; set; }
		public int? ScaffoldId { get; set; }
		public Scaffold? Scaffold { get; set; }
		public int? InputDomainId { get; set; }
		public Domain? InputDomain { get; set; }
		public JobStatus Status { get; set; } = 0;
		public DateTime SubmittedAt { get; set; }
		public DateTime? CompletedAt { get; set; }
		public string? ResultFilePath { get; set; }
		public string? ResultHash { get; set; }
		public string? CreatorId { get; set; }
		public User? Creator { get; set; }
		public string? LovamapCoreVersion { get; set; }
		public string? FinalHeartbeatMessage { get; set; }
		public int RetryCount { get; set; } = 0;
		public bool IsSubmittedToCore { get; set; } = false;
		public string? ErrorMessage { get; set; }
		public string? SourceJobId { get; set; }  // GW JobId (GUID string) of the source job
		public ICollection<Domain> OutputDomains { get; set; } = new List<Domain>(); // Usually Pore, Other
		public JsonDocument? RunConfiguration { get; set; }
		public JsonDocument? SegmentationParams { get; set; }
		/// <summary>The name of the user's file. Core renames uploads, so it does not know this name.</summary>
		public string? InputFileName { get; set; }

		// Segmentation jobs only. Null for jobs from before there was a choice, which are all Gong.
		public string? SegmentationMethod { get; set; } // see SegmentationMethods
		/// <summary>
		/// Segmentation and LOVAMAP jobs only: particle sizes measured another way, which the job page draws over the job's own.
		/// A copy, so that it stays if its source changes. Set and read with SizeReference in ParticleSizeService.
		/// </summary>
		public JsonDocument? SizeReference { get; set; }

		// BioMATCHA and monolayer jobs only, filled in when the job completes
		public int? ObjectCount { get; set; }
		public List<string>? Warnings { get; set; } // to show to the user: a completed job can still be a poor segmentation
		// The next ones: BioMATCHA only
		public double? Coverage { get; set; } // 0 to 1. Null: not available, not 0
		public double? Purity { get; set; }   // 0 to 1. Null: not available, not 0
		/// <summary>
		/// What the job ran with, e.g. "0.2.0", and its git commit. Null: not known. Newer versions may be deployed since.
		/// </summary>
		public string? BiomatchaVersion { get; set; }
		public string? BiomatchaCodeVersion { get; set; }
		/// <summary>The user cancelled the job, but core has not given the final status yet.</summary>
		public DateTime? CancelRequestedAt { get; set; }

		/// <summary>
		/// The poller follows the job from the moment it is saved, and only core decides its final status, also
		/// after cancelling. The other jobs are followed once core has confirmed them, and cancelled here at once.
		/// </summary>
		public bool IsFollowedFromTheStart() =>
			SegmentationMethod == SegmentationMethods.Biomatcha || JobType == JobType.MonolayerAnalysis;

		public virtual ICollection<GlobalDescriptor> GlobalDescriptors { get; set; } = new List<GlobalDescriptor>();
		public virtual ICollection<PoreDescriptor> PoreDescriptors { get; set; } = new List<PoreDescriptor>();
		public virtual ICollection<OtherDescriptor> OtherDescriptors { get; set; } = new List<OtherDescriptor>();

	}
	
	public static class SegmentationMethods
	{
		public const string Gong = "gong";
		public const string Biomatcha = "biomatcha";
	}

	public enum JobStatus
	{
		Pending,
		Running,
		Completed,
		Failed,
		Stopped
	}

	public enum JobType
	{
		Lovamap,
		ParticleSegmentation,
		MeshProcessing,
		MonolayerAnalysis // saved as numbers, so only add new types at the end
	}
}
