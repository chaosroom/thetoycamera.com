# [The Toy] Camera — Website Agent Guidelines

This repository hosts `https://thetoycamera.com/` on GitHub Pages.

## Brand & Privacy Rules
- Always write the studio brand as **`[The Toy] Camera`** (with brackets around `The Toy`).
- **Never** include the owner's last name anywhere in HTML, CSS, JS, or image metadata. First name `Johnny` is permitted only on `/` and `/about/` where already used.
- **Never** display app version numbers on any web page.
- **Never** use technical wording like `"atomic"` or `.tmp` on `[The Toy] Photo Backup` — use plain-English **`verified uploads`**.
- **Never** add mute buttons to silent App Preview videos.
- Keep all public gallery photographs **`4+`-safe** (this site is the official App Store Marketing URL).

## Adding Photos to `/gallery/`
- Always add new personal photographs via `python3 scripts/add_gallery_photo.py <image_path> [--id <slug>] [--alt "<short description>"]` so EXIF/GPS metadata is completely stripped, upright orientation is preserved, thumbnails are generated, and `assets/gallery/photos.json`, `gallery/index.html`, and `index.html` stay in sync.
- Keep gallery frames **title-free** (no visible caption text below thumbnails).
- Never commit raw originals into `Sample photos/` or `Personal Artwork/` (both are ignored in `.gitignore`).
