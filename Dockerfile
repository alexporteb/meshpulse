# Stage 1: Build React + Vite frontend
FROM node:22-alpine AS frontend-build
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Minimal Python 3.12 runtime (non-root)
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
      openssh-client ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1000 meshpulse \
    && useradd -u 1000 -g meshpulse -m -s /usr/sbin/nologin meshpulse \
    && mkdir -p /data /app/static \
    && chown -R meshpulse:meshpulse /data /app

COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=meshpulse:meshpulse backend/app ./app
COPY --from=frontend-build --chown=meshpulse:meshpulse /build/dist ./static

USER meshpulse
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
