using System.Globalization;
using System.Text.Json;
using Data;
using Data.Models;
using Infrastructure.DTOs;
using Infrastructure.IHelpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Services.IServices;

namespace Services.Services
{
	/// <summary>
	/// Core says what changed (GET /changelog); the gateway decides who sees it and when.
	/// Entries are synced by id, never by date: an entry appears in Core's list once its version is deployed,
	/// which can be long after its date. What is new to a user is decided by FirstSyncedAt for the same reason.
	/// </summary>
	public class ReleaseNoteService : IReleaseNoteService
	{
		public const string Users = "users";
		public const string Admins = "admins";

		private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
		// The background sync and an admin's "Sync now" must not insert the same id at once
		private static readonly SemaphoreSlim SyncLock = new(1, 1);

		private readonly ICoreApiClient _core;
		private readonly DataContext _context;
		private readonly ILogger<ReleaseNoteService> _logger;

		public ReleaseNoteService(ICoreApiClient core, DataContext context, ILogger<ReleaseNoteService> logger)
		{
			_core = core;
			_context = context;
			_logger = logger;
		}

		public async Task<ReleaseNoteSyncResult> SyncAsync(CancellationToken ct = default)
		{
			var entries = await FetchAsync(ct);
			if (entries == null) return new(false, Error: "Could not get the release notes from LOVAMAP Core. The stored ones are kept.");

			await SyncLock.WaitAsync(ct);
			try
			{
				var now = DateTime.UtcNow;
				var stored = await _context.ReleaseNotes.ToDictionaryAsync(r => r.Id, ct);
				int added = 0, updated = 0, removed = 0;
				var listed = new HashSet<string>();

				foreach (var entry in entries)
				{
					var note = ToReleaseNote(entry);
					if (note == null || !listed.Add(note.Id)) continue;

					if (!stored.TryGetValue(note.Id, out var existing))
					{
						note.FirstSyncedAt = now;
						note.LastSyncedAt = now;
						_context.ReleaseNotes.Add(note);
						added++;
						continue;
					}

					// Core sometimes corrects notes: take its text, keep the gateway's own choices.
					// jsonb stores the changes in its own layout, so they are compared as read back
					var changed = existing.Component != note.Component || existing.Version != note.Version ||
						existing.Date != note.Date || existing.Title != note.Title || existing.Summary != note.Summary ||
						existing.Audience != note.Audience || Normalized(existing.Changes) != note.Changes;
					if (changed)
					{
						(existing.Component, existing.Version, existing.Date, existing.Title, existing.Summary, existing.Audience, existing.Changes) =
							(note.Component, note.Version, note.Date, note.Title, note.Summary, note.Audience, note.Changes);
						updated++;
					}
					existing.RemovedFromCore = false;
					existing.LastSyncedAt = now;
				}

				// No longer in Core's list (rare: a mistake). Hidden, not deleted
				foreach (var note in stored.Values.Where(n => !n.RemovedFromCore && !listed.Contains(n.Id)))
				{
					note.RemovedFromCore = true;
					removed++;
				}

				await _context.SaveChangesAsync(ct);
				if (added + updated + removed > 0)
					_logger.LogInformation("Release notes synced: {Added} added, {Updated} updated, {Removed} no longer listed by Core",
						added, updated, removed);
				return new(true, added, updated, removed);
			}
			finally
			{
				SyncLock.Release();
			}
		}

		/// <summary>Core's entries, or null if Core could not be asked or answered with an error.</summary>
		private async Task<List<CoreChangelogEntryDto>?> FetchAsync(CancellationToken ct)
		{
			try
			{
				using var response = await _core.GetChangelogAsync(ct);
				if (!response.IsSuccessStatusCode)
				{
					var detail = await response.Content.ReadAsStringAsync(ct);
					_logger.LogWarning("Core /changelog returned {StatusCode}: {Detail}. The stored release notes are kept.",
						(int)response.StatusCode, detail.Length > 500 ? detail[..500] : detail);
					return null;
				}
				var changelog = await JsonSerializer.DeserializeAsync<CoreChangelogDto>(await response.Content.ReadAsStreamAsync(ct), Json, ct);
				return changelog?.Entries ?? [];
			}
			catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
			{
				_logger.LogWarning(ex, "Could not get the release notes from Core /changelog. The stored ones are kept.");
				return null;
			}
		}

		/// <summary>An entry as stored, or null if it lacks what is needed to show it.</summary>
		private ReleaseNote? ToReleaseNote(CoreChangelogEntryDto entry)
		{
			if (string.IsNullOrWhiteSpace(entry.Id) || string.IsNullOrWhiteSpace(entry.Title) || string.IsNullOrWhiteSpace(entry.Component) ||
				!DateOnly.TryParseExact(entry.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
			{
				_logger.LogWarning("Skipped release note {Id} from Core: it needs an id, a title, a component and a date (yyyy-MM-dd)", entry.Id);
				return null;
			}

			// Core leaves internal entries out. Anything but users and admins is treated as admins: shown to fewer, not more
			var audience = Audience(entry.Audience, Users);
			if (audience == null) return null;
			var changes = (entry.Changes ?? [])
				.Select(c => (Change: c, Audience: Audience(c.Audience, audience)))
				.Where(c => c.Audience != null && !string.IsNullOrWhiteSpace(c.Change.Text))
				.Select(c => new ReleaseNoteChangeDto
				{
					Kind = string.IsNullOrWhiteSpace(c.Change.Kind) ? "change" : c.Change.Kind.Trim().ToLowerInvariant(),
					Text = c.Change.Text,
					Audience = c.Audience!,
				})
				.ToList();

			return new ReleaseNote
			{
				Id = entry.Id,
				Component = entry.Component,
				Version = entry.Version,
				Date = date,
				Title = entry.Title,
				Summary = string.IsNullOrWhiteSpace(entry.Summary) ? null : entry.Summary,
				Audience = audience,
				Changes = JsonSerializer.Serialize(changes, Json),
			};
		}

		private static string Normalized(string changes) =>
			JsonSerializer.Serialize(JsonSerializer.Deserialize<List<ReleaseNoteChangeDto>>(changes, Json) ?? [], Json);

		/// <summary>users or admins; null for internal. A change without one takes its entry's.</summary>
		private static string? Audience(string? value, string fallback) => value?.Trim().ToLowerInvariant() switch
		{
			null or "" => fallback,
			Users => Users,
			"internal" => null,
			_ => Admins,
		};

		private IQueryable<ReleaseNote> Visible(bool isAdmin) => _context.ReleaseNotes.AsNoTracking()
			.Where(r => !r.HiddenByAdmin && !r.RemovedFromCore && (isAdmin || r.Audience == Users));

		private static IQueryable<ReleaseNote> NewestFirst(IQueryable<ReleaseNote> notes) =>
			notes.OrderByDescending(r => r.Date).ThenByDescending(r => r.FirstSyncedAt).ThenBy(r => r.Id);

		public async Task<List<ReleaseNoteDto>> GetVisibleAsync(bool isAdmin, CancellationToken ct = default)
		{
			var notes = await NewestFirst(Visible(isAdmin)).ToListAsync(ct);
			return notes.Select(n => ToDto(n, isAdmin, new ReleaseNoteDto())).ToList();
		}

		public async Task<List<ReleaseNoteDto>> GetUnseenAsync(string userId, bool isAdmin, CancellationToken ct = default)
		{
			var seenAt = await _context.Users.Where(u => u.Id == userId).Select(u => new { u.ReleaseNotesSeenAt }).SingleOrDefaultAsync(ct);
			if (seenAt == null) return [];
			var query = Visible(isAdmin);
			if (seenAt.ReleaseNotesSeenAt is { } since) query = query.Where(r => r.FirstSyncedAt > since);
			var notes = await NewestFirst(query).ToListAsync(ct);
			return notes.Select(n => ToDto(n, isAdmin, new ReleaseNoteDto())).ToList();
		}

		public async Task<bool> MarkSeenAsync(string userId, CancellationToken ct = default)
		{
			var updated = await _context.Users.Where(u => u.Id == userId)
				.ExecuteUpdateAsync(s => s.SetProperty(u => u.ReleaseNotesSeenAt, DateTime.UtcNow), ct);
			return updated > 0;
		}

		public async Task<List<ReleaseNoteAdminDto>> GetAllForAdminAsync(CancellationToken ct = default)
		{
			var notes = await NewestFirst(_context.ReleaseNotes.AsNoTracking()).ToListAsync(ct);
			return notes.Select(ToAdminDto).ToList();
		}

		public async Task<ReleaseNoteAdminDto?> SetHiddenAsync(string id, bool hidden, CancellationToken ct = default)
		{
			var note = await _context.ReleaseNotes.FindAsync([id], ct);
			if (note == null) return null;
			note.HiddenByAdmin = hidden;
			await _context.SaveChangesAsync(ct);
			return ToAdminDto(note);
		}

		private static ReleaseNoteAdminDto ToAdminDto(ReleaseNote note)
		{
			var dto = ToDto(note, true, new ReleaseNoteAdminDto());
			(dto.FirstSyncedAt, dto.LastSyncedAt, dto.RemovedFromCore, dto.HiddenByAdmin) =
				(note.FirstSyncedAt, note.LastSyncedAt, note.RemovedFromCore, note.HiddenByAdmin);
			return dto;
		}

		/// <summary>Users never see the changes meant for admins.</summary>
		private static T ToDto<T>(ReleaseNote note, bool isAdmin, T dto) where T : ReleaseNoteDto
		{
			var changes = JsonSerializer.Deserialize<List<ReleaseNoteChangeDto>>(note.Changes, Json) ?? [];
			dto.Id = note.Id;
			dto.Component = note.Component;
			dto.Version = note.Version;
			dto.Date = note.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
			dto.Title = note.Title;
			dto.Summary = note.Summary;
			dto.Audience = note.Audience;
			dto.Changes = isAdmin ? changes : changes.Where(c => c.Audience == Users).ToList();
			return dto;
		}
	}
}
