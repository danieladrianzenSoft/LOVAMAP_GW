/** A release note from LOVAMAP Core, as the gateway serves it to the current user's role. */
export interface ReleaseNoteChange {
	/** feature, improvement, fix, security, change, deprecation or breaking */
	kind: string;
	text: string;
	audience: 'users' | 'admins';
}

export interface ReleaseNote {
	id: string;
	component: string;
	version: string | null;
	/** yyyy-MM-dd */
	date: string;
	title: string;
	summary: string | null;
	audience: 'users' | 'admins';
	changes: ReleaseNoteChange[];
}

export interface ReleaseNoteAdmin extends ReleaseNote {
	firstSyncedAt: string;
	lastSyncedAt: string;
	removedFromCore: boolean;
	hiddenByAdmin: boolean;
}

export interface ReleaseNoteSyncResult {
	succeeded: boolean;
	added: number;
	updated: number;
	removed: number;
	error: string | null;
}

/** Core's component keys, in the order of the filter on the "What's new" page. */
export const RELEASE_NOTE_COMPONENTS: { key: string; label: string }[] = [
	{ key: 'lovamap', label: 'LOVAMAP' },
	{ key: 'particleSegmentation', label: 'Particle segmentation' },
	{ key: 'biomatcha', label: 'BioMATCHA' },
	{ key: 'monolayerAnalysis', label: 'Monolayer analysis' },
	{ key: 'segmentationWorkflows', label: 'Mesh workflows' },
	{ key: 'platform', label: 'Platform' },
];

export const componentLabel = (key: string) =>
	RELEASE_NOTE_COMPONENTS.find((c) => c.key === key)?.label ?? key;

const KIND_LABELS: Record<string, string> = {
	feature: 'New', improvement: 'Improved', fix: 'Fix', security: 'Security',
	change: 'Changed', deprecation: 'Deprecated', breaking: 'Breaking',
};

export const kindLabel = (kind: string) => KIND_LABELS[kind] ?? kind;

/** "December 15, 2026", without a time zone shifting the day. */
export const formatReleaseDate = (date: string) => {
	const [year, month, day] = date.split('-').map(Number);
	return new Date(year, month - 1, day).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
};
