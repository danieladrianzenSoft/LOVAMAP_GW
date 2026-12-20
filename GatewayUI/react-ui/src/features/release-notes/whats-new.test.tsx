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
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(async () => {
	(agent.ReleaseNotes.list as jest.Mock).mockResolvedValue({
		data: [
			note('LOVAMAP v0.84.0', 'lovamap', 'feature'), note('Watershed 0.0.15', 'particleSegmentation', 'security'),
			note('Cellpose 0.2.0', 'biomatcha', 'improvement'), note('Platform', 'platform', 'fix'),
		],
	});
	await act(async () => { render(<WhatsNew />); });
});

test('all visible notes are listed newest first, with the kind of each change', () => {
	expect(titles()).toEqual(['LOVAMAP v0.84.0', 'Watershed 0.0.15', 'Cellpose 0.2.0', 'Platform']);
	expect(screen.getByRole('article', { name: 'Watershed 0.0.15' })).toHaveTextContent('Security');
});

test('both segmentation tools are one "Particle segmentation" filter, which can be narrowed to a method', () => {
	click('Particle segmentation');
	expect(titles()).toEqual(['Watershed 0.0.15', 'Cellpose 0.2.0']);

	click('Cellpose AI');
	expect(titles()).toEqual(['Cellpose 0.2.0']);
	expect(screen.getByRole('article', { name: 'Cellpose 0.2.0' })).toHaveTextContent('Particle segmentation · Cellpose AI');
	click('Watershed');
	expect(titles()).toEqual(['Watershed 0.0.15']);
	click('Both methods');
	expect(titles()).toHaveLength(2);

	click('Mesh workflows');
	expect(titles()).toEqual([]);
	expect(screen.getByText(/No release notes for this component yet/)).toBeInTheDocument();
	expect(screen.queryByRole('button', { name: 'Watershed' })).not.toBeInTheDocument();
	click('All');
	expect(titles()).toHaveLength(4);
});

test('the names of the tools themselves are never shown', () => {
	click('Particle segmentation');
	expect(document.body.textContent).not.toMatch(/BioMATCHA|Gong/i);
});

test('the page is a plain link in the navigation, for everyone', () => {
	const learn = NAV_CATEGORIES.find((c) => c.key === 'learn')!;
	expect(learn.requireRole).toBeUndefined();
	expect(learn.items).toContainEqual({ label: "What's new", to: '/whats-new' });
});
