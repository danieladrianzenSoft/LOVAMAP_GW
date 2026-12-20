using System.Diagnostics;
using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Security.Claims;
using System.Text;
using Data;
using Data.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

namespace Tests;

/// <summary>
/// The real gateway as a separate process, on a new, empty Postgres that is deleted afterwards, and
/// with a fake core. Needs `initdb` and `postgres` on the PATH. The settings of this machine
/// (LOVAMAP_DB, appsettings.json, ...) are not used, so the tests cannot reach a real database or core.
/// </summary>
public sealed class GatewayFixture : IAsyncLifetime
{
    /// <summary>How long the gateway waits for an answer to a BioMATCHA submission. 600 in real life.</summary>
    public const int SubmitTimeoutSeconds = 10;
    private const string Issuer = "lovamap-tests";
    private static readonly string JwtKey = new('x', 80);

    private readonly string _root = Directory.CreateTempSubdirectory("lovamap-gw-tests-").FullName;
    private readonly StringBuilder _log = new();
    private string _connectionString = "";
    private Process? _postgres;
    private Process? _gateway;

    public FakeCore Core { get; } = new();
    public Uri Url { get; private set; } = null!;
    public string Log { get { lock (_log) return _log.ToString(); } }

    public async Task InitializeAsync()
    {
        var data = Path.Combine(_root, "db");
        var dbPort = FreePort();
        using (var initdb = Run("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "--no-sync", "-E", "UTF8"]))
        {
            await initdb.WaitForExitAsync();
            if (initdb.ExitCode != 0) throw new InvalidOperationException("initdb failed.");
        }
        _postgres = Run("postgres", ["-D", data, "-p", $"{dbPort}", "-c", "listen_addresses=127.0.0.1",
            "-c", "unix_socket_directories=", "-c", "fsync=off"]);
        _connectionString = $"Host=127.0.0.1;Port={dbPort};Username=postgres;Database=lovamap_gw_tests";
        await WaitForPortAsync(dbPort, _postgres);

        await Core.StartAsync(FreePort());

        // Started in a temporary folder, so the appsettings files of this machine are not read
        var directory = Directory.CreateDirectory(Path.Combine(_root, "gateway", "API")).FullName;
        var port = FreePort();
        Url = new Uri($"http://127.0.0.1:{port}");
        var nowhere = "http://127.0.0.1:9";
        _gateway = Run(Environment.ProcessPath!.EndsWith("dotnet") ? Environment.ProcessPath : "dotnet",
            [Path.Combine(AppContext.BaseDirectory, "API.dll")], directory, new Dictionary<string, string>
            {
                ["PATH"] = Environment.GetEnvironmentVariable("PATH")!,
                ["HOME"] = _root,
                ["DOTNET_ROLL_FORWARD"] = "Major",
                ["ASPNETCORE_ENVIRONMENT"] = "Testing",
                ["ASPNETCORE_URLS"] = Url.ToString(),
                ["LOVAMAP_DB"] = _connectionString,
                ["Jwt__Issuer"] = Issuer,
                ["Jwt__Key"] = JwtKey,
                ["AdminPassword"] = "Only-for-tests-1",
                ["LOVAMAP_CORE__URL"] = Core.Url,
                ["LOVAMAP_CORE__URL_PROD"] = Core.Url,
                ["LOVAMAP_CORE__ClientId"] = "lovamap-gw",
                ["LOVAMAP_CORE__ClientSecret"] = "fake",
                ["LOVAMAP_GW__URL"] = $"{Url}api",
                ["OpenAIBaseUrl"] = $"{Core.Url}/openai",
                ["OpenAIApiKey"] = "fake",
                ["Biomatcha__SubmitTimeoutSeconds"] = $"{SubmitTimeoutSeconds}",
                ["Biomatcha__UnclearGraceSeconds"] = "5",
                // Tests sync release notes when they choose, with POST api/release-notes/admin/sync
                ["ReleaseNotes__SyncIntervalMinutes"] = "1440",
                ["Fuseki__BaseUrl"] = nowhere,
                ["Fuseki__Dataset"] = "none",
                ["CloudinarySettings__CloudName"] = "none",
                ["CloudinarySettings__ApiKey"] = "none",
                ["CloudinarySettings__ApiSecret"] = "none",
            }, _log);
        await WaitForPortAsync(port, _gateway, _log);

        await using var db = NewDb();
        if (!await db.Roles.AnyAsync(r => r.Name == "administrator"))
        {
            db.Roles.Add(new Role { Name = "administrator", NormalizedName = "ADMINISTRATOR" });
            await db.SaveChangesAsync();
        }
    }

    public DataContext NewDb() => new(new DbContextOptionsBuilder<DataContext>().UseNpgsql(_connectionString).Options);

    /// <summary>Log in as a new user.</summary>
    public async Task<TestUser> UserAsync(bool admin = false)
    {
        var name = $"{Guid.NewGuid():N}@example.org";
        var user = new User { UserName = name, NormalizedUserName = name.ToUpper(), Email = name, NormalizedEmail = name.ToUpper(), EmailConfirmed = true };
        await using var db = NewDb();
        db.Users.Add(user);
        if (admin)
        {
            var role = await db.Roles.SingleAsync(r => r.Name == "administrator");
            db.UserRoles.Add(new() { UserId = user.Id, RoleId = role.Id });
        }
        await db.SaveChangesAsync();

        // Same claims as JwtGeneratorHelper
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, user.Id) };
        if (admin) claims.Add(new(ClaimTypes.Role, "administrator"));
        var token = new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(Issuer, Issuer, claims,
            expires: DateTime.UtcNow.AddHours(1), signingCredentials: new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(JwtKey)), SecurityAlgorithms.HmacSha512)));
        var http = new HttpClient { BaseAddress = Url };
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return new(user.Id, token, http);
    }

    public async Task<Job> AddJobAsync(TestUser? owner, Action<Job>? change = null)
    {
        var job = new Job { Id = Guid.NewGuid(), CreatorId = owner?.Id, SubmittedAt = DateTime.UtcNow };
        change?.Invoke(job);
        await using var db = NewDb();
        db.Jobs.Add(job);
        await db.SaveChangesAsync();
        return job;
    }

    public async Task<Job> FindJobAsync(Guid id)
    {
        await using var db = NewDb();
        return await db.Jobs.AsNoTracking().SingleAsync(j => j.Id == id);
    }

    /// <summary>Wait until the job looks as expected. The gateway asks core every few seconds.</summary>
    public async Task<Job> WaitForJobAsync(Guid id, Func<Job, bool> expected, int seconds = 20)
    {
        Job job = null!;
        for (var end = DateTime.UtcNow.AddSeconds(seconds); DateTime.UtcNow < end; await Task.Delay(200))
            if (expected(job = await FindJobAsync(id))) return job;
        throw new TimeoutException($"Job is {job.Status} ({job.ErrorMessage}).\n{Log}");
    }

    private static Process Run(string program, string[] args, string? directory = null,
        Dictionary<string, string>? environment = null, StringBuilder? log = null)
    {
        var info = new ProcessStartInfo(program) { RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var arg in args) info.ArgumentList.Add(arg);
        if (directory != null) info.WorkingDirectory = directory;
        if (environment != null)
        {
            info.Environment.Clear();
            foreach (var (key, value) in environment) info.Environment[key] = value;
        }
        var process = Process.Start(info)!;
        void Save(object _, DataReceivedEventArgs e) { if (log != null) lock (log) log.AppendLine(e.Data); }
        process.OutputDataReceived += Save;
        process.ErrorDataReceived += Save;
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        return process;
    }

    private static int FreePort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private static async Task WaitForPortAsync(int port, Process process, StringBuilder? log = null)
    {
        for (var attempt = 0; attempt < 600; attempt++)
        {
            if (process.HasExited) break;
            try
            {
                using var tcp = new TcpClient();
                await tcp.ConnectAsync(IPAddress.Loopback, port);
                return;
            }
            catch (SocketException) { await Task.Delay(100); }
        }
        await Task.Delay(200);
        throw new InvalidOperationException($"The process did not start.\n{log}");
    }

    public async Task DisposeAsync()
    {
        if (_gateway != null)
        {
            if (!_gateway.HasExited) _gateway.Kill();
            await _gateway.WaitForExitAsync();
        }
        await Core.DisposeAsync();
        if (_postgres != null)
        {
            // SIGINT makes Postgres stop cleanly. Killing it leaves a shared memory segment behind.
            using (var interrupt = Run("kill", ["-INT", $"{_postgres.Id}"])) await interrupt.WaitForExitAsync();
            if (!_postgres.WaitForExit(TimeSpan.FromSeconds(10))) _postgres.Kill();
            await _postgres.WaitForExitAsync();
        }
        Directory.Delete(_root, recursive: true);
    }
}

public record TestUser(string Id, string Token, HttpClient Http);

[CollectionDefinition("gateway")]
public class GatewayCollection : ICollectionFixture<GatewayFixture> { }
