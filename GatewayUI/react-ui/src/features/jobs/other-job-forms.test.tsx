import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import LovamapJobForm from './lovamap-job-form';
import MeshJobForm from './mesh-job-form';
import { validateLovamapFile } from '../../app/helpers/lovamapFileValidation';
import { JobForList } from '../../app/models/job';

jest.mock('../../app/helpers/lovamapFileValidation', () => ({ validateLovamapFile: jest.fn() }));
jest.mock('./preview3d', () => ({ Preview3D: () => <div>preview</div> }));

const select = async (name: string) => {
	const file = new File(['x'], name);
	await act(async () => {
		fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
	});
	return file;
};
const click = (role: string, name: RegExp) => act(async () => { fireEvent.click(screen.getByRole(role, { name })); });

const showLovamap = (jobs: object[] = []) => {
	const onUploadSubmit = jest.fn().mockResolvedValue(undefined);
	const onSourceSubmit = jest.fn().mockResolvedValue(undefined);
	render(<LovamapJobForm segmentationJobs={jobs as JobForList[]} onUploadSubmit={onUploadSubmit} onSourceSubmit={onSourceSubmit} />);
	return { onUploadSubmit, onSourceSubmit };
};

beforeAll(() => {
	globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as any; // missing in jsdom
	if (!globalThis.crypto?.randomUUID) {
		Object.defineProperty(globalThis, 'crypto', { value: require('crypto').webcrypto, configurable: true });
	}
});

test('LOVAMAP runs on a segmentation job with the chosen options', async () => {
	const { onSourceSubmit } = showLovamap([{ id: '11111111-aaaa', fileName: 'gel.tif', submittedAt: '2026-12-15T00:00:00Z' }]);
	expect(screen.getByText(/gel\.tif/)).toBeInTheDocument();
	await click('checkbox', /Generate mesh/);
	await click('checkbox', /Cluster exterior pores/);
	await click('button', /Submit LOVAMAP job/);
	expect(onSourceSubmit).toHaveBeenCalledWith({ sourceJobId: '11111111-aaaa', generateMesh: false, clusterExteriorPores: true });
});

test('LOVAMAP runs on uploaded coordinates with a voxel size', async () => {
	(validateLovamapFile as jest.Mock).mockResolvedValue({ type: 'dat', valid: true, particleCount: 1200 });
	const { onUploadSubmit } = showLovamap();
	expect(screen.getByRole('radio', { name: /From a segmentation job/ })).toBeDisabled();
	const file = await select('beads.dat');
	expect(screen.getByText(/1,200 particles/)).toBeInTheDocument();
	fireEvent.change(screen.getByLabelText('dx'), { target: { value: '2.5' } });
	await click('button', /Submit LOVAMAP job/);
	expect(onUploadSubmit).toHaveBeenCalledWith(expect.objectContaining({ datFile: file, jsonFile: null, dx: 2.5 }));
});

test('LOVAMAP does not ask for a voxel size with a .json file', async () => {
	(validateLovamapFile as jest.Mock).mockResolvedValue({ type: 'json', valid: true, beadCount: 5, domainSize: [10, 20, 30], voxelSize: 2 });
	const { onUploadSubmit } = showLovamap();
	const file = await select('beads.json');
	expect(screen.getByText(/5 particles · domain 10 x 20 x 30 · voxel size 2/)).toBeInTheDocument();
	expect(screen.queryByLabelText('dx')).not.toBeInTheDocument();
	await click('button', /Submit LOVAMAP job/);
	expect(onUploadSubmit).toHaveBeenCalledWith(expect.objectContaining({ datFile: null, jsonFile: file, dx: undefined }));
});

test('LOVAMAP shows what is wrong with a file', async () => {
	(validateLovamapFile as jest.Mock).mockResolvedValue({ valid: false, error: 'Missing voxel_size.' });
	showLovamap();
	await select('bad.json');
	expect(screen.getByText('Missing voxel_size.')).toBeInTheDocument();
	expect(screen.queryByRole('button', { name: /Submit/ })).not.toBeInTheDocument();
});

test.each([[/Generate meshes/, 'mesh_generation'], [/Unite meshes/, 'unite_meshes']])('a mesh job with %s', async (name, meshWorkflow) => {
	const onSubmit = jest.fn().mockResolvedValue(undefined);
	render(<MeshJobForm onSubmit={onSubmit} />);
	const file = await select('beads.json');
	await click('radio', name);
	await click('button', /Submit mesh job/);
	expect(onSubmit).toHaveBeenCalledWith({ file, meshWorkflow });
});
