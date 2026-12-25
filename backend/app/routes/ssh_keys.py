"""Saved SSH public keys management routes."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app import db
from app.models import SSHKeyCreate
from app.security import get_actor, verify_csrf

router = APIRouter(prefix="/api/ssh-keys")


@router.get("")
async def list_ssh_keys():
    return {"keys": await db.list_ssh_keys()}


@router.post("")
async def create_ssh_key(payload: SSHKeyCreate, request: Request):
    verify_csrf(request)
    created = await db.create_ssh_key(payload.name, payload.public_key)
    await db.add_audit(get_actor(request), "ssh_key_add", payload.name, "ok", created["id"])
    return {"key": created}


@router.delete("/{key_id}")
async def delete_ssh_key(key_id: str, request: Request):
    verify_csrf(request)
    ok = await db.delete_ssh_key(key_id)
    if not ok:
        raise HTTPException(status_code=404, detail="SSH key not found")
    await db.add_audit(get_actor(request), "ssh_key_delete", key_id, "ok", "")
    return {"ok": True}
