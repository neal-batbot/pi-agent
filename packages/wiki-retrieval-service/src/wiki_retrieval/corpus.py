"""Loading and pooling the corpus core.

``mcu_find_core`` lives in the data workspace, not in this repository: the corpus
and its lookup implementation are versioned with the sources they describe. It is
imported by absolute path so the service never carries a copy that can drift.
"""

from __future__ import annotations

import importlib.util
import queue
import sqlite3
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from types import ModuleType
from typing import Any, Iterator

from .errors import ServiceError

#: Live ``Finder`` instances kept ready. ``sqlite3.Connection`` is not thread-safe,
#: so each concurrent request checks one out rather than sharing a connection.
DEFAULT_POOL_SIZE = 4

#: How long a snapshot validation result stays trusted. Validating a family stats
#: roughly a thousand files; doing that per request would blow the 500 ms budget,
#: and the security-relevant check (per-file sha256 inside ``read``) is not cached.
SNAPSHOT_TTL_SECONDS = 60.0

_MODULE_NAME = "mcu_find_core"


def load_corpus_module(corpus_root: Path) -> ModuleType:
    """Import ``tools/mcu_find_core.py`` from the corpus workspace."""
    module_path = corpus_root / "tools" / "mcu_find_core.py"
    if not module_path.is_file():
        raise ServiceError(503, "RETRIEVAL_UNAVAILABLE", f"Corpus lookup module not found at {module_path}")

    existing = sys.modules.get(_MODULE_NAME)
    if existing is not None and getattr(existing, "__file__", None) == str(module_path):
        return existing

    spec = importlib.util.spec_from_file_location(_MODULE_NAME, module_path)
    if spec is None or spec.loader is None:
        raise ServiceError(503, "RETRIEVAL_UNAVAILABLE", f"Corpus lookup module at {module_path} could not be loaded")
    module = importlib.util.module_from_spec(spec)
    sys.modules[_MODULE_NAME] = module
    spec.loader.exec_module(module)
    return module


class FinderPool:
    """A fixed pool of ``Finder`` instances plus a snapshot-validation cache."""

    def __init__(self, corpus_root: Path, size: int = DEFAULT_POOL_SIZE):
        self.corpus_root = corpus_root.resolve()
        self.module = load_corpus_module(self.corpus_root)
        self._finder_factory = getattr(self.module, "Finder")
        self._find_error = getattr(self.module, "FindError")
        self._pool: queue.Queue[Any] = queue.Queue(maxsize=size)
        self._size = size
        self._lock = threading.Lock()
        self._snapshot_cache: dict[tuple[str, str], float] = {}
        for _ in range(size):
            self._pool.put(self._create_finder())

    @property
    def find_error(self) -> type[Exception]:
        return self._find_error

    def _create_finder(self) -> Any:
        try:
            finder = self._finder_factory(self.corpus_root)
        except self._find_error as error:  # pragma: no cover - depends on a broken corpus
            from .errors import translate_find_error

            raise translate_find_error(error) from error

        # The corpus core opens its connection with sqlite3's default
        # `check_same_thread=True`, which is right for a single-threaded CLI and
        # wrong for a pooled server: a Finder is created on one thread and used on
        # another. Reopening the same file with the check disabled is safe here
        # because the queue guarantees one thread owns a Finder at a time. The
        # alternative — a Finder per request thread — would reopen a 100 MB index
        # on every call.
        finder.connection.close()
        connection = sqlite3.connect(finder.index_path, check_same_thread=False)
        connection.row_factory = sqlite3.Row
        finder.connection = connection
        return finder

    @contextmanager
    def acquire(self, timeout: float = 10.0) -> Iterator[Any]:
        """Check out a ``Finder``. A stale index recycles the instance rather than
        returning a connection that will keep failing."""
        try:
            finder = self._pool.get(timeout=timeout)
        except queue.Empty as error:
            raise ServiceError(503, "RETRIEVAL_UNAVAILABLE", "Retrieval service is saturated") from error

        recycle = False
        try:
            yield finder
        except self._find_error as error:
            if getattr(error, "code", None) in {"INDEX_STALE", "INDEX_CORRUPT"}:
                recycle = True
                self.invalidate_snapshot_cache()
            raise
        finally:
            if recycle:
                try:
                    finder.close()
                except Exception:  # pragma: no cover - close is best effort
                    pass
                self._pool.put(self._create_finder())
            else:
                self._pool.put(finder)

    def validate_snapshot_cached(self, finder: Any, family: str | None) -> None:
        """Run ``validate_snapshot`` at most once per family per TTL window."""
        key = (finder.revision, family or "*")
        now = time.monotonic()
        with self._lock:
            validated_at = self._snapshot_cache.get(key)
            if validated_at is not None and now - validated_at < SNAPSHOT_TTL_SECONDS:
                return
        finder.validate_snapshot(family)
        with self._lock:
            self._snapshot_cache[key] = time.monotonic()

    def invalidate_snapshot_cache(self) -> None:
        with self._lock:
            self._snapshot_cache.clear()

    def revision(self) -> str:
        with self.acquire() as finder:
            return str(finder.revision)

    def close(self) -> None:
        while not self._pool.empty():
            try:
                self._pool.get_nowait().close()
            except Exception:  # pragma: no cover - shutdown is best effort
                break
