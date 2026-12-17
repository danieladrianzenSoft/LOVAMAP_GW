using System.Collections.Generic;
using System.Threading.Tasks;
using Data.Models;
using Infrastructure.DTOs;

namespace Repositories.IRepositories
{
    public interface IScaffoldGroupRepository
    {
		bool HasChanges();
		void Add(ScaffoldGroup experiment);
		public void Delete(ScaffoldGroup scaffoldGroup);
		Task<ScaffoldGroup?> Get(int id);
		Task<List<int>> GetAllIds();
		Task<HashSet<int>> GetExistingScaffoldIdsAsync(IEnumerable<int> scaffoldIds);
		/// <summary>A random public scaffold group.</summary>
		Task<int> GetRandomScaffoldGroupId();
		/// <summary>Public scaffold groups are visible to everyone, private ones only to the user who uploaded them.</summary>
		Task<bool> IsVisible(int scaffoldGroupId, string? userId);
		Task<bool> IsScaffoldVisible(int scaffoldId, string? userId);
		Task<bool> IsDomainVisible(int domainId, string? userId);
		Task<List<ScaffoldGroup>> GetWithInputDataByIds(List<int> ids);
		Task<ScaffoldGroupSummaryDto?> GetSummary(int id);
		Task<ScaffoldGroupSummaryDto?> GetSummaryByScaffoldId(int scaffoldId);
		Task<List<int>> GetScaffoldIdsForScaffoldGroup(int scaffoldGroupId);
		Task<List<ScaffoldMissingThumbnailInfoDto>> GetScaffoldsMissingThumbnailsByCategory(ImageCategory imageCategory = ImageCategory.Particles, int? scaffoldGroupId = null);
		Task<List<int>> GetScaffoldGroupIdsWithMeshForCategory(ImageCategory imageCategory, int? scaffoldGroupId = null);
		Task<ICollection<Image>> GetScaffoldGroupImages(int scaffoldGroupId);
		Task<ICollection<ScaffoldGroup>?> GetFilteredScaffoldGroups(ScaffoldFilter filter, string? userId);
		Task<ICollection<ScaffoldGroup>?> GetFilteredScaffoldGroupsByRelevance_v1(ScaffoldFilter filter, string? currentUserId);
		Task<ICollection<ScaffoldGroupSummaryDto>?> GetFilteredScaffoldGroupSummaries(ScaffoldFilter filter, string? currentUserId);

	}
}