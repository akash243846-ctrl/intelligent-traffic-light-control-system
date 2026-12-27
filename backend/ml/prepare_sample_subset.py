"""Build a lightweight, open-license traffic-class YOLO dataset subset from Ultralytics COCO128 sample.

Downloads the official open coco128 archive (~6.6 MB, no private credentials), filters annotations
strictly to traffic classes (person, bicycle, car, motorcycle, bus, truck), and builds clean
train/val/test splits + data.yaml for verifiable local fine-tuning and evaluation.
"""
from __future__ import annotations

import argparse
import random
import shutil
from pathlib import Path
from ultralytics.utils.downloads import download
import yaml


# COCO class id -> local traffic class id
COCO_TO_LOCAL = {
    0: 0,  # person
    1: 1,  # bicycle
    2: 2,  # car
    3: 3,  # motorcycle
    5: 4,  # bus
    7: 5,  # truck
}

TRAFFIC_NAMES = {
    0: "person",
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    4: "bus",
    5: "truck",
}


def build_open_traffic_subset(ml_dir: Path) -> Path:
    cache_dir = ml_dir / "datasets" / "_raw_coco128"
    cache_dir.mkdir(parents=True, exist_ok=True)
    if not (cache_dir / "coco128").exists():
        download("https://github.com/ultralytics/assets/releases/download/v0.0.0/coco128.zip", dir=cache_dir)

    src_imgs = cache_dir / "coco128" / "images" / "train2017"
    src_lbls = cache_dir / "coco128" / "labels" / "train2017"

    out_dir = ml_dir / "datasets" / "traffic_coco_subset"
    if out_dir.exists():
        shutil.rmtree(out_dir)

    for split in ("train", "val", "test"):
        (out_dir / "images" / split).mkdir(parents=True, exist_ok=True)
        (out_dir / "labels" / split).mkdir(parents=True, exist_ok=True)

    kept = []
    for lbl_file in sorted(src_lbls.glob("*.txt")):
        lines_out = []
        for raw in lbl_file.read_text(encoding="utf-8").splitlines():
            parts = raw.strip().split()
            if len(parts) != 5:
                continue
            cid = int(parts[0])
            if cid in COCO_TO_LOCAL:
                lines_out.append(f"{COCO_TO_LOCAL[cid]} {' '.join(parts[1:])}")
        if lines_out:
            img_file = src_imgs / f"{lbl_file.stem}.jpg"
            if img_file.exists():
                kept.append((img_file, lines_out))

    random.Random(42).shuffle(kept)
    n = len(kept)
    n_train = max(1, int(n * 0.65))
    n_val = max(1, int(n * 0.20))

    split_counts = {"train": 0, "val": 0, "test": 0}
    for idx, (img_file, lines_out) in enumerate(kept):
        split = "train" if idx < n_train else ("val" if idx < n_train + n_val else "test")
        shutil.copy2(img_file, out_dir / "images" / split / img_file.name)
        (out_dir / "labels" / split / f"{img_file.stem}.txt").write_text("\n".join(lines_out), encoding="utf-8")
        split_counts[split] += 1

    yaml_path = out_dir / "data.yaml"
    yaml.safe_dump(
        {
            "path": str(out_dir.resolve()),
            "train": "images/train",
            "val": "images/val",
            "test": "images/test",
            "names": TRAFFIC_NAMES,
        },
        yaml_path.open("w", encoding="utf-8"),
        sort_keys=False,
    )
    print(f"Prepared open traffic subset ({n} images): splits={split_counts} -> {yaml_path}")
    return yaml_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--ml-dir", type=Path, default=Path(__file__).resolve().parent)
    args = parser.parse_args()
    build_open_traffic_subset(args.ml_dir)
