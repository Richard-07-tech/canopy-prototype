"""Vercel Python ASGI entrypoint for Canopy India v6 (14-tile sample demo).

Runs the real Canopy v6/v7/v12 FastAPI backend with CANOPY_DEV_SAMPLE=1 and
CANOPY_ALLOW_NO_BOUNDARIES=1 (no GADM boundary redistribution) on the 14-tile
sample COG in ../data_sample/.
"""
from __future__ import annotations

import os
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

# Serverless defaults: 14-tile sample mode, no GADM boundaries, STRtree spatial index ON
os.environ.setdefault("CANOPY_DEV_SAMPLE", "1")
os.environ.setdefault("CANOPY_ALLOW_NO_BOUNDARIES", "1")
os.environ.setdefault("CANOPY_SPATIAL_INDEX", "1")
os.environ.setdefault("CANOPY_DATA_DIR", str(REPO_ROOT / "data_sample"))
os.environ.setdefault("GDAL_CACHEMAX", "128")

from ._app.main import app, ensure_loaded  # noqa: E402


class VercelApiPrefixMiddleware:
    """Ensure routes work seamlessly under /api/* on Vercel and /* in direct tests."""

    def __init__(self, inner_app):
        self.inner_app = inner_app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            ensure_loaded()
            path = scope.get("path", "")
            if path == "/api" or path.startswith("/api/"):
                scope = dict(scope)
                scope["root_path"] = "/api"
                scope["path"] = path[4:] or "/"
                raw = scope.get("raw_path")
                if isinstance(raw, (bytes, bytearray)) and raw.startswith(b"/api"):
                    scope["raw_path"] = raw[4:] or b"/"
        return await self.inner_app(scope, receive, send)


# Configure OpenAPI root_path for /api/docs and wrap with prefix normalizer
app.root_path = "/api"
app.add_middleware(VercelApiPrefixMiddleware)

# Warm-load data at module import time so first request stays fast
ensure_loaded()
