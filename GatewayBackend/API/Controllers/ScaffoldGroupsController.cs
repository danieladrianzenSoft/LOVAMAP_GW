using System;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;

using Infrastructure.DTOs;
using Services.IServices;
using API.Models;
using Infrastructure;
using Data.Models;

namespace API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class ScaffoldGroupsController : ControllerBase
{
    private readonly ILogger<ScaffoldGroupsController> _logger;
    private readonly IScaffoldGroupService _scaffoldGroupService;
	private readonly IImageService _imageService;
	private readonly IAISearchService _aiSearchService;
	private readonly IUserService _userService;

    public ScaffoldGroupsController(ILogger<ScaffoldGroupsController> logger, 
		IScaffoldGroupService scaffoldGroupService, IImageService imageService,
		IAISearchService aiSearchService, IUserService userService)
    {
        _scaffoldGroupService = scaffoldGroupService;
		_aiSearchService = aiSearchService;
		_userService = userService;
		_imageService = imageService;
		_logger = logger;
    }

    [HttpPost("create")]
    public async Task<IActionResult> Create(ScaffoldGroupToCreateDto scaffoldGroupToCreate)
    {
		try
		{
            var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage, scaffoldGroup) = await _scaffoldGroupService.CreateScaffoldGroup(scaffoldGroupToCreate, currentUserId);

			if (!succeeded) {
				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupBaseDto>(201, "Scaffold group created", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to create the scaffold group");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while creating the scaffold group"));
		}
    }

    [HttpPost("{scaffoldGroupId}/scaffolds")]
    public async Task<IActionResult> AppendScaffolds(int scaffoldGroupId, ScaffoldGroupToCreateDto scaffoldsToAppend)
    {
		try
		{
            var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage, scaffoldGroup) =
				await _scaffoldGroupService.AppendScaffoldsToGroup(scaffoldGroupId, scaffoldsToAppend, currentUserId);

			if (!succeeded)
			{
				if (errorMessage == "Unauthorized")
					return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

				if (errorMessage == "ScaffoldGroupNotFound")
					return NotFound(new ApiResponse<string>(404, "Scaffold group not found"));

				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupSummaryDto>(200, "Scaffolds appended", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to append scaffolds to scaffold group {ScaffoldGroupId}", scaffoldGroupId);
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while appending scaffolds to the scaffold group"));
        }
    }

	[HttpPut("scaffolds/{scaffoldId}/group")]
	public async Task<IActionResult> MoveScaffoldToGroup(int scaffoldId, [FromBody] MoveScaffoldToGroupDto moveRequest)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));
			if (moveRequest == null || moveRequest.TargetScaffoldGroupId <= 0)
				return BadRequest(new ApiResponse<string>(400, "Target scaffold group is required"));

			var (succeeded, errorMessage, scaffoldGroups) =
				await _scaffoldGroupService.MoveScaffoldToGroup(scaffoldId, moveRequest.TargetScaffoldGroupId, currentUserId);

			if (!succeeded)
			{
				if (errorMessage == "Unauthorized")
					return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

				if (errorMessage == "ScaffoldNotFound")
					return NotFound(new ApiResponse<string>(404, "Scaffold not found"));

				if (errorMessage == "TargetScaffoldGroupNotFound")
					return NotFound(new ApiResponse<string>(404, "Target scaffold group not found"));

				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<IEnumerable<ScaffoldGroupSummaryDto>>(200, "Scaffold moved", scaffoldGroups));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to move scaffold {ScaffoldId}", scaffoldId);
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while moving the scaffold"));
		}
	}

	[HttpPut("{scaffoldGroupId}/visibility")]
	public async Task<IActionResult> UpdateVisibility(int scaffoldGroupId, [FromBody] ScaffoldGroupVisibilityUpdateDto visibility)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));
			if (visibility == null)
				return BadRequest(new ApiResponse<string>(400, "Visibility payload is required"));

			var (succeeded, errorMessage, scaffoldGroup) =
				await _scaffoldGroupService.UpdateScaffoldGroupVisibility(scaffoldGroupId, visibility.IsPublic, currentUserId);

			if (!succeeded)
			{
				if (errorMessage == "Unauthorized")
					return StatusCode(403, new ApiResponse<string>(403, "Only administrators can change scaffold group visibility"));

				if (errorMessage == "ScaffoldGroupNotFound")
					return NotFound(new ApiResponse<string>(404, "Scaffold group not found"));

				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupSummaryDto>(200, "Scaffold group visibility updated", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to update scaffold group visibility {ScaffoldGroupId}", scaffoldGroupId);
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while updating scaffold group visibility"));
		}
	}

	[HttpPut("{scaffoldGroupId}/details")]
	public async Task<IActionResult> UpdateDetails(int scaffoldGroupId, [FromBody] ScaffoldGroupDetailsUpdateDto details)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));
			if (details == null)
				return BadRequest(new ApiResponse<string>(400, "Details payload is required"));

			var (succeeded, errorMessage, scaffoldGroup) =
				await _scaffoldGroupService.UpdateScaffoldGroupDetails(scaffoldGroupId, details, currentUserId);

			if (!succeeded)
			{
				if (errorMessage == "Unauthorized")
					return StatusCode(403, new ApiResponse<string>(403, "Only the uploader or an administrator can edit this scaffold group"));

				if (errorMessage == "PublicRenameForbidden")
					return StatusCode(403, new ApiResponse<string>(403, "Public scaffold groups can only be renamed by an administrator"));

				if (errorMessage == "ScaffoldGroupNotFound")
					return NotFound(new ApiResponse<string>(404, "Scaffold group not found"));

				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupSummaryDto>(200, "Scaffold group updated", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to update scaffold group details {ScaffoldGroupId}", scaffoldGroupId);
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while updating the scaffold group"));
		}
	}

	[HttpDelete("scaffolds/{scaffoldId}")]
	public async Task<IActionResult> DeleteScaffold(int scaffoldId)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage, scaffoldGroup) =
				await _scaffoldGroupService.DeleteScaffold(scaffoldId, currentUserId);

			if (!succeeded)
			{
				if (errorMessage == "Unauthorized")
					return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

				if (errorMessage == "ScaffoldNotFound")
					return NotFound(new ApiResponse<string>(404, "Scaffold not found"));

				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupSummaryDto>(200, "Scaffold deleted", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to delete scaffold {ScaffoldId}", scaffoldId);
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while deleting the scaffold"));
		}
	}

	[HttpDelete("{id}")]
	public async Task<IActionResult> Delete(int id)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage) = await _scaffoldGroupService.DeleteScaffoldGroup(id, currentUserId);

			if (!succeeded)
			{
				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<string>(200, "Scaffold group deleted"));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to delete the scaffold group");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while deleting the scaffold group"));
		}
	}

	// [HttpPost("createBatch")]
    // public async Task<IActionResult> CreateBatch(IEnumerable<ScaffoldGroupToCreateDto> scaffoldGroupsToCreate)
    // {
	// 	try
	// 	{
    //         var currentUserId = _userService.GetCurrentUserId();
	// 		if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));
	// 		var (succeeded, errorMessage, scaffoldGroups) = await _scaffoldGroupService.CreateScaffoldGroups(scaffoldGroupsToCreate, currentUserId);
	// 		if (!succeeded) {
	// 			return BadRequest(new ApiResponse<string>(400, errorMessage));
	// 		}
	// 		return Ok(new ApiResponse<IEnumerable<ScaffoldGroupBaseDto>>(201, "Scaffold groups created", scaffoldGroups?.OrderByDescending(sg => sg.CreatedAt)));
	// 	}
	// 	catch (Exception ex)
	// 	{
	// 		_logger.LogError(ex, "Failed to create the scaffold groups in batch");
    //     	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while creating the scaffold groups in batch"));
	// 	}
    // }

	[HttpPost("createBatchUpload")]
    [RequestSizeLimit(200_000_000)]
    public async Task<IActionResult> CreateBatchUpload([FromForm] IFormFile batch, CancellationToken ct)
    {
        if (batch is null || batch.Length == 0)
            return BadRequest(new ApiResponse<string>(400, "No file uploaded"));

        try
        {
            var currentUserId = _userService.GetCurrentUserId();
            if (currentUserId == null)
                return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

            await using var stream = batch.OpenReadStream();

            var (succeeded, errorMessage, created) =
                await _scaffoldGroupService.CreateScaffoldGroupsFromJsonStream(stream, currentUserId, ct: ct);

            if (!succeeded)
                return BadRequest(new ApiResponse<string>(400, errorMessage));

            var ordered = created?.OrderByDescending(sg => sg.CreatedAt) ?? Enumerable.Empty<ScaffoldGroupBaseDto>();
            return Ok(new ApiResponse<IEnumerable<ScaffoldGroupBaseDto>>(201, "Scaffold groups created", ordered));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to create scaffold groups from streamed upload");
            return StatusCode(500, new ApiResponse<string>(500, "An error occurred while creating the scaffold groups"));
        }
    }

	[AllowAnonymous]
	[HttpGet("{id}/summary")]
    public async Task<IActionResult> GetSummarizedScaffoldGroup(int id)
    {
		try
		{
			var (succeeded, errorMessage, scaffoldGroup) = await _scaffoldGroupService.GetScaffoldGroupSummary(id, _userService.GetCurrentUserId());

			if (!succeeded) {
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupSummaryDto>(200, "", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold groups");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold groups"));
		}
    }

	[AllowAnonymous]
	[HttpGet("scaffold/{scaffoldId}/summary")]
    public async Task<IActionResult> GetSummarizedScaffoldGroupByScaffoldId(int scaffoldId)
    {
		try
		{
			var (succeeded, errorMessage, scaffoldGroup) = await _scaffoldGroupService.GetScaffoldGroupSummaryByScaffoldId(scaffoldId, _userService.GetCurrentUserId());

			if (!succeeded) {
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupSummaryDto>(200, "", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold groups");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold groups"));
		}
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> GetDetailedScaffoldGroup(int id, int? numReplicates = null)
    {
		try
		{
            var currentUserId = _userService.GetCurrentUserId();
			
			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage, scaffoldGroup) = await _scaffoldGroupService.GetScaffoldGroup(id, currentUserId, numReplicates);

			if (!succeeded || scaffoldGroup == null) {
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			var detailedScaffoldGroup = scaffoldGroup as ScaffoldGroupDetailedDto;

			return Ok(new ApiResponse<ScaffoldGroupDetailedDto>(200, "", detailedScaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold group");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold group"));
		}
    }

	[AllowAnonymous]
	[HttpGet("{id}/preview")]
	public async Task<IActionResult> GetScaffoldGroupPreview(int id)
	{
		try
		{
			var (succeeded, errorMessage, scaffoldGroup) = await _scaffoldGroupService.GetScaffoldGroupPreview(id);

			if (!succeeded || scaffoldGroup == null)
			{
				if (errorMessage == "Unauthorized")
					return Unauthorized(new ApiResponse<string>(401, "This scaffold group is not public"));

				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			var detailedScaffoldGroup = scaffoldGroup as ScaffoldGroupDetailedDto;

			return Ok(new ApiResponse<ScaffoldGroupDetailedDto>(200, "", detailedScaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold group preview");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold group preview"));
		}
	}

	[AllowAnonymous]
	[HttpGet]
    public async Task<IActionResult> GetSummarizedScaffoldGroups([FromQuery] ScaffoldFilter filter)
    {
		try
		{
            var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null && filter.PublicationId == null && filter.PublicationDatasetId == null)
				return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage, scaffoldGroups) = await _scaffoldGroupService.GetFilteredScaffoldGroups(filter, currentUserId);

			if (!succeeded) {
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			var summarizedGroups = scaffoldGroups?.OfType<ScaffoldGroupSummaryDto>();

			return Ok(new ApiResponse<IEnumerable<ScaffoldGroupSummaryDto>>(200, "", summarizedGroups));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold groups");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold groups"));
		}
    }

	[AllowAnonymous]
	[HttpPost("search")]
	public async Task<IActionResult> GetSummarizedScaffoldGroupsBySmartSearch([FromBody] AISearchRequest searchRequest)
	{
		try
		{
			var (success, errorMessage, searchResult) = await _aiSearchService.RunSearchScaffoldGroupPipeline(
				searchRequest.Prompt,
				_userService.GetCurrentUserId(),
				searchRequest.IsSimulated,
				searchRequest.ShapeTagNames,
				searchRequest.DispersityTagNames);

			if (!success || searchResult == null) return BadRequest(new ApiResponse<string>(400, errorMessage));

			return Ok(new ApiResponse<AIScaffoldSearchResponse>(200, "", searchResult));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to search the scaffold groups");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while searching the scaffold groups"));
		}
	}

	[AllowAnonymous]
	[HttpGet("public")]
    public async Task<IActionResult> GetPublicSummarizedScaffoldGroups([FromQuery] ScaffoldFilter filter)
    {
		try
		{
			filter.UserId = null;
			var (succeededQuery, errorMessageQuery, scaffoldGroups) = await _scaffoldGroupService.GetFilteredScaffoldGroups(filter, _userService.GetCurrentUserId());

			if (!succeededQuery) {
				return NotFound(new ApiResponse<string>(404, errorMessageQuery));
			}

			var summarizedGroups = scaffoldGroups?.OfType<ScaffoldGroupSummaryDto>();

			return Ok(new ApiResponse<IEnumerable<ScaffoldGroupSummaryDto>>(200, "", summarizedGroups));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold groups");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold groups"));
		}
    }

	/// <summary>Most groups one /detailed request may ask for; the download page fetches in batches.</summary>
	public const int MaxDetailedScaffoldGroupsPerRequest = 20;

	[HttpGet("detailed")]
	public async Task<IActionResult> GeDetailedScaffoldGroups([FromQuery] ScaffoldFilter filter)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			// Full details are large (hundreds of MB for every group), so a request must name
			// the groups and descriptors it wants, and only a bounded number of groups.
			var groupCount = filter.ScaffoldGroupIds?.Distinct().Count() ?? 0;
			if (groupCount == 0 || (filter.DescriptorIds?.Count ?? 0) == 0)
				return BadRequest(new ApiResponse<string>(400, "Choose the scaffold groups and descriptors to download"));
			if (groupCount > MaxDetailedScaffoldGroupsPerRequest)
				return BadRequest(new ApiResponse<string>(400, $"Request at most {MaxDetailedScaffoldGroupsPerRequest} scaffold groups at a time"));

			var (succeeded, errorMessage, scaffoldGroups) = await _scaffoldGroupService.GetFilteredScaffoldGroups(filter, currentUserId, true);

			if (!succeeded)
			{
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			var detailedGroups = scaffoldGroups?.OfType<ScaffoldGroupDetailedDto>();

			return Ok(new ApiResponse<IEnumerable<ScaffoldGroupDetailedDto>>(200, "", detailedGroups));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold groups");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold groups"));
		}
	}

	[HttpGet("me")]
    public async Task<IActionResult> GetUploadedScaffoldGroups()
    {
		try
		{
            var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

   			var filter = new ScaffoldFilter { UserId = currentUserId };

			var (succeeded, errorMessage, scaffoldGroups) = await _scaffoldGroupService.GetFilteredScaffoldGroups(
				filter,
				currentUserId,
				isDetailed: false,
				includeAllImages: true);

			if (!succeeded) {
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			var summarizedGroups = scaffoldGroups?.OfType<ScaffoldGroupSummaryDto>();

			return Ok(new ApiResponse<IEnumerable<ScaffoldGroupSummaryDto>>(200, "", summarizedGroups));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the uploaded scaffold groups");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the uploaded scaffold groups"));
		}
    }
	
	[HttpPost("matches")]
	public async Task<IActionResult> FindBestScaffoldGroupMatches([FromBody] InputGroupForMatchRequest matchRequest)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage, scaffoldGroups) = await _scaffoldGroupService.FindPotentialMatches(matchRequest, currentUserId, 5);

			if (!succeeded)
			{
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			return Ok(new ApiResponse<IEnumerable<ScaffoldGroupMatch>>(200, "", scaffoldGroups));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold groups");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold groups"));
		}
	}

	[AllowAnonymous]
	[HttpGet("data/{scaffoldGroupId}")]
	public async Task<IActionResult> GetDataForVisualization(int scaffoldGroupId, [FromQuery] List<int> descriptorTypeIds)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			var (succeeded, errorMessage, data) = await _scaffoldGroupService.GetDataForVisualization(scaffoldGroupId, currentUserId, descriptorTypeIds);

			if (!succeeded)
			{
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupDataDto>(200, "", data));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold group data");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold group data"));
		}
	}
	
	[AllowAnonymous]
	[HttpGet("data/random")]
    public async Task<IActionResult> GetDataForVisualizationRandomScaffoldGroup([FromQuery] List<int> descriptorTypeIds)
    {
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			var randomId = await _scaffoldGroupService.GetRandomScaffoldGroupId();

			var (succeeded, errorMessage, data) = await _scaffoldGroupService.GetDataForVisualization(randomId, currentUserId, descriptorTypeIds);

			if (!succeeded)
			{
				return NotFound(new ApiResponse<string>(404, errorMessage));
			}

			return Ok(new ApiResponse<ScaffoldGroupDataDto>(200, "", data));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get the scaffold group data");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the scaffold group data"));
		}
    }

	[HttpPost("{scaffoldGroupId}/images")]
	public async Task<IActionResult> UploadImageForScaffoldGroup(int scaffoldGroupId, [FromForm] ImageForCreationDto imageToUpload)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();

			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			// The URL names the group; a different group in the form is refused, not obeyed.
			if (imageToUpload.ScaffoldGroupId != 0 && imageToUpload.ScaffoldGroupId != scaffoldGroupId)
				return BadRequest(new ApiResponse<string>(400, "The scaffold group in the form does not match the URL"));
			imageToUpload.ScaffoldGroupId = scaffoldGroupId;

			if (!await _scaffoldGroupService.CanEditScaffoldGroup(scaffoldGroupId, currentUserId, imageToUpload.ScaffoldId))
				return StatusCode(403, new ApiResponse<string>(403, "Only the uploader or an administrator can add images to this scaffold group"));

			var (succeeded, errorMessage, image) = await _imageService.UploadImage(imageToUpload, currentUserId);

			if (!succeeded) {
				return BadRequest(new ApiResponse<string>(400, errorMessage));
			}

			return Ok(new ApiResponse<ImageToShowDto>(200, "", image));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to upload the scaffold group image");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while uploading the image"));
		}
	}

	[HttpPut("{scaffoldGroupId}/images/{imageId}")]
	public async Task<IActionResult> UpdateScaffoldGroupImage(int scaffoldGroupId, [FromBody] ImageToUpdateDto imageToUpdate)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();
			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var (succeeded, errorMessage, scaffoldGroup) = await _scaffoldGroupService.UpdateScaffoldGroupImage(currentUserId, scaffoldGroupId, imageToUpdate);

			if (!succeeded && errorMessage == "Unauthorized")
				return StatusCode(403, new ApiResponse<string>(403, "Only administrators can manage scaffold group images"));

			if (!succeeded && errorMessage == "LastThumbnail")
				return BadRequest(new ApiResponse<string>(400, "This is the only thumbnail for its category. Star a different image to replace it instead."));

			if (!succeeded && errorMessage == "InvalidCategory")
				return BadRequest(new ApiResponse<string>(400, "Invalid image category"));

			if (!succeeded) return NotFound(new ApiResponse<string>(404, errorMessage));

			return Ok(new ApiResponse<ScaffoldGroupSummaryDto>(200, "", scaffoldGroup));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to upload the scaffold group image");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while uploading the image"));
		}
	}

	[HttpDelete("{scaffoldGroupId}/images/{imageId}")]
	public async Task<IActionResult> DeleteScaffoldGroupImage(int scaffoldGroupId, int imageId)
	{
		try
		{
			var currentUserId = _userService.GetCurrentUserId();
			if (currentUserId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			// Manual image management is admin-only. (Job pipelines / admin batch tools use other paths.)
			if (!await _userService.IsAdmin(currentUserId))
				return StatusCode(403, new ApiResponse<string>(403, "Only administrators can manage scaffold group images"));

			var (succeeded, errorMessage) = await _imageService.DeleteImage(imageId, scaffoldGroupId);

			if (!succeeded && errorMessage == "LastThumbnail")
				return BadRequest(new ApiResponse<string>(400, "This is the only image in its category and is the thumbnail. Upload a replacement first."));

			if (!succeeded && errorMessage == "Not_Found") return NotFound(new ApiResponse<string>(404, "The image was not found"));
			if (!succeeded) return BadRequest(new ApiResponse<string>(400, "Unknown error"));

			return Ok(new ApiResponse<bool>(200, "", succeeded));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to delete the scaffold group image");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred deleting the image"));
		}
	}

	[Authorize(Roles = "administrator")]
	[HttpGet("images/missing-thumbnails")]
	public async Task<IActionResult> GetScaffoldsWithMissingThumbnails([FromQuery] ImageCategory? category = null, [FromQuery] int? scaffoldGroupId = null)
	{
		try
		{
			var scaffolds = await _scaffoldGroupService.GetScaffoldsMissingThumbnailsByCategory(category ?? ImageCategory.Particles, scaffoldGroupId);

			return Ok(new ApiResponse<List<ScaffoldMissingThumbnailInfoDto>>(200, "", scaffolds));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get scaffolds with missing thumbnails");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting scaffolds with missing thumbnails"));
		}
	}

	[Authorize(Roles = "administrator")]
	[HttpGet("images/thumbnail-reset-preview")]
	public async Task<IActionResult> GetThumbnailResetPreview([FromQuery] ImageCategory? category = null, [FromQuery] int? scaffoldGroupId = null)
	{
		try
		{
			var preview = await _scaffoldGroupService.GetThumbnailResetPreview(category ?? ImageCategory.Particles, scaffoldGroupId);

			return Ok(new ApiResponse<ThumbnailResetPreviewDto>(200, "", preview));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Failed to get thumbnail reset preview");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting the thumbnail reset preview"));
		}
	}

	[Authorize(Roles = "administrator")]
	[HttpGet("images/ids-for-deletion")]
	public async Task<IActionResult> GetImageIdsForDeletion([FromQuery] string? category = null, [FromQuery] bool includeThumbnails = false)
	{
		try
		{
			var userId = _userService.GetCurrentUserId();
			if (userId == null) return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			ImageCategory? parsedCategory = null;
			if (!string.IsNullOrWhiteSpace(category))
			{
				if (!Enum.TryParse<ImageCategory>(category, true, out var tempCategory))
					return BadRequest(new ApiResponse<string>(400, "Invalid category"));
				parsedCategory = tempCategory;
			}

			var imageIds = await _imageService.GetImageIdsForDeletion(parsedCategory, includeThumbnails);

			return Ok(new ApiResponse<List<int>>(200, "Images Id's obtained successfully", imageIds));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Error getting image Ids");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting image Ids"));
		}
	}

	[Authorize(Roles = "administrator")]
	[HttpPost("images/batch-delete")]
	public async Task<IActionResult> BatchDeleteImages([FromBody] ImagesToDeleteDto imagesToDelete)
	{
		try
		{
			var userId = _userService.GetCurrentUserId();
			if (userId == null)
				return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));

			var isAdmin = await _userService.IsAdmin(userId);

			if (imagesToDelete.ImageIds == null || !imagesToDelete.ImageIds.Any())
				return BadRequest(new ApiResponse<string>(400, "No image IDs provided"));

			var (success, operationResult) = await _imageService.DeleteImages(imagesToDelete.ImageIds, userId, isAdmin);

			if (!success)
				return BadRequest(new ApiResponse<BatchOperationResult>(400, "Failed to delete images", operationResult));

			return Ok(new ApiResponse<BatchOperationResult>(
				200,
				operationResult.SucceededIds.Count > 0
					? "Images deleted successfully"
					: "Request was processed, but no images were deleted",
				operationResult
			));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Error deleting images");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while deleting images"));
		}
	}

	[Authorize(Roles = "administrator")]
	[HttpGet("ids")]
	public async Task<IActionResult> GetAllIds()
	{
		try
		{
			var ids = await _scaffoldGroupService.GetAllIds();
			return Ok(new ApiResponse<List<int>>(200, "Scaffold Group Id's obtained successfully", ids));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Error getting scaffold group Id's");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while getting scaffold group Id's"));
		}
	}

	[Authorize(Roles = "administrator")]
	[HttpPost("reset-names")]
	public async Task<IActionResult> ResetScaffoldGroupTitles([FromBody] ScaffoldGroupsToResetDto scaffoldGroupsToReset)
	{
		try
		{
			var (success, errorMessage, operationResult) = await _scaffoldGroupService.ResetNamesAndComments(scaffoldGroupsToReset.ScaffoldGroupIds);

			if (!success || operationResult == null)
				return BadRequest(new ApiResponse<BatchOperationResult>(400, errorMessage, operationResult));
			
			return Ok(new ApiResponse<BatchOperationResult>(
				200,
				operationResult.SucceededIds.Count > 0
					? "Scaffold group names & titles reset successfully"
					: "Request was processed, but no scaffold groups were reset",
				operationResult
			));
		}
		catch (Exception ex)
		{
			_logger.LogError(ex, "Error resetting titles");
			return StatusCode(500, new ApiResponse<string>(500, "An error occurred while resetting scaffold group titles"));
		}
	}
}
