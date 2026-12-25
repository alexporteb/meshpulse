"""Async HTTP client for Remnawave panel API (nodes, profiles, keygen, hosts)."""
from __future__ import annotations

from typing import Any, Optional

import httpx

from app.config import settings


def is_configured() -> bool:
    return bool(settings.REMNAWAVE_API_URL and settings.REMNAWAVE_API_KEY)


def _headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {settings.REMNAWAVE_API_KEY}",
        "Content-Type": "application/json",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-For": "127.0.0.1",
    }


async def _req(method: str, path: str, json_body: Any = None, timeout: float = 12.0) -> Any:
    if not is_configured():
        return None
    url = settings.REMNAWAVE_API_URL.rstrip("/") + path
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.request(method, url, headers=_headers(), json=json_body)
        resp.raise_for_status()
        if not resp.text.strip():
            return {}
        return resp.json()


async def get_nodes() -> list[dict[str, Any]]:
    data = await _req("GET", "/api/nodes")
    if isinstance(data, dict):
        return data.get("response") or []
    return []


async def get_system_stats() -> dict[str, Any]:
    data = await _req("GET", "/api/system/stats")
    if isinstance(data, dict):
        return data.get("response") or {}
    return {}


async def get_keygen() -> Optional[str]:
    data = await _req("GET", "/api/keygen")
    if isinstance(data, dict):
        resp = data.get("response") or {}
        return resp.get("pubKey") or resp.get("secretKey")
    return None


async def get_config_profiles() -> list[dict[str, Any]]:
    data = await _req("GET", "/api/config-profiles")
    if isinstance(data, dict):
        resp = data.get("response") or {}
        return resp.get("configProfiles") or (resp if isinstance(resp, list) else [])
    return []


async def get_hosts() -> list[dict[str, Any]]:
    data = await _req("GET", "/api/hosts")
    if isinstance(data, dict):
        return data.get("response") or []
    return []


async def bulk_disable_hosts(uuids: list[str]) -> bool:
    if not uuids:
        return True
    await _req("POST", "/api/hosts/bulk/disable", json_body={"uuids": uuids})
    return True


async def bulk_enable_hosts(uuids: list[str]) -> bool:
    if not uuids:
        return True
    await _req("POST", "/api/hosts/bulk/enable", json_body={"uuids": uuids})
    return True


async def create_node(payload: dict[str, Any]) -> dict[str, Any]:
    data = await _req("POST", "/api/nodes", json_body=payload)
    return (data or {}).get("response") or {}


async def create_config_profile(name: str, config: dict[str, Any]) -> dict[str, Any]:
    data = await _req("POST", "/api/config-profiles", json_body={"name": name, "config": config})
    return (data or {}).get("response") or {}
