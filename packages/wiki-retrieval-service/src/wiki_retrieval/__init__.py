"""Bounded HTTP wrapper around the NOVOSENSE MCU corpus lookup implementation."""

from .bounds import MAX_RESPONSE_BYTES, MAX_RESULTS, MAX_SNIPPET_CHARS
from .corpus import FinderPool
from .errors import ServiceError, translate_find_error
from .operations import Operations
from .service import RetrievalService, SCHEMA_VERSION, serve

__all__ = [
    "FinderPool",
    "MAX_RESPONSE_BYTES",
    "MAX_RESULTS",
    "MAX_SNIPPET_CHARS",
    "Operations",
    "RetrievalService",
    "SCHEMA_VERSION",
    "ServiceError",
    "serve",
    "translate_find_error",
]
