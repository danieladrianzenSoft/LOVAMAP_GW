import { getSegmentationVersion, isBiomatchaAvailable } from './segmentationMethods';

const versions = (biomatcha?: { modalConfigured: boolean; version?: string | null }) =>
	({ lovamap: null, segmentationWorkflows: null, particleSegmentation: '0.0.6', biomatcha });

test.each(['0.2.0', null, undefined])('with version %s, only modalConfigured decides', (version) => {
	expect(isBiomatchaAvailable(versions({ modalConfigured: true, version }))).toBe(true);
	expect(isBiomatchaAvailable(versions({ modalConfigured: false, version }))).toBe(false);
	expect(getSegmentationVersion(versions({ modalConfigured: true, version }))).toBeNull();
	expect(getSegmentationVersion(versions({ modalConfigured: false, version }))).toBe('0.0.6');
});
