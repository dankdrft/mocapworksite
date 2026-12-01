// The home page hero: the mannequin playing a real capture behind the
// headline, and the small window that changes which one plays.
import { loadMotion } from './engine.js';
import { loadMannequin } from './loaders.js';
import { Stage } from './stage.js';

const host = document.getElementById('hero-stage');
const box = document.getElementById('live');

function clock(t) {
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}

async function start() {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const base = new URL('./motions/', import.meta.url);
  const [all, mannequin] = await Promise.all([
    fetch(new URL('index.json', base), { cache: 'no-cache' }).then((r) => r.json()),
    loadMannequin(),
  ]);
  // The hero plays only the takes named in data-picks, in that order; the first one starts.
  // With no list it falls back to the whole library.
  const picks = (host.dataset.picks || '').split(/\s+/).filter(Boolean);
  const chosen = picks.map((id) => all.find((e) => e.id === id)).filter(Boolean);
  const catalogue = chosen.length ? chosen : all;
  if (!catalogue.length) return;

  const stage = new Stage(host, { transparent: true, controls: false, maxPixelRatio: 1.75 });
  stage.rim.color.set(0xa3e635);           // a lime edge on the black suit
  stage.rim.intensity = 2.8;
  stage.grid.material.opacity = 0.5;
  stage.setCharacter(mannequin);

  // Wide screens: the figure stands left of the headline, large. Narrow: centred in its own panel.
  const wide = matchMedia('(min-width: 861px)');
  const layout = () => {
    if (wide.matches) {
      stage.setShift(window.innerWidth >= 1400 ? 0.27 : 0.25, -0.02);
      stage.frame({ distance: 3.5, height: 1.12, yaw: -0.55, focusHeight: 0.93, fov: 30 });
    } else {
      stage.setShift(0, 0);
      stage.frame({ distance: 4.3, height: 1.25, yaw: -0.4, focusHeight: 0.9, fov: 30 });
    }
  };
  layout();
  wide.addEventListener('change', layout);
  window.addEventListener('resize', layout);

  // the window
  const list = document.getElementById('live-list');
  const now = document.getElementById('live-now');
  const toggle = document.getElementById('live-toggle');
  const roomy = matchMedia('(min-width: 1181px) and (min-height: 760px)');
  const setOpen = (open) => {
    box.classList.toggle('closed', !open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  const loaded = new Map();
  let current = null;
  async function choose(id) {
    const entry = catalogue.find((e) => e.id === id) || catalogue[0];
    current = entry.id;
    for (const b of list.children) b.classList.toggle('on', b.dataset.id === entry.id);
    now.textContent = entry.title || entry.name;
    if (!loaded.has(entry.id)) loaded.set(entry.id, loadMotion(new URL(entry.file, base)));
    const motion = await loaded.get(entry.id);
    if (current !== entry.id) return;              // another was picked while this one loaded
    stage.setMotion(motion);
    stage.player.playing = !still;
    if (still) stage.player.seek(Math.min(2, motion.duration));
  }
  for (const e of catalogue) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'live-item';
    b.dataset.id = e.id;
    const name = document.createElement('span');
    name.textContent = e.title || e.name;
    const len = document.createElement('span');
    len.className = 'len';
    len.textContent = clock(e.duration);
    b.append(name, len);
    b.addEventListener('click', () => {
      choose(e.id);
      if (!roomy.matches) setOpen(false);
    });
    list.append(b);
  }
  toggle.addEventListener('click', () => setOpen(box.classList.contains('closed')));
  setOpen(roomy.matches);

  await choose(catalogue[0].id);
  stage.update(0);
  stage.snapCamera();
  layout();
  host.classList.add('on');
  box.classList.add('on');

  // draw only while the hero is on screen and the tab is in front
  let seen = true;
  const sync = () => stage.setRunning(seen && !document.hidden);
  new IntersectionObserver(([en]) => { seen = en.isIntersecting; sync(); }).observe(host);
  document.addEventListener('visibilitychange', sync);
  window.__hero = stage;
}

if (host && box) {
  start().catch((e) => {
    // no WebGL, or the files did not arrive: the page stands without the figure
    console.warn('The hero animation is unavailable:', e);
  });
}
