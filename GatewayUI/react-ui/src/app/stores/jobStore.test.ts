import JobStore, { SubmissionRefused } from './jobStore';
import agent from '../api/agent';
import { BiomatchaJob } from '../models/job';

jest.mock('../api/agent', () => ({ __esModule: true, default: { Jobs: { submitBiomatchaJob: jest.fn() } } }));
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
