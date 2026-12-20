using Infrastructure.DTOs;

namespace Services.IServices
{
	/// <summary>Release notes from LOVAMAP Core: synced into the ReleaseNotes table, shown from there.</summary>
	public interface IReleaseNoteService
	{
		/// <summary>Fetch GET /changelog and upsert by id. If Core is unreachable or fails, keeps what is stored.</summary>
		Task<ReleaseNoteSyncResult> SyncAsync(CancellationToken ct = default);
		/// <summary>The entries the role may see, newest first. isAdmin false is also for logged-out visitors.</summary>
		Task<List<ReleaseNoteDto>> GetVisibleAsync(bool isAdmin, CancellationToken ct = default);
		/// <summary>The visible entries first synced after the user last dismissed release notes.</summary>
		Task<List<ReleaseNoteDto>> GetUnseenAsync(string userId, bool isAdmin, CancellationToken ct = default);
		/// <summary>Marks every entry the user may see now as seen.</summary>
		Task<bool> MarkSeenAsync(string userId, CancellationToken ct = default);
		Task<List<ReleaseNoteAdminDto>> GetAllForAdminAsync(CancellationToken ct = default);
		Task<ReleaseNoteAdminDto?> SetHiddenAsync(string id, bool hidden, CancellationToken ct = default);
	}
}
