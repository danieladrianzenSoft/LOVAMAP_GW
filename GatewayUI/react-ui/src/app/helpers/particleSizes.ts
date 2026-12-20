import { DiameterDefinition, ParticleDiameters, SizeReference, SizeReferenceOption } from '../models/particleSizes';

/** Below this many particles, a distribution says little. */
export const MIN_RELIABLE_PARTICLES = 20;

export const DIAMETER_DEFINITIONS: Record<DiameterDefinition, string> = {
	equivalentSphere: 'the diameter of a sphere with the same volume',
	equivalentCircle: 'the diameter of a circle with the same area',
	fittedCircle: 'the diameter of the circle fitted to the particle',
};

/** What to tell the user when the particle sizes of a job cannot be loaded. */
export const describeSizesError = (code: string | null | undefined, message: string | null | undefined): string => {
	switch (code) {
		case 'job_not_completed': return 'The particle sizes are available once the job has completed.';
		case 'no_particle_data': return 'There are no particle sizes for this job: its results are from an older LOVAMAP version.';
		case 'unsupported_job_type': return 'This kind of job has no particle sizes.';
		case 'no_lovamap_input': return 'This job was run without the voxel export, so its particle sizes cannot be measured.';
		case 'result_not_found': return 'The results of this job are no longer on the server.';
		case 'unreadable_result': return 'The results of this job could not be read.';
		case 'core_unavailable': return 'The processing server could not be reached. Please try again later.';
		default: return message || 'The particle sizes could not be loaded.';
	}
};

/** Why the edge particles of a LOVAMAP job are not known, for the user. */
export const describeEdgeUnknown = (reason: string | null | undefined): string => {
	switch (reason) {
		case 'sphere_input': return 'The input is a list of spheres, so there is no image edge: no particle is cut off.';
		case 'input_not_found': return 'It is not known which particles touch the image edge: the input file is no longer on the server.';
		case 'input_unreadable': return 'It is not known which particles touch the image edge: the input file could not be read.';
		case 'particles_do_not_match':
			return "It is not known which particles touch the image edge: the input's particles do not match LOVAMAP's, for example because the job ran on an older version.";
		default: return 'It is not known which particles touch the image edge.';
	}
};

// ---- Statistics and bins -----------------------------------------------------------------------------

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
	diameters.particles.filter((p) => includeEdge || p.touchesEdge !== true).map((p) => p.diameter);

/** LOVAMAP prints 6 significant digits, so the same particle can differ by 0.01 µm from its segmentation. */
export const SAME_SIZE_TOLERANCE_UM = 0.011;

export interface SourceMatch {
	count: number;
	sourceCount: number;
	/** The largest difference between the sorted lists, in µm. Null if the counts differ. */
	largestDifference: number | null;
	matches: boolean;
}

/**
 * Whether a LOVAMAP job measured the same particles as the segmentation it was made from. They should be
 * the same: LOVAMAP neither crops, resizes nor drops particles. The order of the particles has no meaning, so
 * the sorted sizes are compared.
 */
export const compareWithSource = (own: number[], source: number[]): SourceMatch => {
	if (own.length !== source.length) return { count: own.length, sourceCount: source.length, largestDifference: null, matches: false };
	const [a, b] = [[...own].sort((x, y) => x - y), [...source].sort((x, y) => x - y)];
	const largestDifference = a.reduce((largest, value, i) => Math.max(largest, Math.abs(value - b[i])), 0);
	return { count: own.length, sourceCount: source.length, largestDifference, matches: largestDifference <= SAME_SIZE_TOLERANCE_UM };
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

// ---- Reading a CSV of diameters ----------------------------------------------------------------------

export const CSV_HELP =
	'One diameter in µm per row. A header row is fine. With several columns, name the one with the diameters "diameter".';

/** A file the user can download to see the format. Our own reader must accept it, see the tests. */
export const EXAMPLE_CSV_NAME = 'reference_diameters_example.csv';
export const EXAMPLE_CSV = ['diameter_um', '98.4', '101.2', '104.7', '96.1', '110.3', '99.8', '102.5', '95.6', '107.9', '100.4'].join('\n') + '\n';

const toNumber = (text: string): number | null => {
	const trimmed = text.trim().replace(/^"(.*)"$/, '$1');
	if (trimmed === '') return null;
	const value = Number(trimmed);
	return Number.isFinite(value) ? value : null;
};

/**
 * The diameters in a CSV (or TSV, or a plain list). Gives an error to show instead if they cannot be read
 * without guessing, for example with several columns and no "diameter" header.
 */
export const parseDiametersCsv = (text: string): { diameters: number[] } | { error: string } => {
	const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
	if (lines.length === 0) return { error: 'The file is empty.' };

	const delimiter = [',', ';', '\t'].find((d) => lines[0].includes(d));
	const rows = lines.map((line) => (delimiter ? line.split(delimiter) : line.split(/\s+/)));
	const hasHeader = rows[0].some((cell) => toNumber(cell) === null);
	const columns = rows[0].length;

	let column = 0;
	if (columns > 1) {
		const named = hasHeader ? rows[0].findIndex((cell) => /diam/i.test(cell)) : -1;
		if (named < 0) return { error: 'The file has several columns. Name the column with the diameters "diameter".' };
		column = named;
	}

	const diameters: number[] = [];
	for (let i = hasHeader ? 1 : 0; i < rows.length; i++) {
		const cell = rows[i][column] ?? '';
		if (cell.trim() === '') continue;
		const value = toNumber(cell);
		if (value === null || value <= 0) return { error: `Row ${i + 1} has no diameter greater than 0: "${cell.trim()}".` };
		diameters.push(value);
	}
	if (diameters.length === 0) return { error: 'The file has no diameters.' };
	return { diameters };
};

// ---- Checking the server's answers -------------------------------------------------------------------

const UNEXPECTED_ANSWER =
	'The server sent an unexpected answer. If the gateway was just updated, restart it and reload the page.';

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Checks core's particle-diameters answer, so that an unexpected one gives a message instead of a crash.
 * Throws { message } like the server's errors.
 */
export const readDiameters = (value: unknown): ParticleDiameters => {
	if (!isObject(value) || !Array.isArray(value.particles)) throw { message: UNEXPECTED_ANSWER };
	// Answers from before edgeKnown existed always knew
	const edgeKnown = value.edgeKnown !== false;
	const particles = value.particles
		.filter((p: unknown) => isObject(p) && isFiniteNumber(p.diameter))
		.map((p: Record<string, any>) => ({ diameter: p.diameter as number, touchesEdge: edgeKnown ? p.touchesEdge === true : null }));
	const count = (key: string, fallback: number) => (isFiniteNumber(value[key]) ? value[key] as number : fallback);
	return {
		...(value as ParticleDiameters),
		unit: value.unit === 'px' ? 'px' : 'um',
		particles,
		particleCount: count('particleCount', particles.length),
		touchingEdgeCount: edgeKnown
			? count('touchingEdgeCount', particles.filter((p: { touchesEdge: boolean | null }) => p.touchesEdge).length)
			: null,
		edgeExcludedCount: count('edgeExcludedCount', 0),
		edgeKnown,
		edgeUnknownReason: edgeKnown ? null : typeof value.edgeUnknownReason === 'string' ? value.edgeUnknownReason : null,
	};
};

/** A stored reference, or null if there is none or it cannot be read. */
export const readReference = (value: unknown): SizeReference | null => {
	if (!isObject(value) || !Array.isArray(value.diameters)) return null;
	const diameters = value.diameters.filter((d: unknown) => isFiniteNumber(d) && d > 0);
	if (diameters.length === 0) return null;
	return {
		source: value.source === 'monolayer' ? 'monolayer' : 'csv',
		name: typeof value.name === 'string' && value.name ? value.name : 'Reference',
		monolayerJobId: typeof value.monolayerJobId === 'string' ? value.monolayerJobId : null,
		method: value.method === 'circles' || value.method === 'cellpose' ? value.method : null,
		diameterDefinition: value.diameterDefinition in DIAMETER_DEFINITIONS ? value.diameterDefinition : null,
		edgeExcludedCount: isFiniteNumber(value.edgeExcludedCount) ? value.edgeExcludedCount : null,
		diameters,
		setAt: typeof value.setAt === 'string' ? value.setAt : '',
	};
};

export const readOptions = (value: unknown): SizeReferenceOption[] =>
	Array.isArray(value) ? value.filter((o) => isObject(o) && typeof o.id === 'string') as SizeReferenceOption[] : [];
