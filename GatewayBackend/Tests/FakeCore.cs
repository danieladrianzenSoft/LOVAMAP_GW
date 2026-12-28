using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Tests;

/// <summary>A job as it arrived at core.</summary>
public record Submission(string JobId, Dictionary<string, string> Fields, string? FileName, long FileLength);

/// <summary>
/// Stands in for LOVAMAP Core, so that no test starts a real (billed) run. Answers like
/// lovamap-wrapper, but jobs only change when a test says so.
/// </summary>
public sealed class FakeCore : IAsyncDisposable
{
    private WebApplication _app = null!;
    private int _nextId;

    public string Url { get; private set; } = "";

    /// <summary>What GET /jobs/by-jobid/{jobId} returns.</summary>
    public ConcurrentDictionary<string, JsonObject> Jobs { get; } = new();
    /// <summary>Every POST /jobs that arrived, also refused ones.</summary>
    public ConcurrentQueue<Submission> Submissions { get; } = new();
    /// <summary>Files by path below /jobs/, such as "{jobId}/previews/input_slice_50.png".</summary>
    public ConcurrentDictionary<string, (byte[] Bytes, string Type)> Files { get; } = new();
    /// <summary>Names that core gives to the files above, if not the end of the path.</summary>
    public ConcurrentDictionary<string, string> DownloadNames { get; } = new();
    /// <summary>Answers by path below /jobs/, such as an error. Used before Files.</summary>
    public ConcurrentDictionary<string, IResult> Answers { get; } = new();
    /// <summary>How often each path below /jobs/ was asked for with GET.</summary>
    public ConcurrentDictionary<string, int> Gets { get; } = new();
    /// <summary>Job IDs that the gateway asked to cancel.</summary>
    public ConcurrentQueue<string> Cancelled { get; } = new();
    /// <summary>Paths of /jobs requests that came without core's token and were refused with 401.</summary>
    public ConcurrentQueue<string> RefusedWithoutToken { get; } = new();

    /// <summary>Runs before a submission is accepted. Return a result to refuse it.</summary>
    public Func<Submission, Task<IResult?>>? BeforeAccept { get; set; }
    /// <summary>Runs after a submission was accepted, before core answers.</summary>
    public Func<Submission, Task>? BeforeAnswer { get; set; }
    /// <summary>Replaces the normal answer to POST /jobs/{jobId}/cancel.</summary>
    public Func<string, IResult>? OnCancel { get; set; }

    /// <summary>The "biomatcha" part of GET /info.</summary>
    public JsonObject Info { get; set; } = new() { ["modalConfigured"] = true };

    /// <summary>The "monolayerAnalysis" part of GET /info.</summary>
    public string? MonolayerVersion { get; set; } = "0.2.0";
    /// <summary>GET /info answers with an error.</summary>
    public bool IsInfoDown { get; set; }

    /// <summary>What GET /changelog returns: { "deployed": {...}, "entries": [...] }.</summary>
    public JsonObject Changelog { get; set; } = new() { ["entries"] = new JsonArray() };
    /// <summary>Replaces the answer to GET /changelog, such as an error.</summary>
    public IResult? ChangelogAnswer { get; set; }

    /// <summary>What the fake OpenAI answers, by search text. Any other search gets an error.</summary>
    public ConcurrentDictionary<string, string?> ModelAnswers { get; } = new();

    /// <summary>User IDs whose GPU time was asked for.</summary>
    public ConcurrentQueue<string> UsageAsked { get; } = new();

    /// <summary>The form fields that core accepts for BioMATCHA. It refuses any other.</summary>
    private static readonly string[] BiomatchaFields =
    [
        "jobId", "jobType", "segmentationMethod", "compute", "endUserId", "uploadUrl", "uploadToken", "objectName",
        "diameterUm", "dx", "dy", "dz", "fluorescentLabel", "minimumVolumePercent", "exportLovamapJson", "resolution",
    ];

    public static IResult Error(int status, string code, string message) =>
        Results.Json(new { error = code, message }, statusCode: status);

    public void Reset() => (BeforeAccept, BeforeAnswer, OnCancel, Info, MonolayerVersion, IsInfoDown, Changelog, ChangelogAnswer) =
        (null, null, null, new() { ["modalConfigured"] = true }, "0.2.0", false, new() { ["entries"] = new JsonArray() }, null);

    public IEnumerable<Submission> SubmissionsOf(string jobId) => Submissions.Where(s => s.JobId == jobId);

    /// <summary>Change a job, as if core had worked on it.</summary>
    public void Update(string jobId, Action<JsonObject> change)
    {
        var copy = (JsonObject)Jobs[jobId].DeepClone();
        change(copy);
        Jobs[jobId] = copy; // replaced, not changed, because a request may be reading it
    }

    public async Task StartAsync(int port)
    {
        Url = $"http://127.0.0.1:{port}";
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls(Url);
        builder.Services.Configure<KestrelServerOptions>(o => o.Limits.MaxRequestBodySize = null);
        builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = long.MaxValue);
        _app = builder.Build();

        // Like core: every job route needs the client token from /clients/connect.
        _app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/jobs")
                && context.Request.Headers.Authorization.ToString() != "Bearer fake")
            {
                RefusedWithoutToken.Enqueue(context.Request.Path.Value ?? "");
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return;
            }
            await next();
        });

        _app.MapPost("/clients/connect", () => Results.Json(new { access_token = "fake", token_type = "Bearer", expires_in = 3600 }));

        _app.MapPost("/jobs", async (HttpRequest request) =>
        {
            var form = await request.ReadFormAsync();
            var fields = form.ToDictionary(f => f.Key, f => f.Value.ToString());
            var file = form.Files.SingleOrDefault();
            var submission = new Submission(fields["jobId"], fields, file?.FileName, file?.Length ?? 0);
            Submissions.Enqueue(submission);

            if (Jobs.ContainsKey(submission.JobId))
                return Results.Conflict("A job with this JobId already exists.");
            if (BeforeAccept != null && await BeforeAccept(submission) is { } refused) return refused;

            if (fields.GetValueOrDefault("segmentationMethod") == "biomatcha")
            {
                var unknown = fields.Keys.Except(BiomatchaFields).ToList();
                if (unknown.Count > 0) return Error(400, "invalid_parameters", $"Unknown fields: {string.Join(", ", unknown)}.");
            }

            var job = new JsonObject
            {
                ["id"] = Interlocked.Increment(ref _nextId),
                ["jobId"] = submission.JobId,
                ["fileName"] = $"{Guid.NewGuid()}{Path.GetExtension(submission.FileName)}",
                ["status"] = 0,
                ["submittedAt"] = DateTime.UtcNow,
                ["retryCount"] = 0,
            };
            Jobs[submission.JobId] = job;
            if (BeforeAnswer != null) await BeforeAnswer(submission);
            return Results.Text(job.ToJsonString(), "application/json", statusCode: 201);
        });

        _app.MapPost("/openai/chat/completions", (JsonObject request) =>
            ModelAnswers.TryGetValue((string)request["messages"]![1]!["content"]!, out var content)
                ? Results.Json(new { choices = new[] { new { message = new { role = "assistant", content } } } })
                : Results.StatusCode(500));

        _app.MapGet("/info", () => IsInfoDown ? Results.StatusCode(502) : Results.Text(new JsonObject
        {
            ["lovamap"] = "v1.0.0", ["segmentationWorkflows"] = "0.0.25", ["particleSegmentation"] = "0.0.6",
            ["monolayerAnalysis"] = MonolayerVersion, ["biomatcha"] = Info.DeepClone(),
        }.ToJsonString(), "application/json"));

        _app.MapGet("/changelog", () => ChangelogAnswer ?? Results.Text(Changelog.ToJsonString(), "application/json"));

        _app.MapGet("/users/me/compute-usage", (string endUserId) =>
        {
            UsageAsked.Enqueue(endUserId);
            return Results.Json(new { usedSeconds = 3600, inFlightSeconds = 600, limitSeconds = 18000, remainingSeconds = 13800, resetsAt = "2027-01-01T00:00:00Z", jobs = Array.Empty<object>() });
        });

        _app.MapGet("/jobs/by-jobid/{jobId}", (string jobId) => Jobs.TryGetValue(jobId, out var job)
            ? Results.Text(job.ToJsonString(), "application/json") : Results.NotFound());

        _app.MapGet("/jobs/{jobId}/children", (string jobId) =>
            !Jobs.ContainsKey(jobId) ? Results.NotFound() : Results.Text(new JsonArray(
                Jobs.Where(j => j.Key.StartsWith(jobId + "-")).Select(j => j.Value.DeepClone()).ToArray()).ToJsonString(),
                "application/json"));

        _app.MapPost("/jobs/{jobId}/cancel", (string jobId) =>
        {
            Cancelled.Enqueue(jobId);
            if (OnCancel != null) return OnCancel(jobId);
            if (!Jobs.ContainsKey(jobId)) return Results.NotFound();
            Update(jobId, j => j["status"] = 4);
            return Results.Ok(new { jobId, status = "Stopped" });
        });

        _app.MapGet("/jobs/{jobId}/{**path}", (string jobId, string path) =>
        {
            Gets.AddOrUpdate($"{jobId}/{path}", 1, (_, n) => n + 1);
            if (Answers.TryGetValue($"{jobId}/{path}", out var answer)) return answer;
            return Files.TryGetValue($"{jobId}/{path}", out var file)
                ? Results.File(file.Bytes, file.Type, DownloadNames.GetValueOrDefault($"{jobId}/{path}") ?? Path.GetFileName(path)) : Results.NotFound();
        });

        await _app.StartAsync();
    }

    public async ValueTask DisposeAsync() => await _app.DisposeAsync();
}
