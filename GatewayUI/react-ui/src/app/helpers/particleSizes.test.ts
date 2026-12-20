import {
	EXAMPLE_CSV, compareWithSource, parseDiametersCsv, readDiameters, readOptions, readReference, selectDiameters,
} from './particleSizes';
import { ParticleDiameters } from '../models/particleSizes';

test('edge particles are left out unless asked for', () => {
	const diameters = { particles: [{ diameter: 100, touchesEdge: true }, { diameter: 120, touchesEdge: false }] } as ParticleDiameters;
	expect(selectDiameters(diameters, false)).toEqual([120]);
	expect(selectDiameters(diameters, true)).toEqual([100, 120]);
});

describe('reading a CSV of diameters', () => {
	test('the example that users can download is read as 10 diameters', () => {
		const result = parseDiametersCsv(EXAMPLE_CSV);
		expect('diameters' in result && result.diameters).toHaveLength(10);
	});

	test.each([
		['a plain list', '101.5\n99\n\n120\n', [101.5, 99, 120]],
		['a header', 'Diameter (µm)\n101.5\n99', [101.5, 99]],
		['Windows line ends and a BOM', '\uFEFFd\r\n101.5\r\n99\r\n', [101.5, 99]],
		['a named column among several', 'id,area,diameter_um\n1,500,101.5\n2,480,99', [101.5, 99]],
		['semicolons', 'particle;Diameter\n1;101.5\n2;99', [101.5, 99]],
		['tabs', 'n\tdiam\n1\t101.5', [101.5]],
		['quoted values', '"diameter"\n"101.5"', [101.5]],
	])('%s', (_, text, expected) => {
		expect(parseDiametersCsv(text)).toEqual({ diameters: expected });
	});

	test.each([
		['an empty file', '\n\n', 'The file is empty.'],
		['several columns without a name', '1,101.5\n2,99', 'several columns'],
		['several columns, none named diameter', 'id,size\n1,101.5', 'several columns'],
		['a word among the numbers', 'diameter\n101.5\nabc', 'Row 3'],
		['a negative diameter', '101.5\n-2', 'Row 2'],
		['only a header', 'diameter\n', 'no diameters'],
	])('%s gives a message', (_, text, message) => {
		const result = parseDiametersCsv(text);
		expect('error' in result && result.error).toContain(message);
	});
});

describe('unexpected answers from the server', () => {
	test('diameters that are not a list give a message, not a crash', () => {
		for (const answer of [undefined, null, '<!doctype html><html></html>', {}, { particles: 'x' }]) {
			expect(() => readDiameters(answer)).toThrow();
			try { readDiameters(answer); } catch (error) { expect((error as { message: string }).message).toMatch(/unexpected answer/); }
		}
	});

	test('unreadable particles are left out and the counts are filled in', () => {
		const read = readDiameters({ unit: 'um', particles: [{ diameter: 100 }, { diameter: 'x' }, null, { diameter: 120, touchesEdge: true }] });
		expect(read.particles).toEqual([{ diameter: 100, touchesEdge: false }, { diameter: 120, touchesEdge: true }]);
		expect([read.particleCount, read.touchingEdgeCount, read.edgeExcludedCount]).toEqual([2, 1, 0]);
	});

	test('a reference that cannot be read counts as none', () => {
		for (const answer of [undefined, null, '<html>', {}, { diameters: [] }, { diameters: ['x', -1] }]) expect(readReference(answer)).toBeNull();
		expect(readReference({ source: 'monolayer', name: 'layer.tif', diameters: [100, 'x', 120], diameterDefinition: 'nonsense' }))
			.toMatchObject({ source: 'monolayer', name: 'layer.tif', diameters: [100, 120], diameterDefinition: null, monolayerJobId: null });
	});

	test('options keep only items that look right', () => {
		expect(readOptions(undefined)).toEqual([]);
		expect(readOptions('<html>')).toEqual([]);
		expect(readOptions([{ id: 'a' }, null, { name: 'b' }])).toEqual([{ id: 'a' }]);
	});
});

describe('LOVAMAP answers', () => {
	test('unknown edges become null, and answers from before edgeKnown know them', () => {
		const unknown = readDiameters({ source: 'lovamap', edgeKnown: false, edgeUnknownReason: 'sphere_input', touchingEdgeCount: null,
			particles: [{ diameter: 1.86, touchesEdge: null }] });
		expect([unknown.edgeKnown, unknown.edgeUnknownReason, unknown.touchingEdgeCount, unknown.particles[0].touchesEdge])
			.toEqual([false, 'sphere_input', null, null]);
		expect(selectDiameters(unknown, false)).toEqual([1.86]);

		const old = readDiameters({ source: 'gong', particles: [{ diameter: 2, touchesEdge: true }] });
		expect([old.edgeKnown, old.edgeUnknownReason, old.touchingEdgeCount]).toEqual([true, null, 1]);
	});

	test('a LOVAMAP job matches its source if the sorted sizes agree to within rounding', () => {
		expect(compareWithSource([3, 1, 2], [1, 2.01, 3]).matches).toBe(true);
		expect(compareWithSource([1, 2, 3], [1, 2.5, 3])).toEqual({ count: 3, sourceCount: 3, largestDifference: 0.5, matches: false });
		expect(compareWithSource([1, 2], [1, 2, 3])).toEqual({ count: 2, sourceCount: 3, largestDifference: null, matches: false });
	});
});
