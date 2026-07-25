"""Mapping between the corpus core's error vocabulary and the platform's."""

from __future__ import annotations

import json
from typing import Any

#: Corpus error code -> (HTTP status, platform tool error code).
#:
#: The platform codes are the ones declared in ``@wiki-platform/contracts``. Keeping
#: the translation in one table means a TypeScript client never inspects a Python
#: error string.
ERROR_MAP: dict[str, tuple[int, str]] = {
    "INVALID_REQUEST": (400, "INVALID_REQUEST"),
    "PATH_NOT_ALLOWED": (400, "PATH_REJECTED"),
    "RANGE_INVALID": (400, "RANGE_UNBOUNDED"),
    "MODEL_NOT_FOUND": (404, "MODEL_NOT_FOUND"),
    "SOURCE_NOT_FOUND": (404, "CONTEXT_INCOMPLETE"),
    "REVISION_MISMATCH": (409, "REVISION_MISMATCH"),
    "INDEX_STALE": (503, "RETRIEVAL_UNAVAILABLE"),
    "INDEX_CORRUPT": (503, "RETRIEVAL_UNAVAILABLE"),
}

DEFAULT_ERROR = (500, "RETRIEVAL_UNAVAILABLE")


class ServiceError(Exception):
    """An error already translated into the platform's vocabulary.

    Written as a plain exception rather than a dataclass: a frozen dataclass cannot
    have ``__traceback__`` assigned, which breaks every ``raise`` that crosses a
    context manager.
    """

    def __init__(self, status: int, code: str, message: str, details: dict[str, Any] | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details

    def __repr__(self) -> str:
        return f"ServiceError(status={self.status}, code={self.code!r}, message={self.message!r}, details={self.details!r})"

    def to_payload(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"code": self.code, "message": self.message}
        if self.details:
            payload["details"] = self.details
        return payload


def translate_find_error(error: Exception) -> ServiceError:
    """Convert a ``FindError`` from the corpus core into a ``ServiceError``.

    ``MODEL_NOT_FOUND`` is special-cased: the core packs its suggestion list into the
    message as JSON. Parsing it here is the only place that knows about that quirk.
    """
    code = getattr(error, "code", None)
    message = getattr(error, "message", None) or str(error)
    if not isinstance(code, str):
        return ServiceError(DEFAULT_ERROR[0], DEFAULT_ERROR[1], str(error))

    status, platform_code = ERROR_MAP.get(code, DEFAULT_ERROR)

    if code == "MODEL_NOT_FOUND":
        details = _parse_model_not_found(message)
        if details is not None:
            model = details.get("model", "")
            return ServiceError(status, platform_code, f'No indexed model matches "{model}"', details)

    return ServiceError(status, platform_code, message, {"corpus_code": code})


def _parse_model_not_found(message: str) -> dict[str, Any] | None:
    try:
        parsed = json.loads(message)
    except (TypeError, ValueError):
        return None
    if not isinstance(parsed, dict):
        return None
    suggestions = parsed.get("suggestions")
    return {
        "model": parsed.get("model"),
        "suggestions": [item.get("full_model") for item in suggestions if isinstance(item, dict)] if isinstance(suggestions, list) else [],
    }


def bad_request(message: str, details: dict[str, Any] | None = None) -> ServiceError:
    return ServiceError(400, "INVALID_REQUEST", message, details)


def unauthorized() -> ServiceError:
    return ServiceError(401, "TOOL_NOT_PERMITTED", "Missing or invalid bearer token")
