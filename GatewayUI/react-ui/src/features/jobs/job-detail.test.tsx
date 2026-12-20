import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import JobDetail from './job-detail';
import { useStore } from '../../app/stores/store';
import { JobDetailed } from '../../app/models/job';
import History from '../../app/helpers/History';

jest.mock('../../app/stores/store', () => ({ useStore: jest.fn() }));
jest.mock('../../app/api/agent', () => ({ __esModule: true, default: {} }));
jest.mock('./job-mesh-viewer', () => () => null);
jest.mock('./job-visualization', () => () => null);
jest.mock('./segmentation-comparison-view', () => () => null);
jest.mock('./job-particle-sizes', () => () => null);
jest.mock('../plotting/comparison-histogram', () => () => null);
jest.mock('./scaffold-group-details-form', () => () => null);

const store = {
	jobStore: new Proxy({} as Record<string, jest.Mock>, {
		get: (target, name: string) => (target[name] ??= jest.fn().mockResolvedValue(null)),
	}),
	scaffoldGroupStore: {},
	userStore: { user: { roles: [] } },
};

const show = async (change: object, outputs = [{ name: 'guid_qc.csv', displayName: 'gel_qc.csv', size: 2000 }]) => {
	(useStore as jest.Mock).mockReturnValue(store);
	store.jobStore.getOutputs.mockResolvedValue(outputs);
	const job = {
		id: '11111111-2222-3333-4444-555555555555', jobType: 'ParticleSegmentation', status: 'Completed', hasResults: true,
		segmentationMethod: 'biomatcha', fileName: 'gel.tif', objectCount: 12, coverage: 0.75, purity: null, warnings: ['Few objects.'],
		segmentationParams: { objectName: 'microgel', diameterUm: '80', dx: '0.5', dz: '2' },
		...change,
	} as unknown as JobDetailed;
	const onDownloadResults = jest.fn().mockResolvedValue(undefined);
	const onBack = jest.fn();
	const onJobChanged = jest.fn();
	await act(async () => {
		render(<JobDetail job={job} onBack={onBack} onJobChanged={onJobChanged} formatDate={() => ''} onDownloadResults={onDownloadResults} />);
	});
	return { onDownloadResults, onBack, onJobChanged };
};
const page = () => document.body.textContent;

test('a completed BioMATCHA job', async () => {
	await show({});
	expect(page()).toContain('Cellpose AI');
	expect(page()).toContain('gel.tif');
	expect(page()).toContain('Few objects.');
	expect(page()).toMatch(/Coverage.*missed.*75%/);
	expect(page()).toMatch(/Purity.*so it is left out\.not calculated: the image is not binarized/);
	expect(page()).toContain('whether touching particles were separated correctly');
	expect(page()).toContain('Diameter (µm): 80');
	expect(page()).toContain('dx = 0.5, dy = 0.5, dz = 2');
	expect(page()).not.toContain('because no objects were found');
});

test('no LOVAMAP run without objects', async () => {
	await show({ objectCount: 0 });
	expect(page()).toContain('Not available, because no objects were found');
});

test('an old Gong job shows twice its radius', async () => {
	await show({ segmentationMethod: 'gong', objectCount: null, segmentationParams: { radiusUm: 40, dx: 1, dy: 1, dz: 2 } });
	expect(page()).toContain('Watershed');
	expect(page()).toContain('Diameter (µm): 80');
	expect(page()).not.toContain('Purity');
});

test('a run that took too long', async () => {
	await show({ status: 'Failed', hasResults: false, errorMessage: '[COMPUTE] timeout: Stopped.' });
	expect(page()).toContain('reached the 1-hour limit');
	expect(page()).toContain('smaller or cropped image');
});

test('other failures do not mention the limit', async () => {
	await show({ status: 'Failed', hasResults: false, errorMessage: '[COMPUTE] out of memory' });
	expect(page()).not.toContain('1-hour limit');
});

test('a job that is being cancelled', async () => {
	await show({ status: 'Running', hasResults: false, cancelRequested: true });
	expect(page()).toContain('Cancelling');
	expect(screen.queryByRole('button', { name: /cancel/i })).not.toBeInTheDocument();
});

test('cancelling a BioMATCHA job stays on the page', async () => {
	const { onBack, onJobChanged } = await show({ status: 'Running', hasResults: false });
	jest.spyOn(window, 'confirm').mockReturnValue(true);
	await act(async () => { fireEvent.click(screen.getByRole('button', { name: /cancel/i })); });
	expect(store.jobStore.cancelJob).toHaveBeenCalled();
	expect(onJobChanged).toHaveBeenCalled();
	expect(onBack).not.toHaveBeenCalled();
});

test.each(['Completed', 'Failed', 'Stopped'])('a %s job shows the version it ran with', async (status) => {
	await show({ status, biomatchaVersion: '0.2.0', biomatchaCodeVersion: 'abc1234' });
	expect(screen.getByText('Cellpose AI 0.2.0')).toHaveAttribute('title', 'Commit abc1234');
});

test('a job without a version does not mention it', async () => {
	store.jobStore.toolVersions = { biomatcha: { modalConfigured: true, version: '0.3.0' } } as any;
	await show({ biomatchaVersion: null, biomatchaCodeVersion: null });
	expect(screen.getByText('Cellpose AI')).not.toHaveAttribute('title');
	expect(page()).not.toContain('0.3.0');
	expect(page()).not.toMatch(/unknown/i);
});

test.each([
	[{}, 'cpsam_v2', 'https://doi.org/10.1101/2025.04.28.651001'],
	[{ jobType: 'Lovamap', segmentationMethod: null }, 'Riley, L., Cheng, P., & Segura, T.', 'https://doi.org/10.1038/s43588-023-00551-x'],
])('the citation of a job %#', async (change, text, url) => {
	await show(change);
	expect(page()).toContain(text);
	expect(screen.getByRole('link', { name: url })).toHaveAttribute('href', url);
	expect(page()).not.toContain('DINOv3'); // only the model of monolayer jobs is built on it
});

test.each([
	['Watershed', { segmentationMethod: 'gong' }],
	['mesh', { jobType: 'MeshProcessing', segmentationMethod: null }],
	['failed', { status: 'Failed', hasResults: false }],
])('no citation for a %s job', async (_, change) => {
	await show(change);
	expect(page()).not.toContain('Citation');
});

test.each([
	['ParticleSegmentation', '3D Particle Segmentation'], ['Lovamap', 'LOVAMAP Analysis'],
	['MeshProcessing', 'Mesh Generation'], ['SomethingNew', 'SomethingNew'],
])('the type %s is shown as %s', async (jobType, title) => {
	await show({ jobType, segmentationMethod: null });
	expect(page()).toContain(`Type${title}`);
});

describe('the order of the rows', () => {
	const labels = () => Array.from(document.querySelectorAll('.grid-cols-12 > .col-span-4')).map((label) => label.textContent);

	test.each([
		['Cellpose AI', { coverage: 0.9 }, ['Inputs', 'Validation', 'Quality', 'Particle sizes', 'Mesh', 'Results', 'LOVAMAP AnalysisBeta', 'Citation']],
		['Watershed', { segmentationMethod: 'gong' }, ['Inputs', 'Validation', 'Particle sizes', 'Mesh', 'Results', 'LOVAMAP AnalysisBeta']],
	])('%s', async (_, change, expected) => {
		URL.createObjectURL = jest.fn(() => 'blob:x');
		URL.revokeObjectURL = jest.fn();
		const info = { voxel_size: {}, dimensions: { x: 1, y: 1, z: 1 }, slices: [{ name: 'a.png', z_index: 1 }], segmented_slices: [{ name: 'b.png', z_index: 1 }] };
		store.jobStore.getPreviewList.mockResolvedValueOnce({ files: ['info.json'] });
		store.jobStore.getPreviewFile.mockResolvedValueOnce({ text: async () => JSON.stringify(info) });
		await show(change);
		const shown = labels();
		expect(shown.slice(shown.indexOf('Inputs'))).toEqual(expected);
	});

	test('a mesh job still has its results first', async () => {
		await show({ jobType: 'MeshProcessing', segmentationMethod: null });
		const shown = labels();
		expect(shown.indexOf('Results')).toBeGreaterThan(-1);
		expect(shown.indexOf('Mesh')).toBeGreaterThan(shown.indexOf('Results'));
	});
});

describe('the results download', () => {
	const OUTPUTS = [
		{ name: 'guid_microgel_lovamap.json', displayName: 'gel_a_very_long_name_that_would_overflow_microgel_lovamap.json', size: 5_000_000 },
		{ name: 'guid_labels.tif', displayName: 'gel_labels.tif', size: 12_000_000 },
		{ name: 'guid_qc.csv', displayName: 'gel_qc.csv', size: 2000 },
		{ name: 'guid_settings_summary.json', displayName: 'gel_settings_summary.json', size: 1000 },
	];

	test('one Download opens the result files, named for what they are, with the main result first', async () => {
		await show({}, OUTPUTS);

		await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Download/ })); });
		const items = screen.getAllByRole('menuitem').map((item) => item.textContent);

		expect(items).toEqual([
			'Segmentation resultsParticles, ready for LOVAMAP (.json)5.0 MB',
			'Labeled imagegel_labels.tif12.0 MB',
			'Quality control metricsgel_qc.csv2 KB',
			'Job settingsgel_settings_summary.json1 KB',
			'Download allAll 4 files in one .zip17.0 MB',
		]);
		expect(page()).not.toContain('All result files');

		store.jobStore.getOutputFile.mockResolvedValueOnce(null);
		await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /Quality control metrics/ })); });
		expect(store.jobStore.getOutputFile).toHaveBeenCalledWith('11111111-2222-3333-4444-555555555555', 'guid_qc.csv');
	});

	test('without objects the labels image is the main result, and is not offered twice', async () => {
		await show({ objectCount: 0 }, OUTPUTS.slice(1));

		await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Download/ })); });
		const items = screen.getAllByRole('menuitem').map((item) => item.textContent);

		expect(items[0]).toBe('Segmentation resultsLabeled image, no particles found (.tif)12.0 MB');
		expect(items.filter((item) => item?.startsWith('Labeled image'))).toHaveLength(0);
	});

	test('a job with one result file has a plain Download button', async () => {
		await show({ segmentationMethod: 'gong' });
		expect(screen.queryByRole('menuitem')).toBeNull();
		expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
	});
});

test('a LOVAMAP job made from a segmentation links to it under its type', async () => {
	const push = jest.spyOn(History, 'push').mockImplementation(() => {});
	await show({ jobType: 'Lovamap', segmentationMethod: null, sourceJobId: 'aaaaaaaa-0000-0000-0000-000000000000' });

	expect(page()).toContain('LOVAMAP AnalysisDerived from a 3D particle segmentation job');
	expect(page()).not.toContain('Derived From');
	fireEvent.click(screen.getByRole('button', { name: '3D particle segmentation job' }));
	expect(push).toHaveBeenCalledWith('/jobs/aaaaaaaa-0000-0000-0000-000000000000');
	push.mockRestore();
});

test.each([
	[{ coverage: 0.9, purity: 0.95 }, /Purity.*left out\.95%/],
	[{ coverage: null, purity: null }, /Purity.*left out\.not available/],
])('purity is a percentage for binarized images, and otherwise says why it is missing (%o)', async (change, expected) => {
	await show(change);
	expect(page()).toMatch(expected);
});
