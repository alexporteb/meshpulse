"""Topology & WebSocket log streaming routes."""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.jobs import job_hub
from app.topology import collect_topology

router = APIRouter()


@router.get("/api/topology")
async def get_topology():
    return await collect_topology()


@router.websocket("/api/ws/logs/{job_id}")
async def ws_logs(websocket: WebSocket, job_id: str):
    await websocket.accept()
    history, queue, already_done = job_hub.subscribe(job_id)
    try:
        for ev in history:
            await websocket.send_json(ev)
        if already_done:
            return
        while True:
            ev = await asyncio.wait_for(queue.get(), timeout=120)
            await websocket.send_json(ev)
            if ev.get("type") in ("done", "error"):
                break
    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass
    finally:
        job_hub.unsubscribe(job_id, queue)
