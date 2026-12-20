using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Data.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Services.Services;

namespace Tests;

/// <summary>
/// Release notes come from core's GET /changelog, are stored by id, and are shown by role:
/// admins entries and admins changes only to administrators. Each test lists its own entries.
/// </summary>
[Collection("gateway")]
public class ReleaseNoteTests(GatewayFixture gateway) : IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly string _prefix = $"t{Guid.NewGuid():N}"[..9];

    public void Dispose() => gateway.Core.Reset();

    private record Change(string Kind, string Text, string Audience);
    private record Note(string Id, string Component, string? Version, string Date, string Title, string? Summary, string Audience, List<Change> Changes);
    private record AdminNote(string Id, string Title, string? Summary, List<Change> Changes, DateTime FirstSyncedAt, bool RemovedFromCore, bool HiddenByAdmin);
    private record Answer<T>(T Data);
    private record SyncResult(bool Succeeded, int Added, int Updated, int Removed);

    private string Id(string name) => $"{_prefix}-{name}";

    private JsonObject Entry(string name, string audience = "users", string date = "2026-12-15", string? title = null, params JsonObject[] changes) => new()
    {
        ["id"] = Id(name), ["date"] = date, ["component"] = "lovamap", ["version"] = "v0.84.0",
        ["title"] = title ?? $"LOVAMAP {name}", ["summary"] = $"About {name}.", ["audience"] = audience,
        ["changes"] = new JsonArray(changes.Length > 0 ? changes : [CoreChange("feature", $"{name} for users")]),
    };

    private static JsonObject CoreChange(string kind, string text, string? audience = null)
    {
        var change = new JsonObject { ["kind"] = kind, ["text"] = text };
        if (audience != null) change["audience"] = audience;
        return change;
    }

    private void CoreLists(params JsonObject[] entries) =>
        gateway.Core.Changelog = new() { ["deployed"] = new JsonObject { ["lovamap"] = "v0.84.0" }, ["entries"] = new JsonArray(entries) };

    private async Task<HttpResponseMessage> SyncAsync()
    {
        var admin = await gateway.UserAsync(admin: true);
        return await admin.Http.PostAsync("api/release-notes/admin/sync", null);
    }

    private async Task<SyncResult> SyncOkAsync()
    {
        var response = await SyncAsync();
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<Answer<SyncResult>>(Json))!.Data;
    }

    private async Task<List<Note>> NotesAsync(HttpClient http, string path = "api/release-notes") =>
        (await http.GetFromJsonAsync<Answer<List<Note>>>(path, Json))!.Data.Where(n => n.Id.StartsWith(_prefix)).ToList();

    private async Task<List<AdminNote>> AdminNotesAsync()
    {
        var admin = await gateway.UserAsync(admin: true);
        return (await admin.Http.GetFromJsonAsync<Answer<List<AdminNote>>>("api/release-notes/admin", Json))!.Data
            .Where(n => n.Id.StartsWith(_prefix)).ToList();
    }

    private HttpClient Anonymous() => new() { BaseAddress = gateway.Url };

    [Fact]
    public async Task Entries_are_upserted_by_id_and_corrected_text_replaces_the_old()
    {
        CoreLists(Entry("a"), Entry("b"));
        var first = await SyncOkAsync();
        Assert.Equal((2, 0), (first.Added, first.Updated));
        var synced = await AdminNotesAsync();

        // Same ids again, one corrected: no duplicates, the text is Core's new one, FirstSyncedAt stays
        CoreLists(Entry("a", title: "LOVAMAP a, corrected", changes: CoreChange("fix", "Corrected text")), Entry("b"));
        var second = await SyncOkAsync();
        Assert.Equal((0, 1), (second.Added, second.Updated));

        var notes = await AdminNotesAsync();
        Assert.Equal(2, notes.Count);
        var a = notes.Single(n => n.Id == Id("a"));
        Assert.Equal("LOVAMAP a, corrected", a.Title);
        Assert.Equal([new Change("fix", "Corrected text", "users")], a.Changes);
        Assert.Equal(synced.Single(n => n.Id == Id("a")).FirstSyncedAt, a.FirstSyncedAt);

        // Nothing changed: nothing is counted as updated
        Assert.Equal(0, (await SyncOkAsync()).Updated);
    }

    [Fact]
    public async Task Entries_core_no_longer_lists_are_hidden_not_deleted_and_come_back_if_listed_again()
    {
        CoreLists(Entry("kept"), Entry("dropped"));
        await SyncOkAsync();

        CoreLists(Entry("kept"));
        Assert.True((await SyncOkAsync()).Removed >= 1);

        var user = await gateway.UserAsync();
        Assert.Equal([Id("kept")], (await NotesAsync(user.Http)).Select(n => n.Id));
        var dropped = (await AdminNotesAsync()).Single(n => n.Id == Id("dropped"));
        Assert.True(dropped.RemovedFromCore);
        await using (var db = gateway.NewDb())
            Assert.True(await db.ReleaseNotes.AnyAsync(r => r.Id == Id("dropped")));

        CoreLists(Entry("kept"), Entry("dropped"));
        await SyncOkAsync();
        Assert.Equal(2, (await NotesAsync(user.Http)).Count);
    }

    public static TheoryData<int> CoreErrors => new() { 500, 502, 503 };

    [Theory, MemberData(nameof(CoreErrors))]
    public async Task When_core_fails_the_stored_notes_are_kept_and_still_shown(int status)
    {
        CoreLists(Entry("stored"));
        await SyncOkAsync();

        gateway.Core.ChangelogAnswer = Results.Json(new { detail = "entries[0]: unknown kind" }, statusCode: status);
        var response = await SyncAsync();

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        var user = await gateway.UserAsync();
        Assert.Equal([Id("stored")], (await NotesAsync(user.Http)).Select(n => n.Id));
        Assert.False((await AdminNotesAsync()).Single().RemovedFromCore);
        Assert.Contains("Core /changelog returned", gateway.Log);
    }

    [Fact]
    public async Task When_core_answers_with_something_that_is_not_a_changelog_the_stored_notes_are_kept()
    {
        CoreLists(Entry("stored"));
        await SyncOkAsync();

        gateway.Core.ChangelogAnswer = Results.Text("<html>proxy error</html>", "text/html");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await SyncAsync()).StatusCode);
        Assert.Single(await NotesAsync(Anonymous()));
    }

    [Fact]
    public async Task Users_see_users_entries_and_users_changes_only_while_admins_see_all()
    {
        CoreLists(
            Entry("public", changes: [CoreChange("feature", "For everyone"), CoreChange("security", "Patched a dependency", "admins")]),
            Entry("admin-only", audience: "admins", changes: CoreChange("change", "Only admins")),
            Entry("internal", audience: "internal"),
            Entry("odd", audience: "reviewers"));
        await SyncOkAsync();

        var user = await gateway.UserAsync();
        var admin = await gateway.UserAsync(admin: true);
        foreach (var http in new[] { user.Http, Anonymous() })
        {
            var notes = await NotesAsync(http);
            Assert.Equal([Id("public")], notes.Select(n => n.Id));
            Assert.Equal([new Change("feature", "For everyone", "users")], notes.Single().Changes);
        }

        var adminNotes = await NotesAsync(admin.Http);
        Assert.Equal([Id("admin-only"), Id("odd"), Id("public")], adminNotes.Select(n => n.Id).Order());
        Assert.Equal(2, adminNotes.Single(n => n.Id == Id("public")).Changes.Count);
        // An unknown audience is shown to fewer people, not more
        Assert.Equal("admins", adminNotes.Single(n => n.Id == Id("odd")).Audience);

        // Unseen notes are filtered the same way
        Assert.Equal([Id("public")], (await NotesAsync(user.Http, "api/release-notes/unseen")).Select(n => n.Id));
        Assert.Equal(["For everyone"], (await NotesAsync(user.Http, "api/release-notes/unseen")).Single().Changes.Select(c => c.Text));
    }

    [Fact]
    public async Task Entries_are_newest_first()
    {
        CoreLists(Entry("old", date: "2026-11-01"), Entry("new", date: "2026-12-17"), Entry("middle", date: "2026-12-01"));
        await SyncOkAsync();

        Assert.Equal([Id("new"), Id("middle"), Id("old")], (await NotesAsync(Anonymous())).Select(n => n.Id));
    }

    [Fact]
    public async Task Admins_can_hide_an_entry_from_everyone_and_show_it_again()
    {
        CoreLists(Entry("hidden"), Entry("shown"));
        await SyncOkAsync();
        var admin = await gateway.UserAsync(admin: true);
        var user = await gateway.UserAsync();

        var hide = await admin.Http.PutAsJsonAsync($"api/release-notes/admin/{Id("hidden")}/hidden", new { hidden = true });
        Assert.Equal(HttpStatusCode.OK, hide.StatusCode);
        Assert.Equal([Id("shown")], (await NotesAsync(user.Http)).Select(n => n.Id));
        Assert.Equal([Id("shown")], (await NotesAsync(admin.Http)).Select(n => n.Id));
        Assert.Equal([Id("shown")], (await NotesAsync(user.Http, "api/release-notes/unseen")).Select(n => n.Id));

        // A sync does not undo it
        await SyncOkAsync();
        Assert.True((await AdminNotesAsync()).Single(n => n.Id == Id("hidden")).HiddenByAdmin);

        await admin.Http.PutAsJsonAsync($"api/release-notes/admin/{Id("hidden")}/hidden", new { hidden = false });
        Assert.Equal(2, (await NotesAsync(user.Http)).Count);
    }

    [Fact]
    public async Task Only_admins_can_use_the_admin_endpoints()
    {
        CoreLists(Entry("x"));
        await SyncOkAsync();
        var user = await gateway.UserAsync();

        Assert.Equal(HttpStatusCode.Forbidden, (await user.Http.GetAsync("api/release-notes/admin")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await user.Http.PutAsJsonAsync($"api/release-notes/admin/{Id("x")}/hidden", new { hidden = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await user.Http.PostAsync("api/release-notes/admin/sync", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Anonymous().GetAsync("api/release-notes/unseen")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Anonymous().PostAsync("api/release-notes/seen", null)).StatusCode);
        Assert.False((await AdminNotesAsync()).Single().HiddenByAdmin);
    }

    [Fact]
    public async Task Unseen_notes_are_shown_once_and_an_entry_synced_later_is_new_whatever_its_date()
    {
        CoreLists(Entry("launch"));
        await SyncOkAsync();
        var user = await gateway.UserAsync(); // Existing users at launch: ReleaseNotesSeenAt is null

        Assert.Equal([Id("launch")], (await NotesAsync(user.Http, "api/release-notes/unseen")).Select(n => n.Id));
        Assert.Equal(HttpStatusCode.OK, (await user.Http.PostAsync("api/release-notes/seen", null)).StatusCode);
        Assert.Empty(await NotesAsync(user.Http, "api/release-notes/unseen"));
        // Still on the "What's new" page
        Assert.Single(await NotesAsync(user.Http));

        // Written long ago, released here only now (its version was just deployed)
        CoreLists(Entry("launch"), Entry("late", date: "2026-01-01"));
        await SyncOkAsync();
        Assert.Equal([Id("late")], (await NotesAsync(user.Http, "api/release-notes/unseen")).Select(n => n.Id));

        // A corrected entry is not new again
        await user.Http.PostAsync("api/release-notes/seen", null);
        CoreLists(Entry("launch", title: "Corrected"), Entry("late"));
        await SyncOkAsync();
        Assert.Empty(await NotesAsync(user.Http, "api/release-notes/unseen"));
    }

    [Fact]
    public async Task Seen_is_kept_per_user()
    {
        CoreLists(Entry("per-user"));
        await SyncOkAsync();
        var one = await gateway.UserAsync();
        var other = await gateway.UserAsync();

        await one.Http.PostAsync("api/release-notes/seen", null);

        Assert.Empty(await NotesAsync(one.Http, "api/release-notes/unseen"));
        Assert.Single(await NotesAsync(other.Http, "api/release-notes/unseen"));
        await using var db = gateway.NewDb();
        Assert.NotNull((await db.Users.SingleAsync(u => u.Id == one.Id)).ReleaseNotesSeenAt);
        Assert.Null((await db.Users.SingleAsync(u => u.Id == other.Id)).ReleaseNotesSeenAt);
    }

    [Fact]
    public async Task New_accounts_start_with_nothing_unseen()
    {
        var user = new ModelMapper(null!, null!, null!, null!, null!).MapToUser(new() { Email = "new@example.org", Password = "x" });
        Assert.Equal(user.CreatedAt, user.ReleaseNotesSeenAt);

        CoreLists(Entry("before-signup"));
        await SyncOkAsync();
        var signedUp = await gateway.UserAsync();
        await using (var db = gateway.NewDb())
        {
            var stored = await db.Users.SingleAsync(u => u.Id == signedUp.Id);
            stored.ReleaseNotesSeenAt = stored.CreatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
        }
        Assert.Empty(await NotesAsync(signedUp.Http, "api/release-notes/unseen"));
    }
}
