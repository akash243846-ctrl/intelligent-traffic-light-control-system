"""Prepare BDD100K object detection JSON labels into YOLO train/val/test format.

Portal: https://www.vis.xyz/bdd100k/ -> https://bdd-data.berkeley.edu/
License: Regents of the University of California non-commercial research/educational license.
Extracts bounding boxes plus weather/time-of-day metadata statistics.
"""
from __future__ import annotations

import argparse
import json
import random
import shutil
from collections import Counter
from pathlib import Path
from typing import Dict, List
from PIL import Image
import yaml


BDD_CLASS_MAP: Dict[str, str] = {
    "pedestrian": "person",
    "person": "person",
    "car": "car",
    "truck": "truck",
    "bus": "bus",
    "motorcycle": "motorcycle",
    "motor": "motorcycle",
    "rider": "motorcycle",
    "bicycle": "bicycle",
    "bike": "bicycle",
}
TARGET_CLASSES = ["person", "bicycle", "car", "motorcycle", "bus", "truck"]


def convert_bdd_subset(
    labels_json: Path,
    images_dir: Path,
    output_dir: Path,
    max_images: int = 2000,
    seed: int = 42,
) -> Path:
    if not labels_json.exists() or not images_dir.exists():
        raise FileNotFoundError(
            f"Missing BDD100K labels JSON ({labels_json}) or images dir ({images_dir}). "
            "Download from https://bdd-data.berkeley.edu/ first."
        )

    entries = json.loads(labels_json.read_text(encoding="utf-8"))
    random.seed(seed)
    random.shuffle(entries)
    selected = entries[:max_images]

    for split in ("train", "val", "test"):
        (output_dir / "images" / split).mkdir(parents=True, exist_ok=True)
        (output_dir / "labels" / split).mkdir(parents=True, exist_ok=True)

    weather_stats: Counter = Counter()
    n = len(selected)
    n_train = int(n * 0.7)
    n_val = int(n * 0.2)
    counts = {"train": 0, "val": 0, "test": 0}

    for idx, item in enumerate(selected):
        split = "train" if idx < n_train else ("val" if idx < n_train + n_val else "test")
        img_name = item.get("name")
        if not img_name:
            continue
        img_path = images_dir / img_name
        if not img_path.exists():
            continue

        attrs = item.get("attributes", {})
        weather_stats[attrs.get("weather", "unknown")] += 1

        with Image.open(img_path) as im:
            w, h = im.size
        if w <= 0 or h <= 0:
            continue

        yolo_lines: List[str] = []
        for lbl in item.get("labels", []):
            cat = BDD_CLASS_MAP.get(str(lbl.get("category", "")).lower())
            box = lbl.get("box2d")
            if not cat or not box:
                continue
            cls_id = TARGET_CLASSES.index(cat)
            x1, y1, x2, y2 = float(box["x1"]), float(box["y1"]), float(box["x2"]), float(box["y2"])
            cx = max(0.0, min(1.0, ((x1 + x2) / 2.0) / w))
            cy = max(0.0, min(1.0, ((y1 + y2) / 2.0) / h))
            bw = max(0.0, min(1.0, (x2 - x1) / w))
            bh = max(0.0, min(1.0, (y2 - y1) / h))
            if bw > 0.002 and bh > 0.002:
                yolo_lines.append(f"{cls_id} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")

        if not yolo_lines:
            continue

        stem = Path(img_name).stem
        shutil.copy2(img_path, output_dir / "images" / split / f"{stem}{img_path.suffix}")
        (output_dir / "labels" / split / f"{stem}.txt").write_text("\n".join(yolo_lines), encoding="utf-8")
        counts[split] += 1

    yaml_path = output_dir / "data.yaml"
    yaml.safe_dump(
        {
            "path": str(output_dir.resolve()),
            "train": "images/train",
            "val": "images/val",
            "test": "images/test",
            "names": {i: c for i, c in enumerate(TARGET_CLASSES)},
        },
        yaml_path.open("w", encoding="utf-8"),
        sort_keys=False,
    )
    print(f"Converted BDD100K subset -> {output_dir} | splits={counts} | weather={dict(weather_stats)}")
    return yaml_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Convert BDD100K JSON subset to YOLO format")
    parser.add_argument("--labels-json", type=Path, required=True)
    parser.add_argument("--images-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parent / "datasets" / "bdd100k_yolo")
    parser.add_argument("--max-images", type=int, default=2000)
    args = parser.parse_args()
    convert_bdd_subset(args.labels_json, args.images_dir, args.output_dir, max_images=args.max_images)
