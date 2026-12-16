import JobStore, { SubmissionRefused } from './jobStore';
import agent from '../api/agent';
import { BiomatchaJob } from '../models/job';

jest.mock('../api/agent', () => ({ __esModule: true, default: { Jobs: { submitBiomatchaJob: jest.fn(), getToolVersions: jest.fn() } } }));
jest.mock('./store', () => ({ store: {} }));
jest.mock('@microsoft/signalr', () => ({}));

const send = agent.Jobs.submitBiomatchaJob as jest.Mock;
const submitAndCatch = () => new JobStore().submitBiomatchaJob({} as BiomatchaJob).then(() => null, (error: Error) => error);

beforeEach(() => {
	send.mockReset();
	jest.spyOn(console, 'error').mockImplementation(() => {});
});

test('a 202 is not confirmed', async () => {
	send.mockResolvedValue({ statusCode: 202 });
	expect(await new JobStore().submitBiomatchaJob({} as BiomatchaJob)).toEqual({ confirmed: false });
});

test('a used-up quota is refused and tells the reset date', async () => {
	send.mockRejectedValue({ statusCode: 429, message: 'Nothing left.', data: { resetsAt: '2027-01-01T00:00:00Z' } });
	const error = await submitAndCatch();
	expect(error).toBeInstanceOf(SubmissionRefused);
	expect(error!.message).toMatch(/^Nothing left\. Your monthly limit resets on .*1/);
});

test.each([
	['no connection', { isAxiosError: true, status: undefined, message: 'Network Error' }],
	['a page of a proxy', '<html>504</html>'],
	['a gateway error, which may come after sending', { statusCode: 500, message: 'Oops' }],
])('the job may exist after %s', async (_, answer) => {
	send.mockRejectedValue(answer);
	const error = await submitAndCatch();
	expect(error).not.toBeInstanceOf(SubmissionRefused);
	expect(error!.message).toContain('check your job list first');
	expect(send).toHaveBeenCalledTimes(1);
});

describe('tool versions', () => {
	const load = agent.Jobs.getToolVersions as jest.Mock;
	const versions = (biomatcha?: object) => ({ lovamap: 'v1', segmentationWorkflows: '1', particleSegmentation: '1', biomatcha });
	beforeEach(() => { load.mockReset(); });

	test.each([
		['a version', { modalConfigured: true, version: '0.2.0' }],
		['BioMATCHA not set up', { modalConfigured: false, version: null }],
		['an older core without BioMATCHA', undefined],
	])('are asked for once with %s', async (_, biomatcha) => {
		load.mockResolvedValue(versions(biomatcha));
		const jobStore = new JobStore();
		await jobStore.loadToolVersions();
		await jobStore.loadToolVersions();
		expect(load).toHaveBeenCalledTimes(1);
	});

	test.each([
		['null', { modalConfigured: true, version: null }],
		['missing', { modalConfigured: true }],
	])('are asked for again if the BioMATCHA version is %s', async (_, biomatcha) => {
		load.mockResolvedValueOnce(versions(biomatcha)).mockResolvedValueOnce(null)
			.mockResolvedValueOnce(versions({ modalConfigured: true, version: '0.2.0' }));
		const jobStore = new JobStore();
		await Promise.all([jobStore.loadToolVersions(), jobStore.loadToolVersions()]);
		expect(load).toHaveBeenCalledTimes(1);

		await jobStore.loadToolVersions(); // no answer: what is known stays
		expect(jobStore.toolVersions?.biomatcha?.modalConfigured).toBe(true);

		await jobStore.loadToolVersions();
		expect(jobStore.toolVersions?.biomatcha?.version).toBe('0.2.0');
		await jobStore.loadToolVersions();
		expect(load).toHaveBeenCalledTimes(3);
	});
});
