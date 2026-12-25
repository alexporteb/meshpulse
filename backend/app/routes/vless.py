"""VLESS / XHTTP / Host parameter catalog, presets, and bulk-patch routes."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app import remnawave_client
from app.security import verify_csrf
from app.vless_mgr import (
    VLESS_PARAM_CATALOG,
    VLESS_PRESETS,
    apply_hosts_patch_preview,
    summarize_hosts,
)

router = APIRouter(prefix="/api/vless")


class BulkPatchRequest(BaseModel):
    uuids: list[str] = Field(..., min_length=1)
    patch: dict[str, Any]
    dry_run: bool = True


@router.get("/catalog")
async def get_catalog():
    return {"params": VLESS_PARAM_CATALOG, "presets": VLESS_PRESETS}


@router.get("/hosts")
async def get_hosts():
    if not remnawave_client.is_configured():
        return {"hosts": [], "configured": False}
    hosts = await remnawave_client.get_hosts()
    return {"hosts": summarize_hosts(hosts), "configured": True}


@router.get("/profiles")
async def get_profiles():
    if not remnawave_client.is_configured():
        return {"profiles": [], "configured": False}
    profiles = await remnawave_client.get_config_profiles()
    return {"profiles": profiles, "configured": True}


@router.post("/hosts/bulk-patch")
async def bulk_patch_hosts(payload: BulkPatchRequest, request: Request):
    verify_csrf(request)
    return await apply_hosts_patch_preview(payload.uuids, payload.patch, dry_run=payload.dry_run)
