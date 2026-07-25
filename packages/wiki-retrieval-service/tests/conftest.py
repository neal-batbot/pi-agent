import os
import sys
from pathlib import Path

import pytest

PACKAGE_SRC = Path(__file__).resolve().parents[1] / "src"
if str(PACKAGE_SRC) not in sys.path:
    sys.path.insert(0, str(PACKAGE_SRC))


def _corpus_root() -> Path | None:
    """The data workspace, when one is configured and actually built.

    Tests that touch the real 100 MB index are opt-in: without a built corpus they
    would fail for reasons unrelated to the code under test.
    """
    raw = os.environ.get("MCU_CORPUS_ROOT")
    if not raw:
        return None
    root = Path(raw)
    return root if (root / "model_corpus" / "mcu_index.sqlite").is_file() and (root / "tools" / "mcu_find_core.py").is_file() else None


@pytest.fixture(scope="session")
def corpus_root() -> Path:
    root = _corpus_root()
    if root is None:
        pytest.skip("MCU_CORPUS_ROOT is unset or does not point at a built corpus")
    return root


@pytest.fixture(scope="session")
def service(corpus_root: Path):
    from wiki_retrieval.service import RetrievalService

    created = RetrievalService(corpus_root, token="test-token", pool_size=2)
    yield created
    created.close()
