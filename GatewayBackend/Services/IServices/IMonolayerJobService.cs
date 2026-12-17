using Infrastructure.DTOs;

namespace Services.IServices
{
	/// <summary>Jobs that measure the particles in one 2D image of a single layer.</summary>
	public interface IMonolayerJobService
	{
		Task<JobSubmitResult> SubmitAsync(MonolayerJobSubmissionDto dto, string userId);
	}
}
