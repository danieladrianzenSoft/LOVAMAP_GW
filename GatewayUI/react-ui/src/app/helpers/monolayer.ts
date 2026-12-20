import { MonolayerMethod, ToolVersions } from '../models/job';

export const MONOLAYER_TITLE = 'Monolayer Particle Sizing';
export const MONOLAYER_DESCRIPTION =
	'Particle diameters from a 2D image of a single layer of particles. Not for slices of a 3D stack.';

/** The version is null if it is not set up on core, and missing on an older core. */
export const isMonolayerAvailable = (versions: ToolVersions | null): boolean => !!versions?.monolayerAnalysis;

export const MONOLAYER_METHODS: Record<MonolayerMethod, { label: string; description: string; diameterHelp: string }> = {
	cellpose: {
		label: 'Cellpose AI',
		description: 'Best for non-spherical shapes.',
		diameterHelp: 'Recommended. A rough guess is fine. If you leave it empty, it is estimated from the image.',
	},
	circles: {
		label: 'Hough Circle Finding',
		description: 'Best for spherical particles that are spread out.',
		diameterHelp: 'Approximate diameter (recommended for circle finding). A rough guess is fine.',
	},
};

/**
 * Circle finding needs version 0.2.0. The value can also be null, "latest" or a commit, and then nobody knows.
 * The gateway checks the same, see MonolayerMethods.cs.
 */
export const supportsCircles = (version: string | null | undefined): boolean => {
	const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
	if (!parts) return false;
	const [major, minor] = [Number(parts[1]), Number(parts[2])];
	return major > 0 || minor >= 2;
};

/** The fields of results.json that we show. */
export interface MonolayerResults {
	pixel_size_um: number;
	/** "default": unknown. All sizes are then in pixels, also those called "um". */
	pixel_size_source: string;
	particle_count: number;
	edge_particles_excluded: number;
	/** Every measured particle. In pixels if pixel_size_source is "default". Missing in some old results. */
	diameters_um?: number[];
	/** Empty without particles, like diameter_distribution. */
	diameter_stats: { mean?: number; std?: number; median?: number };
	diameter_distribution: { d10_um?: number; d50_um?: number; d90_um?: number };
	/** What ran. We do not show void_area_fraction: these layers are spread out on purpose, so it says nothing about packing. */
	parameters_used?: { method?: string; expected_diameter_source?: string };
	warnings?: string[];
}

/**
 * Puts the user's file name in results.json, which has core's internal name. Works on the text, because
 * parsing and writing it again could change other values, such as 131.0 to 131.
 */
export const withFileName = (resultsJson: string, fileName: string): string =>
	resultsJson.replace(/("filename"\s*:\s*)"(?:[^"\\]|\\.)*"/, (_, key) => key + JSON.stringify(fileName));
