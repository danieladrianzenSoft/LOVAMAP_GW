# Batch Job Submission

`GatewayBackend/Scripts/batch_segmentation.py` segments many TIFF stacks with Cellpose (BioMATCHA) through the gateway. It submits a few at a time, and you can check the first results before continuing.

The jobs are normal jobs of your account: they appear in your job list, use your GPU quota, and core makes a particle mesh after each one.

> **LOVAMAP jobs** are not covered here. The LOVAMAP_Evaluation repository submits those in batches (`python run.py submit`), directly to core instead of through the gateway, so they do not appear on the website.

## Set up

Python 3.11 or newer, on macOS or Linux:

```bash
cd GatewayBackend/Scripts
python3 -m venv ~/lovamap-batch && source ~/lovamap-batch/bin/activate
pip install -r requirements.txt
```

Copy `example.toml` to a folder **outside the repository** and fill it in. A group is a set of images with the same settings. Settings in a group override `[defaults]`. Every image can be in one group only.

Open an image of each group before filling in `fluorescent_label`. If the pores are stained instead of the particles, the particles are dark and it must be `0`.

## Use

```bash
python batch_segmentation.py plan   batch.toml --limit 5   # 1. free, submits nothing
python batch_segmentation.py run    batch.toml --limit 5   # 2. asks before submitting
python batch_segmentation.py review batch.toml             # 3. look at the results
python batch_segmentation.py run    batch.toml             # 4. the remaining images
```

| Command | Details |
|---|---|
| `plan` | Reads the TIFF headers, compares them with the settings, and estimates the GPU time. `--quota` signs in to show how much you have left. |
| `run` | Shows the plan, asks for `yes`, then submits and follows the jobs. `--limit N` submits at most N new images, taking one from each group in turn. `--limit 0` only follows jobs submitted earlier. `--max-active` sets how many run at once (default 2, at most 4). |
| `review` | Opens a page on your own computer with input and segmented slices, particle count, sizes, coverage, warnings and mesh status. Mark each image good, bad or rerun. `--offline` does not sign in. |

You are asked for your LOVAMAP email and password. They are kept in memory only, because the sign-in lasts 60 minutes and longer runs need a new one. For unattended runs, set `LOVAMAP_EMAIL` and `LOVAMAP_PASSWORD` as environment variables.

## Cost and quota

- Each image reserves `voxels × 1.2e-5` seconds of GPU time, between 10 and 60 minutes. For example, 201 × 1024 × 1024 reserves 42 minutes. When it finishes, only the time used is counted.
- The default limit is 5 hours per user per month (UTC). An admin can change it for one user in core.
- A GPU hour costs about $0.72 (December 2026). Modal also has a monthly spending limit, shared with everyone who uses the website.
- A run is stopped after 1 hour.

When the quota is too low for the next image, the script waits for its running jobs, and then stops submitting. Use the same command next month to continue.

## Stopping, continuing and repeating

`manifest.json` in the output folder records every submission. Do not delete it: without it, the script would submit everything again.

- **Stop:** Ctrl+C. Submitted jobs continue on the server.
- **Continue:** use `run` again. Images that already have a job are not submitted again.
- **Connection lost while submitting:** the submission ID is saved before sending, and only the same ID is sent again. The gateway starts at most one run per ID.
- **Refused** (for example, no quota left): no run was started, so the next `run` tries again.
- **Failed:** never repeated automatically, because the GPU time was billed.
- **Repeat an image:** mark it **rerun** on the review page, change its settings if needed, and use `run`. This is a new paid run. Earlier attempts stay in the manifest and in your job list.

## Judging the results

- **Coverage** is only approximate for grayscale images. **Purity** needs a binarized image, so it is usually not available.
- **Sizes** are shown with and without the particles at the image edge, which are cut off and read too small.
- `reference_csv` draws expected diameters over the job's own histogram on its job page ([Particle Sizes](ParticleSizes.md)).
- The Cellpose thresholds cannot be changed through the gateway. If results are poor with the right diameter and `fluorescent_label`, test other thresholds in the BioMATCHA repository.

## Limits

Only single-channel stacks (Z, Y, X) of up to 1 GB with square pixels. Files that are only in the cloud (Box, Dropbox) are downloaded when they are read, so check your free disk space. Result files stay on the server; download them from the job page.
