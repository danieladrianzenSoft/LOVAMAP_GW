import { MonolayerMethod } from './job';

/**
 * equivalentSphere: a sphere with the same volume (3D). equivalentCircle: a circle with the same area
 * (monolayer, cellpose). fittedCircle: the circle fitted to the particle (monolayer, circles).
 */
export type DiameterDefinition = 'equivalentSphere' | 'equivalentCircle' | 'fittedCircle';

/**
 * Why a LOVAMAP job's edge particles are unknown. sphere_input: a list of spheres, which has no image edge.
 * input_not_found / input_unreadable: the input file is gone or damaged. particles_do_not_match: the input's
 * particles are not LOVAMAP's, for example after an older LOVAMAP version.
 */
export type EdgeUnknownReason = 'sphere_input' | 'input_not_found' | 'input_unreadable' | 'particles_do_not_match';

/** Core's answer to GET /jobs/{jobId}/particle-diameters, passed on by the gateway unchanged. */
export interface ParticleDiameters {
	jobId: string;
	source: 'gong' | 'biomatcha' | 'lovamap' | 'monolayer';
	method: MonolayerMethod | null; // null for 3D
	diameterDefinition: DiameterDefinition;
	unit: 'um' | 'px'; // px: the pixel size of a monolayer was unknown
	particleCount: number;
	touchingEdgeCount: number | null; // always 0 for a monolayer, null if edgeKnown is false
	edgeExcludedCount: number; // left out by the analysis, not in the list. Always 0 for 3D.
	/** False if it is not known which particles touch the edge. Only LOVAMAP jobs, see edgeUnknownReason. */
	edgeKnown: boolean;
	edgeUnknownReason: EdgeUnknownReason | string | null;
	particles: { diameter: number; touchesEdge: boolean | null }[]; // touchesEdge null if edgeKnown is false
}

/** Particle sizes measured another way, drawn over a 3D job's own (segmentation or LOVAMAP). A copy, stored on the job. */
export interface SizeReference {
	source: 'monolayer' | 'csv';
	name: string; // the monolayer's file name, or the CSV's
	monolayerJobId: string | null; // the job may have been deleted since
	method: MonolayerMethod | null;
	diameterDefinition: DiameterDefinition | null;
	edgeExcludedCount: number | null; // monolayer only: border particles the analysis left out, not in diameters
	diameters: number[]; // µm
	setAt: string;
}

/** A completed monolayer job that can be the reference of a segmentation or LOVAMAP job. */
export interface SizeReferenceOption {
	id: string;
	fileName: string | null;
	method: MonolayerMethod | null;
	objectCount: number | null;
	submittedAt: string;
}

/** Either a monolayer job, or diameters in µm read from a CSV. */
export type SizeReferenceToSet = { monolayerJobId: string } | { fileName: string; diameters: number[] };
