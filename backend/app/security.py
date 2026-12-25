"""Security middleware: strict headers, sliding-window anti-bruteforce rate limit, CSRF, OPSEC guard."""
from __future__ import annotations

import hmac
import re
import secrets
import time
from collections import defaultdict, deque
from typing import Optional

from fastapi import HTTPException, Request, Response
from starlette.middleware.base import BaseHTTPMiddleware

from app.config import settings

# Forbidden words on RU edge/bridge SSH commands (strict OPSEC)
_FORBIDDEN_RU_TERMS = re.compile(
    r"\b(vless|xray|xray-core|remnawave|remnanode|reality|xhttp|dpi|vpn|proxy|bypass)\b",
    re.IGNORECASE,
)


def assert_ru_opsec(command: str) -> None:
    """Raise ValueError if a command destined for an RU node contains OPSEC-sensitive terms."""
    match = _FORBIDDEN_RU_TERMS.search(command or "")
    if match:
        raise ValueError(f"OPSEC guard blocked forbidden term '{match.group(0)}' for RU node command")


class SlidingWindowRateLimiter:
    def __init__(self, max_requests: int, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str, now: Optional[float] = None) -> bool:
        ts = time.monotonic() if now is None else now
        dq = self._hits[key]
        cutoff = ts - self.window_seconds
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= self.max_requests:
            return False
        dq.append(ts)
        return True


class CSRFStore:
    def __init__(self) -> None:
        self._tokens: dict[str, float] = {}

    def issue(self) -> str:
        token = secrets.token_urlsafe(32)
        now = time.monotonic()
        # Prune expired (> 6h)
        if len(self._tokens) > 512:
            self._tokens = {k: v for k, v in self._tokens.items() if now - v < 21600}
        self._tokens[token] = now
        return token

    def verify(self, token: str) -> bool:
        if not token:
            return False
        now = time.monotonic()
        for stored, issued_at in list(self._tokens.items()):
            if now - issued_at > 21600:
                self._tokens.pop(stored, None)
                continue
            if hmac.compare_digest(stored, token):
                return True
        return False


read_limiter = SlidingWindowRateLimiter(settings.RATE_LIMIT_PER_MIN, 60)
mutate_limiter = SlidingWindowRateLimiter(settings.MUTATE_RATE_LIMIT_PER_MIN, 60)
csrf_store = CSRFStore()


def get_client_ip(request: Request) -> str:
    fwd = request.headers.get("X-Real-IP") or request.headers.get("X-Forwarded-For") or ""
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def get_actor(request: Request) -> str:
    return request.headers.get(settings.TRUSTED_AUTH_HEADER, "").strip() or "admin"


def verify_csrf(request: Request) -> None:
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        token = request.headers.get("X-CSRF-Token", "")
        if not csrf_store.verify(token):
            raise HTTPException(status_code=403, detail="Invalid or missing CSRF token")


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        client_ip = get_client_ip(request)
        path = request.url.path

        if path.startswith("/api/") and path != "/api/health":
            limiter = mutate_limiter if request.method in ("POST", "PUT", "PATCH", "DELETE") else read_limiter
            if not limiter.allow(client_ip):
                return Response(
                    content='{"detail":"Too many requests"}',
                    status_code=429,
                    media_type="application/json",
                    headers={"Retry-After": "60"},
                )

            if settings.REQUIRE_AUTH_HEADER and not request.headers.get(settings.TRUSTED_AUTH_HEADER):
                # Silent 404 hides the app existence from unauthenticated probes
                return Response(content="", status_code=404)

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
        response.headers["Cache-Control"] = "no-store" if path.startswith("/api/") else "public, max-age=300"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; "
            "connect-src 'self' wss: ws:; "
            "frame-ancestors 'none'; "
            "base-uri 'self';"
        )
        return response
