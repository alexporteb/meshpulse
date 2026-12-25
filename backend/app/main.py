"""MeshPulse FastAPI entrypoint."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from app import db, remnawave_client
from app.config import settings
from app.routes import audit, deploy, nodes, preflight, ssh_keys, topology, vless
from app.security import SecurityHeadersMiddleware, csrf_store


@asynccontextmanager
async def lifespan(app: FastAPI):
    await db.init_db()
    yield


app = FastAPI(title=settings.APP_NAME, version=settings.APP_VERSION, lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(SecurityHeadersMiddleware)

app.include_router(topology.router)
app.include_router(nodes.router)
app.include_router(preflight.router)
app.include_router(deploy.router)
app.include_router(vless.router)
app.include_router(audit.router)
app.include_router(ssh_keys.router)


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "version": settings.APP_VERSION,
        "panel_connected": remnawave_client.is_configured(),
    }


@app.get("/api/csrf")
async def get_csrf():
    return {"csrf_token": csrf_store.issue()}


_STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
if _STATIC_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=str(_STATIC_DIR / "assets")), name="assets")

    @app.get("/{full_path:path}")
    async def spa_fallback(full_path: str):
        if full_path.startswith("api/"):
            return Response(content="", status_code=404)
        candidate = _STATIC_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(_STATIC_DIR / "index.html"))
