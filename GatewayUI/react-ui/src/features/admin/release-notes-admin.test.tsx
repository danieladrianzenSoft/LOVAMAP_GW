import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ReleaseNotesAdmin from './release-notes-admin';
import agent from '../../app/api/agent';
import { ReleaseNoteAdmin } from '../../app/models/releaseNote';

jest.mock('../../app/api/agent', () => ({
	__esModule: true,
	default: { ReleaseNotes: { adminList: jest.fn(), setHidden: jest.fn(), sync: jest.fn() } },
}));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));

const note = (id: string, change: Partial<ReleaseNoteAdmin> = {}): ReleaseNoteAdmin => ({
	id, component: 'lovamap', version: null, date: '2026-12-15', title: id, summary: null, audience: 'users', changes: [],
	firstSyncedAt: '2026-12-20T00:00:00Z', lastSyncedAt: '2026-12-20T00:00:00Z', removedFromCore: false, hiddenByAdmin: false, ...change,
});

test('a note can be hidden from everyone, and Core can be asked again at once', async () => {
	(agent.ReleaseNotes.adminList as jest.Mock).mockResolvedValue({ data: [note('a'), note('b', { removedFromCore: true, audience: 'admins' })] });
	(agent.ReleaseNotes.setHidden as jest.Mock).mockResolvedValue({ data: note('a', { hiddenByAdmin: true }) });
	(agent.ReleaseNotes.sync as jest.Mock).mockResolvedValue({ data: { added: 1, updated: 0, removed: 0 } });
	await act(async () => { render(<ReleaseNotesAdmin />); });

	expect(screen.getByRole('heading', { name: 'Release notes' })).toBeInTheDocument();
	expect(screen.getByText('No longer listed by Core')).toBeInTheDocument();
	expect(screen.getByText('Admins only')).toBeInTheDocument();

	const [hideA] = screen.getAllByRole('checkbox', { name: 'Hidden' });
	await act(async () => { fireEvent.click(hideA); });
	expect(agent.ReleaseNotes.setHidden).toHaveBeenCalledWith('a', true);
	expect(screen.getAllByRole('checkbox', { name: 'Hidden' })[0]).toBeChecked();

	await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sync with Core now' })); });
	expect(agent.ReleaseNotes.sync).toHaveBeenCalledTimes(1);
	expect(agent.ReleaseNotes.adminList).toHaveBeenCalledTimes(2);
});
