const SITE = 'LOVAMAP';
/** The home page's title: also what search results show for the site. */
export const HOME_TITLE = 'LOVAMAP: analyze packed particle porosity with 3D pores';

/** Page names by path. A path also matches its sub-paths, such as /tutorials/descriptors. */
const PAGES: [string, string][] = [
	['/run', 'Analyze scaffolds'],
	['/segment', 'Particle segmentation'],
	['/jobs', 'My jobs'],
	['/explore', 'Explore scaffolds'],
	['/data', 'Explore data'],
	['/visualize', 'Interact with 3D pores'],
	['/descriptor-calculator', 'Quick calculations'],
	['/download', 'Download data'],
	['/tutorials', 'Tutorials'],
	['/documentation', 'Dev docs'],
	['/publications', 'Publications'],
	['/whats-new', "What's new"],
	['/my-scaffolds', 'My scaffolds'],
	['/settings', 'Settings'],
	['/login', 'Log in'],
	['/register', 'Sign up'],
	['/forgot-password', 'Forgot password'],
	['/reset-password', 'Reset password'],
	['/dashboard', 'Dashboard'],
	['/admin', 'Admin'],
];

export const pageName = (pathname: string): string | null =>
	PAGES.find(([path]) => pathname === path || pathname.startsWith(`${path}/`))?.[1] ?? null;

/** "Explore scaffolds · LOVAMAP" */
export const pageTitle = (name: string | null): string => (name ? `${name} · ${SITE}` : HOME_TITLE);

/** The address search engines should use for a page: always https://lovamap.com, never www, without a query. */
export const canonicalUrl = (pathname: string): string => `https://lovamap.com${pathname === '/' ? '/' : pathname.replace(/\/+$/, '')}`;
