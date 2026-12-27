from __future__ import annotations

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from app.db.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(64), unique=True, nullable=False, index=True)
    full_name = Column(String(128), nullable=False)
    role = Column(String(32), nullable=False, default="operator")  # admin | operator | viewer
    hashed_password = Column(String(256), nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class Junction(Base):
    __tablename__ = "junctions"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(32), unique=True, nullable=False, index=True)
    name = Column(String(128), nullable=False)
    location = Column(String(256), nullable=False)
    mode = Column(String(32), nullable=False, default="adaptive")  # adaptive | fixed_fallback | emergency | manual
    status = Column(String(32), nullable=False, default="online")  # online | degraded | offline
    is_primary_webcam = Column(Boolean, default=False, nullable=False)
    offset_seconds = Column(Integer, default=0, nullable=False)
    cycle_seconds = Column(Integer, default=90, nullable=False)
    min_green_seconds = Column(Integer, default=12, nullable=False)
    max_green_seconds = Column(Integer, default=55, nullable=False)
    amber_seconds = Column(Integer, default=3, nullable=False)
    all_red_seconds = Column(Integer, default=2, nullable=False)
    max_wait_seconds = Column(Integer, default=90, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    cameras = relationship("CameraConfig", back_populates="junction", cascade="all, delete-orphan")


class CameraConfig(Base):
    __tablename__ = "camera_configs"

    id = Column(Integer, primary_key=True, index=True)
    junction_id = Column(Integer, ForeignKey("junctions.id", ondelete="CASCADE"), nullable=False, index=True)
    lane_direction = Column(String(16), nullable=False)  # North | South | East | West
    source_type = Column(String(32), nullable=False, default="virtual_lane")  # webcam | uploaded_video | virtual_lane
    device_label = Column(String(128), nullable=False, default="Virtual Corridor Lane")
    confidence_threshold = Column(Float, default=0.35, nullable=False)
    iou_threshold = Column(Float, default=0.45, nullable=False)
    inference_fps = Column(Float, default=5.0, nullable=False)
    preprocess_clahe = Column(Boolean, default=True, nullable=False)
    preprocess_gamma = Column(Float, default=1.0, nullable=False)
    roi_polygon_json = Column(Text, default="[]", nullable=False)
    counting_line_json = Column(Text, default='{"y_ratio": 0.62}', nullable=False)
    privacy_no_raw_recording = Column(Boolean, default=True, nullable=False)
    is_connected = Column(Boolean, default=False, nullable=False)
    last_frame_at = Column(DateTime(timezone=True), nullable=True)
    avg_brightness = Column(Float, default=0.0, nullable=False)
    blur_score = Column(Float, default=0.0, nullable=False)
    health_note = Column(String(256), default="Ready", nullable=False)

    junction = relationship("Junction", back_populates="cameras")


class DetectionEvent(Base):
    __tablename__ = "detection_events"

    id = Column(Integer, primary_key=True, index=True)
    junction_id = Column(Integer, ForeignKey("junctions.id", ondelete="CASCADE"), nullable=False, index=True)
    lane_direction = Column(String(16), nullable=False, index=True)
    source_type = Column(String(32), nullable=False)  # webcam_ai | uploaded_video_ai
    frame_index = Column(Integer, default=0, nullable=False)
    vehicle_class = Column(String(48), nullable=False, index=True)
    track_id = Column(Integer, nullable=True)
    confidence = Column(Float, nullable=False)
    bbox_json = Column(Text, nullable=False)
    counted_crossing = Column(Boolean, default=False, nullable=False)
    inference_ms = Column(Float, default=0.0, nullable=False)
    model_version = Column(String(64), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class DensityHistory(Base):
    __tablename__ = "density_history"

    id = Column(Integer, primary_key=True, index=True)
    junction_id = Column(Integer, ForeignKey("junctions.id", ondelete="CASCADE"), nullable=False, index=True)
    lane_direction = Column(String(16), nullable=False, index=True)
    data_source = Column(String(32), nullable=False)  # live_webcam | uploaded_video | virtual_lane
    vehicle_count = Column(Integer, default=0, nullable=False)
    car_count = Column(Integer, default=0, nullable=False)
    motorcycle_count = Column(Integer, default=0, nullable=False)
    bus_count = Column(Integer, default=0, nullable=False)
    truck_count = Column(Integer, default=0, nullable=False)
    bicycle_count = Column(Integer, default=0, nullable=False)
    person_count = Column(Integer, default=0, nullable=False)
    autorickshaw_count = Column(Integer, default=0, nullable=False)
    ambulance_count = Column(Integer, default=0, nullable=False)
    queue_estimate_m = Column(Float, default=0.0, nullable=False)
    occupancy_pct = Column(Float, default=0.0, nullable=False)
    wait_estimate_s = Column(Float, default=0.0, nullable=False)
    demand_score = Column(Float, default=0.0, nullable=False)
    congestion_level = Column(String(16), default="Low", nullable=False)  # Low | Medium | High | Critical
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class SignalEvent(Base):
    __tablename__ = "signal_events"

    id = Column(Integer, primary_key=True, index=True)
    junction_id = Column(Integer, ForeignKey("junctions.id", ondelete="CASCADE"), nullable=False, index=True)
    active_phase = Column(String(32), nullable=False)
    north_state = Column(String(16), nullable=False)
    south_state = Column(String(16), nullable=False)
    east_state = Column(String(16), nullable=False)
    west_state = Column(String(16), nullable=False)
    allocated_green_s = Column(Integer, default=15, nullable=False)
    remaining_s = Column(Integer, default=15, nullable=False)
    mode = Column(String(32), nullable=False)
    reason = Column(String(256), nullable=False)
    ns_demand = Column(Float, default=0.0, nullable=False)
    ew_demand = Column(Float, default=0.0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class EmergencyEvent(Base):
    __tablename__ = "emergency_events"

    id = Column(Integer, primary_key=True, index=True)
    junction_id = Column(Integer, ForeignKey("junctions.id", ondelete="CASCADE"), nullable=False, index=True)
    lane_direction = Column(String(16), nullable=False)
    vehicle_type = Column(String(64), nullable=False, default="Ambulance / Emergency")
    detection_source = Column(String(32), nullable=False, default="manual_operator")  # manual_operator | custom_model_candidate
    confidence = Column(Float, nullable=True)
    requires_manual_confirmation = Column(Boolean, default=True, nullable=False)
    confirmed_by = Column(String(64), nullable=True)
    status = Column(String(24), nullable=False, default="active")  # active | cleared | rejected
    notes = Column(String(256), default="", nullable=False)
    activated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    cleared_at = Column(DateTime(timezone=True), nullable=True)


class PedestrianEvent(Base):
    __tablename__ = "pedestrian_events"

    id = Column(Integer, primary_key=True, index=True)
    junction_id = Column(Integer, ForeignKey("junctions.id", ondelete="CASCADE"), nullable=False, index=True)
    crosswalk_direction = Column(String(16), nullable=False, default="ALL")
    trigger_source = Column(String(32), nullable=False, default="manual_request")  # webcam_person_detection | manual_request
    detected_pedestrians = Column(Integer, default=0, nullable=False)
    walk_duration_s = Column(Integer, default=10, nullable=False)
    clearance_duration_s = Column(Integer, default=4, nullable=False)
    status = Column(String(24), nullable=False, default="requested")  # requested | walking | clearing | completed
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)


class ModelVersion(Base):
    __tablename__ = "model_versions"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(64), nullable=False)
    version_tag = Column(String(64), unique=True, nullable=False)
    weights_path = Column(String(256), nullable=False)
    dataset_name = Column(String(128), nullable=False)
    classes_json = Column(Text, nullable=False)
    is_active = Column(Boolean, default=False, nullable=False)
    is_custom_trained = Column(Boolean, default=False, nullable=False)
    precision_val = Column(Float, nullable=True)
    recall_val = Column(Float, nullable=True)
    map50 = Column(Float, nullable=True)
    map50_95 = Column(Float, nullable=True)
    avg_fps = Column(Float, nullable=True)
    avg_latency_ms = Column(Float, nullable=True)
    counting_error_pct = Column(Float, nullable=True)
    notes = Column(Text, default="", nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class SystemHealth(Base):
    __tablename__ = "system_health"

    id = Column(Integer, primary_key=True, index=True)
    cpu_pct = Column(Float, default=0.0, nullable=False)
    memory_pct = Column(Float, default=0.0, nullable=False)
    disk_free_gb = Column(Float, default=0.0, nullable=False)
    gpu_available = Column(Boolean, default=False, nullable=False)
    gpu_name = Column(String(128), default="CPU Execution", nullable=False)
    backend_status = Column(String(32), default="healthy", nullable=False)
    db_status = Column(String(32), default="connected", nullable=False)
    model_loaded = Column(Boolean, default=False, nullable=False)
    camera_connected = Column(Boolean, default=False, nullable=False)
    internet_offline_ready = Column(Boolean, default=True, nullable=False)
    active_ws_clients = Column(Integer, default=0, nullable=False)
    recorded_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class SystemSetting(Base):
    __tablename__ = "system_settings"

    id = Column(Integer, primary_key=True, index=True)
    key = Column(String(64), unique=True, nullable=False, index=True)
    value_json = Column(Text, nullable=False)
    description = Column(String(256), default="", nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
