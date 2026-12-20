using Services.IServices;

namespace API.BackgroundServices
{
	/// <summary>
	/// Copies LOVAMAP Core's release notes (GET /changelog) into the ReleaseNotes table: once at startup, then
	/// every ReleaseNotes:SyncIntervalMinutes (10 by default). The UI reads only the table, so it works while Core is down.
	/// </summary>
	public class ReleaseNoteSyncService : BackgroundService
	{
		private readonly IServiceScopeFactory _scopeFactory;
		private readonly ILogger<ReleaseNoteSyncService> _logger;
		private readonly TimeSpan _interval;

		public ReleaseNoteSyncService(IServiceScopeFactory scopeFactory, IConfiguration configuration, ILogger<ReleaseNoteSyncService> logger)
		{
			_scopeFactory = scopeFactory;
			_logger = logger;
			var minutes = configuration.GetValue("ReleaseNotes:SyncIntervalMinutes", 10.0);
			_interval = TimeSpan.FromMinutes(minutes > 0 ? minutes : 10);
		}

		protected override async Task ExecuteAsync(CancellationToken stoppingToken)
		{
			while (!stoppingToken.IsCancellationRequested)
			{
				try
				{
					using var scope = _scopeFactory.CreateScope();
					// Failures to reach Core are logged as warnings by the service, and leave the table as it was
					await scope.ServiceProvider.GetRequiredService<IReleaseNoteService>().SyncAsync(stoppingToken);
				}
				catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
				{
					break;
				}
				catch (Exception ex)
				{
					_logger.LogError(ex, "Error during the release notes sync");
				}

				try { await Task.Delay(_interval, stoppingToken); }
				catch (OperationCanceledException) { break; }
			}
		}
	}
}
