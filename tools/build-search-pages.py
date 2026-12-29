"""Regenerate the checked-in, static search landing pages after catalog or bio edits."""
import argparse
from html import escape
from html.parser import HTMLParser
from pathlib import Path
import re

from site_template import ARTIST, KIT, PRESS, ROOT, WEB, actions, page, release_body, responsive
from release_data import live_release_paths

HOME = (ROOT / "index.html").read_text(encoding="utf-8")
RELEASE = KIT["release"]
RECORDING = re.search(r'<script type="application/ld\+json">\s*(.*?)\s*</script>', HOME, re.S)[1]


class Catalog(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tracks = []

    def handle_starttag(self, tag, attrs):
        track = dict(attrs)
        if tag == "button" and "data-track" in track:
            self.tracks.append(track)


catalog = Catalog()
catalog.feed(HOME)

share = WEB + "scorcher-social-1200x630.jpg"
share_alt = "Scorcher by Erosyn, with the single artwork"
press_photo = WEB + "erosyn-press-photo-square-1000.jpg"
press_photo_wide = WEB + "erosyn-press-photo-wide-1400.jpg"
scorcher_body = release_body({
    "eyebrow": "Dubstep single",
    "title": RELEASE["title"],
    "date": "2026-11-05",
    "dateText": RELEASE["date"],
    "duration": RELEASE["duration"],
    "summary": f"{RELEASE['title']} is the debut streaming single from Erosyn, the Miami producer and DJ formerly known as SAP.",
    "links": [(label, RELEASE[key]) for label, key in (
        ("Spotify", "spotify"), ("Apple Music", "appleMusic"), ("SoundCloud", "soundcloud")
    )],
}, responsive(WEB + "scorcher", [240, 400, 500], WEB + "releases/scorcher.jpg", "Scorcher single cover", 500, 500,
              "(min-width: 44rem) 28rem, 90vw", 'class="art" fetchpriority="high"'))

visualizer_alt = "Scorcher visualizer still: Erosyn wordmark, speaker cabinet and waveform on a dark stage"
visualizer_still = responsive(
    WEB + "scorcher-visualizer", [640, 960, 1280], WEB + "scorcher-visualizer-1280.jpg",
    visualizer_alt, 1280, 720, "(min-width: 66rem) 66rem, calc(100vw - 2rem)", 'class="still"',
)
scorcher_body += f"""
    <section class="visual">
      <h2>Visualizer</h2>
      <p class="lead">A still from the Scorcher visualizer.</p>
      {visualizer_still}
    </section>"""

# Catalog rows link to a release's own landing page when it has one.
release_pages = {RELEASE["title"]: "/music/scorcher/", **live_release_paths()}

rows = []
for track in catalog.tracks:
    title = escape(track["data-title"])
    url = release_pages.get(track["data-title"]) or escape(track["data-href"])
    meta = " · ".join(escape(track[f"data-{field}"]) for field in ("type", "date", "runtime"))
    if "data-offline" in track and track["data-title"] not in release_pages:
        # The SoundCloud page answers "not found": keep the entry, skip the dead link.
        rows.append(f'      <li>{title}<span class="track-meta">{meta} · Not on SoundCloud right now</span></li>')
        continue
    rows.append(f'      <li><a href="{url}">{title}</a><span class="track-meta">{meta}</span></li>')
catalog_body = """    <h1>Erosyn music</h1>
    <p class="lead">Tracks, flips, mixes and live sets from Erosyn, the Miami bass music producer and DJ formerly known as SAP. The catalog streams on SoundCloud.</p>
    <p><a href="/#music">Open the Erosyn player</a> · <a href="/drum-machine.html">Try the rhythm machine</a></p>
    <h2>Tracks, flips and sets</h2>
    <ol class="catalog">
""" + "\n".join(rows) + "\n    </ol>"

downloads = actions([
    ("Press sheet (PDF)", PRESS + "one-sheet/erosyn-one-sheet-press-v01.pdf"),
    ("Text bio", PRESS + "press-bio.md"),
    ("Press photo", PRESS + "photos/erosyn-press-photo-headshot-bw-redrim-square-v01.jpg"),
    ("Promoter artwork and logos", "/erosyn/brand.html"),
])
press_body = f"""    <div class="split">
      <div>
        <h1>Erosyn press kit</h1>
        <p class="lead">{escape(KIT["bio"])}</p>
        <h2>Downloads</h2>
{downloads}
        <h2>Booking and press</h2>
        <p>{escape(KIT["booking"])}</p>
        <p><a href="/#contact">Open the inquiry form</a> · <a href="mailto:{escape(KIT["email"])}">{escape(KIT["email"])}</a></p>
      </div>
      {responsive(WEB + "erosyn-press-photo-square", [480, 800, 1000], press_photo, "Erosyn press portrait", 1000, 1000, "(min-width: 44rem) 28rem, 90vw", 'class="art"')}
    </div>
    <section class="visual">
      <h2>Scorcher visualizer</h2>
      <p class="lead">Press visual from the Scorcher visualizer. The debut single is on the <a href="/music/scorcher/">Scorcher page</a>.</p>
      {visualizer_still}
    </section>"""

pages = {
    "/music/": page("/music/", "Erosyn Music | Tracks, Flips & DJ Sets",
                    "Explore Scorcher, bass music flips, mixes and live DJ sets from Miami producer Erosyn.", catalog_body, share, share_alt, ARTIST, (1200, 630)),
    "/music/scorcher/": page("/music/scorcher/", "Scorcher by Erosyn | Dubstep Single",
                             "Listen to Scorcher, the dubstep single from Miami producer Erosyn, on Spotify, Apple Music and SoundCloud.",
                             scorcher_body, share, share_alt, f'  <script type="application/ld+json">\n{RECORDING}\n  </script>\n', (1200, 630)),
    "/press/": page("/press/", "Erosyn Press Kit | Miami Bass Producer & DJ",
                    "Download Erosyn’s official artist bio, press sheet, photos and promoter files. Booking and press contact for the Miami bass producer and DJ.",
                    press_body, press_photo_wide, "Erosyn press portrait", ARTIST, (1400, 788)),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check that generated files match their sources")
    args = parser.parse_args()
    for route, content in pages.items():
        target = ROOT / route.strip("/") / "index.html"
        if args.check:
            if not target.is_file() or target.read_text(encoding="utf-8") != content:
                parser.exit(1, f"{target.relative_to(ROOT)} is out of date. Run {Path(__file__).name}.\n")
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")


if __name__ == "__main__":
    main()
