using Microsoft.AspNetCore.Identity;

namespace Data.Models
{
	public class User : IdentityUser
	{
		public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
		/// <summary>
		/// When the user last dismissed the release notes. Entries first synced after it are new to them.
		/// Null: they have seen none (accounts from before release notes existed). New accounts start at CreatedAt.
		/// </summary>
		public DateTime? ReleaseNotesSeenAt { get; set; }
		public ICollection<ScaffoldGroup> ScaffoldGroups { get; set; } = [];
		public ICollection<Scaffold> Scaffolds { get; set; } = [];
		public virtual ICollection<Download> Downloads { get; set; } = [];
		public virtual ICollection<Image> UploadedImages { get; set; } = [];
		public virtual ICollection<Job> JobsCreated { get; set; } = [];
		public virtual ICollection<Publication> PublicationsUploaded { get; set; } = [];


	}
}