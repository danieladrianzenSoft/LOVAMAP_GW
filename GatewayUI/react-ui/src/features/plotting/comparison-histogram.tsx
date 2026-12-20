import React, { useMemo } from 'react';
import Plot from 'react-plotly.js';
import PlotlyLoader from '../../app/helpers/PlotlyLoader';
import { binCounts, binShares, sharedBinEdges, summarize } from '../../app/utils/histogram-bins';

export interface HistogramSeries {
	name: string;
	values: number[];
	color: string;
	/** Bars for the job itself, a line for what it is compared with */
	style: 'bars' | 'line';
}

interface Props {
	series: HistogramSeries[];
	/** The quantity on the x axis, such as "Diameter" */
	xLabel: string;
	unit: string;
	/** Shares in % instead of counts: needed to compare lists of different lengths */
	asShares?: boolean;
	/** What the y axis counts when not in shares */
	itemLabel?: string;
}

/**
 * A histogram that compares lists of values, such as a job's particle sizes with a reference. All series
 * share the same bins (histogram-bins.ts), so they compare bar by bar. Dotted lines are the medians.
 */
const ComparisonHistogram: React.FC<Props> = ({ series, xLabel, unit, asShares = false, itemLabel = 'Particles' }) => {
	const chart = useMemo(() => {
		const drawn = series.filter((s) => s.values.length > 0);
		const edges = sharedBinEdges(drawn.map((s) => s.values));
		if (edges.length < 2) return null;
		const width = edges[1] - edges[0];
		const centers = edges.slice(0, -1).map((edge) => edge + width / 2);
		const ranges = centers.map((c) => `${(c - width / 2).toFixed(1)}–${(c + width / 2).toFixed(1)} ${unit}`);
		const valueFormat = asShares ? '%{y:.1f}%' : '%{y}';

		const data = drawn.map((s) => {
			const heights = asShares ? binShares(s.values, edges) : binCounts(s.values, edges);
			const hovertemplate = `${s.name}<br>%{customdata}: ${valueFormat}<extra></extra>`;
			return s.style === 'bars'
				? {
					type: 'bar', name: s.name, x: centers, y: heights, width, customdata: ranges, hovertemplate,
					marker: { color: s.color, opacity: 0.45, line: { color: s.color, width: 1 } },
				}
				: {
					// Zero bins on both ends, so that the line goes down to 0 like a histogram outline
					type: 'scatter', mode: 'lines', name: s.name,
					x: [centers[0] - width, ...centers, centers[centers.length - 1] + width], y: [0, ...heights, 0],
					customdata: ['', ...ranges, ''], hovertemplate, line: { shape: 'hvh', color: s.color, width: 2 },
				};
		});
		const medians = drawn.map((s) => {
			const median = summarize(s.values)!.median;
			return { type: 'line', xref: 'x', yref: 'paper', x0: median, x1: median, y0: 0, y1: 1, line: { color: s.color, width: 1.5, dash: 'dot' } };
		});
		return { data, medians };
	}, [series, unit, asShares]);

	if (!chart) return <p className="text-gray-500">There are no values to draw.</p>;
	return (
		<div className="h-72" data-testid="comparison-histogram">
			<Plot
				data={chart.data}
				layout={{
					autosize: true,
					barmode: 'overlay',
					hovermode: 'x unified',
					showlegend: series.length > 1,
					shapes: chart.medians,
					xaxis: { title: { text: `${xLabel} (${unit})` }, zeroline: false },
					yaxis: { title: { text: asShares ? `Share of ${itemLabel.toLowerCase()} (%)` : itemLabel }, rangemode: 'tozero' },
					legend: { orientation: 'h', y: 1.15, x: 0 },
					margin: { t: series.length > 1 ? 40 : 10, r: 10, l: 55, b: 45 },
					font: { size: 12, color: '#4B5563' },
				}}
				config={{ responsive: true, displaylogo: false, modeBarButtonsToRemove: ['select2d', 'lasso2d'] }}
				style={{ width: '100%', height: '100%' }}
				useResizeHandler
				plotly={PlotlyLoader}
			/>
		</div>
	);
};

export default ComparisonHistogram;
