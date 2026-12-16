import { extractTifMetadata } from './tifMetadata';

/** The header of a 1200 x 1000 image (little endian) with this description. */
const tif = (description: string): File => {
	const text = Buffer.from(`${description}\0`);
	const entries: [tag: number, type: number, count: number, value: number][] = [
		[256, 3, 1, 1200], [257, 4, 1, 1000], [270, 2, text.length, 8 + 2 + 3 * 12 + 4],
	];
	const ifd = Buffer.alloc(2 + entries.length * 12 + 4);
	ifd.writeUInt16LE(entries.length, 0);
	entries.forEach(([tag, type, count, value], i) => {
		ifd.writeUInt16LE(tag, 2 + i * 12);
		ifd.writeUInt16LE(type, 4 + i * 12);
		ifd.writeUInt32LE(count, 6 + i * 12);
		ifd.writeUInt32LE(value, 10 + i * 12);
	});
	const bytes = Buffer.concat([Buffer.from('II*\0\x08\0\0\0', 'latin1'), ifd, text]);
	const at = (start = 0, end = bytes.length) => {
		const part = Uint8Array.from(bytes.subarray(start, end)).buffer;
		return { arrayBuffer: async () => part };
	};
	return { name: 'x.tif', size: bytes.length, slice: at, ...at() } as unknown as File; // jsdom cannot read files
};

beforeAll(() => {
	globalThis.TextDecoder ??= require('util').TextDecoder; // missing in jsdom
});

test.each([
	['an ImageJ stack', 'ImageJ=1.54f\nimages=300\nslices=300\n', 360_000_000],
	['an OME stack', '<OME><Pixels SizeX="1200" SizeY="1000" SizeZ="50" SizeC="1" SizeT="1"/></OME>', 60_000_000],
	['an OME stack saved as time points', '<OME><Pixels SizeZ="1" SizeT="50"/></OME>', 60_000_000],
	['no slice count', 'something else', null],
])('voxels of %s', async (_, description, voxels) => {
	expect((await extractTifMetadata(tif(description))).voxels).toBe(voxels);
});
