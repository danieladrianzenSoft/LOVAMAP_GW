using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Data.Models;

namespace Tests;

[Collection("gateway")]
public class GongJobTests(GatewayFixture gateway)
{
    private static MultipartFormDataContent Form(string sizeField, string size) => new()
    {
        { new ByteArrayContent(TestTiff.Create()), "TifFile", "my beads.tif" },
        { new StringContent("1"), "FluorescentLabel" },
        { new StringContent(size), sizeField },
        { new StringContent("0.5"), "Dx" }, { new StringContent("0.5"), "Dy" }, { new StringContent("1"), "Dz" },
    };

    [Theory]
    [InlineData("DiameterUm", "diameterUm")]
    [InlineData("RadiusUm", "radiusUm")] // pages that were open during the update
    public async Task The_particle_size_reaches_core(string sent, string expected)
    {
        var user = await gateway.UserAsync();

        var response = await user.Http.PostAsync("api/jobs/submit-segmentation-job", Form(sent, "20"));

        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var submission = gateway.Core.Submissions.Last();
        Assert.Equal("20", submission.Fields[expected]);
        Assert.Single(submission.Fields.Keys, k => k is "diameterUm" or "radiusUm");
        var job = await gateway.FindJobAsync(Guid.Parse(submission.JobId));
        Assert.Equal("20", job.SegmentationParams!.RootElement.GetProperty(expected).GetString());
        Assert.Equal(("my beads.tif", "gong"), (job.InputFileName, job.SegmentationMethod));
    }

    [Fact]
    public async Task A_job_without_a_particle_size_is_refused()
    {
        var user = await gateway.UserAsync();
        var before = gateway.Core.Submissions.Count;

        var response = await user.Http.PostAsync("api/jobs/submit-segmentation-job", Form("DiameterUm", " "));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("diameterUm is required", await response.Content.ReadAsStringAsync());
        Assert.Equal(before, gateway.Core.Submissions.Count);
    }

    [Fact]
    public async Task Jobs_from_before_there_was_a_choice_are_gong_jobs()
    {
        var user = await gateway.UserAsync();
        var job = await gateway.AddJobAsync(user, j =>
        {
            j.JobType = JobType.ParticleSegmentation;
            j.SegmentationParams = JsonDocument.Parse("""{"radiusUm":"10"}""");
        });

        var json = await user.Http.GetFromJsonAsync<JsonElement>($"api/jobs/{job.Id}");

        Assert.Equal("gong", json.GetProperty("segmentationMethod").GetString());
        Assert.Equal(JsonValueKind.Null, json.GetProperty("fileName").ValueKind);
    }

    [Theory]
    [InlineData("my beads.tif", "my beads.tif")]
    [InlineData(null, "job_{id}_input.lif")]
    public async Task The_input_file_never_has_the_internal_name_of_core(string? original, string expected)
    {
        var user = await gateway.UserAsync();
        var job = await gateway.AddJobAsync(user, j => j.InputFileName = original);
        gateway.Core.Files[$"{job.Id}/input-file"] = ([1, 2, 3], "image/tiff");
        gateway.Core.DownloadNames[$"{job.Id}/input-file"] = "e1020099-708f-426d-8721-1620e09dd026.lif";

        var response = await user.Http.GetAsync($"api/jobs/{job.Id}/input");

        Assert.Equal([1, 2, 3], await response.Content.ReadAsByteArrayAsync());
        Assert.Equal(expected.Replace("{id}", job.Id.ToString()), response.Content.Headers.ContentDisposition!.FileNameStar);
    }
}
