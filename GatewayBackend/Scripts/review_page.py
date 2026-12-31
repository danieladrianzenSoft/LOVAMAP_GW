"""The review page: a web server that only this computer can reach. It saves marks in the manifest."""

from __future__ import annotations

import json
import re
import secrets
import statistics
import webbrowser
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

MARKS = ("good", "bad", "rerun")
PREVIEW = re.compile(r"/previews/([0-9a-f-]{36})/([\w-]+\.png)")

STYLE = """
body{font:15px/1.45 system-ui,sans-serif;margin:0;background:#f5f6f5;color:#1d2521}
header,main{max-width:1200px;margin:auto;padding:16px}
article{background:#fff;border:1px solid #d9dedb;border-radius:8px;padding:16px;margin-bottom:20px}
h1{font-size:22px;margin:0}h2{font-size:17px;margin:0;overflow-wrap:anywhere}
.pairs{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:12px 0}
figure{margin:0}figcaption{font-size:13px;color:#56615b}img{width:100%;display:block;margin-bottom:4px;background:#000}
dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 16px;margin:0}dt{color:#56615b}dd{margin:0}
.warn{color:#8a4b00}button{font:inherit;padding:6px 16px;margin:12px 8px 0 0;border:1px solid #8a958f;
border-radius:6px;background:#fff;cursor:pointer}button[aria-pressed=true]{background:#1f6b4a;color:#fff}
@media(max-width:700px){.pairs{grid-template-columns:1fr}}
"""
SCRIPT = """
document.addEventListener('click', async e => {
  const b = e.target.closest('button[data-mark]'); if (!b) return;
  const mark = b.getAttribute('aria-pressed') === 'true' ? null : b.dataset.mark;
  const r = await fetch('/mark', {method: 'POST', headers: {'X-Review': TOKEN},
    body: JSON.stringify({id: b.dataset.id, mark})}).catch(() => null);
  if (!r || !r.ok) return alert('The mark was not saved. Is the review command still running?');
  b.parentElement.querySelectorAll('button').forEach(x =>
    x.setAttribute('aria-pressed', String(x.dataset.mark === mark)));
});
"""


def _percent(value) -> str:
    return f"{value:.0%}" if value is not None else ""


def _sizes(attempt: dict) -> str:
    sizes = attempt.get("sizes")
    if not sizes or not sizes["all"]:
        return "not available"
    cut = len(sizes["all"]) - len(sizes["inside"])
    text = f"median {statistics.median(sizes['all']):.0f} µm (all {len(sizes['all'])})"
    if sizes["inside"]:
        text += f", {statistics.median(sizes['inside']):.0f} µm without the {cut} at the image edge"
    if attempt.get("referenceMedian"):
        text += f"; reference median {attempt['referenceMedian']:.0f} µm"
    return text


def _card(key: str, attempt: dict, number: int, folder: Path, url: str) -> str:
    job, s = attempt.get("job") or {}, attempt["settings"]
    rows = [("Status", attempt["status"])]
    if attempt["status"] == "Completed":
        rows += [
            ("Particles", job.get("objectCount")),
            ("Sizes", _sizes(attempt)),
            ("Coverage", _percent(job.get("coverage")) or "not available"),
            ("Purity", _percent(job.get("purity"))
             or "not available (it is only calculated for binarized images)"),
            ("Particle mesh", attempt.get("mesh") or "not known yet"),
        ]
    rows.append(("Settings", f"diameter {s['diameter_um']} µm, dx {s['dx']}, dz {s['dz']}, "
                             f"{'bright' if s['fluorescent_label'] == 1 else 'dark'} particles"))
    if number > 1:
        rows.append(("Attempt", number))
    details = "".join(f"<dt>{escape(n)}</dt><dd>{escape(str(v))}</dd>" for n, v in rows)
    warnings = [*(job.get("warnings") or []), *attempt.get("missing", [])]
    warnings += [t for t in (attempt.get("error"), job.get("errorMessage")) if t]
    notes = "".join(f'<p class="warn">{escape(str(w))}</p>' for w in warnings)

    pictures = ""
    for depth in ("25", "50", "75"):
        both = ""
        for kind, label in (("input", "Input"), ("segmented", "Segmented")):
            name = f"{kind}_slice_{depth}.png"
            if (folder / attempt["id"] / name).is_file():
                both += (f'<img loading="lazy" src="/previews/{attempt["id"]}/{name}" '
                         f'alt="{label} at {depth}% depth">')
        if both:
            pictures += f"<figure>{both}<figcaption>{depth}% depth: input, then segmented</figcaption></figure>"

    buttons = ""
    if attempt["status"] in ("Completed", "Failed", "Stopped"):
        buttons = "<div>" + "".join(
            f'<button data-id="{attempt["id"]}" data-mark="{m}" '
            f'aria-pressed="{str(attempt.get("mark") == m).lower()}">{m.capitalize()}</button>'
            for m in MARKS) + "</div>"
    link = "" if attempt["status"] in ("refused", "sending") else (
        f'<p><a href="{escape(url)}/jobs/{attempt["id"]}" target="_blank" rel="noreferrer">Open the job page</a></p>')
    return (f"<article><h2>{escape(key)}</h2><div class=pairs>{pictures}</div><dl>{details}</dl>"
            f"{notes}{buttons}{link}</article>")


def render(manifest, url: str, token: str) -> str:
    folder = manifest.path.parent / "previews"
    cards = "".join(
        _card(key, entry["attempts"][-1], len(entry["attempts"]), folder, url)
        for key, entry in manifest.images.items() if entry["attempts"])
    return (f'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
            f"<title>Batch review</title><style>{STYLE}</style><header><h1>Batch review</h1>"
            f"<p>Marks are saved at once. Rerun only takes effect with the next run command, and is a new paid run.</p>"
            f"</header><main>{cards or '<p>No images have been submitted yet.</p>'}</main>"
            f"<script>const TOKEN={json.dumps(token)};{SCRIPT}</script></html>")


def make_server(manifest, url: str, port: int = 0) -> HTTPServer:
    token = secrets.token_urlsafe(24)

    class Handler(BaseHTTPRequestHandler):
        def _answer(self, status: int, body: bytes = b"", kind: str = "text/plain") -> None:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _is_local(self) -> bool:
            # Other websites cannot reach the page through a domain name that points here
            return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

        def do_GET(self) -> None:
            if not self._is_local():
                return self._answer(403)
            if self.path == "/":
                return self._answer(200, render(manifest, url, token).encode(), "text/html; charset=utf-8")
            if match := PREVIEW.fullmatch(self.path):
                file = manifest.path.parent / "previews" / match[1] / match[2]
                if file.is_file():
                    return self._answer(200, file.read_bytes(), "image/png")
            self._answer(404)

        def do_POST(self) -> None:
            if not self._is_local() or self.path != "/mark" or \
                    not secrets.compare_digest(self.headers.get("X-Review", ""), token):
                return self._answer(403)
            try:
                body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 1000)))
                wanted, mark = body["id"], body["mark"]
            except (ValueError, KeyError, TypeError):
                return self._answer(400)
            attempt = next((e["attempts"][-1] for e in manifest.images.values()
                            if e["attempts"] and e["attempts"][-1]["id"] == wanted), None)
            if attempt is None or (mark is not None and mark not in MARKS):
                return self._answer(400)
            attempt["mark"] = mark
            manifest.save()
            self._answer(200)

        def log_message(self, *args) -> None:
            pass

    return HTTPServer(("127.0.0.1", port), Handler)


def serve(manifest, url: str) -> None:
    server = make_server(manifest, url)
    address = f"http://127.0.0.1:{server.server_port}/"
    print(f"Review page: {address}\nPress Ctrl+C when you are done.")
    webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nMarks are saved.")
    finally:
        server.server_close()
