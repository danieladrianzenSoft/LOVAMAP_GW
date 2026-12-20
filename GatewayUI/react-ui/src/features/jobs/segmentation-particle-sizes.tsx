import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaPlus, FaSpinner } from 'react-icons/fa';
import toast from 'react-hot-toast';
import { useStore } from '../../app/stores/store';
import { ParticleDiameters, SizeReference, SizeReferenceOption, SizeReferenceToSet } from '../../app/models/particleSizes';
import {
	CSV_HELP, DIAMETER_DEFINITIONS, MIN_RELIABLE_PARTICLES, describeSizesError, formatMedianDifference, parseDiametersCsv,
	selectDiameters, summarize,
} from '../../app/helpers/particleSizes';
import { MONOLAYER_METHODS } from '../../app/helpers/monolayer';
import ParticleSizeHistogram, { HistogramSeries } from './particle-size-histogram';

const JOB_COLOR = '#2563EB';
const REFERENCE_COLOR = '#EA580C';

const EDGE_HELP = 'Particles that touch the image border may be cut off, so they read too small.';

/**
 * A monolayer has no edge particles to show: its analysis leaves them out. So the two compare 1:1 with
 * the 3D edge particles left out too, unless that leaves none.
 */
const shouldExcludeEdge = (sizes: ParticleDiameters, reference: SizeReference | null) =>
	reference?.source === 'monolayer' && sizes.particles.some((p) => !p.touchesEdge);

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

/** Where the user chooses a reference: a monolayer job, or a CSV file. */
const ReferencePicker: React.FC<{
	jobId: string;
	onSet: (reference: SizeReferenceToSet) => Promise<string | null>;
	onCancel: () => void;
}> = ({ jobId, onSet, onCancel }) => {
	const { jobStore } = useStore();
	const [from, setFrom] = useState<'monolayer' | 'csv'>('monolayer');
	const [options, setOptions] = useState<SizeReferenceOption[] | null>(null);
	const [chosen, setChosen] = useState('');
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

	const readFile = async (file: File | undefined) => {
		setCsv(null);
		setError(null);
		if (!file) return;
		const result = parseDiametersCsv(await file.text());
		if ('error' in result) setError(result.error);
		else setCsv({ fileName: file.name, diameters: result.diameters });
	};

	const use = async () => {
		const reference = from === 'monolayer' ? (chosen ? { monolayerJobId: chosen } : null) : csv;
		if (!reference) return;
		setIsSaving(true);
		setError(await onSet(reference));
		setIsSaving(false);
	};

	const tab = (value: 'monolayer' | 'csv', label: string) => (
		<button
			type="button"
			className={`px-3 py-1 text-sm rounded ${from === value ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
			onClick={() => { setFrom(value); setError(null); }}
			aria-pressed={from === value}
		>
			{label}
		</button>
	);

	return (
		<div className="mt-3 p-3 border border-gray-200 rounded-lg space-y-3" role="group" aria-label="Add a reference">
			<div className="flex flex-wrap gap-2">
				{tab('monolayer', 'From monolayer analysis job')}
				{tab('csv', 'Upload CSV')}
			</div>

			{from === 'monolayer' && (
				options === null ? <FaSpinner className="animate-spin text-gray-400" aria-label="Loading" />
					: options.length === 0 ? (
						<p className="text-gray-500">
							You have no completed monolayer analysis jobs.{' '}
							<Link to="/jobs/new/monolayer" className="underline">Measure a monolayer</Link> of the same particles first.
						</p>
					) : (
						<select
							aria-label="Monolayer analysis job"
							className="border border-gray-300 rounded px-2 py-1 text-sm max-w-full"
							value={chosen}
							onChange={(e) => setChosen(e.target.value)}
						>
							{options.map((o) => <option key={o.id} value={o.id}>{describeOption(o)}</option>)}
						</select>
					)
			)}

			{from === 'csv' && (
				<div>
					<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" aria-label="CSV file" className="text-sm"
						onChange={(e) => readFile(e.target.files?.[0])} />
					<p className="mt-1 text-xs text-gray-500">{CSV_HELP}</p>
					{csv && <p className="mt-1 text-sm text-gray-700">{csv.diameters.length} diameters read from {csv.fileName}.</p>}
				</div>
			)}

			{error && <p className="text-sm text-red-600">{error}</p>}

			<div className="flex gap-2">
				<button
					className="button-primary text-sm px-3 py-1 flex items-center gap-1"
					onClick={use}
					disabled={isSaving || (from === 'monolayer' ? !chosen : !csv)}
				>
					{isSaving && <FaSpinner className="animate-spin w-3 h-3" />} Use as reference
				</button>
				<button className="button-outline text-sm px-3 py-1" onClick={onCancel} disabled={isSaving}>Cancel</button>
			</div>
		</div>
	);
};

/** The particle sizes of a completed 3D segmentation, with an optional reference drawn over them. */
const SegmentationParticleSizes: React.FC<{ jobId: string }> = ({ jobId }) => {
	const { jobStore } = useStore();
	const [diameters, setDiameters] = useState<ParticleDiameters | null>(null);
	const [reference, setReference] = useState<SizeReference | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	// All particles by default: in shallow stacks, most or all of them touch the top or bottom
	const [excludeEdge, setExcludeEdge] = useState(false);
	const [isPicking, setIsPicking] = useState(false);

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
	const series: HistogramSeries[] = [{ name: 'This segmentation', values, color: JOB_COLOR, style: 'bars' }];
	if (reference) series.push({ name: `Reference: ${reference.name}`, values: reference.diameters, color: REFERENCE_COLOR, style: 'line' });

	return (
		<div className="space-y-2">
			{diameters.touchingEdgeCount > 0 && (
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
				? <ParticleSizeHistogram series={series} unit="µm" asShares={!!reference} />
				: <p className="text-gray-500">All particles touch the image edge, so none are left.</p>}

			<div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
				{own && <div><span className="text-gray-500">Median:</span> {formatSize(own.median)} <span className="text-gray-500">({own.count} particles)</span></div>}
				{reference && theirs && (
					<div>
						<span className="text-gray-500">Reference median:</span> {formatSize(theirs.median)}{' '}
						<span className="text-gray-500">({theirs.count} particles)</span>
						{own && <> · this segmentation {formatMedianDifference(own.median, theirs.median)}</>}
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
					{!isPicking && (
						<>
							<button className="text-link-100 hover:underline" onClick={() => setIsPicking(true)}>Change</button>
							<button className="text-link-100 hover:underline" onClick={remove}>Remove</button>
						</>
					)}
				</div>
			) : !isPicking && (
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

			{isPicking && <ReferencePicker jobId={jobId} onSet={set} onCancel={() => setIsPicking(false)} />}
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

const SafeSegmentationParticleSizes: React.FC<{ jobId: string }> = ({ jobId }) => (
	<SizesBoundary><SegmentationParticleSizes jobId={jobId} /></SizesBoundary>
);

export default SafeSegmentationParticleSizes;
