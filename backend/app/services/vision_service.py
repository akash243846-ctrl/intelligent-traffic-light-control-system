from __future__ import annotations

import hashlib
import math
import threading
import time
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from ultralytics import YOLO

from app.core.config import settings
from app.core.logging_config import logger


COCO_TRAFFIC_CLASS_MAP: Dict[int, str] = {
    0: "person",
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
}

STANDARD_VEHICLE_CLASSES = {"car", "motorcycle", "bus", "truck", "bicycle"}
CUSTOM_INDIAN_CLASSES = {"auto-rickshaw", "autorickshaw", "ambulance"}


@dataclass
class TrackMemory:
    bbox_xyxy: Tuple[float, float, float, float]
    last_y: float
    crossed: bool = False
    last_seen_frame: int = 0
    vehicle_class: str = "car"


@dataclass
class StreamTrackerState:
    frame_index: int = 0
    next_track_id: int = 1
    prev_frame_digest: Optional[str] = None
    prev_gray_small: Optional[np.ndarray] = None
    frozen_streak: int = 0
    last_input_shape: Optional[Tuple[int, int, int]] = None
    tracks: Dict[int, TrackMemory] = field(default_factory=dict)
    crossed_counts: Dict[str, int] = field(default_factory=lambda: defaultdict(int))
    fps_timestamps: List[float] = field(default_factory=list)


class VisionEngine:
    """Thread-safe Ultralytics YOLO Nano inference, IoU+motion tracking, and OpenCV quality engine."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._model: Optional[YOLO] = None
        self._model_path: str = settings.default_model_weights
        self._model_version_tag: str = "yolo11n-coco-v1"
        self._is_custom_trained: bool = False
        self._supported_classes: List[str] = []
        self._supports_autorickshaw: bool = False
        self._supports_ambulance: bool = False
        self._streams: Dict[str, StreamTrackerState] = {}

    def ensure_loaded(
        self,
        weights_path: Optional[str] = None,
        version_tag: str = "yolo11n-coco-v1",
        is_custom_trained: bool = False,
    ) -> None:
        target = weights_path or self._model_path
        with self._lock:
            if self._model is not None and Path(target) == Path(self._model_path):
                return
            resolved = Path(target)
            if not resolved.exists():
                logger.warning(f"Weights {resolved} not found, falling back to {settings.default_model_weights}")
                resolved = Path(settings.default_model_weights)
            logger.info(f"Loading YOLO model from {resolved}")
            self._model = YOLO(str(resolved))
            self._model_path = str(resolved)
            self._model_version_tag = version_tag
            self._is_custom_trained = is_custom_trained

            names_dict = self._model.names if isinstance(self._model.names, dict) else {}
            normalized_names = [str(v).strip().lower() for v in names_dict.values()]
            self._supports_autorickshaw = any(
                n in ("auto-rickshaw", "autorickshaw", "auto_rickshaw") for n in normalized_names
            )
            self._supports_ambulance = any(n == "ambulance" for n in normalized_names)

            supported = set()
            for name in normalized_names:
                canonical = self._canonicalize_class(name)
                if canonical:
                    supported.add(canonical)
            self._supported_classes = sorted(supported)
            self._streams.clear()
            # Warm up once on load so first webcam/video frame responds in ~50-120ms instead of JIT delay
            try:
                self._model.predict(np.zeros((256, 256, 3), dtype=np.uint8), conf=0.5, imgsz=416, verbose=False)
            except Exception as warmup_exc:
                logger.warning(f"YOLO warmup skipped: {warmup_exc}")
            logger.info(
                f"Model loaded ({version_tag}). Classes={self._supported_classes}, "
                f"custom_autorickshaw={self._supports_autorickshaw}, custom_ambulance={self._supports_ambulance}"
            )

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def model_info(self) -> Dict[str, Any]:
        return {
            "loaded": self._model is not None,
            "weights_path": self._model_path,
            "version_tag": self._model_version_tag,
            "is_custom_trained": self._is_custom_trained,
            "supported_classes": self._supported_classes,
            "supports_autorickshaw": self._supports_autorickshaw,
            "supports_ambulance": self._supports_ambulance,
        }

    def _canonicalize_class(self, raw_name: str) -> Optional[str]:
        n = raw_name.strip().lower()
        if n in ("car", "motorcycle", "motorbike", "bus", "truck", "bicycle", "person", "pedestrian"):
            if n == "motorbike":
                return "motorcycle"
            if n == "pedestrian":
                return "person"
            return n
        if n in ("auto-rickshaw", "autorickshaw", "auto_rickshaw"):
            return "auto-rickshaw"
        if n == "ambulance":
            return "ambulance"
        return None

    def _get_stream(self, stream_key: str) -> StreamTrackerState:
        if stream_key not in self._streams:
            self._streams[stream_key] = StreamTrackerState()
        return self._streams[stream_key]

    def reset_stream(self, stream_key: str) -> None:
        with self._lock:
            self._streams.pop(stream_key, None)

    @staticmethod
    def _bbox_iou(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float]) -> float:
        ix1 = max(a[0], b[0])
        iy1 = max(a[1], b[1])
        ix2 = min(a[2], b[2])
        iy2 = min(a[3], b[3])
        iw = max(0.0, ix2 - ix1)
        ih = max(0.0, iy2 - iy1)
        inter = iw * ih
        if inter <= 0.0:
            return 0.0
        area_a = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
        area_b = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
        return inter / (area_a + area_b - inter)

    @classmethod
    def _match_track_id(
        cls,
        stream: StreamTrackerState,
        bbox: Tuple[float, float, float, float],
        canonical: str,
        diag_px: float,
        used_ids: set[int],
    ) -> int:
        """Match an active detection to an existing per-stream track without suppressing newly arrived vehicles."""
        cx = (bbox[0] + bbox[2]) * 0.5
        cy = (bbox[1] + bbox[3]) * 0.5
        best_tid: Optional[int] = None
        best_score = -1.0

        for tid, mem in stream.tracks.items():
            if tid in used_ids or mem.vehicle_class != canonical:
                continue
            if stream.frame_index - mem.last_seen_frame > 18:
                continue
            iou = cls._bbox_iou(bbox, mem.bbox_xyxy)
            mx = (mem.bbox_xyxy[0] + mem.bbox_xyxy[2]) * 0.5
            my = (mem.bbox_xyxy[1] + mem.bbox_xyxy[3]) * 0.5
            norm_dist = math.hypot(cx - mx, cy - my) / max(1.0, diag_px)
            if iou >= 0.14 or norm_dist <= 0.09:
                score = iou + max(0.0, 0.35 - norm_dist * 3.0)
                if score > best_score:
                    best_score = score
                    best_tid = tid

        if best_tid is not None:
            return best_tid

        new_id = stream.next_track_id
        stream.next_track_id += 1
        return new_id

    @staticmethod
    def preprocess_frame(
        frame: np.ndarray,
        apply_clahe: bool = True,
        gamma: float = 1.0,
    ) -> Tuple[np.ndarray, Dict[str, Any]]:
        """Analyze brightness/blur and apply adaptive CLAHE + gamma enhancement when enabled."""
        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        avg_brightness = float(np.mean(hsv[:, :, 2]))
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        contrast_std = float(np.std(gray))
        blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())

        warnings: List[str] = []
        if avg_brightness < 55.0:
            warnings.append("low_light_detected")
        elif avg_brightness > 225.0:
            warnings.append("overexposed_frame")
        if blur_score < 40.0:
            warnings.append("blurry_or_rain_haze_detected")

        processed = frame
        effective_gamma = gamma
        if apply_clahe and avg_brightness < 85.0 and abs(gamma - 1.0) < 0.05:
            effective_gamma = 1.35

        if abs(effective_gamma - 1.0) >= 0.05:
            inv_gamma = 1.0 / max(0.2, min(3.0, effective_gamma))
            lut = np.array([((i / 255.0) ** inv_gamma) * 255 for i in range(256)], dtype="uint8")
            processed = cv2.LUT(processed, lut)

        if apply_clahe:
            # Stronger contrast stretch for dark/low-contrast scenes, gentle clip on already well-lit backlit screens
            clip_limit = 2.2 if (avg_brightness < 110.0 or contrast_std < 42.0) else 1.2
            lab = cv2.cvtColor(processed, cv2.COLOR_BGR2LAB)
            l_chan, a_chan, b_chan = cv2.split(lab)
            clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=(8, 8))
            l_enhanced = clahe.apply(l_chan)
            processed = cv2.cvtColor(cv2.merge((l_enhanced, a_chan, b_chan)), cv2.COLOR_LAB2BGR)

        quality = {
            "avg_brightness": round(avg_brightness, 2),
            "blur_score": round(blur_score, 2),
            "warnings": warnings,
            "clahe_applied": apply_clahe,
            "effective_gamma": round(effective_gamma, 2),
        }
        return processed, quality

    @staticmethod
    def _point_in_roi(cx: float, cy: float, width: int, height: int, roi_polygon: Optional[List[List[float]]]) -> bool:
        if not roi_polygon or len(roi_polygon) < 3:
            return True
        pts = np.array([[int(p[0] * width), int(p[1] * height)] for p in roi_polygon], dtype=np.int32)
        return cv2.pointPolygonTest(pts, (float(cx), float(cy)), False) >= 0

    def infer_frame(
        self,
        frame_bgr: np.ndarray,
        stream_key: str = "default",
        confidence: float = 0.25,
        iou: float = 0.45,
        apply_clahe: bool = True,
        gamma: float = 1.0,
        roi_polygon: Optional[List[List[float]]] = None,
        counting_line_y_ratio: float = 0.62,
        enable_tracking: bool = True,
        imgsz: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Run genuine YOLO detection + immediate IoU/motion tracking + counting-line crossing logic."""
        self.ensure_loaded()
        assert self._model is not None

        h, w = frame_bgr.shape[:2]
        diag_px = math.hypot(w, h)
        processed, quality = self.preprocess_frame(frame_bgr, apply_clahe=apply_clahe, gamma=gamma)

        with self._lock:
            stream = self._get_stream(stream_key)
            stream.frame_index += 1
            now = time.perf_counter()

            # Detect frozen frames by comparing downsampled grayscale thumbnails
            small_gray = cv2.resize(cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY), (64, 48))
            digest = hashlib.md5(small_gray.tobytes()).hexdigest()
            is_frozen = False
            if stream.prev_gray_small is not None:
                diff = float(np.mean(cv2.absdiff(small_gray, stream.prev_gray_small)))
                if digest == stream.prev_frame_digest or diff < 0.25:
                    stream.frozen_streak += 1
                else:
                    stream.frozen_streak = 0
                if stream.frozen_streak >= 8:
                    is_frozen = True
                    quality["warnings"].append("frozen_feed_suspected")
            stream.prev_frame_digest = digest
            stream.prev_gray_small = small_gray
            quality["is_frozen"] = is_frozen

            infer_size = imgsz or settings.default_imgsz
            stream.last_input_shape = (h, w, infer_size)

            t0 = time.perf_counter()
            results = self._model.predict(
                processed,
                conf=confidence,
                iou=iou,
                imgsz=infer_size,
                verbose=False,
            )
            t1 = time.perf_counter()
            inference_ms = (t1 - t0) * 1000.0

            stream.fps_timestamps.append(now)
            stream.fps_timestamps = [ts for ts in stream.fps_timestamps if now - ts <= 5.0]
            fps = (
                len(stream.fps_timestamps) / max(0.05, stream.fps_timestamps[-1] - stream.fps_timestamps[0])
                if len(stream.fps_timestamps) >= 2
                else (1000.0 / max(1.0, inference_ms))
            )

            detections: List[Dict[str, Any]] = []
            scene_objects: List[Dict[str, Any]] = []
            class_counts: Dict[str, int] = defaultdict(int)
            line_y = counting_line_y_ratio * h
            used_track_ids: set[int] = set()

            r0 = results[0]
            boxes = r0.boxes
            if boxes is not None and len(boxes) > 0:
                xyxy_list = boxes.xyxy.cpu().numpy()
                conf_list = boxes.conf.cpu().numpy()
                cls_list = boxes.cls.cpu().numpy().astype(int)
                names_map = r0.names if isinstance(r0.names, dict) else self._model.names

                # Match higher-confidence detections first so track IDs stay stable
                order = np.argsort(-conf_list)
                for idx_box in order:
                    xyxy = xyxy_list[idx_box]
                    conf_val = float(conf_list[idx_box])
                    cls_id = int(cls_list[idx_box])
                    raw_label = str(names_map.get(cls_id, f"class_{cls_id}"))
                    canonical = self._canonicalize_class(raw_label)

                    if canonical is None:
                        if conf_val >= confidence and len(scene_objects) < 8:
                            scene_objects.append(
                                {
                                    "class": raw_label,
                                    "confidence": round(conf_val, 3),
                                }
                            )
                        continue

                    if conf_val < confidence:
                        continue

                    x1, y1, x2, y2 = [float(v) for v in xyxy]
                    cx = (x1 + x2) / 2.0
                    cy = (y1 + y2) / 2.0
                    if not self._point_in_roi(cx, cy, w, h, roi_polygon):
                        continue

                    crossed_now = False
                    tid_int: Optional[int] = None
                    if enable_tracking:
                        bbox_tuple = (x1, y1, x2, y2)
                        tid_int = self._match_track_id(stream, bbox_tuple, canonical, diag_px, used_track_ids)
                        used_track_ids.add(tid_int)
                        mem = stream.tracks.get(tid_int)
                        if mem is None:
                            stream.tracks[tid_int] = TrackMemory(
                                bbox_xyxy=bbox_tuple,
                                last_y=cy,
                                crossed=False,
                                last_seen_frame=stream.frame_index,
                                vehicle_class=canonical,
                            )
                        else:
                            crossed_down = mem.last_y < line_y <= cy
                            crossed_up = mem.last_y > line_y >= cy
                            if not mem.crossed and (crossed_down or crossed_up):
                                mem.crossed = True
                                crossed_now = True
                                stream.crossed_counts[canonical] += 1
                            mem.bbox_xyxy = bbox_tuple
                            mem.last_y = cy
                            mem.last_seen_frame = stream.frame_index
                            mem.vehicle_class = canonical

                    class_counts[canonical] += 1
                    detections.append(
                        {
                            "class": canonical,
                            "confidence": round(conf_val, 3),
                            "track_id": tid_int,
                            "bbox": [round(x1 / w, 4), round(y1 / h, 4), round(x2 / w, 4), round(y2 / h, 4)],
                            "bbox_px": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                            "crossed_line": crossed_now,
                        }
                    )

            # Prune stale track IDs older than 60 frames
            stale_ids = [
                tid for tid, mem in stream.tracks.items() if stream.frame_index - mem.last_seen_frame > 60
            ]
            for tid in stale_ids:
                stream.tracks.pop(tid, None)

            vehicle_total = sum(
                cnt for cls_name, cnt in class_counts.items() if cls_name != "person"
            )
            person_count = class_counts.get("person", 0)

            return {
                "frame_index": stream.frame_index,
                "frame_width": w,
                "frame_height": h,
                "inference_ms": round(inference_ms, 2),
                "fps": round(fps, 2),
                "model_version": self._model_version_tag,
                "is_custom_trained": self._is_custom_trained,
                "supports_autorickshaw": self._supports_autorickshaw,
                "supports_ambulance": self._supports_ambulance,
                "detections": detections,
                "scene_objects": scene_objects,
                "active_counts": dict(class_counts),
                "vehicle_count": vehicle_total,
                "person_count": person_count,
                "crossed_totals": dict(stream.crossed_counts),
                "total_crossed": sum(v for k, v in stream.crossed_counts.items() if k != "person"),
                "quality": quality,
            }


vision_engine = VisionEngine()
