import { canonicalUrl, pageName, pageTitle, HOME_TITLE } from './pageTitle';

test.each([
	['/', HOME_TITLE],
	['/explore', 'Explore scaffolds · LOVAMAP'],
	['/tutorials/descriptors', 'Tutorials · LOVAMAP'],
	['/jobs/123/visualize', 'My jobs · LOVAMAP'],
	['/whats-new', "What's new · LOVAMAP"],
	['/visualize/42', 'Interact with 3D pores · LOVAMAP'],
	['/explorer', HOME_TITLE],
])('%s is titled %s', (path, title) => {
	expect(pageTitle(pageName(path))).toBe(title);
});

test('canonical addresses are on lovamap.com, without a trailing slash', () => {
	expect(canonicalUrl('/')).toBe('https://lovamap.com/');
	expect(canonicalUrl('/explore/')).toBe('https://lovamap.com/explore');
});
