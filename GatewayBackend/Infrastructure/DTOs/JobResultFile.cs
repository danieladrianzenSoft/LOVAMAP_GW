
using System.ComponentModel.DataAnnotations;
using System.Text.Json;

namespace Infrastructure.DTOs
{
	public class JobResultFile
	{
		/// <summary>A copy from core, to be deleted after use.</summary>
		public bool IsTemporary { get; set; }
		public string FullPath { get; set; } = default!;
		public string DownloadFileName { get; set; } = default!;
		public string ContentType { get; set; } = default!;
	}
}

