using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity;

using Data;
using Data.Models;
using Repositories.IRepositories;
using Repositories.Repositories;
using Services.IServices;
using Services.Services;
using Infrastructure.DTOs;
using Infrastructure.Helpers;
using Infrastructure.IHelpers;
using Infrastructure;
using System.Security.Claims;
using Data.SeedingStrategies;
using Microsoft.AspNetCore.Http.Features;
using System.Text.Json.Serialization;
using API.Hubs;
using API.BackgroundServices;

var builder = WebApplication.CreateBuilder(args);

var jwtIssuer = builder.Configuration.GetSection("Jwt:Issuer").Get<string>();
var jwtKey = builder.Configuration.GetSection("Jwt:Key").Get<string>();

var connectionString = Environment.GetEnvironmentVariable("LOVAMAP_DB") 
    ?? builder.Configuration.GetConnectionString("LOVAMAP_DB");

builder.Services.AddDbContext<DataContext>(options => {
    options.UseNpgsql(connectionString);
});

builder.Services.AddIdentity<User, Role>()
    .AddEntityFrameworkStores<DataContext>()
    .AddDefaultTokenProviders();

builder.Services.Configure<IdentityOptions>(options =>
{
    options.SignIn.RequireConfirmedEmail = true;

    // Pause sign-in after repeated wrong passwords (counted in UserAuthHelper.AuthenticateUser).
    options.Lockout.AllowedForNewUsers = true;
    options.Lockout.MaxFailedAccessAttempts = 5;
    options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
});

if (string.IsNullOrEmpty(jwtIssuer) || string.IsNullOrEmpty(jwtKey))
{
    throw new Exception("JWT configuration must include issuer and key");
}

builder.Services.AddAuthentication(cfg => {
    cfg.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    cfg.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
}).AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateLifetime = true,
            ValidateAudience = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwtIssuer,
            ValidAudience = jwtIssuer,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)),
            RoleClaimType = ClaimTypes.Role
        };

        // Allow SignalR to receive the JWT via query string
        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                var accessToken = context.Request.Query["access_token"];
                var path = context.HttpContext.Request.Path;
                if (!string.IsNullOrEmpty(accessToken) && path.StartsWithSegments("/hubs"))
                {
                    context.Token = accessToken;
                }
                return Task.CompletedTask;
            }
        };
    });

// Every endpoint requires a signed-in user unless it says [AllowAnonymous].
// A controller or action that forgets [Authorize] is then closed, not open.
builder.Services.AddAuthorization(options =>
{
    options.FallbackPolicy = new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build();
});
builder.Services.AddHttpContextAccessor();
builder.Services.AddControllers().AddJsonOptions(options =>
{
    options.JsonSerializerOptions.NumberHandling = JsonNumberHandling.AllowReadingFromString;
});
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

builder.Services.AddCors(opt =>
{
    opt.AddPolicy("CorsPolicy", policy =>
    {
        policy
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials()
            .WithOrigins("http://localhost:3000",
                "http://localhost:5001",
                "http://152.3.103.246:3000",
                "http://localhost:3001",
                "https://lovamap.com")
            .WithExposedHeaders("X-Domain-Id",
                "X-Scaffold-Id",
                "X-Category",
                "X-Voxel-Count",
                "X-Voxel-Size",
                "X-Domain-Size",
                "X-Original-Filename",
                "Pagination");
    });
});

var maxUploadMb = builder.Configuration.GetValue<int>("Upload:MaxFileSizeMb", 500);
var maxUploadBytes = (long)maxUploadMb * 1_000_000;

builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = maxUploadBytes;
});

builder.Services.Configure<FormOptions>(options =>
{
    options.MultipartBodyLengthLimit = maxUploadBytes;
});

// Add repository service registrations
builder.Services.AddScoped<IScaffoldGroupRepository, ScaffoldGroupRepository>();
builder.Services.AddScoped<IInputGroupRepository, InputGroupRepository>();
builder.Services.AddScoped<IDescriptorRepository, DescriptorRepository>();
builder.Services.AddScoped<IDownloadRepository, DownloadRepository>();
builder.Services.AddScoped<ITagRepository, TagRepository>();
builder.Services.AddScoped<IImageRepository, ImageRepository>();
builder.Services.AddScoped<IPublicationRepository, PublicationRepository>();
builder.Services.AddScoped<IPublicationDatasetRepository, PublicationDatasetRepository>();
builder.Services.AddScoped<IDomainRepository, DomainRepository>();
builder.Services.AddScoped<IAISearchRepository, AISearchRepository>();
builder.Services.AddScoped<ILovamapCoreJobRepository, LovamapCoreJobRepository>();
builder.Services.AddScoped<IRdfRepository, RdfRepository>();
builder.Services.AddScoped<IRdfScaffoldRepository, RdfScaffoldRepository>();
builder.Services.AddScoped<IAnalyticsRepository, AnalyticsRepository>();
builder.Services.AddScoped<IContentRepository, ContentRepository>();

// Add helpers
builder.Services.AddMemoryCache();
builder.Services.AddScoped<IUserAuthHelper, UserAuthHelper>();
builder.Services.AddScoped<IJwtGeneratorHelper, JwtGeneratorHelper>();
builder.Services.AddScoped<IUserContextHelper, UserContextHelper>();
builder.Services.AddSingleton<ICoreTokenProvider, CoreTokenProvider>();
builder.Services.AddTransient<CoreClientAuthHandler>();
builder.Services.AddHttpClient<ICoreApiClient, CoreApiClient>()
    .AddHttpMessageHandler<CoreClientAuthHandler>();
builder.Services.AddHttpClient(CoreApiClient.LargeUploadClient)
    .AddHttpMessageHandler<CoreClientAuthHandler>();
builder.Services.AddScoped<IDatabaseMaintenanceHelper, DatabaseMaintenanceHelper>();
builder.Services.Configure<FusekiOptions>(builder.Configuration.GetSection("Fuseki"));
builder.Services.AddHttpClient<IFusekiClient, FusekiClient>();

var domainDataPath = builder.Configuration["OutputPaths:Domains"]
                 ?? Environment.GetEnvironmentVariable("DOMAIN_DATA_PATH")
                 ?? "Data/Domains";

var domainStagingPath = builder.Configuration["OutputPaths:DomainStaging"]
                 ?? "Data/Staging/Meshes";

builder.Services.AddSingleton<IDomainFileService>(provider =>
{
    var logger = provider.GetRequiredService<ILogger<DomainFileService>>();
    return new DomainFileService(domainDataPath, domainStagingPath, logger);
});

// Add services registrations
builder.Services.AddScoped<IRoleService, RoleService>();
builder.Services.AddScoped<IUserService, UserService>();
builder.Services.AddScoped<IDescriptorService, DescriptorService>();
builder.Services.AddScoped<IDownloadService, DownloadService>();
builder.Services.AddScoped<ITagService, TagService>();
builder.Services.AddScoped<IScaffoldGroupService, ScaffoldGroupService>();
builder.Services.AddScoped<IImageService, ImageService>();
builder.Services.AddScoped<IPublicationService, PublicationService>();
builder.Services.AddScoped<IPublicationDatasetService, PublicationDatasetService>();
builder.Services.AddScoped<IPublicationExportService, PublicationExportService>();
builder.Services.AddScoped<IDomainService, DomainService>();
builder.Services.AddScoped<IModelMapper, ModelMapper>();
builder.Services.AddScoped<ILovamapCoreJobService, LovamapCoreJobService>();
builder.Services.AddScoped<IBiomatchaJobService, BiomatchaJobService>();
builder.Services.AddScoped<IMonolayerJobService, MonolayerJobService>();
builder.Services.AddScoped<IParticleSizeService, ParticleSizeService>();
builder.Services.AddScoped<ITifValidationService, TifValidationService>();
builder.Services.AddScoped<IEmailService, EmailService>();
builder.Services.AddScoped<IAISearchService, AISearchService>();
builder.Services.AddScoped<IScaffoldGroupMetadataService, ScaffoldGroupMetadataService>();
builder.Services.AddScoped<IRdfScaffoldService, RdfScaffoldService>();
builder.Services.AddScoped<IAnalyticsService, AnalyticsService>();
builder.Services.AddScoped<IJobAdminStatsService, JobAdminStatsService>();
builder.Services.AddScoped<IDescriptorValueGenerator, ParticleAspectRatioGenerator>();
builder.Services.AddScoped<IContentService, ContentService>();
builder.Services.AddScoped<IReleaseNoteService, ReleaseNoteService>();
builder.Services.AddScoped<ISeedingService, SeedingService>();
builder.Services.AddScoped<SeedingService>();

// SignalR + background services
builder.Services.AddSignalR();
builder.Services.AddHostedService<JobStatusPollingService>();
builder.Services.AddHostedService<MeshTransferWorker>();
builder.Services.AddHostedService<ReleaseNoteSyncService>();

// Other services
builder.Services.AddHttpClient();

// Adding configurations as IOptions
builder.Services.Configure<CloudinarySettings>(builder.Configuration.GetSection("CloudinarySettings"));

var app = builder.Build();

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment() || app.Environment.IsEnvironment("DevRemote"))
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors("CorsPolicy");

// Running migrations
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<DataContext>();
    db.Database.Migrate();

    var dbMaintenance = scope.ServiceProvider.GetRequiredService<IDatabaseMaintenanceHelper>();
    await dbMaintenance.FixIdentitySequencesAsync();
}

// Seeding data
var scopeFactory = app.Services.GetRequiredService<IServiceScopeFactory>();
using (var scope = scopeFactory.CreateScope())
{
    var seedingService = scope.ServiceProvider.GetRequiredService<SeedingService>();
    await seedingService.SeedAllAsync();
}

if (!app.Environment.IsDevelopment() && !app.Environment.IsEnvironment("DevRemote"))
{
    app.UseHttpsRedirection();
}

app.UseDefaultFiles(); // Serves `index.html` by default
app.UseStaticFiles();  // Serves files from the `wwwroot` directory

app.UseAuthentication();
app.UseAuthorization();

app.MapFallbackToFile("index.html").AllowAnonymous();

app.MapHub<JobStatusHub>("/hubs/job-status");
app.MapControllers();

app.Run();
