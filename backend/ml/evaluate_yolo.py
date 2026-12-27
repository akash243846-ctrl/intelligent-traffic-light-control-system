"""Evaluate YOLO weights on a real dataset split and record measured metrics + model version in SQLite."""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
import cv2
from ultralytics import YOLO
import yaml


BASE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE_DIR))

from app.db.database import Base, SessionLocal, engine
from app.db.models import ModelVersion


def _build_coco_aligned_val_yaml(data_yaml: Path) -> Path:
    """Create a temporary 80-class COCO YAML mapping local 0..5 traffic classes to COCO IDs (0,1,2,3,5,7)."""
    cfg = yaml.safe_load(data_yaml.read_text(encoding="utf-8"))
    ds_root = Path(cfg["path"])
    local_to_coco = {0: 0, 1: 1, 2: 2, 3: 3, 4: 5, 5: 7}

    tmp_dir = ds_root / "_coco_eval_tmp"
    (tmp_dir / "images" / "val").mkdir(parents=True, exist_ok=True)
    (tmp_dir / "labels" / "val").mkdir(parents=True, exist_ok=True)

    src_imgs = ds_root / cfg["val"]
    src_lbls = ds_root / "labels" / Path(cfg["val"]).name
    for img_p in src_imgs.glob("*.jpg"):
        dst_img = tmp_dir / "images" / "val" / img_p.name
        if not dst_img.exists():
            dst_img.write_bytes(img_p.read_bytes())
        lbl_p = src_lbls / f"{img_p.stem}.txt"
        if lbl_p.exists():
            remapped = []
            for ln in lbl_p.read_text(encoding="utf-8").splitlines():
                parts = ln.strip().split()
                if len(parts) == 5 and int(parts[0]) in local_to_coco:
                    remapped.append(f"{local_to_coco[int(parts[0])]} {' '.join(parts[1:])}")
            (tmp_dir / "labels" / "val" / f"{img_p.stem}.txt").write_text("\n".join(remapped), encoding="utf-8")

    coco_names = YOLO(str(BASE_DIR / "ml" / "weights" / "yolo11n.pt")).names
    out_yaml = tmp_dir / "coco_val.yaml"
    yaml.safe_dump(
        {
            "path": str(tmp_dir.resolve()),
            "train": "images/val",
            "val": "images/val",
            "names": {int(k): str(v) for k, v in coco_names.items()},
        },
        out_yaml.open("w", encoding="utf-8"),
        sort_keys=False,
    )
    return out_yaml


def evaluate_model(
    weights_path: Path,
    data_yaml: Path,
    version_tag: str,
    model_name: str,
    dataset_label: str,
    is_custom_trained: bool = True,
    imgsz: int = 416,
    activate: bool = False,
    coco_baseline: bool = False,
) -> dict:
    if not weights_path.exists():
        raise FileNotFoundError(f"Weights not found: {weights_path}")
    if not data_yaml.exists():
        raise FileNotFoundError(f"Dataset YAML not found: {data_yaml}")

    model = YOLO(str(weights_path))
    eval_yaml = _build_coco_aligned_val_yaml(data_yaml) if coco_baseline else data_yaml
    val_metrics = model.val(
        data=str(eval_yaml),
        imgsz=imgsz,
        split="val",
        classes=[0, 1, 2, 3, 5, 7] if coco_baseline else None,
        verbose=False,
    )

    precision = float(val_metrics.box.mp)
    recall = float(val_metrics.box.mr)
    map50 = float(val_metrics.box.map50)
    map50_95 = float(val_metrics.box.map)

    cfg = yaml.safe_load(data_yaml.read_text(encoding="utf-8"))
    ds_root = Path(cfg["path"])
    val_img_dir = ds_root / cfg.get("test", cfg["val"])
    val_lbl_dir = ds_root / "labels" / Path(cfg.get("test", cfg["val"])).name

    allowed_traffic = {"person", "bicycle", "car", "motorcycle", "bus", "truck", "auto-rickshaw", "ambulance"}
    latencies = []
    abs_errors = []
    gt_totals = []
    img_paths = sorted(val_img_dir.glob("*.jpg"))[:20]

    for img_p in img_paths:
        img = cv2.imread(str(img_p))
        if img is None:
            continue
        t0 = time.perf_counter()
        res = model.predict(img, imgsz=imgsz, conf=0.35, verbose=False)
        t1 = time.perf_counter()
        latencies.append((t1 - t0) * 1000.0)

        pred_count = 0
        if res[0].boxes is not None and len(res[0].boxes) > 0:
            for cid in res[0].boxes.cls.cpu().numpy().astype(int):
                cname = str(model.names.get(int(cid), "")).lower()
                if cname in allowed_traffic:
                    pred_count += 1

        lbl_p = val_lbl_dir / f"{img_p.stem}.txt"
        gt_count = len([ln for ln in lbl_p.read_text(encoding="utf-8").splitlines() if ln.strip()]) if lbl_p.exists() else 0
        abs_errors.append(abs(pred_count - gt_count))
        gt_totals.append(gt_count)

    avg_latency_ms = round(sum(latencies) / max(1, len(latencies)), 2)
    avg_fps = round(1000.0 / max(1.0, avg_latency_ms), 2)
    counting_error_pct = round((sum(abs_errors) / max(1, sum(gt_totals))) * 100.0, 2)

    classes = (
        ["car", "motorcycle", "bus", "truck", "bicycle", "person"]
        if coco_baseline
        else [str(v) for v in (model.names.values() if isinstance(model.names, dict) else [])]
    )
    report = {
        "version_tag": version_tag,
        "name": model_name,
        "weights_path": str(weights_path.resolve()),
        "dataset_name": dataset_label,
        "is_custom_trained": is_custom_trained,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "mAP50": round(map50, 4),
        "mAP50_95": round(map50_95, 4),
        "avg_latency_ms": avg_latency_ms,
        "avg_fps": avg_fps,
        "counting_error_pct": counting_error_pct,
        "evaluated_images": len(img_paths),
        "classes": classes,
    }

    report_file = BASE_DIR / "ml" / "evaluation_report.json"
    report_file.write_text(json.dumps(report, indent=2), encoding="utf-8")

    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        existing = db.query(ModelVersion).filter(ModelVersion.version_tag == version_tag).first()
        if activate:
            for m in db.query(ModelVersion).all():
                m.is_active = False

        if existing:
            existing.weights_path = str(weights_path.resolve())
            existing.dataset_name = dataset_label
            existing.classes_json = json.dumps(classes)
            existing.is_custom_trained = is_custom_trained
            existing.precision_val = report["precision"]
            existing.recall_val = report["recall"]
            existing.map50 = report["mAP50"]
            existing.map50_95 = report["mAP50_95"]
            existing.avg_fps = avg_fps
            existing.avg_latency_ms = avg_latency_ms
            existing.counting_error_pct = counting_error_pct
            if activate:
                existing.is_active = True
        else:
            db.add(
                ModelVersion(
                    name=model_name,
                    version_tag=version_tag,
                    weights_path=str(weights_path.resolve()),
                    dataset_name=dataset_label,
                    classes_json=json.dumps(classes),
                    is_active=activate,
                    is_custom_trained=is_custom_trained,
                    precision_val=report["precision"],
                    recall_val=report["recall"],
                    map50=report["mAP50"],
                    map50_95=report["mAP50_95"],
                    avg_fps=avg_fps,
                    avg_latency_ms=avg_latency_ms,
                    counting_error_pct=counting_error_pct,
                    notes=f"Evaluated on {dataset_label} ({len(img_paths)} held-out images).",
                )
            )
        db.commit()
    finally:
        db.close()

    print("Evaluation Report:", json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--tag", type=str, default="yolo11n-traffic-ft-v1")
    parser.add_argument("--name", type=str, default="YOLO11n Traffic Subset Fine-Tuned")
    parser.add_argument("--dataset-label", type=str, default="COCO128 Traffic-Filtered Subset + Weather Aug")
    parser.add_argument("--imgsz", type=int, default=416)
    parser.add_argument("--custom", action="store_true")
    parser.add_argument("--activate", action="store_true")
    parser.add_argument("--coco-baseline", action="store_true")
    args = parser.parse_args()
    evaluate_model(
        weights_path=args.weights,
        data_yaml=args.data,
        version_tag=args.tag,
        model_name=args.name,
        dataset_label=args.dataset_label,
        is_custom_trained=args.custom,
        imgsz=args.imgsz,
        activate=args.activate,
        coco_baseline=args.coco_baseline,
    )
