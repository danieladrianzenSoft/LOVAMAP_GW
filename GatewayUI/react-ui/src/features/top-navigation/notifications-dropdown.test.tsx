import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import NotificationsDropdown from './notifications-dropdown';
import ReleaseNoteStore from '../../app/stores/releaseNoteStore';
import agent from '../../app/api/agent';
import History from '../../app/helpers/History';
import { useStore } from '../../app/stores/store';
import { ReleaseNote } from '../../app/models/releaseNote';

jest.mock('../../app/api/agent', () => ({ __esModule: true, default: { ReleaseNotes: { list: jest.fn(), markSeen: jest.fn() } } }));
jest.mock('../../app/stores/store', () => ({ useStore: jest.fn() }));
jest.mock('../../app/helpers/History', () => ({ __esModule: true, default: { push: jest.fn() } }));

const note = (i: number): ReleaseNote => ({
	id: `n${i}`, component: 'biomatcha', version: null, date: '2026-12-15', title: `Note ${i}`, summary: `Summary ${i}`,
	audience: 'users', changes: [],
});

test('the bell lists the latest release notes, without a badge, and leads to "What\'s new"', async () => {
	(agent.ReleaseNotes.list as jest.Mock).mockResolvedValue({ data: [1, 2, 3, 4, 5, 6, 7].map(note) });
	(useStore as jest.Mock).mockReturnValue({ userStore: { user: { id: 'u1' } }, releaseNoteStore: new ReleaseNoteStore() });
	await act(async () => { render(<NotificationsDropdown />); });

	const bell = screen.getByRole('button', { name: 'Notifications' });
	expect(bell).toHaveTextContent('');
	await act(async () => { fireEvent.click(bell); });

	const items = screen.getAllByRole('menuitem');
	// "View all" first, next to the title, then the 5 latest notes
	expect(items.map((i) => i.textContent)).toEqual([
		'View all',
		...[1, 2, 3, 4, 5].map((i) => `Note ${i}Particle segmentation · Cellpose AI · December 15, 2026Summary ${i}`),
	]);
	await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'View all' })); });
	expect(History.push).toHaveBeenCalledWith('/whats-new');
	expect(agent.ReleaseNotes.markSeen).not.toHaveBeenCalled();
});
