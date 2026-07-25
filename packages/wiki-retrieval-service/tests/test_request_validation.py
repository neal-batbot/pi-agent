"""Argument validation, which must hold without a corpus present."""

import pytest
from wiki_retrieval.errors import ServiceError
from wiki_retrieval.operations import Operations, check_expected_revision


class _NoCorpus(Operations):
    """Operations with the pool removed: every test here must fail before I/O."""

    def __init__(self):  # noqa: D107 - deliberately skips the base constructor
        self.pool = None


@pytest.fixture
def operations():
    return _NoCorpus()


@pytest.mark.parametrize(
    "payload",
    [{}, {"model": ""}, {"model": "   "}, {"model": 42}],
)
def test_resolve_rejects_a_missing_or_blank_model(operations, payload):
    with pytest.raises(ServiceError) as error:
        operations.resolve(payload)
    assert error.value.code == "INVALID_REQUEST"


def test_search_requires_a_query(operations):
    with pytest.raises(ServiceError) as error:
        operations.search({"model": "NS800RT1025"})
    assert error.value.code == "INVALID_REQUEST"


@pytest.mark.parametrize("limit", [0, -1, 21, 1000, "5", True])
def test_search_rejects_an_out_of_range_limit(operations, limit):
    with pytest.raises(ServiceError) as error:
        operations.search({"model": "NS800RT1025", "query": "adc", "limit": limit})
    assert error.value.code == "INVALID_REQUEST"


@pytest.mark.parametrize("source_types", [[], "datasheet", [""], [1], ["a", "b", "c", "d", "e", "f"]])
def test_search_rejects_a_malformed_source_type_list(operations, source_types):
    with pytest.raises(ServiceError) as error:
        operations.search({"model": "NS800RT1025", "query": "adc", "source_types": source_types})
    assert error.value.code == "INVALID_REQUEST"


def test_source_types_are_deduplicated_while_preserving_order(operations):
    assert operations._source_types({"source_types": ["sdk", "datasheet", "sdk"]}) == ["sdk", "datasheet"]


def test_source_types_default_to_auto(operations):
    assert operations._source_types({}) == ["auto"]


def test_read_requires_a_path(operations):
    with pytest.raises(ServiceError) as error:
        operations.read({"start_line": 1, "end_line": 5})
    assert error.value.code == "INVALID_REQUEST"


def test_dependency_context_requires_a_symbol(operations):
    with pytest.raises(ServiceError) as error:
        operations.dependency_context({"model": "NS800RT1025"})
    assert error.value.code == "INVALID_REQUEST"


def test_expected_revision_matching_is_a_no_op():
    check_expected_revision({"expected_corpus_revision": "sha256:abc"}, "sha256:abc")


def test_expected_revision_mismatch_is_rejected_before_any_search():
    with pytest.raises(ServiceError) as error:
        check_expected_revision({"expected_corpus_revision": "sha256:old"}, "sha256:new")
    assert error.value.status == 409
    assert error.value.code == "REVISION_MISMATCH"
    assert error.value.details == {"expected": "sha256:old", "actual": "sha256:new"}


def test_absent_expected_revision_is_allowed():
    check_expected_revision({}, "sha256:whatever")


def test_non_string_expected_revision_is_rejected():
    with pytest.raises(ServiceError) as error:
        check_expected_revision({"expected_corpus_revision": 7}, "sha256:x")
    assert error.value.code == "INVALID_REQUEST"
