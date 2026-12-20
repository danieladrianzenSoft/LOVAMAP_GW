import {
	binShares, describeReliability, formatMedianDifference, isValidJob, isValidLink, niceStep, quantile, readComparison, readList,
	selectDiameters, sharedBinEdges, summarize,
} from './particleComparison';
import { ParticleDiameters } from '../models/particleComparison';

test('quantiles interpolate like numpy', () => {
	expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
	expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
	expect(quantile([7], 0.75)).toBe(7);
	expect(summarize([4, 1, 3, 2])).toEqual({ count: 4, median: 2.5, q1: 1.75, q3: 3.25 });
	expect(summarize([])).toBeNull();
});

test('bin widths are rounded to steps that read well', () => {
	expect(niceStep(0.7)).toBe(1);
	expect(niceStep(1.3)).toBe(2);
	expect(niceStep(2.2)).toBe(2.5);
	expect(niceStep(4)).toBe(5);
	expect(niceStep(7)).toBe(10);
	expect(niceStep(5)).toBe(5);
	expect(niceStep(0)).toBe(1);
});

test('all lists share the same edges, and every value falls into a bin', () => {
	const small = [50, 60, 70, 80];
	const large = [150, 175, 200, 210, 220, 240];
	const edges = sharedBinEdges([small, large]);
	const width = edges[1] - edges[0];

	expect(edges[0]).toBeLessThanOrEqual(50);
	expect(edges[edges.length - 1]).toBeGreaterThan(240);
	expect(edges.length - 1).toBeGreaterThanOrEqual(8);
	expect(edges.length - 1).toBeLessThanOrEqual(51);
	expect([1, 2, 2.5, 5].map((f) => f * 10 ** Math.floor(Math.log10(width)))).toContainEqual(width);
	for (const list of [small, large]) {
		expect(binShares(list, edges).reduce((a, b) => a + b, 0)).toBeCloseTo(100);
	}
});

test('a single value still gets a bin', () => {
	const edges = sharedBinEdges([[100, 100]]);
	expect(edges).toHaveLength(2);
	expect(binShares([100, 100], edges)).toEqual([100]);
	expect(sharedBinEdges([[], []])).toEqual([]);
});

test('shares are percent of the list, and a value on an edge goes to the bin on its right', () => {
	expect(binShares([0, 5, 10, 15], [0, 10, 20])).toEqual([50, 50]);
	expect(binShares([0.3, 0.6], [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7])).toEqual([0, 0, 0, 50, 0, 0, 50]);
	expect(binShares([], [0, 10])).toEqual([0]);
});

test('edge particles are left out unless asked for', () => {
	const diameters = {
		particles: [{ diameter: 100, touchesEdge: true }, { diameter: 120, touchesEdge: false }],
	} as ParticleDiameters;
	expect(selectDiameters(diameters, false)).toEqual([120]);
	expect(selectDiameters(diameters, true)).toEqual([100, 120]);
});

test('the median difference has a sign', () => {
	expect(formatMedianDifference(105, 100)).toBe('+5%');
	expect(formatMedianDifference(88, 100)).toBe('−12%');
	expect(formatMedianDifference(100.2, 100)).toBe('±0%');
});

test('few or no whole particles make the comparison unreliable', () => {
	expect(describeReliability(0, 94, false)).toMatch(/All particles touch an edge/);
	expect(describeReliability(15, 94, false)).toBe('Only 15 whole particles: the comparison is not reliable.');
	expect(describeReliability(15, 15, true)).toBe('Only 15 particles: the comparison is not reliable.');
	expect(describeReliability(0, 0, false)).toBe('No particles were found.');
	expect(describeReliability(40, 94, false)).toBeNull();
});

describe('unexpected answers from the server', () => {
	const job = { id: 'm' };

	test('an answer that is not a comparison gives a message, not a crash', () => {
		for (const answer of [undefined, null, '<!doctype html><html></html>', {}, { series: [] }, { series: [{}] }]) {
			expect(() => readComparison(answer)).toThrow();
			try { readComparison(answer); } catch (error) { expect((error as { message: string }).message).toMatch(/unexpected answer/); }
		}
	});

	test('a series with unreadable diameters gets an error, and the others are kept', () => {
		const comparison = readComparison({
			series: [
				{ job, diameters: { unit: 'um', particles: [{ diameter: 100 }, { diameter: 'x' }, null, { diameter: 120, touchesEdge: true }] } },
				{ job: { id: 's1' }, diameters: { unit: 'um' } },
				{ job: { id: 's2' }, diameters: null, errorCode: 'job_not_completed', errorMessage: 'Not yet' },
				'nonsense',
			],
		});

		expect(comparison.monolayerJobId).toBe('m');
		expect(comparison.series).toHaveLength(3);
		expect(comparison.series[0].diameters!.particles).toEqual([
			{ diameter: 100, touchesEdge: false }, { diameter: 120, touchesEdge: true },
		]);
		expect(comparison.series[0].diameters!.particleCount).toBe(2);
		expect(comparison.series[0].diameters!.touchingEdgeCount).toBe(1);
		expect(comparison.series[1]).toMatchObject({ diameters: null, errorCode: 'unreadable_result' });
		expect(comparison.series[2]).toMatchObject({ diameters: null, errorCode: 'job_not_completed', errorMessage: 'Not yet' });
	});

	test('lists keep only items that look right, and anything else is empty', () => {
		expect(readList(undefined, isValidJob)).toEqual([]);
		expect(readList('<html>', isValidJob)).toEqual([]);
		expect(readList([{ id: 'a' }, null, { name: 'b' }], isValidJob)).toEqual([{ id: 'a' }]);
		expect(readList([{ monolayerJob: { id: 'm' }, segmentationJob: { id: 's' } }, { monolayerJob: { id: 'm' } }], isValidLink))
			.toHaveLength(1);
	});
});
