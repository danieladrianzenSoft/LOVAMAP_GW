using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System;
using System.Threading.Tasks;
using Infrastructure.DTOs;
using Services.IServices;
using API.Models;
using Data.Models;

namespace API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class AuthController : ControllerBase
{
    private readonly ILogger<AuthController> _logger;
    private readonly IUserService _userService;

    public AuthController(ILogger<AuthController> logger, IUserService userService)
    {
        _logger = logger;
        _userService = userService;
    }

    [AllowAnonymous]
    [HttpPost("register")]
    public async Task<IActionResult> Register(UserToCreateDto userToCreate)
    {
        try
        {
            var (succeeded, errorMessage, user) = await _userService.CreateUser(userToCreate);

            // An existing account gets the same answer as a new one, so registering doesn't
            // reveal who has an account. Its owner is emailed instead.
            if (errorMessage == "DuplicateAccount")
            {
                await _userService.HandleDuplicateRegistrationAsync(userToCreate.Email);
                return Ok(new ApiResponse<string>(201, "User created. Please check your email to verify your account"));
            }

            if (!succeeded || user == null) 
            {
                return BadRequest(new ApiResponse<string>(400, errorMessage));
            }

            var (succeededRole, errorRole) = await _userService.AddUserToRole(user, "standard");
            
            if (!succeededRole)
            {
                _logger.LogError("Error adding user {email} to {role}, error: {error}", user.Email, "standard", errorRole);
            }

            var (succeededEmailConfirmRequest, errorEmailConfirmRequest) = await _userService.SendConfirmEmailRequestAsync(userToCreate.Email);

            if (!succeededEmailConfirmRequest)
            {
                _logger.LogWarning("User {email} created but confirmation email failed: {error}", user.Email, errorEmailConfirmRequest);
            }

            return Ok(new ApiResponse<string>(201, "User created. Please check your email to verify your account"));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to create the user");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while creating the user"));
        }
    }

    [AllowAnonymous]
    [HttpPost("login")]
    public async Task<IActionResult> Login(UserToAuthenticateDto userToAuthenticate)
    {
        try
        {
            var (succeeded, errorCode, user) = await _userService.AuthenticateUser(userToAuthenticate);
            if (!succeeded || user == null)
            {
                var (statusCode, errorMessage) = GetErrorObjectByMessage(errorCode);
                
                return StatusCode(statusCode, ApiResponse<string>.Fail(statusCode, errorCode, errorMessage));

            }

            return Ok(new ApiResponse<AuthenticatedUserDto>(200, "Authentication successful", user));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to authenticate the user");
        	return StatusCode(500, new ApiResponse<string>(500, "An error occurred while authenticating the user"));
        }
    } 

    [AllowAnonymous]
    [HttpPost("confirm-email-request")]
    public async Task<IActionResult> SendConfirmationEmail([FromBody] ConfirmEmailRequestDto dto)
    {

        // Always the same answer, so it doesn't reveal which accounts exist; failures are logged.
        var (success, error) = await _userService.SendConfirmEmailRequestAsync(dto.Email);
        if (!success) _logger.LogWarning("Confirmation email failed: {Error}", error);

        return Ok(new ApiResponse<string>(200, "If that account still needs confirming, we've sent an email."));
    }

    [AllowAnonymous]
    [HttpPost("confirm-email")]
    public async Task<IActionResult> ConfirmEmail([FromBody] ConfirmEmailDto dto)
    {
        var result = await _userService.ConfirmEmailAsync(dto);

        return result.Succeeded
        ? Ok(new ApiResponse<string>(200, "Email confirmed"))
        : BadRequest(new ApiResponse<string>(400, result.ErrorMessage));
    }

    [AllowAnonymous]
    [HttpPost("forgot-password")]
    public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordRequestDto dto)
    {       
        // Always the same answer, so it doesn't reveal which accounts exist; failures are logged.
        var result = await _userService.SendPasswordResetEmailAsync(dto.Email);
        if (!result.Succeeded) _logger.LogWarning("Password reset email failed: {Error}", result.ErrorMessage);

        return Ok(new ApiResponse<string>(200, "If the email exists, a password reset link has been sent."));
    }

    [AllowAnonymous]
    [HttpPost("reset-password")]
    public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordDto dto)
    {
        var result = await _userService.ResetPasswordAsync(dto.Email, dto.Token, dto.NewPassword);

        return result.Succeeded
            ? Ok(new ApiResponse<string>(200, "Password has been reset successfully."))
            : BadRequest(new ApiResponse<string>(400, result.ErrorMessage));
    } 

    [Authorize]
    [HttpPost("change-password")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordDto dto)
    {
        var (succeeded, errorMessage, user) = await _userService.GetCurrentUser();
        
        if (!succeeded || user == null)
        {
            return Unauthorized(new ApiResponse<string>(401, "Unauthorized"));
        }

        var result = await _userService.ChangePassword(user.Email, dto);

        return result.Succeeded
            ? Ok(new ApiResponse<string>(200, "Password has been changed successfully."))
            : BadRequest(new ApiResponse<string>(400, result.ErrorMessage));
    } 

    private (int code, string message) GetErrorObjectByMessage(string errorCode)
    {
        return errorCode switch
        {
            "EmailNotConfirmed" => (403, "Email not confirmed"),
            "InvalidCredentials" => (401, "Invalid email or password. After 5 failed attempts, sign-in is paused for 15 minutes."),
            _ => (400, "An unexpected error occurred")
        };
    }
}
