"""Switch every palette page between v01 and v02.

    python3 tools/set-palette.py v02     # softer reds (live)
    python3 tools/set-palette.py v01     # the original reds
    python3 tools/set-palette.py         # print the current palette

It only adds or removes data-palette="v02" on <html>. Colors live in each page's
:root (v01) and :root[data-palette="v02"] blocks, so no script hash changes.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = ("index.html", "drum-machine.html", "stage/index.html", "links/index.html", "stickers/index.html", "erosyn/brand.html")

wanted = sys.argv[1] if len(sys.argv) > 1 else None
if wanted not in (None, "v01", "v02"):
    sys.exit("use v01 or v02")
for name in PAGES:
    path = ROOT / name
    html = path.read_text(encoding="utf-8")
    tag = re.search(r"<html\b[^>]*>", html)[0]
    if wanted:
        new = tag.replace(' data-palette="v02"', "")
        if wanted == "v02":
            new = new.replace('<html lang="en"', '<html lang="en" data-palette="v02"', 1)
        path.write_text(html.replace(tag, new, 1), encoding="utf-8")
        tag = new
    print(f'{name}: {"v02" if "data-palette" in tag else "v01"}')
