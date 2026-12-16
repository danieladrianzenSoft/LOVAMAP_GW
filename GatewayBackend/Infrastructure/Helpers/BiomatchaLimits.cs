using Microsoft.Extensions.Configuration;

namespace Infrastructure.Helpers
{
	public static class BiomatchaLimits
	{
		/// <summary>Same as core: 1 GiB.</summary>
		public const long MaxFileBytes = 1L << 30;
		/// <summary>The file and the other fields. nginx allows 1025m for this route.</summary>
		public const long MaxRequestBytes = MaxFileBytes + (1 << 20);

		/// <summary>How long core may take to answer a submission. Its own nginx allows 600 seconds.</summary>
		public static TimeSpan SubmitTimeout(IConfiguration config) =>
			TimeSpan.FromSeconds(config.GetValue("Biomatcha:SubmitTimeoutSeconds", 600));

		/// <summary>
		/// How long after submitting a job that core does not know may still appear. Core only creates it once
		/// the whole upload has arrived, so this is the time for sending, plus 15 minutes to look for it.
		/// </summary>
		public static TimeSpan UnclearFor(IConfiguration config) =>
			SubmitTimeout(config) + TimeSpan.FromSeconds(config.GetValue("Biomatcha:UnclearGraceSeconds", 900));
	}
}
