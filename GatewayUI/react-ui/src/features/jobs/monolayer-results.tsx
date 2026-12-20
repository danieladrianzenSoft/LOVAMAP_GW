import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaDownload, FaSpinner } from 'react-icons/fa';
import { useStore } from '../../app/stores/store';
import { JobDetailed } from '../../app/models/job';
import { MonolayerResults as Results, withFileName } from '../../app/helpers/monolayer';
import { getMonolayerCitation } from '../../app/helpers/citations';
import CitationText from './citation-text';
import FullSizeImage, { createPngUrl } from './full-size-image';
import ComparisonHistogram from '../plotting/comparison-histogram';
import { SIZE_COLORS } from '../../app/utils/plot-colors';
import { getResultFileName } from '../../app/helpers/segmentationMethods';

const INPUT = 'input.png';
const OUTLINES = 'outlines.png';
const SEGMENTED = 'segmented.png'; // for jobs from before there were outlines

interface Props {
	job: JobDetailed; // completed
	saveBlob: (blob: Blob, fileName: string) => void;
}

const Section: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
	<div className="grid grid-cols-12 gap-3 py-2 border-b border-gray-100">
		<div className="col-span-12 md:col-span-3 text-sm text-gray-500">{label}</div>
		<div className="col-span-12 md:col-span-9 min-w-0 text-sm text-gray-800">{children}</div>
	</div>
);

/** The measurements and images of a completed monolayer job. */
const MonolayerResults: React.FC<Props> = ({ job, saveBlob }) => {
	const { jobStore } = useStore();
	const [resultsText, setResultsText] = useState<string | null>(null);
	const [results, setResults] = useState<Results | null>(null);
	const [images, setImages] = useState<Record<string, string>>({});
	const [isLoadingResults, setIsLoadingResults] = useState(true);
	const [isLoadingImages, setIsLoadingImages] = useState(true);

	useEffect(() => {
		let isGone = false;
		const urls: string[] = [];

		const loadResults = async () => {
			try {
				const text = await (await jobStore.getJobResult(job.id))?.text();
				if (isGone || !text) return;
				setResults(JSON.parse(text));
				setResultsText(text);
			} catch (error) {
				console.error('Error reading the results:', error);
			} finally {
				if (!isGone) setIsLoadingResults(false);
			}
		};

		const loadImages = async () => {
			const files = (await jobStore.getPreviewList(job.id))?.files ?? [];
			const wanted = [INPUT, files.includes(OUTLINES) ? OUTLINES : SEGMENTED].filter((name) => files.includes(name));
			const blobs = await Promise.all(wanted.map((name) => jobStore.getPreviewFile(job.id, name)));
			if (isGone) return;
			const loaded: Record<string, string> = {};
			blobs.forEach((blob, i) => {
				if (!blob) return;
				urls.push(loaded[wanted[i]] = createPngUrl(blob));
			});
			setImages(loaded);
			setIsLoadingImages(false);
		};

		loadResults();
		loadImages();
		return () => {
			isGone = true;
			urls.forEach((url) => URL.revokeObjectURL(url));
		};
	}, [job.id, jobStore]);

	const count = results?.particle_count ?? job.objectCount;
	const isPixelSizeUnknown = results?.pixel_size_source === 'default';
	// Core's own warning about this mentions a command-line option, so ours replaces it
	const warnings = (job.warnings ?? results?.warnings ?? [])
		.filter((warning) => !(isPixelSizeUnknown && warning.startsWith('Pixel size unknown')));
	const unit = isPixelSizeUnknown ? 'px' : 'µm';
	const size = (value?: number) => (value == null ? '—' : `${value.toFixed(1)} ${unit}`);

	const found = images[OUTLINES] ?? images[SEGMENTED];
	// Numbers in results.json, but be careful: an unexpected value must not break the page
	const diameters = Array.isArray(results?.diameters_um)
		? results!.diameters_um.map(Number).filter((d) => Number.isFinite(d) && d > 0) : [];
	const citation = getMonolayerCitation(results?.parameters_used);

	const sizes: [string, string][] = results && count ? [
		['Mean diameter', size(results.diameter_stats.mean)],
		['Standard deviation', size(results.diameter_stats.std)],
		['D10 (10% are smaller)', size(results.diameter_distribution.d10_um)],
		['D50 (median)', size(results.diameter_stats.median)],
		['D90 (90% are smaller)', size(results.diameter_distribution.d90_um)],
	] : [];
	const measurements: [string, string][] = results ? [
		['Particles measured', `${count}`],
		['Left out at the image edge', `${results.edge_particles_excluded}`],
		...sizes,
	] : [];

	return (
		<>
			{(warnings.length > 0 || isPixelSizeUnknown) && (
				<Section label="Warnings">
					<ul className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-700 space-y-1">
						{isPixelSizeUnknown && (
							<li>
								The pixel size of this image is unknown, so the sizes below are in pixels, not µm.{' '}
								<Link to="/jobs/new/monolayer" className="underline">Submit it again with the pixel size</Link> to get µm.
							</li>
						)}
						{warnings.map((warning) => <li key={warning}>{warning}</li>)}
					</ul>
				</Section>
			)}

			<Section label="Measurements">
				{isLoadingResults && <FaSpinner className="animate-spin text-gray-400" aria-label="Loading" />}
				{!isLoadingResults && !results && <p className="text-gray-500">The results could not be loaded. Please reload the page.</p>}
				{count === 0 && <p className="mb-2">No particles were found in this image.</p>}
				{results && (
					<>
						<dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
							{measurements.map(([label, value]) => (
								<div key={label}>
									<dt className="text-xs text-gray-500">{label}</dt>
									<dd>{value}</dd>
								</div>
							))}
						</dl>
						<button
							className="button-outline text-sm px-3 py-1 flex items-center gap-1 mt-4"
							onClick={() => saveBlob(
								new Blob([job.fileName ? withFileName(resultsText!, job.fileName) : resultsText!], { type: 'application/json' }),
								getResultFileName(job.id, job.fileName, 'json'))}
						>
							<FaDownload className="w-3 h-3" /> Download results (.json)
						</button>
					</>
				)}
			</Section>

			<Section label="Segmentation">
				{isLoadingImages && <FaSpinner className="animate-spin text-gray-400" aria-label="Loading" />}
				{!isLoadingImages && !images[INPUT] && !found && <p className="text-gray-500">The images could not be loaded.</p>}
				<div className="grid gap-4 md:grid-cols-2">
					{images[INPUT] && <FullSizeImage src={images[INPUT]} alt="Your input" />}
					{found && <FullSizeImage src={found} alt="Particles found" />}
				</div>
				{images[OUTLINES] && (
					<p className="mt-2 text-xs text-gray-700">
						Cyan: measured. Orange: found but left out, for example because the image edge cuts it off. No outline: not found.
					</p>
				)}
				{found && (
					<p className="mt-2 text-xs text-gray-500">
						Check that the particles were recognized correctly. The measurements are only as good as this segmentation.
					</p>
				)}
			</Section>

			{diameters.length > 0 && (
				<Section label="Distribution">
					<div className="max-w-2xl">
						<ComparisonHistogram xLabel="Diameter" series={[{ name: 'Particles', values: diameters, color: SIZE_COLORS.job, style: 'bars' }]} unit={isPixelSizeUnknown ? 'px' : 'µm'} />
					</div>
				</Section>
			)}

			{citation && (
				<Section label="Citation">
					<CitationText citation={citation} />
				</Section>
			)}
		</>
	);
};

export default MonolayerResults;
