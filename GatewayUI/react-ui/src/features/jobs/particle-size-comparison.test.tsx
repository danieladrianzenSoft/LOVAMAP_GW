import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ParticleSizeComparison, { LinkedMonolayers } from './particle-size-comparison';
import { useStore } from '../../app/stores/store';
import { JobDetailed } from '../../app/models/job';
import { ParticleComparison, ParticleDiameters, ParticleSeries } from '../../app/models/particleComparison';

const mockPlot = jest.fn();
jest.mock('react-plotly.js', () => (props: unknown) => { mockPlot(props); return null; });
jest.mock('../../app/helpers/PlotlyLoader', () => ({}));
jest.mock('../../app/stores/store', () => ({ useStore: jest.fn() }));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { error: jest.fn() } }));
jest.mock('./full-size-image', () => ({ __esModule: true, default: ({ alt }: { alt: string }) => <img alt={alt} /> }));

const MONOLAYER_ID = '11111111-0000-0000-0000-000000000000';
const GONG_ID = '22222222-0000-0000-0000-000000000000';
const BIOMATCHA_ID = '33333333-0000-0000-0000-000000000000';

const job = (id: string, change: Partial<JobDetailed> = {}): JobDetailed => ({
	id, status: 'Completed', hasResults: true, submittedAt: '2026-12-01T00:00:00Z', ...change,
} as JobDetailed);

const monolayerJob = job(MONOLAYER_ID, { jobType: 'MonolayerAnalysis', monolayerMethod: 'cellpose', fileName: 'layer.tif' });

const range = (from: number, count: number, step = 1) => Array.from({ length: count }, (_, i) => from + i * step);

const diameters = (source: ParticleDiameters['source'], whole: number[], edge: number[] = [], change: Partial<ParticleDiameters> = {}): ParticleDiameters => ({
	jobId: '', source, method: source === 'monolayer' ? 'cellpose' : null,
	diameterDefinition: source === 'monolayer' ? 'equivalentCircle' : 'equivalentSphere', unit: 'um',
	particleCount: whole.length + edge.length, touchingEdgeCount: edge.length, edgeExcludedCount: source === 'monolayer' ? 3 : 0,
	particles: [...whole.map((diameter) => ({ diameter, touchesEdge: false })), ...edge.map((diameter) => ({ diameter, touchesEdge: true }))],
	...change,
});

const series = (j: JobDetailed, d: ParticleDiameters | null, errorCode: string | null = null): ParticleSeries => ({
	job: j, linkedAt: j.id === MONOLAYER_ID ? null : '2026-12-02T00:00:00Z', diameters: d, errorCode, errorMessage: null,
});

const gongJob = job(GONG_ID, { jobType: 'ParticleSegmentation', segmentationMethod: 'gong', fileName: 'stack.tif' });

const standard = (): ParticleComparison => ({
	monolayerJobId: MONOLAYER_ID,
	series: [
		series(monolayerJob, diameters('monolayer', range(100, 40))),
		series(gongJob, diameters('gong', range(110, 30), range(60, 10))),
	],
});

const show = async (comparison: ParticleComparison, candidates: JobDetailed[] = [], props: object = {}) => {
	const jobStore = {
		getParticleComparison: jest.fn().mockResolvedValue(comparison),
		getComparisonCandidates: jest.fn().mockResolvedValue(candidates),
		linkForComparison: jest.fn().mockResolvedValue(undefined),
		unlinkFromComparison: jest.fn().mockResolvedValue(undefined),
		getComparisonLinks: jest.fn(),
	};
	(useStore as jest.Mock).mockReturnValue({ jobStore });
	await act(async () => {
		render(<MemoryRouter><ParticleSizeComparison job={monolayerJob} {...props} /></MemoryRouter>);
	});
	return jobStore;
};

const page = () => document.body.textContent ?? '';
const lastPlot = () => mockPlot.mock.calls[mockPlot.mock.calls.length - 1][0];

beforeEach(() => mockPlot.mockClear());

test('the monolayer and a 3D segmentation are drawn as shares on the same bins, without edge particles', async () => {
	await show(standard());

	const { data, layout } = lastPlot();
	expect(data.map((d: { name: string }) => d.name)).toEqual(['2D Cellpose AI: layer.tif', '3D Watershed: stack.tif']);
	expect(data[0].type).toBe('bar');
	expect(data[1].type).toBe('scatter');
	const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
	expect(sum(data[0].y)).toBeCloseTo(100);
	expect(sum(data[1].y)).toBeCloseTo(100);
	expect(data[1].x.slice(1, -1)).toEqual(data[0].x); // same bin centers
	expect(layout.shapes).toHaveLength(2); // medians
	expect(layout.yaxis.title.text).toBe('Share of particles (%)');

	expect(page()).toContain('30 of 40');
	expect(page()).toContain('10 of 40 touch an edge');
	expect(page()).toContain('3 left out at the image edge');
	expect(page()).toContain('119.5 µm'); // median of the monolayer, 100 to 139
	expect(page()).toContain('+4%'); // 124.5 against 119.5
	expect(page()).toContain('×1.04');
	expect(page()).toContain('not defined the same way');
});

test('edge particles can be included', async () => {
	await show(standard());

	fireEvent.click(screen.getByLabelText(/Include 3D particles that touch the image edge/));

	expect(page()).toContain('40 of 40');
	expect(Math.min(...lastPlot().data[0].x)).toBeLessThan(70); // the bins now reach the small cut-off particles
});

test('few whole particles make the comparison unreliable', async () => {
	const comparison = standard();
	comparison.series[1] = series(gongJob, diameters('gong', range(100, 5), range(60, 89)));

	await show(comparison);

	expect(page()).toContain('3D Watershed: stack.tif: Only 5 whole particles: the comparison is not reliable.');
});

test('a monolayer in pixels is not compared', async () => {
	const comparison = standard();
	comparison.series[0] = series(monolayerJob, diameters('monolayer', range(10, 40), [], { unit: 'px' }));

	await show(comparison);

	expect(page()).toContain('sizes are in pixels and cannot be compared');
	expect(screen.queryByTestId('particle-size-chart')).toBeNull();
	expect(mockPlot).not.toHaveBeenCalled();
});

test('a job without particle sizes says why, and does not hide the others', async () => {
	const comparison = standard();
	const running = job(BIOMATCHA_ID, { jobType: 'ParticleSegmentation', segmentationMethod: 'biomatcha', fileName: 'gel.tif', status: 'Running' });
	comparison.series.push(series(running, null, 'job_not_completed'));

	await show(comparison);

	expect(page()).toContain('This job has not completed yet');
	expect(lastPlot().data).toHaveLength(2);
});

test('a segmentation can be linked and removed', async () => {
	const candidate = job(BIOMATCHA_ID, { jobType: 'ParticleSegmentation', segmentationMethod: 'biomatcha', fileName: 'gel.tif' });
	const jobStore = await show(standard(), [candidate]);

	expect(screen.getByRole('option').textContent).toContain('gel.tif · Cellpose AI');
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Add/ })); });
	expect(jobStore.linkForComparison).toHaveBeenCalledWith(MONOLAYER_ID, BIOMATCHA_ID);

	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove stack.tif from the comparison' })); });
	expect(jobStore.unlinkFromComparison).toHaveBeenCalledWith(MONOLAYER_ID, GONG_ID);
	expect(jobStore.getParticleComparison).toHaveBeenCalledTimes(3); // loaded again after each change
});

test('without segmentations, it says how to get one', async () => {
	await show({ monolayerJobId: MONOLAYER_ID, series: [series(monolayerJob, diameters('monolayer', range(100, 40)))] });

	expect(page()).toContain('You have no 3D segmentations to compare with.');
	expect(screen.getByRole('link', { name: 'Segment a 3D image' })).toHaveAttribute('href', '/jobs/new/segmentation');
	expect(mockPlot).not.toHaveBeenCalled();
});

test('the outlines and warnings of the monolayer are shown next to the chart', async () => {
	await show(standard(), [], { outlinesUrl: 'blob:x', warnings: ['Many particles touch each other.'] });

	expect(screen.getByAltText('Particles found in this monolayer')).toBeInTheDocument();
	expect(page()).toContain('Many particles touch each other.');
});

test('a segmentation page links to the monolayers it is compared with', async () => {
	const jobStore = {
		getComparisonLinks: jest.fn().mockResolvedValue([
			{ monolayerJob, segmentationJob: gongJob, linkedAt: '2026-12-02T00:00:00Z' },
		]),
	};
	(useStore as jest.Mock).mockReturnValue({ jobStore });

	await act(async () => {
		render(<MemoryRouter><LinkedMonolayers jobId={GONG_ID} /></MemoryRouter>);
	});

	expect(screen.getByRole('link', { name: 'layer.tif' })).toHaveAttribute('href', `/jobs/${MONOLAYER_ID}`);
});

test('candidates that are not a list do not crash the page', async () => {
	await show(standard(), undefined as unknown as JobDetailed[]);

	expect(page()).toContain('All your 3D segmentations are linked.');
	expect(lastPlot().data).toHaveLength(2);
});

test('a comparison that cannot be loaded says so, and can be tried again', async () => {
	const jobStore = {
		getParticleComparison: jest.fn().mockRejectedValue({ message: 'The server sent an unexpected answer.' }),
		getComparisonCandidates: jest.fn().mockResolvedValue([]),
	};
	(useStore as jest.Mock).mockReturnValue({ jobStore });
	await act(async () => {
		render(<MemoryRouter><ParticleSizeComparison job={monolayerJob} /></MemoryRouter>);
	});

	expect(page()).toContain('The server sent an unexpected answer.');
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
	expect(jobStore.getParticleComparison).toHaveBeenCalledTimes(2);
});

test('an error inside the comparison stays in its section', async () => {
	jest.spyOn(console, 'error').mockImplementation(() => {});
	const comparison = standard();
	(comparison.series[1].diameters as unknown as { particles: null }).particles = null; // throws while drawing

	await show(comparison);

	expect(page()).toContain('The comparison could not be shown.');
	(console.error as jest.Mock).mockRestore();
});
