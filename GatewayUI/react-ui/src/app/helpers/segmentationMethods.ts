import { GpuUsage, SegmentationMethod, ToolVersions } from '../models/job';

/** What users see. The tool name is there so they can cite it. */
export const SEGMENTATION_METHODS: Record<SegmentationMethod, { label: string; tool: string }> = {
	gong: { label: 'Watershed', tool: 'Gong' },
	biomatcha: { label: 'Cellpose AI', tool: 'BioMATCHA' },
};

export const OBJECT_NAMES = { microgel: 'Microgel', cell: 'Cell', nucleus: 'Nucleus' };

/**
 * A Cellpose AI run is stopped after 1 hour. Above this many voxels (width x height x slices) it may not
 * finish in time, so the form warns. This is an estimate.
 */
export const BIOMATCHA_VOXEL_WARNING = 300_000_000;

/** Same tolerance as core, for pixel sizes that were rounded in the image metadata. */
const PIXEL_SIZE_TOLERANCE = 1e-4;

export const hasSquarePixels = (dx: number | null, dy: number | null): boolean =>
	dx == null || dy == null || Math.abs(dy - dx) <= PIXEL_SIZE_TOLERANCE * dx;

export const isBiomatchaAvailable = (versions: ToolVersions | null | undefined): boolean =>
	versions?.biomatcha?.modalConfigured === true;

/** The version of segmentation as a whole. With two methods there is none: the form shows it per method. */
export const getSegmentationVersion = (versions: ToolVersions | null | undefined): string | null =>
	isBiomatchaAvailable(versions) ? null : versions?.particleSegmentation ?? null;

/** Old jobs only have the radius. */
export const getDiameter = (params: Record<string, string | number>): number | null => {
	if (params.diameterUm != null) return Number(params.diameterUm);
	return params.radiusUm != null ? Number(params.radiusUm) * 2 : null;
};

export const isRunTimeout = (errorMessage: string | null | undefined): boolean =>
	/^\[COMPUTE\] timeout\b/.test(errorMessage ?? '');

const formatDuration = (seconds: number): string => {
	const minutes = Math.floor(seconds / 60);
	const hours = Math.floor(minutes / 60);
	if (hours === 0) return `${minutes} min`;
	return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
};

/** Quotas are per calendar month in UTC, so a local date could be a day off. */
export const formatResetDate = (resetsAt: string): string =>
	new Date(resetsAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });

export const formatGpuUsage = (usage: GpuUsage): string =>
	`${formatDuration(usage.remainingSeconds)} of ${formatDuration(usage.limitSeconds)} GPU time left this month`;

/** "my beads.tif" and "json" give "my beads_results.json" */
export const getResultFileName = (jobId: string, fileName: string | null | undefined, extension: string): string =>
	`${fileName ? fileName.replace(/\.[^.]+$/, '') : jobId}_results.${extension}`;
