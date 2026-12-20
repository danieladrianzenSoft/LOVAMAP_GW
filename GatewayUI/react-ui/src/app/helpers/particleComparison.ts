import { DiameterDefinition, ParticleComparison, ParticleDiameters, ParticleSeries } from '../models/particleComparison';
import { MONOLAYER_METHODS } from './monolayer';
import { SEGMENTATION_METHODS } from './segmentationMethods';

/** Below this many particles, a distribution says little, so the comparison is called not reliable. */
export const MIN_RELIABLE_PARTICLES = 20;

export const DIAMETER_DEFINITIONS: Record<DiameterDefinition, { label: string; help: string }> = {
	equivalentSphere: { label: 'Equivalent sphere', help: 'The diameter of a sphere with the same volume as the particle.' },
	equivalentCircle: { label: 'Equivalent circle', help: 'The diameter of a circle with the same area as the particle outline.' },
	fittedCircle: { label: 'Fitted circle', help: 'The diameter of the circle fitted to the particle. Small particles can be missed.' },
};

/** "3D Watershed" or "2D Cellpose AI": the method alone is not enough, Cellpose AI exists in both. */
export const describeSeriesKind = (series: ParticleSeries): string => {
	const { job } = series;
	if (job.jobType === 'MonolayerAnalysis') return `2D ${MONOLAYER_METHODS[job.monolayerMethod ?? 'cellpose']?.label ?? 'monolayer'}`;
	return `3D ${SEGMENTATION_METHODS[job.segmentationMethod ?? 'gong']?.label ?? 'segmentation'}`;
};

export const describeSeriesName = (series: ParticleSeries): string =>
	`${describeSeriesKind(series)}: ${series.job.fileName ?? series.job.id.slice(0, 8)}`;

/** What to tell the user when the particle sizes of a job are missing. */
export const describeSeriesError = (code: string | null, message: string | null): string => {
	switch (code) {
		case 'job_not_completed': return 'This job has not completed yet, so it has no particle sizes.';
		case 'no_lovamap_input': return 'This job was run without the voxel export, so its particle sizes cannot be measured.';
		case 'result_not_found': return 'The results of this job are no longer on the server.';
		case 'unreadable_result': return 'The results of this job could not be read.';
		case 'core_unavailable': return 'The processing server could not be reached. Please try again later.';
		default: return message || 'The particle sizes of this job could not be loaded.';
	}
};

/** Linear interpolation between the closest ranks, as numpy's default. The list must be sorted. */
export const quantile = (sorted: number[], q: number): number => {
	if (sorted.length === 0) return NaN;
	const position = (sorted.length - 1) * q;
	const below = Math.floor(position);
	const above = Math.ceil(position);
	return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
};

export interface SizeSummary {
	count: number;
	median: number;
	q1: number;
	q3: number;
}

export const summarize = (values: number[]): SizeSummary | null => {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	return { count: sorted.length, median: quantile(sorted, 0.5), q1: quantile(sorted, 0.25), q3: quantile(sorted, 0.75) };
};

/** The diameters to plot. Particles at the edge of a 3D image may be cut off, and then read too small. */
export const selectDiameters = (diameters: ParticleDiameters, includeEdge: boolean): number[] =>
	diameters.particles.filter((p) => includeEdge || !p.touchesEdge).map((p) => p.diameter);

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
 * The same bin edges for all lists, so that their shares can be compared bar by bar. The width follows the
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

/** The share of the values in each bin, in percent. Bins include their left edge. */
export const binShares = (values: number[], edges: number[]): number[] => {
	const bins = edges.length - 1;
	if (bins < 1 || values.length === 0) return new Array(Math.max(bins, 0)).fill(0);
	const counts = new Array(bins).fill(0);
	const width = edges[1] - edges[0];
	for (const value of values) {
		let index = Math.floor((value - edges[0]) / width);
		// Rounding can put a value on an edge into the wrong bin
		if (index > 0 && value < edges[index]) index--;
		else if (index < bins - 1 && value >= edges[index + 1]) index++;
		if (index >= 0 && index < bins) counts[index]++;
	}
	return counts.map((count) => (count / values.length) * 100);
};

/** "+5%" or "−12%": how much larger the median is than the monolayer's. */
export const formatMedianDifference = (median: number, reference: number): string => {
	const percent = Math.round((median / reference - 1) * 100);
	if (percent === 0) return '±0%';
	return percent > 0 ? `+${percent}%` : `−${Math.abs(percent)}%`;
};

/** Why the comparison of one 3D series is not reliable, or null if it is. */
export const describeReliability = (plotted: number, total: number, includeEdge: boolean): string | null => {
	if (total === 0) return 'No particles were found.';
	if (plotted === 0) return 'All particles touch an edge of the image, so none are certainly whole. The comparison is not reliable.';
	if (plotted < MIN_RELIABLE_PARTICLES) {
		return includeEdge
			? `Only ${plotted} particles: the comparison is not reliable.`
			: `Only ${plotted} whole particles: the comparison is not reliable.`;
	}
	return null;
};

const UNEXPECTED_ANSWER =
	'The server sent an unexpected answer. If the gateway was just updated, restart it and reload the page.';

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null;

const isJob = (value: unknown): boolean => isObject(value) && typeof value.id === 'string';

/** Usable diameters: a list of particles with a number each. Anything else is treated as unreadable. */
const readDiameters = (value: unknown): ParticleDiameters | null => {
	if (!isObject(value) || !Array.isArray(value.particles)) return null;
	const particles = value.particles
		.filter((p: unknown) => isObject(p) && typeof p.diameter === 'number' && Number.isFinite(p.diameter))
		.map((p: Record<string, any>) => ({ diameter: p.diameter as number, touchesEdge: p.touchesEdge === true }));
	const count = (key: string, fallback: number) =>
		typeof value[key] === 'number' && Number.isFinite(value[key]) ? value[key] as number : fallback;
	return {
		...(value as ParticleDiameters),
		unit: value.unit === 'px' ? 'px' : 'um',
		particles,
		particleCount: count('particleCount', particles.length),
		touchingEdgeCount: count('touchingEdgeCount', particles.filter((p: { touchesEdge: boolean }) => p.touchesEdge).length),
		edgeExcludedCount: count('edgeExcludedCount', 0),
	};
};

/**
 * Checks the server's answer to particle-comparison, so that an unexpected one gives a message instead of a
 * crash. Throws { message } like the server's errors if it is not a comparison at all. A series whose
 * diameters cannot be read becomes one with an error, and does not hide the others.
 */
export const readComparison = (value: unknown): ParticleComparison => {
	if (!isObject(value) || !Array.isArray(value.series) || value.series.length === 0 || !isJob(value.series[0]?.job)) {
		throw { message: UNEXPECTED_ANSWER };
	}
	const series: ParticleSeries[] = value.series.filter((s: unknown) => isObject(s) && isJob(s.job)).map((s: Record<string, any>) => {
		const diameters = readDiameters(s.diameters);
		const hasError = typeof s.errorCode === 'string' || !diameters;
		return {
			job: s.job,
			linkedAt: typeof s.linkedAt === 'string' ? s.linkedAt : null,
			diameters: hasError ? null : diameters,
			errorCode: hasError ? (typeof s.errorCode === 'string' ? s.errorCode : 'unreadable_result') : null,
			errorMessage: typeof s.errorMessage === 'string' ? s.errorMessage : null,
		};
	});
	return { monolayerJobId: String(value.monolayerJobId ?? series[0].job.id), series };
};

/** A list from the server, keeping only the items that look right. Anything that is not a list gives []. */
export const readList = <T>(value: unknown, isValid: (item: any) => boolean): T[] =>
	Array.isArray(value) ? value.filter((item) => isObject(item) && isValid(item)) as T[] : [];

export const isValidJob = (item: any): boolean => isJob(item);
export const isValidLink = (item: any): boolean => isJob(item.monolayerJob) && isJob(item.segmentationJob);
