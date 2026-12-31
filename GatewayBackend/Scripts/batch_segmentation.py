"""Segment many microscope images with Cellpose through the gateway, a few at a time.

    python batch_segmentation.py plan   batch.toml --limit 5   # free: checks files, estimates GPU time
    python batch_segmentation.py run    batch.toml --limit 5   # asks before submitting (billed)
    python batch_segmentation.py review batch.toml             # look at the results, mark good/bad/rerun

Documentation: ../Documentation/BatchJobs.md
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import statistics
import sys
import time
import tomllib
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import tifffile

from gateway_client import DEFAULT_URL, GatewayClient, GatewayError, Refused, SignInError

MAX_FILE_BYTES = 1024**3
POLL_SECONDS = 30
SEND_ATTEMPTS = 3
FINAL = ("Completed", "Failed", "Stopped")
# "sending": the ID is saved, but it is not known whether the gateway has the job.
# "refused": there was no run, so the next run may try again with a new ID.
ACTIVE = ("sending", "Pending", "Running")

SETTINGS = {
    "dx": None, "dz": None, "diameter_um": None,
    "fluorescent_label": 1, "object_name": "microgel", "resolution": "normal",
}
GROUP_KEYS = {"name", "files", "exclude", "reference_csv", *SETTINGS}


# ---- Settings file ----

@dataclass
class Image:
    key: str  # path below the input folder; identifies the image in the manifest
    path: Path
    group: str
    settings: dict
    reference: Path | None = None
    shape: tuple = ()
    problems: list[str] = field(default_factory=list)  # cannot be submitted
    notes: list[str] = field(default_factory=list)

    @property
    def estimated_seconds(self) -> int:
        """What core reserves from the quota (QuotaService.EstimateSeconds). Usually more than is used."""
        voxels = 1
        for n in self.shape:
            voxels *= n
        return round(min(max(voxels * 1.2e-5, 600), 3600))


@dataclass
class Batch:
    url: str
    output: Path
    images: list[Image]


def load_batch(path: Path) -> Batch:
    config = tomllib.loads(path.read_text(encoding="utf-8"))
    base = path.resolve().parent
    folder = lambda value: base / Path(value).expanduser()  # absolute paths stay as they are
    _check_keys(config, {"gateway_url", "input", "output", "defaults", "groups"}, "the file")
    _check_keys(config.get("defaults", {}), set(SETTINGS), "[defaults]")
    for name in ("input", "output"):
        if not config.get(name):
            raise ValueError(f"{name} is missing in the settings file")
    root = folder(config["input"])
    if not root.is_dir():
        raise ValueError(f"Input folder not found: {root}")

    images: dict[str, Image] = {}
    for group in config.get("groups", []):
        _check_keys(group, GROUP_KEYS, "[[groups]]")
        if not group.get("name") or not group.get("files"):
            raise ValueError("Every [[groups]] needs a name and files")
        settings = {k: group.get(k, config.get("defaults", {}).get(k, d)) for k, d in SETTINGS.items()}
        excluded = {p for pattern in group.get("exclude", []) for p in root.glob(pattern)}
        found = [p for p in sorted(root.glob(group["files"]))
                 if p.is_file() and p not in excluded and not p.name.startswith(".")]
        if not found:
            raise ValueError(f"No files match {group['files']!r} in {root}")
        reference = folder(group["reference_csv"]) if group.get("reference_csv") else None
        if reference:
            read_reference(reference)  # fail now, not after a paid run
        for p in found:
            key = p.relative_to(root).as_posix()
            if key in images:
                raise ValueError(f"{key} is in two groups: {images[key].group} and {group['name']}")
            images[key] = Image(key, p, group["name"], settings, reference)
    if not images:
        raise ValueError("The settings file has no [[groups]].")
    return Batch(config.get("gateway_url", DEFAULT_URL), folder(config["output"]), list(images.values()))


def _check_keys(table: dict, allowed: set, where: str) -> None:
    if unknown := set(table) - allowed:
        raise ValueError(f"Unknown setting in {where}: {', '.join(sorted(unknown))}")


def read_reference(path: Path) -> list[float]:
    """One diameter in µm per row, with an optional header row."""
    values = []
    with path.open(newline="", encoding="utf-8-sig") as f:
        for number, row in enumerate(csv.reader(f)):
            if not row or not row[0].strip():
                continue
            try:
                values.append(float(row[0]))
            except ValueError:
                if number:
                    raise ValueError(f"{path.name}, row {number + 1}: not a number") from None
    if not values or min(values) <= 0:
        raise ValueError(f"{path.name} needs positive diameters")
    return values


# ---- Checking images ----

def check_image(image: Image) -> None:
    """Read the TIFF header only, and compare it with the settings."""
    s = image.settings
    for name in ("dx", "dz", "diameter_um"):
        if not isinstance(s[name], (int, float)) or s[name] <= 0:
            image.problems.append(f"{name} is missing")
    if s["fluorescent_label"] not in (0, 1):
        image.problems.append("fluorescent_label must be 1 (bright particles) or 0 (dark)")
    if s["resolution"] not in ("normal", "high"):
        image.problems.append('resolution must be "normal" or "high"')
    if image.path.stat().st_size > MAX_FILE_BYTES:
        image.problems.append("larger than 1 GB")
    try:
        with tifffile.TiffFile(image.path) as tif:
            series = tif.series[0]
            image.shape = tuple(series.shape)
            if len(tif.series) > 1:
                image.problems.append(f"{len(tif.series)} image series, expected 1")
            if len(image.shape) != 3 or "S" in series.axes or "C" in series.axes:
                image.problems.append(f"not a single-channel stack: {series.axes} {image.shape}")
            dx, dy, dz = _spacing(tif)
    except (tifffile.TiffFileError, OSError, IndexError) as exc:
        image.problems.append(f"cannot be read: {exc}")
        return
    if dx and dy and abs(dx - dy) > 1e-4 * dx:
        image.problems.append(f"pixels are not square: {dx:.4f} x {dy:.4f} µm")
    for name, in_file in (("dx", dx), ("dz", dz)):
        if in_file is None:
            image.notes.append(f"{name} is not in the file")
        elif s[name] and abs(in_file - s[name]) > 0.01 * s[name]:
            image.notes.append(f"CONFLICT: {name} is {in_file:.4f} in the file, {s[name]} in the settings")


def _spacing(tif: tifffile.TiffFile) -> tuple[float | None, float | None, float | None]:
    """dx, dy, dz in µm, as ImageJ (own unit) or Leica LAS X (pixels per cm) write them. Pixels per inch
    are ignored: that is usually a default such as 72 dpi."""
    meta = tif.imagej_metadata or {}
    tags = tif.pages[0].tags
    if str(meta.get("unit", "")).replace("\\u00B5", "µ").lower() in ("µm", "μm", "um", "micron", "microns"):
        unit = 1
    elif "ResolutionUnit" in tags and tags["ResolutionUnit"].value == 3:
        unit = 10_000
    else:
        return None, None, None
    sizes = []
    for tag in ("XResolution", "YResolution"):
        value = tags[tag].value if tag in tags else (0, 1)
        sizes.append(unit * value[1] / value[0] if value[0] else None)
    return sizes[0], sizes[1], meta.get("spacing")


# ---- Manifest ----

class Manifest:
    """manifest.json: every submission of every image, so that a run can be stopped and continued."""

    def __init__(self, folder: Path):
        self.path = folder / "manifest.json"
        self.images: dict[str, dict] = {}
        self.reload()

    def reload(self) -> None:
        if self.path.exists():
            self.images = json.loads(self.path.read_text(encoding="utf-8"))["images"]

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".tmp")
        with temporary.open("w", encoding="utf-8") as f:
            json.dump({"images": self.images}, f, indent=1, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        temporary.replace(self.path)

    def last(self, key: str) -> dict | None:
        attempts = self.images.get(key, {}).get("attempts")
        return attempts[-1] if attempts else None

    def add(self, image: Image) -> dict:
        attempt = {"id": str(uuid.uuid4()), "status": "sending", "createdAt": _now(), "group": image.group,
                   "settings": image.settings, "shape": list(image.shape)}
        self.images.setdefault(image.key, {"attempts": []})["attempts"].append(attempt)
        self.save()  # before sending, so that a crash cannot lead to a second paid run
        return attempt

    def needs_job(self, key: str) -> bool:
        """New images, refused ones, and those the user marked for a rerun. Failed runs were billed, so
        they are only repeated after a mark."""
        last = self.last(key)
        if last is None or last["status"] == "refused":
            return True
        return last["status"] in FINAL and last.get("mark") == "rerun"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def lock(folder: Path):
    """Two processes writing one manifest would lose submission IDs."""
    import fcntl
    folder.mkdir(parents=True, exist_ok=True)
    handle = (folder / ".lock").open("w")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise ValueError("Another run or review of this batch is still open. Close it first.") from None
    return handle


# ---- Choosing and planning ----

def choose(images: list[Image], manifest: Manifest, limit: int | None) -> list[Image]:
    """Images that need a job, taking one from each group in turn."""
    groups: dict[str, list[Image]] = {}
    for image in images:
        if manifest.needs_job(image.key):
            groups.setdefault(image.group, []).append(image)
    chosen = []
    while any(groups.values()):
        chosen += [queue.pop(0) for queue in groups.values() if queue]
    return chosen[:limit]


def print_plan(chosen: list[Image], manifest: Manifest) -> None:
    for image in chosen:
        s = image.settings
        print(f"\n{image.key}  [{image.group}]")
        print(f"  {' x '.join(map(str, image.shape)) or '?'}  {image.path.stat().st_size / 1e6:.0f} MB  "
              f"dx {s['dx']}  dz {s['dz']}  diameter {s['diameter_um']} µm  "
              f"{'bright' if s['fluorescent_label'] == 1 else 'dark'} particles  "
              f"reserves {image.estimated_seconds / 60:.0f} min")
        for text in image.problems:
            print(f"  PROBLEM: {text}")
        for text in image.notes:
            print(f"  Note: {text}")
        if (last := manifest.last(image.key)) and last["status"] in FINAL:
            print("  Rerun: this is a new paid run")
    seconds = sum(i.estimated_seconds for i in chosen if not i.problems)
    print(f"\n{len(chosen)} image(s), at most about {seconds / 3600:.1f} GPU hours "
          f"(about ${seconds / 3600 * 0.72:.2f}). Runs usually need less than what is reserved.")


# ---- Running ----

def run_batch(client, manifest: Manifest, images: list[Image], chosen: list[Image], max_active: int,
              sleep=time.sleep) -> None:
    by_key = {i.key: i for i in images}
    waiting = list(chosen)
    while True:
        # Images removed from the settings file are still followed
        active = [k for k in manifest.images if manifest.last(k)["status"] in ACTIVE]
        for key in active:
            _follow(client, manifest, key, by_key.get(key))
        active = [k for k in active if manifest.last(k)["status"] in ACTIVE]

        while waiting and len(active) < max_active:
            image = waiting[0]
            try:
                remaining = client.gpu_usage()["remainingSeconds"]
            except SignInError:
                raise
            except (GatewayError, KeyError) as exc:
                print(f"  Quota not known, trying again later: {exc}")
                break
            if remaining < image.estimated_seconds:
                if active:
                    break  # finished runs give back what they did not use
                print(f"\nStopped: {remaining / 60:.0f} min of quota left, the next image reserves "
                      f"{image.estimated_seconds / 60:.0f} min. {len(waiting)} image(s) were not submitted.")
                waiting.clear()
                break
            waiting.pop(0)
            print(f"{image.key}: submitting")
            attempt = manifest.add(image)
            _send(client, manifest, attempt, image)
            if attempt["status"] == "refused":
                print(f"  Refused, nothing was started: {attempt['error']}")
                if attempt.get("errorCode") in ("gpu_quota_exceeded", "modal_not_configured"):
                    print(f"  Stopped submitting. {len(waiting)} more image(s) were not submitted.")
                    waiting.clear()
            else:
                active.append(image.key)
        if not active and not waiting:
            return
        sleep(POLL_SECONDS)


def _send(client, manifest: Manifest, attempt: dict, image: Image) -> None:
    attempt["sent"] = attempt.get("sent", 0) + 1
    manifest.save()
    try:
        client.submit_segmentation(attempt["id"], image.path, attempt["settings"])
        attempt["status"] = "Pending"
    except Refused as exc:
        attempt.update(status="refused", error=str(exc), errorCode=exc.code)
    except SignInError:
        raise
    except (GatewayError, OSError) as exc:
        print(f"  {exc}. Checking whether the job exists.")
    manifest.save()


def _follow(client, manifest: Manifest, key: str, image: Image | None) -> None:
    """Update one job. A lost connection changes nothing: it is checked again later."""
    attempt = manifest.last(key)
    try:
        job = client.job(attempt["id"])
        if job is None:
            if attempt["status"] == "sending" and image and attempt.get("sent", 0) < SEND_ATTEMPTS:
                print(f"{key}: the gateway does not have it, sending the same submission again")
                _send(client, manifest, attempt, image)
            elif attempt["status"] == "sending":
                attempt.update(status="refused", error="Could not be sent. The gateway never received it.")
                print(f"{key}: {attempt['error']}")
            else:
                attempt.update(status="Stopped", error="The job no longer exists on the server.")
                print(f"{key}: {attempt['error']}")
            manifest.save()
            return
        if job["status"] not in FINAL:
            if job["status"] != attempt["status"]:
                print(f"{key}: {job['status']}")
            attempt["status"] = job["status"]
            manifest.save()
            return
        attempt["job"] = {k: job.get(k) for k in (
            "objectCount", "coverage", "purity", "warnings", "errorMessage", "biomatchaVersion",
            "submittedAt", "startedAt", "completedAt")}
        if job["status"] == "Completed":
            collect(client, manifest, key, image)
        attempt["status"] = job["status"]
        manifest.save()
        print(f"{key}: {job['status']}, " + (f"{job.get('objectCount')} particles" if job["status"] == "Completed"
                                              else str(job.get("errorMessage"))))
    except SignInError:
        raise
    except GatewayError as exc:
        print(f"{key}: {exc}. Trying again later.")


def collect(client, manifest: Manifest, key: str, image: Image | None) -> None:
    """Save what the review page needs. A missing part does not make the job a failure."""
    attempt = manifest.last(key)
    attempt["missing"] = []
    folder = manifest.path.parent / "previews" / attempt["id"]

    def part(name, action):
        try:
            action()
        except SignInError:
            raise
        except (GatewayError, KeyError, ValueError) as exc:
            attempt["missing"].append(f"{name}: {exc}")

    def previews():
        folder.mkdir(parents=True, exist_ok=True)
        for name in client.preview_names(attempt["id"]):
            if name.endswith(".png"):
                (folder / name).write_bytes(client.preview(attempt["id"], name))

    def sizes():
        answer = client.particle_diameters(attempt["id"])
        particles = answer["particles"]
        inside = [p["diameter"] for p in particles if not p["touchesEdge"]]
        attempt["sizes"] = {"all": [p["diameter"] for p in particles], "inside": inside}

    def reference():
        diameters = read_reference(image.reference)
        attempt["referenceMedian"] = statistics.median(diameters)
        client.set_size_reference(attempt["id"], image.reference.name, diameters)

    def mesh():
        attempt["mesh"] = client.mesh_status(attempt["id"])

    part("Previews", previews)
    part("Particle sizes", sizes)
    part("Mesh status", mesh)
    if image and image.reference:
        part("Size reference", reference)


def refresh(client, manifest: Manifest, images: list[Image]) -> None:
    """Meshes finish after the segmentation. Also try again to get parts that were missing."""
    by_key = {i.key: i for i in images}
    for key in manifest.images:
        attempt = manifest.last(key)
        if attempt["status"] != "Completed" or (attempt.get("mesh") in FINAL and not attempt.get("missing")):
            continue
        try:
            if attempt.get("missing"):
                collect(client, manifest, key, by_key.get(key))
            else:
                attempt["mesh"] = client.mesh_status(attempt["id"])
        except SignInError:
            raise
        except GatewayError as exc:
            print(f"{key}: {exc}")
    manifest.save()


# ---- Command line ----

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, text in (("plan", "check the images and estimate GPU time; submits nothing"),
                       ("run", "submit images, or continue an earlier run"),
                       ("review", "open the review page; submits nothing")):
        command = commands.add_parser(name, help=text)
        command.add_argument("config", type=Path)
        if name != "review":
            command.add_argument("--limit", type=int, help="at most this many new images, spread over the groups")
        if name == "plan":
            command.add_argument("--quota", action="store_true", help="sign in and show the GPU time left")
        if name == "run":
            command.add_argument("--max-active", type=int, default=2, choices=range(1, 5),
                                 help="jobs at the same time (default 2)")
        if name == "review":
            command.add_argument("--offline", action="store_true", help="do not sign in to update mesh status")
    args = parser.parse_args(argv)
    if getattr(args, "limit", None) is not None and args.limit < 0:
        parser.error("--limit cannot be negative")
    try:
        return _run_command(args)
    except KeyboardInterrupt:
        print("\nStopped. Submitted jobs continue on the server. Use the same command to follow them again.")
        return 130
    except (GatewayError, ValueError, KeyError, OSError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


def _run_command(args) -> int:
    batch = load_batch(args.config)
    if args.command == "review":
        from review_page import serve
        with lock(batch.output):
            manifest = Manifest(batch.output)
            if not args.offline and manifest.images:
                client = GatewayClient(batch.url)
                client.sign_in()
                refresh(client, manifest, batch.images)
            serve(manifest, batch.url)
        return 0

    manifest = Manifest(batch.output)
    chosen = choose(batch.images, manifest, args.limit)
    print(f"{len(batch.images)} image(s) in the batch. Reading {len(chosen)}; "
          "files that are only in the cloud are downloaded now.")
    for image in chosen:
        check_image(image)
    print_plan(chosen, manifest)
    if args.command == "plan":
        if args.quota:
            client = GatewayClient(batch.url)
            client.sign_in()
            print(_quota_text(client.gpu_usage()))
        print("Nothing was submitted.")
        return 0

    if any(i.problems for i in chosen):
        raise ValueError("Fix the problems above, or exclude those images, first.")
    with lock(batch.output):
        manifest.reload()
        chosen = [i for i in chosen if manifest.needs_job(i.key)]
        client = GatewayClient(batch.url)
        client.sign_in()
        if chosen:
            if not client.cellpose_available():
                raise ValueError("Cellpose is not available on this server.")
            print(_quota_text(client.gpu_usage()))
            if input(f"Submit {len(chosen)} image(s) to {batch.url}? This uses paid GPU time. "
                     "Type yes: ").strip() != "yes":
                print("Nothing was submitted.")
                return 0
        run_batch(client, manifest, batch.images, chosen, args.max_active)
    unfinished = [i.key for i in chosen if (manifest.last(i.key) or {}).get("status") != "Completed"]
    if unfinished:
        print(f"\nNOT COMPLETED: {len(unfinished)} of {len(chosen)} image(s)", *unfinished, sep="\n  ")
        return 1
    print("\nFinished. Next: python batch_segmentation.py review", args.config)
    return 0


def _quota_text(usage: dict) -> str:
    return (f"Your quota: {usage['remainingSeconds'] / 60:.0f} of {usage['limitSeconds'] / 60:.0f} min left, "
            f"resets {str(usage['resetsAt'])[:10]} (UTC).")


if __name__ == "__main__":
    sys.exit(main())
