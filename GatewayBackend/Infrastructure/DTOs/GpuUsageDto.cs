namespace Infrastructure.DTOs
{
	/// <summary>Cloud GPU time of one user in this calendar month (UTC).</summary>
	public class GpuUsageDto
	{
		public double UsedSeconds { get; set; }
		public double InFlightSeconds { get; set; } // reserved for jobs that have not finished
		public double LimitSeconds { get; set; }
		public double RemainingSeconds { get; set; }
		public DateTime ResetsAt { get; set; }
	}
}
