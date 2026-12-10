"""Write the site's product pages, sitemap and robots.txt.

    python tools/build_pages.py

Until now mocapwork.com had exactly one page a search engine could read. The catalogue lives in
a JSON file the viewer fetches, which is right for the viewer and invisible to Google, so 61
scenes and four packs had no address of their own. This gives each one a real URL with a real
title, the text that describes it, and Product markup so a result can carry a price.

Generated files are overwritten every run and are safe to delete; nothing is hand-edited here.
"""
import html
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scenes import SITE, load  # noqa: E402

BASE = "https://mocapwork.com"
BRAND = "MocapWork"


#: three is loaded the same way and from the same version as the home page, so a visitor who
#: has seen the hero already has it cached by the time a product page needs it.
STAGE_HEAD = """
  <script type="importmap">
  { "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"
  } }
  </script>"""
STAGE_TAIL = '\n  <script type="module" src="/preview/scene.js"></script>'


def stage(clips="", title=""):
    """The panel the motion plays in. Without JavaScript it is simply not there."""
    attrs = ""
    if clips:
        attrs = f' data-clips="{esc(clips)}" data-title="{esc(title)}"'
    return (f'    <div class="stage-panel" id="scene-stage"{attrs}></div>\n'
            '    <p class="stage-note mono" id="stage-note">Loading the capture\u2026</p>\n')


def esc(s):
    return html.escape(str(s), quote=True)


def money(cents):
    return f"{cents / 100:,.2f}"


def page(title, description, path, body, ld=None, extra_head="", scripts="", body_attrs=""):
    """One page. path is the URL path, e.g. /packs/gallery/."""
    url = BASE + path
    blocks = ""
    if ld:
        blocks = ('\n  <script type="application/ld+json">'
                  + json.dumps(ld, indent=2) + "</script>")
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{esc(title)}</title>
  <meta name="description" content="{esc(description)}" />
  <link rel="canonical" href="{esc(url)}" />
  <meta property="og:title" content="{esc(title)}" />
  <meta property="og:description" content="{esc(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="{esc(url)}" />
  <meta property="og:site_name" content="{BRAND}" />
  <meta name="twitter:card" content="summary" />
  <meta name="theme-color" content="#0B0B0B" />
  <link rel="stylesheet" href="/assets/site.css" />{extra_head}{blocks}
</head>
<body class="doc"{body_attrs}>
  <header class="doc-top"><a href="/">{BRAND}</a></header>
  <main class="doc-main">
{body}
  </main>
  <footer class="doc-foot"><a href="/">Back to {BRAND}</a></footer>{scripts}
</body>
</html>
"""


def write(path_rel, text):
    full = os.path.join(SITE, path_rel.strip("/"), "index.html")
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as fh:
        fh.write(text)
    return path_rel


def scene_body(scene, pack):
    both = scene["performers"] > 1
    rows = "".join(
        f'      <li><span class="mono">{esc(c["id"])}</span> {esc(c["title"])} '
        f'<span class="mono">{c["duration"]:.1f}s</span></li>\n' for c in scene["clips"])
    note = ("<p><strong>Two performers, captured together.</strong> Both halves of the "
            "recording are included, exported one file each and synced to the frame. They are "
            "not two takes edited to look like a scene.</p>" if both else
            "<p>A single performer.</p>")
    clips = " ".join(c["id"] for c in scene["clips"])
    return f"""    <article>
      <p class="eyebrow mono">{esc(pack["title"])} pack</p>
      <h1>{esc(scene["title"])}</h1>
{stage(clips, scene["title"])}
      {note}
      <p>{scene["performers"]} file{"s" if both else ""}, {scene["seconds"]:.1f} seconds in
         all. FBX, cleaned with Bonsai, with the cleaning report for every take.</p>
      <p>That is our own capture mannequin, in the suit it was shot in. To watch the same
         scene on <em>your</em> character, open it in the full viewer and drop in any rigged
         humanoid you have &mdash; FBX, GLB, glTF or VRM.</p>
      <p><a class="btn btn-solid" href="/preview/?motion={esc(scene["watch_id"])}">Open in the
         full viewer</a></p>
      <h2>What is in it</h2>
      <ul>
{rows}      </ul>
      <p>Sold as part of the <a href="/packs/{esc(pack["slug"])}/">{esc(pack["title"])}</a>
         pack, ${money(pack["price_cents"])}.</p>
    </article>
"""


def pack_body(pack):
    scenes = sorted(pack["scenes"], key=lambda s: s["title"])
    clips = sum(len(s["clips"]) for s in scenes)
    secs = sum(s["seconds"] for s in scenes)
    pairs = sum(1 for s in scenes if s["performers"] > 1)
    rows = "".join(
        f'      <li><button type="button" class="play" data-clips="'
        f'{esc(" ".join(c["id"] for c in s["clips"]))}" data-title="{esc(s["title"])}" '
        f'aria-label="Play {esc(s["title"])}">'
        f'<span class="gl" aria-hidden="true"></span></button>'
        f'<a href="/scenes/{esc(s["slug"])}/">{esc(s["title"])}</a> '
        f'<span class="mono">{s["seconds"]:.1f}s</span>'
        f'{" &middot; two performers" if s["performers"] > 1 else ""}</li>\n' for s in scenes)
    return f"""    <article>
      <p class="eyebrow mono">Pack</p>
      <h1>{esc(pack["title"])}</h1>
      <p>{esc(pack["blurb"])}</p>
{stage()}
      <p>{len(scenes)} scenes, {clips} animations, {secs / 60:.1f} minutes.
         {pairs} of the scenes have two performers captured together.
         ${money(pack["price_cents"])}.</p>
      <h2>Scenes</h2>
      <ul>
{rows}      </ul>
    </article>
"""


def library_body(packs, price_cents):
    """Every scene for sale, in one alphabetical list you can watch and tick.

    Scenes, not single files: the list names both animations inside a two-performer recording
    but puts one checkbox on the pair, because half a conversation is not a thing anyone wants
    to buy and store.sql has a view whose whole job is catching that mistake.
    """
    scenes = sorted((s for p in packs for s in p["scenes"]), key=lambda s: s["title"].lower())
    by_slug = {p["slug"]: p for p in packs}
    rows = []
    for s in scenes:
        # the file names they will actually download, not "A, B", which says nothing
        inside = ", ".join(c["id"] for c in s["clips"])
        pack = by_slug[s["pack"]]
        rows.append(
            f'      <li>'
            f'<button type="button" class="play" data-clips="'
            f'{esc(" ".join(c["id"] for c in s["clips"]))}" data-title="{esc(s["title"])}" '
            f'aria-label="Play {esc(s["title"])}"><span class="gl" aria-hidden="true"></span></button>'
            f'<label class="pick"><input type="checkbox" value="{esc(s["slug"])}" '
            f'aria-label="Add {esc(s["title"])} to the basket" /><span></span></label>'
            f'<a href="/scenes/{esc(s["slug"])}/">{esc(s["title"])}</a> '
            f'<span class="mono">{s["seconds"]:.1f}s</span> '
            f'<span class="mono quiet">{esc(pack["title"])}</span>'
            f'{" &middot; two performers" if s["performers"] > 1 else ""}'
            f'<span class="inside">{esc(inside)}</span>'
            f'</li>\n')
    total_clips = sum(len(s["clips"]) for s in scenes)
    mins = sum(s["seconds"] for s in scenes) / 60
    pairs = sum(1 for s in scenes if s["performers"] > 1)
    return f"""    <article>
      <p class="eyebrow mono">Library</p>
      <h1>Every scene we sell</h1>
      <p>{len(scenes)} scenes, {total_clips} animations, {mins:.0f} minutes. {pairs} of them
         have two performers captured together, and both halves come with the scene.</p>
{stage()}
      <p>Press play on any row to watch it here, then tick it. A scene on its own is
         ${price_cents / 100:,.2f}; the packs work out cheaper if you want the set.</p>
      <h2>In alphabetical order</h2>
      <ul class="library">
{"".join(rows)}      </ul>
    </article>
    <div class="cart-bar" id="cart-bar" hidden>
      <span class="mono" id="cart-count">0 scenes</span>
      <span class="mono total" id="cart-total">$0.00</span>
      <button type="button" class="btn" id="cart-clear">Clear</button>
      <span class="mono quiet">Checkout is not live yet &mdash; this list is kept in your
        browser.</span>
    </div>
"""


def main():
    packs, held, problems = load()
    if problems:
        for s in problems:
            print("SPLIT SCENE, skipped:", s["title"], s.get("packs_claimed"))

    for folder in ("packs", "scenes"):
        shutil.rmtree(os.path.join(SITE, folder), ignore_errors=True)

    urls = ["/"]

    for pack in packs:
        if not pack["scenes"]:
            continue
        clips = sum(len(s["clips"]) for s in pack["scenes"])
        desc = (f"{pack['blurb']} {len(pack['scenes'])} scenes, {clips} FBX animations, "
                f"motion captured on Vicon and cleaned.")
        ld = {"@context": "https://schema.org", "@type": "Product",
              "name": f"{pack['title']} mocap pack", "description": pack["blurb"],
              "brand": {"@type": "Brand", "name": BRAND},
              "url": f"{BASE}/packs/{pack['slug']}/",
              "offers": {"@type": "Offer", "price": f"{pack['price_cents'] / 100:.2f}",
                         "priceCurrency": "USD",
                         "availability": "https://schema.org/PreOrder",
                         "url": f"{BASE}/packs/{pack['slug']}/"}}
        urls.append(write(f"/packs/{pack['slug']}/", page(
            f"{pack['title']} mocap pack — {clips} animations | {BRAND}",
            desc, f"/packs/{pack['slug']}/", pack_body(pack), ld,
            extra_head=STAGE_HEAD, scripts=STAGE_TAIL)))

        for s in pack["scenes"]:
            both = s["performers"] > 1
            sdesc = (f"{s['title']}: "
                     + ("a two-performer mocap scene, both halves included, " if both
                        else "a single-performer mocap clip, ")
                     + f"{s['seconds']:.0f} seconds of FBX animation captured on Vicon and "
                       f"cleaned. Part of the {pack['title']} pack.")
            sld = {"@context": "https://schema.org", "@type": "Product",
                   "name": f"{s['title']} — mocap scene",
                   "description": sdesc,
                   "brand": {"@type": "Brand", "name": BRAND},
                   "url": f"{BASE}/scenes/{s['slug']}/",
                   "isPartOf": {"@type": "Product", "name": f"{pack['title']} mocap pack",
                                "url": f"{BASE}/packs/{pack['slug']}/"},
                   "offers": {"@type": "Offer", "price": f"{pack['price_cents'] / 100:.2f}",
                              "priceCurrency": "USD",
                              "availability": "https://schema.org/PreOrder",
                              "url": f"{BASE}/packs/{pack['slug']}/"}}
            title = (f"{s['title']} — two-performer mocap scene | {BRAND}" if both
                     else f"{s['title']} — mocap animation | {BRAND}")
            urls.append(write(f"/scenes/{s['slug']}/",
                              page(title, sdesc, f"/scenes/{s['slug']}/",
                                   scene_body(s, pack), sld,
                                   extra_head=STAGE_HEAD, scripts=STAGE_TAIL)))

    import json as _json
    spec = _json.load(open(os.path.join(SITE, "tools", "packs.json"), encoding="utf-8"))
    price = int(spec.get("scene_price_cents") or 0)
    urls.append(write("/library/", page(
        "Mocap library \u2014 every scene, alphabetical | " + BRAND,
        "Every motion capture scene MocapWork sells, in one list you can watch in the browser. "
        "Most are two performers captured together, and both halves come with the scene.",
        "/library/", library_body([p for p in packs if p["scenes"]], price),
        extra_head=STAGE_HEAD,
        scripts=STAGE_TAIL + '\n  <script src="/assets/cart.js" defer></script>',
        body_attrs=f' data-scene-price="{price}"')))

    # the hub
    live = [p for p in packs if p["scenes"]]
    rows = "".join(
        f'      <li><a href="/packs/{esc(p["slug"])}/">{esc(p["title"])}</a> &mdash; '
        f'{len(p["scenes"])} scenes, {sum(len(s["clips"]) for s in p["scenes"])} animations, '
        f'${money(p["price_cents"])}</li>\n' for p in live)
    hub = f"""    <article>
      <h1>Mocap packs</h1>
      <p class="mono"><a href="/library/">Or browse every scene, alphabetically &rarr;</a></p>
      <p>Scenes captured on Vicon optical, solved in Shogun and cleaned, sold as packs.
         Most are two performers in the volume at once, so you get both halves of the
         scene rather than one actor pretending.</p>
      <ul>
{rows}      </ul>
    </article>
"""
    urls.append(write("/packs/", page(
        f"Mocap packs — two-performer scenes on Vicon | {BRAND}",
        "Motion capture packs from MocapWork: gallery, dancefloor, security and everyday "
        "scenes, most with two performers captured together, cleaned and delivered as FBX.",
        "/packs/", hub)))

    with open(os.path.join(SITE, "sitemap.xml"), "w", encoding="utf-8") as fh:
        fh.write('<?xml version="1.0" encoding="UTF-8"?>\n'
                 '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')
        for u in urls:
            fh.write(f"  <url><loc>{BASE}{u}</loc></url>\n")
        fh.write("</urlset>\n")

    with open(os.path.join(SITE, "robots.txt"), "w", encoding="utf-8") as fh:
        fh.write("User-agent: *\n"
                 "Allow: /\n"
                 "# the viewer and the staff page carry their own noindex; they are left\n"
                 "# crawlable so that tag can actually be read\n"
                 f"\nSitemap: {BASE}/sitemap.xml\n")

    print(f"{len(urls)} urls: 1 home, 1 hub, {len(live)} packs, "
          f"{sum(len(p['scenes']) for p in live)} scenes")
    print(f"held back and given no page: {len(held)} scenes")
    print("written sitemap.xml and robots.txt")


if __name__ == "__main__":
    main()
