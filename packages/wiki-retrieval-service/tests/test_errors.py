import json
from dataclasses import dataclass

import pytest
from wiki_retrieval.errors import ERROR_MAP, ServiceError, translate_find_error, unauthorized


@dataclass
class FakeFindError(Exception):
    """Mirrors the shape of ``mcu_find_core.FindError`` without importing the corpus."""

    code: str
    message: str
    exit_code: int


@pytest.mark.parametrize("corpus_code", sorted(ERROR_MAP))
def test_every_corpus_code_maps_to_a_platform_code(corpus_code):
    translated = translate_find_error(FakeFindError(corpus_code, "boom", 2))
    expected_status, expected_code = ERROR_MAP[corpus_code]
    assert translated.status == expected_status
    assert translated.code == expected_code


def test_unknown_corpus_code_falls_back_to_unavailable():
    translated = translate_find_error(FakeFindError("SOMETHING_NEW", "boom", 9))
    assert translated.status == 500
    assert translated.code == "RETRIEVAL_UNAVAILABLE"


def test_model_not_found_suggestions_are_parsed_out_of_the_message():
    message = json.dumps({"model": "NS800RT9999", "suggestions": [{"full_model": "NS800RT1025-DQFCY2"}, {"full_model": "NS800RT1025-DQFEY2"}]})
    translated = translate_find_error(FakeFindError("MODEL_NOT_FOUND", message, 3))
    assert translated.code == "MODEL_NOT_FOUND"
    assert translated.details == {"model": "NS800RT9999", "suggestions": ["NS800RT1025-DQFCY2", "NS800RT1025-DQFEY2"]}
    assert "NS800RT9999" in translated.message
    assert "suggestions" not in translated.message


def test_model_not_found_with_a_plain_message_still_translates():
    translated = translate_find_error(FakeFindError("MODEL_NOT_FOUND", "not json", 3))
    assert translated.code == "MODEL_NOT_FOUND"
    assert translated.details == {"corpus_code": "MODEL_NOT_FOUND"}


def test_a_non_find_error_is_not_misreported():
    translated = translate_find_error(ValueError("unexpected"))
    assert translated.status == 500
    assert translated.code == "RETRIEVAL_UNAVAILABLE"


def test_service_error_payload_omits_empty_details():
    assert ServiceError(400, "INVALID_REQUEST", "nope").to_payload() == {"code": "INVALID_REQUEST", "message": "nope"}


def test_unauthorized_is_a_permission_error_not_a_retrieval_error():
    error = unauthorized()
    assert error.status == 401
    assert error.code == "TOOL_NOT_PERMITTED"
