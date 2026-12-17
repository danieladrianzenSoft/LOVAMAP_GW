import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RunLandingHero from './run-landing-hero';
import SidebarSection from '../sidebar-main/sidebar-section';
import { NAV_CATEGORIES } from '../sidebar-main/sidebar-nav-config';
import { useStore } from '../../app/stores/store';
import { ToolVersions } from '../../app/models/job';

jest.mock('../../app/stores/store', () => ({ useStore: jest.fn() }));

const ALL = ['Measure particle size', 'Segment particles in 3D', 'Analyze pores with LOVAMAP'];
const versions = (change: object) => ({ lovamap: '1', monolayerAnalysis: '0.3.0', biomatcha: { modalConfigured: true }, ...change } as ToolVersions);

test.each([
	['all tools', versions({}), ALL, true],
	['unknown versions', null, ALL, true],
	['no monolayer tool', versions({ monolayerAnalysis: null }), ALL.slice(1), true],
	['no Cellpose', versions({ biomatcha: null }), ALL, false],
])('the steps with %s', (_, toolVersions, steps, mentionsCellpose) => {
	render(<RunLandingHero isLoggedIn={false} onCtaClick={jest.fn()} toolVersions={toolVersions} />);
	expect(steps.map((step) => screen.getByText(step))).toHaveLength(steps.length);
	expect(document.querySelectorAll('ol > li')).toHaveLength(steps.length);
	expect(document.body.textContent!.includes('Cellpose AI')).toBe(mentionsCellpose);
	expect(screen.getByRole('button')).toHaveTextContent('Log in to get started');
});

test('only public repositories are linked', () => {
	render(<RunLandingHero isLoggedIn onCtaClick={jest.fn()} />);
	expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
		'https://github.com/seguralab/lovamap', 'https://github.com/seguralab/3d-particle-segmentation', 'mailto:admin@lovamap.com',
	]);
});

test.each([[true, '/jobs'], [false, '/run']])('logged in: %s, the menu leads to %s', (isLoggedIn, href) => {
	(useStore as jest.Mock).mockReturnValue({ userStore: { isLoggedIn } });
	render(<MemoryRouter initialEntries={['/run']}><SidebarSection category={NAV_CATEGORIES[0]} isExpanded onToggle={jest.fn()} onNavigate={jest.fn()} /></MemoryRouter>);
	const link = screen.getByRole('link', { name: 'Analyze Scaffolds' });
	expect(link).toHaveAttribute('href', href);
	expect(link).toHaveClass('sidebar-tab-sub-selected');
});
