// MocapWork live preview engine.
//
// Plays a preview-grade motion file on any humanoid character. A motion file
// holds, for 22 body segments and 30 finger segments, how far each has turned away from a neutral
// T-pose, plus the path of the point between the hip joints in leg
// lengths. This module works out which of the character's bones are
// which, how the character stands at rest, and turns each frame into bone
// rotations for that particular skeleton.
//
// Nothing here can write an animation file: there is no export path.
import * as THREE from 'three';

/** The body. */
export const BODY = [
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
];
/** Three segments per finger, knuckle outwards, and how a finger is named in a bone name. */
const FINGERS = { Thumb: /thumb/, Index: /index|pointer/, Middle: /mid/, Ring: /ring/, Little: /pinky|pinkie|little/ };
export const FINGER_JOINTS = ['left', 'right'].flatMap((side) => Object.keys(FINGERS).flatMap(
  (finger) => [1, 2, 3].map((i) => `${side}${finger}${i}`),
));
/** Every joint a motion can drive: the body, then the fingers. */
export const JOINTS = [...BODY, ...FINGER_JOINTS];
const INDEX = Object.fromEntries(JOINTS.map((j, i) => [j, i]));

export const JOINT_PARENT = {
  spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest', head: 'neck',
  leftShoulder: 'upperChest', leftUpperArm: 'leftShoulder', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
  rightShoulder: 'upperChest', rightUpperArm: 'rightShoulder', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
  leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg', leftToes: 'leftFoot',
  rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg', rightToes: 'rightFoot',
};
for (const j of FINGER_JOINTS) {
  const n = Number(j.slice(-1));
  JOINT_PARENT[j] = n === 1 ? `${j.startsWith('left') ? 'left' : 'right'}Hand` : j.slice(0, -1) + (n - 1);
}

export const JOINT_LABELS = {
  hips: 'Hips', spine: 'Spine', chest: 'Chest', upperChest: 'Upper chest', neck: 'Neck', head: 'Head',
  leftShoulder: 'Left collar', leftUpperArm: 'Left upper arm', leftLowerArm: 'Left forearm', leftHand: 'Left hand',
  rightShoulder: 'Right collar', rightUpperArm: 'Right upper arm', rightLowerArm: 'Right forearm', rightHand: 'Right hand',
  leftUpperLeg: 'Left thigh', leftLowerLeg: 'Left shin', leftFoot: 'Left foot', leftToes: 'Left toes',
  rightUpperLeg: 'Right thigh', rightLowerLeg: 'Right shin', rightFoot: 'Right foot', rightToes: 'Right toes',
};
for (const j of FINGER_JOINTS) {
  const [, side, finger, n] = /^(left|right)([A-Z][a-z]+)(\d)$/.exec(j);
  JOINT_LABELS[j] = `${side === 'left' ? 'Left' : 'Right'} ${finger.toLowerCase()} ${n}`;
}

/** Joints a character needs for the preview to look right. The rest are optional. */
export const REQUIRED = [
  'hips', 'head',
  'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
];

// Limbs are straightened to these directions to define the neutral pose
// (character facing +Z, Y up, its left towards +X). Trunk, head and feet are
// taken as they stand in the character's own rest pose.
export const ALIGN = {
  leftUpperArm: [1, 0, 0], leftLowerArm: [1, 0, 0],
  rightUpperArm: [-1, 0, 0], rightLowerArm: [-1, 0, 0],
  leftUpperLeg: [0, -1, 0], leftLowerLeg: [0, -1, 0],
  rightUpperLeg: [0, -1, 0], rightLowerLeg: [0, -1, 0],
};
export const CHILD = {
  leftUpperArm: 'leftLowerArm', leftLowerArm: 'leftHand',
  rightUpperArm: 'rightLowerArm', rightLowerArm: 'rightHand',
  leftUpperLeg: 'leftLowerLeg', leftLowerLeg: 'leftFoot',
  rightUpperLeg: 'rightLowerLeg', rightLowerLeg: 'rightFoot',
};
// The hand points at its middle knuckle, each finger segment at the next one.
for (const side of ['left', 'right']) {
  CHILD[`${side}Hand`] = `${side}Middle1`;
  for (const finger of Object.keys(FINGERS)) {
    CHILD[`${side}${finger}1`] = `${side}${finger}2`;
    CHILD[`${side}${finger}2`] = `${side}${finger}3`;
  }
}
/** The last segment of a finger: it points at whatever bone the rig puts at the tip. */
const TIPPED = new Set(FINGER_JOINTS.filter((j) => j.endsWith('3')));
// What a joint is straightened along with when it cannot be measured on its
// own: a hand follows its forearm, so an A-pose character's hands do not stay
// angled down once its arms are level, and a finger segment follows the one
// before it. That last part matters for Character Creator and iClone, which
// end every finger with a bone sitting exactly on top of its parent: with
// nowhere for the segment to point, the fingertip would otherwise be left
// following the forearm and keep whatever bend the rig modelled into it.
const FOLLOW = { leftHand: 'leftLowerArm', rightHand: 'rightLowerArm' };
for (const j of FINGER_JOINTS) {
  const side = j.startsWith('left') ? 'left' : 'right';
  FOLLOW[j] = j.endsWith('1') ? `${side}Hand` : j.slice(0, -1) + (+j.slice(-1) - 1);
}

// ---------------------------------------------------------------------------
// motion files
// ---------------------------------------------------------------------------
function int16(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return new Int16Array(u8.buffer);
}

/**
 * Preview formats this engine can read, oldest first; the last is what the
 * exporter writes today. Keeping the older ones readable matters: a browser
 * holding yesterday's files and today's script should play them, not refuse.
 * Drop a version from here only when a file of it can no longer be understood.
 */
export const READS = [4, 5];

export function decodeMotion(json) {
  if (!json || json.format !== 'mocapwork-preview') throw new Error('Not a MocapWork preview file.');
  if (!READS.includes(json.version)) {
    // Which way round it is matters. A file older than this engine is a file
    // that wants exporting again. A file NEWER than this engine means the page
    // is running stale code: the site has been rebuilt and the browser is
    // still holding the script it had, which is a thing that happens to every
    // visitor for a few minutes after a release and is not their problem to
    // solve. The caller is told which, and can go and get the new code.
    const newest = READS[READS.length - 1];
    const stale = json.version > newest;
    const e = new Error(stale
      ? 'This page is running an old copy of the viewer. Refreshing will fix it.'
      : 'This preview file is from an older exporter. Export it again.');
    e.staleCode = stale;
    throw e;
  }
  // a file lists the joints it carries; one made before fingers were added still plays
  const names = json.joints || BODY;
  const col = JOINTS.map((j) => names.indexOf(j));
  return {
    name: json.name, fps: json.fps, frames: json.frames, duration: json.duration,
    width: names.length, col,
    // where each segment points in the neutral pose, straight from the skeleton
    // the motion was captured on, so every character is matched to the same hand
    rest: Object.fromEntries(JOINTS.map((j, k) => [j, col[k] >= 0 && json.rest ? json.rest[col[k]] : null]).filter((e) => e[1])),
    present: JOINTS.map((j, k) => col[k] >= 0 && (!json.present || !!json.present[col[k]])),
    posScale: json.posScale, rot: int16(json.rot), pos: int16(json.pos),
    // where this performer stood and which way they faced on the stage, which
    // is what lets the other half of a recording be put beside them
    stance: json.stance || null,          // version 4 files carry none; the pair then stands aside
  };
}

export async function loadMotion(url) {
  // asked for afresh, like the list: the host caches these for ten minutes and
  // a file half a release behind its script is what causes the trouble above
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status}).`);
  return decodeMotion(await res.json());
}

export class Pose {
  constructor() {
    this.quats = JOINTS.map(() => new THREE.Quaternion());
    this.pos = new THREE.Vector3(0, 1, 0);
    this.present = JOINTS.map(() => true);
  }

  copy(other) {
    for (let k = 0; k < JOINTS.length; k++) this.quats[k].copy(other.quats[k]);
    this.pos.copy(other.pos);
    this.present = other.present;
    return this;
  }
}

const _a = new THREE.Quaternion();
const _b = new THREE.Quaternion();

function readQuat(m, frame, k, out) {
  const o = (frame * m.width + m.col[k]) * 3;
  const x = m.rot[o] / 32767, y = m.rot[o + 1] / 32767, z = m.rot[o + 2] / 32767;
  return out.set(x, y, z, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z)));
}

/** Fill `pose` with the motion at time t (seconds), blending between stored frames. */
export function sampleMotion(m, t, pose) {
  const f = Math.min(Math.max(t, 0), m.duration) * m.fps;
  const i0 = Math.min(Math.floor(f), m.frames - 1);
  const i1 = Math.min(i0 + 1, m.frames - 1);
  const a = f - i0;
  for (let k = 0; k < JOINTS.length; k++) {
    if (!m.present[k]) { pose.quats[k].identity(); continue; }
    readQuat(m, i0, k, _a);
    readQuat(m, i1, k, _b);
    if (_a.dot(_b) < 0) _b.set(-_b.x, -_b.y, -_b.z, -_b.w);
    pose.quats[k].set(
      _a.x + (_b.x - _a.x) * a, _a.y + (_b.y - _a.y) * a, _a.z + (_b.z - _a.z) * a, _a.w + (_b.w - _a.w) * a,
    ).normalize();
  }
  const s = m.posScale;
  const p0 = i0 * 3, p1 = i1 * 3;
  pose.pos.set(
    (m.pos[p0] + (m.pos[p1] - m.pos[p0]) * a) / s,
    (m.pos[p0 + 1] + (m.pos[p1 + 1] - m.pos[p0 + 1]) * a) / s,
    (m.pos[p0 + 2] + (m.pos[p1 + 2] - m.pos[p0 + 2]) * a) / s,
  );
  pose.present = m.present;
  return pose;
}

/**
 * Keeps time for one motion at a time. Changing motion, or looping, blends
 * from the pose the character was in so nothing snaps.
 */
export class Player {
  constructor() {
    this.motion = null;
    this.time = 0;
    this.playing = true;
    this.speed = 1;
    this.loop = true;
    this.fadeTime = 0.3;
    this.pose = new Pose();
    this._from = new Pose();
    this._peek = new Pose();
    this._fade = 0;
    this._cut = null;
  }

  get duration() { return this.motion ? this.motion.duration : 0; }

  setMotion(motion, time = 0) {
    this._beginCut(motion, time);
    this.motion = motion;
    this.time = time;
    return this.sample();
  }

  seek(time) {
    this.time = Math.min(Math.max(time, 0), this.duration);
    this._fade = 0;
    return this.sample();
  }

  /** Advance by dt seconds of real time and return the pose to show. */
  update(dt) {
    if (!this.motion) return this.pose;
    if (this.playing) {
      let t = this.time + dt * this.speed;
      if (t >= this.motion.duration) {
        if (this.loop && this.motion.duration > 0) {
          this._beginCut(this.motion, 0);
          t = 0;
        } else {
          t = this.motion.duration;
          this.playing = false;
        }
      }
      this.time = t;
    }
    if (this._fade > 0) this._fade = Math.max(0, this._fade - dt / this.fadeTime);
    return this.sample();
  }

  sample() {
    if (!this.motion) return this.pose;
    sampleMotion(this.motion, this.time, this.pose);
    if (this._fade > 0) {
      const w = this._fade * this._fade * (3 - 2 * this._fade);
      for (let k = 0; k < JOINTS.length; k++) this.pose.quats[k].slerp(this._from.quats[k], w);
      this.pose.pos.lerp(this._from.pos, w);
    }
    return this.pose;
  }

  /**
   * How far the character jumped across the floor at the last change of
   * motion or loop, in leg lengths, or null. A viewer moves its
   * camera by the same amount so the jump is not seen. Cleared once read.
   */
  takeCut() {
    const c = this._cut;
    this._cut = null;
    return c;
  }

  _beginCut(next, time) {
    if (!this.motion) return;
    this._from.copy(this.pose);
    sampleMotion(next, time, this._peek);
    const cut = this._cut || new THREE.Vector3();
    cut.x += this._peek.pos.x - this._from.pos.x;
    cut.z += this._peek.pos.z - this._from.pos.z;
    this._cut = cut;
    this._from.pos.x = this._peek.pos.x;
    this._from.pos.z = this._peek.pos.z;
    this._fade = 1;
  }
}

// ---------------------------------------------------------------------------
// working out which bone is which
// ---------------------------------------------------------------------------
const HELPER = /twist|roll|share|helper|adjust|corrective|offset|(^|[^a-z])ik([^a-z]|$)|pole|nub$|socket|weapon|attach/;
/** Of those, the ones that exist to spread a limb's roll along the skin. */
const TWIST = /twist|roll|share/i;
const FINGER = /thumb|index|middle|ring|pinky|pinkie|little|finger|carpal/;
const nameCache = new Map();
let shared = '';        // what nearly every bone name of the character being matched starts with

/**
 * The longest start that at least four in five bone names have in common:
 * a character name or rig prefix ("Zach2Hips", "Zach2LeftArm" -> "Zach2").
 */
function sharedPrefix(names) {
  if (names.length < 6) return '';
  const count = new Map();
  for (const n of names) {
    for (let len = 1; len <= Math.min(n.length - 1, 48); len++) {
      const p = n.slice(0, len);
      count.set(p, (count.get(p) || 0) + 1);
    }
  }
  let best = '';
  for (const [p, c] of count) if (c >= 0.8 * names.length && p.length > best.length) best = p;
  return best;
}

/** Split a bone name into its side and what is left once prefixes are gone. */
function parts(name) {
  const full = String(name || '');
  const key = `${shared}\u0000${full}`;
  let p = nameCache.get(key);
  if (p) return p;
  let s = shared && full.startsWith(shared) ? full.slice(shared.length) : full;
  s = s.slice(Math.max(s.lastIndexOf(':'), s.lastIndexOf('|')) + 1);                // namespaces
  s = s.replace(/^mixamorig\d*[\s_.\-:]*/i, '')
    .replace(/^valvebiped[\s_.]*bip\d+[\s_.\-:]+/i, '')
    .replace(/^(cc_base|base|bip\d*|def|org|j_bip|j_sec|j_adj|sec|adj|rig|skel|bn|jnt)[\s_.\-:]+/i, '')
    .replace(/^(c|m|mid|center|centre)[\s_.\-]+/i, '');
  const lower = s.toLowerCase();
  let side = null;
  let rest = s;
  let m;
  if ((m = /left|right/i.exec(s))) {                                    // LeftHand, hand_right
    side = m[0].toLowerCase();
    rest = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
  } else if ((m = /(^|[\s_.\-])([lr])(?=[\s_.\-]|$)/i.exec(s))) {         // hand_l, L_Hand, hand.L
    side = m[2].toLowerCase() === 'l' ? 'left' : 'right';
    rest = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
  } else if ((m = /^([lr])(?=[A-Z])/.exec(s))) {                        // lHand, rShin
    side = m[1] === 'l' ? 'left' : 'right';
    rest = s.slice(1);
  } else if ((m = /[a-z0-9]([LR])(\d*)$/.exec(s))) {                    // handL, thighR001 (a loader drops the dot)
    side = m[1] === 'L' ? 'left' : 'right';
    rest = `${s.slice(0, m.index + 1)} ${m[2]}`;
  }
  const core = rest.toLowerCase().replace(/[^a-z0-9]/g, '');
  p = { side, core, base: core.replace(/\d+$/, ''), helper: HELPER.test(lower) && !/neck/.test(lower) };
  nameCache.set(key, p);
  return p;
}

/**
 * True for a bone that only repeats its parent's name. Several exporters, the
 * Character Creator ones among them, end every joint with a same-named leaf.
 * Treating those as joints puts two canonical joints on one bone.
 */
function repeatsParent(bone) {
  if (!bone.parent) return false;
  const a = parts(bone.name);
  const b = parts(bone.parent.name);
  return a.core === b.core && a.side === b.side;
}

function usable(bone, pool) {
  return pool.has(bone) && !parts(bone.name).helper && !repeatsParent(bone);
}

function realParent(bone, pool) {
  for (let b = bone.parent; b; b = b.parent) if (usable(b, pool)) return b;
  return null;
}

/** The limb segment above `bone`. A segment split into several bones counts once, from its top. */
function segmentAbove(bone, pool) {
  let p = realParent(bone, pool);
  if (!p) return null;
  const { base, side } = parts(p.name);
  for (let q = realParent(p, pool); q && base; q = realParent(q, pool)) {
    const pq = parts(q.name);
    if (pq.base !== base || pq.side !== side) break;
    p = q;
  }
  return p;
}

function chainUp(bone) {
  const out = [];
  for (let b = bone; b; b = b.parent) out.push(b);
  return out;
}

function lowestCommonAncestor(bones) {
  const chains = bones.map(chainUp);
  for (const cand of chains[0]) if (chains.every((c) => c.includes(cand))) return cand;
  return null;
}

/** Every object that could be a bone, in hierarchy order. */
export function listBones(root) {
  const all = [];
  root.traverse((o) => { if (o.isBone) all.push(o); });
  if (!all.length) {
    root.traverse((o) => { if (o !== root && !o.isMesh && !o.isLight && !o.isCamera && !o.isLine) all.push(o); });
  }
  return all;
}

/**
 * Match a character's bones to the body and finger joints by name and by structure.
 * Knows Mixamo / HumanIK, Unreal, Unity and VRM humanoids, Character Creator,
 * Daz, Blender (Rigify-style) and 3ds Max Biped naming.
 * Returns { map: {joint: bone}, missing: [joint, ...] }.
 */
export function autoMap(root) {
  const all = listBones(root);
  const pool = new Set(all);
  const map = {};
  shared = sharedPrefix(all.map((b) => String(b.name || '')));
  const pick = (side, tests) => {
    for (const test of tests) {
      const hit = all.find((b) => {
        const p = parts(b.name);
        return !p.helper && !repeatsParent(b) && p.side === side && test(p);
      });
      if (hit) return hit;
    }
    return null;
  };

  for (const side of ['left', 'right']) {
    const hand = pick(side, [
      (p) => p.core === 'hand',
      (p) => p.core === 'wrist' || p.base === 'hand',
      (p) => /hand|wrist/.test(p.core) && !FINGER.test(p.core),
    ]);
    if (hand) {
      map[`${side}Hand`] = hand;
      const lower = segmentAbove(hand, pool);
      const upper = lower && segmentAbove(lower, pool);
      if (lower) map[`${side}LowerArm`] = lower;
      if (upper) map[`${side}UpperArm`] = upper;
      // fingers: the bones under the hand named for each finger, knuckle outwards
      const under = [];
      hand.traverse((o) => { if (o !== hand && usable(o, pool)) under.push(o); });
      for (const [finger, word] of Object.entries(FINGERS)) {
        let chain = under.filter((b) => word.test(parts(b.name).core) && !/meta|carpal|palm|end$|tip$|nub$/.test(parts(b.name).core));
        const numbered = chain.filter((b) => /\d$/.test(parts(b.name).core));
        if (numbered.length >= 3) chain = numbered;          // "HandIndex" with no number is a palm bone
        const keep = [];
        for (const b of chain) {                             // one unbroken chain
          let inside = !keep.length;
          for (let p = b.parent; p && !inside; p = p.parent) inside = p === keep[keep.length - 1];
          if (inside) keep.push(b);
        }
        keep.slice(0, 3).forEach((b, i) => { map[`${side}${finger}${i + 1}`] = b; });
      }
    }
    const foot = pick(side, [
      (p) => p.core === 'foot',
      (p) => p.core === 'ankle' || p.base === 'foot',
      (p) => /foot|ankle/.test(p.core) && !/toe|ball|heel/.test(p.core),
    ]);
    if (foot) {
      map[`${side}Foot`] = foot;
      const lower = segmentAbove(foot, pool);
      const upper = lower && segmentAbove(lower, pool);
      if (lower) map[`${side}LowerLeg`] = lower;
      if (upper) map[`${side}UpperLeg`] = upper;
      // the toe joint: nearest bone below the foot called toe or ball
      let level = foot.children.filter((c) => pool.has(c));
      for (let depth = 0; depth < 2 && level.length && !map[`${side}Toes`]; depth++) {
        const toes = level.find((c) => /toe|ball/.test(parts(c.name).core) && usable(c, pool));
        if (toes) map[`${side}Toes`] = toes;
        level = level.flatMap((c) => c.children.filter((d) => pool.has(d)));
      }
    }
  }

  const head = all.find((b) => parts(b.name).core === 'head' && !parts(b.name).side)
    || all.find((b) => /^head/.test(parts(b.name).core) && !/end|top|nub|tail/.test(parts(b.name).core));
  if (head) map.head = head;
  const anchors = [map.leftUpperLeg, map.rightUpperLeg, head].filter(Boolean);
  let hips = anchors.length >= 2 ? lowestCommonAncestor(anchors) : null;
  if (!hips || !pool.has(hips)) hips = all.find((b) => /^(hips?|pelvis)$/.test(parts(b.name).core)) || null;
  if (hips) map.hips = hips;

  if (hips && head) {
    const chain = chainUp(head).slice(1);
    const stop = chain.indexOf(hips);
    const between = (stop >= 0 ? chain.slice(0, stop) : []).reverse()
      .filter((b) => usable(b, pool));
    let necks = between.filter((b) => /neck/.test(parts(b.name).core));
    const spines = between.filter((b) => !necks.includes(b));
    if (!necks.length && spines.length > 1) necks = [spines.pop()];
    if (necks.length) map.neck = necks[0];
    if (spines.length === 1) map.chest = spines[0];
    else if (spines.length === 2) [map.spine, map.upperChest] = spines;
    else if (spines.length >= 3) {
      map.spine = spines[0];
      map.chest = spines[Math.floor(spines.length / 2)];
      map.upperChest = spines[spines.length - 1];
    }
    // a collar bone sits between the trunk and the upper arm
    const trunk = new Set([hips, ...between]);
    for (const side of ['left', 'right']) {
      const upper = map[`${side}UpperArm`];
      const above = upper && segmentAbove(upper, pool);
      if (above && !trunk.has(above)) map[`${side}Shoulder`] = above;
    }
  }
  return { map, missing: REQUIRED.filter((j) => !map[j]) };
}

// ---------------------------------------------------------------------------
// retargeting
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _q4 = new THREE.Quaternion();
const _q5 = new THREE.Quaternion();
const _q6 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _box = new THREE.Box3();

const _FWD = new THREE.Vector3(0, 0, 1);
const _UP = new THREE.Vector3(0, 1, 0);

/**
 * The rotation that takes a bone pointing `from` to point `to`.
 *
 * The short way round would leave the roll about the bone to chance, so an
 * arm resting at an angle ends up wrung around its own length by a constant
 * amount: the elbow looks twisted and the skin winds like a sweet wrapper.
 * Both axes are therefore pinned, using the body's forward as the second
 * reference (its up where the bone points nearly forward). The exporter
 * builds the animation's reference pose exactly the same way.
 */
function align(from, to) {
  const frame = (dir) => {
    const e1 = dir.clone().normalize();
    const r = (Math.abs(e1.dot(_FWD)) < 0.95 ? _FWD : _UP).clone();
    const e2 = r.addScaledVector(e1, -r.dot(e1)).normalize();
    return new THREE.Matrix4().makeBasis(e1, e2, new THREE.Vector3().crossVectors(e1, e2));
  };
  return new THREE.Quaternion().setFromRotationMatrix(frame(to).multiply(frame(from).invert()));
}

function worldPos(o) { return o.getWorldPosition(new THREE.Vector3()); }
function worldQuat(o) { return o.getWorldQuaternion(new THREE.Quaternion()); }

function meshBounds(root) {
  const box = new THREE.Box3();
  let any = false;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.visible) return;
    try {
      if (o.isSkinnedMesh) {
        o.computeBoundingBox();
        _box.copy(o.boundingBox);
      } else {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        _box.copy(o.geometry.boundingBox);
      }
      if (_box.isEmpty()) return;
      box.union(_box.applyMatrix4(o.matrixWorld));
      any = true;
    } catch (e) { /* a mesh we cannot measure does not stop the preview */ }
  });
  return any ? box : null;
}

export class Retargeter {
  /**
   * @param {THREE.Object3D} character  a loaded model (any up axis, scale or facing)
   * @param {object} [options]  { map } to override the automatic bone matching
   *
   * `this.group` is what goes in the scene: the character stood upright on
   * the floor at the origin, facing +Z, about 1.72 units tall.
   */
  constructor(character, options = {}) {
    this.character = character;
    this.group = new THREE.Group();
    this.group.name = 'preview-character';
    this.group.add(character);
    this.inPlace = false;
    this.rest = [];
    character.traverse((o) => this.rest.push([o, o.quaternion.clone(), o.position.clone()]));
    this.auto = autoMap(character).map;
    this.setMap(options.map || this.auto);
  }

  /** Use this joint-to-bone table (for example after the visitor corrects a match). */
  setMap(map) {
    const m = {};
    for (const j of JOINTS) if (map[j]) m[j] = map[j];
    const top = m.head || m.neck || m.upperChest || m.chest || m.spine;
    if (!m.hips || !m.leftUpperLeg || !m.rightUpperLeg || !top) {
      throw new Error('Could not find a humanoid skeleton in this file. The hips, both thighs and the head are needed.');
    }
    this.map = m;
    this.missing = REQUIRED.filter((j) => !m[j]);
    this.reset();
    const g = this.group;
    const parent = g.parent;
    if (parent) parent.remove(g);          // measure with nothing above the character
    g.position.set(0, 0, 0);
    g.quaternion.identity();
    g.scale.setScalar(1);
    try {
      this._stand(top);
      this._measure();
    } finally {
      if (parent) parent.add(g);
    }
  }

  /** Turn, scale and place the character so it stands at the origin facing +Z. */
  _stand(top) {
    const g = this.group, m = this.map;
    g.updateWorldMatrix(true, true);
    const up = worldPos(top).sub(worldPos(m.hips)).normalize();
    const left = worldPos(m.leftUpperLeg).sub(worldPos(m.rightUpperLeg));
    left.addScaledVector(up, -left.dot(up));
    if (left.lengthSq() < 1e-12 && m.leftUpperArm && m.rightUpperArm) {
      left.copy(worldPos(m.leftUpperArm)).sub(worldPos(m.rightUpperArm));
      left.addScaledVector(up, -left.dot(up));
    }
    left.normalize();
    const fwd = new THREE.Vector3().crossVectors(left, up);
    g.quaternion.setFromRotationMatrix(_m.makeBasis(left, up, fwd)).invert();   // model axes -> neutral axes
    g.updateWorldMatrix(true, true);

    const lows = ['leftToes', 'rightToes', 'leftFoot', 'rightFoot'].filter((j) => m[j]).map((j) => worldPos(m[j]).y);
    const hipsY = worldPos(m.hips).y;
    const topY = worldPos(top).y;
    const floorBones = lows.length ? Math.min(...lows) : hipsY - 1.3 * (topY - hipsY);
    const tall = Math.max(topY - floorBones, 1e-6);
    let lo = floorBones - (m.leftToes || m.rightToes ? 0.015 : 0.05) * tall;
    let hi = topY + (m.head ? 0.12 : 0.3) * tall;
    const box = meshBounds(this.character);
    if (box) {
      const h = box.max.y - box.min.y;
      if (h > 0.7 * tall && h < 2.2 * tall && box.min.y < floorBones + 0.1 * tall && box.min.y > floorBones - 0.25 * tall) {
        lo = box.min.y;
        hi = box.max.y;
      }
    }
    const scale = 1.72 / Math.max(hi - lo, 1e-6);
    g.scale.setScalar(scale);
    g.updateWorldMatrix(true, true);
    const hips = worldPos(m.hips);
    g.position.set(-hips.x, -lo * scale, -hips.z);
    g.updateWorldMatrix(true, true);
  }

  /** Record how each matched bone is turned in the neutral pose, and the sizes the path is scaled by. */
  /**
   * Point this character's limbs and fingers the way the motion's own skeleton
   * does in its neutral pose. Called when a motion is set; without it only the
   * limbs are matched and each character keeps its own hand shape.
   */
  setReference(rest) {
    this.restDirs = rest || null;
    this.reset();
    // Measured with nothing above the character, exactly as setMap does.
    // Everything _measure records -- which way each limb rests, how the hips'
    // parent is turned, where the floor is -- is read in world space and then
    // used as if the character stood at the origin facing front. That is only
    // true while nothing above it is turned. A viewer that stands a performer
    // somewhere on its stage (half of a pair is turned to face its partner)
    // and then changes animation was getting a reference pose measured through
    // that turn: every limb straightened towards the wrong front, arms pinned
    // and wrung by however far the performer had been turned.
    const g = this.group;
    const parent = g.parent;
    if (parent) parent.remove(g);
    try {
      g.updateMatrixWorld(true);
      this._measure();
    } finally {
      if (parent) parent.add(g);
    }
  }

  _measure() {
    const m = this.map;
    const swing = {};
    const rest = {};
    // the bone a segment points at: its next joint, or for a fingertip
    // whatever leaf the rig leaves there
    const childOf = (j) => (CHILD[j] && m[CHILD[j]]) || (TIPPED.has(j) ? m[j].children.find((c) => c.isBone) : null);
    const dirOf = (j) => {
      const c = m[j] && childOf(j);
      if (!c) return null;
      const v = worldPos(c).sub(worldPos(m[j]));
      return v.lengthSq() > 1e-12 ? v.normalize() : null;
    };
    // Where a knuckle sits is the character's own hand: how wide it fans, and
    // how far round the palm its thumb is set. The motion was captured on a
    // solving skeleton whose fingers are five straight spokes lying flat, so it
    // has nothing to say about any of that and must not be allowed to. Each
    // finger is therefore turned onto this character's own knuckle, and only
    // the bend the motion holds beyond the knuckle is carried over. Without
    // the turn a thumb gets pressed flat into the palm; without the carrying
    // over, a hand that rests half curled stays half curled under the animation.
    const onKnuckle = {};
    for (const j of this.restDirs ? FINGER_JOINTS : []) {
      if (!j.endsWith('1') || !this.restDirs[j]) continue;
      const d = dirOf(j);
      if (d) onKnuckle[j.slice(0, -1)] = new THREE.Quaternion().setFromUnitVectors(_v2.fromArray(this.restDirs[j]).normalize(), d);
    }
    const want = (j) => {
      const a = (this.restDirs && this.restDirs[j]) || ALIGN[j];
      if (!a) return null;
      const v = new THREE.Vector3().fromArray(a).normalize();
      const q = onKnuckle[j.slice(0, -1)];
      if (!q) return v;
      // back onto this character's own knuckle, then round with the hand,
      // which has just been straightened along the arm
      const s = j.startsWith('left') ? 'left' : 'right';
      const carry = swing[`${s}Hand`] || swing[`${s}LowerArm`];
      v.applyQuaternion(q);
      return carry ? v.applyQuaternion(carry) : v;
    };
    for (const j of JOINTS) {
      if (!m[j]) continue;
      rest[j] = worldQuat(m[j]);
      const a = want(j);
      const d = a && dirOf(j);
      if (d) swing[j] = align(d, a);
    }
    const neutral = {};
    // a joint that could not be measured takes the straightening of the first
    // one above it that could: fingertip, then knuckle, then hand, then forearm
    const carry = (j) => { for (let k = j; k; k = FOLLOW[k]) if (swing[k]) return swing[k]; return null; };
    for (const j of JOINTS) {
      if (!m[j]) continue;
      const s = carry(j);
      neutral[j] = s ? s.clone().multiply(rest[j]) : rest[j];
    }

    const seg = (a, b) => (m[a] && m[b] ? worldPos(m[a]).distanceTo(worldPos(m[b])) : 0);
    const legOf = (s) => {
      const thigh = seg(`${s}UpperLeg`, `${s}LowerLeg`), shin = seg(`${s}LowerLeg`, `${s}Foot`);
      return thigh && shin ? thigh + shin : 0;
    };
    const legL = legOf('left'), legR = legOf('right');
    const leg = legL && legR ? 0.5 * (legL + legR) : (legL || legR);
    const ankles = ['leftFoot', 'rightFoot'].filter((j) => m[j]).map((j) => worldPos(m[j]).y);
    const mid = worldPos(m.leftUpperLeg).add(worldPos(m.rightUpperLeg)).multiplyScalar(0.5);
    /** Leg length, hip joint to ankle: what the motion's path is scaled by. */
    this.leg = leg > 0 ? leg : Math.max(mid.y, 1e-3);
    /** Height of the ankle above the floor with the foot flat. */
    this.ankle = leg > 0 && ankles.length ? Math.max(0, Math.min(...ankles)) : 0;
    /** From the hips bone to the point between the hip joints, at rest. */
    this.hipToMid = mid.sub(worldPos(m.hips));

    const hipsParent = m.hips.parent;
    this.hipsParentQuat = worldQuat(hipsParent);
    this.hipsParentInv = new THREE.Matrix4().copy(hipsParent.matrixWorld).invert();

    // Bones to drive, parents before children: the matched ones and whatever
    // lies between them. Everything else (fingers, twist bones, hair) is left
    // exactly as it rests and simply follows.
    const byBone = new Map(Object.entries(m).map(([j, b]) => [b, j]));
    const needed = new Set();
    for (const b of byBone.keys()) for (let o = b; o && o !== hipsParent; o = o.parent) needed.add(o);
    this.nodes = [];
    const visit = (o, parent) => {
      const index = this.nodes.length;
      const j = byBone.get(o);
      this.nodes.push({
        o, parent, joint: j === undefined ? -1 : INDEX[j], neutral: j === undefined ? null : neutral[j],
        local: o.quaternion.clone(), world: new THREE.Quaternion(),
      });
      for (const c of o.children) if (needed.has(c)) visit(c, index);
    };
    visit(m.hips, -1);

    // Twist bones: the helpers a rig hangs along a limb so the skin winds
    // gradually instead of all at one joint. Nothing was driving them, so the
    // whole of a forearm's pronation landed at the wrist and the mesh creased
    // at the elbow. Each is given the share of the turn that belongs where it
    // sits along the limb, which is plain geometry below an elbow or a knee:
    // those are hinges, so every bit of roll under them is the next joint's.
    // What a rig wants of an upper arm's twist bone is the rig's own business,
    // so those are left where they rest.
    const at = new Map(this.nodes.map((n, i) => [n.o, i]));
    const held = new Set(Object.values(m));
    this.twists = [];
    for (const j of ['leftLowerArm', 'rightLowerArm', 'leftLowerLeg', 'rightLowerLeg']) {
      const L = m[j], C = m[CHILD[j]];
      if (!L || !C || !ALIGN[j] || at.get(L) === undefined || at.get(C) === undefined) continue;
      const from = worldPos(L);
      const span = worldPos(C).sub(from);
      const reach = span.lengthSq();
      if (reach < 1e-12) continue;
      const was = neutral[j].clone().invert().multiply(neutral[CHILD[j]]);
      // Rigs nest these: Character Creator hangs ForearmTwist01 on the elbow
      // itself, with nothing to share, and the one that does the work,
      // ForearmTwist02, underneath it. So walk the whole limb rather than its
      // first row of children, and give each bone only what its parent has not
      // already taken. End nubs and bones sitting on the joint take nothing.
      const walk = (parent, taken) => {
        for (const t of parent.children) {
          if (!t.isBone || held.has(t)) continue;
          let carries = false;
          t.traverse((o) => { if (held.has(o)) carries = true; });
          if (carries) continue;            // a joint hangs below it: turning it would turn that
          let mine = taken;
          if (TWIST.test(t.name)) {
            const along = THREE.MathUtils.clamp(worldPos(t).sub(from).dot(span) / reach, 0, 1);
            if (along - taken > 0.02) {
              this.twists.push({
                bone: t, rest: t.quaternion.clone(), share: along - taken, was,
                limb: at.get(L), child: at.get(C),
                axis: span.clone().normalize().applyQuaternion(worldQuat(parent).invert()),
              });
              mine = along;
            }
          }
          walk(t, mine);
        }
      };
      walk(L, 0);
    }

    // Forearms. A capture keeps a forearm's turn (palm up, palm down) on the
    // forearm bone itself, so a rig that copies it rolls the whole forearm at
    // the elbow and the skin there wrings: on the house mannequin, a straight
    // arm with the palm turned over showed 110 to 140 degrees of it. An elbow
    // is a hinge; a forearm turns along its length, from nothing at the elbow
    // to all of it at the wrist. So the forearm bone keeps its bend and none
    // of its roll, and the roll is handed down to the wrist (the hand is posed
    // in world space, so it is where the capture says either way), where the
    // twist bones spread it back along the forearm. A rig without twist bones
    // has nowhere to spread it, and there the forearm keeps half, so neither
    // end takes the whole of it.
    const twisted = new Set(this.twists.map((t) => t.limb));
    this.forearms = [];
    for (const side of ['left', 'right']) {
      const U = `${side}UpperArm`, L = `${side}LowerArm`;
      if (!m[U] || !m[L] || at.get(m[L]) === undefined) continue;
      this.forearms.push({
        upper: INDEX[U], lower: INDEX[L], axis: new THREE.Vector3(...ALIGN[L]),
        keep: twisted.has(at.get(m[L])) ? 0 : 0.5, out: new THREE.Quaternion(),
      });
    }

    // Upper arms, on a character that has upper-arm twist bones made for it
    // (the house mannequin: see addArmTwist in loaders.js). A capture keeps the
    // upper arm's turn about its own length on the upper arm bone, so it all
    // showed at the shoulder, and with the arm overhead or reaching across the
    // skin there wrung like a sweet wrapper. As on a game rig, the upper arm
    // bone keeps its swing and none of that roll, and its twist bones take the
    // roll back by how far along the arm they sit: none at the shoulder, all of
    // it at the elbow, where the forearm takes over. Nothing moves in the world.
    this.uppers = [];
    for (const side of ['left', 'right']) {
      const S = `${side}Shoulder`, U = `${side}UpperArm`;
      const b = m[U];
      if (!b || !m[S] || at.get(b) === undefined) continue;
      const tw = b.children.filter((c) => c.isBone && c.userData && c.userData.upperTwist > 0);
      if (!tw.length) continue;
      // The roll is measured from the rest pose, the arm straight out to the side:
      // the swing left on the bone is then the shortest turn from the pose the skin
      // was made in, so nothing is wrung at the shoulder with the arm overhead, at
      // the side or reaching forward. (Measured from the arm held forward instead,
      // an arm straight up or straight down kept a quarter turn at the shoulder.)
      // That split breaks down where the arm points opposite to its rest direction,
      // in through the chest, and an arm across the body comes near it (Party at
      // 17.2 s: the upper arm jumped 48 degrees in a frame). So the roll is taken
      // off in full only out to a little past square to the rest direction, and
      // less and less from there to none at 53 degrees from that point, where the
      // bone is posed as the capture has it.
      // The shoulder's cap bone (addShoulderCap in loaders.js) is turned half as far
      // as the upper arm, so the skin over the joint bends in two steps.
      const cap = m[S].children.find((c) => c.isBone && c.userData && c.userData.shoulderCap);
      this.uppers.push({
        shoulder: INDEX[S], upper: INDEX[U], axis: new THREE.Vector3(...ALIGN[U]), neutral: neutral[U].clone(),
        out: new THREE.Quaternion(), roll: new THREE.Quaternion(), active: false,
        bones: tw.map((t) => ({ bone: t, share: t.userData.upperTwist, rest: t.quaternion.clone() })),
        cap: cap || null, capIn: neutral[S].clone().invert(),
      });
    }
  }

  /** Put the character back in its rest pose. */
  reset() {
    for (const [o, q, p] of this.rest) {
      o.quaternion.copy(q);
      o.position.copy(p);
    }
  }

  /** Pose the character from a sampled motion pose. */
  apply(pose) {
    const nodes = this.nodes;
    const fore = this._fore || (this._fore = new Map());
    fore.clear();
    for (const u of this.uppers) {
      u.active = !!(pose.present[u.shoulder] && pose.present[u.upper]);
      if (!u.active) continue;
      // the upper arm as its shoulder sees it, split into the shortest swing from
      // its rest direction and the roll about its own length
      const rel = _q4.copy(pose.quats[u.shoulder]).invert().multiply(pose.quats[u.upper]);
      const d = u.axis.x * rel.x + u.axis.y * rel.y + u.axis.z * rel.z;
      _q5.set(u.axis.x * d, u.axis.y * d, u.axis.z * d, rel.w);
      if (_q5.lengthSq() < 1e-12) _q5.identity(); else _q5.normalize();
      // how much of that roll to take off: all of it, fading to none near the
      // direction the split cannot handle
      const facing = _v1.copy(u.axis).applyQuaternion(rel).dot(u.axis);   // 1 at rest, -1 pointing in through the chest
      const part = THREE.MathUtils.smoothstep(facing, -0.6, -0.1);
      u.roll.identity().slerp(_q5, part);
      u.out.copy(pose.quats[u.upper]).multiply(_q6.copy(u.roll).invert());
      fore.set(u.upper, u.out);
    }
    for (const f of this.forearms) {
      if (!pose.present[f.upper] || !pose.present[f.lower]) continue;
      // the forearm as its upper arm sees it, split into bend and roll about its own length
      const rel = _q4.copy(pose.quats[f.upper]).invert().multiply(pose.quats[f.lower]);
      const d = f.axis.x * rel.x + f.axis.y * rel.y + f.axis.z * rel.z;
      const roll = _q5.set(f.axis.x * d, f.axis.y * d, f.axis.z * d, rel.w);
      if (roll.lengthSq() < 1e-12) roll.identity(); else roll.normalize();
      const bend = rel.multiply(_q6.copy(roll).invert());
      f.out.copy(pose.quats[f.upper]).multiply(bend).multiply(_q6.identity().slerp(roll, f.keep));
      fore.set(f.lower, f.out);
    }
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const pw = n.parent < 0 ? this.hipsParentQuat : nodes[n.parent].world;
      if (n.joint >= 0 && pose.present[n.joint]) {
        n.world.copy(fore.get(n.joint) || pose.quats[n.joint]).multiply(n.neutral);
        n.o.quaternion.copy(_q1.copy(pw).invert()).multiply(n.world);
      } else {
        n.o.quaternion.copy(n.local);
        n.world.copy(pw).multiply(n.local);
      }
    }
    for (const t of this.twists) {
      // how far the joint below has rolled about the limb since the rest pose,
      // seen from the limb itself
      _q1.copy(nodes[t.limb].world).invert().multiply(nodes[t.child].world).multiply(_q2.copy(t.was).invert());
      const along = t.axis.dot(_v1.set(_q1.x, _q1.y, _q1.z));
      _q2.set(t.axis.x * along, t.axis.y * along, t.axis.z * along, _q1.w);
      if (_q2.lengthSq() < 1e-12) _q2.identity(); else _q2.normalize();
      t.bone.quaternion.copy(_q3.identity().slerp(_q2, t.share)).multiply(t.rest);
    }
    for (const u of this.uppers) {
      if (!u.active) continue;
      // the roll taken off the upper arm, turned from the rest-pose frame into the bone's own
      _q1.copy(u.neutral).invert().multiply(u.roll).multiply(u.neutral);
      for (const t of u.bones) t.bone.quaternion.copy(_q2.identity().slerp(_q1, t.share)).multiply(t.rest);
      if (u.cap) {
        // half of the upper arm's turn from rest, as its shoulder sees it
        _q1.copy(pose.quats[u.shoulder]).invert().multiply(u.out);
        u.cap.quaternion.copy(u.capIn).multiply(_q2.identity().slerp(_q1, 0.5)).multiply(u.neutral);
      }
    }
    _v1.copy(pose.pos).multiplyScalar(this.leg);
    _v1.y += this.ankle;
    if (this.inPlace) { _v1.x = 0; _v1.z = 0; }
    _v2.copy(this.hipToMid).applyQuaternion(pose.quats[0]);
    this.map.hips.position.copy(_v1.sub(_v2).applyMatrix4(this.hipsParentInv));
  }
}
