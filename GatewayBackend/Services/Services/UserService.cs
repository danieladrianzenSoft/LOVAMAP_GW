
using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging;
using Data;
using Data.Models;
using Infrastructure.DTOs;
using Infrastructure.IHelpers;
using Services.IServices;
using Infrastructure.Helpers;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Caching.Memory;

namespace Services.Services
{	public class UserService : IUserService
	{
		private readonly DataContext _context;
		private readonly IModelMapper _modelMapper;
		private readonly IUserAuthHelper _userAuthHelper;
		private readonly IUserContextHelper _userContextHelper;
		private readonly IJwtGeneratorHelper _jwtGeneratorHelper;
		private readonly IConfiguration _config;
		private readonly IEmailService _emailService;
		private readonly ILogger<UserService> _logger;
		private readonly IMemoryCache _cache;

		/// <summary>At most one email of each kind per address in this window.</summary>
		private static readonly TimeSpan EmailCooldown = TimeSpan.FromMinutes(2);

		public UserService(DataContext context, IModelMapper modelMapper, 
			IUserAuthHelper userAuthHelper, IUserContextHelper userContextHelper, 
			IEmailService emailService, IConfiguration config,
			ILogger<UserService> logger, IJwtGeneratorHelper jwtGeneratorHelper,
			IMemoryCache cache)
		{
			_cache = cache;
			_context = context;
			_modelMapper = modelMapper;
			_userAuthHelper = userAuthHelper;
			_emailService = emailService;
			_userContextHelper = userContextHelper;
			_jwtGeneratorHelper = jwtGeneratorHelper;
			_config = config;
			_logger = logger;
		}
		public string? GetCurrentUserId()
		{
			var userId = _userContextHelper.GetCurrentUserId();
			if (string.IsNullOrEmpty(userId))
			{
				return null;
			}
			return userId;
		}

		public async Task<bool> IsAdmin(string userId) 
		{
			return await _userAuthHelper.IsInRole(userId, "administrator");
		}
		public async Task<(bool Succeeded, string ErrorMessage, User? User)> CreateUser(UserToCreateDto userToCreate)
		{
			try
			{
				var user = _modelMapper.MapToUser(userToCreate);
				var result = await _userAuthHelper.CreateUser(user, userToCreate.Password);
				if (!result.Succeeded)
				{
					if (result.Errors.Any(e => e.Code == "DuplicateEmail" || e.Code == "DuplicateUserName"))
						return (false, "DuplicateAccount", null);
					return (false, string.Join(", ", result.Errors.Select(e => e.Description)), null);
				}
				return (true, "", user);

			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error creating user with email: {Email}", userToCreate.Email);
        		return (false, "UnexpectedError", null);
			}
			
		}
		public async Task<(bool Succeeded, string ErrorMessage, AuthenticatedUserDto? User)> AuthenticateUser(UserToAuthenticateDto userToAuthenticate)
		{
			try
			{
				var user = await _userAuthHelper.GetUserByEmail(userToAuthenticate.Email);

				// Unknown email, wrong password and a locked account all answer the same,
				// so the response doesn't reveal which accounts exist.
				if (user == null) 
				{
					_userAuthHelper.SpendPasswordCheckTime(userToAuthenticate.Password);
					return (false, "InvalidCredentials", null);
				}

				var result = await _userAuthHelper.AuthenticateUser(user, userToAuthenticate.Password);

				if (result.IsLockedOut)
				{
					_logger.LogWarning("Sign-in refused: account {UserId} is locked out after failed attempts", user.Id);
					return (false, "InvalidCredentials", null);
				}

				if (!result.Succeeded)
				{
					return (false, "InvalidCredentials", null);
				}

				// Only someone with the right password learns the email isn't confirmed yet.
				if (!await _userAuthHelper.IsEmailConfirmed(user))
				{
					return (false, "EmailNotConfirmed", null);
				}

				var token = await _jwtGeneratorHelper.GenerateJwtToken(user);
				var userToReturn = await _modelMapper.MapToAuthenticatedUserDto(user, token);

				return (true, "", userToReturn); // No error code needed on success
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error authenticating user with email: {Email}", userToAuthenticate.Email);
        		return (false, "UnexpectedError", null);
			}
		}

		public async Task<(bool Succeeded, string ErrorMessage)> ChangePassword(string email, ChangePasswordDto dto)
		{
			try
			{
				var user = await _userAuthHelper.GetUserByEmail(email);

				if (user == null) 
				{
					return (false, "UserNotFound");
				}

				var result = await _userAuthHelper.ChangePassword(user, dto.OldPassword, dto.NewPassword);

				if (!result.Succeeded)
				{
					var errorMessage = string.Join("; ", result.Errors.Select(e => e.Description));
					return (false, errorMessage);
				}

				return (true, "");
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error changing password for user account with email: {Email}", email);
        		return (false, "UnexpectedError");
			}
		}

		public async Task<(bool Succeeded, string ErrorMessage, AuthenticatedUserDto? User)> GetCurrentUser()
		{
			try
			{
				var userId = _userContextHelper.GetCurrentUserId();

				if (string.IsNullOrEmpty(userId)) return (false, "Unauthorized", null);

				var result = await _userAuthHelper.GetUserById(userId);

				if (result == null) return (false, "NotFound", null);

				var token = await _jwtGeneratorHelper.GenerateJwtToken(result);

				var userToReturn = await _modelMapper.MapToAuthenticatedUserDto(result, token);
				
				return (true, "", userToReturn);
			}
			catch (Exception ex)
			{
				_logger.LogError(ex, "Error getting current user");
        		return (false, "UnexpectedError", null);
			}
		}
		public async Task<(bool Succeeded, string ErrorMessage)> AddUserToRole(User user, string role)
		{
			try
			{
				var result = await _userAuthHelper.AddToRole(user,role);

				if (!result.Succeeded)
				{
					return (false, string.Join(", ", result.Errors.Select(e => e.Description)));
				}
				return (true, "");
			}
			catch (Exception ex)
			{
				
				_logger.LogError(ex, "Error adding user {Email} to {role}", user.Email, role);
        		return (false, "UnexpectedError");
			}
		}
		/// <summary>
		/// True when no email of this kind went to this address within EmailCooldown,
		/// and reserves the slot. Stops floods of confirmation and reset emails.
		/// </summary>
		private bool TryReserveEmailSlot(string kind, string email)
		{
			var key = $"email-cooldown:{kind}:{email.Trim().ToLowerInvariant()}";
			if (_cache.TryGetValue(key, out _))
			{
				_logger.LogWarning("Skipped a {Kind} email: one was sent to this address less than {Minutes} minutes ago", kind, EmailCooldown.TotalMinutes);
				return false;
			}
			_cache.Set(key, true, EmailCooldown);
			return true;
		}

		/// <summary>
		/// Someone registered with an email that already has an account. They're told the same
		/// thing as a new user; the owner gets a confirmation email if the account isn't confirmed
		/// yet, or a password reset link if it is.
		/// </summary>
		public async Task HandleDuplicateRegistrationAsync(string email)
		{
			var user = await _userAuthHelper.GetUserByEmail(email);
			if (user == null) return;

			if (await _userAuthHelper.IsEmailConfirmed(user))
				await SendPasswordResetEmailAsync(email);
			else
				await SendConfirmEmailRequestAsync(email);
		}

		/// <summary>
		/// Succeeds without sending for unknown or already-confirmed addresses, and within
		/// the cooldown, so the answer doesn't reveal which accounts exist.
		/// </summary>
		public async Task<(bool Succeeded, string ErrorMessage)> SendConfirmEmailRequestAsync(string email)
		{
			if (string.IsNullOrWhiteSpace(email)) return (true, "");

			var user = await _userAuthHelper.GetUserByEmail(email);
			if (user == null || await _userAuthHelper.IsEmailConfirmed(user))
				return (true, "");

			if (!TryReserveEmailSlot("confirm", email))
				return (true, "");
				
			var token = await _userAuthHelper.GenerateEmailConfirmationTokenAsync(user);
			var encodedToken = Uri.EscapeDataString(token);
			var confirmUrl = $"{_config["Frontend:URL"]}/confirm-email?email={Uri.EscapeDataString(user.Email!)}&token={encodedToken}";

			var name = user.Email?.Split('@')[0] ?? "User";

			var vars = new Dictionary<string, string>
			{
				{ "name", name},
				{ "link", confirmUrl }
			};

        	var details = EmailTemplates.Map[EmailTemplate.Welcome];

			return await _emailService.SendEmailAsync(user.Email!, details.Subject, details.TemplateId, vars);
		}
		public async Task<(bool Succeeded, string ErrorMessage)> ConfirmEmailAsync(ConfirmEmailDto confirmEmailDto)
		{
			var user = await _userAuthHelper.GetUserByEmail(confirmEmailDto.Email);
			if (user == null)
				return (false, "This confirmation link is invalid or has expired.");

			var decodedToken = Uri.UnescapeDataString(confirmEmailDto.Token);
    		var result = await _userAuthHelper.ConfirmEmailAsync(user, decodedToken);

			if (!result.Succeeded)
			{
				if (result.Errors.Any(e => e.Code == "InvalidToken"))
					return (false, "This confirmation link is invalid or has expired.");
				var errors = string.Join("; ", result.Errors.Select(e => e.Description));
				return (false, errors);
			}
			
			return (true, "");
		}
		public async Task<(bool Succeeded, string ErrorMessage)> SendPasswordResetEmailAsync(string email)
		{
			if (string.IsNullOrWhiteSpace(email)) return (true, "");

			// Unknown addresses succeed without an email, so the answer doesn't reveal accounts.
			var user = await _userAuthHelper.GetUserByEmail(email);
			if (user == null)
				return (true, "");

			if (!TryReserveEmailSlot("reset", email))
				return (true, "");

			var token = await _userAuthHelper.GeneratePasswordResetTokenAsync(user);

			var name = user.Email?.Split('@')[0] ?? "User";

			var encodedToken = Uri.EscapeDataString(token);
			var resetLink = $"{_config["Frontend:URL"]}/reset-password?email={Uri.EscapeDataString(email)}&token={encodedToken}";

			var vars = new Dictionary<string, string>
			{
				{ "name", name},
				{ "link", resetLink }
			};

        	var details = EmailTemplates.Map[EmailTemplate.PasswordReset];

			return await _emailService.SendEmailAsync(email, details.Subject, details.TemplateId, vars);
		}
		public async Task<(bool Succeeded, string ErrorMessage)> ResetPasswordAsync(string email, string token, string newPassword)
		{
			var user = await _userAuthHelper.GetUserByEmail(email);
			if (user == null)
				return (false, "This reset link is invalid or has expired.");

			var decodedToken = Uri.UnescapeDataString(token);

			var result = await _userAuthHelper.ResetPasswordAsync(user, decodedToken, newPassword);

			if (!result.Succeeded)
			{
				if (result.Errors.Any(e => e.Code == "InvalidToken"))
					return (false, "This reset link is invalid or has expired.");

				var errors = string.Join("; ", result.Errors.Select(e => e.Description));
				return (false, errors);
			}

			return (true, "");
		}
	}
}


