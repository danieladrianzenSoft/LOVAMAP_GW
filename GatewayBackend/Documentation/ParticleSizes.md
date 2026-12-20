# Particle Sizes and Size References

## What users see

- **Monolayer job page:** the diameter histogram is drawn in the browser from `diameters_um` in `results.json`, so it is interactive and also correct in px when the pixel size is unknown. The old `diameter_distribution.png` is no longer loaded.
- **Segmentation and LOVAMAP job pages** (completed Gong, BioMATCHA and LOVAMAP jobs): a **Particle sizes** row with a histogram of the job's particle diameters.
  - All particles are shown by default. A checkbox excludes those that touch the image edge, and the row says "N of M" touch one. They may be cut off and then read too small. Core flags a particle if any voxel is on one of the 6 faces of the (cropped, resized) volume, so in shallow stacks most or all particles are flagged: excluding them by default would often leave nothing to show.
  - With a **monolayer reference**, edge particles are excluded by default, so the two compare 1:1: the monolayer analysis always leaves its border particles out (its count is copied into the reference as `edgeExcludedCount` and shown), and they cannot be added back. If every 3D particle touches an edge, they stay in, since excluding them would leave none.
  - A CSV reference has no edge information and is used as given; it does not change the default.
  - **Add reference** (or **Change**) opens a dialog that explains what a reference is, with two choices: **From a monolayer analysis job** (a list of the owner's completed monolayer jobs) or **Upload a CSV file**. The reference is drawn as a grey line over the job's bars (brand green, on every job page including monolayers; `SIZE_COLORS` in `app/utils/plot-colors.ts`), both as shares of particles on the same bins, with each median as a dotted line, and the difference of the medians in %.
  - Once set, the reference can be **changed** or **removed**.
- **LOVAMAP job page:** the same row, with LOVAMAP's own diameters (`ParticleDiam`, equivalent sphere, like segmentations). Differences:
  - Core works out the edge flags from the job's input. If it can't (`edgeKnown: false`), the edge checkbox is hidden and the reason is shown instead (`describeEdgeUnknown`): a sphere list has no image edge; otherwise the input is gone, damaged, or its particles don't match LOVAMAP's.
  - A job made from a segmentation (`SourceJobId`) has a **Compare with the source 3D particle segmentation job** checkbox (shown only when there is one), off by default. The source's sizes are loaded the first time it is checked and drawn as an orange line, with the same edge choice. Below it, a confidence check (`compareWithSource`) compares the sorted diameters of all particles: same count and within 0.011 µm (LOVAMAP prints 6 significant digits) says they match; anything else is shown as a problem to report, since LOVAMAP neither crops, resizes nor drops particles. A deleted source says so.
  - When a LOVAMAP job is submitted from a segmentation, the segmentation's reference is copied to it. The two copies are independent afterwards.

## Why a copy

The reference is copied into the segmentation or LOVAMAP job (`Jobs.SizeReference`, jsonb) when it is set: the monolayer's diameters, or the CSV's. The page then needs no other job, and the reference stays if the monolayer job is deleted. It holds at most 100,000 diameters.

```json
{ "source": "monolayer", "name": "layer.tif", "monolayerJobId": "…", "method": "cellpose",
  "diameterDefinition": "equivalentCircle", "edgeExcludedCount": 12, "diameters": [110, 120.5], "setAt": "2026-12-20T…" }
```

For a CSV, `source` is `csv`, `name` is the file name, and the monolayer fields are null.

## CSV files

The file is chosen with the same drop area as the job forms (`DropArea`/`FileLine` in `job-form-parts.tsx`). The page reads it, so the gateway only receives numbers; the diameters and the file name are kept on the job, the file itself is not (`parseDiametersCsv` in `src/app/helpers/particleSizes.ts`):

- one diameter in µm per row; empty rows are skipped
- an optional header row
- `,`, `;`, tab or spaces between columns
- with several columns, the header must name the diameter column (anything containing "diam"), otherwise the file is refused rather than guessed

## Gateway endpoints

Every route first checks that the user owns the job in the URL or is an admin (`FindMyJobAsync`). Other users get 404. Errors are `ApiResponse` with `errorCode` set.

| Method & route | What it does |
|---|---|
| `GET /api/jobs/{id}/particle-diameters` | Core's `GET /jobs/{id}/particle-diameters`, unchanged, for segmentation, LOVAMAP and monolayer jobs. Core's answer has `edgeKnown`/`edgeUnknownReason`, and `touchesEdge`/`touchingEdgeCount` are null when edges are unknown; the gateway passes them on as they are. Kept in memory for completed jobs (1 h sliding, 24 h at most). Not-completed and unsupported jobs are refused without asking core. Core's 400/404 keep their status and code (such as `no_lovamap_input`), 5xx becomes 502, an unreachable core 503 `core_unavailable`. |
| `GET /api/jobs/{id}/size-reference` | The reference, or `data: null`. |
| `PUT /api/jobs/{id}/size-reference` | Body `{ monolayerJobId }` or `{ fileName, diameters }`. Sets or replaces it. Refusals: `not_a_segmentation` (neither a segmentation nor a LOVAMAP job; the name predates LOVAMAP references), `invalid_reference` (neither or both), `job_not_found` (also another user's monolayer), `not_a_monolayer`, `job_not_completed`, `pixel_units` (the monolayer is in px), `no_particles`, `invalid_diameters`. |
| `DELETE /api/jobs/{id}/size-reference` | 204 |
| `GET /api/jobs/{id}/size-reference/options` | The owner's completed monolayer jobs, newest first, at most 200. |

Core's particle-diameters answer and errors are described in LOVAMAP_Core `documentation/api-reference.md`.

## History

The first version linked monolayers to segmentations in a `ParticleComparisonLinks` table and showed the comparison on the monolayer page. It was replaced by this simpler design; migration `ReplaceComparisonLinksWithSizeReference` drops that table and adds `Jobs.SizeReference`.

## Files

| File | |
|---|---|
| `Data/Models/Job.cs` (`SizeReference`), `Data/Migrations/*_ReplaceComparisonLinksWithSizeReference.cs` | Storage |
| `Infrastructure/Helpers/CoreApiClient.cs` | `GetJobParticleDiametersAsync` |
| `Infrastructure/DTOs/ParticleSizeDtos.cs`, `Services/*/ParticleSizeService.cs` | Proxy, cache, reference |
| `API/Controllers/JobsController.cs` | Endpoints |
| `Tests/ParticleSizeTests.cs` | Backend tests |
| `react-ui/src/app/helpers/particleSizes.ts`, `app/models/particleSizes.ts` | Edge selection, source check, CSV, answer checks |
| `react-ui/src/app/utils/histogram-bins.ts` | Shared bins, medians and quartiles, median difference (not specific to particles) |
| `react-ui/src/app/utils/plot-colors.ts` | `SIZE_COLORS`: job, reference and source |
| `react-ui/src/features/plotting/comparison-histogram.tsx` | `ComparisonHistogram` (Plotly): series on shared bins, as bars or outlines, with medians. Separate from `HistogramPlot` (Explore Data, scaffold groups), which uses Plotly's own binning |
| `react-ui/src/features/jobs/job-particle-sizes.tsx` | The Particle sizes row of segmentation and LOVAMAP jobs |

## Next

- Download the plotted series as CSV, one column each.
- An optional reference on the segmentation form, which also fills in the approximate diameter.
- Core could write its particle-diameters cache when a job completes, so the first view is not 1–2 s slower.
