import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SegmentationJobForm from './segmentation-job-form';
import { extractTifMetadata } from '../../app/helpers/tifMetadata';
import { BIOMATCHA_VOXEL_WARNING } from '../../app/helpers/segmentationMethods';

jest.mock('../../app/api/agent', () => ({
	__esModule: true,
	default: { Jobs: { getConfig: () => Promise.resolve({ maxFileSizeMb: 500, biomatchaMaxFileSizeMb: 1073 }) } },
}));
jest.mock('../../app/helpers/tifMetadata', () => ({ extractTifMetadata: jest.fn() }));

const metadata = { dx: 0.5, dy: 0.5, dz: 2, channels: 1, isBinary: false, voxels: 1000 };

beforeAll(() => {
	if (!globalThis.crypto?.getRandomValues) {
		Object.defineProperty(globalThis, 'crypto', { value: require('crypto').webcrypto, configurable: true });
	}
});

const show = async (meta: object = {}, size = 100, props: object = {}) => {
	(extractTifMetadata as jest.Mock).mockResolvedValue({ ...metadata, ...meta });
	const onSubmit = jest.fn().mockResolvedValue(true);
	const { container } = render(<SegmentationJobForm onSubmit={onSubmit} biomatchaAvailable {...props} />);
	const file = new File(['x'], 'gel.tif', { type: 'image/tiff' });
	Object.defineProperty(file, 'size', { value: size });
	await act(async () => {
		fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
	});
	return { onSubmit, file };
};
const choose = (name: RegExp) => fireEvent.click(screen.getByRole('radio', { name }));
const setDiameter = (value: string) =>
	fireEvent.change(screen.getByLabelText(/particle diameter/), { target: { value } });
const submit = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /submit/i })); });

test('Watershed is preselected and sends the diameter', async () => {
	const { onSubmit, file } = await show();
	setDiameter('80');
	expect(screen.getByText('radius 40 µm')).toBeInTheDocument();
	await submit();
	expect(onSubmit).toHaveBeenCalledWith({
		method: 'gong', tifFile: file, fluorescentLabel: 1, diameterUm: 80, resolution: 'normal', dx: 0.5, dy: 0.5, dz: 2,
	});
});

test('Cellpose AI keeps the values, and sends no dy', async () => {
	const { onSubmit, file } = await show();
	setDiameter('80');
	expect(screen.getByLabelText(/^dy/)).toBeInTheDocument();
	choose(/Cellpose AI/);
	expect(screen.queryByLabelText(/^dy/)).not.toBeInTheDocument();
	expect(screen.getByText(/Limit: 5 h per user per month, 1 h per run\. Failed runs also count/)).toBeInTheDocument();
	await submit();
	expect(onSubmit).toHaveBeenCalledWith({
		method: 'biomatcha', submissionId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
		tifFile: file, fluorescentLabel: 1, diameterUm: 80, resolution: 'normal', dx: 0.5, dz: 2,
	});
});

test('the monthly limit and what is left of it are shown', async () => {
	await show({}, 100, { gpuUsage: { usedSeconds: 3600, inFlightSeconds: 600, limitSeconds: 36000, remainingSeconds: 13800, resetsAt: '2027-01-01T00:00:00Z' } });
	expect(screen.getByText(/3 h 50 min left this month, resets/)).toBeInTheDocument();
	choose(/Cellpose AI/);
	expect(screen.getByText(/Limit: 10 h per user per month/)).toBeInTheDocument();
});

test('the form says so if the remaining time is not available', async () => {
	await show({}, 100, { gpuUsage: null });
	expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
});

test('without BioMATCHA on the server there is no choice', async () => {
	await show({}, 100, { biomatchaAvailable: false });
	expect(screen.queryByText('Segmentation method')).not.toBeInTheDocument();
});

test('a repeated submission keeps its ID until something changes or the server refuses it', async () => {
	const { onSubmit } = await show();
	choose(/Cellpose AI/);
	setDiameter('80');
	const idAfterSubmit = async () => {
		await submit();
		return onSubmit.mock.calls[onSubmit.mock.calls.length - 1][0].submissionId;
	};
	const first = await idAfterSubmit();
	expect(await idAfterSubmit()).toBe(first);

	setDiameter('81');
	const changed = await idAfterSubmit();
	expect(changed).not.toBe(first);

	onSubmit.mockResolvedValueOnce(false);
	expect(await idAfterSubmit()).toBe(changed);
	expect(await idAfterSubmit()).not.toBe(changed);
});

test('the button cannot be used twice while sending', async () => {
	const { onSubmit } = await show();
	choose(/Cellpose AI/);
	setDiameter('80');
	let finish: (value: boolean) => void = () => {};
	onSubmit.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
	const button = screen.getByRole('button', { name: /submit/i });
	act(() => { button.click(); button.click(); });
	expect(onSubmit).toHaveBeenCalledTimes(1);
	expect(button).toBeDisabled();
	await act(async () => finish(true));
	expect(button).toBeEnabled();
});

test('the file limit depends on the method', async () => {
	const { onSubmit } = await show({}, 600_000_000);
	await waitFor(() => expect(screen.getByText(/the server limit of/)).toBeInTheDocument());
	choose(/Cellpose AI/);
	expect(screen.queryByText(/the server limit of/)).not.toBeInTheDocument();
	setDiameter('80');
	await submit();
	expect(onSubmit).toHaveBeenCalledTimes(1);
});

test('Cellpose AI does not accept pixels that are not square', async () => {
	const { onSubmit } = await show({ dy: 0.6 });
	setDiameter('80');
	choose(/Cellpose AI/);
	expect(screen.getByText(/needs square pixels/)).toBeInTheDocument();
	await submit();
	expect(onSubmit).not.toHaveBeenCalled();
});

test('a large image gives a warning, but can be submitted', async () => {
	const { onSubmit } = await show({ voxels: BIOMATCHA_VOXEL_WARNING + 1 });
	expect(screen.queryByText(/may not finish/)).not.toBeInTheDocument();
	choose(/Cellpose AI/);
	expect(screen.getByText(/may not finish/)).toBeInTheDocument();
	setDiameter('80');
	await submit();
	expect(onSubmit).toHaveBeenCalledTimes(1);
});

test('the deployed version is shown on Cellpose AI', async () => {
	await show({}, 100, { gongVersion: '0.0.6', biomatchaVersion: '0.2.0' });
	expect(screen.getByRole('radio', { name: /Cellpose AI\s*0\.2\.0/ })).toBeInTheDocument();
	expect(screen.getByRole('radio', { name: /Watershed\s*0\.0\.6/ })).toBeInTheDocument();
});

test.each([null, undefined])('Cellpose AI is offered without a badge if its version is %s', async (biomatchaVersion) => {
	await show({}, 100, { biomatchaVersion });
	expect(screen.getByText('Cellpose AI').parentElement).toHaveTextContent(/^Cellpose AI$/);
	expect(document.body.textContent).not.toMatch(/unknown/i);
});

test('square pixels are explained where dx has to be typed in', async () => {
	await show({ dx: null, dy: null });
	expect(screen.getByText(/does not contain dx and dy\./)).toBeInTheDocument();
	choose(/Cellpose AI/);
	expect(screen.getByText(/does not contain dx\./)).toBeInTheDocument();
	expect(screen.getByText(/requires square pixels, so dy is the same as dx/)).toBeInTheDocument();
});

test('dark particles and high resolution are sent', async () => {
	const { onSubmit } = await show();
	setDiameter('80');
	choose(/^Dark/);
	choose(/^High/);
	await submit();
	expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ fluorescentLabel: 0, resolution: 'high' }));
});

test.each(['', '0', '-5'])('a diameter of "%s" is not submitted, and the form says why', async (value) => {
	const { onSubmit } = await show();
	setDiameter(value);
	await submit();
	expect(onSubmit).not.toHaveBeenCalled();
	expect(screen.getByText(/Please enter the diameter/)).toBeInTheDocument();
});
