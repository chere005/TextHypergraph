#!/usr/bin/env python3
"""Serve the static demo from loopback."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class DemoServer(ThreadingHTTPServer):
    # A cold graph page fetches several modules and book texts in parallel.
    request_queue_size = 128


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8782)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent / "dist"
    handler = partial(SimpleHTTPRequestHandler, directory=str(root))
    with DemoServer(("127.0.0.1", args.port), handler) as server:
        server.serve_forever()
