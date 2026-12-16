namespace Infrastructure.DTOs
{
	/// <summary>One result file of a BioMATCHA job.</summary>
	public class JobOutputDto
	{
		public string Name { get; set; } = null!; // at core
		public string? DisplayName { get; set; } // with the user's file name instead of core's
		public long Size { get; set; }
	}
}
