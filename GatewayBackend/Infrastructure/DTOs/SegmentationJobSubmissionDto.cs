using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Http;

namespace Infrastructure.DTOs
{
	public class SegmentationJobSubmissionDto
	{
		[Required]
		public IFormFile TifFile { get; set; } = null!;

		[Required]
		public string FluorescentLabel { get; set; } = null!; // "0" or "1"

		public string? DiameterUm { get; set; } // particle diameter in µm
		public string? RadiusUm { get; set; } // older alternative to DiameterUm, one of them is required

		public string? Dx { get; set; } // pixel width µm (from metadata or user)
		public string? Dy { get; set; } // pixel height µm
		public string? Dz { get; set; } // pixel depth µm
		public string? Th { get; set; } // intensity threshold (optional — if omitted, user picks via threshold preview)
		public string? Resolution { get; set; } // "normal" (default) or "high"
		public string? CreatorId { get; set; } // set by controller
	}
}
