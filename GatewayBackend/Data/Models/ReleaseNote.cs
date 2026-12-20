namespace Data.Models
{
	/// <summary>
	/// A release note from LOVAMAP Core's GET /changelog, kept here so the UI never needs Core.
	/// Core says what changed; the gateway decides who sees it and when.
	/// </summary>
	public class ReleaseNote
	{
		/// <summary>Core's id, such as "lovamap-v0.84.0" or "platform-2026-12-17". Entries are synced by it.</summary>
		public string Id { get; set; } = null!;
		/// <summary>lovamap, segmentationWorkflows, particleSegmentation, monolayerAnalysis, biomatcha or platform.</summary>
		public string Component { get; set; } = null!;
		public string? Version { get; set; }
		/// <summary>The date of the release. Not used to decide what is new: see FirstSyncedAt.</summary>
		public DateOnly Date { get; set; }
		public string Title { get; set; } = null!;
		public string? Summary { get; set; }
		/// <summary>users (everyone) or admins (administrators only).</summary>
		public string Audience { get; set; } = "users";
		/// <summary>The changes as JSON: [{ "kind", "text", "audience" }].</summary>
		public string Changes { get; set; } = "[]";
		/// <summary>When the gateway first saw the entry. Set on insert only. Compared with User.ReleaseNotesSeenAt.</summary>
		public DateTime FirstSyncedAt { get; set; }
		/// <summary>When Core last listed the entry.</summary>
		public DateTime LastSyncedAt { get; set; }
		/// <summary>Core no longer lists the entry. Hidden, not deleted; shown again if Core lists it again.</summary>
		public bool RemovedFromCore { get; set; }
		/// <summary>An administrator chose never to show the entry.</summary>
		public bool HiddenByAdmin { get; set; }
	}
}
