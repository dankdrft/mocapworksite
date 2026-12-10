// The product pages: the motion itself, playing, instead of a link to it.
//
// A scene page shows its own scene. A pack page shows one scene at a time and lets you step
// through the rest without leaving. Where a recording has two performers both are on the floor
// together, which is the whole point of the thing being sold and cannot be shown in a list.
import { loadMotion } from './engine.js';
import { loadMannequin } from './loaders.js';
import { Stage } from './stage.js';

const host = document.getElementById('scene-stage');
const BASE = new URL('./motions/', import.meta.url);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

const motions = new Map();
function motion(file) {
  if (!motions.has(file)) motions.set(file, loadMotion(new URL(file, BASE)));
  return motions.get(file);
}

function say(text) {
  const note = document.getElementById('stage-note');
  if (note) note.textContent = text;
}

async function start() {
  let catalogue;
  try {
    catalogue = await fetch(new URL('index.json', BASE), { cache: 'no-cache' }).then((r) => r.json());
  } catch {
    // The page is still worth reading without the viewer; it must not look broken.
    host.remove();
    return;
  }
  const byId = new Map(catalogue.map((e) => [e.id, e]));

  const stage = new Stage(host, { transparent: true, controls: true, maxPixelRatio: 1.75 });
  stage.rim.color.set(0xa3e635);          // the lime edge the rest of the site uses
  stage.rim.intensity = 2.6;
  stage.grid.material.opacity = 0.45;
  // Drag to orbit, but the wheel belongs to the page. A product page that zooms the model
  // when someone tries to read the next paragraph is a page people leave.
  stage.controls.enableZoom = false;
  stage.setCharacter(await loadMannequin());

  const wide = matchMedia('(min-width: 760px)');
  const layout = () => stage.frame(wide.matches
    ? { distance: 4.2, height: 1.22, yaw: 0.5, focusHeight: 0.95, fov: 30 }
    : { distance: 5.0, height: 1.3, yaw: 0.45, focusHeight: 0.9, fov: 32 });

  let token = 0;
  async function play(ids, title) {
    const mine = ++token;
    const entries = ids.map((id) => byId.get(id)).filter(Boolean);
    if (!entries.length) return;
    say('Loading…');
    const first = await motion(entries[0].file);
    if (mine !== token) return;
    stage.setPartner(null);
    stage.setMotion(first);
    if (entries[1]) {
      const [rt, second] = await Promise.all([loadMannequin(), motion(entries[1].file)]);
      if (mine !== token) return;
      stage.setSpread(0);                 // they stood where they stood
      stage.setPartner(rt, second);
    }
    stage.player.playing = !still;
    if (still) stage.player.seek(Math.min(2, first.duration));
    stage.update(0);
    stage.snapCamera();
    layout();
    say(entries.length > 1
      ? `${title} — both performers, as they were captured. Drag to look around.`
      : `${title} — drag to look around.`);
  }

  // A pack page carries a row per scene; a scene page carries only itself.
  const rows = [...document.querySelectorAll('[data-clips]')];
  const own = (host.dataset.clips || '').split(/\s+/).filter(Boolean);

  function mark(row) {
    for (const r of rows) {
      r.classList.toggle('on', r === row);
      r.classList.remove('paused');
      if (r.parentElement) r.parentElement.classList.toggle('playing', r === row);
    }
  }

  for (const row of rows) {
    row.addEventListener('click', (e) => {
      e.preventDefault();
      // Clicking the one already playing pauses it, and clicking again resumes. Without this
      // the control is a dead button on whichever row you are actually watching.
      if (row.classList.contains('on')) {
        const paused = stage.player.playing;
        stage.player.playing = !paused;
        row.classList.toggle('paused', paused);
        return;
      }
      mark(row);
      play(row.dataset.clips.split(/\s+/), row.dataset.title || '');
      host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  if (own.length) {
    await play(own, host.dataset.title || '');
  } else if (rows.length) {
    mark(rows[0]);
    await play(rows[0].dataset.clips.split(/\s+/), rows[0].dataset.title || '');
  }
  wide.addEventListener('change', layout);
  window.addEventListener('resize', layout);
}

if (host) start();
