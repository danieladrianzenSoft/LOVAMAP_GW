using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Http;

namespace Infrastructure.DTOs
{
	public class BiomatchaJobSubmissionDto
	{
		/// <summary>
		/// Chosen by the form, and sent again when the user repeats a submission that got no answer.
		/// Becomes the job ID, so that one submission can never start two billed runs.
		/// </summary>
		public Guid? SubmissionId { get; set; }

		[Required]
		public IFormFile TifFile { get; set; } = null!;

		[Required]
		public string ObjectName { get; set; } = null!; // "microgel", "cell" or "nucleus"

		[Required]
		public string DiameterUm { get; set; } = null!;

		[Required]
		public string Dx { get; set; } = null!; // pixel size in µm. Pixels must be square, so there is no dy

		[Required]
		public string Dz { get; set; } = null!; // z step in µm

		public string FluorescentLabel { get; set; } = "1"; // "1": objects are bright, "0": dark
		public string Resolution { get; set; } = "normal"; // or "high"
	}
}
