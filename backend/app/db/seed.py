from __future__ import annotations

import json
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import hash_password
from app.db.models import (
    CameraConfig,
    Junction,
    ModelVersion,
    SignalEvent,
    SystemSetting,
    User,
)


DEFAULT_SETTINGS = {
    "density_thresholds": {
        "value": {
            "low_max": 25.0,
            "medium_max": 55.0,
            "high_max": 80.0,
            "lane_capacity_pcu": 14.0,
        },
        "description": "Configurable demand score thresholds for Low/Medium/High/Critical congestion classification.",
    },
    "privacy_policy": {
        "value": {
            "store_raw_video": False,
            "plate_recognition_disabled": True,
            "local_inference_only": True,
            "retention_hours": 24,
        },
        "description": "Privacy-by-design defaults (no raw webcam recording or ANPR plate storage by default).",
    },
    "cost_estimator": {
        "value": {
            "currency": "INR",
            "edge_compute_unit": 0,
            "existing_laptop_webcam": 0,
            "open_source_software_stack": 0,
            "optional_outdoor_ip_camera": 8500,
            "optional_mounting_poe_switch": 4500,
            "optional_ups_enclosure": 6000,
            "notes": "Configurable pilot cost model; default uses existing laptop webcam (0 hardware cost). Replace optional field items with actual vendor quotes before deployment.",
        },
        "description": "Configurable estimated software/pilot hardware cost parameters.",
    },
}


def seed_database(db: Session) -> None:
    """Idempotently populate initial users, 3 corridor junctions, camera configs, baseline model, and settings."""
    if not db.query(User).filter(User.username == settings.bootstrap_admin_username).first():
        db.add(
            User(
                username=settings.bootstrap_admin_username,
                full_name="System Administrator",
                role="admin",
                hashed_password=hash_password(settings.bootstrap_admin_password),
                is_active=True,
            )
        )
    if not db.query(User).filter(User.username == settings.bootstrap_operator_username).first():
        db.add(
            User(
                username=settings.bootstrap_operator_username,
                full_name="Traffic Control Operator",
                role="operator",
                hashed_password=hash_password(settings.bootstrap_operator_password),
                is_active=True,
            )
        )

    existing_junctions = db.query(Junction).count()
    if existing_junctions == 0:
        junctions_data = [
            {
                "code": "J1-MAIN",
                "name": "Central Campus Gate Junction",
                "location": "Main Arterial & North Ring Road (Primary Webcam Node)",
                "mode": "adaptive",
                "status": "online",
                "is_primary_webcam": True,
                "offset_seconds": 0,
                "cycle_seconds": 80,
                "min_green_seconds": 12,
                "max_green_seconds": 50,
                "amber_seconds": 3,
                "all_red_seconds": 2,
                "max_wait_seconds": 85,
            },
            {
                "code": "J2-EAST",
                "name": "Tech Park Corridor Junction",
                "location": "East Arterial (+350m downstream)",
                "mode": "adaptive",
                "status": "online",
                "is_primary_webcam": False,
                "offset_seconds": 24,
                "cycle_seconds": 80,
                "min_green_seconds": 12,
                "max_green_seconds": 50,
                "amber_seconds": 3,
                "all_red_seconds": 2,
                "max_wait_seconds": 85,
            },
            {
                "code": "J3-NORTH",
                "name": "Hospital Chowk Intersection",
                "location": "North Connector (+620m upstream)",
                "mode": "adaptive",
                "status": "online",
                "is_primary_webcam": False,
                "offset_seconds": 44,
                "cycle_seconds": 80,
                "min_green_seconds": 12,
                "max_green_seconds": 50,
                "amber_seconds": 3,
                "all_red_seconds": 2,
                "max_wait_seconds": 85,
            },
        ]
        for jdata in junctions_data:
            j = Junction(**jdata)
            db.add(j)
            db.flush()

            for direction in ("North", "South", "East", "West"):
                is_primary_cam = j.is_primary_webcam and direction == "North"
                db.add(
                    CameraConfig(
                        junction_id=j.id,
                        lane_direction=direction,
                        source_type="webcam" if is_primary_cam else "virtual_lane",
                        device_label=(
                            "Laptop Built-in Webcam (Live AI)"
                            if is_primary_cam
                            else f"Virtual Simulated {direction} Lane"
                        ),
                        confidence_threshold=0.35,
                        iou_threshold=0.45,
                        inference_fps=5.0,
                        preprocess_clahe=True,
                        preprocess_gamma=1.0,
                        roi_polygon_json="[]",
                        counting_line_json=json.dumps({"y_ratio": 0.62}),
                        privacy_no_raw_recording=True,
                        is_connected=False,
                        health_note=(
                            "Awaiting browser camera permission"
                            if is_primary_cam
                            else "Virtual lane ready (unobserved by physical webcam)"
                        ),
                    )
                )

            db.add(
                SignalEvent(
                    junction_id=j.id,
                    active_phase="NS_GREEN",
                    north_state="GREEN",
                    south_state="GREEN",
                    east_state="RED",
                    west_state="RED",
                    allocated_green_s=20,
                    remaining_s=20,
                    mode=j.mode,
                    reason="Initial safe startup phase (North-South Green)",
                    ns_demand=0.0,
                    ew_demand=0.0,
                )
            )

    if db.query(ModelVersion).count() == 0:
        db.add(
            ModelVersion(
                name="YOLO11n Pretrained COCO Baseline",
                version_tag="yolo11n-coco-v1",
                weights_path=settings.default_model_weights,
                dataset_name="COCO-80 (Pretrained Vehicle Subset: car, motorcycle, bus, truck, bicycle, person)",
                classes_json=json.dumps(["car", "motorcycle", "bus", "truck", "bicycle", "person"]),
                is_active=True,
                is_custom_trained=False,
                precision_val=None,
                recall_val=None,
                map50=None,
                map50_95=None,
                avg_fps=None,
                avg_latency_ms=None,
                counting_error_pct=None,
                notes="Pretrained baseline weights. Does NOT claim auto-rickshaw or ambulance classification without custom fine-tuned weights. Run evaluate_yolo.py to measure dataset validation metrics.",
            )
        )

    for key, payload in DEFAULT_SETTINGS.items():
        if not db.query(SystemSetting).filter(SystemSetting.key == key).first():
            db.add(
                SystemSetting(
                    key=key,
                    value_json=json.dumps(payload["value"]),
                    description=payload["description"],
                )
            )

    db.commit()
