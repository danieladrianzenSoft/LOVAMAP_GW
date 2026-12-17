import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SegmentationComparisonView from './segmentation-comparison-view';
import { PreviewInfo } from '../../app/models/job';

const slices = (prefix: string) => [25, 50, 75].map((depth) => ({ name: `${prefix}_${depth}.png`, z_index: depth }));
const info = { dimensions: { x: 10, y: 10, z: 100 }, slices: slices('input'), segmented_slices: slices('segmented') } as unknown as PreviewInfo;
const urls = Object.fromEntries([...slices('input'), ...slices('segmented')].map(({ name }) => [name, `blob:${name}`]));
const links = () => screen.getAllByRole('link').map((link) => link.getAttribute('href'));

test('both images of the chosen slice open in full size', () => {
	render(<SegmentationComparisonView previewInfo={info} previewUrlMap={urls} />);
	expect(links()).toEqual(['blob:input_50.png', 'blob:segmented_50.png']);
	screen.getAllByRole('link').forEach((link) => expect(link).toHaveAttribute('target', '_blank'));

	fireEvent.click(screen.getByRole('button', { name: '75% depth' }));
	expect(links()).toEqual(['blob:input_75.png', 'blob:segmented_75.png']);
});

test('an image that could not be loaded is no link', () => {
	render(<SegmentationComparisonView previewInfo={info} previewUrlMap={{ 'input_50.png': 'blob:input_50.png' }} />);
	expect(links()).toEqual(['blob:input_50.png']);
	expect(screen.getByText('Not available')).toBeInTheDocument();
});
