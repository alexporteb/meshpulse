"""In-memory async job log broadcaster for WebSocket streaming."""
from __future__ import annotations

import asyncio
import secrets
from typing import Any


class JobHub:
    def __init__(self) -> None:
        self._logs: dict[str, list[dict[str, Any]]] = {}
        self._queues: dict[str, list[asyncio.Queue[dict[str, Any]]]] = {}
        self._done: set[str] = set()

    def create(self) -> str:
        job_id = f"job-{secrets.token_hex(6)}"
        self._logs[job_id] = []
        self._queues[job_id] = []
        # Keep memory bounded
        if len(self._logs) > 64:
            oldest = next(iter(self._logs))
            self._logs.pop(oldest, None)
            self._queues.pop(oldest, None)
            self._done.discard(oldest)
        return job_id

    async def emit(self, job_id: str, line: str) -> None:
        event = {"type": "log", "line": line}
        self._logs.setdefault(job_id, []).append(event)
        for q in list(self._queues.get(job_id, [])):
            await q.put(event)

    async def finish(self, job_id: str, ok: bool, line: str = "") -> None:
        event: dict[str, Any] = {"type": "done" if ok else "error", "ok": ok}
        if line:
            event["line"] = line
        self._logs.setdefault(job_id, []).append(event)
        self._done.add(job_id)
        for q in list(self._queues.get(job_id, [])):
            await q.put(event)

    def subscribe(self, job_id: str) -> tuple[list[dict[str, Any]], asyncio.Queue[dict[str, Any]], bool]:
        history = list(self._logs.get(job_id, []))
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._queues.setdefault(job_id, []).append(q)
        return history, q, job_id in self._done

    def unsubscribe(self, job_id: str, q: asyncio.Queue[dict[str, Any]]) -> None:
        qs = self._queues.get(job_id, [])
        if q in qs:
            qs.remove(q)


job_hub = JobHub()
