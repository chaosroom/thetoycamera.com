---
name: add-gallery-photo
description: Publish one or more uploaded personal photographs to the [The Toy] Camera website gallery (/gallery/) and homepage preview strip, stripping all GPS/EXIF metadata before committing and pushing to GitHub Pages.
---

# Add Gallery Photo Workflow

Use this skill whenever the user attaches or shares one or more photos and asks to add them to the website gallery (`thetoycamera.com/gallery/`).

## Steps
1. **Check the image(s):** Confirm the photo looks suitable for a public `4+`-safe photography portfolio.
2. **Choose a clean slug and brief accessible `alt` text** (no owner last name, no GPS coordinates or private street addresses).
3. **Run the gallery script** from the repo root:
   ```bash
   python3 scripts/add_gallery_photo.py "/path/to/photo.jpg" --id "short-slug" --alt "Brief visual description"
   ```
   - This creates a GPS-free `1600px` JPEG in `assets/gallery/<slug>.jpg` and a `640px` thumbnail in `assets/gallery/thumbs/<slug>.jpg`.
   - It prepends the entry to `assets/gallery/photos.json` (newest first) and automatically updates `gallery/index.html` and the 4-frame strip on `index.html`.
   - If adding multiple photos in one message, call the script once per photo (or pass multiple paths without `--id`/`--alt`).
4. **Verify, commit, and push:**
   - Check `git status` to ensure only `assets/gallery/`, `gallery/index.html`, and `index.html` changed.
   - Commit with a short message (e.g. `Add photo to personal gallery`) and push to `origin main`.
   - Note that GitHub Pages typically updates live within ~30–60 seconds.
