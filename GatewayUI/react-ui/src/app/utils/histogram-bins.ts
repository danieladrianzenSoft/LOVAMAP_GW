/**
 * Statistics and shared bins for histograms that compare several lists of values, such as a job's particle
 * sizes and a reference. Used by features/plotting/comparison-histogram.tsx.
 */

/** Linear interpolation between the closest ranks, as numpy's default. The list must be sorted. */
export const quantile = (sorted: number[], q: number): number => {
	if (sorted.length === 0) return NaN;
	const position = (sorted.length - 1) * q;
	const below = Math.floor(position);
	const above = Math.ceil(position);
	return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
};

export interface ValueSummary {
	count: number;
	median: number;
	q1: number;
	q3: number;
}

export const summarize = (values: number[]): ValueSummary | null => {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	return { count: sorted.length, median: quantile(sorted, 0.5), q1: quantile(sorted, 0.25), q3: quantile(sorted, 0.75) };
};

/** The smallest of 1, 2, 2.5 or 5 times a power of 10 that is at least the value, for bin widths that read well. */
export const niceStep = (value: number): number => {
	if (!(value > 0) || !Number.isFinite(value)) return 1;
	const power = 10 ** Math.floor(Math.log10(value));
	const step = [1, 2, 2.5, 5, 10].find((f) => f * power >= value * (1 - 1e-9))!;
	return step * power;
};

const MIN_BINS = 8;
const MAX_BINS = 50;

/**
 * The same bin edges for all lists, so that they can be compared bar by bar. The width follows the
 * Freedman-Diaconis rule for all values together, kept between MIN_BINS and MAX_BINS bins, and rounded.
 * The last edge is above the largest value, so every value falls into a bin.
 */
export const sharedBinEdges = (lists: number[][]): number[] => {
	const all = lists.flat().filter(Number.isFinite).sort((a, b) => a - b);
	if (all.length === 0) return [];
	const [min, max] = [all[0], all[all.length - 1]];
	const range = max - min;
	if (range === 0) {
		const width = niceStep(Math.abs(min) * 0.05 || 1);
		const start = Math.floor(min / width) * width;
		return [start, start + width];
	}

	const iqr = quantile(all, 0.75) - quantile(all, 0.25);
	const freedmanDiaconis = iqr > 0 ? (2 * iqr) / Math.cbrt(all.length) : range / MIN_BINS;
	const bins = Math.min(MAX_BINS, Math.max(MIN_BINS, Math.ceil(range / freedmanDiaconis)));
	const width = niceStep(range / bins);

	const start = Math.floor(min / width) * width;
	const edges = [start];
	while (edges[edges.length - 1] <= max) edges.push(start + edges.length * width); // multiplied, so errors do not add up
	return edges;
};

/** How many values fall into each bin. Bins include their left edge. */
export const binCounts = (values: number[], edges: number[]): number[] => {
	const bins = edges.length - 1;
	if (bins < 1) return [];
	const counts = new Array(bins).fill(0);
	const width = edges[1] - edges[0];
	for (const value of values) {
		let index = Math.floor((value - edges[0]) / width);
		// Rounding can put a value on an edge into the wrong bin
		if (index > 0 && value < edges[index]) index--;
		else if (index < bins - 1 && value >= edges[index + 1]) index++;
		if (index >= 0 && index < bins) counts[index]++;
	}
	return counts;
};

/** The share of the values in each bin, in percent. */
export const binShares = (values: number[], edges: number[]): number[] =>
	binCounts(values, edges).map((count) => (values.length === 0 ? 0 : (count / values.length) * 100));

/** "+5%" or "−12%": how much larger the median is than the reference's. */
export const formatMedianDifference = (median: number, reference: number): string => {
	const percent = Math.round((median / reference - 1) * 100);
	if (percent === 0) return '±0%';
	return percent > 0 ? `+${percent}%` : `−${Math.abs(percent)}%`;
};
