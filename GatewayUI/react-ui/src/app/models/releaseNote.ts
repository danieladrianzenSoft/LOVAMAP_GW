import { SEGMENTATION_METHODS } from '../helpers/segmentationMethods';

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

const SEGMENTATION = 'Particle segmentation';

/**
 * Core's component keys and what users see. The two segmentation tools are one "Particle segmentation",
 * told apart by the method's name on the segmentation form (never by the tool's own name).
 */
export const RELEASE_NOTE_COMPONENTS: { key: string; label: string; method?: string }[] = [
	{ key: 'lovamap', label: 'LOVAMAP' },
	{ key: 'particleSegmentation', label: `${SEGMENTATION} · ${SEGMENTATION_METHODS.gong.label}`, method: SEGMENTATION_METHODS.gong.label },
	{ key: 'biomatcha', label: `${SEGMENTATION} · ${SEGMENTATION_METHODS.biomatcha.label}`, method: SEGMENTATION_METHODS.biomatcha.label },
	{ key: 'monolayerAnalysis', label: 'Monolayer analysis' },
	{ key: 'segmentationWorkflows', label: 'Mesh workflows' },
	{ key: 'platform', label: 'Platform' },
];

/** The filters of the "What's new" page. "Particle segmentation" shows both methods and can be narrowed to one. */
export const RELEASE_NOTE_FILTERS: { label: string; components: { key: string; method?: string }[] }[] = [
	{ label: 'LOVAMAP', components: [{ key: 'lovamap' }] },
	{ label: SEGMENTATION, components: RELEASE_NOTE_COMPONENTS.filter((c) => c.method) },
	{ label: 'Monolayer analysis', components: [{ key: 'monolayerAnalysis' }] },
	{ label: 'Mesh workflows', components: [{ key: 'segmentationWorkflows' }] },
	{ label: 'Platform', components: [{ key: 'platform' }] },
];

export const componentLabel = (key: string) =>
	RELEASE_NOTE_COMPONENTS.find((c) => c.key === key)?.label ?? key;

/** The kinds of change in the order they are listed: what may need action first, fixes last. */
const KINDS: { kind: string; label: string }[] = [
	{ kind: 'breaking', label: 'Breaking changes' },
	{ kind: 'security', label: 'Security' },
	{ kind: 'feature', label: 'New' },
	{ kind: 'improvement', label: 'Improved' },
	{ kind: 'change', label: 'Changed' },
	{ kind: 'deprecation', label: 'Deprecated' },
	{ kind: 'fix', label: 'Fixed' },
];

export const kindLabel = (kind: string) => KINDS.find((k) => k.kind === kind)?.label ?? 'Other';

/** The changes grouped by kind, in the order above. A kind Core adds later is listed last, as "Other". */
export const groupChanges = (changes: ReleaseNoteChange[]): { kind: string; label: string; changes: ReleaseNoteChange[] }[] => {
	const order = (kind: string) => { const i = KINDS.findIndex((k) => k.kind === kind); return i < 0 ? KINDS.length : i; };
	const groups = new Map<string, ReleaseNoteChange[]>();
	for (const change of changes) {
		const key = order(change.kind) < KINDS.length ? change.kind : 'other';
		groups.set(key, [...(groups.get(key) ?? []), change]);
	}
	return Array.from(groups, ([kind, list]) => ({ kind, label: kindLabel(kind), changes: list }))
		.sort((a, b) => order(a.kind) - order(b.kind));
};

/** "December 15, 2026", without a time zone shifting the day. */
export const formatReleaseDate = (date: string) => {
	const [year, month, day] = date.split('-').map(Number);
	return new Date(year, month - 1, day).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
};
