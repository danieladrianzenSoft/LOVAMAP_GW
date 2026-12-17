using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Data.Models;

namespace Tests;

/// <summary>
/// Public scaffold groups are visible to everyone, private ones only to the user who uploaded them.
/// Admins can also load the 3D models of private ones, to make the images.
/// </summary>
[Collection("gateway")]
public class ScaffoldPrivacyTests(GatewayFixture gateway)
{
    private record Ids(int Group, int Scaffold, int Domain);

    private async Task<Ids> AddGroupAsync(TestUser? uploader, bool isPublic)
    {
        var mesh = Path.GetTempFileName();
        await File.WriteAllTextAsync(mesh, "mesh");
        await using var db = gateway.NewDb();
        var domain = new Domain
        {
            Category = DomainCategory.Particles, MeshFilePath = mesh, OriginalFileName = "mesh.glb", DomainSize = "1,1,1",
            Metadata = JsonDocument.Parse("""{"1":{"edge":1}}"""),
        };
        var scaffold = new Scaffold { Domains = [domain] };
        var group = new ScaffoldGroup
        {
            Name = $"group {Guid.NewGuid()}", UploaderId = uploader?.Id, IsPublic = isPublic, Scaffolds = [scaffold],
            InputGroup = new InputGroup { ParticlePropertyGroups = [new ParticlePropertyGroup { Shape = "spheres", Dispersity = "monodisperse", MeanSize = 40 }] },
        };
        db.ScaffoldGroups.Add(group);
        await db.SaveChangesAsync();
        return new(group.Id, scaffold.Id, domain.Id);
    }

    private HttpClient Visitor() => new() { BaseAddress = gateway.Url };

    private static string[] PagesOf(Ids ids) =>
    [
        $"api/scaffoldgroups/{ids.Group}/summary", $"api/scaffoldgroups/scaffold/{ids.Scaffold}/summary",
        $"api/scaffoldgroups/data/{ids.Group}", $"api/descriptors/{ids.Group}", $"api/descriptors/data/{ids.Group}",
        $"api/domains/visualize/{ids.Scaffold}", $"api/domains/{ids.Domain}/metadata",
    ];

    private static async Task<List<int>> ListAsync(HttpClient http, string path)
    {
        var response = await http.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return GroupIds((await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data"));
    }

    private static List<int> GroupIds(JsonElement groups) => groups.EnumerateArray().Select(g => g.GetProperty("id").GetInt32()).ToList();

    private async Task<List<int>> SearchAsync(HttpClient http)
    {
        gateway.Core.ModelAnswers["anything"] = """{"particleSizes":[],"tagNames":[],"isSimulated":null}""";
        var response = await http.PostAsJsonAsync("api/scaffoldgroups/search", new { prompt = "anything" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return GroupIds((await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("scaffoldGroups"));
    }

    [Fact]
    public async Task Nobody_else_sees_a_private_group()
    {
        // Uploaded by an admin, because visitors used to see what the first admin sees
        var owner = await gateway.UserAsync(admin: true);
        var ids = await AddGroupAsync(owner, isPublic: false);
        var withoutUploader = await AddGroupAsync(null, isPublic: false);

        var admin = (await gateway.UserAsync(admin: true)).Http;
        foreach (var http in new[] { Visitor(), (await gateway.UserAsync()).Http, admin })
        {
            foreach (var page in PagesOf(ids).Concat(PagesOf(withoutUploader)).Append($"api/descriptors/diameter/{ids.Group}"))
            {
                var expected = http == admin && page.StartsWith("api/domains/") ? HttpStatusCode.OK : HttpStatusCode.NotFound;
                var response = await http.GetAsync(page);
                Assert.True(response.StatusCode == expected, $"{page}: {response.StatusCode}");
            }
            foreach (var list in new[] { await ListAsync(http, "api/scaffoldgroups/public"), await ListAsync(http, $"api/scaffoldgroups/public?userId={owner.Id}"),
                await ListAsync(http, "api/scaffoldgroups?publicationId=1"), await SearchAsync(http) })
            {
                Assert.DoesNotContain(ids.Group, list);
                Assert.DoesNotContain(withoutUploader.Group, list);
            }
        }
    }

    [Fact]
    public async Task The_uploader_sees_a_private_group_everywhere()
    {
        var owner = await gateway.UserAsync();
        var ids = await AddGroupAsync(owner, isPublic: false);

        foreach (var page in PagesOf(ids).Append($"api/scaffoldgroups/{ids.Group}"))
        {
            var response = await owner.Http.GetAsync(page);
            Assert.True(response.StatusCode == HttpStatusCode.OK, $"{page}: {response.StatusCode}\n{gateway.Log}");
        }
        foreach (var list in new[] { "api/scaffoldgroups/public", "api/scaffoldgroups", "api/scaffoldgroups/me" })
            Assert.Contains(ids.Group, await ListAsync(owner.Http, list));
        Assert.Contains(ids.Group, await SearchAsync(owner.Http));
    }

    [Fact]
    public async Task Visitors_see_public_groups()
    {
        var ids = await AddGroupAsync(await gateway.UserAsync(), isPublic: true);

        foreach (var page in PagesOf(ids).Append($"api/scaffoldgroups/{ids.Group}/preview"))
        {
            var response = await Visitor().GetAsync(page);
            Assert.True(response.StatusCode == HttpStatusCode.OK, $"{page}: {response.StatusCode}");
        }
        Assert.Contains(ids.Group, await ListAsync(Visitor(), "api/scaffoldgroups/public"));
        Assert.Contains(ids.Group, await SearchAsync(Visitor()));
    }

    [Fact]
    public async Task A_random_scaffold_is_a_public_one()
    {
        await AddGroupAsync(await gateway.UserAsync(), isPublic: true);
        for (var i = 0; i < 10; i++) await AddGroupAsync(await gateway.UserAsync(), isPublic: false);

        for (var i = 0; i < 10; i++)
        {
            Assert.Equal(HttpStatusCode.OK, (await Visitor().GetAsync("api/domains/visualize/0")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Visitor().GetAsync("api/scaffoldgroups/data/random")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Visitor().GetAsync("api/descriptors/data/random")).StatusCode);
        }
    }

    [Theory]
    [InlineData("GET", "ids")]
    [InlineData("GET", "images/missing-thumbnails")]
    [InlineData("GET", "images/ids-for-deletion")]
    [InlineData("POST", "images/batch-delete")]
    [InlineData("POST", "reset-names")]
    public async Task Admin_tools_are_for_admins_only(string method, string path)
    {
        async Task<HttpStatusCode> SendAsync(HttpClient http) => (await http.SendAsync(new(new(method), $"api/scaffoldgroups/{path}")
            { Content = method == "POST" ? JsonContent.Create(new { imageIds = Array.Empty<int>(), scaffoldGroupIds = Array.Empty<int>() }) : null })).StatusCode;

        Assert.Equal(HttpStatusCode.Unauthorized, await SendAsync(Visitor()));
        Assert.Equal(HttpStatusCode.Forbidden, await SendAsync((await gateway.UserAsync()).Http));
    }
}
