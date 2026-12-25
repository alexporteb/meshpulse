"""Audit log & config backups routes."""
from __future__ import annotations

from fastapi import APIRouter

from app import db

router = APIRouter(prefix="/api/audit")


@router.get("")
async def get_audit():
    return {
        "items": await db.list_audit(100),
        "backups": await db.list_backups(50),
    }
