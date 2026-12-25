"""Pre-Flight IP screening route."""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, Request

from app.models import PreFlightRequest
from app.preflight import check_ip_preflight
from app.security import verify_csrf

router = APIRouter(prefix="/api/preflight")


@router.post("/check")
async def preflight_check(payload: PreFlightRequest, request: Request):
    verify_csrf(request)
    results = await asyncio.gather(*[
        check_ip_preflight(ip, ssh_port=payload.ssh_port, root_password=payload.root_password)
        for ip in payload.ips
    ])
    return {"results": results}
