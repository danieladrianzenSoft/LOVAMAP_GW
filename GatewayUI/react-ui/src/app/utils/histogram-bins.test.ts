import { binCounts, binShares, formatMedianDifference, niceStep, quantile, sharedBinEdges, summarize } from './histogram-bins';

test('quantiles interpolate like numpy', () => {
	expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
	expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
	expect(quantile([7], 0.75)).toBe(7);
	expect(summarize([4, 1, 3, 2])).toEqual({ count: 4, median: 2.5, q1: 1.75, q3: 3.25 });
	expect(summarize([])).toBeNull();
});

test('bin widths are rounded to steps that read well', () => {
	expect([0.7, 1.3, 2.2, 4, 7, 5, 0].map(niceStep)).toEqual([1, 2, 2.5, 5, 10, 5, 1]);
});

test('all lists share the same edges, and every value falls into a bin', () => {
	const small = [50, 60, 70, 80];
	const large = [150, 175, 200, 210, 220, 240];
	const edges = sharedBinEdges([small, large]);

	expect(edges[0]).toBeLessThanOrEqual(50);
	expect(edges[edges.length - 1]).toBeGreaterThan(240);
	expect(edges.length - 1).toBeGreaterThanOrEqual(8);
	expect(edges.length - 1).toBeLessThanOrEqual(51);
	for (const list of [small, large]) {
		expect(binCounts(list, edges).reduce((a: number, b: number) => a + b, 0)).toBe(list.length);
		expect(binShares(list, edges).reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(100);
	}
});

test('a single value still gets a bin, and no values give no bins', () => {
	expect(binCounts([100, 100], sharedBinEdges([[100, 100]]))).toEqual([2]);
	expect(sharedBinEdges([[], []])).toEqual([]);
});

test('a value on an edge goes to the bin on its right', () => {
	expect(binShares([0, 5, 10, 15], [0, 10, 20])).toEqual([50, 50]);
	expect(binCounts([0.3, 0.6], [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7])).toEqual([0, 0, 0, 1, 0, 0, 1]);
	expect(binShares([], [0, 10])).toEqual([0]);
});

test('the median difference has a sign', () => {
	expect(formatMedianDifference(105, 100)).toBe('+5%');
	expect(formatMedianDifference(88, 100)).toBe('−12%');
	expect(formatMedianDifference(100.2, 100)).toBe('±0%');
});
