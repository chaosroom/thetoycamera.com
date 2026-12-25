#!/usr/bin/env python3
"""Process photos uploaded into .incoming/ and publish them to the gallery.

For each supported image found under .incoming/:
  1. Compute a 128-bit perceptual dHash (+ aspect ratio) and skip duplicates
     matching existing gallery photos or earlier items in the same batch.
  2. Warn if raw GPS EXIF data was present in the incoming file.
  3. Derive a clean URL slug and accessible alt description from the filename.
  4. Run scripts/add_gallery_photo.py to resize, orient, strip metadata, and sync HTML.
  5. Verify exported full and thumbnail JPEGs contain zero EXIF/XMP metadata.
  6. Remove the processed/skipped file from .incoming/ and prune empty directories.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INCOMING_DIR = ROOT / ".incoming"
GALLERY_DIR = ROOT / "assets" / "gallery"
THUMBS_DIR = GALLERY_DIR / "thumbs"
MANIFEST_PATH = GALLERY_DIR / "photos.json"
ADD_SCRIPT = ROOT / "scripts" / "add_gallery_photo.py"
SUPPORTED_EXTS = {".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp"}

MAX_DHASH_DISTANCE = 8
MAX_ASPECT_DIFF = 0.05


def slugify(text: str) -> str:
    s = text.lower().strip()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "photo"


def write_github_output(values: dict[str, str]) -> None:
    out_path = os.environ.get("GITHUB_OUTPUT")
    if not out_path:
        return
    with open(out_path, "a", encoding="utf-8") as f:
        for key, value in values.items():
            f.write(f"{key}={value}\n")


def load_existing_ids() -> set[str]:
    if not MANIFEST_PATH.exists():
        return set()
    data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    return {item["id"] for item in data}


def register_heif_if_available() -> None:
    try:
        import pillow_heif  # type: ignore

        pillow_heif.register_heif_opener()
    except ImportError:
        pass


def compute_fingerprint(path: Path) -> tuple[int, float]:
    from PIL import Image, ImageOps  # type: ignore

    register_heif_if_available()
    with Image.open(path) as raw:
        im = ImageOps.exif_transpose(raw).convert("L")
        aspect = im.width / max(1, im.height)

        h_bytes = im.resize((9, 8), Image.Resampling.LANCZOS).tobytes()
        h_bits = 0
        for row in range(8):
            off = row * 9
            for col in range(8):
                h_bits = (h_bits << 1) | (1 if h_bytes[off + col] > h_bytes[off + col + 1] else 0)

        v_bytes = im.resize((8, 9), Image.Resampling.LANCZOS).tobytes()
        v_bits = 0
        for row in range(8):
            off = row * 8
            for col in range(8):
                v_bits = (v_bits << 1) | (1 if v_bytes[off + col] > v_bytes[off + col + 8] else 0)

        return (h_bits << 64) | v_bits, aspect


def load_existing_fingerprints() -> list[tuple[str, int, float]]:
    if not MANIFEST_PATH.exists():
        return []
    data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    fingerprints: list[tuple[str, int, float]] = []
    for item in data:
        thumb_path = ROOT / item.get("thumb", "").lstrip("/")
        src_path = ROOT / item.get("src", "").lstrip("/")
        candidate = thumb_path if thumb_path.is_file() else src_path
        if candidate.is_file():
            bits, aspect = compute_fingerprint(candidate)
            fingerprints.append((item["id"], bits, aspect))
    return fingerprints


def find_duplicate(
    bits: int,
    aspect: float,
    existing: list[tuple[str, int, float]],
) -> tuple[str, int] | None:
    best_id: str | None = None
    best_dist = MAX_DHASH_DISTANCE + 1
    for existing_id, existing_bits, existing_aspect in existing:
        if abs(aspect - existing_aspect) / max(aspect, existing_aspect) > MAX_ASPECT_DIFF:
            continue
        dist = (bits ^ existing_bits).bit_count()
        if dist <= MAX_DHASH_DISTANCE and dist < best_dist:
            best_id = existing_id
            best_dist = dist
    if best_id is None:
        return None
    return best_id, best_dist


def derive_slug_and_alt(path: Path, existing_ids: set[str]) -> tuple[str, str]:
    stem = path.stem
    if "__" in stem:
        _, label = stem.split("__", 1)
    else:
        label = stem

    if re.fullmatch(r"(?:img|photo|pxl|dsc)?[-_]?\d[\d_-]*", label, flags=re.IGNORECASE):
        base = slugify(stem)
        if base[0].isdigit():
            base = f"photo-{base}"
        alt = "Personal photograph"
    else:
        base = slugify(label)
        words = re.sub(r"[-_]+", " ", label).strip()
        alt = words[0].upper() + words[1:] if words else "Personal photograph"

    slug = base
    n = 2
    while slug in existing_ids:
        slug = f"{base}-{n}"
        n += 1
    existing_ids.add(slug)
    return slug, alt


def warn_if_incoming_has_gps(src_path: Path) -> None:
    from PIL import Image  # type: ignore

    register_heif_if_available()
    with Image.open(src_path) as im:
        has_gps = bool(im.getexif().get_ifd(0x8825))
    if has_gps:
        rel = src_path.relative_to(ROOT).as_posix()
        print(
            f"::warning file={rel}::Incoming photo contained GPS EXIF data. "
            "It was stripped before publishing, but verify 'Preserve Metadata' is OFF "
            "in your Apple Shortcut so raw GPS never enters git history."
        )


def verify_clean_jpeg(path: Path) -> None:
    from PIL import Image  # type: ignore

    with Image.open(path) as im:
        if len(im.getexif()) != 0 or "exif" in im.info or "xmp" in im.info:
            raise RuntimeError(
                f"Metadata remained in exported JPEG {path}: "
                f"exif_len={len(im.getexif())}, info_keys={sorted(im.info.keys())}"
            )


def main() -> int:
    parser = argparse.ArgumentParser(description="Process incoming gallery photos from .incoming/.")
    parser.add_argument("--no-dedup", action="store_true", help="Disable perceptual duplicate detection.")
    args = parser.parse_args()

    if not INCOMING_DIR.is_dir():
        write_github_output({"published": "false", "changed": "false", "count": "0", "skipped": "0"})
        print("No .incoming directory found.")
        return 0

    images = sorted(
        (
            p
            for p in INCOMING_DIR.rglob("*")
            if p.is_file()
            and not p.name.startswith(".")
            and p.suffix.lower() in SUPPORTED_EXTS
        ),
        key=lambda p: p.relative_to(INCOMING_DIR).as_posix(),
    )

    if not images:
        write_github_output({"published": "false", "changed": "false", "count": "0", "skipped": "0"})
        print("No incoming photos to process.")
        return 0

    existing_ids = load_existing_ids()
    existing_fingerprints = [] if args.no_dedup else load_existing_fingerprints()
    published_count = 0
    skipped_count = 0

    for img_path in images:
        bits = 0
        aspect = 1.0
        if not args.no_dedup:
            bits, aspect = compute_fingerprint(img_path)
            dup = find_duplicate(bits, aspect, existing_fingerprints)
            if dup is not None:
                match_id, dist = dup
                rel = img_path.relative_to(ROOT).as_posix()
                print(
                    f"::notice file={rel}::Skipping duplicate photo '{img_path.name}' "
                    f"(matches existing '{match_id}', dHash distance {dist}/128)."
                )
                img_path.unlink()
                skipped_count += 1
                continue

        warn_if_incoming_has_gps(img_path)
        slug, alt = derive_slug_and_alt(img_path, existing_ids)
        subprocess.run(
            [sys.executable, str(ADD_SCRIPT), str(img_path), "--id", slug, "--alt", alt],
            check=True,
        )
        verify_clean_jpeg(GALLERY_DIR / f"{slug}.jpg")
        verify_clean_jpeg(THUMBS_DIR / f"{slug}.jpg")
        img_path.unlink()
        if not args.no_dedup:
            existing_fingerprints.append((slug, bits, aspect))
        published_count += 1

    # Prune empty subdirectories inside .incoming bottom-up, then remove .incoming if empty.
    for dirpath, _, _ in os.walk(INCOMING_DIR, topdown=False):
        d = Path(dirpath)
        try:
            if not any(d.iterdir()):
                d.rmdir()
        except OSError:
            pass

    write_github_output(
        {
            "published": "true" if published_count > 0 else "false",
            "changed": "true" if (published_count > 0 or skipped_count > 0) else "false",
            "count": str(published_count),
            "skipped": str(skipped_count),
        }
    )
    print(f"Published {published_count} photo(s), skipped {skipped_count} duplicate(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
