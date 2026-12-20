import { JobDetailed, MonolayerMethod } from './job';

export type ParticleSource = 'gong' | 'biomatcha' | 'monolayer';

/**
 * equivalentSphere: a sphere with the same volume (3D). equivalentCircle: a circle with the same area
 * (monolayer, cellpose). fittedCircle: the circle fitted to the particle (monolayer, circles).
 */
export type DiameterDefinition = 'equivalentSphere' | 'equivalentCircle' | 'fittedCircle';

/** Core's answer to GET /jobs/{jobId}/particle-diameters, passed on by the gateway unchanged. */
export interface ParticleDiameters {
	jobId: string;
	source: ParticleSource;
	method: MonolayerMethod | null; // null for 3D
	diameterDefinition: DiameterDefinition;
	unit: 'um' | 'px'; // px: the pixel size of a monolayer was unknown. Never compare with 3D.
	particleCount: number;
	touchingEdgeCount: number; // always 0 for a monolayer
	edgeExcludedCount: number; // left out by the analysis, not in the list. Always 0 for 3D.
	particles: { diameter: number; touchesEdge: boolean }[];
}

/** One job of a comparison. Either diameters or errorCode is set. */
export interface ParticleSeries {
	job: JobDetailed;
	linkedAt: string | null; // null for the monolayer itself
	diameters: ParticleDiameters | null;
	errorCode: string | null;
	errorMessage: string | null;
}

export interface ParticleComparison {
	monolayerJobId: string;
	/** The monolayer first, then the linked segmentations. */
	series: ParticleSeries[];
}

export interface ParticleComparisonLink {
	monolayerJob: JobDetailed;
	segmentationJob: JobDetailed;
	linkedAt: string;
}
