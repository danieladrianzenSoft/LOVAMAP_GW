"""No network and no real jobs: the gateway is a fake."""

import json
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import pytest
import requests
import tifffile

sys.path.insert(0, str(Path(__file__).parents[1]))
import batch_segmentation as bs
import gateway_client as gc
from review_page import make_server


@pytest.fixture
def config(tmp_path):
    for name in ("small/a1.tif", "small/a2.tif", "small/a1_pores.tif", "tiny/b1.tif", "tiny/b2.tif"):
        path = tmp_path / "in" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        tifffile.imwrite(path, np.zeros((3, 8, 8), np.uint8), imagej=True, resolution=(0.5, 0.5),
                         metadata={"unit": "um", "spacing": 2.5, "axes": "ZYX"})
    (tmp_path / "ref.csv").write_text("diameter\n190\n200\n210\n")
    file = tmp_path / "batch.toml"
    file.write_text("""
input = "in"
output = "out"
[defaults]
dx = 2.0
dz = 2.5
[[groups]]
name = "small"
files = "small/*.tif"
exclude = ["small/*pores*"]
diameter_um = 200
reference_csv = "ref.csv"
[[groups]]
name = "tiny"
files = "tiny/*.tif"
diameter_um = 90
""")
    return file


bs_run = bs.run_batch


class FakeGateway:
    """Answers like the gateway. `on_submit` can raise, before or after the job is saved."""

    def __init__(self, remaining=18000):
        self.jobs, self.submissions, self.references = {}, [], {}
        self.remaining, self.most_active = remaining, 0
        self.before = self.after = None

    def gpu_usage(self):
        return {"remainingSeconds": self.remaining, "limitSeconds": 18000, "resetsAt": "2027-01-01T00:00:00Z"}

    def submit_segmentation(self, job_id, path, settings):
        self.submissions.append(job_id)
        if self.before:
            self.before()
        self.jobs.setdefault(job_id, ["Pending", "Running", "Completed"])
        self.most_active = max(self.most_active, sum(len(s) > 1 for s in self.jobs.values()))
        if self.after:
            self.after()
        return True

    def job(self, job_id):
        if job_id not in self.jobs:
            return None
        states = self.jobs[job_id]
        return {"status": states.pop(0) if len(states) > 1 else states[0], "objectCount": 7, "coverage": 0.9}

    def preview_names(self, job_id):
        return ["input_slice_50.png", "segmented_slice_50.png", "preview_info.json"]

    def preview(self, job_id, name):
        return b"png"

    def particle_diameters(self, job_id):
        return {"particles": [{"diameter": 100, "touchesEdge": True}, {"diameter": 200, "touchesEdge": False}]}

    def mesh_status(self, job_id):
        return "Pending"

    def set_size_reference(self, job_id, name, diameters):
        self.references[job_id] = (name, diameters)


def go(config, gateway, limit=None, max_active=2):
    batch = bs.load_batch(config)
    manifest = bs.Manifest(batch.output)
    chosen = bs.choose(batch.images, manifest, limit)
    for image in chosen:
        bs.check_image(image)
        assert not image.problems and not image.notes
    bs.run_batch(gateway, manifest, batch.images, chosen, max_active, sleep=lambda s: None)
    return bs.Manifest(batch.output)


def test_limit_is_spread_over_groups_and_excludes_apply(config):
    batch = bs.load_batch(config)
    manifest = bs.Manifest(batch.output)
    assert [i.key for i in batch.images] == ["small/a1.tif", "small/a2.tif", "tiny/b1.tif", "tiny/b2.tif"]
    assert [i.key for i in bs.choose(batch.images, manifest, 3)] == ["small/a1.tif", "tiny/b1.tif", "small/a2.tif"]
    assert batch.images[0].settings["diameter_um"] == 200 and batch.images[2].settings["diameter_um"] == 90


def test_full_run_then_nothing_left(config):
    gateway = FakeGateway()
    manifest = go(config, gateway)
    assert len(gateway.submissions) == 4 and gateway.most_active == 2
    first = manifest.last("small/a1.tif")
    assert first["status"] == "Completed" and first["sizes"] == {"all": [100, 200], "inside": [200]}
    assert first["referenceMedian"] == 200 and first["missing"] == []
    assert gateway.references[first["id"]] == ("ref.csv", [190, 200, 210])
    assert (manifest.path.parent / "previews" / first["id"] / "input_slice_50.png").read_bytes() == b"png"
    go(config, gateway)
    assert len(gateway.submissions) == 4


def test_id_is_saved_before_sending(config):
    gateway, seen = FakeGateway(), []
    path = bs.load_batch(config).output / "manifest.json"
    gateway.before = lambda: seen.append(gateway.submissions[-1] in path.read_text())
    go(config, gateway, limit=1)
    assert seen == [True]


@pytest.mark.parametrize("moment, sends", [("before", 2), ("after", 1)])
def test_lost_answer_never_uses_a_second_id(config, moment, sends):
    gateway = FakeGateway()

    def lose_once():
        setattr(gateway, moment, None)
        raise gc.GatewayError("lost")

    setattr(gateway, moment, lose_once)
    manifest = go(config, gateway, limit=1)
    assert len(gateway.submissions) == sends and len(set(gateway.submissions)) == 1
    assert manifest.last("small/a1.tif")["status"] == "Completed"


def test_stopped_while_sending_continues_with_the_same_id(config):
    gateway = FakeGateway()

    def stop():
        gateway.after = None
        raise KeyboardInterrupt

    gateway.after = stop
    with pytest.raises(KeyboardInterrupt):
        go(config, gateway, limit=1)
    manifest = go(config, gateway, limit=0)
    assert len(gateway.submissions) == 1 and manifest.last("small/a1.tif")["status"] == "Completed"


def test_sending_gives_up_after_three_attempts(config):
    gateway = FakeGateway()

    def fail():
        raise gc.GatewayError("down")

    gateway.before = fail
    manifest = go(config, gateway, limit=1)
    assert len(gateway.submissions) == 3 and manifest.last("small/a1.tif")["status"] == "refused"


def test_refused_gets_a_new_id_next_time_and_quota_stops_the_batch(config):
    gateway = FakeGateway()

    def refuse():
        raise gc.Refused("no quota", "gpu_quota_exceeded")

    gateway.before = refuse
    go(config, gateway)
    assert len(gateway.submissions) == 1
    gateway.before = None
    go(config, gateway, limit=1)
    assert len(set(gateway.submissions)) == 2


def test_too_little_quota_submits_nothing(config):
    gateway = FakeGateway(remaining=599)
    go(config, gateway)
    assert gateway.submissions == []


def test_failed_run_is_only_repeated_after_a_mark(config):
    gateway = FakeGateway()
    gateway.after = lambda: gateway.jobs.update({gateway.submissions[-1]: ["Failed"]})
    go(config, gateway, limit=1)
    batch = bs.load_batch(config)
    manifest = bs.Manifest(batch.output)
    assert "small/a1.tif" not in [i.key for i in bs.choose(batch.images, manifest, None)]
    manifest.last("small/a1.tif")["mark"] = "rerun"
    assert bs.choose(batch.images, manifest, 1)[0].key == "small/a1.tif"


def test_missing_previews_do_not_fail_the_job(config):
    gateway = FakeGateway()

    def broken(job_id):
        raise gc.GatewayError("HTTP 502")

    gateway.preview_names = broken
    attempt = go(config, gateway, limit=1).last("small/a1.tif")
    assert attempt["status"] == "Completed" and attempt["missing"] == ["Previews: HTTP 502"]


@pytest.mark.parametrize("shape, kwargs, problem", [
    ((2, 3, 8, 8), {"imagej": True, "metadata": {"axes": "ZCYX"}}, "single-channel"),
    ((8, 8), {}, "single-channel"),
])
def test_wrong_images_are_problems(config, tmp_path, shape, kwargs, problem):
    tifffile.imwrite(tmp_path / "in/small/a1.tif", np.zeros(shape, np.uint8), **kwargs)
    image = bs.load_batch(config).images[0]
    bs.check_image(image)
    assert any(problem in p for p in image.problems)


def test_pixel_size_conflict_and_leica_centimetres(config, tmp_path):
    tifffile.imwrite(tmp_path / "in/small/a1.tif", np.zeros((3, 8, 8), np.uint8), photometric="minisblack",
                     metadata=None, resolution=(8800, 8800), resolutionunit="CENTIMETER")
    image = bs.load_batch(config).images[0]
    bs.check_image(image)
    assert any(n.startswith("CONFLICT: dx is 1.1364") for n in image.notes)
    assert "dz is not in the file" in image.notes


def test_estimate_is_the_same_as_core():
    image = bs.Image("a", Path("a"), "g", {}, shape=(201, 1024, 1024))
    assert image.estimated_seconds == 2529


def test_plan_submits_nothing_and_run_needs_yes(config, monkeypatch, capsys):
    monkeypatch.setattr(bs, "GatewayClient", lambda url: pytest.fail("plan must not sign in"))
    assert bs.main(["plan", str(config)]) == 0
    assert "Nothing was submitted" in capsys.readouterr().out

    gateway = FakeGateway()
    gateway.sign_in, gateway.cellpose_available = lambda: None, lambda: True
    monkeypatch.setattr(bs, "GatewayClient", lambda url: gateway)
    monkeypatch.setattr("builtins.input", lambda text: "y")
    assert bs.main(["run", str(config)]) == 0
    assert gateway.submissions == []

    monkeypatch.setattr("builtins.input", lambda text: "yes")
    monkeypatch.setattr(bs.time, "sleep", lambda s: None)
    gateway.before = lambda: (_ for _ in ()).throw(gc.Refused("wrong", None))
    assert bs.main(["run", str(config), "--limit", "1"]) == 1
    assert "NOT COMPLETED: 1 of 1" in capsys.readouterr().out
    gateway.before = None
    monkeypatch.setattr(bs, "run_batch", lambda *a: bs_run(*a[:5], sleep=lambda s: None))
    assert bs.main(["run", str(config), "--limit", "1"]) == 0
    assert "Finished" in capsys.readouterr().out


# ---- The HTTP client ----

class Session:
    def __init__(self, *answers):
        self.answers, self.calls, self.uploads = list(answers), [], []

    def _next(self, method, url, kwargs):
        self.calls.append((method, url, kwargs))
        if "data" in kwargs:
            self.uploads.append(b"".join(kwargs["data"]))
            assert len(self.uploads[-1]) == len(kwargs["data"])
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        response = requests.Response()
        response.status_code = answer[0]
        response._content = answer[1] if isinstance(answer[1], bytes) else json.dumps(answer[1]).encode()
        return response

    def post(self, url, **kwargs):
        return self._next("POST", url, kwargs)

    def request(self, method, url, **kwargs):
        return self._next(method, url, kwargs)


LOGIN = (200, {"data": {"accessToken": "secret-token"}})
SETTINGS = {"object_name": "microgel", "diameter_um": 200, "dx": 1.0, "dz": 2.5, "fluorescent_label": 1,
            "resolution": "normal"}


def submit(tmp_path, monkeypatch, *answers):
    monkeypatch.setenv("LOVAMAP_EMAIL", "a@b.c")
    monkeypatch.setenv("LOVAMAP_PASSWORD", "hunter2")
    (tmp_path / "x.tif").write_bytes(b"image")
    session = Session(LOGIN, *answers)
    client = gc.GatewayClient("https://example.org", session)
    client.sign_in()
    return client, session, lambda: client.submit_segmentation("id-1", tmp_path / "x.tif", SETTINGS)


def test_expired_token_signs_in_again_with_the_same_id(tmp_path, monkeypatch):
    _, session, send = submit(tmp_path, monkeypatch, (401, {}), LOGIN, (201, {"statusCode": 201}))
    assert send() is True
    assert session.uploads == [session.uploads[0]] * 2
    assert b"id-1" in session.uploads[0] and b"image" in session.uploads[0]


@pytest.mark.parametrize("answer, expected", [
    ((429, {"statusCode": 429, "message": "quota", "errorCode": "gpu_quota_exceeded"}), gc.Refused),
    ((400, {"title": "Validation", "errors": {"Dx": ["required"]}}), gc.Refused),
    ((503, {"statusCode": 503, "message": "Nothing was submitted."}), gc.Refused),
    ((413, b"<html>"), gc.Refused),
    ((503, b"<html>"), gc.GatewayError),
    ((504, b"<html>"), gc.GatewayError),
    ((500, {"statusCode": 500}), gc.GatewayError),
    (requests.ConnectionError("reset"), gc.GatewayError),
])
def test_only_clear_refusals_count_as_refused(tmp_path, monkeypatch, answer, expected):
    _, _, send = submit(tmp_path, monkeypatch, answer)
    with pytest.raises(gc.GatewayError) as error:
        send()
    assert type(error.value) is expected


def test_202_is_not_confirmed(tmp_path, monkeypatch):
    assert submit(tmp_path, monkeypatch, (202, {}))[2]() is False


def test_password_is_not_sent_without_https():
    with pytest.raises(ValueError):
        gc.GatewayClient("http://lovamap.com")
    gc.GatewayClient("http://localhost:5000")


def test_unsafe_preview_names_are_ignored(tmp_path, monkeypatch):
    client, _, _ = submit(tmp_path, monkeypatch, (200, {"files": ["../x.png", "/etc/x.png", "ok_1.png", ".."]}))
    assert client.preview_names("id") == ["ok_1.png"]


# ---- The review page ----

def test_review_page_saves_marks_and_escapes(config):
    manifest = go(config, FakeGateway(), limit=1)
    attempt = manifest.last("small/a1.tif")
    attempt["job"]["warnings"] = ["<script>alert(1)</script>"]
    server = make_server(manifest, "https://example.org")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def post(token, mark):
        body = json.dumps({"id": attempt["id"], "mark": mark}).encode()
        try:
            return urllib.request.urlopen(urllib.request.Request(
                base + "/mark", body, {"X-Review": token})).status
        except urllib.error.HTTPError as exc:
            return exc.code

    try:
        page = urllib.request.urlopen(base).read().decode()
        token = page.split('TOKEN="')[1].split('"')[0]
        assert "&lt;script&gt;alert" in page and "<script>alert" not in page
        assert "only calculated for binarized images" in page and "median 200 µm" in page
        picture = f"{base}/previews/{attempt['id']}/input_slice_50.png"
        assert urllib.request.urlopen(picture).read() == b"png"
        assert (post("wrong", "good"), post(token, "nonsense"), post(token, "rerun")) == (403, 400, 200)
        assert bs.Manifest(manifest.path.parent).last("small/a1.tif")["mark"] == "rerun"
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(urllib.request.Request(base, headers={"Host": "evil.example"}))
    finally:
        server.shutdown()
        server.server_close()


# ---- Uploads ----

@pytest.fixture
def slow_server(tmp_path):
    """An HTTPS server that takes about 3 s to read a 12 MB upload, without ever pausing for long."""
    import http.server
    import ssl
    import subprocess
    import time

    cert, key = tmp_path / "cert.pem", tmp_path / "key.pem"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj",
                    "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", cert],
                   check=True, capture_output=True)
    received = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            left, body = int(self.headers["Content-Length"]), b""
            while left:
                part = self.rfile.read(min(left, 400_000))
                if not part:
                    return
                body, left = body + part, left - len(part)
                time.sleep(0.1)
            received.update(body=body, type=self.headers["Content-Type"])
            self.send_response(201)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("localhost", 0), Handler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    session = requests.Session()
    session.verify = str(cert)
    yield f"https://localhost:{server.server_port}", session, received
    server.shutdown()
    server.server_close()


def test_connect_timeout_does_not_limit_the_whole_upload(slow_server, tmp_path, monkeypatch):
    import email.parser
    import email.policy

    url, session, received = slow_server
    monkeypatch.setattr(gc, "UPLOAD_TIMEOUT", (1, 30))  # far shorter than the upload
    image = tmp_path / 'my "best" µ.tif'
    image.write_bytes(bytes(range(256)) * 47_000)
    assert gc.GatewayClient(url, session).submit_segmentation("id-1", image, SETTINGS) is True

    message = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(
        b"Content-Type: " + received["type"].encode() + b"\r\n\r\n" + received["body"])
    parts = {p.get_param("name", header="content-disposition"): p for p in message.iter_parts()}
    assert parts["TifFile"].get_payload(decode=True) == image.read_bytes()
    assert parts["SubmissionId"].get_payload(decode=True) == b"id-1"
    assert parts["DiameterUm"].get_payload(decode=True) == b"200"
