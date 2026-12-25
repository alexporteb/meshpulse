"""Async SSH execution engine with live log streaming and strict RU OPSEC enforcement."""
from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Awaitable, Callable, Optional

import asyncssh

from app.config import settings
from app.security import assert_ru_opsec

LogCallback = Callable[[str], Awaitable[None]]


def _client_keys() -> Optional[list[str]]:
    p = Path(settings.SSH_KEY_PATH)
    if p.is_file():
        return [str(p)]
    return None


async def run_ssh(
    host: str,
    command: str,
    *,
    port: int = 22132,
    username: str = "root",
    password: Optional[str] = None,
    timeout: int = 15,
    is_ru_node: bool = False,
) -> tuple[int, str, str]:
    """Run a single SSH command and return (exit_code, stdout, stderr)."""
    if is_ru_node:
        assert_ru_opsec(command)

    connect_kwargs: dict = {
        "host": host,
        "port": port,
        "username": username,
        "known_hosts": None,
        "connect_timeout": min(timeout, 10),
    }
    if password:
        connect_kwargs["password"] = password
        connect_kwargs["preferred_auth"] = "password"
    else:
        keys = _client_keys()
        if keys:
            connect_kwargs["client_keys"] = keys

    async with asyncssh.connect(**connect_kwargs) as conn:
        result = await asyncio.wait_for(conn.run(command, check=False), timeout=timeout)
        return (
            result.exit_status or 0,
            (result.stdout or "").strip(),
            (result.stderr or "").strip(),
        )


async def stream_ssh(
    host: str,
    command: str,
    on_line: LogCallback,
    *,
    port: int = 22132,
    username: str = "root",
    password: Optional[str] = None,
    timeout: int = 180,
    is_ru_node: bool = False,
) -> int:
    """Run an SSH command and stream stdout/stderr lines to on_line callback."""
    if is_ru_node:
        assert_ru_opsec(command)

    connect_kwargs: dict = {
        "host": host,
        "port": port,
        "username": username,
        "known_hosts": None,
        "connect_timeout": 10,
    }
    if password:
        connect_kwargs["password"] = password
        connect_kwargs["preferred_auth"] = "password"
    else:
        keys = _client_keys()
        if keys:
            connect_kwargs["client_keys"] = keys

    async with asyncssh.connect(**connect_kwargs) as conn:
        async with conn.create_process(command) as proc:
            async def _read_stream(stream) -> None:
                while True:
                    line = await stream.readline()
                    if not line:
                        break
                    await on_line(line.rstrip("\r\n"))

            await asyncio.wait_for(
                asyncio.gather(_read_stream(proc.stdout), _read_stream(proc.stderr)),
                timeout=timeout,
            )
            await proc.wait()
            return proc.exit_status or 0
