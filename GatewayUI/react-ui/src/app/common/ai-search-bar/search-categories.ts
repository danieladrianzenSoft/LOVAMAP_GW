import { Tag } from "../../models/tag";

export type SearchCategory =
	| { key: 'all'; label: 'All' }
	| { key: 'microscopy'; label: 'Microscopy'; isSimulated: false }
	| { key: 'simulated'; label: 'Simulated'; isSimulated: true }
	| { key: 'spheres' | 'ellipsoids' | 'nuggets' | 'rods'; label: string; shapeTagName: string }
	| { key: 'monodisperse' | 'polydisperse'; label: string; dispersityTagName: string };

export const SEARCH_CATEGORIES: SearchCategory[] = [
	{ key: 'all', label: 'All' },
	{ key: 'spheres', label: 'Spheres', shapeTagName: 'spheres' },
	{ key: 'ellipsoids', label: 'Ellipsoids', shapeTagName: 'ellipsoids' },
	{ key: 'nuggets', label: 'Nuggets', shapeTagName: 'nuggets' },
	{ key: 'rods', label: 'Rods', shapeTagName: 'rods' },
	{ key: 'simulated', label: 'Simulated', isSimulated: true },
	{ key: 'microscopy', label: 'Microscopy', isSimulated: false },
	{ key: 'monodisperse', label: 'Monodisperse', dispersityTagName: 'monodisperse' },
	{ key: 'polydisperse', label: 'Polydisperse', dispersityTagName: 'polydisperse' },
];

export const DEFAULT_CATEGORY: SearchCategory = SEARCH_CATEGORIES[0];

export interface CategoryPreFilter {
	isSimulated?: boolean;
	shapeTagName?: string;
	dispersityTagName?: string;
}

export const categoryToPreFilter = (cat: SearchCategory): CategoryPreFilter => {
	if (cat.key === 'all') return {};
	if (cat.key === 'microscopy' || cat.key === 'simulated') {
		return { isSimulated: cat.isSimulated };
	}
	if (cat.key === 'monodisperse' || cat.key === 'polydisperse') {
		return { dispersityTagName: cat.dispersityTagName };
	}
	return { shapeTagName: (cat as { shapeTagName: string }).shapeTagName };
};

/** The category as the search endpoint expects it. */
export const categoryToSearchScope = (cat: SearchCategory) => {
	const { isSimulated, shapeTagName, dispersityTagName } = categoryToPreFilter(cat);
	return {
		isSimulated,
		shapeTagNames: shapeTagName ? [shapeTagName] : undefined,
		dispersityTagNames: dispersityTagName ? [dispersityTagName] : undefined,
	};
};

/** The tag behind a shape or dispersity category. Empty for the other categories. */
export const findCategoryTags = (cat: SearchCategory, tags: Tag[]): Tag[] => {
	const { shapeTagName, dispersityTagName } = categoryToPreFilter(cat);
	const name = shapeTagName ?? dispersityTagName;
	const property = shapeTagName ? 'shape' : 'dispersity';
	const match = name && tags.find(t => t.referenceProperty === property && t.name.toLowerCase() === name);
	return match ? [match] : [];
};
