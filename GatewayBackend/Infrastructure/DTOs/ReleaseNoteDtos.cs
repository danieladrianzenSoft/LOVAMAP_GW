namespace Infrastructure.DTOs
{
	/// <summary>GET /changelog of LOVAMAP Core. See LOVAMAP_Core/documentation/changelog.md.</summary>
	public class CoreChangelogDto
	{
		public List<CoreChangelogEntryDto> Entries { get; set; } = [];
	}

	public class CoreChangelogEntryDto
	{
		public string? Id { get; set; }
		public string? Date { get; set; }
		public string? Component { get; set; }
		public string? Version { get; set; }
		public string? Title { get; set; }
		public string? Summary { get; set; }
		public string? Audience { get; set; }
		public List<ReleaseNoteChangeDto>? Changes { get; set; }
	}

	public class ReleaseNoteChangeDto
	{
		/// <summary>feature, improvement, fix, security, change, deprecation or breaking.</summary>
		public string Kind { get; set; } = "change";
		public string Text { get; set; } = "";
		/// <summary>users or admins. Users never see admins changes.</summary>
		public string Audience { get; set; } = "users";
	}

	/// <summary>A release note as a user sees it: only the changes their role may see.</summary>
	public class ReleaseNoteDto
	{
		public string Id { get; set; } = "";
		public string Component { get; set; } = "";
		public string? Version { get; set; }
		/// <summary>yyyy-MM-dd</summary>
		public string Date { get; set; } = "";
		public string Title { get; set; } = "";
		public string? Summary { get; set; }
		public string Audience { get; set; } = "users";
		public List<ReleaseNoteChangeDto> Changes { get; set; } = [];
	}

	/// <summary>A release note on the admin page, with every change and why it is or isn't shown.</summary>
	public class ReleaseNoteAdminDto : ReleaseNoteDto
	{
		public DateTime FirstSyncedAt { get; set; }
		public DateTime LastSyncedAt { get; set; }
		public bool RemovedFromCore { get; set; }
		public bool HiddenByAdmin { get; set; }
	}

	public class ReleaseNoteHiddenDto
	{
		public bool Hidden { get; set; }
	}

	/// <summary>What one sync with Core did. If it failed, nothing stored was changed.</summary>
	public record ReleaseNoteSyncResult(bool Succeeded, int Added = 0, int Updated = 0, int Removed = 0, string? Error = null);
}
