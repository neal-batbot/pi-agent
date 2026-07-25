"""Output bounding applied at the service boundary.

The corpus core returns whole section bodies and whole function implementations.
That is correct for a CLI a human drives, and wrong for a service feeding an LLM
context window: a single unlucky ``search`` could return tens of kilobytes.

Every field that crosses this boundary is capped here, and every capped field is
reported as truncated together with a locator the Agent can use to read the rest
through ``/v1/read``. Nothing in ``mcu_find_core`` is modified.
"""

from __future__ import annotations

from typing import Any

#: Characters of prose or code kept per search hit.
MAX_SNIPPET_CHARS = 1500

#: Characters kept for a symbol's documentation block.
MAX_DOC_CHARS = 800

#: Bytes a single response body may occupy before the service refuses it outright.
MAX_RESPONSE_BYTES = 256 * 1024

#: Hits returned by one search, regardless of what the caller asked for.
MAX_RESULTS = 20

TRUNCATION_MARKER = "…"


def clip_text(value: Any, limit: int) -> tuple[Any, bool]:
    """Return ``(value, truncated)`` with strings clipped to ``limit`` characters."""
    if not isinstance(value, str) or len(value) <= limit:
        return value, False
    return value[:limit] + TRUNCATION_MARKER, True


def bound_record(record: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """Cap the unbounded fields of one search hit.

    Which fields are unbounded is a property of the corpus record types:
    ``content`` for document sections, ``implementation`` for code symbols, and
    ``documentation`` for the doc comment attached to a symbol.
    """
    bounded = dict(record)
    truncated = False

    for field, limit in (("content", MAX_SNIPPET_CHARS), ("implementation", MAX_SNIPPET_CHARS), ("documentation", MAX_DOC_CHARS)):
        if field in bounded:
            bounded[field], field_truncated = clip_text(bounded[field], limit)
            truncated = truncated or field_truncated

    if truncated:
        bounded["truncated"] = True
        bounded["continue_with"] = _continuation_locator(bounded)

    return bounded, truncated


def bound_records(records: list[dict[str, Any]], limit: int) -> tuple[list[dict[str, Any]], bool]:
    """Cap both the number of hits and the size of each one."""
    capped = records[: min(limit, MAX_RESULTS)]
    truncated = len(records) > len(capped)
    bounded: list[dict[str, Any]] = []
    for record in capped:
        record_bounded, record_truncated = bound_record(record)
        truncated = truncated or record_truncated
        bounded.append(record_bounded)
    return bounded, truncated


def _continuation_locator(record: dict[str, Any]) -> dict[str, Any] | None:
    """How to read the full text of a clipped record through ``/v1/read``."""
    path = record.get("source_path")
    start = record.get("start_line")
    end = record.get("end_line")
    if not isinstance(path, str) or not isinstance(start, int) or not isinstance(end, int):
        return None
    return {"path": path, "start_line": start, "end_line": end}


def response_within_limit(encoded: bytes) -> bool:
    return len(encoded) <= MAX_RESPONSE_BYTES
