#!/usr/bin/env python3
"""Optimize and publish personal photographs to [The Toy] Camera's /gallery/ page.

Works both on Linux Cloud Conversations (via Pillow + optional pillow-heif)
and on macOS (via CoreGraphics/ImageIO through swift) while guaranteeing:
  - Upright orientation applied from EXIF
  - 100% of EXIF, GPS, device serial, and XMP metadata stripped
  - Full lightbox JPEG (max 1600px edge) -> assets/gallery/<slug>.jpg
  - Contact-sheet thumbnail (max 640px edge) -> assets/gallery/thumbs/<slug>.jpg
  - Manifest updated newest-first -> assets/gallery/photos.json
  - Pre-rendered HTML synced in gallery/index.html and index.html
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GALLERY_DIR = ROOT / "assets" / "gallery"
THUMBS_DIR = GALLERY_DIR / "thumbs"
MANIFEST_PATH = GALLERY_DIR / "photos.json"
GALLERY_HTML = ROOT / "gallery" / "index.html"
HOME_HTML = ROOT / "index.html"

FULL_MAX = 1600
THUMB_MAX = 640

ARCHIVE_PREVIEW = [
    {
        "src": "/assets/archive/01-pike-place.jpg",
        "alt": "Pike Place Market silhouette on warm sepia film",
    },
    {
        "src": "/assets/archive/08-street-organ.jpg",
        "alt": "Street organist framed on peel-apart film",
    },
]

SWIFT_EXPORT_CODE = r"""
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count == 4 else {
    fputs("Usage: export.swift <input> <output> <maxEdge>\n", stderr)
    exit(2)
}
let inputURL = URL(fileURLWithPath: args[1])
let outputURL = URL(fileURLWithPath: args[2])
guard let maxEdge = Int(args[3]), maxEdge > 0 else {
    fputs("Invalid maxEdge\n", stderr)
    exit(2)
}
let quality: Double = maxEdge <= 700 ? 0.82 : 0.85

guard let src = CGImageSourceCreateWithURL(inputURL as CFURL, nil) else {
    fputs("Cannot open image source: \(args[1])\n", stderr)
    exit(1)
}
let thumbOpts: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: maxEdge,
    kCGImageSourceShouldCacheImmediately: true,
]
guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) else {
    fputs("Cannot create oriented thumbnail: \(args[1])\n", stderr)
    exit(1)
}

// Write fresh JPEG with NO metadata dictionary so all EXIF/GPS/XMP tags are stripped.
let destOpts: [CFString: Any] = [
    kCGImageDestinationLossyCompressionQuality: quality,
]
guard let dest = CGImageDestinationCreateWithURL(outputURL as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
    fputs("Cannot create destination: \(args[2])\n", stderr)
    exit(1)
}
CGImageDestinationAddImage(dest, cg, destOpts as CFDictionary)
guard CGImageDestinationFinalize(dest) else {
    fputs("Cannot finalize JPEG: \(args[2])\n", stderr)
    exit(1)
}
print("\(cg.width)x\(cg.height)")
"""


def slugify(text: str) -> str:
    s = text.lower().strip()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "photo"


def load_manifest() -> list[dict]:
    if not MANIFEST_PATH.exists():
        return []
    return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))


def save_manifest(items: list[dict]) -> None:
    GALLERY_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(items, indent=2) + "\n", encoding="utf-8")


def export_with_pillow(src_path: Path, full_out: Path, thumb_out: Path) -> tuple[int, int]:
    from PIL import Image, ImageOps  # type: ignore

    try:
        import pillow_heif  # type: ignore

        pillow_heif.register_heif_opener()
    except ImportError:
        pass

    with Image.open(src_path) as raw:
        oriented = ImageOps.exif_transpose(raw).convert("RGB")
        # Copy raw pixel bytes into a brand-new Image so zero EXIF/GPS/XMP survives.
        clean = Image.new("RGB", oriented.size)
        clean.putdata(list(oriented.getdata()))

        full_img = clean.copy()
        full_img.thumbnail((FULL_MAX, FULL_MAX), Image.Resampling.LANCZOS)
        full_img.save(full_out, format="JPEG", quality=85, optimize=True)
        fw, fh = full_img.size

        thumb_img = clean.copy()
        thumb_img.thumbnail((THUMB_MAX, THUMB_MAX), Image.Resampling.LANCZOS)
        thumb_img.save(thumb_out, format="JPEG", quality=82, optimize=True)
        return fw, fh


def export_with_swift(src_path: Path, full_out: Path, thumb_out: Path) -> tuple[int, int]:
    with tempfile.NamedTemporaryFile("w", suffix=".swift", delete=False) as tf:
        tf.write(SWIFT_EXPORT_CODE)
        swift_file = tf.name
    try:
        res_full = subprocess.run(
            ["swift", swift_file, str(src_path), str(full_out), str(FULL_MAX)],
            check=True,
            capture_output=True,
            text=True,
        )
        subprocess.run(
            ["swift", swift_file, str(src_path), str(thumb_out), str(THUMB_MAX)],
            check=True,
            capture_output=True,
            text=True,
        )
        dims = res_full.stdout.strip().splitlines()[-1]
        w_str, h_str = dims.split("x")
        return int(w_str), int(h_str)
    finally:
        try:
            os.unlink(swift_file)
        except OSError:
            pass


def export_pair(src_path: Path, full_out: Path, thumb_out: Path) -> tuple[int, int]:
    GALLERY_DIR.mkdir(parents=True, exist_ok=True)
    THUMBS_DIR.mkdir(parents=True, exist_ok=True)
    pillow_err: Exception | None = None
    try:
        import PIL  # noqa: F401

        return export_with_pillow(src_path, full_out, thumb_out)
    except Exception as exc:
        pillow_err = exc
    if sys.platform == "darwin" and shutil.which("swift"):
        return export_with_swift(src_path, full_out, thumb_out)
    raise RuntimeError(
        f"Could not decode {src_path.name} ({pillow_err}). "
        "Install Pillow + pillow-heif with: python3 -m pip install Pillow pillow-heif"
    )


def replace_block(path: Path, start_marker: str, end_marker: str, body: str) -> None:
    content = path.read_text(encoding="utf-8")
    pattern = re.compile(
        re.escape(start_marker) + r".*?" + re.escape(end_marker),
        flags=re.S,
    )
    if not pattern.search(content):
        raise RuntimeError(f"Markers not found in {path}: {start_marker} .. {end_marker}")
    replacement = f"{start_marker}\n{body}\n{end_marker}"
    path.write_text(pattern.sub(replacement, content, count=1), encoding="utf-8")


def sync_html(items: list[dict]) -> None:
    if GALLERY_HTML.exists():
        lines = []
        for item in items:
            src = html.escape(item["src"], quote=True)
            thumb = html.escape(item["thumb"], quote=True)
            alt = html.escape(item.get("alt") or "Personal photograph", quote=True)
            lines.append(
                f'            <button type="button" class="gallery-frame" data-full="{src}">\n'
                f'              <span class="gallery-mat"><img src="{thumb}" alt="{alt}" loading="lazy"></span>\n'
                f'            </button>'
            )
        replace_block(
            GALLERY_HTML,
            "            <!-- GALLERY_FIELD_START -->",
            "            <!-- GALLERY_FIELD_END -->",
            "\n".join(lines),
        )

    if HOME_HTML.exists():
        picks = [
            {"src": item["thumb"], "alt": item.get("alt") or "Personal photograph"}
            for item in items[:2]
        ]
        picks.extend(ARCHIVE_PREVIEW[: max(0, 4 - len(picks))])
        strip_lines = []
        for pick in picks:
            src = html.escape(pick["src"], quote=True)
            alt = html.escape(pick["alt"], quote=True)
            strip_lines.append(
                f'          <span class="maker-strip-frame"><img src="{src}" alt="{alt}" loading="lazy"></span>'
            )
        replace_block(
            HOME_HTML,
            "          <!-- HOME_GALLERY_STRIP_START -->",
            "          <!-- HOME_GALLERY_STRIP_END -->",
            "\n".join(strip_lines),
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Add photographs to [The Toy] Camera gallery.")
    parser.add_argument("images", nargs="+", help="Path(s) to image file(s) to add.")
    parser.add_argument("--id", dest="slug_override", help="Custom filename slug (single image only).")
    parser.add_argument("--alt", dest="alt_text", help="Accessible alt description (single image only).")
    parser.add_argument("--date", dest="added_date", help="ISO date YYYY-MM-DD (defaults to today).")
    parser.add_argument("--sync-only", action="store_true", help="Only regenerate HTML from photos.json.")
    args = parser.parse_args()

    if args.sync_only:
        sync_html(load_manifest())
        print("Synced gallery/index.html and index.html from photos.json.")
        return 0

    if len(args.images) > 1 and (args.slug_override or args.alt_text):
        parser.error("--id and --alt can only be used when adding a single image.")

    manifest = load_manifest()
    today = args.added_date or dt.date.today().isoformat()

    existing_ids = {item["id"] for item in manifest}
    added_entries: list[dict] = []

    for img_arg in args.images:
        src_path = Path(img_arg).expanduser().resolve()
        if not src_path.is_file():
            raise FileNotFoundError(f"Image not found: {src_path}")

        base_slug = slugify(args.slug_override or src_path.stem)
        slug = base_slug
        suffix = 2
        # If updating an explicitly named --id, replace in place; otherwise avoid collisions.
        if not args.slug_override:
            while slug in existing_ids:
                slug = f"{base_slug}-{suffix}"
                suffix += 1
        existing_ids.add(slug)

        full_out = GALLERY_DIR / f"{slug}.jpg"
        thumb_out = THUMBS_DIR / f"{slug}.jpg"
        width, height = export_pair(src_path, full_out, thumb_out)

        alt = args.alt_text or f"Personal photograph {slug.replace('-', ' ')}"
        entry = {
            "id": slug,
            "src": f"/assets/gallery/{slug}.jpg",
            "thumb": f"/assets/gallery/thumbs/{slug}.jpg",
            "alt": alt,
            "width": width,
            "height": height,
            "added": today,
        }
        # Remove existing entry if overwriting via --id
        manifest = [m for m in manifest if m["id"] != slug]
        added_entries.append(entry)
        print(f"Added {slug}: {width}x{height} -> {full_out.relative_to(ROOT)} ({full_out.stat().st_size} B)")

    # Newest photos appear first in the gallery contact sheet
    for entry in added_entries:
        manifest.insert(0, entry)

    save_manifest(manifest)
    sync_html(manifest)
    print(f"Updated {MANIFEST_PATH.relative_to(ROOT)} ({len(manifest)} total) and synced HTML pages.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
