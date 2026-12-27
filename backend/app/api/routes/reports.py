from __future__ import annotations

from pathlib import Path
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.database import get_db
from app.db.models import Junction, ModelVersion, User
from app.services.report_service import (
    build_analytics_summary,
    compute_fixed_vs_adaptive_comparison,
    export_density_csv,
)
from app.services.signal_service import signal_manager


router = APIRouter(prefix="/reports", tags=["Reports & Exports"])


@router.get("/summary", summary="Generate comprehensive JSON performance and traffic report")
def get_full_report(
    junction_id: Optional[int] = Query(default=1),
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    analytics = build_analytics_summary(db, junction_id=junction_id, limit=250)
    active_model = db.query(ModelVersion).filter(ModelVersion.is_active.is_(True)).first()
    comparison = None
    if junction_id is not None:
        j = db.query(Junction).filter(Junction.id == junction_id).first()
        if j:
            rt = signal_manager.get_or_init(j.id, is_primary_webcam=j.is_primary_webcam)
            ns_d = max(rt.lanes["North"].demand_score, rt.lanes["South"].demand_score)
            ew_d = max(rt.lanes["East"].demand_score, rt.lanes["West"].demand_score)
            comparison = compute_fixed_vs_adaptive_comparison(ns_demand=ns_d, ew_demand=ew_d)

    return {
        "junction_id": junction_id,
        "analytics": analytics,
        "fixed_vs_adaptive": comparison,
        "active_model": (
            {
                "version_tag": active_model.version_tag,
                "name": active_model.name,
                "is_custom_trained": active_model.is_custom_trained,
                "precision": active_model.precision_val,
                "recall": active_model.recall_val,
                "map50": active_model.map50,
                "map50_95": active_model.map50_95,
                "avg_fps": active_model.avg_fps,
                "avg_latency_ms": active_model.avg_latency_ms,
                "counting_error_pct": active_model.counting_error_pct,
            }
            if active_model
            else None
        ),
    }


@router.get("/export/csv", response_class=PlainTextResponse, summary="Download lane density history as CSV")
def download_csv_report(
    junction_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    csv_text = export_density_csv(db, junction_id=junction_id)
    return PlainTextResponse(
        content=csv_text,
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=smartflow_density_report.csv"},
    )


@router.get("/project-report-docx", summary="Download formatted SMARTFLOW AI Word project report (.docx)")
def download_project_docx():
    project_root = Path(__file__).resolve().parents[4]
    docx_path = project_root / "docs" / "SMARTFLOW_AI_Project_Report.docx"
    if not docx_path.exists():
        raise HTTPException(status_code=404, detail="Project DOCX report not found.")
    return FileResponse(
        path=str(docx_path),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename="SMARTFLOW_AI_Project_Report.docx",
    )
