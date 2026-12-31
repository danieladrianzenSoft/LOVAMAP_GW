"""Small client for the gateway API, for scripts that submit jobs as a normal user.

The password and token stay in memory: they are never written to a file or printed.
"""

from __future__ import annotations

import getpass
import io
import os
import re
import uuid
from pathlib import Path
from urllib.parse import quote, urlsplit

import requests
from urllib3.filepost import encode_multipart_formdata

DEFAULT_URL = "https://lovamap.com"
# Seconds without progress: while connecting or sending, and while waiting for the answer. The gateway waits up to 600 s for core, and nginx 660 s.
UPLOAD_TIMEOUT = (30, 700)
SAFE_NAME = re.compile(r"[\w-][\w.-]*")


class GatewayError(Exception):
    """The gateway could not be reached, or its answer could not be used."""


class SignInError(GatewayError):
    pass


class Refused(GatewayError):
    """The gateway definitely did not start a job."""

    def __init__(self, message: str, code: str | None = None):
        super().__init__(message)
        self.code = code


class _Upload:
    """A form with one file, sent in small pieces.

    Python counts the timeout for each piece it sends. Sent as one piece, as requests does with `files=`,
    the whole upload would have to finish within that time.
    """

    def __init__(self, fields: dict, name: str, file, content_type: str):
        marker = uuid.uuid4().hex
        form, self.content_type = encode_multipart_formdata(
            {**fields, name: (Path(file.name).name, marker, content_type)})
        self._before, self._after = form.split(marker.encode())
        self._file = file
        self._length = len(self._before) + os.fstat(file.fileno()).st_size + len(self._after)
        self.restart()

    def restart(self) -> None:
        self._file.seek(0)
        self._parts = iter((io.BytesIO(self._before), self._file, io.BytesIO(self._after)))
        self._part = next(self._parts)

    def read(self, size: int = -1) -> bytes:
        while self._part is not None:
            if data := self._part.read(size):
                return data
            self._part = next(self._parts, None)
        return b""

    def __len__(self) -> int:
        return self._length

    def __iter__(self):  # requests only streams a body that can be iterated
        return iter(lambda: self.read(65536), b"")


class GatewayClient:
    def __init__(self, url: str = DEFAULT_URL, session: requests.Session | None = None):
        parts = urlsplit(url)
        local = parts.hostname in ("localhost", "127.0.0.1")
        if parts.scheme != "https" and not local:
            raise ValueError("The gateway URL must start with https://, because your password is sent to it.")
        self.url = url.rstrip("/")
        self._session = session or requests.Session()
        self._email = self._password = self._token = None

    # ---- Signing in ----

    def sign_in(self) -> None:
        self._email = os.environ.get("LOVAMAP_EMAIL") or input("LOVAMAP email: ").strip()
        self._password = os.environ.get("LOVAMAP_PASSWORD") or getpass.getpass("LOVAMAP password: ")
        self._get_token()

    def _get_token(self) -> None:
        try:
            response = self._session.post(
                f"{self.url}/api/auth/login", json={"email": self._email, "password": self._password}, timeout=60)
        except requests.RequestException as exc:
            raise GatewayError(f"Could not reach {self.url}: {type(exc).__name__}") from None
        body = _json(response)
        if response.status_code in (400, 401, 403):
            # Not retried: the account is paused after 5 failed attempts.
            raise SignInError(body.get("message") or "Sign-in was refused.")
        token = (body.get("data") or {}).get("accessToken")
        if not response.ok or not token:
            raise GatewayError(f"Sign-in answered HTTP {response.status_code}.")
        self._token = token

    def _call(self, method: str, path: str, *, timeout=120, headers=None, **kwargs) -> requests.Response:
        """Tokens last 60 minutes and cannot be renewed, so sign in again once on a 401."""
        for attempt in range(2):
            if isinstance(kwargs.get("data"), _Upload):
                kwargs["data"].restart()
            try:
                response = self._session.request(
                    method, f"{self.url}/api/jobs{path}", timeout=timeout,
                    headers={**(headers or {}), "Authorization": f"Bearer {self._token}"}, **kwargs)
            except requests.RequestException as exc:
                raise GatewayError(f"No answer from the gateway: {type(exc).__name__}, {exc}") from None
            if response.status_code != 401 or attempt:
                return response
            self._get_token()
        raise AssertionError("unreachable")

    def _get(self, path: str, missing_ok: bool = False) -> requests.Response | None:
        response = self._call("GET", path)
        if response.status_code == 404 and missing_ok:
            return None
        if not response.ok:
            raise GatewayError(_json(response).get("message") or f"HTTP {response.status_code} for {path}")
        return response

    # ---- Jobs ----

    def cellpose_available(self) -> bool:
        versions = _json(self._get("/tool-versions"))
        return (versions.get("biomatcha") or {}).get("modalConfigured") is True

    def gpu_usage(self) -> dict:
        return _json(self._get("/gpu-usage"))["data"]

    def submit_segmentation(self, submission_id: str, image: Path, settings: dict) -> bool:
        """Submit an image to Cellpose (BioMATCHA). Each run is billed.

        Returns True if core has the job and False if that is not known yet. Raises Refused if there is
        no run. After False or any other GatewayError, only send again with the SAME submission ID: it can
        never start a second run.
        """
        fields = {
            "SubmissionId": submission_id,
            "ObjectName": settings["object_name"],
            "DiameterUm": str(settings["diameter_um"]),
            "Dx": str(settings["dx"]),
            "Dz": str(settings["dz"]),
            "FluorescentLabel": str(settings["fluorescent_label"]),
            "Resolution": settings["resolution"],
        }
        with image.open("rb") as file:
            upload = _Upload(fields, "TifFile", file, "image/tiff")
            response = self._call("POST", "/submit-biomatcha-job", data=upload,
                                  headers={"Content-Type": upload.content_type}, timeout=UPLOAD_TIMEOUT)
        if response.status_code in (200, 201):
            return True
        if response.status_code == 202:
            return False
        body = _json(response)
        message = body.get("message") or body.get("title") or f"HTTP {response.status_code}"
        if body.get("errors"):  # ASP.NET's own answer to a wrong field
            message += f" {body['errors']}"
        from_gateway = body.get("statusCode") == response.status_code
        refused = 400 <= response.status_code < 500 and response.status_code not in (401, 408)
        if refused or (response.status_code == 503 and from_gateway):
            raise Refused(message, body.get("errorCode"))
        raise GatewayError(f"Unclear answer to the submission: {message}")

    def job(self, job_id: str) -> dict | None:
        response = self._get(f"/{job_id}", missing_ok=True)
        return None if response is None else _json(response)

    def preview_names(self, job_id: str) -> list[str]:
        response = self._get(f"/{job_id}/previews", missing_ok=True)
        files = _json(response).get("files") if response is not None else None
        return [n for n in files or [] if isinstance(n, str) and SAFE_NAME.fullmatch(n)]

    def preview(self, job_id: str, name: str) -> bytes:
        return self._get(f"/{job_id}/previews/{quote(name)}").content

    def particle_diameters(self, job_id: str) -> dict:
        return _json(self._get(f"/{job_id}/particle-diameters"))

    def mesh_status(self, job_id: str) -> str | None:
        return (_json(self._get(f"/{job_id}/mesh-status")).get("data") or {}).get("particleMeshStatus")

    def set_size_reference(self, job_id: str, name: str, diameters: list[float]) -> None:
        response = self._call("PUT", f"/{job_id}/size-reference", json={"fileName": name, "diameters": diameters})
        if not response.ok:
            raise GatewayError(_json(response).get("message") or f"HTTP {response.status_code}")


def _json(response: requests.Response) -> dict:
    try:
        body = response.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}
