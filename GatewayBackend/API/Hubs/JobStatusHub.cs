using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace API.Hubs
{
	[Authorize]
	public class JobStatusHub : Hub
	{
		/// <summary>Group of the connected admins, who get the updates of every job.</summary>
		public const string Admins = "admins";

		public override async Task OnConnectedAsync()
		{
			if (Context.User?.IsInRole("administrator") == true)
				await Groups.AddToGroupAsync(Context.ConnectionId, Admins);
			await base.OnConnectedAsync();
		}
	}
}
