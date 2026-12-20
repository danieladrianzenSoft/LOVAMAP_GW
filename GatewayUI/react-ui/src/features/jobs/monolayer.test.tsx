import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import JobDetail from './job-detail';
import MonolayerJobForm from './monolayer-job-form';
import RunMonolayer from './run-monolayer';
import JobTable, { formatJobType } from './job-table';
import { isMonolayerAvailable, supportsCircles, withFileName } from '../../app/helpers/monolayer';
import { useStore } from '../../app/stores/store';
import { getMonolayerCitation } from '../../app/helpers/citations';
import { extractTifMetadata } from '../../app/helpers/tifMetadata';
import { JobDetailed, JobForList, ToolVersions } from '../../app/models/job';

jest.mock('../../app/helpers/tifMetadata', () => ({ extractTifMetadata: jest.fn() }));
jest.mock('../../app/stores/store', () => ({ useStore: jest.fn() }));
jest.mock('../../app/api/agent', () => ({ __esModule: true, default: { Jobs: { getConfig: () => Promise.resolve(null) } } }));
jest.mock('./job-mesh-viewer', () => () => null);
jest.mock('./job-visualization', () => () => null);
jest.mock('./segmentation-comparison-view', () => () => null);
jest.mock('./segmentation-particle-sizes', () => () => null);
// Plotly does not run here: the histogram says what it would draw
jest.mock('./particle-size-histogram', () => ({ series, unit }: { series: { values: number[] }[]; unit: string }) =>
	`histogram of ${series[0].values.length} in ${unit}`);
jest.mock('./scaffold-group-details-form', () => () => null);

// As for ASA_029_23-02_series1.tif. Written like core does, with 131.0.
const example = (change: object = {}) => JSON.stringify({
	filename: '0b7c1c2e-guid.tif', pixel_size_um: 0.908, pixel_size_source: 'tif_metadata', particle_count: 337,
	edge_particles_excluded: 67, diameters_um: ['131.0'],
	diameter_stats: { mean: 117.0, std: 13.25, median: 118.43, min: 50.18, max: 191.07 },
	diameter_distribution: { d10_um: 107.58, d50_um: 118.43, d90_um: 127.92 }, void_area_fraction: 0.1549, warnings: [],
	parameters_used: { method: 'cellpose', expected_diameter_source: 'cli_argument' }, ...change,
}, null, 2).replace('"131.0"', '131.0');

const previews = ['input.png', 'binary_mask.png', 'segmented.png', 'outlines.png', 'diameter_distribution.png'];
const page = () => document.body.textContent;
let saved: Blob | null;

const show = async (results: string, change: object = {}, files = previews) => {
	const jobStore: Record<string, jest.Mock> = {
		getJobResult: jest.fn().mockResolvedValue({ text: async () => results }),
		getPreviewList: jest.fn().mockResolvedValue({ files }),
		getPreviewFile: jest.fn().mockResolvedValue(new Blob(['x'])),
		getMeshStatus: jest.fn(), cancelJob: jest.fn().mockResolvedValue(null),
	};
	(useStore as jest.Mock).mockReturnValue({ jobStore, scaffoldGroupStore: {}, userStore: { user: { roles: [] } } });
	const job = {
		id: '11111111-2222-3333-4444-555555555555', jobType: 'MonolayerAnalysis', status: 'Completed', hasResults: true,
		fileName: 'my layer.tif', objectCount: 337, warnings: [], segmentationParams: { diameterUm: '116.35', method: 'cellpose' },
		monolayerMethod: 'cellpose', ...change,
	} as unknown as JobDetailed;
	const onBack = jest.fn();
	const onJobChanged = jest.fn();
	await act(async () => {
		render(<MemoryRouter><JobDetail job={job} onBack={onBack} onJobChanged={onJobChanged} formatDate={() => ''} onDownloadResults={jest.fn()} /></MemoryRouter>);
	});
	return { jobStore, onBack, onJobChanged };
};

beforeEach(() => {
	saved = null;
	URL.createObjectURL = jest.fn((blob) => { saved = blob as Blob; return 'blob:x'; });
	URL.revokeObjectURL = jest.fn();
	jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

test('a completed job shows its measurements and images, but nothing 3D', async () => {
	const { jobStore } = await show(example());
	expect(page()).toContain('Monolayer Particle Sizing');
	expect(page()).toContain('my layer.tif');
	expect(page()).not.toContain('guid');
	for (const text of ['Particles measured337', 'image edge67', 'Mean diameter117.0 µm', 'D50 (median)118.4 µm', 'Standard deviation13.3 µm',
		'D10 (10% are smaller)107.6 µm', 'D90 (90% are smaller)127.9 µm']) expect(page()).toContain(text);
	expect(screen.getByAltText('Your input')).toBeInTheDocument();
	expect(screen.getByAltText('Particles found')).toBeInTheDocument();
	expect(page()).toContain('histogram of 1 in µm');
	expect(page()).not.toMatch(/void/i);
	expect(page()).not.toContain('0.155');
	expect(page()).not.toContain('Warnings');
	expect(page()).not.toMatch(/mesh|Run LOVAMAP/i);
	expect(jobStore.getMeshStatus).not.toHaveBeenCalled();
});

test('warnings are shown on completed jobs', async () => {
	await show(example(), { warnings: ['The median is far from the expected diameter.'] });
	expect(page()).toContain('far from the expected diameter');
});

test('no particles is a result, not an error', async () => {
	await show(example({ particle_count: 0, edge_particles_excluded: 0, diameters_um: [], diameter_stats: {}, diameter_distribution: {} }),
		{ objectCount: 0, warnings: ['No particles found.'] }, previews.slice(0, 4));
	expect(page()).toContain('No particles were found in this image.');
	expect(page()).not.toContain('Mean diameter');
	expect(page()).not.toContain('could not be loaded');
	expect(page()).not.toContain('histogram of');
});

test('sizes are in pixels if the pixel size is unknown', async () => {
	await show(example({ pixel_size_source: 'default' }), {
		segmentationParams: {}, warnings: ['Ignored the resolution of 72 dpi.', 'Pixel size unknown, so 1.0 µm/px was used. Set --pixel-size-um.'],
	});
	expect(page()).toContain('in pixels, not µm');
	expect(page()).toContain('72 dpi');
	expect(page()).not.toContain('--pixel-size-um');
	expect(screen.getByRole('link', { name: /with the pixel size/ })).toHaveAttribute('href', '/jobs/new/monolayer');
	expect(page()).toContain('Mean diameter117.0 px');
	expect(page()).not.toContain('117.0 µm');
	expect(page()).toContain('histogram of 1 in px'); // drawn from the data, so the unit is right
});

test('the download only differs in the file name', async () => {
	await show(example());
	fireEvent.click(screen.getByRole('button', { name: /Download results/ }));
	const text = await new Promise((resolve) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result);
		reader.readAsText(saved!);
	});
	expect(text).toBe(example().replace('0b7c1c2e-guid.tif', 'my layer.tif'));
	expect(text).toContain('131.0');
});

test('file names with special characters stay valid JSON', () => {
	const name = 'a "quoted" $& \\ name.tif';
	expect(JSON.parse(withFileName(example(), name)).filename).toBe(name);
});

test('images are only asked for once the job has completed', async () => {
	const { jobStore } = await show('', { status: 'Running', hasResults: false });
	expect(jobStore.getPreviewList).not.toHaveBeenCalled();
	expect(page()).not.toContain('Measurements');
});

test('cancelling stays on the page, because the final status follows', async () => {
	const { onBack, onJobChanged } = await show('', { status: 'Running', hasResults: false });
	jest.spyOn(window, 'confirm').mockReturnValue(true);
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: /cancel/i })); });
	expect(onJobChanged).toHaveBeenCalled();
	expect(onBack).not.toHaveBeenCalled();
});

const renderForm = async (circlesAvailable = false, meta: { dx?: number; dy?: number } = {}) => {
	(extractTifMetadata as jest.Mock).mockResolvedValue({ dx: null, dy: null, channels: 1, ...meta });
	const onSubmit = jest.fn().mockResolvedValue(undefined);
	await act(async () => { render(<MonolayerJobForm onSubmit={onSubmit} circlesAvailable={circlesAvailable} />); });
	expect(page()).toContain('Do not use a slice of a 3D stack');
	const file = new File(['x'], 'layer.tif');
	await act(async () => { fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } }); });
	return { onSubmit, file };
};
const submitButton = () => screen.getByRole('button', { name: /Submit/ });

test.each([['', '', null, null], ['116.35', '0.908', 116.35, 0.908]])('the form sends "%s" and "%s"', async (diameter, pixel, diameterUm, pixelSizeUm) => {
	const { onSubmit, file } = await renderForm();
	fireEvent.change(screen.getByLabelText(/particle diameter/), { target: { value: diameter } });
	fireEvent.change(screen.getByLabelText(/Pixel size/), { target: { value: pixel } });
	await act(async () => { fireEvent.click(submitButton()); });
	expect(onSubmit).toHaveBeenCalledWith({ tifFile: file, method: 'cellpose', diameterUm, pixelSizeUm });
});

test.each([
	['is filled in', { dx: 0.9080001234, dy: 0.9080001234 }, 0.908, 'Read from the file. Please check it.'],
	['is missing', {}, null, 'We found no pixel size in this file'],
	['is a print resolution', { dx: 352.8, dy: 352.8 }, null, 'We found no pixel size in this file'],
	['is not square', { dx: 0.5, dy: 0.6 }, 0.5, 'The pixels of this image are not square'],
])('the pixel size of the file %s', async (_, meta, pixelSizeUm, text) => {
	const { onSubmit } = await renderForm(false, meta);
	expect(screen.getByLabelText(/Pixel size/)).toHaveValue(pixelSizeUm);
	expect(page()).toContain(text);
	expect(page()!.indexOf('Pixel size')).toBeLessThan(page()!.indexOf('Approximate particle diameter'));
	await act(async () => { fireEvent.click(submitButton()); });
	expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ pixelSizeUm }));
});

test('the pixel size of the file can be changed, and does not stay for another file', async () => {
	const { onSubmit } = await renderForm(false, { dx: 0.5, dy: 0.5 });
	fireEvent.change(screen.getByLabelText(/Pixel size/), { target: { value: '0.7' } });
	await act(async () => { fireEvent.click(submitButton()); });
	expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ pixelSizeUm: 0.7 }));

	fireEvent.click(screen.getByRole('button', { name: /Change/ }));
	(extractTifMetadata as jest.Mock).mockResolvedValue({ dx: null, dy: null });
	await act(async () => { fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['y'], 'other.tif')] } }); });
	expect(screen.getByLabelText(/Pixel size/)).toHaveValue(null);
});

test('a size of 0 cannot be submitted', async () => {
	await renderForm();
	fireEvent.change(screen.getByLabelText(/particle diameter/), { target: { value: '0' } });
	expect(submitButton()).toBeDisabled();
});

test('it is only offered if core has it', async () => {
	const versions = (monolayerAnalysis?: string | null) => ({ monolayerAnalysis } as ToolVersions);
	expect([null, versions(), versions(null), versions('0.1.0')].map(isMonolayerAvailable)).toEqual([false, false, false, true]);
	expect(formatJobType('MonolayerAnalysis')).toBe('Monolayer');

	(useStore as jest.Mock).mockReturnValue({ jobStore: { toolVersions: versions(null), loadToolVersions: () => Promise.resolve() } });
	await act(async () => { render(<RunMonolayer />); });
	expect(page()).toContain('not available at the moment');
});

test('the method can be chosen if core supports it', async () => {
	const { onSubmit } = await renderForm(true);
	expect(screen.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).value)).toEqual(['circles', 'cellpose']);
	expect(screen.getByRole('radio', { name: /Hough Circle Finding/ })).toBeChecked();
	expect(page()).toContain('recommended for circle finding');
	await act(async () => { fireEvent.click(submitButton()); });
	expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'circles', diameterUm: null }));

	fireEvent.click(screen.getByRole('radio', { name: /Cellpose AI/ }));
	expect(page()).not.toContain('recommended for circle finding');
	await act(async () => { fireEvent.click(submitButton()); });
	expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'cellpose' }));
});

test('there is no choice without support for circles', async () => {
	await renderForm();
	expect(screen.queryByRole('radio')).not.toBeInTheDocument();
});

test.each([
	['0.2.0', true], ['0.10.0', true], ['1.0.0', true], ['0.1.0', false], ['0.1.10', false],
	['latest', false], ['bc61ec5', false], ['1234567', false], ['', false], [null, false], [undefined, false],
])('version %s supports circles: %s', (version, expected) => {
	expect(supportsCircles(version)).toBe(expected);
});

test.each([['cellpose', 'Cellpose AI'], ['circles', 'Hough Circle Finding'], [undefined, 'Cellpose AI']])('a %s job shows its method', async (monolayerMethod, label) => {
	await show('', { status: 'Running', hasResults: false, monolayerMethod });
	expect(page()).toContain(`Method${label}`);
	expect(page()).toContain('use the same method for all of them');
});

test('the job list shows the method', () => {
	const jobs = [{ id: '1', submittedAt: '2026-12-17T00:00:00Z', status: 'Completed', jobType: 'MonolayerAnalysis', monolayerMethod: 'circles' }] as JobForList[];
	render(<MemoryRouter><JobTable jobs={jobs} isAdmin={false} pagination={null} onPageChange={jest.fn()} /></MemoryRouter>);
	expect(screen.getByText('Hough Circle Finding')).toBeInTheDocument();
});

test.each([[true, 'outlines.png'], [false, 'segmented.png']])('with outlines: %s, the preview is %s', async (hasOutlines, expected) => {
	const { jobStore } = await show(example(), {}, previews.filter((name) => hasOutlines || name !== 'outlines.png'));
	expect(jobStore.getPreviewFile.mock.calls.map(([, name]) => name)).toEqual(['input.png', expected]); // the histogram is drawn from the data
	expect(page()!.includes('Cyan: measured.')).toBe(hasOutlines);
});

test.each([
	['cellpose', 'cli_argument', ['Pachitariu', 'Siméoni'], 'Cellpose 4.2.1.1'],
	['cellpose', 'estimated', ['Pachitariu', 'Siméoni'], 'Cellpose 4.2.1.1'],
	['circles', 'cli_argument', ['Bradski'], 'Hough circle transform in OpenCV 5.1.0'],
	['circles', 'estimated', ['Bradski', 'Pachitariu', 'Siméoni'], 'please also cite'],
])('the citation for %s with the size from %s', async (method, source, authors, text) => {
	await show(example({ parameters_used: { method, expected_diameter_source: source }, void_area_fraction: method === 'circles' ? null : 0.1 }));
	expect(page()).toContain(text);
	expect(getMonolayerCitation({ method, expected_diameter_source: source })!.references.map((r) => r.text.split(',')[0])).toEqual(authors);
});

test('no citation for a method we do not know', () => {
	expect([getMonolayerCitation(undefined), getMonolayerCitation({ method: 'watershed' })]).toEqual([null, null]);
});

test('the images open in full size', async () => {
	await show(example());
	for (const name of ['Your input', 'Particles found']) {
		expect(screen.getByRole('link', { name })).toHaveAttribute('target', '_blank');
	}
	expect((URL.createObjectURL as jest.Mock).mock.calls.map(([blob]) => blob.type)).toEqual(Array(2).fill('image/png'));
});
