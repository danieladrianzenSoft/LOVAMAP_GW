using System.Net;
using System.Text.Json;

namespace Services.Services
{
	/// <summary>An error that core describes itself, unlike those of a proxy.</summary>
	internal record CoreError(string? Code, string? Message, DateTime? ResetsAt);

	/// <summary>How to read core's answer to a submission.</summary>
	internal static class CoreSubmission
	{
		/// <summary>No connection was made, or logging in to core failed, so the job was certainly not sent.</summary>
		public static bool NeverSent(Exception ex) => ex is InvalidOperationException
			|| ex is HttpRequestException { HttpRequestError: HttpRequestError.ConnectionError
				or HttpRequestError.NameResolutionError or HttpRequestError.SecureConnectionError };

		/// <summary>
		/// Core may have the job. Server errors without a code of core's own come from a proxy, or from core after
		/// it may have saved the job.
		/// </summary>
		public static bool IsUnclear(HttpStatusCode status, CoreError? error) =>
			error?.Code == null && ((int)status >= 500 || status == HttpStatusCode.RequestTimeout);

		public static CoreError? ParseError(string body)
		{
			try
			{
				using var json = JsonDocument.Parse(body);
				if (json.RootElement.ValueKind != JsonValueKind.Object) return null;
				string? Text(string name) => json.RootElement.TryGetProperty(name, out var value)
					&& value.ValueKind == JsonValueKind.String ? value.GetString() : null;
				return new(Text("error"), Text("message"),
					DateTime.TryParse(Text("resetsAt"), null, System.Globalization.DateTimeStyles.RoundtripKind, out var date) ? date : null);
			}
			catch (JsonException) { return null; }
		}
	}
}
