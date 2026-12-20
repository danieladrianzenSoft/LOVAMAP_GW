using System.Security.Claims;
using API.Models;
using Infrastructure.DTOs;
using Infrastructure.IHelpers;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Services.IServices;

namespace API.Controllers;

/// <summary>
/// Release notes ("What's new"), synced from LOVAMAP Core by ReleaseNoteSyncService.
/// Entries for admins, and changes for admins inside any entry, are only shown to administrators.
/// </summary>
[ApiController]
[Route("api/release-notes")]
public class ReleaseNotesController : ControllerBase
{
	private const string Administrator = "administrator";
	private readonly IReleaseNoteService _releaseNotes;
	private readonly IUserAuthHelper _userAuthHelper;

	public ReleaseNotesController(IReleaseNoteService releaseNotes, IUserAuthHelper userAuthHelper)
	{
		_releaseNotes = releaseNotes;
		_userAuthHelper = userAuthHelper;
	}

	private string? CurrentUserId => User.FindFirstValue(ClaimTypes.NameIdentifier);

	/// <summary>The role is read from the database, as JobsController does, not only from the token.</summary>
	private async Task<bool> IsAdminAsync() =>
		CurrentUserId is { } id && await _userAuthHelper.GetUserById(id) != null && await _userAuthHelper.IsInRole(id, Administrator);

	/// <summary>Every entry the caller may see, newest first. Logged-out visitors see what users see.</summary>
	[AllowAnonymous]
	[HttpGet]
	public async Task<IActionResult> GetReleaseNotes(CancellationToken ct)
	{
		var notes = await _releaseNotes.GetVisibleAsync(await IsAdminAsync(), ct);
		return Ok(new ApiResponse<List<ReleaseNoteDto>>(200, "Success", notes));
	}

	/// <summary>The entries the current user has not seen yet, newest first. Shown once, then marked seen.</summary>
	[Authorize]
	[HttpGet("unseen")]
	public async Task<IActionResult> GetUnseen(CancellationToken ct)
	{
		var notes = await _releaseNotes.GetUnseenAsync(CurrentUserId!, await IsAdminAsync(), ct);
		return Ok(new ApiResponse<List<ReleaseNoteDto>>(200, "Success", notes));
	}

	/// <summary>Marks every entry as seen for the current user.</summary>
	[Authorize]
	[HttpPost("seen")]
	public async Task<IActionResult> MarkSeen(CancellationToken ct)
	{
		if (!await _releaseNotes.MarkSeenAsync(CurrentUserId!, ct))
			return NotFound(new ApiResponse<string>(404, "User not found"));
		return Ok(new ApiResponse<string>(200, "Release notes marked as seen"));
	}

	/// <summary>Every stored entry, also hidden ones and those Core no longer lists, with all their changes.</summary>
	[Authorize(Roles = Administrator)]
	[HttpGet("admin")]
	public async Task<IActionResult> GetAllForAdmin(CancellationToken ct)
	{
		var notes = await _releaseNotes.GetAllForAdminAsync(ct);
		return Ok(new ApiResponse<List<ReleaseNoteAdminDto>>(200, "Success", notes));
	}

	/// <summary>Hide an entry from everyone, or show it again.</summary>
	[Authorize(Roles = Administrator)]
	[HttpPut("admin/{id}/hidden")]
	public async Task<IActionResult> SetHidden(string id, ReleaseNoteHiddenDto dto, CancellationToken ct)
	{
		var note = await _releaseNotes.SetHiddenAsync(id, dto.Hidden, ct);
		if (note == null) return NotFound(new ApiResponse<string>(404, "Release note not found"));
		return Ok(new ApiResponse<ReleaseNoteAdminDto>(200, dto.Hidden ? "Release note hidden" : "Release note shown", note));
	}

	/// <summary>Sync with Core now instead of waiting for the next background sync.</summary>
	[Authorize(Roles = Administrator)]
	[HttpPost("admin/sync")]
	public async Task<IActionResult> Sync(CancellationToken ct)
	{
		var result = await _releaseNotes.SyncAsync(ct);
		if (!result.Succeeded)
			return StatusCode(503, new ApiResponse<ReleaseNoteSyncResult>(503, result.Error, result));
		return Ok(new ApiResponse<ReleaseNoteSyncResult>(200, "Release notes synced", result));
	}
}
