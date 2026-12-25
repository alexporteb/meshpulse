"""SQLite persistence for node inventory, audit log, config backups, and channel tests."""
from __future__ import annotations

import json
import os
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import aiosqlite

from app.config import settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    ip TEXT NOT NULL,
    egress_ip TEXT,
    domain TEXT,
    ssh_port INTEGER NOT NULL DEFAULT 22132,
    weight INTEGER NOT NULL DEFAULT 100,
    is_backup INTEGER NOT NULL DEFAULT 0,
    is_disabled INTEGER NOT NULL DEFAULT 0,
    remnawave_uuid TEXT,
    links_to TEXT NOT NULL DEFAULT '[]',
    quarantine_until TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    status TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS config_backups (
    id TEXT PRIMARY KEY,
    node_id TEXT NOT NULL,
    node_name TEXT NOT NULL,
    remote_path TEXT NOT NULL,
    content TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ssh_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    public_key TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""


def _utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


async def init_db() -> None:
    Path(settings.DATA_DIR).mkdir(parents=True, exist_ok=True)
    async with aiosqlite.connect(settings.DB_PATH) as db:
        await db.executescript(SCHEMA_SQL)
        await db.commit()
    await seed_nodes_if_empty()


async def seed_nodes_if_empty() -> None:
    seed_path = Path(settings.NODES_SEED_PATH)
    if not seed_path.is_file():
        return
    async with aiosqlite.connect(settings.DB_PATH) as db:
        cur = await db.execute("SELECT COUNT(*) FROM nodes")
        row = await cur.fetchone()
        if row and row[0] > 0:
            return
        try:
            items = json.loads(seed_path.read_text(encoding="utf-8"))
        except Exception:
            return
        if not isinstance(items, list):
            return
        for item in items:
            if not isinstance(item, dict) or not item.get("ip"):
                continue
            node_id = str(item.get("id") or f"n-{secrets.token_hex(4)}")
            await db.execute(
                """
                INSERT OR IGNORE INTO nodes
                    (id, name, role, ip, egress_ip, domain, ssh_port, weight, is_backup, is_disabled, remnawave_uuid, links_to, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    node_id,
                    str(item.get("name") or node_id),
                    str(item.get("role") or "exit"),
                    str(item["ip"]),
                    item.get("egress_ip"),
                    item.get("domain"),
                    int(item.get("ssh_port") or 22132),
                    int(item.get("weight") or 100),
                    1 if item.get("is_backup") else 0,
                    1 if item.get("is_disabled") else 0,
                    item.get("remnawave_uuid"),
                    json.dumps(item.get("links_to") or []),
                    _utcnow(),
                ),
            )
        await db.commit()


def _row_to_node(row: aiosqlite.Row) -> dict[str, Any]:
    links = []
    try:
        links = json.loads(row["links_to"] or "[]")
    except Exception:
        links = []
    return {
        "id": row["id"],
        "name": row["name"],
        "role": row["role"],
        "ip": row["ip"],
        "egress_ip": row["egress_ip"],
        "domain": row["domain"],
        "ssh_port": int(row["ssh_port"]),
        "weight": int(row["weight"]),
        "is_backup": bool(row["is_backup"]),
        "is_disabled": bool(row["is_disabled"]),
        "remnawave_uuid": row["remnawave_uuid"],
        "links_to": links,
        "quarantine_until": row["quarantine_until"],
        "created_at": row["created_at"],
    }


async def list_nodes() -> list[dict[str, Any]]:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM nodes ORDER BY role ASC, name ASC")
        rows = await cur.fetchall()
        return [_row_to_node(r) for r in rows]


async def get_node(node_id: str) -> Optional[dict[str, Any]]:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM nodes WHERE id = ?", (node_id,))
        row = await cur.fetchone()
        return _row_to_node(row) if row else None


async def create_node(data: dict[str, Any]) -> dict[str, Any]:
    node_id = str(data.get("id") or f"n-{secrets.token_hex(4)}")
    created_at = _utcnow()
    async with aiosqlite.connect(settings.DB_PATH) as db:
        await db.execute(
            """
            INSERT INTO nodes
                (id, name, role, ip, egress_ip, domain, ssh_port, weight, is_backup, is_disabled, remnawave_uuid, links_to, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                node_id,
                data["name"],
                data["role"],
                data["ip"],
                data.get("egress_ip"),
                data.get("domain"),
                int(data.get("ssh_port") or 22132),
                int(data.get("weight") or 100),
                1 if data.get("is_backup") else 0,
                1 if data.get("is_disabled") else 0,
                data.get("remnawave_uuid"),
                json.dumps(data.get("links_to") or []),
                created_at,
            ),
        )
        await db.commit()
    return await get_node(node_id)  # type: ignore[return-value]


async def update_node(node_id: str, fields: dict[str, Any]) -> Optional[dict[str, Any]]:
    allowed = {"name", "role", "ip", "egress_ip", "domain", "ssh_port", "weight", "is_backup", "is_disabled", "remnawave_uuid", "links_to", "quarantine_until"}
    updates = []
    params: list[Any] = []
    for k, v in fields.items():
        if k not in allowed:
            continue
        if k in ("is_backup", "is_disabled"):
            v = 1 if v else 0
        elif k == "links_to":
            v = json.dumps(v)
        updates.append(f"{k} = ?")
        params.append(v)
    if not updates:
        return await get_node(node_id)
    params.append(node_id)
    async with aiosqlite.connect(settings.DB_PATH) as db:
        await db.execute(f"UPDATE nodes SET {', '.join(updates)} WHERE id = ?", params)
        await db.commit()
    return await get_node(node_id)


async def delete_node(node_id: str) -> bool:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        cur = await db.execute("DELETE FROM nodes WHERE id = ?", (node_id,))
        await db.commit()
        return cur.rowcount > 0


async def add_audit(actor: str, action: str, target: str, status: str, details: str = "") -> None:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        await db.execute(
            "INSERT INTO audit_log (ts, actor, action, target, status, details) VALUES (?, ?, ?, ?, ?, ?)",
            (_utcnow(), actor[:64], action[:64], target[:128], status[:32], details[:1000]),
        )
        await db.commit()


async def list_audit(limit: int = 100) -> list[dict[str, Any]]:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (max(1, min(500, limit)),))
        return [dict(r) for r in await cur.fetchall()]


async def save_backup(node_id: str, node_name: str, remote_path: str, content: str, summary: str) -> str:
    backup_id = f"bk-{secrets.token_hex(5)}"
    async with aiosqlite.connect(settings.DB_PATH) as db:
        await db.execute(
            "INSERT INTO config_backups (id, node_id, node_name, remote_path, content, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (backup_id, node_id, node_name, remote_path, content, summary[:200], _utcnow()),
        )
        await db.commit()
    return backup_id


async def get_backup(backup_id: Optional[str], node_id: str) -> Optional[dict[str, Any]]:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        if backup_id:
            cur = await db.execute("SELECT * FROM config_backups WHERE id = ? AND node_id = ?", (backup_id, node_id))
        else:
            cur = await db.execute("SELECT * FROM config_backups WHERE node_id = ? ORDER BY created_at DESC LIMIT 1", (node_id,))
        row = await cur.fetchone()
        return dict(row) if row else None


async def list_backups(limit: int = 50) -> list[dict[str, Any]]:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT id, node_id, node_name, remote_path, summary, created_at FROM config_backups ORDER BY created_at DESC LIMIT ?",
            (max(1, min(200, limit)),),
        )
        return [dict(r) for r in await cur.fetchall()]


async def list_ssh_keys() -> list[dict[str, Any]]:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT id, name, public_key, created_at FROM ssh_keys ORDER BY created_at DESC")
        return [dict(r) for r in await cur.fetchall()]


async def create_ssh_key(name: str, public_key: str) -> dict[str, Any]:
    key_id = f"key-{secrets.token_hex(5)}"
    created_at = _utcnow()
    async with aiosqlite.connect(settings.DB_PATH) as db:
        await db.execute(
            "INSERT INTO ssh_keys (id, name, public_key, created_at) VALUES (?, ?, ?, ?)",
            (key_id, name, public_key, created_at),
        )
        await db.commit()
    return {"id": key_id, "name": name, "public_key": public_key, "created_at": created_at}


async def delete_ssh_key(key_id: str) -> bool:
    async with aiosqlite.connect(settings.DB_PATH) as db:
        cur = await db.execute("DELETE FROM ssh_keys WHERE id = ?", (key_id,))
        await db.commit()
        return cur.rowcount > 0
