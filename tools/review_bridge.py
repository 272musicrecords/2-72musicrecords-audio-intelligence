"""JSON-lines bridge between the local Electron companion and review_runtime.

The parent Electron process owns ChatGPT OAuth and calls the Responses API.
This Python process only orchestrates the specialist hierarchy. It never
receives audio bytes or OAuth credentials.
"""
from __future__ import annotations

import asyncio
import json
import sys
import threading
import uuid
from pathlib import Path
from typing import Any

from knowledge_store import KnowledgeStore
from review_orchestrator import ReviewContractError
from review_runtime import run_review_team

MAX_LINE_BYTES = 8 * 1024 * 1024


def _write_message(message: dict[str, Any], lock: threading.Lock) -> None:
    raw = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
    if len(raw.encode("utf-8")) > MAX_LINE_BYTES:
        raise ReviewContractError("Bridge message exceeds size limit.")
    with lock:
        sys.stdout.write(raw + "\n")
        sys.stdout.flush()


async def _run(start: dict[str, Any]) -> None:
    loop = asyncio.get_running_loop()
    stdout_lock = threading.Lock()
    pending: dict[str, asyncio.Future] = {}
    pending_lock = threading.Lock()
    input_closed = threading.Event()

    def read_responses() -> None:
        while True:
            line = sys.stdin.readline(MAX_LINE_BYTES + 1)
            if not line:
                input_closed.set()
                break
            if len(line.encode("utf-8")) > MAX_LINE_BYTES or not line.endswith("\n"):
                input_closed.set()
                break
            try:
                message = json.loads(line)
            except json.JSONDecodeError:
                continue
            request_id = message.get("id") if isinstance(message, dict) else None
            if not isinstance(request_id, str):
                continue

            def deliver() -> None:
                with pending_lock:
                    future = pending.pop(request_id, None)
                if future is not None and not future.done():
                    future.set_result(message)

            loop.call_soon_threadsafe(deliver)

    reader = threading.Thread(target=read_responses, name="AIA-Bridge-Input", daemon=True)
    reader.start()
    next_counter = 0

    async def provider(request: dict[str, Any]) -> dict[str, Any]:
        nonlocal next_counter
        if input_closed.is_set():
            raise RuntimeError("Parent companion closed the provider channel.")
        next_counter += 1
        request_id = f"req-{next_counter}-{uuid.uuid4().hex[:8]}"
        future = loop.create_future()
        with pending_lock:
            pending[request_id] = future
        _write_message({"type": "provider_request", "id": request_id, "request": request}, stdout_lock)
        try:
            response = await asyncio.wait_for(future, timeout=210.0)
        finally:
            with pending_lock:
                pending.pop(request_id, None)
        if response.get("error"):
            raise RuntimeError("ChatGPT model request failed.")
        result = response.get("response")
        if not isinstance(result, dict):
            raise ReviewContractError("Provider response is not a JSON object.")
        return result

    try:
        evidence_package = start.get("evidence_package")
        db_path = start.get("knowledge_db_path")
        concurrency = start.get("max_concurrency", 3)
        if not isinstance(evidence_package, dict):
            raise ReviewContractError("A DSP evidence package is required.")
        if not isinstance(db_path, str) or not db_path:
            raise ReviewContractError("A local knowledge database path is required.")
        if not isinstance(concurrency, int) or isinstance(concurrency, bool) or not 1 <= concurrency <= 3:
            raise ReviewContractError("Concurrency must be between one and three.")
        store = KnowledgeStore(Path(db_path))

        def report_progress(state: dict[str, Any]) -> None:
            _write_message({"type": "review_progress", "progress": state}, stdout_lock)

        result = await run_review_team(
            evidence_package,
            provider,
            max_concurrency=concurrency,
            timeout_seconds=210.0,
            knowledge_store=store,
            progress_callback=report_progress,
        )
        _write_message({"type": "review_complete", "result": result}, stdout_lock)
    except Exception:
        _write_message({
            "type": "review_error",
            "message": "Review failed validation or a required provider operation.",
        }, stdout_lock)


def main() -> int:
    line = sys.stdin.readline(MAX_LINE_BYTES + 1)
    if not line or len(line.encode("utf-8")) > MAX_LINE_BYTES or not line.endswith("\n"):
        _write_message({"type": "review_error", "message": "Invalid startup request."}, threading.Lock())
        return 2
    try:
        start = json.loads(line)
    except json.JSONDecodeError:
        _write_message({"type": "review_error", "message": "Invalid startup JSON."}, threading.Lock())
        return 2
    if not isinstance(start, dict) or start.get("type") != "start_review":
        _write_message({"type": "review_error", "message": "Unsupported bridge request."}, threading.Lock())
        return 2
    asyncio.run(_run(start))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
