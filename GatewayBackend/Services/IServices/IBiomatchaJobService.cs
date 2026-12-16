using Data.Models;
using Infrastructure.DTOs;

namespace Services.IServices
{
	/// <summary>
	/// What happened to a submission. Refused: there is no run. Otherwise the job exists, and Confirmed
	/// tells whether core said so. If not, the poller finds out.
	/// </summary>
	public record BiomatchaSubmitResult(Job? Job, bool Confirmed = false, int Status = 200, string? ErrorCode = null,
		string? ErrorMessage = null, DateTime? QuotaResetsAt = null);

	/// <summary>The parts of BioMATCHA jobs that differ from Gong. Every run is billed, so nothing here submits twice.</summary>
	public interface IBiomatchaJobService
	{
		Task<BiomatchaSubmitResult> SubmitAsync(BiomatchaJobSubmissionDto dto, string userId);
		/// <summary>Null if core did not tell.</summary>
		Task<GpuUsageDto?> GetGpuUsageAsync(string userId, CancellationToken ct = default);
		/// <summary>Null if there are none, or core did not answer.</summary>
		Task<List<JobOutputDto>?> GetOutputsAsync(Job job, CancellationToken ct = default);
		/// <summary>The caller must dispose the response.</summary>
		Task<(HttpResponseMessage? Response, string DisplayName)> GetOutputFileAsync(Job job, string name, CancellationToken ct = default);
	}
}
