"""Launch or check the expanded local NeighborLoop prototype."""

import argparse
import json
import os
import sys
from contextlib import nullcontext
from getpass import getpass
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import perf_counter
from unittest.mock import patch

from app import ROOT, create_server
from docs.study_session import fixed_deepseek_provider
from synthesis import configured_provider


def check_ai(server, mode):
    """Make one synthesis request through the normal API on an isolated workspace."""
    origin = f"http://127.0.0.1:{server.server_port}"
    client = HTTPConnection("127.0.0.1", server.server_port, timeout=20)
    thread = Thread(target=server.serve_forever)
    thread.start()
    try:
        client.request("GET", "/")
        response = client.getresponse()
        cookie = response.getheader("Set-Cookie", "").split(";", 1)[0]
        response.read()
        if response.status != 200 or not cookie:
            raise RuntimeError("Could not start an isolated browser workspace.")

        def request(path, payload=None):
            headers = {"Cookie": cookie}
            body = None
            if payload is not None:
                body = json.dumps(payload)
                headers.update({"Origin": origin, "Content-Type": "application/json"})
            client.request("GET" if body is None else "POST", path, body, headers)
            reply = client.getresponse()
            result = json.loads(reply.read())
            if reply.status != 200:
                raise RuntimeError(f"{path} returned HTTP {reply.status}. {result.get('error', '')}")
            return result

        before = request("/api/workspace")
        idea = request("/api/intention", {"text": before["intention"]["text"], "revision": None})
        started = perf_counter()
        preview = request("/api/synthesis", {
            "intention_revision": idea["intention"]["revision"], "draft_revision": None,
        })
        elapsed_ms = round((perf_counter() - started) * 1000)
        request("/api/synthesis/apply", {
            key: preview[key] for key in ("ticket", "source_ids", "expires")
        })
        after = request("/api/workspace")
        participation = request("/api/participation")
        if after["draft"] is not None or any(entry["invitation"] for entry in participation["entries"]):
            raise RuntimeError("Unexpected draft or invitation after preview and Apply check.")
        if after["activities"] != before["activities"] or after["campus_posts"] != before["campus_posts"]:
            raise RuntimeError("Unexpected Campus Pulse change after synthesis.")
        print(
            f"{mode.title()} AI check passed. HTTP 200 in {elapsed_ms} ms for synthesis. "
            f"Grounded sources: {', '.join(preview['source_ids'])}. "
            f"Open requirements: {len(preview['unresolved'])}. "
            "Apply validated. No draft saved, invitations created, or activity published.",
            flush=True,
        )
    finally:
        client.close()
        server.shutdown()
        thread.join()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("fixed", "live", "manual"), default="fixed")
    parser.add_argument("--port", type=int, default=59112)
    parser.add_argument("--check", action="store_true", help="check synthesis once in a temporary workspace")
    args = parser.parse_args()
    if args.check and args.mode == "manual":
        parser.error("--check requires fixed or live mode")

    provider_context = nullcontext()
    if args.mode == "fixed":
        provider_context = fixed_deepseek_provider()
    elif args.mode == "live":
        key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
        if not key and sys.stdin.isatty():
            key = getpass("DeepSeek API key: ").strip()
        with patch.dict(os.environ, {
            "NEIGHBORLOOP_AI_ENABLED": "1", "NEIGHBORLOOP_AI_PROVIDER": "deepseek",
            "DEEPSEEK_API_KEY": key,
        }):
            provider = configured_provider()
        if provider is None:
            parser.error("Live mode requires DEEPSEEK_API_KEY in this session.")
        provider_context = nullcontext(provider)
    try:
        with provider_context as provider:
            if args.check:
                with TemporaryDirectory(prefix="neighborloop-ai-check-") as directory:
                    with create_server(Path(directory) / "check.sqlite3", 0, provider=provider, demo_data=True) as server:
                        check_ai(server, args.mode)
                return
            with create_server(ROOT / "neighborloop-demo.sqlite3", args.port, provider=provider, demo_data=True) as server:
                print(f"NeighborLoop ({args.mode}) is available at http://127.0.0.1:{server.server_port}/", flush=True)
                print("Press Ctrl+C to stop the server.", flush=True)
                server.serve_forever()
    except KeyboardInterrupt:
        return
    except (OSError, RuntimeError) as error:
        parser.exit(1, f"NeighborLoop: {error}\n")


if __name__ == "__main__":
    main()
