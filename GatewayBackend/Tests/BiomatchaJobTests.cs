using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Data.Models;
using Microsoft.AspNetCore.Http;

namespace Tests;

/// <summary>BioMATCHA runs are billed, so the main thing is that one submission never reaches core twice.</summary>
[Collection("gateway")]
public class BiomatchaJobTests : IDisposable
{
    private readonly GatewayFixture _gateway;
    private FakeCore Core => _gateway.Core;

    public BiomatchaJobTests(GatewayFixture gateway) => _gateway = gateway;
    public void Dispose() => Core.Reset();

    private static MultipartFormDataContent Form(Guid? submissionId = null, HttpContent? file = null)
    {
        var form = new MultipartFormDataContent
        {
            { file ?? new ByteArrayContent(TestTiff.Create()), "TifFile", "my gel.tif" },
            { new StringContent("microgel"), "ObjectName" },
            { new StringContent("37.2"), "DiameterUm" },
            { new StringContent("0.31"), "Dx" },
            { new StringContent("2"), "Dz" },
            { new StringContent("1"), "FluorescentLabel" },
            { new StringContent("high"), "Resolution" },
        };
        if (submissionId != null) form.Add(new StringContent($"{submissionId}"), "SubmissionId");
        return form;
    }

    private static async Task<JsonElement> SubmitAsync(TestUser user, HttpStatusCode expected, Guid? submissionId = null, HttpContent? file = null)
    {
        var response = await user.Http.PostAsync("api/jobs/submit-biomatcha-job", Form(submissionId, file));
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(expected == response.StatusCode, $"{response.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    private static Guid IdOf(JsonElement response) => response.GetProperty("data").GetProperty("id").GetGuid();

    /// <summary>A job that core is working on.</summary>
    private async Task<(TestUser User, Guid Id)> RunningJobAsync()
    {
        var user = await _gateway.UserAsync();
        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Created));
        Core.Update($"{id}", j => j["status"] = 1);
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Running);
        return (user, id);
    }

    [Fact]
    public async Task Core_gets_the_job_with_only_the_fields_it_accepts()
    {
        var user = await _gateway.UserAsync();

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Created));

        var submission = Assert.Single(Core.SubmissionsOf($"{id}"));
        Assert.Equal(new Dictionary<string, string>
        {
            ["jobId"] = $"{id}", ["jobType"] = "ParticleSegmentation", ["segmentationMethod"] = "biomatcha",
            ["endUserId"] = user.Id, ["objectName"] = "microgel", ["diameterUm"] = "37.2", ["dx"] = "0.31",
            ["dz"] = "2", ["fluorescentLabel"] = "1", ["resolution"] = "high",
        }, submission.Fields);
        var job = await _gateway.FindJobAsync(id);
        Assert.Equal(("my gel.tif", "biomatcha", true), (job.InputFileName, job.SegmentationMethod, job.IsSubmittedToCore));
    }

    [Fact]
    public async Task Files_over_500_MB_are_only_accepted_for_BioMATCHA()
    {
        const long size = 510_000_000;
        var user = await _gateway.UserAsync();

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Created, file: new StreamContent(new ZeroStream(size))));
        Assert.Equal(size, Core.SubmissionsOf($"{id}").Single().FileLength);

        var before = Core.Submissions.Count;
        try
        {
            var gong = await user.Http.PostAsync("api/jobs/submit-segmentation-job", Form(file: new StreamContent(new ZeroStream(size))));
            Assert.False(gong.IsSuccessStatusCode);
        }
        catch (HttpRequestException) { } // the gateway may hang up during the upload
        Assert.Equal(before, Core.Submissions.Count);
    }

    // ---- Unclear submissions -------------------------------------------------------------------------

    [Fact]
    public async Task A_lost_answer_does_not_fail_the_job()
    {
        var user = await _gateway.UserAsync();
        var submission = Guid.NewGuid();
        // Core takes longer than the gateway waits, and only creates the job after that
        Core.BeforeAccept = async _ => { await Task.Delay(TimeSpan.FromSeconds(GatewayFixture.SubmitTimeoutSeconds + 2)); return null; };

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Accepted, submission));
        Assert.Equal(submission, id);
        Assert.Equal(JobStatus.Pending, (await _gateway.FindJobAsync(id)).Status);

        // The user tries again, for example after closing the message
        Assert.Equal(id, IdOf(await SubmitAsync(user, HttpStatusCode.Accepted, submission)));

        await _gateway.WaitForJobAsync(id, j => j.IsSubmittedToCore);
        Assert.Single(Core.SubmissionsOf($"{id}"));
    }

    [Fact]
    public async Task A_conflict_means_that_core_already_has_the_job()
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = s =>
        {
            Core.Jobs[s.JobId] = new() { ["id"] = 1, ["jobId"] = s.JobId, ["status"] = 1, ["submittedAt"] = DateTime.UtcNow };
            return Task.FromResult<IResult?>(Results.Conflict("A job with this JobId already exists."));
        };

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Accepted));

        await _gateway.WaitForJobAsync(id, j => j is { Status: JobStatus.Running, IsSubmittedToCore: true });
        Assert.Single(Core.SubmissionsOf($"{id}"));
    }

    [Theory]
    [InlineData(500), InlineData(502), InlineData(504)]
    public async Task A_proxy_error_after_core_took_the_job_does_not_fail_it(int status)
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = s =>
        {
            Core.Jobs[s.JobId] = new() { ["id"] = 1, ["jobId"] = s.JobId, ["status"] = 0, ["submittedAt"] = DateTime.UtcNow };
            return Task.FromResult<IResult?>(Results.Content("<html>Gateway Time-out</html>", "text/html", statusCode: status));
        };

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Accepted));

        await _gateway.WaitForJobAsync(id, j => j.IsSubmittedToCore);
    }

    [Fact]
    public async Task A_job_that_core_never_got_fails_only_after_a_while_and_is_not_sent_again()
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = _ => Task.FromResult<IResult?>(Results.StatusCode(502));

        var id = IdOf(await SubmitAsync(user, HttpStatusCode.Accepted));
        await Task.Delay(7000); // at least two polls
        Assert.Equal(JobStatus.Pending, (await _gateway.FindJobAsync(id)).Status);

        var job = await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Failed, 30);
        Assert.Contains("never received", job.ErrorMessage);
        Assert.Single(Core.SubmissionsOf($"{id}"));
    }

    [Fact]
    public async Task Two_identical_requests_at_once_start_one_run()
    {
        var user = await _gateway.UserAsync();
        var submission = Guid.NewGuid();

        var responses = await Task.WhenAll(Enumerable.Range(0, 5)
            .Select(_ => user.Http.PostAsync("api/jobs/submit-biomatcha-job", Form(submission))));

        Assert.All(responses, r => Assert.True(r.IsSuccessStatusCode, $"{r.StatusCode}"));
        Assert.Single(Core.SubmissionsOf($"{submission}"));
    }

    [Fact]
    public async Task A_submission_ID_of_another_user_is_refused()
    {
        var first = await _gateway.UserAsync();
        var second = await _gateway.UserAsync();
        var id = IdOf(await SubmitAsync(first, HttpStatusCode.Created));

        var response = await SubmitAsync(second, HttpStatusCode.Conflict, id);

        Assert.DoesNotContain("my gel", response.ToString());
        Assert.Single(Core.SubmissionsOf($"{id}"));
    }

    // ---- Refused submissions -------------------------------------------------------------------------

    [Fact]
    public async Task A_used_up_quota_is_reported_with_its_reset_date()
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = _ => Task.FromResult<IResult?>(Results.Json(new
        {
            error = "gpu_quota_exceeded", message = "You have 3 min left this month.", resetsAt = "2027-01-01T00:00:00Z",
        }, statusCode: 429));
        var submission = Guid.NewGuid();

        var response = await SubmitAsync(user, HttpStatusCode.TooManyRequests, submission);

        Assert.Equal("gpu_quota_exceeded", response.GetProperty("errorCode").GetString());
        Assert.Equal("You have 3 min left this month.", response.GetProperty("message").GetString());
        Assert.Equal("2027-01-01T00:00:00Z", response.GetProperty("data").GetProperty("resetsAt").GetString());
        Assert.Equal(JobStatus.Failed, (await _gateway.FindJobAsync(submission)).Status);
    }

    [Theory]
    [InlineData(400, "invalid_parameters", HttpStatusCode.BadRequest)]
    [InlineData(409, "compute_unavailable", HttpStatusCode.Conflict)]
    [InlineData(413, "file_too_large", HttpStatusCode.RequestEntityTooLarge)]
    [InlineData(503, "modal_not_configured", HttpStatusCode.ServiceUnavailable)]
    [InlineData(403, "end_user_not_allowed", HttpStatusCode.ServiceUnavailable)]
    public async Task A_refused_job_fails_at_once(int status, string code, HttpStatusCode expected)
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = _ => Task.FromResult<IResult?>(FakeCore.Error(status, code, "Because."));
        var submission = Guid.NewGuid();

        await SubmitAsync(user, expected, submission);

        Assert.Equal(JobStatus.Failed, (await _gateway.FindJobAsync(submission)).Status);
        Assert.Single(Core.SubmissionsOf($"{submission}"));
    }

    [Fact]
    public async Task Repeating_a_refused_submission_gives_the_reason_again()
    {
        var user = await _gateway.UserAsync();
        Core.BeforeAccept = _ => Task.FromResult<IResult?>(FakeCore.Error(400, "invalid_parameters", "The diameter is too small."));
        var submission = Guid.NewGuid();
        await SubmitAsync(user, HttpStatusCode.BadRequest, submission);

        var response = await SubmitAsync(user, HttpStatusCode.Conflict, submission);

        Assert.Equal("The diameter is too small.", response.GetProperty("message").GetString());
        Assert.Single(Core.SubmissionsOf($"{submission}"));
    }

    // ---- Cancelling ----------------------------------------------------------------------------------

    [Theory]
    [InlineData(4, JobStatus.Stopped)]
    [InlineData(2, JobStatus.Completed)] // it had just finished
    public async Task A_cancelled_job_gets_its_final_status_from_core(int coreStatus, JobStatus expected)
    {
        var (user, id) = await RunningJobAsync();
        Core.OnCancel = _ => Results.Json(new { status = "Cancelling" }, statusCode: 202);

        var response = await user.Http.PostAsync($"api/jobs/{id}/cancel", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Equal(JobStatus.Running, (await _gateway.FindJobAsync(id)).Status);
        var shown = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{id}");
        Assert.True(shown.GetProperty("cancelRequested").GetBoolean());

        Core.Update($"{id}", j => j["status"] = coreStatus);
        await _gateway.WaitForJobAsync(id, j => j.Status == expected);
    }

    [Fact]
    public async Task A_job_keeps_running_if_core_does_not_cancel_it()
    {
        var (user, id) = await RunningJobAsync();
        Core.OnCancel = _ => Results.StatusCode(500);

        var response = await user.Http.PostAsync($"api/jobs/{id}/cancel", null);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var job = await _gateway.FindJobAsync(id);
        Assert.Equal((JobStatus.Running, null), (job.Status, job.CancelRequestedAt));
    }

    [Fact]
    public async Task A_job_cancelled_during_the_upload_is_stopped_once_core_has_it()
    {
        var user = await _gateway.UserAsync();
        var submission = Guid.NewGuid();
        var uploaded = new TaskCompletionSource();
        Core.BeforeAccept = async _ => { await uploaded.Task; return null; };

        var submitting = SubmitAsync(user, HttpStatusCode.Created, submission);
        while (!Core.SubmissionsOf($"{submission}").Any()) await Task.Delay(50);
        Assert.Equal(HttpStatusCode.Accepted, (await user.Http.PostAsync($"api/jobs/{submission}/cancel", null)).StatusCode);
        uploaded.SetResult();
        await submitting;

        await _gateway.WaitForJobAsync(submission, j => j.Status == JobStatus.Stopped);
    }

    // ---- Results -------------------------------------------------------------------------------------

    [Fact]
    public async Task Warnings_and_quality_of_a_completed_job_are_shown()
    {
        var (user, id) = await RunningJobAsync();
        Core.Update($"{id}", j =>
        {
            (j["status"], j["resultPath"]) = (2, "/nowhere/x_microgel_lovamap.json");
            (j["objectCount"], j["coverage"], j["purity"]) = (12, 0.75, null);
            j["warnings"] = new System.Text.Json.Nodes.JsonArray("Few objects were found.");
        });
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Completed);

        var job = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{id}");

        Assert.Equal(12, job.GetProperty("objectCount").GetInt32());
        Assert.Equal(0.75, job.GetProperty("coverage").GetDouble());
        Assert.Equal(JsonValueKind.Null, job.GetProperty("purity").ValueKind);
        Assert.Equal("Few objects were found.", job.GetProperty("warnings")[0].GetString());
        Assert.Equal("my gel.tif", job.GetProperty("fileName").GetString());
        Assert.True(job.GetProperty("hasResults").GetBoolean());
    }

    [Fact]
    public async Task A_lovamap_run_uses_the_segmentation_as_its_source()
    {
        var (user, id) = await RunningJobAsync();
        Core.Update($"{id}", j => (j["status"], j["objectCount"], j["resultPath"]) = (2, 12, "/nowhere/x_microgel_lovamap.json"));
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Completed);

        var response = await user.Http.PostAsJsonAsync("api/jobs/submit-lovamap-from-source", new { sourceJobId = id });

        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var submission = Core.Submissions.Last();
        Assert.Equal(("Lovamap", $"{id}"), (submission.Fields["jobType"], submission.Fields["sourceJobId"]));
        Assert.Null(submission.FileName);
        Assert.NotEqual($"{id}", submission.JobId);
        Assert.Equal($"{id}", (await _gateway.FindJobAsync(Guid.Parse(submission.JobId))).SourceJobId);
    }

    [Fact]
    public async Task Without_objects_there_is_a_labels_image_but_no_lovamap_run()
    {
        var (user, id) = await RunningJobAsync();
        Core.Files[$"{id}/raw-results"] = ([7, 8, 9], "image/tiff");
        Core.Update($"{id}", j => (j["status"], j["objectCount"], j["resultPath"]) = (2, 0, "/nowhere/x_microgel_labels.tif"));
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Completed);
        var before = Core.Submissions.Count;

        var lovamap = await user.Http.PostAsJsonAsync("api/jobs/submit-lovamap-from-source", new { sourceJobId = id });
        Assert.Equal(HttpStatusCode.BadRequest, lovamap.StatusCode);
        Assert.Contains("no objects", await lovamap.Content.ReadAsStringAsync());
        Assert.Equal(before, Core.Submissions.Count);

        var result = await user.Http.GetAsync($"api/jobs/{id}/result");
        Assert.Equal("image/tiff", result.Content.Headers.ContentType!.MediaType);
        Assert.Equal($"job_{id}_labels.tif", result.Content.Headers.ContentDisposition!.FileNameStar);
        Assert.Equal([7, 8, 9], await result.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task Result_files_have_the_name_of_the_users_image()
    {
        var (user, id) = await RunningJobAsync();
        const string name = "e1020099-708f-426d-8721-1620e09dd026_microgel_qc.csv";
        Core.Files[$"{id}/outputs"] = (JsonSerializer.SerializeToUtf8Bytes(new[] { new { name, size = 4 } }), "application/json");
        Core.Files[$"{id}/outputs/{name}"] = ("a,b\n"u8.ToArray(), "text/csv");

        var list = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{id}/outputs");
        var file = list.GetProperty("data")[0];
        Assert.Equal((name, "my gel_microgel_qc.csv"), (file.GetProperty("name").GetString(), file.GetProperty("displayName").GetString()));

        var download = await user.Http.GetAsync($"api/jobs/{id}/outputs/{name}");
        Assert.Equal("a,b\n", await download.Content.ReadAsStringAsync());
        Assert.Equal("my gel_microgel_qc.csv", download.Content.Headers.ContentDisposition!.FileNameStar);

        var other = await _gateway.UserAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await other.Http.GetAsync($"api/jobs/{id}/outputs")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.Http.GetAsync($"api/jobs/{id}/outputs/{name}")).StatusCode);
    }

    [Fact]
    public async Task A_failed_run_is_not_submitted_again()
    {
        var (_, id) = await RunningJobAsync();
        Core.Update($"{id}", j => (j["status"], j["errorMessage"]) = (3, "[COMPUTE] timeout: The run took too long."));

        var job = await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Failed);
        await Task.Delay(4000); // another poll

        Assert.StartsWith("[COMPUTE] timeout", job.ErrorMessage);
        Assert.Single(Core.SubmissionsOf($"{id}"));
    }

    // ---- Versions ------------------------------------------------------------------------------------

    [Theory]
    [InlineData(2, JobStatus.Completed), InlineData(3, JobStatus.Failed), InlineData(4, JobStatus.Stopped)]
    public async Task A_finished_job_keeps_the_version_it_ran_with(int coreStatus, JobStatus expected)
    {
        var (user, id) = await RunningJobAsync();
        Core.Update($"{id}", j => (j["status"], j["biomatchaVersion"], j["biomatchaCodeVersion"]) = (coreStatus, "0.2.0", "abc1234"));
        await _gateway.WaitForJobAsync(id, j => j.Status == expected);
        Core.Info["version"] = "0.3.0"; // deployed later

        var job = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{id}");
        var listed = (await user.Http.GetFromJsonAsync<JsonElement>("api/jobs/me")).GetProperty("data")[0];

        Assert.All([job, listed], j => Assert.Equal(("0.2.0", "abc1234"),
            (j.GetProperty("biomatchaVersion").GetString(), j.GetProperty("biomatchaCodeVersion").GetString())));
    }

    [Fact]
    public async Task A_version_that_arrives_while_the_job_is_running_is_kept()
    {
        var (_, id) = await RunningJobAsync();
        Core.Update($"{id}", j => (j["biomatchaVersion"], j["biomatchaCodeVersion"]) = ("0.2.0", "abc1234"));
        var job = await _gateway.WaitForJobAsync(id, j => j.BiomatchaVersion != null);
        Assert.Equal(JobStatus.Running, job.Status);

        Core.Update($"{id}", j => (j["status"], j["biomatchaVersion"], j["biomatchaCodeVersion"]) = (3, null, null));
        job = await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Failed);
        Assert.Equal(("0.2.0", "abc1234"), (job.BiomatchaVersion, job.BiomatchaCodeVersion));
    }

    [Fact]
    public async Task A_job_without_a_version_does_not_get_the_deployed_one()
    {
        Core.Info["version"] = "0.3.0";
        var (user, id) = await RunningJobAsync();
        Core.Update($"{id}", j => j["status"] = 2);
        await _gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Completed);

        var job = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{id}");

        Assert.Equal(JsonValueKind.Null, job.GetProperty("biomatchaVersion").ValueKind);
        Assert.Equal(JsonValueKind.Null, job.GetProperty("biomatchaCodeVersion").ValueKind);
    }

    [Theory]
    [InlineData("""{"modalConfigured":true,"version":"0.2.0"}""")]
    [InlineData("""{"modalConfigured":true,"version":null}""")]
    [InlineData("""{"modalConfigured":true}""")]
    public async Task The_deployed_version_is_passed_on_as_core_gives_it(string biomatcha)
    {
        Core.Info = System.Text.Json.Nodes.JsonNode.Parse(biomatcha)!.AsObject();
        var user = await _gateway.UserAsync();

        var versions = await user.Http.GetFromJsonAsync<JsonElement>("api/jobs/tool-versions");

        Assert.Equal(biomatcha, versions.GetProperty("biomatcha").GetRawText());
    }

    [Fact]
    public async Task Users_see_their_own_gpu_time()
    {
        var user = await _gateway.UserAsync();

        var usage = (await user.Http.GetFromJsonAsync<JsonElement>("api/jobs/gpu-usage")).GetProperty("data");

        Assert.Equal(13800, usage.GetProperty("remainingSeconds").GetDouble());
        Assert.Equal(user.Id, Core.UsageAsked.Last());
    }

    /// <summary>A large file that takes no space.</summary>
    private sealed class ZeroStream(long length) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get; set; }
        public override int Read(byte[] buffer, int offset, int count)
        {
            var read = (int)Math.Min(count, length - Position);
            Array.Clear(buffer, offset, read);
            Position += read;
            return read;
        }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
