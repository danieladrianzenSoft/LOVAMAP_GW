using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Data.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Tests;

/// <summary>
/// The Duke ITSO assessment of December 2026 (finding numbers in each test's name). Each test
/// repeats a request from the assessment and checks it is refused and changes nothing, and that
/// the intended user can still do the same thing.
/// </summary>
[Collection("gateway")]
public class SecurityFindingsTests(GatewayFixture gateway)
{
    private HttpClient Visitor() => new() { BaseAddress = gateway.Url };

    private record Ids(int Group, int Scaffold, int Domain, string MeshPath);

    private async Task<Ids> AddGroupAsync(TestUser? uploader)
    {
        var mesh = Path.GetTempFileName();
        await File.WriteAllTextAsync(mesh, "original mesh");
        await using var db = gateway.NewDb();
        var domain = new Domain
        {
            Category = DomainCategory.Particles, MeshFilePath = mesh, OriginalFileName = "mesh.glb", DomainSize = "1,1,1",
            Metadata = JsonDocument.Parse("""{"original":true}"""),
        };
        var scaffold = new Scaffold { Domains = [domain] };
        var group = new ScaffoldGroup
        {
            Name = $"group {Guid.NewGuid()}", UploaderId = uploader?.Id, IsPublic = true, Scaffolds = [scaffold],
            InputGroup = new InputGroup { ParticlePropertyGroups = [new ParticlePropertyGroup { Shape = "spheres", Dispersity = "monodisperse", MeanSize = 40 }] },
        };
        db.ScaffoldGroups.Add(group);
        await db.SaveChangesAsync();
        return new(group.Id, scaffold.Id, domain.Id, mesh);
    }

    private async Task<string> MetadataOfAsync(int domainId)
    {
        await using var db = gateway.NewDb();
        var domain = await db.Domains.SingleAsync(d => d.Id == domainId);
        return JsonSerializer.Serialize(domain.Metadata!.RootElement); // compact, whatever spacing jsonb stored
    }

    private static void AssertRefused(HttpResponseMessage response, params HttpStatusCode[] expected) =>
        Assert.True(expected.Contains(response.StatusCode), $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri}: {response.StatusCode}");

    // 714 ----------------------------------------------------------------------------------------

    [Fact]
    public async Task F714_only_admins_change_content_pages()
    {
        int pageId, sectionId;
        await using (var db = gateway.NewDb())
        {
            var page = new ContentPage { Slug = $"p{Guid.NewGuid():N}", Title = "Getting started", Area = "tutorials" };
            page.Sections.Add(new ContentSection { Title = "Original", Body = "original text" });
            db.ContentPages.Add(page);
            await db.SaveChangesAsync();
            pageId = page.Id;
            sectionId = page.Sections.Single().Id;
        }
        int pagesBefore;
        await using (var db = gateway.NewDb()) pagesBefore = await db.ContentPages.CountAsync();

        var standard = (await gateway.UserAsync()).Http;
        foreach (var (http, expected) in new[] { (Visitor(), HttpStatusCode.Unauthorized), (standard, HttpStatusCode.Forbidden) })
        {
            AssertRefused(await http.PostAsJsonAsync("api/content/pages", new { slug = $"x{Guid.NewGuid():N}", title = "x", area = "tutorials" }), expected);
            AssertRefused(await http.PostAsJsonAsync($"api/content/pages/{pageId}/sections", new { title = "x", body = "injected" }), expected);
            AssertRefused(await http.PutAsJsonAsync($"api/content/sections/{sectionId}", new { body = "changed" }), expected);
            AssertRefused(await http.PutAsJsonAsync($"api/content/pages/{pageId}", new { title = "changed" }), expected);
            AssertRefused(await http.PutAsJsonAsync($"api/content/pages/{pageId}/sections/reorder", new { sectionIds = new[] { sectionId } }), expected);
            AssertRefused(await http.DeleteAsync($"api/content/sections/{sectionId}"), expected);
        }

        await using (var db = gateway.NewDb())
        {
            Assert.Equal(pagesBefore, await db.ContentPages.CountAsync());
            var section = await db.ContentSections.Where(s => s.ContentPageId == pageId).SingleAsync();
            Assert.Equal("original text", section.Body);
        }

        // Reads stay public, and an admin can still edit
        var slug = (await gateway.NewDb().ContentPages.SingleAsync(p => p.Id == pageId)).Slug;
        Assert.Equal(HttpStatusCode.OK, (await Visitor().GetAsync($"api/content/pages/{slug}")).StatusCode);
        var admin = (await gateway.UserAsync(admin: true)).Http;
        Assert.True((await admin.PutAsJsonAsync($"api/content/sections/{sectionId}", new { body = "edited by admin" })).IsSuccessStatusCode);
    }

    // 717, 765 -----------------------------------------------------------------------------------

    [Fact]
    public async Task F717_F765_test_routes_are_gone()
    {
        var standard = (await gateway.UserAsync()).Http;
        foreach (var http in new[] { Visitor(), standard })
        {
            Assert.False((await http.PostAsJsonAsync("api/RDFTest/scaffolds", new { id = 987654321 })).IsSuccessStatusCode);
            Assert.False((await http.PutAsJsonAsync("api/RDFTest/scaffolds/987654321", new { })).IsSuccessStatusCode);
            Assert.False((await http.DeleteAsync("api/RDFTest/scaffolds/987654321")).IsSuccessStatusCode);
            Assert.False((await http.PostAsync("api/users/test-send-email?toEmail=someone@example.org", null)).IsSuccessStatusCode);
        }
    }

    // 758 ----------------------------------------------------------------------------------------

    private static MultipartFormDataContent MeshForm(int scaffoldId)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(scaffoldId.ToString()), "ScaffoldId" },
            { new StringContent(((int)DomainCategory.Particles).ToString()), "Category" },
        };
        form.Add(new ByteArrayContent("test mesh"u8.ToArray()), "MeshFile", "test.glb");
        return form;
    }

    [Fact]
    public async Task F758_only_the_owner_or_an_admin_replaces_a_mesh()
    {
        var owner = await gateway.UserAsync(admin: true);
        var ids = await AddGroupAsync(owner);
        var other = await gateway.UserAsync();

        AssertRefused(await Visitor().PostAsync("api/domains/create", MeshForm(ids.Scaffold)), HttpStatusCode.Unauthorized);
        AssertRefused(await other.Http.PostAsync("api/domains/create", MeshForm(ids.Scaffold)), HttpStatusCode.Forbidden);

        Assert.Equal("original mesh", await File.ReadAllTextAsync(ids.MeshPath));
        Assert.Equal("""{"original":true}""", await MetadataOfAsync(ids.Domain));

        // The owner gets past the permission check (the fake mesh itself may then be rejected)
        var mine = await gateway.UserAsync();
        var myIds = await AddGroupAsync(mine);
        Assert.NotEqual(HttpStatusCode.Forbidden, (await mine.Http.PostAsync("api/domains/create", MeshForm(myIds.Scaffold))).StatusCode);
    }

    // 759 ----------------------------------------------------------------------------------------

    private static MultipartFormDataContent MetadataForm(int domainId, string json) => new()
    {
        { new StringContent(domainId.ToString()), "DomainId" },
        { new StringContent(json), "MetadataJson" },
    };

    [Fact]
    public async Task F759_metadata_changes_need_ownership_and_one_domain_id()
    {
        var admin = await gateway.UserAsync(admin: true);
        var theirs = await AddGroupAsync(admin);
        var me = await gateway.UserAsync();
        var mine = await AddGroupAsync(me);

        // Someone else's domain, directly and through the URL of my own
        AssertRefused(await me.Http.PostAsync($"api/domains/{theirs.Domain}/metadata", MetadataForm(theirs.Domain, """{"changed":true}""")), HttpStatusCode.Forbidden);
        AssertRefused(await me.Http.PostAsync($"api/domains/{mine.Domain}/metadata", MetadataForm(theirs.Domain, """{"changed":true}""")), HttpStatusCode.BadRequest);
        AssertRefused(await Visitor().PostAsync($"api/domains/{theirs.Domain}/metadata", MetadataForm(theirs.Domain, """{"changed":true}""")), HttpStatusCode.Unauthorized);

        Assert.Equal("""{"original":true}""", await MetadataOfAsync(theirs.Domain));
        Assert.Equal("""{"original":true}""", await MetadataOfAsync(mine.Domain));

        // The owner can change their own
        var response = await me.Http.PostAsync($"api/domains/{mine.Domain}/metadata", MetadataForm(mine.Domain, """{"changed":true}"""));
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        Assert.Equal("""{"changed":true}""", await MetadataOfAsync(mine.Domain));
    }

    // 760 ----------------------------------------------------------------------------------------

    private static MultipartFormDataContent ImageForm(int scaffoldGroupId)
    {
        var form = new MultipartFormDataContent { { new StringContent(scaffoldGroupId.ToString()), "ScaffoldGroupId" } };
        form.Add(new ByteArrayContent([0x89, 0x50, 0x4E, 0x47]), "File", "test.png");
        return form;
    }

    [Fact]
    public async Task F760_images_go_only_to_the_uploaders_own_group()
    {
        var admin = await gateway.UserAsync(admin: true);
        var theirs = await AddGroupAsync(admin);
        var me = await gateway.UserAsync();
        var mine = await AddGroupAsync(me);

        AssertRefused(await me.Http.PostAsync($"api/scaffoldgroups/{theirs.Group}/images", ImageForm(theirs.Group)), HttpStatusCode.Forbidden);
        AssertRefused(await me.Http.PostAsync($"api/scaffoldgroups/{mine.Group}/images", ImageForm(theirs.Group)), HttpStatusCode.BadRequest);
        AssertRefused(await Visitor().PostAsync($"api/scaffoldgroups/{theirs.Group}/images", ImageForm(theirs.Group)), HttpStatusCode.Unauthorized);

        await using var db = gateway.NewDb();
        Assert.False(await db.Images.AnyAsync(i => i.ScaffoldGroupId == theirs.Group));
    }

    // 724, 725 -----------------------------------------------------------------------------------

    private async Task<string> UserWithPasswordAsync(string password, bool confirmed = true)
    {
        var email = $"{Guid.NewGuid():N}@example.org";
        var user = new User { UserName = email, NormalizedUserName = email.ToUpper(), Email = email, NormalizedEmail = email.ToUpper(), EmailConfirmed = confirmed, SecurityStamp = Guid.NewGuid().ToString() };
        user.PasswordHash = new PasswordHasher<User>().HashPassword(user, password);
        await using var db = gateway.NewDb();
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return email;
    }

    private async Task<(HttpStatusCode Status, string Message)> LoginAsync(string email, string password)
    {
        var response = await Visitor().PostAsJsonAsync("api/auth/login", new { email, password });
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        return (response.StatusCode, body.TryGetProperty("message", out var m) ? m.GetString() ?? "" : "");
    }

    [Fact]
    public async Task F724_answers_dont_reveal_which_accounts_exist()
    {
        const string password = "Correct-Password-1";
        var confirmed = await UserWithPasswordAsync(password);
        var unconfirmed = await UserWithPasswordAsync(password, confirmed: false);
        var unknown = $"{Guid.NewGuid():N}@example.org";

        var unknownAnswer = await LoginAsync(unknown, "Wrong-Password-1");
        Assert.Equal(HttpStatusCode.Unauthorized, unknownAnswer.Status);
        Assert.Equal(unknownAnswer, await LoginAsync(confirmed, "Wrong-Password-1"));
        Assert.Equal(unknownAnswer, await LoginAsync(unconfirmed, "Wrong-Password-1"));

        // Only the right password learns the email isn't confirmed yet
        Assert.Equal(HttpStatusCode.Forbidden, (await LoginAsync(unconfirmed, password)).Status);

        foreach (var route in new[] { "api/auth/forgot-password", "api/auth/confirm-email-request" })
        {
            var answers = new List<string>();
            foreach (var email in new[] { unknown, confirmed, unconfirmed })
            {
                var response = await Visitor().PostAsJsonAsync(route, new { email });
                answers.Add($"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
            }
            Assert.Single(answers.Distinct());
        }
    }

    [Fact]
    public async Task F725_repeated_wrong_passwords_pause_sign_in()
    {
        const string password = "Correct-Password-1";
        var email = await UserWithPasswordAsync(password);

        for (var i = 0; i < 5; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await LoginAsync(email, $"Wrong-{i}")).Status);

        // Locked: even the right password is refused, with the same answer as a wrong one
        Assert.Equal(HttpStatusCode.Unauthorized, (await LoginAsync(email, password)).Status);

        // A user who gets it right before the limit is fine, and the count starts over
        var other = await UserWithPasswordAsync(password);
        for (var i = 0; i < 4; i++) await LoginAsync(other, $"Wrong-{i}");
        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(other, password)).Status);
        for (var i = 0; i < 4; i++) await LoginAsync(other, $"Wrong-{i}");
        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(other, password)).Status);
    }

    // 788 ----------------------------------------------------------------------------------------

    [Fact]
    public async Task F788_detailed_groups_are_requested_in_bounded_batches()
    {
        var me = await gateway.UserAsync();
        var group = await AddGroupAsync(me);

        AssertRefused(await Visitor().GetAsync($"api/scaffoldgroups/detailed?scaffoldGroupIds={group.Group}&descriptorIds=1"), HttpStatusCode.Unauthorized);
        AssertRefused(await me.Http.GetAsync("api/scaffoldgroups/detailed"), HttpStatusCode.BadRequest);
        AssertRefused(await me.Http.GetAsync($"api/scaffoldgroups/detailed?scaffoldGroupIds={group.Group}"), HttpStatusCode.BadRequest);
        var tooMany = string.Join("&", Enumerable.Range(1, 21).Select(i => $"scaffoldGroupIds={i}"));
        AssertRefused(await me.Http.GetAsync($"api/scaffoldgroups/detailed?{tooMany}&descriptorIds=1"), HttpStatusCode.BadRequest);

        var response = await me.Http.GetAsync($"api/scaffoldgroups/detailed?scaffoldGroupIds={group.Group}&descriptorIds=1");
        Assert.NotEqual(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // Core's 728/737: result downloads carry core's token --------------------------------------------

    [Fact]
    public async Task Result_downloads_from_core_send_cores_token()
    {
        var owner = await gateway.UserAsync();
        // A result that isn't on the gateway's disk, so the gateway fetches it from core's /raw-results
        var job = await gateway.AddJobAsync(owner, j => (j.Status, j.ResultFilePath) = (JobStatus.Completed, $"/nowhere/{Guid.NewGuid()}.json"));
        gateway.Core.Files[$"{job.Id}/raw-results"] = ("{\"ok\":true}"u8.ToArray(), "application/json");

        var response = await owner.Http.GetAsync($"api/jobs/{job.Id}/result");

        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        Assert.Equal("{\"ok\":true}", await response.Content.ReadAsStringAsync());
        Assert.DoesNotContain(gateway.Core.RefusedWithoutToken, path => path.Contains(job.Id.ToString()));
    }

    // Closed by default ----------------------------------------------------------------------------

    [Fact]
    public async Task Endpoints_without_an_attribute_need_a_signed_in_user()
    {
        AssertRefused(await Visitor().GetAsync("api/analytics/dashboard"), HttpStatusCode.Unauthorized);
        AssertRefused(await (await gateway.UserAsync()).Http.GetAsync("api/analytics/dashboard"), HttpStatusCode.Forbidden);
        AssertRefused(await Visitor().GetAsync("api/RDFVisualization/graph/summary"), HttpStatusCode.Unauthorized);
        AssertRefused(await Visitor().PostAsJsonAsync("api/scaffoldgroups/create", new { }), HttpStatusCode.Unauthorized);

        // Public pages stay public
        Assert.Equal(HttpStatusCode.OK, (await Visitor().GetAsync("api/health")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Visitor().GetAsync("api/resources/descriptorTypes")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Visitor().GetAsync("api/scaffoldgroups/public")).StatusCode);
    }
}
