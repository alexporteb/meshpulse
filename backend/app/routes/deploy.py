"""Deploy & Replace wizard routes."""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Request

from app import db
from app.deployer import run_deploy_job
from app.jobs import job_hub
from app.models import DeployRequest, ReplaceRequest
from app.security import verify_csrf

router = APIRouter(prefix="/api/deploy")


@router.post("/run")
async def deploy_run(payload: DeployRequest, request: Request):
    verify_csrf(request)
    job_id = job_hub.create()
    asyncio.create_task(run_deploy_job(
        job_id,
        role=payload.role,
        name=payload.name,
        ip=payload.ip,
        egress_ip=payload.egress_ip,
        domain=payload.domain,
        ssh_port=payload.ssh_port,
        root_password=payload.root_password,
    ))
    return {"job_id": job_id}


@router.post("/replace")
async def deploy_replace(payload: ReplaceRequest, request: Request):
    verify_csrf(request)
    old = await db.get_node(payload.old_node_id)
    if not old:
        raise HTTPException(status_code=404, detail="Old node not found")
    job_id = job_hub.create()
    asyncio.create_task(run_deploy_job(
        job_id,
        role=old["role"],
        name=f"{old['name']} (new)",
        ip=payload.new_ip,
        egress_ip=payload.new_egress_ip,
        domain=payload.new_domain,
        ssh_port=payload.ssh_port,
        root_password=payload.root_password,
    ))
    return {"job_id": job_id}
