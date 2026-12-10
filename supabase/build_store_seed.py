"""Turn the preview catalogue into pack data for the store schema.

Scenes, not clips: a recording with two performers is one thing to sell, so every pair is
assigned whole or not at all. The theme is decided per scene, not per file, because a pair can
span two naming prefixes (the officer's half and the subject's half of an arrest do not share a
name). Anything held back stays out entirely rather than going in half.
"""
import collections
import json
import os
import re
import sys

CATALOGUE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "preview", "motions", "index.json")
OUT_DIR = os.path.dirname(os.path.abspath(__file__))

PACKS = [
    ("gallery", "Gallery", 3900,
     "A day in a gallery: visitors arriving, browsing, debating a piece, sketching, "
     "crouching to read a label. Most of it is two people in the volume at once.",
     ["artgallerymonday", "artgallerymondaya", "artgallerymondayb", "artlook", "artwalk",
      "artsolo", "artexplo", "artsquat", "arttogether", "arttog", "artchat", "arteval",
      "artevaltog", "purple", "sketch"]),
    ("dancefloor", "Dancefloor", 900,
     "Club floor: dancing together, dragging a friend on, grooving, swaying, fist pumps "
     "and a selfie.",
     ["dancetogether", "dancedrag", "danceo", "dance", "party", "feelingit", "groove",
      "sway", "fistpump", "selfie"]),
    ("security", "Security", 700,
     "A guard on a door: idling, walking the line, challenging someone, drawing, and an "
     "arrest played by both sides.",
     ["secidle", "secchallenge", "secwalk", "secarrest", "secdraw", "secgun", "secvosh"]),
    ("everyday", "Everyday", 900,
     "The ordinary beats a scene needs between the big ones: standing, getting up, sitting "
     "and talking, a phone, a camera, a game of darts.",
     ["standidle", "idle", "getup", "sitchat", "camera", "phone", "cross", "darts"]),
]
HOLD = ["mocaplist", "childlook", "scope", "serialkiller", "samnoesgoes"]

theme_of = {}
for slug, _t, _p, _b, prefixes in PACKS:
    for pre in prefixes:
        theme_of[pre] = slug
for pre in HOLD:
    theme_of[pre] = None

clips = json.load(open(CATALOGUE, encoding="utf-8"))

def prefix(cid):
    return re.match(r"[A-Za-z]+", cid).group(0).lower()

unknown = sorted({prefix(c["id"]) for c in clips if prefix(c["id"]) not in theme_of})
if unknown:
    print("PREFIXES WITH NO HOME, nothing written:", ", ".join(unknown))
    sys.exit(1)

# group into scenes: a pair is one scene, a lone clip is a scene of one
scenes = collections.defaultdict(list)
for c in clips:
    scenes[c.get("pair") or ("solo:" + c["id"])].append(c)

assigned, held, problems = collections.defaultdict(list), [], []
for key, members in scenes.items():
    votes = {theme_of[prefix(m["id"])] for m in members}
    if len(votes) > 1:
        named = sorted(v or "HELD" for v in votes)
        problems.append(f"scene {key}: its halves point at different packs ({', '.join(named)}) "
                        f"-- {', '.join(m['id'] for m in members)}")
        continue
    slug = votes.pop()
    if slug is None:
        held.append((key, members))
    else:
        assigned[slug].append((key, members))

# a pair whose other half never made it into the catalogue
orphans = [m["id"] for key, ms in list(assigned.items()) for _k, mm in ms for m in mm
           if m.get("pair") and len(scenes[m["pair"]]) == 1]

print(f"{len(clips)} clips, {len(scenes)} scenes\n")
for slug, title, price, _blurb, _pre in PACKS:
    group = assigned.get(slug, [])
    n = sum(len(m) for _k, m in group)
    mins = sum(c["duration"] for _k, m in group for c in m) / 60
    pairs = sum(1 for _k, m in group if len(m) > 1)
    print(f"{title:12s} {n:3d} clips  {len(group):2d} scenes ({pairs} two-performer)  "
          f"{mins:5.1f} min   ${price/100:,.2f}")
hn = sum(len(m) for _k, m in held)
print(f"{'(held)':12s} {hn:3d} clips  {len(held):2d} scenes  "
      f"{sum(c['duration'] for _k, m in held for c in m)/60:5.1f} min")

if problems:
    print("\nSPLIT SCENES, not written:")
    for p in problems:
        print("  " + p)
if orphans:
    print(f"\n{len(orphans)} clip(s) marked as half a pair whose other half is not in the "
          f"catalogue: {', '.join(sorted(orphans))}")

def q(s):
    return "'" + s.replace("'", "''") + "'"

lines = ["-- Seed for the store, generated from the preview catalogue.",
         "-- Scenes are kept whole: no pack holds half a two-performer recording.",
         "-- published stays false everywhere: nothing goes on sale by running this.",
         "-- Prices are per pack. Clips are pack-only (price_cents null) until a per-scene",
         "-- price exists, because selling one half of a conversation is not a product.",
         "begin;"]
for slug, title, price, blurb, _pre in PACKS:
    group = assigned.get(slug, [])
    for _k, members in group:
        for c in members:
            lines.append(
                "insert into public.animations (id, title, duration_s, pair, part, fbx_path, price_cents) "
                f"values ({q(c['id'])}, {q(c['title'])}, {c['duration']}, "
                f"{q(c['pair']) if c.get('pair') else 'null'}, "
                f"{q(c['part']) if c.get('part') else 'null'}, {q(c['id'] + '.fbx')}, null) "
                "on conflict (id) do nothing;")
    lines.append(f"insert into public.packs (slug, title, blurb, price_cents) values "
                 f"({q(slug)}, {q(title)}, {q(blurb)}, {price}) on conflict (slug) do nothing;")
    order = 0
    for _k, members in sorted(group, key=lambda km: km[1][0]["id"]):
        for c in sorted(members, key=lambda x: x.get("part") or ""):
            lines.append("insert into public.pack_items (pack_id, animation_id, sort) select p.id, "
                         f"{q(c['id'])}, {order} from public.packs p where p.slug = {q(slug)} "
                         "on conflict do nothing;")
            order += 1
lines.append("commit;")
path = os.path.join(OUT_DIR, "store_seed.sql")
open(path, "w", encoding="utf-8").write("\n".join(lines) + "\n")
print(f"\nwritten {path}  ({len(lines)} statements)")
