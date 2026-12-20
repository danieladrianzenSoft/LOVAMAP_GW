import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import JobParticleSizes, { SizesJobKind } from './job-particle-sizes';
import { useStore } from '../../app/stores/store';
import { ParticleDiameters, SizeReference } from '../../app/models/particleSizes';

const mockHistogram = jest.fn();
jest.mock('../plotting/comparison-histogram', () => (props: unknown) => { mockHistogram(props); return null; });
jest.mock('../../app/stores/store', () => ({ useStore: jest.fn() }));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { error: jest.fn() } }));

const JOB_ID = '22222222-0000-0000-0000-000000000000';
const MONOLAYER_ID = '11111111-0000-0000-0000-000000000000';

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

const diameters = (whole: number[], edge: number[] = []): ParticleDiameters => ({
	jobId: JOB_ID, source: 'gong', method: null, diameterDefinition: 'equivalentSphere', unit: 'um',
	particleCount: whole.length + edge.length, touchingEdgeCount: edge.length, edgeExcludedCount: 0, edgeKnown: true, edgeUnknownReason: null,
	particles: [...whole.map((diameter) => ({ diameter, touchesEdge: false })), ...edge.map((diameter) => ({ diameter, touchesEdge: true }))],
});

const monolayerReference: SizeReference = {
	source: 'monolayer', name: 'layer.tif', monolayerJobId: MONOLAYER_ID, method: 'cellpose', diameterDefinition: 'equivalentCircle', edgeExcludedCount: 12,
	diameters: range(100, 40), setAt: '2026-12-20T00:00:00Z',
};

const page = () => document.body.textContent ?? '';
const lastHistogram = () => mockHistogram.mock.calls[mockHistogram.mock.calls.length - 1][0];

const show = async (store: Record<string, jest.Mock>, kind: SizesJobKind = 'segmentation', sourceJobId: string | null = null) => {
	const jobStore = {
		getParticleDiameters: jest.fn().mockResolvedValue(diameters(range(110, 30), range(60, 10))),
		getSizeReference: jest.fn().mockResolvedValue(null),
		getSizeReferenceOptions: jest.fn().mockResolvedValue([
			{ id: MONOLAYER_ID, fileName: 'layer.tif', method: 'cellpose', objectCount: 337, submittedAt: '2026-12-01T00:00:00Z' },
		]),
		setSizeReference: jest.fn().mockResolvedValue(monolayerReference),
		removeSizeReference: jest.fn().mockResolvedValue(undefined),
		...store,
	};
	(useStore as jest.Mock).mockReturnValue({ jobStore });
	await act(async () => {
		render(<MemoryRouter><JobParticleSizes jobId={JOB_ID} kind={kind} sourceJobId={sourceJobId} /></MemoryRouter>);
	});
	return jobStore;
};

beforeEach(() => mockHistogram.mockClear());

test('the histogram shows all particles by default, and the ones at the image edge can be excluded', async () => {
	await show({});

	const { series, asShares, unit } = lastHistogram();
	expect(series).toHaveLength(1);
	expect(series[0].values).toHaveLength(40);
	expect([asShares, unit]).toEqual([false, 'µm']);
	expect(page()).toContain('Exclude edge particles (10 of 40)');
	expect(page()).toContain('Median: 119.5 µm (40 particles)');
	expect(screen.getByRole('button', { name: /Add reference/ })).toBeInTheDocument();

	expect(screen.getByLabelText(/Exclude edge particles \(10 of 40\)/)).not.toBeChecked();
	expect(page()).not.toContain('monolayer reference');
	fireEvent.click(screen.getByLabelText(/Exclude edge particles/));
	expect(lastHistogram().series[0].values).toHaveLength(30);
	expect(page()).toContain('Median: 124.5 µm (30 particles)');
});

test('a monolayer job can be added as the reference', async () => {
	const jobStore = await show({});

	fireEvent.click(screen.getByRole('button', { name: /Add reference/ }));
	await act(async () => {});
	expect(screen.getByRole('option').textContent).toContain('layer.tif');
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use as reference' })); });

	expect(jobStore.setSizeReference).toHaveBeenCalledWith(JOB_ID, { monolayerJobId: MONOLAYER_ID });
	const { series, asShares } = lastHistogram();
	expect(series.map((s: { name: string }) => s.name)).toEqual(['This segmentation', 'Reference: layer.tif']);
	expect(asShares).toBe(true);
	// A monolayer has no edge particles, so they are left out here too, for a 1:1 comparison
	expect(series[0].values).toHaveLength(30);
	expect(screen.getByLabelText(/Exclude edge particles/)).toBeChecked();
	expect(page()).toContain('The monolayer reference never has them (its analysis left out 12)');
	expect(page()).toContain('Reference median: 119.5 µm (40 particles) · this segmentation +4%');
	expect(screen.getByRole('link', { name: 'layer.tif' })).toHaveAttribute('href', `/jobs/${MONOLAYER_ID}`);
	expect(page()).toContain('Small differences are normal');
	expect(screen.queryByRole('dialog')).toBeNull();
});

test('a CSV can be uploaded as the reference', async () => {
	const csvReference = { ...monolayerReference, source: 'csv', name: 'sizes.csv', monolayerJobId: null, method: null, diameterDefinition: null };
	const jobStore = await show({ setSizeReference: jest.fn().mockResolvedValue(csvReference) });

	fireEvent.click(screen.getByRole('button', { name: /Add reference/ }));
	fireEvent.click(screen.getByRole('radio', { name: /Upload a CSV file/ }));
	const file = new File(['diameter\n101.5\n99\n'], 'sizes.csv', { type: 'text/csv' });
	Object.defineProperty(file, 'text', { value: async () => 'diameter\n101.5\n99\n' });
	await act(async () => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } }); });
	expect(page()).toContain('sizes.csv');
	expect(page()).toContain('2 diameters');
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use as reference' })); });

	expect(jobStore.setSizeReference).toHaveBeenCalledWith(JOB_ID, { fileName: 'sizes.csv', diameters: [101.5, 99] });
	expect(page()).toContain('sizes.csv(uploaded file)');
	expect(page()).toContain('The uploaded sizes are used as given');
});

test('a CSV that cannot be read says why and cannot be used', async () => {
	await show({});

	fireEvent.click(screen.getByRole('button', { name: /Add reference/ }));
	fireEvent.click(screen.getByRole('radio', { name: /Upload a CSV file/ }));
	const file = new File([''], 'sizes.csv');
	Object.defineProperty(file, 'text', { value: async () => '1,101.5\n2,99' });
	await act(async () => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } }); });

	expect(page()).toContain('several columns');
	expect(screen.getByRole('button', { name: 'Use as reference' })).toBeDisabled();
});

test('a refused reference shows the server\'s reason', async () => {
	await show({
		setSizeReference: jest.fn().mockRejectedValue({ errorCode: 'pixel_units', message: 'The pixel size of this monolayer is unknown.' }),
	});

	fireEvent.click(screen.getByRole('button', { name: /Add reference/ }));
	await act(async () => {});
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use as reference' })); });

	expect(page()).toContain('The pixel size of this monolayer is unknown.');
	expect(screen.getByRole('dialog', { name: 'Add a reference' })).toBeInTheDocument();
});

test('a stored reference can be removed', async () => {
	const jobStore = await show({ getSizeReference: jest.fn().mockResolvedValue(monolayerReference) });
	expect(lastHistogram().series).toHaveLength(2);

	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove' })); });

	expect(jobStore.removeSizeReference).toHaveBeenCalledWith(JOB_ID);
	expect(lastHistogram().series).toHaveLength(1);
	expect(screen.getByRole('button', { name: /Add reference/ })).toBeInTheDocument();
});

test('without monolayer jobs, it says how to get one', async () => {
	await show({ getSizeReferenceOptions: jest.fn().mockResolvedValue([]) });

	fireEvent.click(screen.getByRole('button', { name: /Add reference/ }));
	await act(async () => {});

	expect(screen.getByRole('link', { name: 'Measure a monolayer' })).toHaveAttribute('href', '/jobs/new/monolayer');
});

test('sizes that cannot be loaded say why, and can be tried again', async () => {
	const jobStore = await show({
		getParticleDiameters: jest.fn().mockRejectedValue({ errorCode: 'no_lovamap_input', message: 'x' }),
	});

	expect(page()).toContain('run without the voxel export');
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
	expect(jobStore.getParticleDiameters).toHaveBeenCalledTimes(2);
});

test('a reference that cannot be loaded does not hide the job\'s own sizes', async () => {
	await show({ getSizeReference: jest.fn().mockRejectedValue({ message: 'unexpected' }) });

	expect(lastHistogram().series).toHaveLength(1);
});

test('an error inside stays in this section', async () => {
	jest.spyOn(console, 'error').mockImplementation(() => {});
	await show({ getParticleDiameters: jest.fn().mockResolvedValue({ ...diameters([100]), particles: [null] }) });

	expect(page()).toContain('The particle sizes could not be shown.');
	(console.error as jest.Mock).mockRestore();
});

test('with a monolayer reference, edge particles stay in if excluding them would leave none', async () => {
	await show({
		getParticleDiameters: jest.fn().mockResolvedValue(diameters([], range(60, 10))),
		getSizeReference: jest.fn().mockResolvedValue(monolayerReference),
	});

	expect(screen.getByLabelText(/Exclude edge particles/)).not.toBeChecked();
	expect(lastHistogram().series[0].values).toHaveLength(10);
});

test('a CSV reference does not change which particles are shown', async () => {
	const csvReference = { ...monolayerReference, source: 'csv', name: 'sizes.csv', monolayerJobId: null, method: null, diameterDefinition: null, edgeExcludedCount: null };
	await show({ getSizeReference: jest.fn().mockResolvedValue(csvReference) });

	expect(screen.getByLabelText(/Exclude edge particles/)).not.toBeChecked();
	expect(page()).not.toContain('monolayer reference');
});

test('the reference is chosen in a dialog that explains it, and can be closed', async () => {
	await show({ getSizeReference: jest.fn().mockResolvedValue(monolayerReference) });

	fireEvent.click(screen.getByRole('button', { name: 'Change' }));
	await act(async () => {});
	const dialog = screen.getByRole('dialog', { name: 'Change the reference' });
	expect(dialog.textContent).toContain('A reference is a set of particle sizes measured another way');
	expect(screen.getByRole('radio', { name: /From a monolayer analysis job/ })).toHaveAttribute('aria-checked', 'true');
	expect(screen.getByRole('radio', { name: /Upload a CSV file/ })).toHaveAttribute('aria-checked', 'false');

	fireEvent.keyDown(window, { key: 'Escape' });
	expect(screen.queryByRole('dialog')).toBeNull();

	fireEvent.click(screen.getByRole('button', { name: 'Change' }));
	await act(async () => {});
	fireEvent.click(screen.getByRole('button', { name: 'Close' }));
	expect(screen.queryByRole('dialog')).toBeNull();
	expect(lastHistogram().series).toHaveLength(2); // nothing changed
});

test('a chosen CSV can be changed for another', async () => {
	await show({});

	fireEvent.click(screen.getByRole('button', { name: /Add reference/ }));
	fireEvent.click(screen.getByRole('radio', { name: /Upload a CSV file/ }));
	const file = new File(['diameter\n101.5\n'], 'first.csv', { type: 'text/csv' });
	Object.defineProperty(file, 'text', { value: async () => 'diameter\n101.5\n' });
	await act(async () => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } }); });
	expect(page()).toContain('first.csv · 1 KB · 1 diameter');

	fireEvent.click(screen.getByRole('button', { name: 'Change' }));

	expect(page()).toContain('Drop a .csv file here');
	expect(screen.getByRole('button', { name: 'Use as reference' })).toBeDisabled();
});

test('an example CSV can be downloaded', async () => {
	let saved: Blob | null = null;
	URL.createObjectURL = jest.fn((blob) => { saved = blob as Blob; return 'blob:x'; });
	URL.revokeObjectURL = jest.fn();
	const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
		expect(this.download).toBe('reference_diameters_example.csv');
	});
	await show({});

	fireEvent.click(screen.getByRole('button', { name: /Add reference/ }));
	fireEvent.click(screen.getByRole('radio', { name: /Upload a CSV file/ }));
	fireEvent.click(screen.getByRole('button', { name: 'Download an example' }));

	expect(click).toHaveBeenCalledTimes(1);
	expect(saved!.type).toBe('text/csv');
	click.mockRestore();
});

// ---- LOVAMAP jobs ------------------------------------------------------------------------------------

const SOURCE_ID = '33333333-0000-0000-0000-000000000000';

const unknownEdges = (values: number[], reason: string): ParticleDiameters => ({
	...diameters(values), source: 'lovamap', touchingEdgeCount: null, edgeKnown: false, edgeUnknownReason: reason,
	particles: values.map((diameter) => ({ diameter, touchesEdge: null })),
});

test('a LOVAMAP job without edge information says why, and has no edge checkbox', async () => {
	await show({ getParticleDiameters: jest.fn().mockResolvedValue(unknownEdges(range(110, 30), 'sphere_input')) }, 'lovamap');

	expect(page()).toContain('a list of spheres, so there is no image edge');
	expect(screen.queryByLabelText(/Exclude edge particles/)).toBeNull();
	expect(lastHistogram().series.map((s: { name: string }) => s.name)).toEqual(['This LOVAMAP job']);
	expect(screen.queryByLabelText(/Compare with the/)).toBeNull(); // no source segmentation
});

test('a LOVAMAP job made from a segmentation can draw it, and says that they match', async () => {
	const own = { ...diameters(range(110, 30), range(60, 10)), source: 'lovamap' as const };
	const getParticleDiameters = jest.fn((id: string) => Promise.resolve(id === SOURCE_ID ? diameters(range(110, 30), range(60, 10)) : own));
	await show({ getParticleDiameters }, 'lovamap', SOURCE_ID);

	expect(getParticleDiameters).toHaveBeenCalledTimes(1); // the source only once it is wanted
	await act(async () => { fireEvent.click(screen.getByLabelText(/Compare with the/)); });

	expect(getParticleDiameters).toHaveBeenCalledWith(SOURCE_ID);
	expect(lastHistogram().series.map((s: { name: string }) => s.name)).toEqual(['This LOVAMAP job', 'Source segmentation']);
	expect(page()).toContain('Same particles as the source segmentation: 40 in both');
	expect(page()).toContain('Source segmentation median: 119.5 µm (40 particles)');

	fireEvent.click(screen.getByLabelText(/Exclude edge particles/));
	expect(lastHistogram().series.map((s: { values: number[] }) => s.values.length)).toEqual([30, 30]);

	fireEvent.click(screen.getByLabelText(/Compare with the/));
	expect(lastHistogram().series).toHaveLength(1);
});

test('a LOVAMAP job whose particles differ from its source segmentation says so', async () => {
	const getParticleDiameters = jest.fn((id: string) =>
		Promise.resolve(id === SOURCE_ID ? diameters(range(110, 31)) : { ...diameters(range(110, 30)), source: 'lovamap' as const }));
	await show({ getParticleDiameters }, 'lovamap', SOURCE_ID);

	await act(async () => { fireEvent.click(screen.getByLabelText(/Compare with the/)); });

	expect(page()).toContain('Not the same particles as the source segmentation: 30 here, 31 there.');
});

test('a deleted source segmentation is said to be gone', async () => {
	const getParticleDiameters = jest.fn((id: string) => id === SOURCE_ID
		? Promise.reject({ statusCode: 404, message: 'Job not found' })
		: Promise.resolve({ ...diameters(range(110, 30)), source: 'lovamap' as const }));
	await show({ getParticleDiameters }, 'lovamap', SOURCE_ID);

	await act(async () => { fireEvent.click(screen.getByLabelText(/Compare with the/)); });

	expect(page()).toContain('The source 3D particle segmentation job is no longer available.');
	expect(lastHistogram().series).toHaveLength(1);
});
