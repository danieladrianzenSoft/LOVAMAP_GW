using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Data.Models;
using Microsoft.AspNetCore.SignalR.Client;

namespace Tests;

/// <summary>A job is only visible to its owner and to admins.</summary>
[Collection("gateway")]
public class JobPrivacyTests(GatewayFixture gateway)
{
    public static TheoryData<string, string> Routes => new()
    {
        { "GET", "" }, { "GET", "/result" }, { "GET", "/mesh" }, { "GET", "/particle-mesh" },
        { "GET", "/mesh-status" }, { "GET", "/previews" }, { "GET", "/previews/input_slice_50.png" },
        { "GET", "/input" }, { "GET", "/logs" }, { "POST", "/cancel" }, { "POST", "/save-scaffold" },
    };

    private static Task<HttpResponseMessage> SendAsync(TestUser user, string method, string url) =>
        user.Http.SendAsync(new(new(method), url) { Content = method == "POST" ? JsonContent.Create(new { }) : null });

    [Theory, MemberData(nameof(Routes))]
    public async Task Other_users_cannot_tell_that_a_job_exists(string method, string path)
    {
        var owner = await gateway.UserAsync();
        var other = await gateway.UserAsync();
        var job = await gateway.AddJobAsync(owner, j => j.Status = JobStatus.Running);

        var response = await SendAsync(other, method, $"api/jobs/{job.Id}{path}");
        var missing = await SendAsync(other, method, $"api/jobs/{Guid.NewGuid()}{path}");

        // Not 401: the UI logs the user out on that
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal(await missing.Content.ReadAsStringAsync(), await response.Content.ReadAsStringAsync());
        Assert.DoesNotContain(job.Id.ToString(), gateway.Core.Cancelled);
        Assert.Equal(JobStatus.Running, (await gateway.FindJobAsync(job.Id)).Status);
    }

    [Fact]
    public async Task The_owner_and_admins_can_open_a_job()
    {
        var owner = await gateway.UserAsync();
        var admin = await gateway.UserAsync(admin: true);
        var job = await gateway.AddJobAsync(owner, j => j.Status = JobStatus.Completed);
        gateway.Core.Files[$"{job.Id}/previews/input_slice_50.png"] = ([1, 2, 3], "image/png");

        foreach (var user in new[] { owner, admin })
        {
            Assert.Equal(HttpStatusCode.OK, (await user.Http.GetAsync($"api/jobs/{job.Id}")).StatusCode);
            Assert.Equal([1, 2, 3], await user.Http.GetByteArrayAsync($"api/jobs/{job.Id}/previews/input_slice_50.png"));
        }
    }

    [Fact]
    public async Task A_lovamap_run_cannot_start_from_someone_elses_segmentation()
    {
        var owner = await gateway.UserAsync();
        var other = await gateway.UserAsync();
        var source = await gateway.AddJobAsync(owner, j =>
            (j.JobType, j.Status) = (JobType.ParticleSegmentation, JobStatus.Completed));

        var response = await other.Http.PostAsJsonAsync("api/jobs/submit-lovamap-from-source", new { sourceJobId = source.Id });

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.DoesNotContain(gateway.Core.Submissions, s => s.Fields.GetValueOrDefault("sourceJobId") == source.Id.ToString());
    }

    [Fact]
    public async Task Status_updates_go_to_the_owner_and_admins_only()
    {
        var owner = await gateway.UserAsync();
        var other = await gateway.UserAsync();
        var admin = await gateway.UserAsync(admin: true);
        var received = new[] { owner, other, admin }.ToDictionary(u => u.Id, _ => new List<string>());
        var connections = new List<HubConnection>();
        foreach (var user in new[] { owner, other, admin })
        {
            var connection = new HubConnectionBuilder().WithUrl(new Uri(gateway.Url, "hubs/job-status"),
                o => o.AccessTokenProvider = () => Task.FromResult<string?>(user.Token)).Build();
            connection.On<JsonElement>("JobStatusUpdated", job =>
            {
                lock (received) received[user.Id].Add(job.GetProperty("id").GetString()!);
            });
            await connection.StartAsync();
            connections.Add(connection);
        }

        var id = Guid.NewGuid();
        gateway.Core.Jobs[id.ToString()] = new() { ["id"] = 1, ["jobId"] = id.ToString(), ["status"] = 1, ["submittedAt"] = DateTime.UtcNow };
        await gateway.AddJobAsync(owner, j => (j.Id, j.IsSubmittedToCore) = (id, true));
        await gateway.WaitForJobAsync(id, j => j.Status == JobStatus.Running);
        await Task.Delay(1000);

        lock (received)
        {
            Assert.Contains(id.ToString(), received[owner.Id]);
            Assert.Contains(id.ToString(), received[admin.Id]);
            Assert.Empty(received[other.Id]);
        }
        foreach (var connection in connections) await connection.DisposeAsync();
    }
}
