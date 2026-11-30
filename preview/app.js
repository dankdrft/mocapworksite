// The preview page: pick an animation, load a character, watch it play.
// There is no way to save an animation from here, by design.
import * as THREE from 'three';
import { BODY, FINGER_JOINTS, JOINTS, JOINT_LABELS, Retargeter, listBones, loadMotion } from './engine.js';
import { loadMannequin, parseGltf, prepareFbx, shrinkTextures, tidy } from './loaders.js';
import { Stage } from './stage.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const BLANK ='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const stage = new Stage($('stage'));
const player = stage.player;
const motions = new Map();          // id -> decoded motion
let catalogue = [];
let currentId = null;
let inPlace = false;

// ---------------------------------------------------------------------------
// animations
// ---------------------------------------------------------------------------
/**
 * The page is running a script older than the files it is being served, which
 * happens for a few minutes after a release while a browser still holds the
 * old one. Fetch the page again under a URL it cannot have cached, which pulls
 * the current script with it. Once only: if the fresh copy says the same thing
 * the fault is not the cache, and the visitor should see the message instead
 * of a page that reloads for ever.
 */
function refreshStaleCode() {
  const KEY = 'mocapwork-refreshed';
  try {
    if (sessionStorage.getItem(KEY)) return false;
    sessionStorage.setItem(KEY, '1');
  } catch { return false; }            // private window: let the message show
  const url = new URL(location.href);
  url.searchParams.set('fresh', Date.now().toString(36));
  location.replace(url.toString());
  return true;
}

async function getMotion(entry) {
  if (!motions.has(entry.id)) motions.set(entry.id, await loadMotion(new URL(`./motions/${entry.file}`, import.meta.url)));
  return motions.get(entry.id);
}

async function choose(id) {
  const entry = catalogue.find((e) => e.id === id);
  if (!entry) return;
  currentId = id;
  for (const b of $('motions').children) b.classList.toggle('on', b.dataset.id === id);
  try {
    const m = await getMotion(entry);
    if (currentId !== id) return;                     // another was picked while this one loaded
    stage.setMotion(m);
    // something played, so whatever was stale no longer is: arm the refresh
    // again in case the site is released a second time while this tab is open
    try { sessionStorage.removeItem('mocapwork-refreshed'); } catch { /* fine */ }
    player.playing = true;
    // Two takes of one recording: the button only means something here, and
    // starts off, because one performer is what most people came to look at.
    const mate = entry.pair && catalogue.find((o) => o.id !== id && o.pair === entry.pair);
    $('both').hidden = !mate;
    $('both').classList.remove('on');
    $('both').textContent = 'Both';
    paintGap();
    paintTransport();
  } catch (e) {
    if (e.staleCode && refreshStaleCode()) return;
    say(e.message, true);
  }
}

/**
 * Say how far apart the two are standing, and whether that is the truth.
 *
 * The point of showing both is where they really were, so sliding them apart
 * has to look like a choice rather than the default: the label turns green and
 * becomes a button that puts them back.
 */
function paintGap() {
  const wrap = $('gapwrap'), label = $('gapval');
  const s = stage.spacing();
  wrap.hidden = !s;
  $('resetplace').hidden = !stage.moved;
  if (!s) return;
  const slid = s.added > 0.001;
  label.classList.toggle('moved', slid || s.moved);
  label.textContent = s.moved ? `${s.now.toFixed(2)} m apart` : slid ? `+${s.added.toFixed(2)} m` : 'True spacing';
  label.title = slid || s.moved
    ? `They really stood ${s.truth.toFixed(2)} m apart. Click to put them back.`
    : `They stood ${s.truth.toFixed(2)} m apart`;
}

/** Put the other performer from this recording on the stage, or take them off. */
async function toggleBoth() {
  const btn = $('both');
  if (stage.partner) {
    stage.setPartner(null);
    btn.classList.remove('on');
    btn.textContent = 'Both';
    paintGap();
    return;
  }
  const entry = catalogue.find((e) => e.id === currentId);
  const mate = entry && entry.pair && catalogue.find((o) => o.id !== entry.id && o.pair === entry.pair);
  if (!mate) return;
  const was = btn.textContent;
  btn.textContent = 'Loading';
  btn.disabled = true;
  try {
    const [motion, rt] = await Promise.all([getMotion(mate), loadMannequin()]);
    if (currentId !== entry.id) return;               // they moved on while it loaded
    stage.setSpread(0);                               // a new pairing starts true
    $('gap').value = '0';
    stage.setPartner(rt, motion);
    btn.classList.add('on');
    btn.textContent = 'Both';
    paintGap();
  } catch (e) {
    btn.textContent = was;
    say(`Could not load the other performer: ${e.message}`, true);
  } finally {
    btn.disabled = false;
  }
}

function formatClock(t) {
  const s = Math.max(0, t);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

async function loadCatalogue() {
  // The list itself is asked for afresh every time. It is small, the server
  // answers "not changed" when it has not, and without this a visitor keeps
  // whatever list they were served for ten minutes after it is rebuilt.
  const res = await fetch(new URL('./motions/index.json', import.meta.url), { cache: 'no-cache' });
  catalogue = await res.json();
  const list = $('motions');
  list.textContent = '';
  // two takes marked with the same `pair` were shot at once, one performer in
  // each file, so they are tied together in the list rather than left to look
  // like two animations that happen to share a name
  const together = new Map();
  for (const e of catalogue) {
    if (e.pair) together.set(e.pair, (together.get(e.pair) || 0) + 1);
  }
  catalogue.forEach((e, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'motion';
    b.dataset.id = e.id;
    if (e.pair && together.get(e.pair) > 1) {
      b.classList.add('pair');
      // only draw the tie where the other half really is next door, so a list
      // that puts them apart does not join two unrelated rows instead
      const above = catalogue[i - 1] && catalogue[i - 1].pair === e.pair;
      const below = catalogue[i + 1] && catalogue[i + 1].pair === e.pair;
      if (above) b.classList.add('under');
      if (below) b.classList.add('over');
      const mate = catalogue.find((o) => o !== e && o.pair === e.pair);
      b.title = mate ? `Shot as a pair with ${mate.title || mate.name}` : '';
    }
    const name = document.createElement('span');
    name.textContent = e.title || e.name;
    const len = document.createElement('span');
    len.className = 'len';
    len.textContent = formatClock(e.duration);
    b.append(name, len);
    b.addEventListener('click', () => choose(e.id));
    list.append(b);
  });
  if (catalogue.length) await choose(params.get('motion') || catalogue[0].id);
}

// ---------------------------------------------------------------------------
// transport
// ---------------------------------------------------------------------------
function paintTransport() {
  $('play').textContent = player.playing ? 'Pause' : 'Play';
  $('play').classList.toggle('on', player.playing);
}

stage.onFrame = () => {
  const d = player.duration;
  const f = d > 0 ? player.time / d : 0;
  $('fill').style.width = `${f * 100}%`;
  $('handle').style.left = `${f * 100}%`;
  $('clock').textContent = `${formatClock(player.time)} / ${formatClock(d)}`;
  if ($('play').classList.contains('on') !== player.playing) paintTransport();
  // while a performer is being dragged, and once when that changes anything
  if ((stage.gizmo && stage.gizmo.dragging) || $('resetplace').hidden === stage.moved) paintGap();
};

function togglePlay() {
  if (!player.playing && player.time >= player.duration - 1e-3) player.seek(0);
  player.playing = !player.playing;
  paintTransport();
}
$('play').addEventListener('click', togglePlay);

{
  const scrub = $('scrub');
  let wasPlaying = false;
  const seekTo = (e) => {
    const r = scrub.getBoundingClientRect();
    player.seek(Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * player.duration);
  };
  scrub.addEventListener('pointerdown', (e) => {
    scrub.setPointerCapture(e.pointerId);
    wasPlaying = player.playing;
    player.playing = false;
    scrub.classList.add('drag');
    seekTo(e);
  });
  scrub.addEventListener('pointermove', (e) => { if (scrub.hasPointerCapture(e.pointerId)) seekTo(e); });
  const release = (e) => {
    if (!scrub.hasPointerCapture(e.pointerId)) return;
    scrub.releasePointerCapture(e.pointerId);
    scrub.classList.remove('drag');
    player.playing = wasPlaying;
    paintTransport();
  };
  scrub.addEventListener('pointerup', release);
  scrub.addEventListener('pointercancel', release);
}

for (const b of document.querySelectorAll('[data-speed]')) {
  b.addEventListener('click', () => {
    player.speed = Number(b.dataset.speed);
    for (const o of document.querySelectorAll('[data-speed]')) o.classList.toggle('on', o === b);
  });
}
const toggle = (id, fn) => $(id).addEventListener('click', () => fn($(id).classList.toggle('on')));
// Holding them on the spot shrinks the take to the ground they stand on, so
// the shot that held a walk is now a shot of two specks.
toggle('inplace', (on) => { inPlace = on; for (const a of stage.actors) a.rt.inPlace = on; stage.reframe(); });
toggle('bones', (on) => { stage.showBones = on; });
toggle('loop', (on) => { player.loop = on; });
// The camera stays where it is put, so the scene can be orbited rather than
// the performer. Turn this on to have it keep up with someone walking away.
toggle('follow', (on) => { stage.follow = on; if (on) stage.snapCamera(); });

// ---------------------------------------------------------------------------
// moving the performers about
// ---------------------------------------------------------------------------
for (const [id, mode] of [['movemode', 'translate'], ['turnmode', 'rotate']]) {
  $(id).addEventListener('click', () => {
    stage.setGizmoMode(mode);
    $('movemode').classList.toggle('on', mode === 'translate');
    $('turnmode').classList.toggle('on', mode === 'rotate');
  });
}
$('resetplace').addEventListener('click', () => {
  $('gap').value = '0';
  stage.setSpread(0);
  stage.resetPlacement();
  paintGap();
});
stage.onSelect = () => paintGap();

window.addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  if (e.code === 'Escape') stage.select(null);
  // F frames whoever is selected, or the whole take when no one is
  if (e.code === 'KeyF') { e.preventDefault(); if (stage.selected) stage.snapCamera(); else stage.frameAll(); }
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
    e.preventDefault();
    const step = (e.shiftKey ? 1 : 0.05) * (e.code === 'ArrowLeft' ? -1 : 1);
    player.playing = false;
    player.seek(player.time + step);
    paintTransport();
  }
});

// ---------------------------------------------------------------------------
// characters
// ---------------------------------------------------------------------------
function say(text, bad = false) {
  $('status').textContent = text;
  $('status').classList.toggle('bad', bad);
}

/** Ask before opening something heavy. Resolves true to go on, false to stop. */
function confirmHeavy(text) {
  return new Promise((resolve) => {
    const box = $('ask');
    $('ask-text').textContent = text;
    box.hidden = false;
    const done = (yes) => { box.hidden = true; $('ask-yes').onclick = null; $('ask-no').onclick = null; resolve(yes); };
    $('ask-yes').onclick = () => done(true);
    $('ask-no').onclick = () => done(false);
  });
}

async function parseCharacter(files) {
  const list = [...files];
  const main = list.find((f) => /\.(glb|gltf|vrm|fbx)$/i.test(f.name));
  if (!main) throw new Error('That is not a character file this page can open. Use FBX, GLB, glTF or VRM.');
  const urls = new Map(list.map((f) => [f.name.toLowerCase(), URL.createObjectURL(f)]));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (/^(blob:|data:)/.test(url)) return url;
    const base = decodeURIComponent(url.split(/[\\/]/).pop().split('?')[0]).toLowerCase();
    if (urls.has(base)) return urls.get(base);
    // a texture the visitor did not include: show the model without it rather than fail
    return /\.(png|jpe?g|tga|bmp|gif|webp|tiff?|dds|psd|exr)$/.test(base) ? BLANK : url;
  });
  // resolves once every texture the file asked for has arrived or failed
  let pending = false;
  const settled = new Promise((resolve) => {
    manager.onStart = () => { pending = true; };
    manager.onLoad = resolve;
    setTimeout(resolve, 90000);
  });
  const mb = Math.round(main.size / 1048576);
  // Give the browser a frame to show the message before the long work starts.
  // A background tab draws no frames at all, so take a short wait instead of
  // one: otherwise a visitor who looks away mid-load comes back to a page that
  // has got no further than "Building the character".
  const paint = () => new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); setTimeout(r, 150); });
  const notes = [];
  const fit = async (object) => {
    const n = await shrinkTextures(object, { onProgress: (i, of) => say(`Fitting textures: ${i} of ${of}…`) });
    if (n) notes.push(`${n} large textures were reduced`);
    return tidy(object);
  };
  try {
    if (main.size > 1900 * 1048576) {
      throw new Error(`This file is ${(main.size / 1073741824).toFixed(1)} GB, which is more than a browser can open. Export it without embedded textures, or with smaller ones.`);
    }
    if (main.size > 250 * 1048576 && !(await confirmHeavy(`This file is ${mb} MB. Files this size can run the browser out of memory. Smaller textures (2K or less) and no subdivision make it much lighter.`))) {
      throw new Error('Not opened.');
    }
    say(`Reading ${main.name} (${mb} MB)…`);
    const buffer = await main.arrayBuffer();
    if (/\.fbx$/i.test(main.name)) {
      const info = prepareFbx(buffer);
      if (!info.binary && main.size > 80 * 1048576) {
        throw new Error(`This is a text (ASCII) FBX of ${mb} MB. A browser cannot open one that large. Export it as a binary FBX.`);
      }
      if (info.binary && info.version < 7000) {
        throw new Error('This FBX uses a format from before 2011, which cannot be opened here. Export it as FBX 2014 or newer.');
      }
      if (info.morphs) notes.push('facial morphs are left out of the preview');
      say('Building the character. The page may pause for a moment…');
      await paint();
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      const object = new FBXLoader(manager).parse(buffer, '');
      if (pending) await settled;
      return { object: await fit(object), name: main.name, notes };
    }
    say('Building the character…');
    await paint();
    return { object: await fit(await parseGltf(buffer, manager)), name: main.name, notes };
  } finally {
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 60000);
  }
}

const HOUSE = 'Mannequin';
let mannequin = null;        // the house character, kept so going back to it is instant

function show(rt, label) {
  rt.inPlace = inPlace;
  stage.setCharacter(rt);
  $('charname').textContent = label;
  fillMapping(rt);
  reportMatch(rt);
  $('standin').hidden = label === HOUSE;
}

function useCharacter(object, label) {
  show(new Retargeter(object), label);          // throws if this is not a humanoid
}

/** The character shown until a visitor loads their own. */
async function useMannequin() {
  if (!mannequin) {
    say('Loading…');
    mannequin = await loadMannequin();
  }
  show(mannequin, HOUSE);
}

function reportMatch(rt) {
  const n = BODY.filter((j) => rt.map[j]).length;
  const f = FINGER_JOINTS.filter((j) => rt.map[j]).length;
  const fingers = f ? `${f} of ${FINGER_JOINTS.length} finger joints` : 'no finger bones found, so the hands stay as they are';
  if (rt.missing.length) {
    say(`${n} of ${BODY.length} body joints matched, ${fingers}. Not found: ${rt.missing.map((j) => JOINT_LABELS[j].toLowerCase()).join(', ')}. Pick them under Bone matching.`, true);
  } else {
    say(`${n} of ${BODY.length} body joints matched, ${fingers}.`);
  }
}

function fillMapping(rt) {
  const bones = listBones(rt.character);
  const table = $('mapping');
  const fingerTable = $('fingermap');
  table.textContent = '';
  fingerTable.textContent = '';
  for (const j of JOINTS) {
    const row = document.createElement('label');
    row.className = 'maprow';
    const name = document.createElement('span');
    name.textContent = JOINT_LABELS[j];
    const sel = document.createElement('select');
    sel.dataset.joint = j;
    sel.add(new Option('not used', ''));
    bones.forEach((b, i) => sel.add(new Option(b.name || `bone ${i}`, String(i))));
    sel.value = rt.map[j] ? String(bones.indexOf(rt.map[j])) : '';
    sel.classList.toggle('empty', !rt.map[j]);
    sel.addEventListener('change', () => {
      const map = {};
      for (const s of document.querySelectorAll('.maprow select')) if (s.value !== '') map[s.dataset.joint] = bones[Number(s.value)];
      try {
        rt.setMap(map);
        stage.lines.setMap(rt.map);
        reportMatch(rt);
      } catch (e) {
        say(e.message, true);
      }
      sel.classList.toggle('empty', sel.value === '');
    });
    row.append(name, sel);
    (BODY.includes(j) ? table : fingerTable).append(row);
  }
}

async function openFiles(files) {
  if (!files || !files.length) return;
  say('Opening your character…');
  try {
    const { object, name, notes } = await parseCharacter(files);
    useCharacter(object, name);
    if (notes && notes.length) $('status').textContent += ` Note: ${notes.join('; ')}.`;
  } catch (e) {
    console.error(e);
    say(e.message || 'That file could not be opened.', true);
  }
}

{
  const drop = $('drop');
  $('file').addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
  $('choose').addEventListener('click', () => $('file').click());
  $('standin').addEventListener('click', () => useMannequin().catch((e) => say(e.message, true)));
  const over = (on) => (e) => { e.preventDefault(); drop.classList.toggle('over', on); };
  for (const target of [drop, $('stage')]) {
    target.addEventListener('dragenter', over(true));
    target.addEventListener('dragover', over(true));
    target.addEventListener('dragleave', over(false));
    target.addEventListener('drop', (e) => { over(false)(e); openFiles(e.dataTransfer.files); });
  }
  // a file dropped anywhere else must not replace the page
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
}

// ---------------------------------------------------------------------------
// start
// ---------------------------------------------------------------------------
if (params.get('rig')) {
  // for testing: one of the engine's block-figure test skeletons instead of the mannequin
  import('./figure.js').then(({ makeFigure }) => useCharacter(makeFigure({
    scheme: params.get('rig'), pose: params.get('pose') || 't', axes: params.get('axes') || 'random',
    model: params.get('model') || undefined,
    proportions: { legs: Number(params.get('legs')) || 1, arms: Number(params.get('arms')) || 1 },
  }), `Test rig: ${params.get('rig')}`)).catch((e) => say(e.message, true));
} else {
  useMannequin().catch((e) => say(e.message, true));
}
$('both').addEventListener('click', toggleBoth);
$('gap').addEventListener('input', (e) => { stage.setSpread(parseFloat(e.target.value)); paintGap(); });
$('gapval').addEventListener('click', () => {
  if (!stage.spacing() || !stage.spread) return;      // already true, nothing to undo
  $('gap').value = '0';
  stage.setSpread(0);
  paintGap();
});
if (params.has('bones')) $('bones').click();
if (params.has('inplace')) $('inplace').click();

window.__preview = {
  stage,
  /** Run the engine checks on every loaded animation. */
  async selfTest() {
    const { selfTest } = await import('./selftest.js');
    const all = await Promise.all(catalogue.map(getMotion));
    return selfTest(all);
  },
  /** For testing: compare a preview with the FBX take it was exported from. */
  async sourceCheck(fbxUrl, id) {
    const { sourceCheck } = await import('./selftest.js');
    const motion = /\.json$/.test(id) ? await loadMotion(id) : await getMotion(catalogue.find((e) => e.id === id));
    return sourceCheck(fbxUrl, motion);
  },
  /** For testing: open a character from a URL on this server. */
  async openUrl(url) {
    const blob = await (await fetch(url)).blob();
    await openFiles([new File([blob], url.split('/').pop())]);
  },
};

loadCatalogue().then(async () => {
  if (params.has('selftest')) {
    const report = await window.__preview.selfTest();
    const pre = $('selftest');
    pre.hidden = false;
    pre.textContent = `SELF TEST ${report.ok ? 'PASSED' : 'FAILED'}\n${JSON.stringify(report.results, null, 1)}`;
  }
  if (params.get('char')) await window.__preview.openUrl(params.get('char'));
}).catch((e) => say(`Could not load the animation list: ${e.message}`, true));
