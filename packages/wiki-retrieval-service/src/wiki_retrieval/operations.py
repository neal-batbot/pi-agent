"""The eight retrieval operations, composed from the corpus core's primitives."""

from __future__ import annotations

from typing import Any

from . import bounds
from .corpus import FinderPool
from .errors import ServiceError, bad_request, translate_find_error

#: Related items returned by one dependency-context expansion.
MAX_DEPENDENCY_ITEMS = 12

#: Document source types the corpus recognises, in the order a fan-out searches them.
DOCUMENT_SOURCE_TYPES = ("datasheet", "reference_manual", "application_note", "document")


def _require_str(payload: dict[str, Any], key: str) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value.strip():
        raise bad_request(f'"{key}" is required and must be a non-empty string')
    return value.strip()


def _optional_str(payload: dict[str, Any], key: str) -> str | None:
    value = payload.get(key)
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip():
        raise bad_request(f'"{key}" must be a non-empty string when present')
    return value.strip()


def _optional_int(payload: dict[str, Any], key: str, default: int, minimum: int, maximum: int) -> int:
    value = payload.get(key, default)
    if isinstance(value, bool) or not isinstance(value, int):
        raise bad_request(f'"{key}" must be an integer')
    if value < minimum or value > maximum:
        raise bad_request(f'"{key}" must be between {minimum} and {maximum}')
    return value


def check_expected_revision(payload: dict[str, Any], actual: str) -> None:
    """Reject a request pinned to a corpus revision the service no longer serves.

    This is the "stale Corpus Revision" guard from the design: a run is rejected
    before synthesis rather than answering from a corpus the session did not pin.
    """
    expected = payload.get("expected_corpus_revision")
    if expected is None:
        return
    if not isinstance(expected, str):
        raise bad_request('"expected_corpus_revision" must be a string')
    if expected != actual:
        raise ServiceError(
            409,
            "REVISION_MISMATCH",
            "The pinned corpus revision is no longer the one this service serves",
            {"expected": expected, "actual": actual},
        )


class Operations:
    def __init__(self, pool: FinderPool):
        self.pool = pool

    # -- pass-through operations ------------------------------------------------

    def resolve(self, payload: dict[str, Any]) -> tuple[dict[str, Any], str]:
        model = _require_str(payload, "model")
        with self.pool.acquire() as finder:
            check_expected_revision(payload, finder.revision)
            try:
                resolved = finder.resolve_model(model)
                self.pool.validate_snapshot_cached(finder, resolved["match"]["family"])
            except self.pool.find_error as error:
                raise translate_find_error(error) from error
            return resolved, finder.revision

    def sources(self, payload: dict[str, Any]) -> tuple[dict[str, Any], str]:
        model = _require_str(payload, "model")
        source_type = _optional_str(payload, "source_type") or "auto"
        revision = _optional_str(payload, "revision")
        sdk_version = _optional_str(payload, "sdk_version")
        with self.pool.acquire() as finder:
            check_expected_revision(payload, finder.revision)
            try:
                resolved = finder.resolve_model(model)
                self.pool.validate_snapshot_cached(finder, resolved["match"]["family"])
                records = finder.sources(resolved, source_type, revision, sdk_version)
            except self.pool.find_error as error:
                raise translate_find_error(error) from error
            return {
                "model": resolved["match"]["base_model"],
                "family": resolved["match"]["family"],
                "sources": records[: bounds.MAX_RESULTS],
                "truncated": len(records) > bounds.MAX_RESULTS,
            }, finder.revision

    def search(self, payload: dict[str, Any]) -> tuple[dict[str, Any], str]:
        """Search across several source types in one call.

        The corpus core searches exactly one ``--type`` per invocation, and routes
        ``sdk`` down a different code path from document types. Fanning out here
        keeps that asymmetry out of the Domain Pack and keeps a multi-source-type
        question to a single tool call against the turn's 12-call budget.
        """
        model = _require_str(payload, "model")
        query = _require_str(payload, "query")
        source_types = self._source_types(payload)
        topic = _optional_str(payload, "topic")
        package = _optional_str(payload, "package")
        revision = _optional_str(payload, "revision")
        sdk_version = _optional_str(payload, "sdk_version")
        limit = _optional_int(payload, "limit", 5, 1, bounds.MAX_RESULTS)

        with self.pool.acquire() as finder:
            check_expected_revision(payload, finder.revision)
            try:
                resolved = finder.resolve_model(model)
                self.pool.validate_snapshot_cached(finder, resolved["match"]["family"])
                merged: list[dict[str, Any]] = []
                searched: list[str] = []
                for source_type in source_types:
                    hits = finder.search(resolved, source_type, query, topic, package, revision, sdk_version, limit)
                    searched.append(source_type)
                    for hit in hits:
                        merged.append({**hit, "matched_source_type": source_type})
            except self.pool.find_error as error:
                raise translate_find_error(error) from error

            bounded, truncated = bounds.bound_records(merged, limit)
            return {
                "model": resolved["match"]["base_model"],
                "family": resolved["match"]["family"],
                "searched_source_types": searched,
                "results": bounded,
                "truncated": truncated,
            }, finder.revision

    def read(self, payload: dict[str, Any]) -> tuple[dict[str, Any], str]:
        path = _require_str(payload, "path")
        revision = _optional_str(payload, "revision")
        start = _optional_int(payload, "start_line", 1, 1, 10_000_000)
        end = _optional_int(payload, "end_line", start, 1, 10_000_000)
        with self.pool.acquire() as finder:
            check_expected_revision(payload, finder.revision)
            try:
                # `read` re-hashes the file itself; that check is never cached.
                return finder.read(path, revision, start, end), finder.revision
            except self.pool.find_error as error:
                raise translate_find_error(error) from error

    def doctor(self, payload: dict[str, Any]) -> tuple[dict[str, Any], str]:
        with self.pool.acquire() as finder:
            try:
                return finder.doctor(), finder.revision
            except self.pool.find_error as error:
                raise translate_find_error(error) from error

    # -- derived operations -----------------------------------------------------

    def facets(self, payload: dict[str, Any]) -> tuple[dict[str, Any], str]:
        """Which revisions and SDK versions exist for a target.

        Target resolution has to *confirm* a version rather than guess one, and the
        corpus core has no operation that enumerates the choices. This composes one
        from the same ``sources`` table the core validates against.
        """
        model = _require_str(payload, "model")
        with self.pool.acquire() as finder:
            check_expected_revision(payload, finder.revision)
            try:
                resolved = finder.resolve_model(model)
            except self.pool.find_error as error:
                raise translate_find_error(error) from error
            family = resolved["match"]["family"]
            return {
                "model": resolved["match"]["base_model"],
                "family": family,
                "match_kind": resolved["match_kind"],
                "revisions": self._distinct(finder, family, "revision"),
                "sdk_versions": self._distinct(finder, family, "sdk_version"),
                "source_types": self._distinct(finder, family, "source_type"),
                "peripherals": self._distinct(finder, family, "peripheral"),
                "models": [
                    row["full_model"]
                    for row in finder.connection.execute(
                        "SELECT full_model FROM models WHERE base_model=? ORDER BY full_model",
                        (resolved["match"]["base_model"],),
                    )
                ],
            }, finder.revision

    def dependency_context(self, payload: dict[str, Any]) -> tuple[dict[str, Any], str]:
        """Expand one symbol into its definition, referencing code and examples.

        Answering an API question well needs the definition *plus* the surrounding
        context — what calls it, what type it returns, which example uses it. Doing
        that as one bounded operation keeps the Agent from spending four tool calls
        rebuilding the same neighbourhood.
        """
        model = _require_str(payload, "model")
        symbol = _require_str(payload, "symbol")
        sdk_version = _optional_str(payload, "sdk_version")
        limit = _optional_int(payload, "limit", MAX_DEPENDENCY_ITEMS, 1, MAX_DEPENDENCY_ITEMS)

        with self.pool.acquire() as finder:
            check_expected_revision(payload, finder.revision)
            try:
                resolved = finder.resolve_model(model)
                self.pool.validate_snapshot_cached(finder, resolved["match"]["family"])
            except self.pool.find_error as error:
                raise translate_find_error(error) from error

            family = resolved["match"]["family"]
            clauses, values = ["family=?"], [family]
            if sdk_version:
                clauses.append("sdk_version=?")
                values.append(sdk_version)
            where = " AND ".join(clauses)

            definitions = [
                dict(row)
                for row in finder.connection.execute(
                    f"SELECT record_type,symbol,signature,documentation,implementation,family,sdk_version,peripheral,source_path,start_line,end_line "
                    f"FROM symbols WHERE {where} AND symbol=? COLLATE NOCASE ORDER BY source_path,start_line LIMIT ?",
                    (*values, symbol, limit),
                )
            ]
            references = [
                dict(row)
                for row in finder.connection.execute(
                    f"SELECT record_type,symbol,signature,family,sdk_version,peripheral,source_path,start_line,end_line "
                    f"FROM symbols WHERE {where} AND symbol<>? COLLATE NOCASE AND (implementation LIKE ? OR signature LIKE ?) "
                    f"ORDER BY source_path,start_line LIMIT ?",
                    (*values, symbol, f"%{symbol}%", f"%{symbol}%", limit),
                )
            ]
            examples = [
                {
                    "record_type": "example",
                    "family": row["family"],
                    "sdk_version": row["sdk_version"],
                    "peripheral": row["peripheral"],
                    "example": row["example"],
                    "directory": row["directory"],
                }
                for row in finder.connection.execute(
                    f"SELECT family,sdk_version,peripheral,example,directory FROM examples WHERE {where} AND files_json LIKE ? "
                    f"ORDER BY example,directory LIMIT ?",
                    (*values, f"%{symbol}%", limit),
                )
            ]

            if not definitions and not references and not examples:
                raise ServiceError(
                    404,
                    "CONTEXT_INCOMPLETE",
                    f'No definition, reference or example for "{symbol}" in {family}',
                    {"symbol": symbol, "family": family, "sdk_version": sdk_version},
                )

            bounded_definitions, definitions_truncated = bounds.bound_records(definitions, limit)
            bounded_references, references_truncated = bounds.bound_records(references, limit)
            return {
                "model": resolved["match"]["base_model"],
                "family": family,
                "symbol": symbol,
                "definitions": bounded_definitions,
                "references": bounded_references,
                "examples": examples[:limit],
                "truncated": definitions_truncated or references_truncated or len(examples) > limit,
            }, finder.revision

    # -- helpers ----------------------------------------------------------------

    def _source_types(self, payload: dict[str, Any]) -> list[str]:
        requested = payload.get("source_types")
        if requested is None:
            return ["auto"]
        if not isinstance(requested, list) or not requested:
            raise bad_request('"source_types" must be a non-empty array of strings')
        seen: list[str] = []
        for item in requested:
            if not isinstance(item, str) or not item.strip():
                raise bad_request('"source_types" entries must be non-empty strings')
            value = item.strip()
            if value not in seen:
                seen.append(value)
        if len(seen) > len(DOCUMENT_SOURCE_TYPES) + 1:
            raise bad_request("Too many source types requested in one call")
        return seen

    @staticmethod
    def _distinct(finder: Any, family: str, column: str) -> list[str]:
        return [
            row[0]
            for row in finder.connection.execute(
                f"SELECT DISTINCT {column} FROM sources WHERE family=? AND {column} IS NOT NULL ORDER BY {column}",
                (family,),
            )
        ]
