using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Data.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace Tests;

/// <summary>Comparing the particle sizes of a monolayer (2D) with 3D segmentations of the same particles.</summary>
[Collection("gateway")]
public class ParticleComparisonTests : IDisposable
{
    private readonly GatewayFixture _gateway;
    private FakeCore Core => _gateway.Core;

    public ParticleComparisonTests(GatewayFixture gateway) => _gateway = gateway;
    public void Dispose() => Core.Reset();

    private Task<Job> MonolayerAsync(TestUser owner, JobStatus status = JobStatus.Completed) =>
        _gateway.AddJobAsync(owner, j => (j.JobType, j.Status, j.IsSubmittedToCore, j.InputFileName) =
            (JobType.MonolayerAnalysis, status, true, "layer.tif"));

    private Task<Job> SegmentationAsync(TestUser owner, JobStatus status = JobStatus.Completed, string method = "gong") =>
        _gateway.AddJobAsync(owner, j => (j.JobType, j.Status, j.IsSubmittedToCore, j.SegmentationMethod, j.InputFileName) =
            (JobType.ParticleSegmentation, status, true, method, "stack.tif"));

    /// <summary>Core's answer, in the form of core's documentation.</summary>
    private void Diameters(Job job, string source, params (double Diameter, bool TouchesEdge)[] particles)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(new
        {
            jobId = $"{job.Id}", source, method = source == "monolayer" ? "cellpose" : null,
            diameterDefinition = source == "monolayer" ? "equivalentCircle" : "equivalentSphere",
            unit = "um", particleCount = particles.Length, touchingEdgeCount = particles.Count(p => p.TouchesEdge),
            edgeExcludedCount = 0,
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

    private static Task<HttpResponseMessage> LinkAsync(TestUser user, Job monolayer, object segmentationJobId) =>
        user.Http.PostAsJsonAsync($"api/jobs/{monolayer.Id}/comparison-links", new { segmentationJobId = $"{segmentationJobId}" });

    // ---- Particle diameters ----------------------------------------------------------------------------

    [Fact]
    public async Task Core_s_answer_is_passed_on_and_then_kept_for_completed_jobs()
    {
        var user = await _gateway.UserAsync();
        var job = await SegmentationAsync(user);
        Diameters(job, "gong", (183.31, true), (200.42, false));

        var first = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.OK);
        Core.Files.TryRemove($"{job.Id}/particle-diameters", out _);
        var second = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.OK);

        Assert.Equal(("gong", 2, 1), (first.GetProperty("source").GetString(), first.GetProperty("particleCount").GetInt32(),
            first.GetProperty("touchingEdgeCount").GetInt32()));
        Assert.Equal(183.31, first.GetProperty("particles")[0].GetProperty("diameter").GetDouble());
        Assert.Equal(first.ToString(), second.ToString());
        Assert.Equal(1, Core.Gets[$"{job.Id}/particle-diameters"]);
    }

    [Fact]
    public async Task Other_people_s_jobs_are_not_found_but_admins_can_see_them()
    {
        var owner = await _gateway.UserAsync();
        var job = await MonolayerAsync(owner);
        Diameters(job, "monolayer", (100, false));

        var other = await _gateway.UserAsync();
        var admin = await _gateway.UserAsync(admin: true);

        foreach (var path in new[] { "particle-diameters", "particle-comparison", "comparison-links", "comparison-candidates" })
        {
            Assert.Equal(HttpStatusCode.NotFound, (await other.Http.GetAsync($"api/jobs/{job.Id}/{path}")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await admin.Http.GetAsync($"api/jobs/{job.Id}/{path}")).StatusCode);
        }
    }

    [Fact]
    public async Task Jobs_that_have_no_particle_sizes_are_refused_without_asking_core()
    {
        var user = await _gateway.UserAsync();
        var running = await SegmentationAsync(user, JobStatus.Running);
        var lovamap = await _gateway.AddJobAsync(user, j => (j.JobType, j.Status) = (JobType.Lovamap, JobStatus.Completed));

        var notCompleted = await ReadAsync(await user.Http.GetAsync($"api/jobs/{running.Id}/particle-diameters"), HttpStatusCode.BadRequest);
        var unsupported = await ReadAsync(await user.Http.GetAsync($"api/jobs/{lovamap.Id}/particle-diameters"), HttpStatusCode.BadRequest);

        Assert.Equal("job_not_completed", notCompleted.GetProperty("errorCode").GetString());
        Assert.Equal("unsupported_job_type", unsupported.GetProperty("errorCode").GetString());
        Assert.False(Core.Gets.ContainsKey($"{running.Id}/particle-diameters"));
        Assert.False(Core.Gets.ContainsKey($"{lovamap.Id}/particle-diameters"));
    }

    [Fact]
    public async Task Core_s_errors_keep_their_code_and_are_not_kept()
    {
        var user = await _gateway.UserAsync();
        var job = await SegmentationAsync(user, method: "biomatcha");
        Core.Answers[$"{job.Id}/particle-diameters"] =
            FakeCore.Error(400, "no_lovamap_input", "This BioMATCHA job was run without LOVAMAP export.");

        var refused = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.BadRequest);
        Core.Answers.TryRemove($"{job.Id}/particle-diameters", out _);
        Diameters(job, "biomatcha", (90, false));
        var later = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.OK);

        Assert.Equal(("no_lovamap_input", "This BioMATCHA job was run without LOVAMAP export."),
            (refused.GetProperty("errorCode").GetString(), refused.GetProperty("message").GetString()));
        Assert.Equal("biomatcha", later.GetProperty("source").GetString());
    }

    [Fact]
    public async Task A_damaged_result_at_core_is_a_bad_gateway()
    {
        var user = await _gateway.UserAsync();
        var job = await SegmentationAsync(user);
        Core.Answers[$"{job.Id}/particle-diameters"] = FakeCore.Error(500, "unreadable_result", "The result file is damaged.");

        var answer = await ReadAsync(await user.Http.GetAsync($"api/jobs/{job.Id}/particle-diameters"), HttpStatusCode.BadGateway);

        Assert.Equal("unreadable_result", answer.GetProperty("errorCode").GetString());
    }

    // ---- Links -----------------------------------------------------------------------------------------

    [Fact]
    public async Task Candidates_are_the_owner_s_segmentations_that_can_still_be_linked()
    {
        var user = await _gateway.UserAsync();
        var monolayer = await MonolayerAsync(user);
        var gong = await SegmentationAsync(user);
        var biomatcha = await SegmentationAsync(user, JobStatus.Running, "biomatcha");
        await SegmentationAsync(user, JobStatus.Failed);
        await MonolayerAsync(user);
        await SegmentationAsync(await _gateway.UserAsync());
        await ReadAsync(await LinkAsync(user, monolayer, gong.Id), HttpStatusCode.Created);

        var candidates = await ReadAsync(await user.Http.GetAsync($"api/jobs/{monolayer.Id}/comparison-candidates"), HttpStatusCode.OK);

        Assert.Equal([$"{biomatcha.Id}"], candidates.GetProperty("data").EnumerateArray().Select(j => j.GetProperty("id").GetString()));
    }

    [Fact]
    public async Task A_link_is_seen_from_both_jobs_and_can_be_removed()
    {
        var user = await _gateway.UserAsync();
        var monolayer = await MonolayerAsync(user);
        var segmentation = await SegmentationAsync(user);

        var created = await ReadAsync(await LinkAsync(user, monolayer, segmentation.Id), HttpStatusCode.Created);
        await ReadAsync(await LinkAsync(user, monolayer, segmentation.Id), HttpStatusCode.OK); // again: no change
        var fromMonolayer = await ReadAsync(await user.Http.GetAsync($"api/jobs/{monolayer.Id}/comparison-links"), HttpStatusCode.OK);
        var fromSegmentation = await ReadAsync(await user.Http.GetAsync($"api/jobs/{segmentation.Id}/comparison-links"), HttpStatusCode.OK);

        Assert.Equal($"{segmentation.Id}", created.GetProperty("data").GetProperty("segmentationJob").GetProperty("id").GetString());
        foreach (var links in new[] { fromMonolayer, fromSegmentation })
        {
            var link = Assert.Single(links.GetProperty("data").EnumerateArray());
            Assert.Equal(($"{monolayer.Id}", $"{segmentation.Id}"),
                (link.GetProperty("monolayerJob").GetProperty("id").GetString(), link.GetProperty("segmentationJob").GetProperty("id").GetString()));
        }

        await ReadAsync(await user.Http.DeleteAsync($"api/jobs/{monolayer.Id}/comparison-links/{segmentation.Id}"), HttpStatusCode.NoContent);
        await ReadAsync(await user.Http.DeleteAsync($"api/jobs/{monolayer.Id}/comparison-links/{segmentation.Id}"), HttpStatusCode.NotFound);
        var after = await ReadAsync(await user.Http.GetAsync($"api/jobs/{segmentation.Id}/comparison-links"), HttpStatusCode.OK);
        Assert.Empty(after.GetProperty("data").EnumerateArray());
    }

    [Fact]
    public async Task Only_a_monolayer_can_be_linked_and_only_to_a_segmentation_the_user_may_see()
    {
        var user = await _gateway.UserAsync();
        var monolayer = await MonolayerAsync(user);
        var otherMonolayer = await MonolayerAsync(user);
        var segmentation = await SegmentationAsync(user);
        var someoneElses = await SegmentationAsync(await _gateway.UserAsync());

        Assert.Equal("job_not_found", (await ReadAsync(await LinkAsync(user, monolayer, someoneElses.Id), HttpStatusCode.NotFound))
            .GetProperty("errorCode").GetString());
        Assert.Equal("job_not_found", (await ReadAsync(await LinkAsync(user, monolayer, Guid.NewGuid()), HttpStatusCode.NotFound))
            .GetProperty("errorCode").GetString());
        Assert.Equal("not_a_segmentation", (await ReadAsync(await LinkAsync(user, monolayer, otherMonolayer.Id), HttpStatusCode.BadRequest))
            .GetProperty("errorCode").GetString());
        Assert.Equal("not_a_monolayer", (await ReadAsync(await LinkAsync(user, segmentation, monolayer.Id), HttpStatusCode.BadRequest))
            .GetProperty("errorCode").GetString());
        Assert.Equal("invalid_job_id", (await ReadAsync(await LinkAsync(user, monolayer, "nope"), HttpStatusCode.BadRequest))
            .GetProperty("errorCode").GetString());

        await using var db = _gateway.NewDb();
        Assert.False(await db.ParticleComparisonLinks.AnyAsync(l => l.MonolayerJobId == monolayer.Id || l.MonolayerJobId == segmentation.Id));
    }

    [Fact]
    public async Task Deleting_a_job_deletes_its_links()
    {
        var user = await _gateway.UserAsync();
        var monolayer = await MonolayerAsync(user);
        var segmentation = await SegmentationAsync(user);
        await ReadAsync(await LinkAsync(user, monolayer, segmentation.Id), HttpStatusCode.Created);

        await using var db = _gateway.NewDb();
        await db.Jobs.Where(j => j.Id == segmentation.Id).ExecuteDeleteAsync();

        Assert.False(await db.ParticleComparisonLinks.AnyAsync(l => l.MonolayerJobId == monolayer.Id));
    }

    // ---- The comparison --------------------------------------------------------------------------------

    [Fact]
    public async Task The_comparison_has_the_monolayer_first_and_a_failing_job_does_not_hide_the_others()
    {
        var user = await _gateway.UserAsync();
        var monolayer = await MonolayerAsync(user);
        var gong = await SegmentationAsync(user);
        var running = await SegmentationAsync(user, JobStatus.Running, "biomatcha");
        Diameters(monolayer, "monolayer", (110, false), (120, false));
        Diameters(gong, "gong", (100, true), (115, false), (125, false));
        await ReadAsync(await LinkAsync(user, monolayer, gong.Id), HttpStatusCode.Created);
        await ReadAsync(await LinkAsync(user, monolayer, running.Id), HttpStatusCode.Created);

        var comparison = (await ReadAsync(await user.Http.GetAsync($"api/jobs/{monolayer.Id}/particle-comparison"), HttpStatusCode.OK))
            .GetProperty("data");
        var series = comparison.GetProperty("series").EnumerateArray().ToList();

        Assert.Equal($"{monolayer.Id}", comparison.GetProperty("monolayerJobId").GetString());
        Assert.Equal([$"{monolayer.Id}", $"{gong.Id}", $"{running.Id}"], series.Select(s => s.GetProperty("job").GetProperty("id").GetString()));
        Assert.Equal(JsonValueKind.Null, series[0].GetProperty("linkedAt").ValueKind);
        Assert.Equal(("monolayer", 2), (series[0].GetProperty("diameters").GetProperty("source").GetString(),
            series[0].GetProperty("diameters").GetProperty("particleCount").GetInt32()));
        Assert.Equal(3, series[1].GetProperty("diameters").GetProperty("particles").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, series[1].GetProperty("errorCode").ValueKind);
        Assert.Equal(("job_not_completed", JsonValueKind.Null),
            (series[2].GetProperty("errorCode").GetString(), series[2].GetProperty("diameters").ValueKind));
    }

    [Fact]
    public async Task The_comparison_leaves_out_jobs_the_user_may_not_see()
    {
        // An admin may link jobs of different people. Each owner only sees their own.
        var owner = await _gateway.UserAsync();
        var admin = await _gateway.UserAsync(admin: true);
        var monolayer = await MonolayerAsync(owner);
        var mine = await SegmentationAsync(owner);
        var someoneElses = await SegmentationAsync(await _gateway.UserAsync());
        foreach (var job in new[] { monolayer, mine, someoneElses }) Diameters(job, job == monolayer ? "monolayer" : "gong", (100, false));
        await ReadAsync(await LinkAsync(admin, monolayer, mine.Id), HttpStatusCode.Created);
        await ReadAsync(await LinkAsync(admin, monolayer, someoneElses.Id), HttpStatusCode.Created);

        var ofOwner = (await ReadAsync(await owner.Http.GetAsync($"api/jobs/{monolayer.Id}/particle-comparison"), HttpStatusCode.OK))
            .GetProperty("data").GetProperty("series");
        var ofAdmin = (await ReadAsync(await admin.Http.GetAsync($"api/jobs/{monolayer.Id}/particle-comparison"), HttpStatusCode.OK))
            .GetProperty("data").GetProperty("series");
        var links = (await ReadAsync(await owner.Http.GetAsync($"api/jobs/{monolayer.Id}/comparison-links"), HttpStatusCode.OK))
            .GetProperty("data");

        Assert.Equal(2, ofOwner.GetArrayLength());
        Assert.Equal(3, ofAdmin.GetArrayLength());
        Assert.Equal(1, links.GetArrayLength());
    }

    [Fact]
    public async Task The_comparison_is_only_made_from_a_monolayer()
    {
        var user = await _gateway.UserAsync();
        var segmentation = await SegmentationAsync(user);

        var answer = await ReadAsync(await user.Http.GetAsync($"api/jobs/{segmentation.Id}/particle-comparison"), HttpStatusCode.BadRequest);

        Assert.Equal("not_a_monolayer", answer.GetProperty("errorCode").GetString());
    }
}
