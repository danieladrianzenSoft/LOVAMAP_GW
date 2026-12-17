using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Http;

namespace Infrastructure.DTOs
{
	public class MonolayerJobSubmissionDto
	{
		[Required]
		public IFormFile TifFile { get; set; } = null!;

		public string? DiameterUm { get; set; } // approximate particle diameter in µm. Core estimates it if left out
		public string? PixelSizeUm { get; set; } // only if the file has no calibration, or a wrong one
		public string? Method { get; set; } // see MonolayerMethods. Core uses Cellpose if left out
	}
}
