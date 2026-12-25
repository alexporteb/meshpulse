"""Strict Pydantic models with anti-injection validation for IPs, domains, ports, and roles."""
from __future__ import annotations

import ipaddress
import re
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

NodeRole = Literal["edge", "bridge", "exit", "panel"]
_DOMAIN_RE = re.compile(r"^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$")
_NAME_RE = re.compile(r"^[a-zA-Z0-9А-Яа-яёЁ _.-]{1,48}$")


def _validate_ip(val: str) -> str:
    clean = (val or "").strip()
    ipaddress.ip_address(clean)
    return clean


class NodeCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=48)
    role: NodeRole
    ip: str
    egress_ip: Optional[str] = None
    domain: Optional[str] = None
    ssh_port: int = Field(default=22132, ge=1, le=65535)
    weight: int = Field(default=100, ge=0, le=256)
    is_backup: bool = False
    is_disabled: bool = False
    remnawave_uuid: Optional[str] = None
    links_to: list[str] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        clean = v.strip()
        if not _NAME_RE.match(clean):
            raise ValueError("Invalid node name")
        return clean

    @field_validator("ip")
    @classmethod
    def check_ip(cls, v: str) -> str:
        return _validate_ip(v)

    @field_validator("egress_ip")
    @classmethod
    def check_egress_ip(cls, v: Optional[str]) -> Optional[str]:
        if not v or not v.strip():
            return None
        return _validate_ip(v)

    @field_validator("domain")
    @classmethod
    def check_domain(cls, v: Optional[str]) -> Optional[str]:
        if not v or not v.strip():
            return None
        clean = v.strip().lower()
        if not _DOMAIN_RE.match(clean):
            raise ValueError("Invalid domain name")
        return clean


class BalanceUpdate(BaseModel):
    weight: int = Field(..., ge=0, le=256)
    is_backup: bool = False
    is_disabled: bool = False


class QuarantineRequest(BaseModel):
    days: int = Field(default=5, ge=1, le=30)


class RollbackRequest(BaseModel):
    backup_id: Optional[str] = None


class PreFlightRequest(BaseModel):
    ips: list[str] = Field(..., min_length=1, max_length=5)
    ssh_port: int = Field(default=22, ge=1, le=65535)
    root_password: Optional[str] = Field(default=None, max_length=256)

    @field_validator("ips")
    @classmethod
    def check_ips(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for raw in v:
            ip = _validate_ip(raw)
            if ip not in out:
                out.append(ip)
        return out


class DeployRequest(BaseModel):
    role: NodeRole
    name: str = Field(..., min_length=1, max_length=48)
    ip: str
    egress_ip: Optional[str] = None
    domain: str
    ssh_port: int = Field(default=22, ge=1, le=65535)
    root_password: Optional[str] = Field(default=None, max_length=256)

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        clean = v.strip()
        if not _NAME_RE.match(clean):
            raise ValueError("Invalid node name")
        return clean

    @field_validator("ip")
    @classmethod
    def check_ip(cls, v: str) -> str:
        return _validate_ip(v)

    @field_validator("egress_ip")
    @classmethod
    def check_egress_ip(cls, v: Optional[str]) -> Optional[str]:
        if not v or not v.strip():
            return None
        return _validate_ip(v)

    @field_validator("domain")
    @classmethod
    def check_domain(cls, v: str) -> str:
        clean = v.strip().lower()
        if not _DOMAIN_RE.match(clean):
            raise ValueError("Invalid domain name")
        return clean


class ReplaceRequest(BaseModel):
    old_node_id: str = Field(..., min_length=1, max_length=64)
    new_ip: str
    new_egress_ip: Optional[str] = None
    new_domain: str
    ssh_port: int = Field(default=22, ge=1, le=65535)
    root_password: Optional[str] = Field(default=None, max_length=256)

    @field_validator("new_ip")
    @classmethod
    def check_new_ip(cls, v: str) -> str:
        return _validate_ip(v)

    @field_validator("new_egress_ip")
    @classmethod
    def check_new_egress_ip(cls, v: Optional[str]) -> Optional[str]:
        if not v or not v.strip():
            return None
        return _validate_ip(v)

    @field_validator("new_domain")
    @classmethod
    def check_new_domain(cls, v: str) -> str:
        clean = v.strip().lower()
        if not _DOMAIN_RE.match(clean):
            raise ValueError("Invalid domain name")
        return clean


_SSH_KEY_PREFIXES = (
    "ssh-ed25519 ",
    "ssh-rsa ",
    "ecdsa-sha2-nistp256 ",
    "ecdsa-sha2-nistp384 ",
    "ecdsa-sha2-nistp521 ",
    "sk-ssh-ed25519@openssh.com ",
)


class SSHKeyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=48)
    public_key: str = Field(..., min_length=20, max_length=4096)

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        clean = v.strip()
        if not _NAME_RE.match(clean):
            raise ValueError("Invalid SSH key name")
        return clean

    @field_validator("public_key")
    @classmethod
    def check_public_key(cls, v: str) -> str:
        if "\n" in v or "\r" in v:
            raise ValueError("SSH public key must be a single line")
        clean = v.strip()
        if not clean.startswith(_SSH_KEY_PREFIXES):
            raise ValueError("Unsupported SSH public key type")
        parts = clean.split()
        if len(parts) < 2:
            raise ValueError("Malformed SSH public key")
        return clean
