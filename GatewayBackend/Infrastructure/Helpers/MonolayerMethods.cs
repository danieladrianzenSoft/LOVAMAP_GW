using System.Text.RegularExpressions;

namespace Infrastructure.Helpers
{
	/// <summary>How a monolayer job measures particles. The names are core's.</summary>
	public static class MonolayerMethods
	{
		/// <summary>Core's default, also for jobs from before there was a choice.</summary>
		public const string Cellpose = "cellpose";
		/// <summary>Hough circle transform</summary>
		public const string Circles = "circles";

		private static readonly Version CirclesSince = new(0, 2, 0);

		/// <summary>
		/// Whether circle finding works with the version that core reports. With an older one the job fails. The
		/// value can also be null, "latest" or a commit, and then nobody knows.
		/// </summary>
		public static bool SupportsCircles(string? version) =>
			version != null && Regex.IsMatch(version, @"^\d+\.\d+\.\d+\z")
			&& Version.TryParse(version, out var parsed) && parsed >= CirclesSince;
	}
}
