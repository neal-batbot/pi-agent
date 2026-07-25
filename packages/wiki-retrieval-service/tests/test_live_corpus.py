"""Integration tests against the real corpus.

Skipped unless ``MCU_CORPUS_ROOT`` points at a workspace with a built index. These
are the tests that prove the wrapper actually agrees with the corpus core rather
than with a mock of it.
"""

import concurrent.futures

import pytest
from wiki_retrieval import bounds
from wiki_retrieval.errors import ServiceError

KNOWN_MODEL = "NS800RT1025"


def test_health_reports_the_real_corpus_revision(service):
    health = service.health()
    assert health["ok"] is True
    assert health["corpus_revision"].startswith("sha256:")
    assert health["data"]["projection_id"] == "novosense-mcu-corpus"


def test_authorization_requires_the_exact_bearer_token(service):
    service.authorize("Bearer test-token")
    for header in (None, "", "test-token", "Bearer wrong", "bearer test-token"):
        with pytest.raises(ServiceError) as error:
            service.authorize(header)
        assert error.value.status == 401


def test_resolve_returns_a_family_and_base_model(service):
    response = service.dispatch("/v1/resolve", {"model": KNOWN_MODEL})
    assert response["ok"] is True
    assert response["data"]["match"]["base_model"] == KNOWN_MODEL
    assert response["data"]["match"]["family"].startswith("NS800RT")


def test_unknown_model_carries_structured_suggestions(service):
    with pytest.raises(ServiceError) as error:
        service.dispatch("/v1/resolve", {"model": "NS800RT99999"})
    assert error.value.code == "MODEL_NOT_FOUND"
    assert "suggestions" in (error.value.details or {})


def test_facets_enumerate_versions_from_the_sources_table(service):
    data = service.dispatch("/v1/facets", {"model": KNOWN_MODEL})["data"]
    assert data["family"].startswith("NS800RT")
    assert isinstance(data["revisions"], list)
    assert isinstance(data["sdk_versions"], list)
    assert KNOWN_MODEL in "".join(data["models"])


def test_search_fans_out_over_several_source_types_in_one_call(service):
    data = service.dispatch("/v1/search", {"model": KNOWN_MODEL, "query": "ADC", "source_types": ["auto", "sdk"], "limit": 5})["data"]
    assert data["searched_source_types"] == ["auto", "sdk"]
    assert len(data["results"]) <= 5


def test_every_search_hit_is_bounded(service):
    data = service.dispatch("/v1/search", {"model": KNOWN_MODEL, "query": "ADC", "limit": 20})["data"]
    for hit in data["results"]:
        for field, limit in (("content", bounds.MAX_SNIPPET_CHARS), ("implementation", bounds.MAX_SNIPPET_CHARS), ("documentation", bounds.MAX_DOC_CHARS)):
            value = hit.get(field)
            if isinstance(value, str):
                assert len(value) <= limit + len(bounds.TRUNCATION_MARKER)


def test_read_rejects_a_path_outside_the_corpus(service):
    with pytest.raises(ServiceError) as error:
        service.dispatch("/v1/read", {"path": "../../etc/passwd", "start_line": 1, "end_line": 5})
    assert error.value.code == "PATH_REJECTED"


def test_read_rejects_an_unbounded_range(service):
    resolved = service.dispatch("/v1/sources", {"model": KNOWN_MODEL})["data"]
    path = resolved["sources"][0]["path"]
    with pytest.raises(ServiceError) as error:
        service.dispatch("/v1/read", {"path": path, "start_line": 1, "end_line": 5000})
    assert error.value.code == "RANGE_UNBOUNDED"


def test_read_returns_the_content_hash_of_the_file_it_read(service):
    sources = service.dispatch("/v1/sources", {"model": KNOWN_MODEL})["data"]["sources"]
    path = sources[0]["path"]
    data = service.dispatch("/v1/read", {"path": path, "start_line": 1, "end_line": 5})["data"]
    assert data["content_sha256"] == sources[0]["sha256"]
    assert data["start_line"] == 1


def test_stale_pinned_revision_is_rejected_before_retrieval(service):
    with pytest.raises(ServiceError) as error:
        service.dispatch("/v1/search", {"model": KNOWN_MODEL, "query": "ADC", "expected_corpus_revision": "sha256:stale"})
    assert error.value.code == "REVISION_MISMATCH"


def test_dependency_context_reports_context_incomplete_for_an_unknown_symbol(service):
    with pytest.raises(ServiceError) as error:
        service.dispatch("/v1/dependency-context", {"model": KNOWN_MODEL, "symbol": "NoSuchSymbol_zzz"})
    assert error.value.code == "CONTEXT_INCOMPLETE"


def test_unknown_operation_is_rejected(service):
    with pytest.raises(ServiceError) as error:
        service.dispatch("/v1/nope", {})
    assert error.value.status == 404


def test_the_pool_survives_concurrent_use(service):
    def run(_index: int) -> str:
        return service.dispatch("/v1/resolve", {"model": KNOWN_MODEL})["corpus_revision"]

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        revisions = list(executor.map(run, range(16)))

    assert len(set(revisions)) == 1
