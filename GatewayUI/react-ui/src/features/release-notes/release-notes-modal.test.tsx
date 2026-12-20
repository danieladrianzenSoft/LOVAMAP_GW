import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { observable, runInAction } from 'mobx';
import ReleaseNotesModal from './release-notes-modal';
import ReleaseNoteStore from '../../app/stores/releaseNoteStore';
import agent from '../../app/api/agent';
import { useStore } from '../../app/stores/store';
import { ReleaseNote } from '../../app/models/releaseNote';

jest.mock('../../app/api/agent', () => ({
	__esModule: true,
	default: { ReleaseNotes: { unseen: jest.fn(), markSeen: jest.fn() } },
}));
jest.mock('../../app/stores/store', () => ({ useStore: jest.fn() }));

const unseen = agent.ReleaseNotes.unseen as jest.Mock;
const markSeen = agent.ReleaseNotes.markSeen as jest.Mock;

const note = (id: string, title: string, change: string): ReleaseNote => ({
	id, component: 'lovamap', version: 'v0.84.0', date: '2026-12-15', title, summary: `Summary of ${title}.`,
	audience: 'users', changes: [{ kind: 'fix', text: change, audience: 'users' }],
});

let releaseNoteStore: ReleaseNoteStore;

const show = async (user: { id: string } | null) => {
	(useStore as jest.Mock).mockReturnValue({ userStore: { user }, releaseNoteStore });
	let result: ReturnType<typeof render>;
	await act(async () => {
		result = render(<MemoryRouter><ReleaseNotesModal /></MemoryRouter>);
	});
	return result!;
};

beforeEach(() => {
	releaseNoteStore = new ReleaseNoteStore();
	unseen.mockReset();
	markSeen.mockReset().mockResolvedValue({});
});

test('unseen notes are shown newest first, grouped by entry, with title, summary and changes', async () => {
	unseen.mockResolvedValue({ data: [note('b', 'LOVAMAP v0.84.0', 'Pores at the edge are kept'), note('a', 'Segmentation 0.2.0', 'Faster uploads')] });
	await show({ id: 'u1' });

	expect(screen.getByRole('dialog', { name: "What's new" })).toBeInTheDocument();
	const entries = screen.getAllByRole('article');
	expect(entries.map((e) => e.getAttribute('aria-label'))).toEqual(['LOVAMAP v0.84.0', 'Segmentation 0.2.0']);
	expect(entries[0]).toHaveTextContent('Summary of LOVAMAP v0.84.0.');
	expect(entries[0]).toHaveTextContent('Pores at the edge are kept');
	expect(entries[0]).toHaveTextContent('Fix');
	expect(entries[0]).not.toHaveTextContent('Faster uploads');
});

test('dismissing marks the notes seen on the server and they are not shown again', async () => {
	unseen.mockResolvedValue({ data: [note('a', 'LOVAMAP v0.84.0', 'A fix')] });
	const { rerender } = await show({ id: 'u1' });

	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Got it' })); });

	expect(markSeen).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	// Opening the app again in this session neither asks again nor shows anything
	await act(async () => { rerender(<MemoryRouter><ReleaseNotesModal /></MemoryRouter>); });
	expect(unseen).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test.each([
	['the close button', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
	['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
	['the link to all release notes', () => fireEvent.click(screen.getByRole('link', { name: 'All release notes' }))],
])('%s also marks them seen', async (_, close) => {
	unseen.mockResolvedValue({ data: [note('a', 'LOVAMAP v0.84.0', 'A fix')] });
	await show({ id: 'u1' });

	await act(async () => { close(); });

	expect(markSeen).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('nothing is shown when there is nothing new', async () => {
	unseen.mockResolvedValue({ data: [] });
	await show({ id: 'u1' });

	expect(unseen).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	expect(markSeen).not.toHaveBeenCalled();
});

test('logged-out visitors get no popup and nothing is asked for', async () => {
	await show(null);

	expect(unseen).not.toHaveBeenCalled();
	expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('if the server cannot be reached, nothing is shown', async () => {
	unseen.mockRejectedValue(new Error('Network Error'));
	await show({ id: 'u1' });

	expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('another user logging in on the same browser gets their own unseen notes', async () => {
	unseen.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [note('a', 'For the second user', 'A fix')] });
	// As in userStore, the user is observable
	const userStore = observable({ user: { id: 'u1' } });
	(useStore as jest.Mock).mockReturnValue({ userStore, releaseNoteStore });
	await act(async () => { render(<MemoryRouter><ReleaseNotesModal /></MemoryRouter>); });
	expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

	await act(async () => { runInAction(() => { userStore.user = { id: 'u2' }; }); });
	expect(unseen).toHaveBeenCalledTimes(2);
	expect(screen.getByRole('dialog')).toHaveTextContent('For the second user');
});
