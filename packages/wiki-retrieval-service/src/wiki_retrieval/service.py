"""HTTP surface of the Retrieval Service.

Deliberately the Python standard library: the service is a thin boundary around an
existing implementation, it binds loopback only, and adding a web framework would
add a dependency surface to the one component that sits closest to the immutable
source corpus.
"""

from __future__ import annotations

import hmac
import json
import logging
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

from . import bounds
from .corpus import FinderPool
from .errors import ServiceError, unauthorized
from .operations import Operations

SCHEMA_VERSION = "1"
MAX_REQUEST_BYTES = 64 * 1024

logger = logging.getLogger("wiki_retrieval")

Handler = Callable[[dict[str, Any]], "tuple[dict[str, Any], str]"]


class RetrievalService:
    """Routing and envelope construction, independent of the HTTP server."""

    def __init__(self, corpus_root: Path, token: str, pool_size: int = 4):
        if not token:
            raise ValueError("A bearer token is required; the service refuses to run unauthenticated")
        self.pool = FinderPool(corpus_root, size=pool_size)
        self.operations = Operations(self.pool)
        self._token = token
        self._routes: dict[str, Handler] = {
            "/v1/resolve": self.operations.resolve,
            "/v1/sources": self.operations.sources,
            "/v1/search": self.operations.search,
            "/v1/read": self.operations.read,
            "/v1/facets": self.operations.facets,
            "/v1/dependency-context": self.operations.dependency_context,
            "/v1/doctor": self.operations.doctor,
        }

    def authorize(self, header: str | None) -> None:
        expected = f"Bearer {self._token}"
        if not header or not hmac.compare_digest(header, expected):
            raise unauthorized()

    def health(self) -> dict[str, Any]:
        return {
            "ok": True,
            "schema_version": SCHEMA_VERSION,
            "corpus_revision": self.pool.revision(),
            "operation": "healthz",
            "data": {"corpus_root": str(self.pool.corpus_root), "projection_id": "novosense-mcu-corpus"},
        }

    def dispatch(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        handler = self._routes.get(path)
        if handler is None:
            raise ServiceError(404, "INVALID_REQUEST", f"Unknown operation {path}")
        data, revision = handler(payload)
        return {
            "ok": True,
            "schema_version": SCHEMA_VERSION,
            "corpus_revision": revision,
            "operation": path.rsplit("/", 1)[-1],
            "data": data,
        }

    def close(self) -> None:
        self.pool.close()


def encode_response(payload: dict[str, Any]) -> bytes:
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    if not bounds.response_within_limit(encoded):
        replacement = {
            "ok": False,
            "schema_version": SCHEMA_VERSION,
            "corpus_revision": payload.get("corpus_revision", "unknown"),
            "operation": payload.get("operation", "unknown"),
            "error": {
                "code": "OUTPUT_BUDGET_EXCEEDED",
                "message": f"Response exceeded {bounds.MAX_RESPONSE_BYTES} bytes; narrow the query or reduce the limit",
            },
        }
        return json.dumps(replacement, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return encoded


def make_request_handler(service: RetrievalService) -> type[BaseHTTPRequestHandler]:
    class RequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "wiki-retrieval/1.0"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 - signature fixed by the stdlib
            logger.info("%s %s", self.address_string(), format % args)

        def do_GET(self) -> None:  # noqa: N802 - signature fixed by the stdlib
            if self.path.split("?", 1)[0] != "/healthz":
                self._send_error(ServiceError(404, "INVALID_REQUEST", "Only /healthz accepts GET"))
                return
            try:
                self._send(200, service.health())
            except ServiceError as error:
                self._send_error(error)
            except Exception as error:  # pragma: no cover - defensive boundary
                logger.exception("health check failed")
                self._send_error(ServiceError(503, "RETRIEVAL_UNAVAILABLE", str(error)))

        def do_POST(self) -> None:  # noqa: N802 - signature fixed by the stdlib
            path = self.path.split("?", 1)[0]
            try:
                service.authorize(self.headers.get("Authorization"))
                payload = self._read_json()
                self._send(200, service.dispatch(path, payload))
            except ServiceError as error:
                self._send_error(error)
            except Exception as error:  # pragma: no cover - defensive boundary
                logger.exception("request failed: %s", path)
                self._send_error(ServiceError(500, "RETRIEVAL_UNAVAILABLE", str(error)))

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_REQUEST_BYTES:
                raise ServiceError(413, "INVALID_REQUEST", "Request body too large")
            if length == 0:
                return {}
            try:
                parsed = json.loads(self.rfile.read(length).decode("utf-8"))
            except (UnicodeDecodeError, ValueError) as error:
                raise ServiceError(400, "INVALID_REQUEST", "Body must be UTF-8 JSON") from error
            if not isinstance(parsed, dict):
                raise ServiceError(400, "INVALID_REQUEST", "Body must be a JSON object")
            return parsed

        def _send(self, status: int, payload: dict[str, Any]) -> None:
            body = encode_response(payload)
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _send_error(self, error: ServiceError) -> None:
            self._send(
                error.status,
                {"ok": False, "schema_version": SCHEMA_VERSION, "operation": self.path.rsplit("/", 1)[-1], "error": error.to_payload()},
            )

    return RequestHandler


def serve(corpus_root: Path, token: str, host: str = "127.0.0.1", port: int = 8611, pool_size: int = 4) -> ThreadingHTTPServer:
    service = RetrievalService(corpus_root, token, pool_size)
    server = ThreadingHTTPServer((host, port), make_request_handler(service))
    server.daemon_threads = True
    setattr(server, "retrieval_service", service)
    return server
