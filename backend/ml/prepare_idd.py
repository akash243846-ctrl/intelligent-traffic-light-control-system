"""Prepare India Driving Dataset (IDD Detection) into YOLO train/val/test format.

Dataset portal: https://idd.insaan.iiit.ac.in/
License & Terms: IDD requires free registration and acceptance of IIIT Hyderabad's academic/non-commercial
research license terms before downloading IDD_Detection (~22.8 GB). Never bypass authentication.
Once downloaded locally, run this script to convert a manageable subset to YOLO format.
"""
from __future__ import annotations

import argparse
import random
import shutil
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Optional, Tuple
import yaml


IDD_CLASS_MAP: Dict[str, str] = {
    "car": "car",
    "motorcycle": "motorcycle",
    "rider": "motorcycle",
    "bus": "bus",
    "truck": "truck",
    "bicycle": "bicycle",
    "person": "person",
    "pedestrian": "person",
    "autorickshaw": "auto-rickshaw",
    "auto-rickshaw": "auto-rickshaw",
    "vehicle fallback": "car",
}

TARGET_CLASSES = ["person", "bicycle", "car", "motorcycle", "bus", "truck", "auto-rickshaw"]


def parse_voc_xml(xml_path: Path) -> Tuple[int, int, List[Tuple[int, float, float, float, float]]]:
    tree = ET.parse(xml_path)
    root = tree.getroot()
    size = root.find("size")
    if size is None:
        return 0, 0, []
    w = float(size.findtext("width", "0"))
    h = float(size.findtext("height", "0"))
    if w <= 0 or h <= 0:
        return 0, 0, []

    boxes: List[Tuple[int, float, float, float, float]] = []
    for obj in root.findall("object"):
        raw_name = (obj.findtext("name") or "").strip().lower()
        mapped = IDD_CLASS_MAP.get(raw_name)
        if not mapped or mapped not in TARGET_CLASSES:
            continue
        cls_id = TARGET_CLASSES.index(mapped)
        bnd = obj.find("bndbox")
        if bnd is None:
            continue
        xmin = float(bnd.findtext("xmin", "0"))
        ymin = float(bnd.findtext("ymin", "0"))
        xmax = float(bnd.findtext("xmax", "0"))
        ymax = float(bnd.findtext("ymax", "0"))
        cx = max(0.0, min(1.0, ((xmin + xmax) / 2.0) / w))
        cy = max(0.0, min(1.0, ((ymin + ymax) / 2.0) / h))
        bw = max(0.0, min(1.0, (xmax - xmin) / w))
        bh = max(0.0, min(1.0, (ymax - ymin) / h))
        if bw > 0.002 and bh > 0.002:
            boxes.append((cls_id, cx, cy, bw, bh))
    return int(w), int(h), boxes


def convert_idd_subset(
    idd_root: Path,
    output_dir: Path,
    max_images: int = 2000,
    seed: int = 42,
) -> Path:
    ann_dir = idd_root / "Annotations"
    img_dir = idd_root / "JPEGImages"
    if not ann_dir.exists() or not img_dir.exists():
        raise FileNotFoundError(
            f"Expected IDD_Detection structure with Annotations/ and JPEGImages/ under {idd_root}. "
            "Register & download from https://idd.insaan.iiit.ac.in/ first."
        )

    xml_files = sorted(ann_dir.rglob("*.xml"))
    if not xml_files:
        raise RuntimeError(f"No XML annotation files found under {ann_dir}")

    random.seed(seed)
    random.shuffle(xml_files)
    selected = xml_files[:max_images]

    for split in ("train", "val", "test"):
        (output_dir / "images" / split).mkdir(parents=True, exist_ok=True)
        (output_dir / "labels" / split).mkdir(parents=True, exist_ok=True)

    n = len(selected)
    n_train = int(n * 0.7)
    n_val = int(n * 0.2)
    counts = {"train": 0, "val": 0, "test": 0}

    for idx, xml_path in enumerate(selected):
        split = "train" if idx < n_train else ("val" if idx < n_train + n_val else "test")
        rel = xml_path.relative_to(ann_dir)
        img_candidate: Optional[Path] = None
        for ext in (".jpg", ".jpeg", ".png"):
            cand = (img_dir / rel).with_suffix(ext)
            if cand.exists():
                img_candidate = cand
                break
        if img_candidate is None:
            continue

        _, _, boxes = parse_voc_xml(xml_path)
        if not boxes:
            continue

        stem = f"{split}_{idx:06d}"
        shutil.copy2(img_candidate, output_dir / "images" / split / f"{stem}{img_candidate.suffix}")
        label_lines = [f"{cid} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}" for cid, cx, cy, bw, bh in boxes]
        (output_dir / "labels" / split / f"{stem}.txt").write_text("\n".join(label_lines), encoding="utf-8")
        counts[split] += 1

    yaml_path = output_dir / "data.yaml"
    yaml_content = {
        "path": str(output_dir.resolve()),
        "train": "images/train",
        "val": "images/val",
        "test": "images/test",
        "names": {i: name for i, name in enumerate(TARGET_CLASSES)},
    }
    yaml_path.write_text(yaml.safe_dump(yaml_content, sort_keys=False), encoding="utf-8")
    print(f"Converted IDD subset -> {output_dir} | splits={counts} | yaml={yaml_path}")
    return yaml_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Convert India Driving Dataset (IDD Detection) subset to YOLO format")
    parser.add_argument("--idd-root", type=Path, required=True, help="Path to local IDD_Detection folder")
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parent / "datasets" / "idd_yolo")
    parser.add_argument("--max-images", type=int, default=2000)
    args = parser.parse_args()
    convert_idd_subset(args.idd_root, args.output_dir, max_images=args.max_images)
