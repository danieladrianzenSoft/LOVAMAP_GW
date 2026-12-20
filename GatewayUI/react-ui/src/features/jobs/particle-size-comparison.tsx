import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Plot from 'react-plotly.js';
import { FaSpinner, FaTimes } from 'react-icons/fa';
import toast from 'react-hot-toast';
import PlotlyLoader from '../../app/helpers/PlotlyLoader';
import { useStore } from '../../app/stores/store';
import { JobDetailed } from '../../app/models/job';
import { ParticleComparison, ParticleComparisonLink, ParticleSeries } from '../../app/models/particleComparison';
import {
	DIAMETER_DEFINITIONS, MIN_RELIABLE_PARTICLES, SizeSummary, binShares, describeReliability, describeSeriesError, describeSeriesKind,
	describeSeriesName, formatMedianDifference, selectDiameters, sharedBinEdges, summarize,
} from '../../app/helpers/particleComparison';
import { SEGMENTATION_METHODS } from '../../app/helpers/segmentationMethods';
import TextTooltip from '../../app/common/tooltip/tooltip';
import FullSizeImage from './full-size-image';

/** The monolayer is the reference: grey bars. Each 3D segmentation is a line in its own color. */
const MONOLAYER_COLOR = 'rgba(107, 114, 128, 0.35)';
const MONOLAYER_LINE = 'rgb(107, 114, 128)';
const SERIES_COLORS = ['#2563EB', '#EA580C', '#9333EA', '#059669', '#DB2777', '#CA8A04'];

const EDGE_HELP =
	'Particles that reach a side of the 3D image may be cut off, and then read too small. Leaving them out is not exact ' +
	'either, because large particles touch an edge more often.';

const errorMessageOf = (error: unknown): string | null =>
	(error as { message?: string } | null)?.message ?? null;

const formatSize = (value: number) => `${value.toFixed(1)} µm`;

const describeCandidate = (job: JobDetailed): string => {
	const method = SEGMENTATION_METHODS[job.segmentationMethod ?? 'gong']?.label ?? 'Segmentation';
	const submitted = new Date(job.submittedAt);
	const date = Number.isNaN(submitted.getTime()) ? '' : ` · ${submitted.toLocaleDateString()}`;
	const status = !job.status || job.status === 'Completed' ? '' : ` (${job.status.toLowerCase()})`;
	return `${job.fileName ?? job.id.slice(0, 8)} · ${method}${date}${status}`;
};

/** A series as it is drawn: which particles are plotted, and what they give. */
interface Plotted {
	series: ParticleSeries;
	values: number[];
	summary: SizeSummary | null;
	color: string;
	isMonolayer: boolean;
}

interface Props {
	job: JobDetailed; // a completed monolayer job
	/** The monolayer's outlines, so that the user can judge the segmentation next to the sizes. */
	outlinesUrl?: string | null;
	warnings?: string[];
}

/**
 * Compares the particle sizes of this monolayer with those of 3D segmentations of the same particles,
 * drawn from the diameters themselves, so that any number of jobs can be overlaid.
 */
const ParticleSizeComparison: React.FC<Props> = ({ job, outlinesUrl, warnings = [] }) => {
	const { jobStore } = useStore();
	const [comparison, setComparison] = useState<ParticleComparison | null>(null);
	const [candidates, setCandidates] = useState<JobDetailed[]>([]);
	const [chosen, setChosen] = useState('');
	const [includeEdge, setIncludeEdge] = useState(false);
	const [isLoading, setIsLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isBusy, setIsBusy] = useState(false);

	const load = useCallback(async () => {
		setLoadError(null);
		try {
			const [found, linkable] = await Promise.all([
				jobStore.getParticleComparison(job.id),
				jobStore.getComparisonCandidates(job.id),
			]);
			setComparison(found);
			const list = Array.isArray(linkable) ? linkable : [];
			setCandidates(list);
			setChosen((current) => (list.some((c) => c.id === current) ? current : list[0]?.id ?? ''));
		} catch (error) {
			setLoadError(errorMessageOf(error) ?? 'The comparison could not be loaded.');
		} finally {
			setIsLoading(false);
		}
	}, [job.id, jobStore]);

	useEffect(() => { load(); }, [load]);

	const change = async (action: () => Promise<void>, failure: string) => {
		setIsBusy(true);
		try {
			await action();
			await load();
		} catch (error) {
			toast.error(errorMessageOf(error) ?? failure);
		} finally {
			setIsBusy(false);
		}
	};

	const link = () => chosen && change(() => jobStore.linkForComparison(job.id, chosen), 'The job could not be linked.');
	const unlink = (segmentationJobId: string) =>
		change(() => jobStore.unlinkFromComparison(job.id, segmentationJobId), 'The link could not be removed.');

	const monolayer = comparison?.series[0] ?? null;
	const linked = useMemo(() => comparison?.series.slice(1) ?? [], [comparison]);
	const isInPixels = monolayer?.diameters?.unit === 'px';

	// Only series in µm can be drawn: a series in pixels would compare different units
	const plotted: Plotted[] = useMemo(() => {
		if (!comparison) return [];
		let color = 0;
		return comparison.series.flatMap((series, i): Plotted[] => {
			if (!series.diameters || series.diameters.unit !== 'um') return [];
			const values = selectDiameters(series.diameters, includeEdge);
			const isMonolayer = i === 0;
			return [{
				series, values, summary: summarize(values), isMonolayer,
				color: isMonolayer ? MONOLAYER_LINE : SERIES_COLORS[color++ % SERIES_COLORS.length],
			}];
		});
	}, [comparison, includeEdge]);

	const reference = plotted.find((p) => p.isMonolayer)?.summary ?? null;
	const canDraw = !isInPixels && plotted.some((p) => p.isMonolayer && p.values.length > 0)
		&& plotted.some((p) => !p.isMonolayer && p.values.length > 0);
	const hasEdgeParticles = linked.some((s) => (s.diameters?.touchingEdgeCount ?? 0) > 0);
	const definitions = new Set(plotted.map((p) => p.series.diameters!.diameterDefinition));

	const chart = useMemo(() => {
		if (!canDraw) return null;
		const drawn = plotted.filter((p) => p.values.length > 0);
		const edges = sharedBinEdges(drawn.map((p) => p.values));
		const width = edges[1] - edges[0];
		const centers = edges.slice(0, -1).map((edge) => edge + width / 2);
		// Zero bins on both ends, so that the lines go down to 0 like a histogram outline
		const paddedCenters = [centers[0] - width, ...centers, centers[centers.length - 1] + width];
		const ranges = centers.map((c) => `${(c - width / 2).toFixed(1)}–${(c + width / 2).toFixed(1)} µm`);

		const data = drawn.map((p) => {
			const shares = binShares(p.values, edges);
			const name = describeSeriesName(p.series);
			const hovertemplate = `${name}<br>%{customdata}: %{y:.1f}%<extra></extra>`;
			return p.isMonolayer
				? {
					type: 'bar', name, x: centers, y: shares, width, customdata: ranges, hovertemplate,
					marker: { color: MONOLAYER_COLOR, line: { color: MONOLAYER_LINE, width: 1 } },
				}
				: {
					type: 'scatter', mode: 'lines', name, x: paddedCenters, y: [0, ...shares, 0],
					customdata: ['', ...ranges, ''], hovertemplate, line: { shape: 'hvh', color: p.color, width: 2 },
				};
		});
		const medians = drawn.map((p) => ({
			type: 'line', xref: 'x', yref: 'paper', x0: p.summary!.median, x1: p.summary!.median, y0: 0, y1: 1,
			line: { color: p.color, width: 1.5, dash: 'dot' },
		}));
		return { data, medians };
	}, [canDraw, plotted]);

	if (isLoading) {
		return (
			<p className="flex items-center gap-2 text-gray-500">
				<FaSpinner className="animate-spin" aria-label="Loading" />
				Loading the particle sizes. The first time can take a few seconds.
			</p>
		);
	}
	if (loadError || !comparison || !monolayer) {
		return (
			<div className="text-gray-500">
				<p>{loadError ?? 'The comparison could not be loaded.'}</p>
				<button className="button-outline text-sm px-3 py-1 mt-2" onClick={() => { setIsLoading(true); load(); }}>Try again</button>
			</div>
		);
	}

	const notes: string[] = [];
	if (!monolayer.diameters) notes.push(`This monolayer: ${describeSeriesError(monolayer.errorCode, monolayer.errorMessage)}`);
	for (const p of plotted) {
		if (p.isMonolayer) {
			if (p.values.length < MIN_RELIABLE_PARTICLES) notes.push(`This monolayer has only ${p.values.length} measured particles: the comparison is not reliable.`);
			continue;
		}
		const reason = describeReliability(p.values.length, p.series.diameters!.particleCount, includeEdge);
		if (reason) notes.push(`${describeSeriesName(p.series)}: ${reason}`);
	}
	for (const s of linked) {
		if (s.diameters?.unit === 'px') notes.push(`${describeSeriesName(s)}: the sizes are in pixels, so they cannot be compared.`);
	}

	const picker = (
		<div className="flex flex-wrap items-center gap-2">
			{candidates.length > 0 ? (
				<>
					<label htmlFor="comparison-candidate" className="text-gray-500">Compare with</label>
					<select
						id="comparison-candidate"
						className="border border-gray-300 rounded px-2 py-1 text-sm max-w-full"
						value={chosen}
						onChange={(e) => setChosen(e.target.value)}
						disabled={isBusy}
					>
						{candidates.map((c) => <option key={c.id} value={c.id}>{describeCandidate(c)}</option>)}
					</select>
					<button className="button-outline text-sm px-3 py-1 flex items-center gap-1" onClick={link} disabled={isBusy || !chosen}>
						{isBusy && <FaSpinner className="animate-spin w-3 h-3" />} Add
					</button>
				</>
			) : (
				<p className="text-gray-500">
					{linked.length === 0 ? 'You have no 3D segmentations to compare with. ' : 'All your 3D segmentations are linked. '}
					<Link to="/jobs/new/segmentation" className="underline">Segment a 3D image</Link> of the same particles to compare it.
				</p>
			)}
		</div>
	);

	const row = (p: Plotted | null, series: ParticleSeries) => {
		const isMonolayer = p?.isMonolayer ?? false;
		const d = series.diameters;
		const name = (
			<div className="flex items-center gap-2 min-w-0">
				<span
					className="inline-block w-3 h-3 rounded-sm shrink-0"
					style={{ background: p ? (isMonolayer ? MONOLAYER_COLOR : p.color) : 'transparent', border: p && isMonolayer ? `1px solid ${MONOLAYER_LINE}` : undefined }}
				/>
				<div className="min-w-0">
					<div className="text-xs text-gray-500">{describeSeriesKind(series)}</div>
					{series.job.id === job.id
						? <div className="truncate">{series.job.fileName ?? 'This job'} <span className="text-gray-400">(this job)</span></div>
						: <Link to={`/jobs/${series.job.id}`} className="truncate underline block">{series.job.fileName ?? series.job.id.slice(0, 8)}</Link>}
				</div>
			</div>
		);
		const remove = series.job.id !== job.id && (
			<button
				className="text-gray-400 hover:text-red-600 disabled:opacity-50"
				onClick={() => unlink(series.job.id)}
				disabled={isBusy}
				title="Remove from the comparison"
				aria-label={`Remove ${series.job.fileName ?? series.job.id} from the comparison`}
			>
				<FaTimes />
			</button>
		);

		if (!d) {
			return (
				<tr key={series.job.id} className="border-t border-gray-100 align-top">
					<td className="py-2 pr-3">{name}</td>
					<td colSpan={4} className="py-2 pr-3 text-gray-500">{describeSeriesError(series.errorCode, series.errorMessage)}</td>
					<td className="py-2 text-right">{remove}</td>
				</tr>
			);
		}
		const definition = DIAMETER_DEFINITIONS[d.diameterDefinition];
		const plottedCount = p?.values.length ?? 0;
		return (
			<tr key={series.job.id} className="border-t border-gray-100 align-top">
				<td className="py-2 pr-3">{name}</td>
				<td className="py-2 pr-3">{definition ? <TextTooltip label={definition.label} tooltipText={definition.help} /> : d.diameterDefinition}</td>
				<td className="py-2 pr-3">
					{isMonolayer ? d.particleCount : `${plottedCount} of ${d.particleCount}`}
					<div className="text-xs text-gray-500">
						{isMonolayer
							? (d.edgeExcludedCount > 0 ? `${d.edgeExcludedCount} left out at the image edge` : null)
							: `${d.touchingEdgeCount} of ${d.particleCount} touch an edge`}
					</div>
				</td>
				<td className="py-2 pr-3 whitespace-nowrap">
					{d.unit === 'px' ? <span className="text-gray-500">in pixels</span>
						: p?.summary ? (
							<>
								{formatSize(p.summary.median)}
								<div className="text-xs text-gray-500">IQR {p.summary.q1.toFixed(1)}–{p.summary.q3.toFixed(1)}</div>
							</>
						) : '—'}
				</td>
				<td className="py-2 pr-3 whitespace-nowrap">
					{isMonolayer || !p?.summary || !reference ? '—' : (
						<>
							{formatMedianDifference(p.summary.median, reference.median)}
							<div className="text-xs text-gray-500">×{(p.summary.median / reference.median).toFixed(2)}</div>
						</>
					)}
				</td>
				<td className="py-2 text-right">{remove}</td>
			</tr>
		);
	};

	return (
		<div className="space-y-4">
			<p className="text-gray-600">
				Check whether the particle sizes of a 3D segmentation agree with this monolayer of the same particles.
			</p>

			{isInPixels && (
				<p className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-700">
					The pixel size of this image is unknown, so its sizes are in pixels and cannot be compared with a 3D segmentation.{' '}
					<Link to="/jobs/new/monolayer" className="underline">Submit it again with the pixel size</Link> to compare it.
				</p>
			)}

			{picker}

			{linked.length > 0 && (
				<>
					{hasEdgeParticles && !isInPixels && (
						<label className="flex items-start gap-2">
							<input type="checkbox" className="mt-1" checked={includeEdge} onChange={(e) => setIncludeEdge(e.target.checked)} />
							<span>
								Include 3D particles that touch the image edge
								<span className="block text-xs text-gray-500">{EDGE_HELP}</span>
							</span>
						</label>
					)}

					<div className="grid gap-4 lg:grid-cols-3">
						<div className={outlinesUrl ? 'lg:col-span-2 min-w-0' : 'lg:col-span-3 min-w-0'}>
							{chart ? (
								<div className="h-80" data-testid="particle-size-chart">
									<Plot
										data={chart.data}
										layout={{
											autosize: true,
											barmode: 'overlay',
											hovermode: 'x unified',
											shapes: chart.medians,
											xaxis: { title: { text: 'Diameter (µm)' }, zeroline: false },
											yaxis: { title: { text: 'Share of particles (%)' }, rangemode: 'tozero' },
											legend: { orientation: 'h', y: 1.15, x: 0 },
											margin: { t: 40, r: 10, l: 55, b: 45 },
											font: { size: 12, color: '#4B5563' },
										}}
										config={{ responsive: true, displaylogo: false, modeBarButtonsToRemove: ['select2d', 'lasso2d'] }}
										style={{ width: '100%', height: '100%' }}
										useResizeHandler
										plotly={PlotlyLoader}
									/>
								</div>
							) : !isInPixels && (
								<p className="text-gray-500">There are no particle sizes to draw yet.</p>
							)}
							{chart && (
								<p className="text-xs text-gray-500 mt-1">
									Same bins for all jobs, shown as shares because the numbers of particles differ. Dotted lines: medians.
									Click a name above the chart to hide it.
								</p>
							)}
						</div>
						{outlinesUrl && (
							<div className="min-w-0">
								<FullSizeImage src={outlinesUrl} alt="Particles found in this monolayer" />
								<p className="mt-1 text-xs text-gray-500">This monolayer's segmentation. The sizes are only as good as the outlines.</p>
								{warnings.length > 0 && (
									<ul className="mt-2 p-2 bg-amber-50 border border-amber-200 rounded text-xs text-amber-700 space-y-1">
										{warnings.map((w) => <li key={w}>{w}</li>)}
									</ul>
								)}
							</div>
						)}
					</div>

					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead>
								<tr className="text-left text-xs text-gray-500">
									<th className="py-1 pr-3 font-normal">Job</th>
									<th className="py-1 pr-3 font-normal">Diameter</th>
									<th className="py-1 pr-3 font-normal">Particles plotted</th>
									<th className="py-1 pr-3 font-normal">Median</th>
									<th className="py-1 pr-3 font-normal">Median vs. monolayer</th>
									<th className="py-1" />
								</tr>
							</thead>
							<tbody>
								{comparison.series.map((s) => row(plotted.find((p) => p.series === s) ?? null, s))}
							</tbody>
						</table>
					</div>

					{notes.length > 0 && (
						<ul className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-700 space-y-1">
							{notes.map((note) => <li key={note}>{note}</li>)}
						</ul>
					)}

					{definitions.size > 1 && (
						<p className="text-xs text-gray-500">
							The diameters are not defined the same way: 3D diameters come from a particle's volume (equivalent sphere),
							monolayer diameters from its outline ({Array.from(definitions).filter((d) => d !== 'equivalentSphere')
								.map((d) => (DIAMETER_DEFINITIONS[d]?.label ?? d).toLowerCase()).join(', ')}). Small differences are normal even if
							both segmentations are perfect. Squashed or irregular particles differ most.
						</p>
					)}
				</>
			)}
		</div>
	);
};

/**
 * Whatever goes wrong in the comparison stays in its section: the rest of the monolayer page keeps working.
 */
class ComparisonBoundary extends React.Component<{ children: React.ReactNode }, { hasFailed: boolean }> {
	state = { hasFailed: false };

	static getDerivedStateFromError() {
		return { hasFailed: true };
	}

	componentDidCatch(error: unknown) {
		console.error('The particle size comparison failed:', error);
	}

	render() {
		return this.state.hasFailed
			? <p className="text-gray-500">The comparison could not be shown. Please reload the page.</p>
			: this.props.children;
	}
}

const SafeParticleSizeComparison: React.FC<Props> = (props) => (
	<ComparisonBoundary><ParticleSizeComparison {...props} /></ComparisonBoundary>
);

export default SafeParticleSizeComparison;

/** On a segmentation's page: the monolayers it is compared with, which is where the comparison is shown. */
export const LinkedMonolayers: React.FC<{ jobId: string }> = ({ jobId }) => {
	const { jobStore } = useStore();
	const [links, setLinks] = useState<ParticleComparisonLink[] | null>(null);

	useEffect(() => {
		let isGone = false;
		jobStore.getComparisonLinks(jobId)
			.then((found) => { if (!isGone) setLinks((Array.isArray(found) ? found : []).filter((l) => l?.segmentationJob?.id === jobId)); })
			.catch(() => { if (!isGone) setLinks([]); });
		return () => { isGone = true; };
	}, [jobId, jobStore]);

	if (!links || links.length === 0) return null;
	// Laid out like the other rows of the job page
	return (
		<div className="grid grid-cols-12 gap-3 py-2 border-b border-gray-100">
			<div className="col-span-4 md:col-span-3 text-sm text-gray-500">Particle sizes compared with</div>
			<ul className="col-span-8 md:col-span-9 text-sm text-gray-800 space-y-1">
			{links.map((l) => (
				<li key={l.monolayerJob.id}>
					<Link to={`/jobs/${l.monolayerJob.id}`} className="underline">
						{l.monolayerJob.fileName ?? l.monolayerJob.id.slice(0, 8)}
					</Link>
					<span className="text-gray-500"> · monolayer, see the comparison on its page</span>
				</li>
			))}
			</ul>
		</div>
	);
};
