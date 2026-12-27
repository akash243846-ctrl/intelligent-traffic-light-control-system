from __future__ import annotations

import base64
from pathlib import Path
import cv2
import numpy as np

from app.services.vision_service import VisionEngine


def test_preprocessing_low_light_blur_and_frozen_detection():
    engine = VisionEngine()
    engine.ensure_loaded()

    # Low-light + uniform blank frame triggers low_light and blur warnings
    dark = np.full((360, 640, 3), 18, dtype=np.uint8)
    res1 = engine.infer_frame(dark, stream_key="test_quality", apply_clahe=True)
    assert "low_light_detected" in res1["quality"]["warnings"]
    assert "blurry_or_rain_haze_detected" in res1["quality"]["warnings"]
    assert res1["quality"]["clahe_applied"] is True
    assert res1["supports_autorickshaw"] is False  # generic COCO baseline must not fake Indian classes
    assert res1["supports_ambulance"] is False

    # Sending identical frame 9+ times triggers frozen feed warning
    frozen = False
    for _ in range(9):
        res_repeat = engine.infer_frame(dark, stream_key="test_quality", apply_clahe=True)
        frozen = res_repeat["quality"].get("is_frozen", False)
    assert frozen is True


def test_real_yolo_detection_on_traffic_photo_if_available():
    engine = VisionEngine()
    engine.ensure_loaded()

    sample_dir = Path(__file__).resolve().parents[1] / "ml" / "datasets" / "traffic_coco_subset" / "images" / "test"
    images = sorted(sample_dir.glob("*.jpg"))
    if not images:
        # Deterministic textured scene fallback if dataset not yet created
        img = np.random.RandomState(7).randint(40, 200, (480, 640, 3), dtype=np.uint8)
        out = engine.infer_frame(img, stream_key="test_fallback")
        assert out["inference_ms"] > 0
        return

    found_any_vehicle_or_person = False
    for img_path in images[:5]:
        frame = cv2.imread(str(img_path))
        assert frame is not None
        out = engine.infer_frame(frame, stream_key="test_real_imgs", confidence=0.25)
        assert out["inference_ms"] > 0
        if len(out["detections"]) > 0:
            found_any_vehicle_or_person = True
            for det in out["detections"]:
                assert det["class"] in {"car", "motorcycle", "bus", "truck", "bicycle", "person"}
                assert 0.25 <= det["confidence"] <= 1.0
                assert len(det["bbox"]) == 4
    assert found_any_vehicle_or_person is True


def test_low_confidence_and_resolution_switch_do_not_drop_detections():
    engine = VisionEngine()
    engine.ensure_loaded()

    sample_dir = Path(__file__).resolve().parents[1] / "ml" / "datasets" / "traffic_coco_subset" / "images" / "test"
    images = sorted(sample_dir.glob("*.jpg"))
    if not images:
        return

    frame = cv2.imread(str(images[0]))
    assert frame is not None
    small = cv2.resize(frame, (640, 480))
    larger = cv2.resize(frame, (960, 720))

    # Frame 1 blank -> Frame 2 vehicles appear: immediate IoU+motion tracker must NOT drop Frame 2 arrivals
    blank = np.full((480, 640, 3), 115, dtype=np.uint8)
    out0 = engine.infer_frame(blank, stream_key="live_cam", confidence=0.25, imgsz=640)
    out1 = engine.infer_frame(small, stream_key="live_cam", confidence=0.25, imgsz=896)
    # Switching input shape and < 0.25 threshold should also keep detecting cleanly
    out2 = engine.infer_frame(larger, stream_key="live_cam", confidence=0.18, imgsz=640)
    assert out0["frame_index"] == 1
    assert out1["inference_ms"] > 0
    assert out2["inference_ms"] > 0
    assert len(out1["detections"]) > 0
    assert all(d["track_id"] is not None for d in out1["detections"])
    assert isinstance(out1["scene_objects"], list)
