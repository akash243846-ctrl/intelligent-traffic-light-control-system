"""Synthetic weather & low-light OpenCV augmentation for YOLO training robustness (Mitigation #2).

Applies controlled rain streaks, fog/haze blending, and low-light gamma darkening to training images
without changing bounding-box coordinates.
"""
from __future__ import annotations

import argparse
import random
import shutil
from pathlib import Path
import cv2
import numpy as np


def apply_low_light(img: np.ndarray, gamma: float = 0.52) -> np.ndarray:
    lut = np.array([((i / 255.0) ** (1.0 / gamma)) * 255 for i in range(256)], dtype=np.uint8)
    return cv2.LUT(img, lut)


def apply_fog(img: np.ndarray, intensity: float = 0.38) -> np.ndarray:
    fog_layer = np.full_like(img, 215, dtype=np.uint8)
    return cv2.addWeighted(img, 1.0 - intensity, fog_layer, intensity, 0)


def apply_rain(img: np.ndarray, drops: int = 240) -> np.ndarray:
    out = img.copy()
    h, w = out.shape[:2]
    rng = random.Random(123)
    for _ in range(drops):
        x = rng.randint(0, max(1, w - 1))
        y = rng.randint(0, max(1, h - 15))
        length = rng.randint(10, 22)
        cv2.line(out, (x, y), (min(w - 1, x + 3), min(h - 1, y + length)), (210, 215, 225), 1)
    return cv2.GaussianBlur(out, (3, 3), 0)


def augment_training_split(dataset_dir: Path, max_augmented: int = 30) -> int:
    img_train = dataset_dir / "images" / "train"
    lbl_train = dataset_dir / "labels" / "train"
    if not img_train.exists() or not lbl_train.exists():
        raise FileNotFoundError(f"Expected train split under {dataset_dir}")

    originals = [p for p in sorted(img_train.iterdir()) if p.suffix.lower() in (".jpg", ".jpeg", ".png") and "_wx_" not in p.stem]
    created = 0
    modes = [("lowlight", apply_low_light), ("fog", apply_fog), ("rain", apply_rain)]

    for idx, img_path in enumerate(originals[:max_augmented]):
        lbl_path = lbl_train / f"{img_path.stem}.txt"
        if not lbl_path.exists():
            continue
        img = cv2.imread(str(img_path))
        if img is None:
            continue
        mode_name, fn = modes[idx % len(modes)]
        aug_img = fn(img)
        out_stem = f"{img_path.stem}_wx_{mode_name}"
        cv2.imwrite(str(img_train / f"{out_stem}{img_path.suffix}"), aug_img)
        shutil.copy2(lbl_path, lbl_train / f"{out_stem}.txt")
        created += 1

    print(f"Created {created} weather-augmented training samples in {img_train}")
    return created


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Apply weather/low-light augmentation to YOLO train split")
    parser.add_argument("--dataset-dir", type=Path, required=True)
    parser.add_argument("--max-augmented", type=int, default=30)
    args = parser.parse_args()
    augment_training_split(args.dataset_dir, max_augmented=args.max_augmented)
