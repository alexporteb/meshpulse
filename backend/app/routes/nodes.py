"""Node CRUD, balance, quarantine, rollback, hardware re-tune, channel test, and 1-click update routes."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Request

from app import db, haproxy_mgr
from app.deployer import run_node_update_job, run_retune_job
from app.jobs import job_hub
from app.models import BalanceUpdate, NodeCreate, QuarantineRequest, RollbackRequest
from app.preflight import run_channel_test_job
from app.security import get_actor, verify_csrf

router = APIRouter(prefix="/api/nodes")


@router.get("")
async def list_nodes():
    return {"nodes": await db.list_nodes()}


@router.post("")
async def create_node(payload: NodeCreate, request: Request):
    verify_csrf(request)
    node = await db.create_node(payload.model_dump())
    await db.add_audit(get_actor(request), "node_create", node["name"], "ok", f"{node['ip']} ({node['role']})")
    return {"node": node}


@router.delete("/{node_id}")
async def delete_node(node_id: str, request: Request):
    verify_csrf(request)
    node = await db.get_node(node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    await db.delete_node(node_id)
    await db.add_audit(get_actor(request), "node_delete", node["name"], "ok", node["ip"])
    return {"ok": True}


@router.post("/{node_id}/retune")
async def retune_node(node_id: str, request: Request):
    verify_csrf(request)
    node = await db.get_node(node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    job_id = job_hub.create()
    asyncio.create_task(run_retune_job(job_id, node))
    return {"job_id": job_id}


@router.post("/{node_id}/update")
async def update_node_runtime(node_id: str, request: Request, upgrade_os: bool = False):
    verify_csrf(request)
    node = await db.get_node(node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    job_id = job_hub.create()
    asyncio.create_task(run_node_update_job(job_id, node, upgrade_os=upgrade_os))
    return {"job_id": job_id}


@router.post("/{node_id}/channel-test")
async def channel_test(node_id: str, request: Request):
    verify_csrf(request)
    node = await db.get_node(node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    job_id = job_hub.create()
    asyncio.create_task(run_channel_test_job(job_id, node))
    return {"job_id": job_id}


@router.post("/{node_id}/balance")
async def balance_node(node_id: str, payload: BalanceUpdate, request: Request):
    verify_csrf(request)
    node = await db.get_node(node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    res = await haproxy_mgr.apply_balance_to_bridges(
        node,
        weight=payload.weight,
        is_backup=payload.is_backup,
        is_disabled=payload.is_disabled,
    )
    await db.update_node(node_id, {
        "weight": payload.weight,
        "is_backup": payload.is_backup,
        "is_disabled": payload.is_disabled,
        "quarantine_until": None if not payload.is_disabled else node.get("quarantine_until"),
    })
    await db.add_audit(
        get_actor(request),
        "balance",
        node["name"],
        "ok",
        f"w={payload.weight} backup={payload.is_backup} disabled={payload.is_disabled}",
    )
    return res


@router.post("/{node_id}/quarantine")
async def quarantine_node(node_id: str, payload: QuarantineRequest, request: Request):
    verify_csrf(request)
    node = await db.get_node(node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    until = (datetime.now(timezone.utc) + timedelta(days=payload.days)).isoformat()
    await haproxy_mgr.apply_balance_to_bridges(node, weight=node["weight"], is_backup=False, is_disabled=True)
    await db.update_node(node_id, {"is_disabled": True, "quarantine_until": until})
    await db.add_audit(get_actor(request), "quarantine", node["name"], "ok", f"{payload.days}d until {until}")
    return {"ok": True, "quarantine_until": until}


@router.post("/{node_id}/rollback")
async def rollback_node(node_id: str, payload: RollbackRequest, request: Request):
    verify_csrf(request)
    node = await db.get_node(node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    res = await haproxy_mgr.rollback_node_config(node, payload.backup_id)
    await db.add_audit(get_actor(request), "rollback", node["name"], "ok" if res["ok"] else "error", res["detail"])
    return res
