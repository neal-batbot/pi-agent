import json

from wiki_retrieval import bounds


def test_short_text_is_left_alone():
    value, truncated = bounds.clip_text("short", 100)
    assert value == "short"
    assert truncated is False


def test_long_text_is_clipped_and_marked():
    value, truncated = bounds.clip_text("x" * 5000, 100)
    assert len(value) == 101
    assert value.endswith(bounds.TRUNCATION_MARKER)
    assert truncated is True


def test_non_string_fields_pass_through():
    value, truncated = bounds.clip_text(42, 5)
    assert value == 42
    assert truncated is False


def test_section_content_is_bounded_with_a_continuation_locator():
    record = {"record_type": "section", "source_path": "a/b.md", "start_line": 10, "end_line": 90, "content": "y" * 9000}
    bounded, truncated = bounds.bound_record(record)
    assert truncated is True
    assert len(bounded["content"]) == bounds.MAX_SNIPPET_CHARS + 1
    assert bounded["truncated"] is True
    assert bounded["continue_with"] == {"path": "a/b.md", "start_line": 10, "end_line": 90}


def test_symbol_implementation_and_documentation_are_bounded():
    record = {"record_type": "function", "implementation": "z" * 4000, "documentation": "d" * 4000, "source_path": "s.c", "start_line": 1, "end_line": 2}
    bounded, truncated = bounds.bound_record(record)
    assert truncated is True
    assert len(bounded["implementation"]) == bounds.MAX_SNIPPET_CHARS + 1
    assert len(bounded["documentation"]) == bounds.MAX_DOC_CHARS + 1


def test_a_clipped_record_without_a_usable_locator_reports_none():
    bounded, _ = bounds.bound_record({"content": "y" * 9000})
    assert bounded["continue_with"] is None


def test_result_count_is_capped_and_reported():
    records = [{"content": "ok", "source_path": "p", "start_line": 1, "end_line": 2} for _ in range(50)]
    bounded, truncated = bounds.bound_records(records, limit=5)
    assert len(bounded) == 5
    assert truncated is True


def test_requesting_more_than_the_hard_cap_still_caps():
    records = [{"content": "ok"} for _ in range(50)]
    bounded, truncated = bounds.bound_records(records, limit=999)
    assert len(bounded) == bounds.MAX_RESULTS
    assert truncated is True


def test_response_size_limit():
    assert bounds.response_within_limit(b"x" * bounds.MAX_RESPONSE_BYTES) is True
    assert bounds.response_within_limit(b"x" * (bounds.MAX_RESPONSE_BYTES + 1)) is False


def test_oversized_response_is_replaced_with_a_budget_error():
    from wiki_retrieval.service import encode_response

    payload = {"ok": True, "operation": "search", "corpus_revision": "sha256:abc", "data": {"blob": "x" * (bounds.MAX_RESPONSE_BYTES + 10)}}
    decoded = json.loads(encode_response(payload).decode("utf-8"))
    assert decoded["ok"] is False
    assert decoded["error"]["code"] == "OUTPUT_BUDGET_EXCEEDED"
    assert decoded["corpus_revision"] == "sha256:abc"
