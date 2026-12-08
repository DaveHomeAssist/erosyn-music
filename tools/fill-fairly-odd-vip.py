"""Fill the A Fairly Odd VIP card slots once the track is live on SoundCloud.

Usage (from the repository root):
  python3 tools/fill-fairly-odd-vip.py \
    --url https://soundcloud.com/erosynmusic/<slug> \
    --runtime 3:31 \
    --cover path/to/final-cover.jpg \
    [--free] [--desc "SoundCloud description"]

It replaces every SLOT: value in index.html, writes the cover to
erosyn/web/releases/a-fairly-odd-vip.jpg (500x500 progressive JPEG, the size the
other release thumbnails use), sets sitemap lastmod for / and /music/ to today,
and regenerates the search pages. Then run the eight test suites.
"""
import argparse
import datetime
import re
import subprocess
import sys
from html import escape
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
HOME = ROOT / "index.html"
SITEMAP = ROOT / "sitemap.xml"
COVER = ROOT / "erosyn/web/releases/a-fairly-odd-vip.jpg"
# The longest catalog item sets the track length bar scale (--len 1.0).
LEN_SCALE_SECONDS = 3645
DEFAULT_DESC = "The VIP of A Fairly Odd Flip, with a revised mixdown."

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("--url", required=True, help="Live SoundCloud track URL")
parser.add_argument("--runtime", required=True, help="Track length as M:SS")
parser.add_argument("--cover", required=True, type=Path, help="Final square cover art")
parser.add_argument("--free", action="store_true", help="Show the Free DL chip")
parser.add_argument("--desc", help="Card description (defaults to the neutral placeholder)")
args = parser.parse_args()

if not re.fullmatch(r"https://soundcloud\.com/erosynmusic/[a-z0-9-]+", args.url):
    sys.exit("--url must look like https://soundcloud.com/erosynmusic/<slug>")
match = re.fullmatch(r"(\d{1,2}):([0-5]\d)", args.runtime)
if not match:
    sys.exit("--runtime must look like 3:31")
seconds = int(match[1]) * 60 + int(match[2])

html = HOME.read_text()
if "SLOT:" not in html:
    sys.exit("index.html has no SLOT: values left; the card is already filled.")

html = re.sub(r"\s*<!-- FAIRLY ODD VIP SLOT:.*?-->", "", html, count=1)
html = html.replace("SLOT:soundcloud-url", args.url)
html = html.replace("SLOT:runtime", args.runtime)
html = html.replace("SLOT:len", f"{seconds / LEN_SCALE_SECONDS:.3f}")
if args.free:
    html = html.replace(
        f'<span class="track__meta">VIP · Dec 2026 · {args.runtime}</span>',
        f'<span class="track__meta">VIP · Dec 2026 · {args.runtime} <span class="chip track__free">Free DL</span></span>',
    )
if args.desc:
    desc = escape(args.desc, quote=True)
    html = html.replace(f'data-desc="{DEFAULT_DESC}"', f'data-desc="{desc}"', 1)
    html = html.replace(f'<span class="track__desc">{DEFAULT_DESC}</span>', f'<span class="track__desc">{escape(args.desc)}</span>', 1)
if "SLOT:" in html:
    sys.exit("A SLOT: value is still in index.html; nothing written.")

with Image.open(args.cover) as image:
    image = image.convert("RGB")
    side = min(image.size)
    left, top = (image.width - side) // 2, (image.height - side) // 2
    image = image.crop((left, top, left + side, top + side)).resize((500, 500), Image.LANCZOS)
    image.save(COVER, "JPEG", quality=85, progressive=True, optimize=True)

HOME.write_text(html)

today = datetime.date.today().isoformat()
sitemap = SITEMAP.read_text()
for loc in ("https://erosynmusic.com/", "https://erosynmusic.com/music/"):
    sitemap = re.sub(rf"(<loc>{re.escape(loc)}</loc>\s*<lastmod>)[^<]+", rf"\g<1>{today}", sitemap)
SITEMAP.write_text(sitemap)

subprocess.run([sys.executable, str(ROOT / "tools/build-search-pages.py")], check=True, cwd=ROOT)
print(f"Filled A Fairly Odd VIP: {args.url} · {args.runtime} · cover {COVER.relative_to(ROOT)}")
