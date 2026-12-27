"""Reproducible YOLO Nano fine-tuning script with resource-aware defaults and model versioning."""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path
import torch
from ultralytics import YOLO


BASE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE_DIR))


def train_yolo(
    data_yaml: Path,
    base_weights: Path,
    epochs: int = 6,
    imgsz: int = 416,
    batch: int = 4,
    run_name: str = "smartflow_traffic_nano",
) -> Path:
    if not data_yaml.exists():
        raise FileNotFoundError(f"Dataset YAML not found: {data_yaml}")

    device = "0" if torch.cuda.is_available() else "cpu"
    workers = 2 if torch.cuda.is_available() else 0
    print(
        f"Starting reproducible YOLO training | device={device} | epochs={epochs} | "
        f"imgsz={imgsz} | batch={batch} | data={data_yaml}"
    )

    model = YOLO(str(base_weights))
    results = model.train(
        data=str(data_yaml),
        epochs=epochs,
        imgsz=imgsz,
        batch=batch,
        device=device,
        workers=workers,
        project=str(BASE_DIR / "ml" / "runs"),
        name=run_name,
        exist_ok=True,
        seed=42,
        patience=5,
        verbose=True,
    )

    best_pt = Path(results.save_dir) / "weights" / "best.pt"
    if not best_pt.exists():
        best_pt = Path(results.save_dir) / "weights" / "last.pt"

    dest_weights = BASE_DIR / "ml" / "weights" / f"{run_name}_best.pt"
    shutil.copy2(best_pt, dest_weights)
    print(f"Saved best weights -> {dest_weights}")
    return dest_weights


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Reproducible YOLO Nano fine-tuning")
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--weights", type=Path, default=BASE_DIR / "ml" / "weights" / "yolo11n.pt")
    parser.add_argument("--epochs", type=int, default=6)
    parser.add_argument("--imgsz", type=int, default=416)
    parser.add_argument("--batch", type=int, default=4)
    parser.add_argument("--name", type=str, default="smartflow_traffic_nano")
    args = parser.parse_args()
    train_yolo(args.data, args.weights, epochs=args.epochs, imgsz=args.imgsz, batch=args.batch, run_name=args.name)
