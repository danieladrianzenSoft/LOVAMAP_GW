# Scripts

Command-line tools that use the gateway API as a normal signed-in user. They are not part of the Docker image.

| Script | What it does |
|---|---|
| `batch_segmentation.py` | Segments many images with Cellpose, a few at a time, with a review page. See [Batch Jobs](../Documentation/BatchJobs.md). |

`gateway_client.py` holds signing in and the API calls, for use by other scripts.

Tests use a fake gateway and submit nothing:

```bash
pip install -r requirements-dev.txt
python -m pytest tests
```
