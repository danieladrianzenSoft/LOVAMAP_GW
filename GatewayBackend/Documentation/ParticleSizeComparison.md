# Particle Size Comparison (monolayer vs 3D segmentation)

## Problem

A 3D segmentation (Watershed/Gong or Cellpose AI/BioMATCHA) can look plausible and still get the particle sizes wrong, for example when touching particles are merged or small ones are missed. A monolayer analysis of the same particles measures them in 2D, which is a quick independent check. Users need to see both size distributions together.

## Why the chart is drawn from data, not an image

The diameter lists are small: about 30 bytes per particle, from a few KB to under 100 KB per job. Passing them through the gateway and drawing them in the browser is as fast as any other API call. Drawing them from data makes it possible to:

- overlay any number of jobs on the same bins
- switch edge particles on and off
- show the median, IQR and the difference from the monolayer
- add new sources later (another segmentation method, LOVAMAP) as one more series

The monolayer's `outlines.png` is still shown next to the chart. It shows whether the segmentation itself worked, which a histogram cannot.

## Architecture

### Core API (upstream)

`GET /jobs/{jobId}/particle-diameters` returns the same form for Gong, BioMATCHA and monolayer jobs:

```json
{
  "jobId": "…", "source": "gong", "method": null,
  "diameterDefinition": "equivalentSphere", "unit": "um",
  "particleCount": 94, "touchingEdgeCount": 79, "edgeExcludedCount": 0,
  "particles": [ { "diameter": 183.31, "touchesEdge": true } ]
}
```

Its errors are `{ error, message }`:

| Status | `error` | Meaning |
|---|---|---|
| 400 | `unsupported_job_type` | The job is not a segmentation or monolayer job |
| 400 | `job_not_completed` | The job has not completed |
| 400 | `no_lovamap_input` | A BioMATCHA job that was run without the voxel export |
| 404 | `result_not_found` | The result file is gone |
| 500 | `unreadable_result` | The result file is damaged |

The first request for a job takes 1–2 s while core reads the result file. Later requests are fast. The full description is in LOVAMAP_Core `documentation/api-reference.md` and `documentation/gateway-integration.md` ("Comparing a monolayer with a 3D segmentation").

### The link is the gateway's

Core does not know which monolayer belongs to which segmentation. The `ParticleComparisonLinks` table stores this:

| Column | |
|---|---|
| `MonolayerJobId` | FK → `Jobs`, cascade delete |
| `SegmentationJobId` | FK → `Jobs`, cascade delete |
| `CreatedAt`, `CreatedById` | Who linked them. An admin can link jobs of other users. |

The pair is unique. One monolayer can be linked to several segmentations, for example a re-run with other settings. Deleting either job deletes the link. Migration: `20261220192602_AddParticleComparisonLinks`.

### Gateway endpoints

Every route first checks that the user owns the job in the URL, or is an admin (`FindMyJobAsync`). Other users get 404. Errors are `ApiResponse` with `errorCode` set, using core's code where core gave one.

| Method & route | What it does |
|---|---|
| `GET /api/jobs/{id}/particle-diameters` | Core's answer, unchanged. Refuses jobs that are not completed, or not a segmentation or monolayer, without asking core. Core's 400/404 keep their status, 5xx becomes 502, and an unreachable core gives 503 `core_unavailable`. |
| `GET /api/jobs/{id}/particle-comparison` | Monolayer only. `{ monolayerJobId, series: [{ job, linkedAt, diameters, errorCode, errorMessage }] }`, with the monolayer first and then the linked segmentations, oldest link first. Core is asked for all of them at once. A job that fails gets an `errorCode` and does not hide the others. |
| `GET /api/jobs/{id}/comparison-links` | The links of a monolayer or a segmentation, as `{ monolayerJob, segmentationJob, linkedAt }`. |
| `GET /api/jobs/{id}/comparison-candidates` | Monolayer only. The owner's segmentation jobs that are not linked to it yet, leaving out failed and stopped ones, newest first, at most 200. |
| `POST /api/jobs/{id}/comparison-links` | Body `{ segmentationJobId }`. 201 when linked, 200 when it already was. 404 `job_not_found` if the user may not see the segmentation, 400 `not_a_segmentation` / `not_a_monolayer` / `invalid_job_id`. |
| `DELETE /api/jobs/{id}/comparison-links/{segmentationJobId}` | 204, or 404 `link_not_found`. |

**Visibility:** links and series to a job the user may not see are left out. This happens when an admin linked jobs of two different users: each owner sees only their own.

### Caching

`ParticleComparisonService` keeps core's answer in `IMemoryCache` under `particle-diameters:{jobId}`, only for completed jobs that core answered with 200. A completed job's result does not change. Entries use a 1 h sliding and 24 h absolute expiry, so a result that was fixed at core is picked up again within a day. Errors are not cached.

### Frontend

The monolayer job page (`monolayer-results.tsx`) has a **Compare with 3D** section (`particle-size-comparison.tsx`):

- **Picker:** add any of the candidates, and remove a link with the × in its row.
- **Chart (Plotly):** the monolayer is drawn as grey bars, and each segmentation as a coloured step line, on **the same bin edges**, as **shares of particles**. The bins use the Freedman–Diaconis width of all plotted values, rounded to 1/2/2.5/5 × 10ⁿ and kept between 8 and 50 bins. Dotted lines show the medians.
- **Edge particles:** 3D particles with `touchesEdge` are left out by default, with a switch to include them. Each row shows "N of M touch an edge".
- **Table:** for each job, its diameter definition, the particles plotted, the median with IQR, and the median against the monolayer (in % and ×).
- **Warnings:**
  - the monolayer is in `px`: no chart, and a link to submit it again with the pixel size;
  - fewer than 20 whole particles in a series, or none: "not reliable";
  - the definitions differ: an explanation that small differences are normal.
- **Next to the chart:** the monolayer's `outlines.png` (`segmented.png` for older jobs) and its warnings.

A completed segmentation's page shows the monolayers it is linked to ("Particle sizes compared with"), with links to their pages, where the chart is.

The pure calculations (bins, shares, quantiles, reliability) are in `src/app/helpers/particleComparison.ts`, so they can be tested on their own.

## Adding another source

A series is `{ job, diameters }`, and `diameters` has the same form for every source. When core supports a new source in `particle-diameters`, such as LOVAMAP jobs (which core answers with `unsupported_job_type` for now), only these change:

- the gateway's job-type check in `GetParticleDiametersAsync`, and what may be linked (`LinkAsync`, `GetCandidatesAsync`);
- `describeSeriesKind` for its label.

The chart and the table need no change.

## Files

| File | |
|---|---|
| `Data/Models/ParticleComparisonLink.cs`, `Data/DataContext.cs`, `Data/Migrations/20261220192602_AddParticleComparisonLinks*.cs` | Link table |
| `Infrastructure/Helpers/CoreApiClient.cs`, `Infrastructure/IHelpers/ICoreApiClient.cs` | `GetJobParticleDiametersAsync` |
| `Infrastructure/DTOs/ParticleComparisonDtos.cs` | DTOs |
| `Services/IServices/IParticleComparisonService.cs`, `Services/Services/ParticleComparisonService.cs` | Proxy, cache, links, comparison |
| `API/Controllers/JobsController.cs` | Endpoints |
| `Tests/ParticleComparisonTests.cs`, `Tests/FakeCore.cs` (`Answers`, `Gets`) | Backend tests |
| `react-ui/src/app/models/particleComparison.ts`, `app/helpers/particleComparison.ts`, `features/jobs/particle-size-comparison.tsx` | Frontend |

## Not done here (core)

- Core could write the particle-diameters cache file when a job completes, which would remove the 1–2 s wait on the first request.
- LOVAMAP jobs in particle-diameters (see above).
