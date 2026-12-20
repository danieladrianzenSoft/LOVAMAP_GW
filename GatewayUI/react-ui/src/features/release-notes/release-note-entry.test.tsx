import React from 'react';
import { render, screen, within } from '@testing-library/react';
import ReleaseNoteEntry from './release-note-entry';
import { ReleaseNote } from '../../app/models/releaseNote';

const note: ReleaseNote = {
	id: 'lovamap-v0.85.0', component: 'lovamap', version: 'v0.85.0', date: '2026-12-17', title: 'LOVAMAP v0.85.0',
	summary: null, audience: 'users',
	changes: [
		{ kind: 'fix', text: 'Edge pores are kept', audience: 'users' },
		{ kind: 'feature', text: 'Pore shapes', audience: 'users' },
		{ kind: 'fix', text: 'Faster export', audience: 'users' },
		{ kind: 'security', text: 'Patched a dependency', audience: 'admins' },
		{ kind: 'somethingNew', text: 'A kind Core added later', audience: 'users' },
	],
};

test('changes are grouped under one heading per kind, what may need action first, fixes last', () => {
	render(<ReleaseNoteEntry note={note} />);

	const groups = screen.getAllByRole('region');
	expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Security', 'New', 'Fixed', 'Other']);
	expect(within(groups[2]).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Edge pores are kept', 'Faster export']);
	expect(groups[0]).toHaveTextContent('Patched a dependency(administrators only)');
	// One heading per kind, not a label per change
	expect(screen.getAllByText('Fixed')).toHaveLength(1);
});
