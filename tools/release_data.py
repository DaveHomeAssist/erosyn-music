"""Release records in data/releases/<slug>.json and the rules that gate them.

A record moves through three states:

  staged   Work in progress. Fields may be null. No public page, no sitemap
           entry, no catalog link. Only a local preview can be rendered.
  presave  Announced. Needs a date, cover and a real pre-save link. The page
           says "Out <date>" and shows the pre-save button plus any streaming
           link that is already live.
  live     Out now. Needs a date on or before today, a duration, a cover and
           at least one real streaming link.

validate() refuses placeholder values, links on the wrong host and anything
left in "todo", so a page cannot ship with a fake link.
"""
import datetime
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "releases"
STATES = ("staged", "presave", "live")
PUBLIC = ("presave", "live")

# label, key, allowed hosts
PLATFORMS = (
    ("Spotify", "spotify", ("open.spotify.com",)),
    ("Apple Music", "appleMusic", ("music.apple.com",)),
    ("SoundCloud", "soundcloud", ("soundcloud.com",)),
)
# Pre-save links come from the distributor or a smart link service.
PRESAVE_HOSTS = ("distrokid.com", "hyperfollow.com", "dkstore.com", "ffm.to", "lnk.to",
                 "linkfire.com", "toneden.io", "show.co", "feature.fm", "smarturl.it")
PLACEHOLDER = re.compile(r"slot:|todo|tbd|xxx|example\.(com|org)|placeholder|lorem", re.I)
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
DURATION = re.compile(r"\d{1,2}:[0-5]\d")


class ReleaseError(ValueError):
    pass


def load(slug):
    path = DATA / f"{slug}.json"
    if not path.is_file():
        raise ReleaseError(f"no release record at {path.relative_to(ROOT)}")
    return json.loads(path.read_text(encoding="utf-8"))


def records():
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(DATA.glob("*.json"))]


def _host_ok(url, hosts):
    match = re.fullmatch(r"https://([^/?#]+)(/[^\s]*)?", url or "")
    if not match:
        return False
    host = match[1].lower()
    return any(host == h or host.endswith("." + h) for h in hosts)


def validate(record, today=None):
    """Return a list of problems. An empty list means the record may be published in its state."""
    today = today or datetime.date.today()
    problems = []
    slug = record.get("slug", "")
    status = record.get("status")
    if not SLUG.fullmatch(slug or ""):
        problems.append("slug must be lowercase words joined by hyphens")
    if slug == "scorcher":
        problems.append("scorcher is built from press-copy.json by build-search-pages.py")
    if status not in STATES:
        problems.append(f"status must be one of {', '.join(STATES)}")
    if status not in PUBLIC:
        return problems

    if record.get("todo"):
        problems.append("todo is not empty: " + "; ".join(record["todo"]))
    for key in ("title", "eyebrow", "genre", "summary", "description", "coverAlt"):
        value = record.get(key)
        if not value:
            problems.append(f"{key} is required")
        elif PLACEHOLDER.search(value):
            problems.append(f"{key} looks like a placeholder: {value!r}")

    date = None
    try:
        date = datetime.date.fromisoformat(record.get("releaseDate") or "")
    except ValueError:
        problems.append("releaseDate must be YYYY-MM-DD")
    if record.get("releaseTime") and not record.get("timeZone"):
        problems.append("releaseTime needs a timeZone")

    cover = record.get("cover")
    if not cover or not (ROOT / cover.lstrip("/")).is_file():
        problems.append("cover must point at an existing file under erosyn/web/releases/")

    links = record.get("links") or {}
    for label, key, hosts in PLATFORMS:
        url = links.get(key)
        if url and (PLACEHOLDER.search(url) or not _host_ok(url, hosts)):
            problems.append(f"{label} link is not a real {hosts[0]} URL: {url!r}")
    presave = links.get("presave")
    if presave and (PLACEHOLDER.search(presave) or not _host_ok(presave, PRESAVE_HOSTS)):
        problems.append(f"presave link is not on a known pre-save host: {presave!r}")
    streaming = [links.get(key) for _, key, _ in PLATFORMS if links.get(key)]

    if status == "presave":
        if not presave:
            problems.append("presave status needs links.presave")
        if date and date <= today:
            problems.append("presave status needs a future releaseDate; set status to live once it is out")
    if status == "live":
        if not streaming:
            problems.append("live status needs at least one streaming link")
        if date and date > today:
            problems.append("live status needs a releaseDate on or before today")
        if not DURATION.fullmatch(record.get("duration") or ""):
            problems.append("live status needs duration as M:SS")
    return problems


def public_records():
    return [r for r in records() if r.get("status") in PUBLIC]


def live_release_paths():
    """Catalog title -> landing page path for every public release."""
    return {r.get("catalogTitle") or r["title"]: f"/music/{r['slug']}/" for r in public_records()}
