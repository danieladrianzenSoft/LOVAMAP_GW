using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Data.Models;

namespace Tests;

/// <summary>Particle sizes of jobs, and the reference sizes that a segmentation's page draws over its own.</summary>
[Collection("gateway")]
public class ParticleSizeTests : IDisposable
{
    private readonly GatewayFixture _gateway;
    private FakeCore Core => _gateway.Core;

    public ParticleSizeTests(GatewayFixture gateway) => _gateway = gateway;
    public void Dispose() => Core.Reset();

    private Task<Job> MonolayerAsync(TestUser owner, JobStatus status = JobStatus.Completed) =>
        _gateway.AddJobAsync(owner, j => (j.JobType, j.Status, j.IsSubmittedToCore, j.InputFileName) =
            (JobType.MonolayerAnalysis, status, true, "layer.tif"));

    private Task<Job> SegmentationAsync(TestUser owner, JobStatus status = JobStatus.Completed, string method = "gong") =>
        _gateway.AddJobAsync(owner, j => (j.JobType, j.Status, j.IsSubmittedToCore, j.SegmentationMethod, j.InputFileName) =
            (JobType.ParticleSegmentation, status, true, method, "stack.tif"));

    private Task<Job> LovamapAsync(TestUser owner, string? sourceJobId = null) =>
        _gateway.AddJobAsync(owner, j => (j.JobType, j.Status, j.IsSubmittedToCore, j.SourceJobId) =
            (JobType.Lovamap, JobStatus.Completed, true, sourceJobId));

    /// <summary>Core's answer, in the form of core's documentation.</summary>
    private void Diameters(Job job, string source, string unit = "um", params (double Diameter, bool TouchesEdge)[] particles)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(new
        {
            jobId = $"{job.Id}", source, method = source == "monolayer" ? "cellpose" : null,
            diameterDefinition = source == "monolayer" ? "equivalentCircle" : "equivalentSphere",
            unit, particleCount = particles.Length, touchingEdgeCount = particles.Count(p => p.TouchesEdge),
            edgeExcludedCount = source == "monolayer" ? 12 : 0,
            particles = particles.Select(p => new { diameter = p.Diameter, touchesEdge = p.TouchesEdge }),
        });
        Core.Files[$"{job.Id}/particle-diameters"] = (body, "application/json");
    }

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response, HttpStatusCode expected)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(expected == response.StatusCode, $"{response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement;
    }

    private static Task<HttpResponseMessage> SetAsync(TestUser user, Job segmentation, object body) =>
        user.Http.PutAsJsonAsync($"api/jobs/{segmentation.Id}/size-reference", body);

    private static async Task<string?> ErrorCodeOfAsync(Task<HttpResponseMessage> request, HttpStatusCode expected) =>
        (await ReadAsync(await request, expected)).GetProperty("errorCode").GetString();

    // ---- Particle diameters ----------------------------------------------------------------------------

    [Fact]
    public async Task Core_s_answer_is_passed_on_and_then_kept_for_completed_jobs()
    {
        var user = await _gateway.UserAsync();
        var job = await SegmentationAsync(user);
        Diameters(job, "gong", "um", (183.31, true), (200.42, false));

        var first = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.OK);
        Core.Files.TryRemove($"{job.Id}/particle-diameters", out _);
        var second = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.OK);

        Assert.Equal(("gong", 2, 1), (first.GetProperty("source").GetString(), first.GetProperty("particleCount").GetInt32(),
            first.GetProperty("touchingEdgeCount").GetInt32()));
        Assert.Equal(first.ToString(), second.ToString());
        Assert.Equal(1, Core.Gets[$"{job.Id}/particle-diameters"]);
    }

    [Fact]
    public async Task Jobs_that_have_no_particle_sizes_are_refused_without_asking_core()
    {
        var user = await _gateway.UserAsync();
        var running = await SegmentationAsync(user, JobStatus.Running);
        var mesh = await _gateway.AddJobAsync(user, j => (j.JobType, j.Status) = (JobType.MeshProcessing, JobStatus.Completed));

        Assert.Equal("job_not_completed", await ErrorCodeOfAsync(user.Http.GetAsync($"api/jobs/{running.Id}/particle-diameters"), HttpStatusCode.BadRequest));
        Assert.Equal("unsupported_job_type", await ErrorCodeOfAsync(user.Http.GetAsync($"api/jobs/{mesh.Id}/particle-diameters"), HttpStatusCode.BadRequest));
        Assert.False(Core.Gets.ContainsKey($"{mesh.Id}/particle-diameters"));
        Assert.False(Core.Gets.ContainsKey($"{running.Id}/particle-diameters"));
    }

    [Fact]
    public async Task A_lovamap_job_s_answer_is_passed_on_with_core_s_edge_fields()
    {
        var user = await _gateway.UserAsync();
        var job = await LovamapAsync(user);
        Core.Files[$"{job.Id}/particle-diameters"] = (JsonSerializer.SerializeToUtf8Bytes(new
        {
            jobId = $"{job.Id}", source = "lovamap", method = (string?)null, diameterDefinition = "equivalentSphere", unit = "um",
            particleCount = 1, touchingEdgeCount = (int?)null, edgeExcludedCount = 0, edgeKnown = false, edgeUnknownReason = "sphere_input",
            particles = new[] { new { diameter = 1.86, touchesEdge = (bool?)null } },
        }), "application/json");

        var answer = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.OK);

        Assert.Equal(("lovamap", false, "sphere_input"), (answer.GetProperty("source").GetString(), answer.GetProperty("edgeKnown").GetBoolean(),
            answer.GetProperty("edgeUnknownReason").GetString()));
        Assert.Equal(JsonValueKind.Null, answer.GetProperty("particles")[0].GetProperty("touchesEdge").ValueKind);
    }

    [Fact]
    public async Task Core_s_errors_keep_their_code_and_are_not_kept()
    {
        var user = await _gateway.UserAsync();
        var job = await SegmentationAsync(user, method: "biomatcha");
        Core.Answers[$"{job.Id}/particle-diameters"] =
            FakeCore.Error(400, "no_lovamap_input", "This BioMATCHA job was run without LOVAMAP export.");

        Assert.Equal("no_lovamap_input", await ErrorCodeOfAsync(user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.BadRequest));
        Core.Answers.TryRemove($"{job.Id}/particle-diameters", out _);
        Diameters(job, "biomatcha", "um", (90, false));
        await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.OK);

        Core.Answers[$"{job.Id}/particle-diameters"] = FakeCore.Error(500, "unreadable_result", "Damaged.");
        var other = await SegmentationAsync(user);
        Core.Answers[$"{other.Id}/particle-diameters"] = FakeCore.Error(500, "unreadable_result", "Damaged.");
        Assert.Equal("unreadable_result", await ErrorCodeOfAsync(user.Http.GetAsync($"api/jobs/{other.Id}/particle-diameters"), HttpStatusCode.BadGateway));
    }

    // ---- Reference sizes -------------------------------------------------------------------------------

    [Fact]
    public async Task A_segmentation_has_no_reference_at_first()
    {
        var user = await _gateway.UserAsync();
        var job = await SegmentationAsync(user);

        var answer = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/size-reference"), HttpStatusCode.OK);

        Assert.Equal(JsonValueKind.Null, answer.GetProperty("data").ValueKind);
    }

    [Fact]
    public async Task The_reference_can_be_copied_from_a_monolayer_then_replaced_by_a_CSV_and_removed()
    {
        var user = await _gateway.UserAsync();
        var segmentation = await SegmentationAsync(user);
        var monolayer = await MonolayerAsync(user);
        Diameters(monolayer, "monolayer", "um", (110, false), (120.5, false));

        var fromMonolayer = (await ReadAsync(await SetAsync(user, segmentation, new { monolayerJobId = $"{monolayer.Id}" }), HttpStatusCode.OK))
            .GetProperty("data");
        Core.Files.Clear(); // a copy: it no longer needs core
        var stored = (await ReadAsync(await user.Http.GetAsync($"api/jobs/{segmentation.Id}/size-reference"), HttpStatusCode.OK))
            .GetProperty("data");

        Assert.Equal(("monolayer", "layer.tif", $"{monolayer.Id}", "cellpose", "equivalentCircle"),
            (stored.GetProperty("source").GetString(), stored.GetProperty("name").GetString(), stored.GetProperty("monolayerJobId").GetString(),
                stored.GetProperty("method").GetString(), stored.GetProperty("diameterDefinition").GetString()));
        Assert.Equal([110, 120.5], stored.GetProperty("diameters").EnumerateArray().Select(d => d.GetDouble()));
        Assert.Equal(12, stored.GetProperty("edgeExcludedCount").GetInt32());
        Assert.Equal(fromMonolayer.ToString(), stored.ToString());

        var fromCsv = (await ReadAsync(await SetAsync(user, segmentation, new { fileName = "C:\\data\\sizes.csv", diameters = new[] { 95.5, 101 } }),
            HttpStatusCode.OK)).GetProperty("data");
        Assert.Equal(("csv", "sizes.csv", JsonValueKind.Null), (fromCsv.GetProperty("source").GetString(), fromCsv.GetProperty("name").GetString(),
            fromCsv.GetProperty("monolayerJobId").ValueKind));
        Assert.Equal([95.5, 101], fromCsv.GetProperty("diameters").EnumerateArray().Select(d => d.GetDouble()));

        await ReadAsync(await user.Http.DeleteAsync($"api/jobs/{segmentation.Id}/size-reference"), HttpStatusCode.NoContent);
        var after = await ReadAsync(await user.Http.GetAsync($"api/jobs/{segmentation.Id}/size-reference"), HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, after.GetProperty("data").ValueKind);
    }

    [Fact]
    public async Task Bad_references_are_refused_and_change_nothing()
    {
        var user = await _gateway.UserAsync();
        var segmentation = await SegmentationAsync(user);
        var otherMonolayer = await MonolayerAsync(await _gateway.UserAsync());
        var running = await MonolayerAsync(user, JobStatus.Running);
        var inPixels = await MonolayerAsync(user);
        Diameters(inPixels, "monolayer", "px", (40, false));
        var empty = await MonolayerAsync(user);
        Diameters(empty, "monolayer", "um");
        var otherSegmentation = await SegmentationAsync(user);
        var monolayer = await MonolayerAsync(user);

        var refusals = new (object Body, HttpStatusCode Status, string Code)[]
        {
            (new { monolayerJobId = $"{otherMonolayer.Id}" }, HttpStatusCode.NotFound, "job_not_found"),
            (new { monolayerJobId = "nope" }, HttpStatusCode.NotFound, "job_not_found"),
            (new { monolayerJobId = $"{otherSegmentation.Id}" }, HttpStatusCode.BadRequest, "not_a_monolayer"),
            (new { monolayerJobId = $"{running.Id}" }, HttpStatusCode.BadRequest, "job_not_completed"),
            (new { monolayerJobId = $"{inPixels.Id}" }, HttpStatusCode.BadRequest, "pixel_units"),
            (new { monolayerJobId = $"{empty.Id}" }, HttpStatusCode.BadRequest, "no_particles"),
            (new { diameters = Array.Empty<double>() }, HttpStatusCode.BadRequest, "invalid_diameters"),
            (new { diameters = new[] { 100, -1.0 } }, HttpStatusCode.BadRequest, "invalid_diameters"),
            (new { diameters = new double[100_001] }, HttpStatusCode.BadRequest, "invalid_diameters"),
            (new { }, HttpStatusCode.BadRequest, "invalid_reference"),
            (new { monolayerJobId = $"{monolayer.Id}", diameters = new[] { 100.0 } }, HttpStatusCode.BadRequest, "invalid_reference"),
        };
        foreach (var (body, status, code) in refusals)
            Assert.Equal(code, await ErrorCodeOfAsync(SetAsync(user, segmentation, body), status));

        Assert.Equal("not_a_segmentation", await ErrorCodeOfAsync(SetAsync(user, monolayer, new { diameters = new[] { 100.0 } }), HttpStatusCode.BadRequest));
        Assert.Null((await _gateway.FindJobAsync(segmentation.Id)).SizeReference);
    }

    [Fact]
    public async Task A_lovamap_job_can_have_a_reference()
    {
        var user = await _gateway.UserAsync();
        var lovamap = await LovamapAsync(user);

        var set = (await ReadAsync(await SetAsync(user, lovamap, new { fileName = "sizes.csv", diameters = new[] { 95.5, 101 } }), HttpStatusCode.OK))
            .GetProperty("data");

        Assert.Equal("csv", set.GetProperty("source").GetString());
        Assert.NotNull((await _gateway.FindJobAsync(lovamap.Id)).SizeReference);
    }

    [Fact]
    public async Task A_lovamap_job_made_from_a_segmentation_starts_with_a_copy_of_its_reference()
    {
        var user = await _gateway.UserAsync();
        var segmentation = await _gateway.AddJobAsync(user, j => (j.JobType, j.Status, j.IsSubmittedToCore, j.SegmentationMethod, j.ObjectCount) =
            (JobType.ParticleSegmentation, JobStatus.Completed, true, "gong", 12));
        await ReadAsync(await SetAsync(user, segmentation, new { fileName = "sizes.csv", diameters = new[] { 95.5, 101 } }), HttpStatusCode.OK);

        var response = await user.Http.PostAsJsonAsync("api/jobs/submit-lovamap-from-source", new { sourceJobId = segmentation.Id });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var lovamap = await _gateway.FindJobAsync(Guid.Parse(Core.Submissions.Last().JobId));

        Assert.Equal((await _gateway.FindJobAsync(segmentation.Id)).SizeReference!.RootElement.ToString(), lovamap.SizeReference!.RootElement.ToString());
        await ReadAsync(await user.Http.DeleteAsync($"api/jobs/{lovamap.Id}/size-reference"), HttpStatusCode.NoContent);
        Assert.NotNull((await _gateway.FindJobAsync(segmentation.Id)).SizeReference); // each its own copy
    }

    [Fact]
    public async Task The_options_are_the_owner_s_completed_monolayers_newest_first()
    {
        var user = await _gateway.UserAsync();
        var segmentation = await SegmentationAsync(user);
        var older = await MonolayerAsync(user);
        var newer = await MonolayerAsync(user);
        await MonolayerAsync(user, JobStatus.Running);
        await SegmentationAsync(user);
        await MonolayerAsync(await _gateway.UserAsync());

        var options = (await ReadAsync(await user.Http.GetAsync($"api/jobs/{segmentation.Id}/size-reference/options"), HttpStatusCode.OK))
            .GetProperty("data").EnumerateArray().ToList();

        Assert.Equal([$"{newer.Id}", $"{older.Id}"], options.Select(o => o.GetProperty("id").GetString()));
        Assert.Equal(("layer.tif", "cellpose"), (options[0].GetProperty("fileName").GetString(), options[0].GetProperty("method").GetString()));
    }

    [Fact]
    public async Task Other_people_s_jobs_are_not_found_but_admins_can_see_them()
    {
        var owner = await _gateway.UserAsync();
        var segmentation = await SegmentationAsync(owner);
        var monolayer = await MonolayerAsync(owner);
        Diameters(segmentation, "gong", "um", (100, false));
        Diameters(monolayer, "monolayer", "um", (100, false));
        var other = await _gateway.UserAsync();
        var admin = await _gateway.UserAsync(admin: true);

        foreach (var path in new[] { "particle-diameters", "size-reference", "size-reference/options" })
        {
            Assert.Equal(HttpStatusCode.NotFound, (await other.Http.GetAsync($"api/jobs/{segmentation.Id}/{path}")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await admin.Http.GetAsync($"api/jobs/{segmentation.Id}/{path}")).StatusCode);
        }
        Assert.Equal(HttpStatusCode.NotFound, (await SetAsync(other, segmentation, new { diameters = new[] { 100.0 } })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.Http.DeleteAsync($"api/jobs/{segmentation.Id}/size-reference")).StatusCode);

        // An admin can use the owner's monolayer
        await ReadAsync(await SetAsync(admin, segmentation, new { monolayerJobId = $"{monolayer.Id}" }), HttpStatusCode.OK);
    }
}
