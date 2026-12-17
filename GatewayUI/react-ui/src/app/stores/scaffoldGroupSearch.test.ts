import agent from '../api/agent';
import ScaffoldGroupStore from './scaffoldGroupStore';
import { SEARCH_CATEGORIES, categoryToSearchScope, findCategoryTags } from '../common/ai-search-bar/search-categories';

jest.mock('../api/agent', () => ({ __esModule: true, default: { ScaffoldGroups: { search: jest.fn() } } }));

const search = agent.ScaffoldGroups.search as jest.Mock;
const group = (id: number, tags: string[], meanSize: number) => ({ id, tags, inputs: { particles: [{ meanSize }] } });
const answer = (data: object) => search.mockResolvedValueOnce({ data });
const category = (key: string) => SEARCH_CATEGORIES.find(c => c.key === key)!;

test('the list below the search bar has only the exact matches, in the order of the gateway', async () => {
	answer({
		scaffoldGroups: [group(2, ['spheres'], 70), group(1, ['spheres'], 68), group(3, ['rods'], 70)],
		selectedTags: [{ id: 1, name: 'spheres', referenceProperty: 'shape' }], selectedParticleSizes: [70],
	});
	const store = new ScaffoldGroupStore();
	await store.searchScaffoldGroups('70 spheres');

	expect(store.searchMatches.map(g => g.id)).toEqual([2, 1]);
	expect(store.searchNotice).toBeNull();
});

test('without an exact match it has the closest, with the notice', async () => {
	answer({ scaffoldGroups: [group(1, [], 68), group(2, [], 40)], selectedTags: [], selectedParticleSizes: [55], notice: 'Closest' });
	const store = new ScaffoldGroupStore();
	await store.searchScaffoldGroups('55');

	expect(store.searchMatches.map(g => g.id)).toEqual([1, 2]);
	expect(store.searchNotice).toBe('Closest');
});

test('a failed search throws', async () => {
	search.mockRejectedValueOnce({ message: 'no' });
	await expect(new ScaffoldGroupStore().searchScaffoldGroups('40 rigid')).rejects.toBeTruthy();
});

test('each category limits the search', () => {
	const tags = [{ id: 1, name: 'spheres', referenceProperty: 'shape' }, { id: 2, name: 'Monodisperse', referenceProperty: 'dispersity' }] as any;

	expect(categoryToSearchScope(category('monodisperse')).dispersityTagNames).toEqual(['monodisperse']);
	expect(categoryToSearchScope(category('spheres')).shapeTagNames).toEqual(['spheres']);
	expect(categoryToSearchScope(category('microscopy')).isSimulated).toBe(false);
	expect(findCategoryTags(category('monodisperse'), tags).map(t => t.id)).toEqual([2]);
	expect(findCategoryTags(category('spheres'), tags).map(t => t.id)).toEqual([1]);
	expect(findCategoryTags(category('simulated'), tags)).toEqual([]);
});
