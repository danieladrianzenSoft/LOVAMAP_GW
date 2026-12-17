using System;
using System.Collections.Generic;
using System.Linq;
using Infrastructure.DTOs;

namespace Services.Services
{
	/// <summary>What a scaffold search asks for.</summary>
	/// <param name="Sizes">Particle diameters in μm, from the search text.</param>
	/// <param name="Tags">Tag names from the search text.</param>
	/// <param name="ShapeTags">Those of the tags above that are shapes.</param>
	/// <param name="RequiredTags">Tag names from the filter next to the search bar. Every result has all of them.</param>
	public record ScaffoldSearchCriteria(
		IReadOnlyCollection<int> Sizes,
		IReadOnlyCollection<string> Tags,
		IReadOnlyCollection<string> ShapeTags,
		IReadOnlyCollection<string> RequiredTags);

	/// <summary>Orders scaffold groups by how well they fit a search.</summary>
	public static class ScaffoldSearchRanker
	{
		/// <summary>Same as in isExactMatch of the React app, which splits the results into exact and related.</summary>
		public const int SizeToleranceUm = 9;
		private const int MaxRelated = 12;

		public static (List<ScaffoldGroupSummaryDto> Groups, string? Notice) Rank(
			IEnumerable<ScaffoldGroupSummaryDto> groups, ScaffoldSearchCriteria criteria)
		{
			var inScope = groups.Where(g => criteria.RequiredTags.All(t => HasTag(g, t))).ToList();
			if (inScope.Count == 0) return (inScope, "No scaffolds match this filter.");

			var ranked = inScope
				.Select(g => new
				{
					Group = g,
					HasShape = criteria.ShapeTags.All(t => HasTag(g, t)),
					HasSizes = criteria.Sizes.All(s => HasSize(g, s)),
					MissingTags = criteria.Tags.Count(t => !HasTag(g, t)),
					SizeDifference = criteria.Sizes.Sum(s => SizeDifference(g, s)),
					ParticleTypes = Particles(g).Count,
					Spread = Particles(g).Sum(p => Math.Round(p.StandardDeviationSize ?? 0)),
				})
				.OrderByDescending(r => r.HasShape && r.HasSizes && r.MissingTags == 0)
				.ThenByDescending(r => r.HasShape)
				.ThenByDescending(r => r.HasSizes)
				.ThenBy(r => r.SizeDifference)
				.ThenBy(r => r.MissingTags)
				.ThenBy(r => r.ParticleTypes)
				.ThenBy(r => r.Spread)
				.ThenByDescending(r => r.Group.NumReplicates)
				.ThenBy(r => r.Group.Id)
				.ToList();

			if (criteria.Sizes.Count == 0 && criteria.Tags.Count == 0)
				return (ranked.Select(r => r.Group).ToList(), null);

			var exact = ranked.TakeWhile(r => r.HasShape && r.HasSizes && r.MissingTags == 0).Select(r => r.Group).ToList();
			var related = ranked.Skip(exact.Count)
				.Where(r => criteria.Tags.Count == 0 || r.MissingTags < criteria.Tags.Count)
				.Take(MaxRelated)
				.Select(r => r.Group);
			var results = exact.Concat(related).ToList();

			if (exact.Count > 0) return (results, null);
			if (results.Count == 0) return (results, "No scaffolds match this search.");

			var unavailable = criteria.Sizes.Where(s => !inScope.Any(g => HasSize(g, s))).ToList();
			return (results, unavailable.Count > 0
				? $"No {string.Join(" or ", unavailable)} μm scaffolds here, showing the closest."
				: "No exact matches, showing the closest.");
		}

		private static List<ParticlePropertyBaseDto> Particles(ScaffoldGroupSummaryDto group) =>
			group.Inputs?.Particles?.ToList() ?? [];

		private static bool HasTag(ScaffoldGroupSummaryDto group, string tag) =>
			group.Tags.Contains(tag, StringComparer.OrdinalIgnoreCase);

		private static bool HasSize(ScaffoldGroupSummaryDto group, int size) =>
			Particles(group).Any(p => Math.Abs(p.MeanSize - size) <= SizeToleranceUm);

		/// <summary>In whole μm, like the sizes in the names, so that 70.0 and 70.3 count as equally close to 70.</summary>
		private static double SizeDifference(ScaffoldGroupSummaryDto group, int size) =>
			Particles(group).Select(p => Math.Abs(Math.Round(p.MeanSize) - size)).DefaultIfEmpty(1e6).Min();
	}
}
