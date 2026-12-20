import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import WhatsNew from './whats-new';
import agent from '../../app/api/agent';
import { ReleaseNote } from '../../app/models/releaseNote';
import { NAV_CATEGORIES } from '../sidebar-main/sidebar-nav-config';

jest.mock('../../app/api/agent', () => ({ __esModule: true, default: { ReleaseNotes: { list: jest.fn() } } }));

const note = (id: string, component: string, kind: string): ReleaseNote => ({
	id, component, version: null, date: '2026-12-15', title: id, summary: null, audience: 'users',
	changes: [{ kind, text: `${id} change`, audience: 'users' }],
});

const titles = () => screen.queryAllByRole('article').map((a) => a.getAttribute('aria-label'));

test('all visible notes are listed newest first and can be filtered by component', async () => {
	(agent.ReleaseNotes.list as jest.Mock).mockResolvedValue({
		data: [note('LOVAMAP v0.84.0', 'lovamap', 'feature'), note('Segmentation 0.0.15', 'particleSegmentation', 'security'), note('Platform', 'platform', 'fix')],
	});
	await act(async () => { render(<WhatsNew />); });

	expect(titles()).toEqual(['LOVAMAP v0.84.0', 'Segmentation 0.0.15', 'Platform']);
	expect(screen.getByRole('article', { name: 'Segmentation 0.0.15' })).toHaveTextContent('Security');

	fireEvent.click(screen.getByRole('button', { name: 'Particle segmentation' }));
	expect(titles()).toEqual(['Segmentation 0.0.15']);
	fireEvent.click(screen.getByRole('button', { name: 'BioMATCHA' }));
	expect(titles()).toEqual([]);
	expect(screen.getByText(/No release notes for this component yet/)).toBeInTheDocument();
	fireEvent.click(screen.getByRole('button', { name: 'All' }));
	expect(titles()).toHaveLength(3);
});

test('the page is a plain link in the navigation, for everyone', () => {
	const learn = NAV_CATEGORIES.find((c) => c.key === 'learn')!;
	expect(learn.requireRole).toBeUndefined();
	expect(learn.items).toContainEqual({ label: "What's new", to: '/whats-new' });
});
