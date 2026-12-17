using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Data.Models;
using Microsoft.AspNetCore.Http;

namespace Tests;

[Collection("gateway")]
public class MonolayerJobTests : IDisposable
{
    private readonly GatewayFixture _gateway;
    private FakeCore Core => _gateway.Core;

    public MonolayerJobTests(GatewayFixture gateway) => _gateway = gateway;
    public void Dispose() => Core.Reset();

    private static MultipartFormDataContent Form(string? diameter = null, string? pixelSize = null, string fileName = "my layer.tif", string? method = null)
    {
        var form = new MultipartFormDataContent { { new ByteArrayContent(TestTiff.Create(pages: 1)), "TifFile", fileName } };
        if (diameter != null) form.Add(new StringContent(diameter), "DiameterUm");
        if (pixelSize != null) form.Add(new StringContent(pixelSize), "PixelSizeUm");
        if (method != null) form.Add(new StringContent(method), "Method");
        return form;
    }

    private static async Task<JsonElement> SubmitAsync(TestUser user, HttpStatusCode expected, MultipartFormDataContent form)
    {
        var response = await user.Http.PostAsync("api/jobs/submit-monolayer-job", form);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(expected == response.StatusCode, $"{response.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    private static Guid IdOf(JsonElement response) => response.GetProperty("data").GetProperty("id").GetGuid();

    private async Task<(TestUser User, Guid Id)> RunningJobAsync()
    {
        var user = await _gateway.UserAsync();
        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Created, Form("100")));
        Core.Update($"{id}", j => j["status"] = 1);
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Running);
        return (user, id);
    }

    private void Complete(Guid id, int particles, params string[] warnings) => Core.Update($"{id}", j =>
    {
        (j["status"], j["jobType"], j["resultPath"], j["objectCount"]) = (2, 4, "/nowhere/guid/results.json", particles);
        j["warnings"] = new System.Text.Json.Nodes.JsonArray(warnings.Select(w => (System.Text.Json.Nodes.JsonNode)w!).ToArray());
    });

    // ---- Submitting ----------------------------------------------------------------------------------

    [Fact]
    public async Task Core_gets_the_job_type_by_name_and_the_sizes()
    {
        var user = await _gateway.UserAsync();

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Created, Form("116.35", "0.908")));

        var submission = Assert.Single(Core.SubmissionsOf($"{id}"));
        Assert.Equal(new Dictionary<string, string>
        {
            ["jobId"] = $"{id}", ["jobType"] = "MonolayerAnalysis", ["diameterUm"] = "116.35", ["pixelSizeUm"] = "0.908",
        }, submission.Fields);
        var job = await _gateway.FindJobAsync(id);
        Assert.Equal((JobType.MonolayerAnalysis, "my layer.tif", null), (job.JobType, job.InputFileName, job.SegmentationMethod));
        Assert.Equal("116.35", job.SegmentationParams!.RootElement.GetProperty("diameterUm").GetString());
    }

    [Fact]
    public async Task Both_sizes_can_be_left_out()
    {
        var user = await _gateway.UserAsync();

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Created, Form(" ")));

        Assert.Equal(["jobId", "jobType"], Core.SubmissionsOf($"{id}").Single().Fields.Keys.Order());
    }

    // ---- Method --------------------------------------------------------------------------------------

    [Theory]
    [InlineData(null, null, "cellpose")] // core's default
    [InlineData("cellpose", "cellpose", "cellpose")]
    [InlineData("circles", "circles", "circles")]
    public async Task The_method_reaches_core_and_is_shown(string? sent, string? expectedAtCore, string shown)
    {
        var user = await _gateway.UserAsync();

        var answer = await SubmitAsync(user, HttpStatusCode.Created, Form("100", method: sent));

        Assert.Equal(expectedAtCore, Core.SubmissionsOf($"{IdOf(answer)}").Single().Fields.GetValueOrDefault("method"));
        Assert.Equal(shown, answer.GetProperty("data").GetProperty("monolayerMethod").GetString());
        var listed = await user.Http.GetFromJsonAsync<JsonElement>("api/jobs/me");
        Assert.Equal(shown, listed.GetProperty("data")[0].GetProperty("monolayerMethod").GetString());
    }

    [Theory]
    [InlineData(JobType.MonolayerAnalysis, "cellpose")] // from before there was a choice
    [InlineData(JobType.ParticleSegmentation, null)]
    public async Task Jobs_without_a_saved_method(JobType type, string? expected)
    {
        var user = await _gateway.UserAsync();
        var job = await _gateway.AddJobAsync(user, j =>
            (j.JobType, j.SegmentationParams) = (type, JsonDocument.Parse("{\"diameterUm\":\"100\"}")));

        var json = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{job.Id}");

        Assert.Equal(expected, json.GetProperty("monolayerMethod").GetString());
    }

    /// <summary>Without a job, or anything sent to core.</summary>
    private async Task<string> RefusedAsync(HttpStatusCode expected, string method)
    {
        var user = await _gateway.UserAsync();
        var before = Core.Submissions.Count;

        var answer = await SubmitAsync(user, expected, Form("100", method: method));

        Assert.Equal(before, Core.Submissions.Count);
        Assert.Empty((await user.Http.GetFromJsonAsync<JsonElement>("api/jobs/me")).GetProperty("data").EnumerateArray());
        return answer.GetProperty("message").GetString()!;
    }

    [Fact]
    public async Task An_unknown_method_is_refused() =>
        Assert.Contains("must be cellpose or circles", await RefusedAsync(HttpStatusCode.BadRequest, "watershed"));

    [Theory]
    [InlineData("0.1.0")]
    [InlineData(null)]
    public async Task Circles_are_refused_if_core_has_no_version_for_it(string? version)
    {
        Core.MonolayerVersion = version;
        Assert.Contains("does not support circle finding", await RefusedAsync(HttpStatusCode.BadRequest, "circles"));
    }

    [Fact]
    public async Task Circles_are_refused_with_another_message_if_core_does_not_tell_its_version()
    {
        Core.IsInfoDown = true;
        Assert.Contains("cannot be reached", await RefusedAsync(HttpStatusCode.ServiceUnavailable, "circles"));

        await SubmitAsync(await _gateway.UserAsync(), HttpStatusCode.Created, Form("100", method: "cellpose")); // not checked
    }

    [Theory]
    [InlineData("0.2.0", true)]
    [InlineData("0.10.0", true)]
    [InlineData("1.0.0", true)]
    [InlineData("0.1.0", false)]
    [InlineData("0.1.10", false)]
    [InlineData("latest", false)]
    [InlineData("bc61ec5", false)]
    [InlineData("1234567", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Circles_need_version_0_2_0(string? version, bool expected) =>
        Assert.Equal(expected, Infrastructure.Helpers.MonolayerMethods.SupportsCircles(version));

    // ---- Wrong input ---------------------------------------------------------------------------------

    [Theory]
    [InlineData("0", null, "my layer.tif", "particle diameter")]
    [InlineData("NaN", null, "my layer.tif", "particle diameter")]
    [InlineData("100", "-1", "my layer.tif", "pixel size")]
    [InlineData("100", null, "my layer.png", ".tif")]
    public async Task Wrong_input_does_not_reach_core(string diameter, string? pixelSize, string fileName, string expected)
    {
        var user = await _gateway.UserAsync();
        var before = Core.Submissions.Count;

        var answer = await SubmitAsync(user, HttpStatusCode.BadRequest, Form(diameter, pixelSize, fileName));

        Assert.Contains(expected, answer.GetProperty("message").GetString());
        Assert.Equal(before, Core.Submissions.Count);
    }

    [Fact]
    public async Task The_user_sees_why_core_refuses_a_file()
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = _ => Task.FromResult<IResult?>(FakeCore.Error(400, "invalid_parameters", "The image has 4 channels."));

        var answer = await SubmitAsync(user, HttpStatusCode.BadRequest, Form("100"));

        Assert.Equal("The image has 4 channels.", answer.GetProperty("message").GetString());
        var job = await _gateway.FindJobAsync(Guid.Parse(Core.Submissions.Last().JobId));
        Assert.Equal((JobStatus.Failed, "The image has 4 channels."), (job.Status, job.ErrorMessage));
    }

    [Theory]
    [InlineData(true, JobStatus.Completed)]
    [InlineData(false, JobStatus.Failed)]
    public async Task The_gateway_finds_out_what_happened_if_the_answer_is_lost(bool coreHasIt, JobStatus expected)
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = s =>
        {
            if (coreHasIt) Core.Jobs[s.JobId] = new() { ["id"] = 1, ["jobId"] = s.JobId, ["status"] = 2, ["submittedAt"] = DateTime.UtcNow, ["resultPath"] = "/nowhere/results.json" };
            return Task.FromResult<IResult?>(Results.Text("<html>504</html>", "text/html", statusCode: 504));
        };

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Accepted, Form("100")));

        var job = await _gateway.WaitForJobAsync(id, j => j.Status == expected, seconds: 30);
        Assert.Equal(!coreHasIt, job.ErrorMessage?.Contains("never received") ?? false);
        Assert.DoesNotContain("GPU", job.ErrorMessage ?? "");
    }

    // ---- Results -------------------------------------------------------------------------------------

    [Theory]
    [InlineData(337)]
    [InlineData(0)] // a valid result
    public async Task A_completed_job_has_its_count_warnings_result_and_previews(int particles)
    {
        var (user, id) = await RunningJobAsync();
        var results = Encoding.UTF8.GetBytes($$"""{"filename": "guid.tif", "particle_count": {{particles}}}""");
        Core.Files[$"{id}/raw-results"] = (results, "application/json");
        Core.Files[$"{id}/previews/segmented.png"] = ([1, 2, 3], "image/png");
        Complete(id, particles, "Check the outlines.");
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Completed);

        var job = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{id}");

        Assert.Equal("MonolayerAnalysis", job.GetProperty("jobType").GetString());
        Assert.Equal("my layer.tif", job.GetProperty("fileName").GetString());
        Assert.Equal(particles, job.GetProperty("objectCount").GetInt32());
        Assert.Equal("Check the outlines.", job.GetProperty("warnings")[0].GetString());
        Assert.True(job.GetProperty("hasResults").GetBoolean());
        Assert.Equal(JsonValueKind.Null, job.GetProperty("segmentationMethod").ValueKind);
        Assert.Equal(results, await user.Http.GetByteArrayAsync($"api/jobs/{id}/result"));
        Assert.Equal([1, 2, 3], await user.Http.GetByteArrayAsync($"api/jobs/{id}/previews/segmented.png"));

        var other = await _gateway.UserAsync();
        foreach (var path in new[] { "", "/result", "/previews", "/previews/segmented.png", "/input", "/logs" })
            Assert.Equal(HttpStatusCode.NotFound, (await other.Http.GetAsync($"api/jobs/{id}{path}")).StatusCode);
    }

    [Fact]
    public async Task It_cannot_become_a_scaffold_or_the_source_of_a_LOVAMAP_job()
    {
        var user = await _gateway.UserAsync();
        var job = await _gateway.AddJobAsync(user, j =>
            (j.JobType, j.Status, j.IsSubmittedToCore) = (JobType.MonolayerAnalysis, JobStatus.Completed, true));
        var before = Core.Submissions.Count;

        var source = await user.Http.PostAsJsonAsync("api/jobs/submit-lovamap-from-source", new { sourceJobId = job.Id });
        var scaffold = await user.Http.PostAsJsonAsync($"api/jobs/{job.Id}/save-scaffold",
            new { isSimulated = false, packingConfiguration = "Isotropic", containerShape = "", particles = Array.Empty<object>() });

        Assert.Equal((HttpStatusCode.BadRequest, HttpStatusCode.BadRequest), (source.StatusCode, scaffold.StatusCode));
        Assert.Contains("cannot be saved as a scaffold", await scaffold.Content.ReadAsStringAsync());
        Assert.Equal(before, Core.Submissions.Count);
    }

    [Fact]
    public async Task Admins_can_filter_and_count_these_jobs()
    {
        Assert.Equal([0, 1, 2, 3], new[] { JobType.Lovamap, JobType.ParticleSegmentation, JobType.MeshProcessing, JobType.MonolayerAnalysis }.Select(t => (int)t));
        var admin = await _gateway.UserAsync(admin: true);
        var job = await _gateway.AddJobAsync(admin, j => (j.JobType, j.Status) = (JobType.MonolayerAnalysis, JobStatus.Completed));

        var listed = await admin.Http.GetFromJsonAsync<JsonElement>("api/jobs/all?jobType=MonolayerAnalysis&pageSize=50");

        var jobs = listed.GetProperty("data").EnumerateArray().ToList();
        Assert.Contains(jobs, j => j.GetProperty("id").GetGuid() == job.Id);
        Assert.All(jobs, j => Assert.Equal("MonolayerAnalysis", j.GetProperty("jobType").GetString()));

        var stats = await admin.Http.GetFromJsonAsync<JsonElement>("api/admin/job-stats");
        Assert.Contains(stats.GetProperty("data").GetProperty("jobTypeCounts").EnumerateArray(),
            c => c.GetProperty("jobType").GetString() == "MonolayerAnalysis" && c.GetProperty("count").GetInt32() > 0);
    }

    // ---- Cancelling ----------------------------------------------------------------------------------

    [Fact]
    public async Task A_running_job_is_stopped_once_core_says_so()
    {
        var (user, id) = await RunningJobAsync();
        Core.OnCancel = _ => Results.Ok(new { status = "Stopped" }); // the status of the job follows below

        var response = await user.Http.PostAsync($"api/jobs/{id}/cancel", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Equal(JobStatus.Running, (await _gateway.FindJobAsync(id)).Status);
        Assert.True((await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{id}")).GetProperty("cancelRequested").GetBoolean());

        Core.Update($"{id}", j => j["status"] = 4);
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Stopped);
    }

    [Fact]
    public async Task A_job_that_core_has_already_finished_keeps_its_result()
    {
        var (user, id) = await RunningJobAsync();
        Core.OnCancel = _ => Results.BadRequest("Job is not cancellable (current status: Completed).");

        var response = await user.Http.PostAsync($"api/jobs/{id}/cancel", null);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("The job has already finished.", await response.Content.ReadAsStringAsync());
        Assert.Null((await _gateway.FindJobAsync(id)).CancelRequestedAt);

        Complete(id, 12);
        var job = await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Completed);
        Assert.Equal(12, job.ObjectCount);
    }

    [Fact]
    public async Task A_job_keeps_running_if_core_cannot_be_reached()
    {
        var (user, id) = await RunningJobAsync();
        Core.OnCancel = _ => new HangUp();

        var response = await user.Http.PostAsync($"api/jobs/{id}/cancel", null);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("did not answer", await response.Content.ReadAsStringAsync());
        var job = await _gateway.FindJobAsync(id);
        Assert.Equal((JobStatus.Running, null), (job.Status, job.CancelRequestedAt));
    }

    [Fact]
    public async Task A_job_cancelled_during_the_upload_is_stopped_once_core_has_it()
    {
        var user = await _gateway.UserAsync();
        var uploaded = new TaskCompletionSource();
        var arrived = new TaskCompletionSource<string>();
        Core.BeforeAccept = async s => { arrived.SetResult(s.JobId); await uploaded.Task; return null; };

        var submitting = SubmitAsync(user, HttpStatusCode.Created, Form("100"));
        var id = Guid.Parse(await arrived.Task.WaitAsync(TimeSpan.FromSeconds(10)));
        Assert.Equal(HttpStatusCode.Accepted, (await user.Http.PostAsync($"api/jobs/{id}/cancel", null)).StatusCode);
        uploaded.SetResult();
        await submitting;

        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Stopped);
    }

    [Theory]
    [InlineData(JobType.Lovamap)]
    [InlineData(JobType.ParticleSegmentation)]
    [InlineData(JobType.MeshProcessing)]
    public async Task Other_jobs_are_still_stopped_at_once(JobType type)
    {
        var user = await _gateway.UserAsync();
        var job = await _gateway.AddJobAsync(user, j => (j.JobType, j.Status) = (type, JobStatus.Running));
        Core.OnCancel = _ => Results.StatusCode(500);

        var response = await user.Http.PostAsync($"api/jobs/{job.Id}/cancel", null);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(JobStatus.Stopped, (await _gateway.FindJobAsync(job.Id)).Status);
    }

    /// <summary>Closes the connection without an answer.</summary>
    private sealed class HangUp : IResult
    {
        public Task ExecuteAsync(HttpContext context) { context.Abort(); return Task.CompletedTask; }
    }
}
