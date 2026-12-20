import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaPlus, FaSpinner, FaTimes } from 'react-icons/fa';
import toast from 'react-hot-toast';
import { useStore } from '../../app/stores/store';
import { ParticleDiameters, SizeReference, SizeReferenceOption, SizeReferenceToSet } from '../../app/models/particleSizes';
import {
	CSV_HELP, DIAMETER_DEFINITIONS, EXAMPLE_CSV, EXAMPLE_CSV_NAME, MIN_RELIABLE_PARTICLES, SourceMatch, compareWithSource, describeEdgeUnknown,
	describeSizesError, parseDiametersCsv, selectDiameters,
} from '../../app/helpers/particleSizes';
import { MONOLAYER_METHODS } from '../../app/helpers/monolayer';
import { SIZE_COLORS } from '../../app/utils/plot-colors';
import ComparisonHistogram, { HistogramSeries } from '../plotting/comparison-histogram';
import { formatMedianDifference, summarize } from '../../app/utils/histogram-bins';
import { DropArea, FileLine } from './job-form-parts';

const CSV_FILES = { 'text/csv': ['.csv'], 'text/tab-separated-values': ['.tsv'], 'text/plain': ['.txt'] };

const { job: JOB_COLOR, reference: REFERENCE_COLOR, source: SOURCE_COLOR } = SIZE_COLORS;

/** The 3D jobs with a Particle sizes row. A LOVAMAP job may have been made from a segmentation. */
export type SizesJobKind = 'segmentation' | 'lovamap';

const JOB_NAMES: Record<SizesJobKind, string> = { segmentation: 'This segmentation', lovamap: 'This LOVAMAP job' };

const EDGE_HELP = 'Particles that touch the image border may be cut off, so they read too small.';

/**
 * A monolayer has no edge particles to show: its analysis leaves them out. So the two compare 1:1 with
 * the 3D edge particles left out too, unless that leaves none.
 */
const shouldExcludeEdge = (sizes: ParticleDiameters, reference: SizeReference | null) =>
	reference?.source === 'monolayer' && sizes.edgeKnown && sizes.particles.some((p) => p.touchesEdge === false);

type ServerError = { message?: string; errorCode?: string } | null | undefined;

const formatSize = (value: number) => `${value.toFixed(1)} µm`;

const describeOption = (option: SizeReferenceOption): string => {
	const submitted = new Date(option.submittedAt);
	const date = Number.isNaN(submitted.getTime()) ? '' : ` · ${submitted.toLocaleDateString()}`;
	const count = option.objectCount != null ? ` · ${option.objectCount} particles` : '';
	return `${option.fileName ?? option.id.slice(0, 8)}${date}${count}`;
};

const describeReference = (reference: SizeReference): string =>
	reference.source === 'monolayer'
		? `monolayer analysis${reference.method ? `, ${MONOLAYER_METHODS[reference.method]?.label ?? reference.method}` : ''}`
		: 'uploaded file';

const MODES = {
	monolayer: {
		title: 'From a monolayer analysis job',
		description: 'Particles from a 2D image of a single layer, measured here on LOVAMAP.',
	},
	csv: {
		title: 'Upload a CSV file',
		description: 'Sizes measured elsewhere, for example with a microscope tool or taken from a datasheet.',
	},
} as const;

type Mode = keyof typeof MODES;

/** Made here, so it always matches what parseDiametersCsv accepts. */
const downloadExample = () => {
	const url = URL.createObjectURL(new Blob([EXAMPLE_CSV], { type: 'text/csv' }));
	const link = document.createElement('a');
	link.href = url;
	link.download = EXAMPLE_CSV_NAME;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
};

/** A dialog where the user chooses a reference: a monolayer job, or a CSV file. */
const ReferenceModal: React.FC<{
	jobId: string;
	isChange: boolean;
	onSet: (reference: SizeReferenceToSet) => Promise<string | null>;
	onClose: () => void;
}> = ({ jobId, isChange, onSet, onClose }) => {
	const { jobStore } = useStore();
	const [mode, setMode] = useState<Mode>('monolayer');
	const [options, setOptions] = useState<SizeReferenceOption[] | null>(null);
	const [chosen, setChosen] = useState('');
	const [file, setFile] = useState<File | null>(null);
	const [csv, setCsv] = useState<{ fileName: string; diameters: number[] } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [isSaving, setIsSaving] = useState(false);

	useEffect(() => {
		let isGone = false;
		jobStore.getSizeReferenceOptions(jobId).then((found) => {
			if (isGone) return;
			setOptions(found);
			setChosen(found[0]?.id ?? '');
		});
		return () => { isGone = true; };
	}, [jobId, jobStore]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !isSaving) onClose(); };
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [onClose, isSaving]);

	// Read here: only the diameters are sent and kept, not the file
	const readFile = async (chosen: File) => {
		setFile(chosen);
		setCsv(null);
		setError(null);
		const result = parseDiametersCsv(await chosen.text());
		if ('error' in result) setError(result.error);
		else setCsv({ fileName: chosen.name, diameters: result.diameters });
	};

	const clearFile = () => {
		setFile(null);
		setCsv(null);
		setError(null);
	};

	const use = async () => {
		const reference = mode === 'monolayer' ? (chosen ? { monolayerJobId: chosen } : null) : csv;
		if (!reference) return;
		setIsSaving(true);
		const refusal = await onSet(reference);
		setIsSaving(false);
		setError(refusal); // closed by the parent if it worked
	};

	const title = isChange ? 'Change the reference' : 'Add a reference';

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-40"
			onMouseDown={(e) => { if (e.target === e.currentTarget && !isSaving) onClose(); }}
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="size-reference-title"
				className="relative bg-white rounded-lg shadow-xl mx-4 p-6 w-full max-w-lg overflow-y-auto max-h-screen text-sm"
			>
				<div className="flex items-start justify-between gap-4 mb-3">
					<h2 id="size-reference-title" className="text-xl font-bold text-gray-700">{title}</h2>
					<button
						type="button"
						onClick={onClose}
						disabled={isSaving}
						className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700"
						aria-label="Close"
						title="Close"
					>
						<FaTimes size={13} />
					</button>
				</div>

				<p className="text-gray-600">
					A reference is a set of particle sizes measured another way, ideally from the same batch of particles.
					It is drawn over this job's histogram, so you can see at a glance whether the sizes agree.
					If they differ a lot, check the segmentation, for example for merged or missed particles.
				</p>

				<div className="mt-4 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Where the reference comes from">
					{(Object.keys(MODES) as Mode[]).map((value) => (
						<button
							key={value}
							type="button"
							role="radio"
							aria-checked={mode === value}
							onClick={() => { setMode(value); setError(null); }}
							className={`text-left p-3 rounded-lg border ${mode === value ? 'border-gray-800 ring-1 ring-gray-800 bg-gray-50' : 'border-gray-200 hover:border-gray-400'}`}
						>
							<div className="font-medium text-gray-800">{MODES[value].title}</div>
							<div className="mt-1 text-xs text-gray-500">{MODES[value].description}</div>
						</button>
					))}
				</div>

				<div className="mt-4 min-h-[4rem]">
					{mode === 'monolayer' && (
						options === null ? <FaSpinner className="animate-spin text-gray-400" aria-label="Loading" />
							: options.length === 0 ? (
								<p className="text-gray-500">
									You have no completed monolayer analysis jobs.{' '}
									<Link to="/jobs/new/monolayer" className="underline">Measure a monolayer</Link> of the same particles first.
								</p>
							) : (
								<label className="block">
									<span className="block text-xs font-medium text-gray-500 mb-1">Monolayer analysis job</span>
									<select
										className="w-full border border-gray-300 rounded px-2 py-1"
										value={chosen}
										onChange={(e) => setChosen(e.target.value)}
									>
										{options.map((o) => <option key={o.id} value={o.id}>{describeOption(o)}</option>)}
									</select>
								</label>
							)
					)}

					{mode === 'csv' && (
						<div className="space-y-2">
							{file
								? <FileLine file={file} details={[csv && `${csv.diameters.length} ${csv.diameters.length === 1 ? 'diameter' : 'diameters'}`]} onClear={clearFile} disabled={isSaving} />
								: <DropArea accept={CSV_FILES} onFile={readFile}>Drop a .csv file here, or click to select one</DropArea>}
							<p className="text-xs text-gray-500">
								{CSV_HELP}{' '}
								<button type="button" className="text-link-100 underline hover:no-underline" onClick={downloadExample}>
									Download an example
								</button>
							</p>
						</div>
					)}

					{error && <p className="mt-2 text-red-600">{error}</p>}
				</div>

				<div className="mt-5 flex justify-end gap-3">
					<button className="px-4 py-2 text-sm rounded border border-gray-300 text-gray-600 hover:bg-gray-50" onClick={onClose} disabled={isSaving}>
						Cancel
					</button>
					<button
						className="button-primary px-4 py-2 text-sm w-auto mb-0 flex items-center gap-2"
						onClick={use}
						disabled={isSaving || (mode === 'monolayer' ? !chosen : !csv)}
					>
						{isSaving && <FaSpinner className="animate-spin" size={13} />} Use as reference
					</button>
				</div>
			</div>
		</div>
	);
};

/** Whether a LOVAMAP job has the same particles as its source segmentation. They should always be the same. */
const SourceCheck: React.FC<{ match: SourceMatch }> = ({ match }) => (
	match.matches ? (
		<p className="text-xs text-green-700">
			Same particles as the source segmentation: {match.count} in both, with the same sizes (to within 0.01 µm).
		</p>
	) : (
		<p className="text-xs text-amber-700">
			{match.largestDifference === null
				? `Not the same particles as the source segmentation: ${match.count} here, ${match.sourceCount} there.`
				: `The sizes differ from the source segmentation's by up to ${match.largestDifference.toFixed(2)} µm.`}{' '}
			LOVAMAP analyzes the segmentation's particles as they are, so this should not happen. Please report it.
		</p>
	)
);

interface Props {
	jobId: string;
	kind: SizesJobKind;
	/** LOVAMAP only: the segmentation it was made from, which can be drawn too */
	sourceJobId?: string | null;
}

/** The particle sizes of a completed 3D job, with an optional reference drawn over them. */
const JobParticleSizes: React.FC<Props> = ({ jobId, kind, sourceJobId }) => {
	const { jobStore } = useStore();
	const [diameters, setDiameters] = useState<ParticleDiameters | null>(null);
	const [reference, setReference] = useState<SizeReference | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	// All particles by default: in shallow stacks, most or all of them touch the top or bottom
	const [excludeEdge, setExcludeEdge] = useState(false);
	const [isPicking, setIsPicking] = useState(false);
	const closePicker = useCallback(() => setIsPicking(false), []);
	// The source segmentation, loaded the first time it is shown
	const canShowSource = kind === 'lovamap' && !!sourceJobId;
	const [showSource, setShowSource] = useState(false);
	const [source, setSource] = useState<ParticleDiameters | null>(null);
	const [sourceError, setSourceError] = useState<string | null>(null);
	const [isLoadingSource, setIsLoadingSource] = useState(false);

	const toggleSource = async (show: boolean) => {
		setShowSource(show);
		if (!show || source || isLoadingSource || !sourceJobId) return;
		setIsLoadingSource(true);
		setSourceError(null);
		try {
			setSource(await jobStore.getParticleDiameters(sourceJobId));
		} catch (error) {
			const { message, errorCode, statusCode } = (error as ServerError & { statusCode?: number }) ?? {};
			setSourceError(statusCode === 404 && !errorCode
				? 'The source 3D particle segmentation job is no longer available.'
				: describeSizesError(errorCode, message));
		} finally {
			setIsLoadingSource(false);
		}
	};

	const load = useCallback(async () => {
		setLoadError(null);
		try {
			const [sizes, stored] = await Promise.all([
				jobStore.getParticleDiameters(jobId),
				jobStore.getSizeReference(jobId).catch(() => null), // the job's own sizes are still worth showing
			]);
			setDiameters(sizes);
			setReference(stored);
			setExcludeEdge(shouldExcludeEdge(sizes, stored));
		} catch (error) {
			const { message, errorCode } = (error as ServerError) ?? {};
			setLoadError(describeSizesError(errorCode, message));
		} finally {
			setIsLoading(false);
		}
	}, [jobId, jobStore]);

	useEffect(() => { load(); }, [load]);

	const set = async (toSet: SizeReferenceToSet): Promise<string | null> => {
		try {
			const stored = await jobStore.setSizeReference(jobId, toSet);
			setReference(stored);
			if (diameters) setExcludeEdge(shouldExcludeEdge(diameters, stored));
			setIsPicking(false);
			return null;
		} catch (error) {
			const { message, errorCode } = (error as ServerError) ?? {};
			return describeSizesError(errorCode, message);
		}
	};

	const remove = async () => {
		try {
			await jobStore.removeSizeReference(jobId);
			setReference(null);
		} catch (error) {
			toast.error((error as ServerError)?.message ?? 'The reference could not be removed.');
		}
	};

	if (isLoading) return <FaSpinner className="animate-spin text-gray-400" aria-label="Loading" />;
	if (loadError || !diameters) {
		return (
			<div className="text-gray-500">
				<p>{loadError ?? 'The particle sizes could not be loaded.'}</p>
				<button className="button-outline text-sm px-3 py-1 mt-2" onClick={() => { setIsLoading(true); load(); }}>Try again</button>
			</div>
		);
	}
	if (diameters.particles.length === 0) return <p className="text-gray-500">No particles were found.</p>;

	const values = selectDiameters(diameters, !excludeEdge);
	const own = summarize(values);
	const theirs = reference ? summarize(reference.diameters) : null;
	const shownSource = showSource && source ? source : null;
	// The same edge choice for both, so that they differ only if the particles do
	const sourceValues = shownSource ? selectDiameters(shownSource, !excludeEdge) : [];
	const sourceSummary = shownSource ? summarize(sourceValues) : null;
	const sourceMatch = shownSource
		? compareWithSource(diameters.particles.map((p) => p.diameter), shownSource.particles.map((p) => p.diameter))
		: null;
	const series: HistogramSeries[] = [{ name: JOB_NAMES[kind], values, color: JOB_COLOR, style: 'bars' }];
	if (shownSource) series.push({ name: 'Source segmentation', values: sourceValues, color: SOURCE_COLOR, style: 'line' });
	if (reference) series.push({ name: `Reference: ${reference.name}`, values: reference.diameters, color: REFERENCE_COLOR, style: 'line' });

	return (
		<div className="space-y-2">
			{!diameters.edgeKnown && <p className="text-xs text-gray-500">{describeEdgeUnknown(diameters.edgeUnknownReason)}</p>}

			{canShowSource && (
				<div>
					<label className="flex items-center gap-2">
						<input type="checkbox" checked={showSource} onChange={(e) => toggleSource(e.target.checked)} />
						<span>
							Compare with the{' '}
							<Link to={`/jobs/${sourceJobId}`} className="underline">source 3D particle segmentation job</Link>
						</span>
						{isLoadingSource && <FaSpinner className="animate-spin text-gray-400" aria-label="Loading" />}
					</label>
					{showSource && sourceError && <p className="ml-6 text-xs text-gray-500">{sourceError}</p>}
					{sourceMatch && <div className="ml-6"><SourceCheck match={sourceMatch} /></div>}
				</div>
			)}

			{diameters.edgeKnown && (diameters.touchingEdgeCount ?? 0) > 0 && (
				<div>
					<label className="flex items-center gap-2">
						<input type="checkbox" checked={excludeEdge} onChange={(e) => setExcludeEdge(e.target.checked)} />
						<span>Exclude edge particles <span className="text-gray-500">({diameters.touchingEdgeCount} of {diameters.particleCount})</span></span>
					</label>
					<p className="ml-6 text-xs text-gray-500">
						{EDGE_HELP}
						{reference?.source === 'monolayer' && (
							<> The monolayer reference never has them{reference.edgeExcludedCount
								? ` (its analysis left out ${reference.edgeExcludedCount})` : ''}, so exclude them here to compare like with like.</>
						)}
					</p>
				</div>
			)}

			{values.length > 0
				? <ComparisonHistogram series={series} xLabel="Diameter" unit="µm" asShares={!!reference} />
				: <p className="text-gray-500">All particles touch the image edge, so none are left.</p>}

			<div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
				{own && <div><span className="text-gray-500">Median:</span> {formatSize(own.median)} <span className="text-gray-500">({own.count} particles)</span></div>}
				{sourceSummary && (
					<div>
						<span className="text-gray-500">Source segmentation median:</span> {formatSize(sourceSummary.median)}{' '}
						<span className="text-gray-500">({sourceSummary.count} particles)</span>
					</div>
				)}
				{reference && theirs && (
					<div>
						<span className="text-gray-500">Reference median:</span> {formatSize(theirs.median)}{' '}
						<span className="text-gray-500">({theirs.count} particles)</span>
						{own && <> · {JOB_NAMES[kind].toLowerCase()} {formatMedianDifference(own.median, theirs.median)}</>}
					</div>
				)}
			</div>

			{own && own.count < MIN_RELIABLE_PARTICLES && (
				<p className="text-xs text-amber-700">Only {own.count} particles are plotted, so the distribution says little.</p>
			)}

			{reference ? (
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<span className="text-gray-500">Reference:</span>
					{reference.monolayerJobId
						? <Link to={`/jobs/${reference.monolayerJobId}`} className="underline">{reference.name}</Link>
						: <span>{reference.name}</span>}
					<span className="text-gray-500">({describeReference(reference)})</span>
					<button className="text-link-100 hover:underline" onClick={() => setIsPicking(true)}>Change</button>
					<button className="text-link-100 hover:underline" onClick={remove}>Remove</button>
				</div>
			) : (
				<button className="button-outline text-sm px-3 py-1 flex items-center gap-1" onClick={() => setIsPicking(true)}>
					<FaPlus className="w-3 h-3" /> Add reference
				</button>
			)}

			{reference?.source === 'csv' && (
				<p className="text-xs text-gray-500">The uploaded sizes are used as given: the file says nothing about particles at the image edge.</p>
			)}

			{reference?.source === 'monolayer' && reference.diameterDefinition && (
				<p className="text-xs text-gray-500">
					3D diameters are {DIAMETER_DEFINITIONS.equivalentSphere}; the monolayer's are {DIAMETER_DEFINITIONS[reference.diameterDefinition]}.
					Small differences are normal. Squashed or irregular particles differ most.
				</p>
			)}

			{isPicking && <ReferenceModal jobId={jobId} isChange={!!reference} onSet={set} onClose={closePicker} />}
		</div>
	);
};

/** Whatever goes wrong here stays in this section: the rest of the job page keeps working. */
class SizesBoundary extends React.Component<{ children: React.ReactNode }, { hasFailed: boolean }> {
	state = { hasFailed: false };

	static getDerivedStateFromError() {
		return { hasFailed: true };
	}

	componentDidCatch(error: unknown) {
		console.error('The particle sizes failed:', error);
	}

	render() {
		return this.state.hasFailed
			? <p className="text-gray-500">The particle sizes could not be shown. Please reload the page.</p>
			: this.props.children;
	}
}

const SafeJobParticleSizes: React.FC<Props> = (props) => (
	<SizesBoundary><JobParticleSizes {...props} /></SizesBoundary>
);

export default SafeJobParticleSizes;
