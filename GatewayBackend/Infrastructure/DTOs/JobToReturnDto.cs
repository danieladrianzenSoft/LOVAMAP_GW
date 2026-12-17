
using System.ComponentModel.DataAnnotations;
using System.Text.Json;

namespace Infrastructure.DTOs
{
	public class JobToReturnDto
	{
		public string? Id { get; set; }                  // core DB id (numeric)
		public string? FileName { get; set; }           // as the user named it
		public string? Status { get; set; }             // or JobStatus if you share enum values
		public DateTime SubmittedAt { get; set; }
		public DateTime? StartedAt { get; set; }
		public DateTime? CompletedAt { get; set; }
		public bool HasResults { get; set; }
		public string? ErrorMessage { get; set; }
		public string? JobType { get; set; }
		public string? SourceJobId { get; set; }
		public int? ScaffoldGroupId { get; set; }
		public int? ScaffoldId { get; set; }
		public string? CreatorId { get; set; }
		public string? CreatorEmail { get; set; }
		public JsonDocument? SegmentationParams { get; set; }
		public string? SegmentationMethod { get; set; }  // "gong" or "biomatcha", segmentation jobs only
		public string? MonolayerMethod { get; set; }  // "cellpose" or "circles", monolayer jobs only
		public int? ObjectCount { get; set; }
		public List<string>? Warnings { get; set; }
		public double? Coverage { get; set; }
		public double? Purity { get; set; }
		public string? BiomatchaVersion { get; set; }  // what this job ran with, not what is deployed now
		public string? BiomatchaCodeVersion { get; set; }  // git commit
		public bool CancelRequested { get; set; }
	}
}

