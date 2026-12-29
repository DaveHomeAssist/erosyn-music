"""Render one landing page per release record in data/releases/.

    python3 tools/build-release-pages.py            # write pages, sitemap and vercel.json routes
    python3 tools/build-release-pages.py --check    # fail if anything is stale or a staged release leaked
    python3 tools/build-release-pages.py --preview dance-remaster
                                                    # local-only draft under .preview/ (git and Vercel ignore it)

Only records with status presave or live become public pages at
/music/<slug>/. Staged records never get a page, a sitemap entry or a route;
--preview renders them with a noindex tag and a visible draft banner so the
layout can be reviewed while dates and links are still missing.
Use tools/fill-release.py to fill a record and publish it.
"""
import argparse
import datetime
from html import escape
import json
from pathlib import Path
import re
import sys

from release_data import PLATFORMS, PUBLIC, ReleaseError, load, records, validate
from site_template import ORIGIN, ROOT, WEB, cover_img, page, release_body, responsive

SITEMAP = ROOT / "sitemap.xml"
VERCEL = ROOT / "vercel.json"
PREVIEW = ROOT / ".preview"
ARTIST_REF = {
    "@type": "MusicGroup",
    "@id": "https://erosynmusic.com/#artist",
    "name": "Erosyn",
    "alternateName": ["SAP", "Standard Acid Procedure"],
    "url": "https://erosynmusic.com/",
}


def date_text(iso):
    day = datetime.date.fromisoformat(iso)
    return f"{day:%B} {day.day}, {day.year}"


def iso_duration(text):
    minutes, seconds = text.split(":")
    return f"PT{int(minutes)}M{int(seconds)}S"


def path_of(record):
    return f"/music/{record['slug']}/"


def links_of(record, preview=False):
    links = record.get("links") or {}
    out = []
    if record["status"] != "live" and links.get("presave"):
        out.append(("Pre-save", links["presave"]))
    for label, key, _ in PLATFORMS:
        if links.get(key):
            if key == "soundcloud" and record.get("listenLabel"):
                label = record["listenLabel"]
            out.append((label, links[key]))
    if preview and not out:
        out.append(("[needed: pre-save or streaming links]", "#"))
    return out


def picture_of(record, preview=False):
    alt = record.get("coverAlt") or f"{record.get('title', 'Release')} cover"
    cover = record.get("cover")
    if not cover:
        return '<div class="art" style="aspect-ratio:1;display:grid;place-items:center">[needed: cover]</div>' if preview else ""
    variants = record.get("coverVariants")
    if variants:
        return responsive(variants["prefix"], variants["widths"], "/" + cover.lstrip("/"), alt, 500, 500,
                          "(min-width: 44rem) 28rem, 90vw", 'class="art" fetchpriority="high"')
    return cover_img("/" + cover.lstrip("/"), alt)


def schema_of(record):
    data = {
        "@context": "https://schema.org",
        "@type": "MusicRecording",
        "name": record["title"],
        "description": record["summary"],
        "genre": record["genre"],
        "@id": ORIGIN + path_of(record) + "#recording",
        "url": ORIGIN + path_of(record),
        "datePublished": record["releaseDate"],
    }
    if record.get("duration"):
        data["duration"] = iso_duration(record["duration"])
    data["image"] = ORIGIN + "/" + record["cover"].lstrip("/")
    data["byArtist"] = ARTIST_REF
    same = [record["links"][key] for _, key, _ in PLATFORMS if (record.get("links") or {}).get(key)]
    if same:
        data["sameAs"] = same
    return f'  <script type="application/ld+json">\n{json.dumps(data, indent=2, ensure_ascii=False)}\n  </script>\n'


def render(record, preview=False):
    path = path_of(record)
    title = record.get("title") or "[needed: title]"
    release = {
        "eyebrow": record.get("eyebrow") or "Single",
        "title": title,
        "date": record.get("releaseDate") or "",
        "dateText": date_text(record["releaseDate"]) if record.get("releaseDate") else "[needed: release date]",
        "duration": record.get("duration"),
        "summary": record.get("summary") or "[needed: summary]",
        "links": links_of(record, preview),
        "upcoming": record.get("status") != "live",
    }
    body = release_body(release, picture_of(record, preview))
    if preview:
        banner = ('    <p class="eyebrow" role="note">Draft preview, not published. Missing: '
                  + escape("; ".join(record.get("todo") or ["nothing listed"])) + "</p>\n")
        body = banner + body
    social = record.get("social") or {}
    image = "/" + (social.get("src") or record.get("cover") or "erosyn/web/scorcher-social-1200x630.jpg").lstrip("/")
    size = tuple(social["size"]) if social.get("size") else (500, 500)
    schema = "" if preview else schema_of(record)
    robots = '  <meta name="robots" content="noindex, nofollow">\n' if preview else ""
    return page(path, f"{title} by Erosyn | {record.get('genre') or 'Release'}",
                record.get("description") or "[needed: description]", body, image,
                record.get("coverAlt") or f"{title} cover", schema, size, robots)


def sitemap_with(text, paths, today):
    for path in paths:
        loc = ORIGIN + path
        if f"<loc>{loc}</loc>" not in text:
            entry = f"  <url>\n    <loc>{loc}</loc>\n    <lastmod>{today}</lastmod>\n  </url>\n"
            text = text.replace("</urlset>", entry + "</urlset>")
    return text


def routes_with(config, slugs):
    redirects, rewrites = config["redirects"], config["rewrites"]
    have = {r["source"] for r in redirects}
    have_rw = {r["source"] for r in rewrites}
    for slug in slugs:
        base = f"/music/{slug}"
        for source in (base, base + "/index.html"):
            if source not in have:
                redirects.append({"source": source, "destination": base + "/", "permanent": True})
        if base + "/" not in have_rw:
            rewrites.append({"source": base + "/", "destination": base + "/index.html"})
    return config


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="verify committed pages, sitemap and routes")
    parser.add_argument("--preview", metavar="SLUG", help="render a local draft of one release under .preview/")
    args = parser.parse_args()

    if args.preview:
        try:
            record = load(args.preview)
        except ReleaseError as error:
            parser.exit(1, f"{error}\n")
        target = PREVIEW / "music" / record["slug"] / "index.html"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render(record, preview=True), encoding="utf-8")
        print(f"Preview written to {target.relative_to(ROOT)}. Serve the repo and open /.preview/music/{record['slug']}/")
        return

    failures = []
    public = []
    for record in records():
        problems = validate(record)
        if problems:
            failures.append(f"{record.get('slug')}: " + "; ".join(problems))
            continue
        if record["status"] in PUBLIC:
            public.append(record)
        else:
            leaked = ROOT / "music" / record["slug"]
            if leaked.exists():
                failures.append(f"{record['slug']} is staged but music/{record['slug']}/ exists")
            if f"/music/{record['slug']}/" in SITEMAP.read_text():
                failures.append(f"{record['slug']} is staged but listed in sitemap.xml")
            if f'"/music/{record["slug"]}' in VERCEL.read_text():
                failures.append(f"{record['slug']} is staged but routed in vercel.json")
    if failures:
        parser.exit(1, "\n".join(failures) + "\n")

    today = datetime.date.today().isoformat()
    sitemap = SITEMAP.read_text(encoding="utf-8")
    vercel_text = VERCEL.read_text(encoding="utf-8")
    new_sitemap = sitemap_with(sitemap, [path_of(r) for r in public], today)
    new_vercel = json.dumps(routes_with(json.loads(vercel_text), [r["slug"] for r in public]), indent=2) + "\n"
    outputs = {ROOT / "music" / r["slug"] / "index.html": render(r) for r in public}

    if args.check:
        stale = [p for p, html in outputs.items() if not p.is_file() or p.read_text(encoding="utf-8") != html]
        if new_sitemap != sitemap:
            stale.append(SITEMAP)
        if json.loads(new_vercel) != json.loads(vercel_text):
            stale.append(VERCEL)
        if stale:
            parser.exit(1, "Out of date: " + ", ".join(str(p.relative_to(ROOT)) for p in stale)
                        + f". Run {Path(__file__).name}.\n")
        print(f"Release pages current: {len(public)} public, {len(records()) - len(public)} staged")
        return

    for target, html in outputs.items():
        changed = not target.is_file() or target.read_text(encoding="utf-8") != html
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(html, encoding="utf-8")
        if changed:
            loc = re.escape(ORIGIN + "/" + str(target.parent.relative_to(ROOT)) + "/")
            new_sitemap = re.sub(rf"(<loc>{loc}</loc>\s*<lastmod>)[^<]+", rf"\g<1>{today}", new_sitemap)
    SITEMAP.write_text(new_sitemap, encoding="utf-8")
    if json.loads(new_vercel) != json.loads(vercel_text):
        VERCEL.write_text(new_vercel, encoding="utf-8")
    print(f"Wrote {len(outputs)} release page(s).")


if __name__ == "__main__":
    sys.exit(main())
