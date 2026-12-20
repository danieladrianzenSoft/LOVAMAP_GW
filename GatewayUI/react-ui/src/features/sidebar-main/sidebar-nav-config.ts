export interface NavItem {
	label: string;
	to: string;
	/** Where the item leads for users who are logged in, if that is another page */
	loggedInTo?: string;
	/** Additional paths that should mark this item as active */
	matchPaths?: string[];
}

export interface NavCategory {
	key: string;
	label: string;
	items: NavItem[];
	/** Only show this category for users with this role */
	requireRole?: string;
}

export const NAV_CATEGORIES: NavCategory[] = [
	{
		key: 'analyze',
		label: 'Analyze',
		items: [
			{ label: 'Analyze Scaffolds', to: '/run', loggedInTo: '/jobs', matchPaths: ['/jobs/*', '/segment'] },
			{ label: 'Calculate', to: '/descriptor-calculator' },
		],
	},
	{
		key: 'explore',
		label: 'Explore',
		items: [
			{ label: 'Interact', to: '/visualize' },
			{ label: 'Explore Scaffolds', to: '/explore' },
			{ label: 'Explore Data', to: '/data' },
			{ label: 'Download Data', to: '/download' },
		],
	},
	{
		key: 'learn',
		label: 'Learn',
		items: [
			{ label: 'Tutorials', to: '/tutorials', matchPaths: ['/tutorials/*'] },
			{ label: 'Dev Docs', to: '/documentation' },
			{ label: 'Publications', to: '/publications' },
			{ label: "What's new", to: '/whats-new' },
		],
	},
	{
		key: 'admin',
		label: 'Admin',
		requireRole: 'administrator',
		items: [
			{ label: 'Dashboard', to: '/dashboard' },
			{ label: 'Content', to: '/admin/content', matchPaths: ['/admin/content/*'] },
			{ label: 'Descriptors', to: '/admin/descriptors' },
			{ label: 'Release notes', to: '/admin/release-notes' },
			{ label: 'Utilities', to: '/admin' },
		],
	},
];
