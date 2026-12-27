using System.Collections.Generic;
using System.Threading.Tasks;
using Infrastructure.DTOs;
using Data.Models;

namespace Services.IServices
{
	public interface IScaffoldGroupService
	{
		Task<List<int>> GetAllIds();
		Task<bool> CanEditScaffoldGroup(int scaffoldGroupId, string userId, int? scaffoldId = null);
		Task<int> GetRandomScaffoldGroupId();
		Task<(bool Succeeded, string ErrorMessage, BatchOperationResult? result)> ResetNamesAndComments(List<int> ids);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupBaseDto? CreatedScaffoldGroup)> CreateScaffoldGroup(ScaffoldGroupToCreateDto scaffoldGroupToCreate, string? userId);
		Task<(bool Succeeded, string ErrorMessage, IEnumerable<ScaffoldGroupBaseDto>? CreatedScaffoldGroups)> CreateScaffoldGroups(IEnumerable<ScaffoldGroupToCreateDto> scaffoldGroupsToCreate, string? userId);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupSummaryDto? UpdatedScaffoldGroup)> AppendScaffoldsToGroup(int scaffoldGroupId, ScaffoldGroupToCreateDto scaffoldsToAppend, string userId);
		Task<(bool Succeeded, string ErrorMessage, IEnumerable<ScaffoldGroupSummaryDto>? UpdatedScaffoldGroups)> MoveScaffoldToGroup(int scaffoldId, int targetScaffoldGroupId, string userId);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupSummaryDto? UpdatedScaffoldGroup)> UpdateScaffoldGroupVisibility(int scaffoldGroupId, bool isPublic, string userId);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupSummaryDto? UpdatedScaffoldGroup)> UpdateScaffoldGroupDetails(int scaffoldGroupId, ScaffoldGroupDetailsUpdateDto details, string userId);
		Task<(bool Succeeded, string ErrorMessage, IEnumerable<ScaffoldGroupBaseDto>? CreatedScaffoldGroups)> CreateScaffoldGroupsFromJsonStream(
            Stream jsonStream,
            string userId,
            int batchSize = 50,
            CancellationToken ct = default);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupSummaryDto? UpdatedScaffoldGroup)> DeleteScaffold(int scaffoldId, string userId);
		Task<(bool Succeeded, string ErrorMessage)> DeleteScaffoldGroup(int scaffoldGroupId, string userId);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupBaseDto? scaffoldGroup)> GetScaffoldGroup(int id, string userId, int? numReplicates);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupSummaryDto? scaffoldGroup)> GetScaffoldGroupSummary(int id, string? userId);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupSummaryDto? scaffoldGroup)> GetScaffoldGroupSummaryByScaffoldId(int scaffoldId, string? userId);
		// Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupDataDto? Result)> GetDataForVisualization(int scaffoldGroupId);
		// Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupDataDto? Result)> GetDataForVisualization(int scaffoldGroupId, string? userId);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupDataDto? Result)> GetDataForVisualization(int scaffoldGroupId, string? userId, List<int> descriptorTypeIds);
		Task<(bool Succeeded, string ErrorMessage, IEnumerable<ScaffoldGroupBaseDto>? scaffoldGroups)> GetFilteredScaffoldGroups(ScaffoldFilter filters, string? userId, bool isDetailed=false, bool includeAllImages=false);
		Task<(bool Succeeded, string ErrorMessage, ICollection<ImageToShowDto>? scaffoldGroupImages)> GetScaffoldGroupImages(int scaffoldGroupId);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupSummaryDto? updatedScaffoldGroup)> UpdateScaffoldGroupImage(string userId, int scaffoldGroupId, ImageToUpdateDto image);
		Task<List<ScaffoldMissingThumbnailInfoDto>> GetScaffoldsMissingThumbnailsByCategory(ImageCategory imageCategory = ImageCategory.Particles, int? scaffoldGroupId = null);
		Task<ThumbnailResetPreviewDto> GetThumbnailResetPreview(ImageCategory imageCategory, int? scaffoldGroupId = null);
		Task<(bool Succeeded, string ErrorMessage, List<ScaffoldGroupMatch>? scaffoldGroupMatches)> FindPotentialMatches(InputGroupForMatchRequest request, string userId, int topN = 5);
		Task<(bool Succeeded, string ErrorMessage, ScaffoldGroupBaseDto? scaffoldGroup)> GetScaffoldGroupPreview(int id, int maxReplicates = 3);

	}
}
