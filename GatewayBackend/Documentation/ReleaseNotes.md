# Release Notes ("What's new")

LOVAMAP Core writes the release notes and serves them at `GET /changelog` (see
`LOVAMAP_Core/documentation/changelog.md`). Core says **what changed**; the gateway decides **who sees it and when**.

```
Core GET /changelog ──(every 10 min + at startup)──► ReleaseNoteSyncService ──► ReleaseNotes table ──► api/release-notes ──► UI
```

The UI only reads the table, so release notes keep working while Core is down.

## Sync

`ReleaseNoteSyncService` (`API/BackgroundServices/`) calls `IReleaseNoteService.SyncAsync` once at startup and then
every `ReleaseNotes:SyncIntervalMinutes` (10 by default). Admins can also sync at once from the admin page.

- **By id, never by date.** An entry appears in Core's list only once its version is deployed in that environment,
  which can be weeks after its `date`, so a "since" cursor would miss it. The whole list is fetched and upserted by `id`.
- **Text is updated.** Core sometimes corrects notes: the component, version, date, title, summary, audience and
  changes of a known id are replaced with Core's. `FirstSyncedAt` and the gateway's own choices (`HiddenByAdmin`) stay.
- **Removed entries are hidden, not deleted.** An entry no longer in Core's list gets `RemovedFromCore = true`. If Core
  lists it again, it is shown again (and is not new again: `FirstSyncedAt` is unchanged).
- **Core down or failing** (no connection, a 5xx, a body that is not a changelog): nothing stored changes, and a
  warning is logged (`Core /changelog returned …` / `Could not get the release notes …`).
- `internal` entries and changes are dropped if Core ever sends them. An unknown `audience` is treated as `admins`
  (shown to fewer people, not more). A change without an audience takes its entry's. Entries without an id, title,
  component or a `yyyy-MM-dd` date are skipped with a warning.

## Table: `ReleaseNotes`

| Column | |
|---|---|
| `Id` (PK) | Core's id, such as `lovamap-v0.84.0` or `platform-2026-12-17` |
| `Component`, `Version`, `Date`, `Title`, `Summary` | As Core sends them. `Date` is a `date`; `Version` is null for platform entries |
| `Audience` | `users` or `admins` |
| `Changes` | jsonb: `[{ "kind", "text", "audience" }]`, every change with its own audience |
| `FirstSyncedAt` | When the gateway first saw the entry. Set on insert only. Decides what is new to a user |
| `LastSyncedAt` | When Core last listed it |
| `RemovedFromCore` | Core no longer lists it: hidden |
| `HiddenByAdmin` | An admin chose never to show it |

`Users.ReleaseNotesSeenAt` (nullable): when the user last dismissed the release notes.

- New accounts start at their creation time (`ModelMapper.MapToUser`), so they don't get the whole history.
- Accounts that existed when release notes were added start at null, so they see what is published once.

## Who sees what

- `audience: "users"` entries: everyone, logged out too. `audience: "admins"` entries: only the `administrator` role.
- Inside any entry, changes with `audience: "admins"` are only sent to administrators.
- Entries with `HiddenByAdmin` or `RemovedFromCore` are shown to no one (only on the admin list).
- The role is read from the database (`IUserAuthHelper.IsInRole`), as in `JobsController`.

## Endpoints

| Method | Route | Auth | |
|---|---|---|---|
| GET | `api/release-notes` | anyone | Visible entries for the caller's role, newest first (by `Date`, then `FirstSyncedAt`) |
| GET | `api/release-notes/unseen` | logged in | Visible entries with `FirstSyncedAt` after the user's `ReleaseNotesSeenAt` (all if null) |
| POST | `api/release-notes/seen` | logged in | Sets the user's `ReleaseNotesSeenAt` to now |
| GET | `api/release-notes/admin` | administrator | Every stored entry with all changes and `firstSyncedAt`, `lastSyncedAt`, `removedFromCore`, `hiddenByAdmin` |
| PUT | `api/release-notes/admin/{id}/hidden` | administrator | Body `{ "hidden": true }` hides an entry from everyone; `false` shows it again |
| POST | `api/release-notes/admin/sync` | administrator | Sync now. `{ added, updated, removed }`, or 503 if Core could not be reached (nothing changed) |

Entries are returned in the usual `ApiResponse` wrapper:

```json
{ "id": "lovamap-v0.84.0", "component": "lovamap", "version": "v0.84.0", "date": "2026-12-15",
  "title": "LOVAMAP v0.84.0", "summary": "…", "audience": "users",
  "changes": [ { "kind": "fix", "text": "…", "audience": "users" } ] }
```

## UI

- **Shown once** (`features/release-notes/release-notes-modal.tsx`, mounted in `App` on every page): when a logged-in
  user opens the app, `releaseNoteStore` asks for `unseen` once per login. If there are any, a "What's new" dialog lists
  them newest first, grouped by entry. Closing it in any way (Got it, ×, Escape, the backdrop, "All release notes")
  posts `seen`. After that, nothing about those entries is shown again as a notification: no badge, popup or toast.
  Logged-out visitors get no popup.
- **"What's new" page** (`/whats-new`, Learn section of the sidebar): every visible entry, newest first, in a card laid
  out like the popup. Filtered by component: LOVAMAP, Particle segmentation, Monolayer analysis, Mesh workflows,
  Platform. "Particle segmentation" covers Core's `particleSegmentation` and `biomatcha`; each note names its method
  ("Particle segmentation · Watershed" / "· Cellpose AI", from `SEGMENTATION_METHODS`, as on the segmentation form).
  The tools' own names (BioMATCHA, Gong) are never shown. A plain link: it
  marks nothing as seen and has no unread badge.
- **Notifications** (bell next to the user icon, logged-in users, `features/top-navigation/notifications-dropdown.tsx`):
  "View all" next to the title (opens "What's new") and the 5 latest visible entries. No unread badge: new entries are announced by the popup.
- **Changes are grouped by kind** under small headings (`ChangeList`, used by the popup, the page and the admin page),
  in this order: Breaking changes, Security, New, Improved, Changed, Deprecated, Fixed, then Other for a kind Core adds later.
- **Admin** (a "Release notes" section at the bottom of `/admin/content`, below Tutorials and Dev Docs;
  `/admin/release-notes` redirects there): every entry with a "Hidden" checkbox, flags for admin-only
  entries and entries Core no longer lists, and "Sync with Core now".

## Tests

- `Tests/ReleaseNoteTests.cs` (with the fake core's `/changelog`): upsert by id, corrected text, removed entries,
  Core failing, role and audience filtering, admin hide, admin-only endpoints, show-once and per-user seen.
- `features/release-notes/*.test.tsx`: the dialog is shown once and dismissing marks seen; no popup when logged out or
  with nothing new; the page's filters, and no tool names. `top-navigation/notifications-dropdown.test.tsx`: the bell.
