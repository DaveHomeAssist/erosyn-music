"""Fill a release record with real data and publish its landing page.

Generalized from tools/fill-fairly-odd-vip.py. Run from the repository root:

  # announce with a pre-save link (page says "Out <date>")
  python3 tools/fill-release.py dance-remaster --status presave \\
    --date 2027-01-15 --time 00:00 --tz America/New_York \\
    --cover path/to/final-cover-3000.jpg --presave https://distrokid.com/hyperfollow/erosyn/... \\
    --clear-todo

  # flip to live on release day
  python3 tools/fill-release.py dance-remaster --status live --duration 3:42 \\
    --spotify https://open.spotify.com/track/... --apple https://music.apple.com/... \\
    --soundcloud https://soundcloud.com/erosynmusic/...

Nothing is written unless the filled record passes tools/release_data.py
validate(): real hosts only, no placeholders, nothing left in "todo". The cover
becomes erosyn/web/releases/<slug>.jpg (500x500), versioned AVIF/WebP copies
and a 1200x630 social card. Then the release page, sitemap, routes and search
pages are rebuilt. Run the eight test suites before merging.
"""
import argparse
import copy
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

from release_data import DATA, ROOT, load, validate

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("slug")
parser.add_argument("--status", choices=("staged", "presave", "live"))
parser.add_argument("--title")
parser.add_argument("--catalog-title", help="data-title of the homepage card this page belongs to")
parser.add_argument("--date", help="release date YYYY-MM-DD")
parser.add_argument("--time", help="release time HH:MM (needs --tz)")
parser.add_argument("--tz", help="IANA time zone, e.g. America/New_York")
parser.add_argument("--duration", help="M:SS")
parser.add_argument("--summary")
parser.add_argument("--description")
parser.add_argument("--cover", type=Path, help="final square cover art")
parser.add_argument("--presave")
parser.add_argument("--spotify")
parser.add_argument("--apple")
parser.add_argument("--soundcloud")
parser.add_argument("--clear-todo", action="store_true", help="confirm every todo item is resolved")
args = parser.parse_args()

record = load(args.slug)
filled = copy.deepcopy(record)
for field, value in (("status", args.status), ("title", args.title), ("catalogTitle", args.catalog_title),
                     ("releaseDate", args.date), ("releaseTime", args.time), ("timeZone", args.tz),
                     ("duration", args.duration), ("summary", args.summary), ("description", args.description)):
    if value:
        filled[field] = value
links = filled.setdefault("links", {})
for key, value in (("presave", args.presave), ("spotify", args.spotify), ("appleMusic", args.apple),
                   ("soundcloud", args.soundcloud)):
    if value:
        links[key] = value
if args.clear_todo:
    filled["todo"] = []

slug = filled["slug"]
cover_rel = f"erosyn/web/releases/{slug}.jpg"
if args.cover:
    if not args.cover.is_file():
        sys.exit(f"--cover {args.cover} does not exist")
    filled["cover"] = cover_rel
    filled["coverVariants"] = {"prefix": f"/erosyn/web/{slug}", "widths": [240, 400, 500]}
    filled["social"] = {"src": f"erosyn/web/{slug}-social-1200x630.jpg", "size": [1200, 630]}

problems = validate(filled)
if args.cover:
    problems = [p for p in problems if not p.startswith("cover must")]
if problems:
    sys.exit("Not written:\n- " + "\n- ".join(problems))

if args.cover:
    web = ROOT / "erosyn" / "web"
    with Image.open(args.cover) as image:
        image = image.convert("RGB")
        side = min(image.size)
        left, top = (image.width - side) // 2, (image.height - side) // 2
        square = image.crop((left, top, left + side, top + side)).resize((500, 500), Image.LANCZOS)
    square.save(ROOT / cover_rel, "JPEG", quality=85, progressive=True, optimize=True)
    spec = importlib.util.spec_from_file_location("responsive", ROOT / "tools/build-responsive-images.py")
    responsive = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(responsive)
    responsive.variants(ROOT / cover_rel, [240, 400, 500], slug, "photo")
    card = Image.new("RGB", (1200, 630), (5, 5, 5))
    card.paste(square.resize((630, 630), Image.LANCZOS), (285, 0))
    card.save(web / f"{slug}-social-1200x630.jpg", "JPEG", quality=85, progressive=True, optimize=True)

(DATA / f"{slug}.json").write_text(json.dumps(filled, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
for tool in ("build-release-pages.py", "build-search-pages.py"):
    subprocess.run([sys.executable, str(ROOT / "tools" / tool)], check=True, cwd=ROOT)
print(f"{slug}: {filled['status']}. Run the eight test suites, then merge.")
