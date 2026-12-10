"""Shared reading of the catalogue and the pack definitions.

Both the store seed and the pages are built from the same two files, so a pack edited in
tools/packs.json moves in both places or neither.

A scene, not a clip, is the unit. A recording with two performers is exported one file each,
and selling or listing half of one is never right, so the halves are assigned together and a
scene whose halves point at different packs is refused rather than split.
"""
import collections
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.dirname(HERE)
CATALOGUE = os.path.join(SITE, "preview", "motions", "index.json")
PACKS_JSON = os.path.join(HERE, "packs.json")


def slugify(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s or "scene"


def load():
    """(packs, scenes_by_slug, held, problems).

    packs    - the list from packs.json, each with its scenes attached in `scenes`
    scenes   - every assigned scene: slug, title, clips, seconds, performers, pack
    held     - scenes deliberately not for sale
    problems - scenes whose halves disagree about which pack they belong to
    """
    spec = json.load(open(PACKS_JSON, encoding="utf-8"))
    clips = json.load(open(CATALOGUE, encoding="utf-8"))

    theme = {}
    for p in spec["packs"]:
        for pre in p["prefixes"]:
            theme[pre] = p["slug"]
    for pre in spec["hold"]:
        theme[pre] = None

    def prefix(cid):
        return re.match(r"[A-Za-z]+", cid).group(0).lower()

    missing = sorted({prefix(c["id"]) for c in clips if prefix(c["id"]) not in theme})
    if missing:
        raise SystemExit("prefixes with no pack and no hold: " + ", ".join(missing))

    grouped = collections.defaultdict(list)
    for c in clips:
        grouped[c.get("pair") or "solo:" + c["id"]].append(c)

    packs = {p["slug"]: dict(p, scenes=[]) for p in spec["packs"]}
    held, problems, used = [], [], set()
    for key in sorted(grouped, key=lambda k: grouped[k][0]["id"]):
        members = sorted(grouped[key], key=lambda m: m.get("part") or "")
        votes = {theme[prefix(m["id"])] for m in members}
        title = members[0]["title"].split(" · ")[0].strip()
        scene = {
            "key": key, "title": title, "clips": members,
            "seconds": round(sum(m["duration"] for m in members), 1),
            "performers": len(members),
            "watch_id": members[0]["id"],
        }
        if len(votes) > 1:
            scene["packs_claimed"] = sorted(v or "held" for v in votes)
            problems.append(scene)
            continue
        slug_base = slugify(title)
        slug, n = slug_base, 2
        while slug in used:
            slug, n = f"{slug_base}-{n}", n + 1
        used.add(slug)
        scene["slug"] = slug
        pack_slug = votes.pop()
        if pack_slug is None:
            held.append(scene)
        else:
            scene["pack"] = pack_slug
            packs[pack_slug]["scenes"].append(scene)

    return list(packs.values()), held, problems
