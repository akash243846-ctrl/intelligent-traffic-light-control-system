from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes import (
    analytics,
    auth,
    emergency,
    junctions,
    models_ml,
    monitoring,
    pedestrians,
    reports,
    signals,
    system,
)
from app.core.config import settings
from app.core.logging_config import logger
from app.db.database import Base, SessionLocal, engine
from app.db.models import Junction, ModelVersion
from app.db.seed import seed_database
from app.services.signal_service import signal_manager
from app.services.vision_service import vision_engine


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Starting SMARTFLOW AI backend...")
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_database(db)
        active_model = db.query(ModelVersion).filter(ModelVersion.is_active.is_(True)).first()
        if active_model and (
            not Path(active_model.weights_path).exists()
            or (
                active_model.is_custom_trained
                and active_model.map50 is not None
                and active_model.map50 < 0.25
            )
        ):
            logger.warning(
                f"Active model {active_model.version_tag} is missing or under-trained "
                f"(mAP50={active_model.map50}); falling back to yolo11n-coco-v1."
            )
            fallback_model = (
                db.query(ModelVersion).filter(ModelVersion.version_tag == "yolo11n-coco-v1").first()
            )
            if fallback_model and Path(fallback_model.weights_path).exists():
                for m in db.query(ModelVersion).all():
                    m.is_active = m.id == fallback_model.id
                db.commit()
                active_model = fallback_model

        if active_model:
            vision_engine.ensure_loaded(
                weights_path=active_model.weights_path,
                version_tag=active_model.version_tag,
                is_custom_trained=active_model.is_custom_trained,
            )
        else:
            vision_engine.ensure_loaded()

        for j in db.query(Junction).all():
            signal_manager.get_or_init(
                j.id,
                mode=j.mode,
                min_green=j.min_green_seconds,
                max_green=j.max_green_seconds,
                amber_s=j.amber_seconds,
                all_red_s=j.all_red_seconds,
                max_wait_s=j.max_wait_seconds,
                is_primary_webcam=j.is_primary_webcam,
            )
    finally:
        db.close()

    logger.info("SMARTFLOW AI backend ready (Swagger UI at /docs).")
    yield
    logger.info("Shutting down SMARTFLOW AI backend.")


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "Intelligent Traffic Light Control System using live laptop webcam / uploaded traffic video "
        "YOLO Nano + ByteTrack inference, PCU density estimation, adaptive N/S/E/W signal control, "
        "emergency & pedestrian priority, multi-junction coordination, and SQLite analytics."
    ),
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

for router in (
    auth.router,
    junctions.router,
    monitoring.router,
    signals.router,
    emergency.router,
    pedestrians.router,
    analytics.router,
    models_ml.router,
    reports.router,
    system.router,
):
    app.include_router(router, prefix=settings.api_prefix)


_FRONTEND_DIST = (Path(__file__).resolve().parents[2] / "frontend" / "dist").resolve()
if (_FRONTEND_DIST / "index.html").is_file():
    if (_FRONTEND_DIST / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=str(_FRONTEND_DIST / "assets")), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend_spa(full_path: str):
        """Serve built React SPA while preserving JSON 404 responses for API and OpenAPI paths."""
        head = full_path.split("/", 1)[0]
        if head in {"api", "docs", "redoc", "openapi.json"}:
            raise HTTPException(status_code=404, detail="Not Found")
        if full_path:
            candidate = (_FRONTEND_DIST / full_path).resolve()
            if candidate.is_relative_to(_FRONTEND_DIST) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(_FRONTEND_DIST / "index.html")
