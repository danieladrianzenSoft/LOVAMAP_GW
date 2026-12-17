
export interface Job {
	csvFile: File | null;
	datFile: File | null;
	jsonFile: File | null;
	jobId: string;
	dx?: number;
	scaffoldGroupId: number;
	clusterExteriorPores?: boolean;
}

export type SegmentationMethod = 'gong' | 'biomatcha';
export type MonolayerMethod = 'cellpose' | 'circles';

export interface JobForList {
	id: string;
	submittedAt: string;
	status: string;
	jobType?: string;
	sourceJobId?: string;
	scaffoldGroupId?: number;
	scaffoldId?: number;
	creatorEmail?: string;
	errorMessage?: string | null;
	fileName?: string | null;
	segmentationMethod?: SegmentationMethod | null;
	monolayerMethod?: MonolayerMethod | null;
	objectCount?: number | null;
	cancelRequested?: boolean;
}

export interface JobDetailed {
	id: string;
	submittedAt: string;
	completedAt?: string | null;
	status: string;
	hasResults: boolean;
	fileName?: string | null;
	jobType?: string;
	sourceJobId?: string;
	scaffoldGroupId?: number;
	scaffoldId?: number;
	errorMessage?: string | null;
	segmentationParams?: Record<string, string | number> | null;
	segmentationMethod?: SegmentationMethod | null;
	monolayerMethod?: MonolayerMethod | null; // null for other job types
	objectCount?: number | null; // this and warnings: BioMATCHA and monolayer only
	warnings?: string[] | null;
	// The next ones: BioMATCHA only
	coverage?: number | null; // null: not available, not 0
	purity?: number | null; // null: not available, not 0
	biomatchaVersion?: string | null; // what this job ran with, not what is deployed now
	biomatchaCodeVersion?: string | null; // git commit
	cancelRequested?: boolean;
	creatorId?: string;
	creatorEmail?: string;
}

export interface SegmentationJob {
	method: 'gong';
	tifFile: File;
	fluorescentLabel: number; // 0 or 1
	diameterUm: number;
	dx: number;
	dy: number;
	dz: number;
	resolution: 'normal' | 'high';
}

export interface BiomatchaJob {
	method: 'biomatcha';
	/** Sent again with a repeated submission, so that it cannot start a second billed run. */
	submissionId: string;
	tifFile: File;
	fluorescentLabel: number; // 0 or 1
	diameterUm: number;
	dx: number; // pixels are square
	dz: number;
	resolution: 'normal' | 'high';
}

/** Null: left out. */
export interface MonolayerJob {
	tifFile: File;
	method: MonolayerMethod;
	diameterUm: number | null;
	pixelSizeUm: number | null;
}

/** Cloud GPU time of the user in this calendar month (UTC). */
export interface GpuUsage {
	usedSeconds: number;
	inFlightSeconds: number;
	limitSeconds: number;
	remainingSeconds: number;
	resetsAt: string;
}

export interface JobOutput {
	name: string;
	displayName: string;
	size: number;
}

export interface MeshJob {
	file: File;
	meshWorkflow: 'mesh_generation' | 'unite_meshes';
}

export interface LovamapFromSourceJob {
	sourceJobId: string;
	dx?: string;
	generateMesh?: boolean;
	clusterExteriorPores?: boolean;
}

export interface MeshStatusResponse {
	poreMeshStatus: string | null;
	particleMeshStatus: string | null;
}

export interface SaveLovamapResultParticle {
	shape: string;
	stiffness: string;
	dispersity: string;
	sizeDistributionType?: string;
	material?: string;
	proportion: number;
	youngsModulus?: number | null;
}

export interface Pagination {
	currentPage: number;
	itemsPerPage: number;
	totalItems: number;
	totalPages: number;
}

export interface ToolVersions {
	lovamap: string | null;
	segmentationWorkflows: string | null;
	particleSegmentation: string | null;
	/** Null or missing: not set up on core, so do not offer it. Can also be "latest" or a commit. */
	monolayerAnalysis?: string | null;
	/** The version is null or missing while core does not know it. Only modalConfigured decides whether the method is offered. */
	biomatcha?: { modalConfigured: boolean; version?: string | null } | null;
}

export interface PreviewInfo {
	filename: string; // core's internal name, do not show it
	dimensions: { x: number; y: number; z: number };
	voxel_size: { dx: number | null; dy: number | null; dz: number | null };
	voxel_size_sources: { dx: string; dy: string; dz: string };
	params?: Record<string, number | string | null>;
	resized_voxel_size?: number;
	estimated_domain_voxels?: number;
	slices: { name: string; z_index: number }[];
	segmented_slices?: { name: string; z_index: number }[];
	segmented_dimensions?: { x: number; y: number; z: number };
}

export type MeshReadiness = 'checking' | 'ready' | 'generating' | 'failed' | 'stopped' | 'unavailable' | 'not-available';

export interface SaveLovamapResultRequest {
	scaffoldGroupId?: number | null;
	isSimulated: boolean;
	packingConfiguration: string;
	containerShape: string;
	containerDimensions?: string;
	particles: SaveLovamapResultParticle[];
	interlinkingMechanism?: string;
	scaffoldOccupants?: string;
	imagingMethod?: string;
}