export const PLOT_COLORS = [
	"rgba(200, 140, 140, 0.8)", // greyish red
	"rgba(204, 153, 255, 0.8)", // purple
	"rgba(140, 140, 250, 0.8)", // blue
	"rgba(150, 250, 150, 0.8)", // light green
	"#F97316", // orange
	"#F43F5E", // red-pink
	"#FACC15", // yellow
	"#EC4899", // pink
];

// const DEFAULT_LIGHT_GREY = "rgba(220, 220, 220, 0.8)";
const DEFAULT_DARK_GREY = "rgba(160, 160, 160, 0.8)";

export const getPlotColor = (index: number, total: number): string => {
  if (total === 1) return DEFAULT_DARK_GREY;
  if (index === 0) return DEFAULT_DARK_GREY;
  return PLOT_COLORS[(index - 1) % PLOT_COLORS.length];
};

/**
 * Particle size histograms on job pages, with the same meaning on every page: the job's own bars in the
 * brand green (--color-link-100 in styles/colors.css; Plotly needs the value itself), a reference in grey
 * (darker than DEFAULT_DARK_GREY, so that a 2 px line shows over the bars), and the source segmentation of
 * a LOVAMAP job in the palette's orange, since it should lie exactly on the bars.
 */
export const SIZE_COLORS = { job: '#48a999', reference: '#6B7280', source: PLOT_COLORS[4] } as const;

// purplish grey, pink, orange purple green
