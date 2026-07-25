"""Command-line entry point. Normally started by the control plane's supervisor."""

from __future__ import annotations

import argparse
import logging
import os
import sys
from pathlib import Path

from .service import serve


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="wiki-retrieval", description=__doc__)
    parser.add_argument("--corpus-root", type=Path, default=os.environ.get("MCU_CORPUS_ROOT"))
    parser.add_argument("--host", default=os.environ.get("WIKI_RETRIEVAL_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("WIKI_RETRIEVAL_PORT", "8611")))
    parser.add_argument("--pool-size", type=int, default=int(os.environ.get("WIKI_RETRIEVAL_POOL_SIZE", "4")))
    parser.add_argument("--log-level", default=os.environ.get("WIKI_RETRIEVAL_LOG_LEVEL", "INFO"))
    args = parser.parse_args(argv)

    logging.basicConfig(level=args.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s %(message)s")

    if args.corpus_root is None:
        print("error: --corpus-root or MCU_CORPUS_ROOT is required", file=sys.stderr)
        return 2

    token = os.environ.get("WIKI_RETRIEVAL_TOKEN", "")
    if not token:
        print("error: WIKI_RETRIEVAL_TOKEN is required; the service refuses to run unauthenticated", file=sys.stderr)
        return 2

    if args.host != "127.0.0.1" and args.host != "localhost":
        print(f"error: refusing to bind {args.host}; the retrieval service is loopback-only", file=sys.stderr)
        return 2

    server = serve(Path(args.corpus_root), token, args.host, args.port, args.pool_size)
    # The supervisor waits for this line before routing traffic.
    print(f"wiki-retrieval listening on http://{args.host}:{server.server_address[1]}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        getattr(server, "retrieval_service").close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
