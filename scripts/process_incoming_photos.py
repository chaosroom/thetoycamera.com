#!/usr/bin/env python3
"""Process photos uploaded into .incoming/ and publish them to the gallery.

For each supported image found under .incoming/:
  1. Warn if raw GPS EXIF data was present in the incoming file.
  2. Derive a clean URL slug and accessible alt description from the filename.
  3. Run scripts/add_gallery_photo.py to resize, orient, strip metadata, and sync HTML.
  4. Verify exported full and thumbnail JPEGs contain zero EXIF/XMP metadata.
  5. Remove the processed file from .incoming/ and prune empty directories.
"""

from __future__ import annotations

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

    try:
        import pillow_heif  # type: ignore

        pillow_heif.register_heif_opener()
    except ImportError:
        pass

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
    if not INCOMING_DIR.is_dir():
        write_github_output({"published": "false", "count": "0"})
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
        write_github_output({"published": "false", "count": "0"})
        print("No incoming photos to process.")
        return 0

    existing_ids = load_existing_ids()
    for img_path in images:
        warn_if_incoming_has_gps(img_path)
        slug, alt = derive_slug_and_alt(img_path, existing_ids)
        subprocess.run(
            [sys.executable, str(ADD_SCRIPT), str(img_path), "--id", slug, "--alt", alt],
            check=True,
        )
        verify_clean_jpeg(GALLERY_DIR / f"{slug}.jpg")
        verify_clean_jpeg(THUMBS_DIR / f"{slug}.jpg")
        img_path.unlink()

    # Prune empty subdirectories inside .incoming bottom-up, then remove .incoming if empty.
    for dirpath, _, _ in os.walk(INCOMING_DIR, topdown=False):
        d = Path(dirpath)
        try:
            if not any(d.iterdir()):
                d.rmdir()
        except OSError:
            pass

    write_github_output({"published": "true", "count": str(len(images))})
    print(f"Processed {len(images)} incoming photo(s) cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
