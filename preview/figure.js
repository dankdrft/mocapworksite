// Test figures for the retarget engine. Visitors never see these: the page
// shows the mannequin. This builds a simple block figure and rebuilds it as
// differently rigged skeletons (other bone names, A-pose, other bone axes,
// other units and facing) so the engine can be checked against each.
import * as THREE from 'three';
import { BODY, JOINT_PARENT } from './engine.js';

const SUIT = 0x17171a;
const LINE = 0xf5f5f4;
const ACCENT = 0xa3e635;

/** Joint positions of the figure in a T-pose, metres, feet on y = 0, facing +Z. */
function layout(p = {}) {
  const legs = p.legs ?? 1, arms = p.arms ?? 1, torso = p.torso ?? 1, width = p.width ?? 1;
  const thigh = 0.415 * legs, shin = 0.405 * legs, ankle = 0.08;
  const hipY = ankle + shin + thigh;
  const P = {};
  P.hips = [0, hipY + 0.055, 0];
  P.spine = [0, P.hips[1] + 0.095 * torso, 0];
  P.chest = [0, P.spine[1] + 0.11 * torso, 0];
  P.upperChest = [0, P.chest[1] + 0.11 * torso, 0];
  const sh = P.upperChest[1] + 0.12 * torso;
  P.neck = [0, sh + 0.04, 0];
  P.head = [0, P.neck[1] + 0.1, 0.012];
  for (const [s, k] of [['left', 1], ['right', -1]]) {
    P[`${s}Shoulder`] = [k * 0.03 * width, sh, 0];
    P[`${s}UpperArm`] = [k * 0.175 * width, sh, 0];
    P[`${s}LowerArm`] = [P[`${s}UpperArm`][0] + k * 0.27 * arms, sh, 0];
    P[`${s}Hand`] = [P[`${s}LowerArm`][0] + k * 0.25 * arms, sh, 0];
    P[`${s}UpperLeg`] = [k * 0.09 * width, hipY, 0];
    P[`${s}LowerLeg`] = [k * 0.09 * width, hipY - thigh, 0];
    P[`${s}Foot`] = [k * 0.09 * width, ankle, 0];
    P[`${s}Toes`] = [k * 0.09 * width, 0.02, 0.13];
  }
  return { P, sh, hipY, arms, width };
}

// ---------------------------------------------------------------------------
// the body: square-section segments with pale edges and marker dots
// ---------------------------------------------------------------------------
function look() {
  return {
    suit: new THREE.MeshStandardMaterial({ color: SUIT, roughness: 0.62, metalness: 0.05 }),
    line: new THREE.LineBasicMaterial({ color: LINE, transparent: true, opacity: 0.5 }),
    marker: new THREE.MeshBasicMaterial({ color: ACCENT }),
  };
}

/** A tapered box from a to b: (wa x da) at a, (wb x db) at b. */
function prism(a, b, wa, da, wb, db, mats) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) + 0.5;
    pos.setXYZ(i, pos.getX(i) * (wa + (wb - wa) * t), t * len, pos.getZ(i) * (da + (db - da) * t));
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mats.suit);
  const y = vb.clone().sub(va).normalize();
  const ref = Math.abs(y.z) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const z = ref.addScaledVector(y, -ref.dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  mesh.position.copy(va);
  mesh.castShadow = true;
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), mats.line));
  return mesh;
}

function addBody(bones, L, mats) {
  const { P, sh, hipY, arms, width } = L;
  const put = (joint, mesh) => bones[joint].attach(mesh);
  const part = (joint, a, b, wa, da, wb, db) => put(joint, prism(a, b, wa, da, wb, db, mats));
  const w = width;
  part('hips', [0, hipY - 0.09, 0], [0, P.spine[1], 0], 0.3 * w, 0.19, 0.27 * w, 0.18);
  part('spine', P.spine, P.chest, 0.26 * w, 0.17, 0.29 * w, 0.19);
  part('chest', P.chest, P.upperChest, 0.29 * w, 0.19, 0.33 * w, 0.21);
  part('upperChest', P.upperChest, [0, sh + 0.035, 0], 0.33 * w, 0.21, 0.37 * w, 0.17);
  part('neck', [0, P.neck[1] - 0.02, 0], P.head, 0.085, 0.085, 0.08, 0.08);
  part('head', [0, P.head[1], 0.018], [0, P.head[1] + 0.21, 0.018], 0.15, 0.19, 0.155, 0.185);
  for (const [s, k] of [['left', 1], ['right', -1]]) {
    const ua = P[`${s}UpperArm`], la = P[`${s}LowerArm`], h = P[`${s}Hand`];
    part(`${s}UpperArm`, ua, la, 0.095, 0.095, 0.08, 0.08);
    part(`${s}LowerArm`, la, h, 0.078, 0.078, 0.06, 0.06);
    part(`${s}Hand`, h, [h[0] + k * 0.17 * arms, h[1], h[2]], 0.03, 0.085, 0.026, 0.07);
    const ul = P[`${s}UpperLeg`], ll = P[`${s}LowerLeg`], f = P[`${s}Foot`], t = P[`${s}Toes`];
    part(`${s}UpperLeg`, ul, ll, 0.15, 0.155, 0.115, 0.115);
    part(`${s}LowerLeg`, ll, f, 0.11, 0.115, 0.075, 0.08);
    part(`${s}Foot`, [f[0], 0.045, -0.065], [f[0], 0.03, t[2]], 0.085, 0.085, 0.095, 0.055);
    part(`${s}Toes`, [t[0], 0.022, t[2]], [t[0], 0.018, t[2] + 0.085], 0.095, 0.045, 0.085, 0.03);
  }
  const dot = new THREE.BoxGeometry(0.022, 0.022, 0.022);
  const marker = (joint, x, y, z) => {
    const mk = new THREE.Mesh(dot, mats.marker);
    mk.position.set(x, y, z);
    put(joint, mk);
  };
  const hy = P.head[1], cy = P.upperChest[1], py = P.hips[1];
  for (const k of [1, -1]) {
    const s = k > 0 ? 'left' : 'right';
    marker('head', k * 0.055, hy + 0.165, 0.118);
    marker('head', k * 0.055, hy + 0.165, -0.08);
    marker('hips', k * 0.11 * w, py + 0.03, 0.1);
    marker('hips', k * 0.08 * w, py + 0.04, -0.1);
    marker(`${s}UpperArm`, P[`${s}UpperArm`][0], sh + 0.055, 0);
    marker(`${s}LowerArm`, P[`${s}LowerArm`][0], sh, -0.048);
    marker(`${s}Hand`, P[`${s}Hand`][0], sh + 0.022, 0.03);
    marker(`${s}Hand`, P[`${s}Hand`][0], sh + 0.022, -0.03);
    marker(`${s}LowerLeg`, P[`${s}LowerLeg`][0], P[`${s}LowerLeg`][1], 0.068);
    marker(`${s}Foot`, P[`${s}Foot`][0] + k * 0.05, 0.08, 0);
    marker(`${s}Foot`, P[`${s}Foot`][0], 0.055, -0.072);
    marker(`${s}Toes`, P[`${s}Toes`][0], 0.05, 0.19);
  }
  marker('upperChest', 0, cy + 0.06, 0.108);
  marker('upperChest', 0, cy + 0.08, -0.1);
}

// ---------------------------------------------------------------------------
// hands
// ---------------------------------------------------------------------------
// The capture skeleton's fingers are five straight spokes lying flat in one
// plane, thumb included. A figure built like that cannot show whether the
// engine is pressing a character's hand into that shape, so the test hands are
// built the way a modelled hand really is: knuckles fanned across the palm, a
// thumb set round it, and every finger already a little curled at rest.
//   at    where the knuckle sits from the wrist: along the hand, out of the
//         palm, and across it toward the index finger
//   fan   how far round the palm the finger is set, degrees
//   roll  how far it is turned out of the plane of the palm
//   curl  how far each of its three joints is bent before the motion touches it
//   len   the three segment lengths, metres
const HAND = {
  Thumb: { at: [0.028, -0.010, 0.026], fan: 36, roll: 48, curl: [8, 12, 10], len: [0.041, 0.032, 0.025] },
  Index: { at: [0.088, 0, 0.022], fan: 6, roll: 4, curl: [11, 26, 20], len: [0.043, 0.026, 0.020] },
  Middle: { at: [0.090, 0, 0.006], fan: 0, roll: 0, curl: [12, 28, 22], len: [0.047, 0.029, 0.021] },
  Ring: { at: [0.086, 0, -0.009], fan: -6, roll: -4, curl: [13, 29, 23], len: [0.043, 0.027, 0.020] },
  Little: { at: [0.078, 0, -0.026], fan: -14, roll: -8, curl: [14, 30, 24], len: [0.034, 0.021, 0.017] },
};

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
const _Z = new THREE.Vector3(0, 0, 1);

/**
 * Hang five fingers off a hand bone that points along k * x in the T-pose.
 * The bones are made in `flat` (which stands at the origin, so their transforms
 * are world ones) and then attached down the chain.
 *   name  (finger, segment) -> bone name
 *   nubs  end each finger with a bone repeating its parent's name, which is
 *         what Character Creator and iClone write
 *   rnd   rolls each bone about its own length, which must not matter
 */
function addFingers(flat, hand, elbow, k, name, nubs, rnd) {
  const d2r = THREE.MathUtils.degToRad;
  const at = hand.getWorldPosition(new THREE.Vector3());
  // the hand is laid out for a T-pose arm, so follow the arm wherever it is
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(k, 0, 0),
    at.clone().sub(elbow.getWorldPosition(new THREE.Vector3())).normalize());
  for (const [finger, a] of Object.entries(HAND)) {
    const tip = at.clone().add(new THREE.Vector3(k * a.at[0], a.at[1], a.at[2]).applyQuaternion(turn));
    const chain = [];
    let bent = 0;
    for (let i = 0; i < 3; i++) {
      bent += a.curl[i];
      const dir = new THREE.Vector3(k, 0, 0)
        .applyAxisAngle(_Z, -k * d2r(bent))          // curled in toward the palm
        .applyAxisAngle(_Y, -k * d2r(a.fan))         // fanned across the knuckles
        .applyAxisAngle(_X, d2r(a.roll))             // turned out of the palm
        .applyQuaternion(turn)
        .normalize();
      const b = new THREE.Bone();
      b.name = name(finger, i + 1);
      b.position.copy(tip);
      b.quaternion.setFromUnitVectors(_Y, dir).multiply(
        new THREE.Quaternion().setFromAxisAngle(_Y, rnd() * 6.283));
      flat.add(b);
      chain.push(b);
      tip.addScaledVector(dir, a.len[i]);
    }
    const end = new THREE.Bone();
    end.name = nubs ? chain[2].name : `${chain[2].name}_end`;
    end.position.copy(tip);
    end.quaternion.copy(chain[2].quaternion);
    flat.add(end);
    chain.push(end);
    flat.updateMatrixWorld(true);
    let parent = hand;
    for (const b of chain) { parent.attach(b); parent = b; }
    flat.updateMatrixWorld(true);
  }
}

// ---------------------------------------------------------------------------
// other people's skeletons
// ---------------------------------------------------------------------------
// {S} = Left/Right, {s} = l/r, {L} = L/R.  `chain`: bones that sit between a
// joint and its parent. `side`: leaf bones hanging off a joint.
const SCHEMES = {
  canonical: { names: null },
  mixamo: {
    prefix: 'mixamorig',
    names: {
      hips: 'Hips', spine: 'Spine', chest: 'Spine1', upperChest: 'Spine2', neck: 'Neck', head: 'Head',
      Shoulder: '{S}Shoulder', UpperArm: '{S}Arm', LowerArm: '{S}ForeArm', Hand: '{S}Hand',
      UpperLeg: '{S}UpLeg', LowerLeg: '{S}Leg', Foot: '{S}Foot', Toes: '{S}ToeBase',
    },
    finger: '{S}Hand{F}{i}',
    side: { Hand: ['{S}HandIndex1', '{S}HandThumb1'], Toes: ['{S}Toe_End'], head: ['HeadTop_End'] },
  },
  unreal: {
    root: 'root',
    names: {
      hips: 'pelvis', spine: 'spine_01', chest: 'spine_02', upperChest: 'spine_03', neck: 'neck_01', head: 'head',
      Shoulder: 'clavicle_{s}', UpperArm: 'upperarm_{s}', LowerArm: 'lowerarm_{s}', Hand: 'hand_{s}',
      UpperLeg: 'thigh_{s}', LowerLeg: 'calf_{s}', Foot: 'foot_{s}', Toes: 'ball_{s}',
    },
    finger: '{f}_0{i}_{s}', words: { Little: 'Pinky' },
    side: {
      UpperArm: ['upperarm_twist_01_{s}'], LowerArm: ['lowerarm_twist_01_{s}'], UpperLeg: ['thigh_twist_01_{s}'],
      Hand: ['index_01_{s}', 'thumb_01_{s}'],
    },
    rootSide: ['ik_foot_root', 'ik_foot_l', 'ik_foot_r', 'ik_hand_root', 'ik_hand_l', 'ik_hand_r'],
  },
  daz: {
    names: {
      hips: 'hip', spine: 'abdomenLower', chest: 'abdomenUpper', upperChest: 'chestLower', neck: 'neckLower', head: 'head',
      Shoulder: '{s}Collar', UpperArm: '{s}ShldrBend', LowerArm: '{s}ForearmBend', Hand: '{s}Hand',
      UpperLeg: '{s}ThighBend', LowerLeg: '{s}Shin', Foot: '{s}Foot', Toes: '{s}Toe',
    },
    finger: '{s}{F}{i}', words: { Middle: 'Mid', Little: 'Pinky' },
    chain: {
      LowerArm: ['{s}ShldrTwist'], Hand: ['{s}ForearmTwist'], LowerLeg: ['{s}ThighTwist'], Toes: ['{s}Metatarsals'],
      UpperLeg: ['pelvis'], head: ['neckUpper'],
    },
    side: { Hand: ['{s}Index1', '{s}Carpal1'], Toes: ['{s}BigToe', '{s}SmallToe1'] },
  },
  blender: {
    // Blender names as a loader leaves them once it has dropped the dots
    names: {
      hips: 'spine', spine: 'spine001', chest: 'spine002', upperChest: 'spine003', neck: 'neck', head: 'head',
      Shoulder: 'shoulder{L}', UpperArm: 'upper_arm{L}', LowerArm: 'forearm{L}', Hand: 'hand{L}',
      UpperLeg: 'thigh{L}', LowerLeg: 'shin{L}', Foot: 'foot{L}', Toes: 'toe{L}',
    },
    finger: '{f}0{i}{L}',
    chain: { LowerArm: ['upper_arm{L}001'], Hand: ['forearm{L}001'], LowerLeg: ['thigh{L}001'], Foot: ['shin{L}001'] },
    side: { Hand: ['f_index01{L}', 'thumb01{L}', 'palm01{L}'], Foot: ['heel02{L}'] },
  },
  cc: {
    names: {
      hips: 'CC_Base_Hip', spine: 'CC_Base_Waist', chest: 'CC_Base_Spine01', upperChest: 'CC_Base_Spine02',
      neck: 'CC_Base_NeckTwist01', head: 'CC_Base_Head',
      Shoulder: 'CC_Base_{L}_Clavicle', UpperArm: 'CC_Base_{L}_Upperarm', LowerArm: 'CC_Base_{L}_Forearm', Hand: 'CC_Base_{L}_Hand',
      UpperLeg: 'CC_Base_{L}_Thigh', LowerLeg: 'CC_Base_{L}_Calf', Foot: 'CC_Base_{L}_Foot', Toes: 'CC_Base_{L}_ToeBase',
    },
    finger: 'CC_Base_{L}_{F}{i}', words: { Middle: 'Mid', Little: 'Pinky' },
    chain: { UpperLeg: ['CC_Base_Pelvis'], head: ['CC_Base_NeckTwist02'] },
    side: {
      LowerArm: ['CC_Base_{L}_ElbowShareBone'], UpperLeg: ['CC_Base_{L}_ThighTwist01'],
      Hand: ['CC_Base_{L}_Index1', 'CC_Base_{L}_Thumb1'],
      Foot: ['CC_Base_{L}_ToeBaseShareBone'], Toes: ['CC_Base_{L}_BigToe1'],
    },
    // Character Creator nests these: the first sits on the joint with nothing
    // to share, the one that does the work hangs underneath it
    twistChain: {
      UpperArm: ['CC_Base_{L}_UpperarmTwist01', 'CC_Base_{L}_UpperarmTwist02'],
      LowerArm: ['CC_Base_{L}_ForearmTwist01', 'CC_Base_{L}_ForearmTwist02'],
      LowerLeg: ['CC_Base_{L}_CalfTwist01', 'CC_Base_{L}_CalfTwist02'],
    },
  },
  biped: {
    names: {
      hips: 'Bip01_Pelvis', spine: 'Bip01_Spine', chest: 'Bip01_Spine1', upperChest: 'Bip01_Spine2', neck: 'Bip01_Neck', head: 'Bip01_Head',
      Shoulder: 'Bip01_{L}_Clavicle', UpperArm: 'Bip01_{L}_UpperArm', LowerArm: 'Bip01_{L}_Forearm', Hand: 'Bip01_{L}_Hand',
      UpperLeg: 'Bip01_{L}_Thigh', LowerLeg: 'Bip01_{L}_Calf', Foot: 'Bip01_{L}_Foot', Toes: 'Bip01_{L}_Toe0',
    },
    side: { Hand: ['Bip01_{L}_Finger0', 'Bip01_{L}_Finger1'], LowerArm: ['Bip01_{L}_ForeTwist'] },
  },
  vroid: {
    names: {
      hips: 'J_Bip_C_Hips', spine: 'J_Bip_C_Spine', chest: 'J_Bip_C_Chest', upperChest: 'J_Bip_C_UpperChest',
      neck: 'J_Bip_C_Neck', head: 'J_Bip_C_Head',
      Shoulder: 'J_Bip_{L}_Shoulder', UpperArm: 'J_Bip_{L}_UpperArm', LowerArm: 'J_Bip_{L}_LowerArm', Hand: 'J_Bip_{L}_Hand',
      UpperLeg: 'J_Bip_{L}_UpperLeg', LowerLeg: 'J_Bip_{L}_LowerLeg', Foot: 'J_Bip_{L}_Foot', Toes: 'J_Bip_{L}_ToeBase',
    },
    finger: 'J_Bip_{L}_{F}{i}',
    side: { Hand: ['J_Bip_{L}_Index1', 'J_Bip_{L}_Thumb1'], head: ['J_Adj_L_FaceEye', 'J_Sec_Hair1_01'] },
  },
};
export const SCHEME_NAMES = Object.keys(SCHEMES);

function sideOf(joint) {
  if (joint.startsWith('left')) return ['left', joint.slice(4)];
  if (joint.startsWith('right')) return ['right', joint.slice(5)];
  return [null, joint];
}

function fill(template, side) {
  const left = side !== 'right';
  return template.replace('{S}', left ? 'Left' : 'Right').replace('{s}', left ? 'l' : 'r').replace('{L}', left ? 'L' : 'R');
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function aPose(bones, deg) {
  const z = new THREE.Vector3(0, 0, 1), y = new THREE.Vector3(0, 1, 0);
  const r = THREE.MathUtils.degToRad;
  bones.leftUpperArm.quaternion.setFromAxisAngle(z, r(-deg));
  bones.rightUpperArm.quaternion.setFromAxisAngle(z, r(deg));
  bones.leftLowerArm.quaternion.setFromAxisAngle(y, r(-12));
  bones.rightLowerArm.quaternion.setFromAxisAngle(y, r(12));
  bones.leftUpperLeg.quaternion.setFromAxisAngle(z, r(5));
  bones.rightUpperLeg.quaternion.setFromAxisAngle(z, r(-5));
}

/**
 * Build a figure.
 *   scheme       bone naming: canonical, mixamo, unreal, daz, blender, cc, biped, vroid
 *   pose         't' (default) or 'a'
 *   axes         how bones are turned at rest: 'world', 'y' (Y down the bone), 'x', 'random'
 *   model        'plain', 'zup-cm' (Z up, centimetres, facing -Y), 'turned' (facing some other way, off centre)
 *   armature     'plain' or 'scaled' (armature at 0.01 with a root bone at 100)
 *   hands        true for five real fingers a side, 'nubs' to end each with a
 *                bone repeating its parent's name
 *   proportions  { legs, arms, torso, width } multipliers
 * Returns an Object3D. `userData.expected` maps each joint to the bone that plays it.
 */
export function makeFigure(opts = {}) {
  const scheme = SCHEMES[opts.scheme || 'canonical'];
  const L = layout(opts.proportions);
  const mats = look();
  const rig = new THREE.Group();
  rig.name = 'figure';
  const bones = {};
  for (const j of BODY) {
    const b = new THREE.Bone();
    b.name = j;
    const p = L.P[j], q = JOINT_PARENT[j] ? L.P[JOINT_PARENT[j]] : [0, 0, 0];
    b.position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    (JOINT_PARENT[j] ? bones[JOINT_PARENT[j]] : rig).add(b);
    bones[j] = b;
  }
  rig.updateMatrixWorld(true);
  addBody(bones, L, mats);
  if (opts.pose === 'a') aPose(bones, opts.armsDown ?? 45);
  rig.updateMatrixWorld(true);
  const plain = !scheme.names && (opts.axes || 'world') === 'world' && !opts.model && !opts.armature;
  if (plain) {
    if (opts.hands) {
      const r = seeded(opts.seed ?? 7);
      for (const [s, k] of [['left', 1], ['right', -1]]) {
        addFingers(rig, bones[`${s}Hand`], bones[`${s}LowerArm`], k, (f, i) => `${s}${f}${i}`, opts.hands === 'nubs', r);
      }
    }
    rig.userData.expected = { ...bones };
    return rig;
  }

  // ---- rebuild as another kind of skeleton --------------------------------
  const rnd = seeded(opts.seed ?? 7);
  const axes = opts.axes || 'world';
  const tPos = (j) => new THREE.Vector3(...L.P[j]);
  const along = (j) => {                      // the way this segment points in the T-pose
    const kids = BODY.filter((c) => JOINT_PARENT[c] === j);
    const [, part] = sideOf(j);
    if (kids.length === 1 || /Arm|Leg|Foot|Shoulder/.test(part)) return tPos(kids[0]).sub(tPos(j)).normalize();
    if (/Hand/.test(part)) return new THREE.Vector3(j.startsWith('left') ? 1 : -1, 0, 0);
    if (/Toes/.test(part)) return new THREE.Vector3(0, 0, 1);
    return new THREE.Vector3(0, 1, 0);
  };
  const offset = (j) => {
    const q = new THREE.Quaternion();
    if (axes === 'y') {
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along(j));
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.283));
    } else if (axes === 'x') {
      q.setFromUnitVectors(new THREE.Vector3(j.startsWith('right') ? -1 : 1, 0, 0), along(j));
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rnd() * 6.283));
    } else if (axes === 'random') {
      q.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
    }
    return q;
  };
  const nameOf = (j) => {
    if (!scheme.names) return j;
    const [side, part] = sideOf(j);
    return (scheme.prefix || '') + fill(scheme.names[side ? part : j], side);
  };

  const flat = new THREE.Group();            // every new bone starts here, in world space
  const bone = (name, pos, quat) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.copy(pos);
    b.quaternion.copy(quat);
    flat.add(b);
    return b;
  };
  const wp = (o) => o.getWorldPosition(new THREE.Vector3());
  const wq = (o) => o.getWorldQuaternion(new THREE.Quaternion());
  const made = {};
  for (const j of BODY) made[j] = bone(nameOf(j), wp(bones[j]), wq(bones[j]).multiply(offset(j)));
  flat.updateMatrixWorld(true);

  const rootBone = scheme.root ? bone(scheme.root, new THREE.Vector3(), new THREE.Quaternion()) : null;
  flat.updateMatrixWorld(true);
  for (const j of BODY) {
    const [side, part] = sideOf(j);
    const key = side ? part : j;
    let parent = JOINT_PARENT[j] ? made[JOINT_PARENT[j]] : rootBone;
    const extra = (scheme.chain && scheme.chain[key]) || [];
    extra.forEach((template, i) => {
      // one shared in-between bone (a pelvis under the hips) is made once
      const name = (scheme.prefix || '') + fill(template, side);
      let mid = flat.getObjectByName(name);
      if (!mid) {
        const t = (i + 1) / (extra.length + 1);
        const from = wp(parent), to = wp(made[j]);
        mid = bone(name, key === 'UpperLeg' ? from : from.lerp(to, t), wq(parent));
        flat.updateMatrixWorld(true);
        parent.attach(mid);
      }
      parent = mid;
    });
    if (parent) parent.attach(made[j]);
    for (const m of bones[j].children.filter((c) => !c.isBone)) made[j].attach(m);
  }
  if (opts.hands) {
    for (const [s, k] of [['left', 1], ['right', -1]]) {
      const name = (f, i) => {
        const word = (scheme.words && scheme.words[f]) || f;
        return (scheme.prefix || '') + fill(scheme.finger || '{S}{F}{i}', s)
          .replace('{F}', word).replace('{f}', word.toLowerCase()).replace('{i}', i);
      };
      addFingers(flat, made[`${s}Hand`], made[`${s}LowerArm`], k, name, opts.hands === 'nubs', rnd);
    }
  }
  for (const j of BODY) {
    const [side, part] = sideOf(j);
    // the stand-in finger bones are not wanted where real hands have been built
    if (opts.hands && /Hand/.test(part)) continue;
    for (const template of (scheme.side && scheme.side[side ? part : j]) || []) {
      const name = (scheme.prefix || '') + fill(template, side);
      // a twist bone belongs part of the way down the limb, which is the whole
      // point of it: anywhere else there is no share of the roll to take
      const next = /twist|roll/i.test(name) && BODY.find((c) => JOINT_PARENT[c] === j);
      const where = next ? wp(made[j]).lerp(wp(made[next]), 0.3 + 0.4 * rnd())
        // a bone that shares a joint's bend sits on the joint, with no roll to take
        : /share/i.test(name) ? wp(made[j])
          : wp(made[j]).add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.08));
      const leaf = bone(name, where, wq(made[j]));
      flat.updateMatrixWorld(true);
      made[j].attach(leaf);
    }
  }
  for (const j of BODY) {
    const [side, part] = sideOf(j);
    const chain = (scheme.twistChain && scheme.twistChain[side ? part : j]) || [];
    const next = chain.length && BODY.find((c) => JOINT_PARENT[c] === j);
    if (!next) continue;
    let parent = made[j];
    chain.forEach((template, i) => {
      const name = (scheme.prefix || '') + fill(template, side);
      const b = bone(name, wp(made[j]).lerp(wp(made[next]), i / chain.length), wq(made[j]));
      flat.updateMatrixWorld(true);
      parent.attach(b);
      const nub = bone(name, wp(b), wq(b));       // every CC bone ends in a copy of itself
      flat.updateMatrixWorld(true);
      b.attach(nub);
      parent = b;
    });
  }
  let previous = rootBone;
  for (const name of scheme.rootSide || []) {
    const b = bone(name, new THREE.Vector3((rnd() - 0.5) * 0.3, 0, 0), new THREE.Quaternion());
    flat.updateMatrixWorld(true);
    (name.endsWith('root') ? rootBone : previous).attach(b);
    if (name.endsWith('root')) previous = b;
  }

  const out = new THREE.Group();
  out.name = opts.scheme || 'figure';
  const armature = new THREE.Object3D();
  armature.name = 'Armature';
  out.add(armature);
  if (opts.armature === 'scaled') {
    armature.scale.setScalar(0.01);
    armature.rotation.x = -Math.PI / 2;
  }
  out.updateMatrixWorld(true);
  armature.attach(rootBone || made.hips);     // keeps every bone where it stands
  if (opts.model === 'zup-cm') {
    out.scale.setScalar(100);
    out.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, Math.PI, 0));
  } else if (opts.model === 'turned') {
    out.quaternion.setFromEuler(new THREE.Euler(0.4, 2.2, -0.7));
    out.position.set(3, -2, 5);
    out.scale.setScalar(0.37);
  }
  out.updateMatrixWorld(true);
  out.userData.expected = made;
  return out;
}
