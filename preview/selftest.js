// Checks the retarget engine against skeletons built the way other tools
// build them. Run from the preview page with ?selftest, or call
// window.__preview.selfTest() in the console.
import * as THREE from 'three';
import { ALIGN, CHILD, BODY, JOINTS, Pose, Retargeter, autoMap, listBones, sampleMotion } from './engine.js';
import { makeFigure } from './figure.js';

const CASES = [
  { id: 'Mixamo names, bones pointing down their length', twists: 0, opts: { scheme: 'mixamo', axes: 'y' } },
  { id: 'Unreal names, A-pose, centimetres, Z up', twists: 2, opts: { scheme: 'unreal', axes: 'x', pose: 'a', model: 'zup-cm' } },
  { id: 'Daz names, A-pose, twist bones inside the limbs', opts: { scheme: 'daz', axes: 'random', pose: 'a' } },
  { id: 'Blender names, limbs split in two, turned and off centre', opts: { scheme: 'blender', axes: 'y', model: 'turned' } },
  { id: 'Character Creator names, armature scaled 0.01', twists: 4, opts: { scheme: 'cc', axes: 'random', armature: 'scaled' } },
  { id: '3ds Max Biped names', twists: 2, opts: { scheme: 'biped', axes: 'x' } },
  { id: 'VRoid names, steep A-pose', opts: { scheme: 'vroid', axes: 'world', pose: 'a', armsDown: 70 } },
  { id: 'Long legs, short arms', opts: { scheme: 'mixamo', axes: 'y', proportions: { legs: 1.25, arms: 0.8, torso: 0.85 } } },
  { id: 'Short legs, broad, A-pose', opts: { scheme: 'unreal', axes: 'random', pose: 'a', proportions: { legs: 0.75, arms: 1.1, width: 1.3 } } },
  { id: 'Real hands: knuckles fanned, thumb set round the palm, fingers resting curled', opts: { scheme: 'mixamo', axes: 'y', hands: true } },
  { id: 'Character Creator hands, same-named end nubs, A-pose', twists: 4, opts: { scheme: 'cc', axes: 'random', pose: 'a', hands: 'nubs' } },
  { id: 'VRM hands on a steep A-pose', opts: { scheme: 'vroid', axes: 'world', pose: 'a', armsDown: 70, hands: true } },
];

const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const wq = (o) => o.getWorldQuaternion(new THREE.Quaternion());

/**
 * End-to-end check against a real take: load the FBX a preview was exported
 * from, play its own animation on one copy and the preview on another, and
 * compare the shape of the body (distances between joints) through the take.
 */
export async function sourceCheck(fbxUrl, motion) {
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const buf = await (await fetch(fbxUrl)).arrayBuffer();
  const a = new FBXLoader().parse(buf.slice(0), '');
  const b = new FBXLoader().parse(buf, '');
  const clip = a.animations[0];
  const mixer = new THREE.AnimationMixer(a);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  let t0 = Infinity;
  for (const tr of clip.tracks) t0 = Math.min(t0, tr.times[0]);
  const mapA = autoMap(a).map;
  const rt = new Retargeter(b);
  const scale = rt.group.scale.x;
  const names = ['head', 'hips', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot', 'leftLowerArm', 'rightLowerArm',
    'leftLowerLeg', 'rightLowerLeg', 'leftToes', 'rightToes',
    'leftThumb3', 'leftIndex3', 'leftLittle3', 'rightThumb3', 'rightIndex3', 'rightLittle3'].filter((j) => mapA[j] && rt.map[j]);
  const pose = new Pose();
  let worst = 0, worstPair = '', sum = 0, n = 0, travel = 0, prevA = null, prevB = null, moved = 0, movedB = 0;
  // How far each bone is wrung around its own length. Distances between joints
  // cannot see that, and it is exactly what makes an elbow look twisted.
  //
  // Measured as one number per bone: the turn about its own axis relative to
  // its parent. An earlier version of this compared whole rotations between
  // the two rigs, which looked rigorous and was not: the preview turns the
  // body to face front, so the two were expressed in frames a quarter turn
  // apart, and conjugating one by the other inflated every reading until a
  // faithful take measured 180 degrees out. A scalar twist has no frame to be
  // wrong about. Whatever constant each bone comes out with is the reference
  // pose the two rigs were built from; what matters is whether it stays put,
  // so the constant is taken out and what is left is reported.
  const turning = ['leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm', 'leftHand', 'rightHand',
    'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg', 'chest', 'head'].filter((j) => mapA[j] && rt.map[j]);
  // the bone's own length, in its own frame, taken from where its child rests
  const axisOf = (bone) => {
    const kid = bone.children.find((c) => c.isBone);
    const v = kid ? kid.position.clone() : new THREE.Vector3(0, 1, 0);
    return v.lengthSq() < 1e-12 ? new THREE.Vector3(0, 1, 0) : v.normalize();
  };
  const twist = (bone, axis) => {
    const q = bone.quaternion;                       // relative to its parent
    const d = axis.x * q.x + axis.y * q.y + axis.z * q.z;
    const len = Math.abs(d);                         // |d * axis|, axis is unit
    return THREE.MathUtils.radToDeg(2 * Math.atan2(d >= 0 ? len : -len, q.w));
  };
  const wrap = (deg) => ((deg + 180) % 360 + 360) % 360 - 180;
  const axisA = {}, axisB = {}, drift = {};
  for (const j of turning) { axisA[j] = axisOf(mapA[j]); axisB[j] = axisOf(rt.map[j]); drift[j] = []; }
  const steps = 80;
  for (let i = 0; i < steps; i++) {
    const t = (motion.duration * i) / (steps - 1);
    mixer.setTime(t + t0);
    a.updateMatrixWorld(true);
    sampleMotion(motion, t, pose);
    rt.apply(pose);
    rt.group.updateMatrixWorld(true);
    for (const j of turning) drift[j].push([t, wrap(twist(rt.map[j], axisB[j]) - twist(mapA[j], axisA[j]))]);
    const pa = names.map((j) => wp(mapA[j]));
    const pb = names.map((j) => wp(rt.map[j]).divideScalar(scale));
    for (let x = 0; x < names.length; x++) {
      for (let y = x + 1; y < names.length; y++) {
        const d = Math.abs(pa[x].distanceTo(pa[y]) - pb[x].distanceTo(pb[y]));
        sum += d;
        n += 1;
        if (d > worst) { worst = d; worstPair = `${names[x]} to ${names[y]} at ${t.toFixed(2)} s`; }
      }
    }
    const h = names.indexOf('hips');
    if (prevA) {
      travel = Math.max(travel, Math.abs(pa[h].distanceTo(prevA) - pb[h].distanceTo(prevB)));
      moved += pa[h].distanceTo(prevA);
      movedB += pb[h].distanceTo(prevB);
    }
    prevA = pa[h];
    prevB = pb[h];
  }
  // the twist each bone holds against the take, once its constant is removed
  let worstTurn = 0, worstTurnAt = '', turnSum = 0, turnN = 0, worstHold = 0, worstHoldAt = '';
  for (const j of turning) {
    const d = drift[j];
    const mid = d.reduce((acc, [, v]) => acc + v, 0) / d.length;
    if (Math.abs(wrap(mid)) > worstHold) { worstHold = Math.abs(wrap(mid)); worstHoldAt = j; }
    for (const [t, v] of d) {
      const off = Math.abs(wrap(v - mid));
      turnSum += off;
      turnN += 1;
      if (off > worstTurn) { worstTurn = off; worstTurnAt = `${j} at ${t.toFixed(2)} s`; }
    }
  }
  return {
    bones: listBones(b).length, matched: Object.keys(rt.map).length, clipSeconds: +clip.duration.toFixed(2), clipStart: t0,
    meanShapeError: +(sum / n).toFixed(3), worstShapeError: +worst.toFixed(3), worstPair,
    meanTwistErrorDeg: +(turnSum / turnN).toFixed(3), worstTwistErrorDeg: +worstTurn.toFixed(2), worstTwistAt: worstTurnAt,
    biggestRestOffsetDeg: +worstHold.toFixed(1), biggestRestOffsetAt: worstHoldAt,
    hipsTravelled: +moved.toFixed(1), travelRatio: +(movedB / moved).toFixed(4), worstStepTravelError: +travel.toFixed(3),
    leg: +(rt.leg / scale).toFixed(2), ankle: +(rt.ankle / scale).toFixed(2), units: 'the take\'s own units (cm)',
  };
}

/**
 * What the engine does to a character's own hand.
 *
 * The motion is captured on a skeleton whose fingers are five straight spokes
 * lying flat in one plane, thumb included. So the engine must take the bend out
 * of a character's fingers and touch nothing else: where the knuckles sit, how
 * wide they fan, and how far round the palm the thumb is set are the shape of
 * that character's hand, which the motion has no say in. Measured in the hand
 * bone's own frame, so the hand's own alignment does not come into it.
 *
 *   knuckleMovedDeg  how far the engine drags each knuckle from where the rig
 *                    puts it. The thumb is the one that shows: pressing it flat
 *                    into the palm moves it tens of degrees.
 *   bendLeftDeg      the bend still in the fingers past the knuckle once the
 *                    motion's neutral is on them. It must come out near zero.
 *   bendInRigDeg     the bend the rig had to begin with. If this is small the
 *                    figure has no real hands and the check proves nothing.
 */
export function handCheck(rt, motion) {
  const seg = (s, f, i) => `${s}${f}${i}`;
  const deg = (a, b) => THREE.MathUtils.radToDeg(a.angleTo(b));
  const dirs = () => {
    const out = {};
    for (const s of ['left', 'right']) {
      const hand = rt.map[`${s}Hand`];
      if (!hand) continue;
      const inv = hand.getWorldQuaternion(new THREE.Quaternion()).invert();
      for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
        for (let i = 1; i <= 3; i++) {
          const b = rt.map[seg(s, f, i)];
          const c = b && (rt.map[seg(s, f, i + 1)] || b.children.find((o) => o.isBone));
          if (!c) continue;
          const v = wp(c).sub(wp(b));
          if (v.lengthSq() > 1e-12) out[seg(s, f, i)] = v.normalize().applyQuaternion(inv);
        }
      }
    }
    return out;
  };
  rt.setReference(null);                      // the rig exactly as it was modelled
  rt.reset();
  rt.group.updateMatrixWorld(true);
  const was = dirs();
  rt.setReference(motion.rest);
  rt.apply(new Pose());                       // every joint at the motion's neutral
  rt.group.updateMatrixWorld(true);
  const now = dirs();

  let moved = 0, movedAt = '', left = 0, leftAt = '', inRig = 0, fingers = 0;
  for (const j of Object.keys(now)) {
    if (!was[j]) continue;
    const root = now[j.slice(0, -1) + '1'];
    if (j.endsWith('1')) {
      fingers += 1;
      if (deg(was[j], now[j]) > moved) { moved = deg(was[j], now[j]); movedAt = j; }
      if (was[j.slice(0, -1) + '3']) inRig = Math.max(inRig, deg(was[j], was[j.slice(0, -1) + '3']));
    } else if (root) {
      if (deg(root, now[j]) > left) { left = deg(root, now[j]); leftAt = j; }
    }
  }
  return {
    knuckles: fingers,
    knuckleMovedDeg: +moved.toFixed(3), knuckleMovedAt: movedAt,
    bendLeftDeg: +left.toFixed(3), bendLeftAt: leftAt,
    bendInRigDeg: +inRig.toFixed(1),
    ok: fingers === 10 && inRig > 25 && moved < 0.5 && left < 0.5,
  };
}

export function selfTest(motions) {
  const pose = new Pose();
  const want = new THREE.Vector3();
  const results = [];
  for (const c of CASES) {
    const fig = makeFigure(c.opts);
    const expected = fig.userData.expected;
    let rt;
    try {
      rt = new Retargeter(fig);
    } catch (e) {
      results.push({ id: c.id, ok: false, error: e.message });
      continue;
    }
    const wrong = BODY.filter((j) => rt.map[j] !== expected[j])
      .map((j) => `${j}: got ${rt.map[j] ? rt.map[j].name : 'nothing'}, wanted ${expected[j].name}`);
    const ref = new Retargeter(makeFigure({ proportions: c.opts.proportions, hands: c.opts.hands }));
    // What the engine makes of a hand that is shaped like a real one.
    const hands = c.opts.hands ? handCheck(rt, motions[0]) : null;
    if (c.opts.hands) ref.setReference(motions[0].rest);
    // A limb can point the right way and still be wrung around its own
    // length, which a direction check cannot see but which twists the skin.
    // So hang a 25 cm arm off each limb, square to the bone, and watch where
    // it ends up: on two rigs of the same figure it must land in the same place.
    const probe = (r) => {
      const out = {};
      r.reset();
      r.group.updateMatrixWorld(true);
      for (const j of Object.keys(ALIGN)) {
        if (!r.map[j] || !r.map[CHILD[j]]) continue;
        const dir = wp(r.map[CHILD[j]]).sub(wp(r.map[j])).normalize();
        const ref2 = Math.abs(dir.z) < 0.95 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
        const arm = ref2.addScaledVector(dir, -ref2.dot(dir)).normalize().multiplyScalar(0.25);
        out[j] = { rest: r.map[j].getWorldQuaternion(new THREE.Quaternion()).invert(), arm };
      }
      return out;
    };
    // Twist bones must be picked up where a rig has them, and must sit exactly
    // at rest whenever the limb below them has not rolled: anything else means
    // they are drifting rather than sharing.
    rt.reset();
    rt.group.updateMatrixWorld(true);
    rt.apply(new Pose());
    const twistAtRest = rt.twists.reduce((w, t) =>
      Math.max(w, THREE.MathUtils.radToDeg(t.bone.quaternion.angleTo(t.rest))), 0);
    // A rig with twist bones hands all of a forearm's roll down to them and the
    // reference (which has none) keeps half on the forearm, by design. Compare
    // the two under the same rule, and check the rule itself separately below.
    ref.forearms.forEach((f, i) => { if (rt.forearms[i]) f.keep = rt.forearms[i].keep; });
    const forearmTwisted = rt.forearms.length > 0 && rt.forearms.every((f) => f.keep === 0);
    // In the neutral pose just applied: how the forearm sits on its upper arm,
    // and the forearm's own length, in the forearm's own frame.
    const elbowRest = {};
    for (const side of ['left', 'right']) {
      const U = rt.map[`${side}UpperArm`], L = rt.map[`${side}LowerArm`], H = rt.map[CHILD[`${side}LowerArm`]];
      if (!U || !L || !H) continue;
      const qL = L.getWorldQuaternion(new THREE.Quaternion());
      elbowRest[side] = [U, L, U.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(qL),
        wp(H).sub(wp(L)).applyQuaternion(qL.clone().invert()).normalize()];
    }
    const pa = probe(rt);
    const pb = probe(ref);
    const tip = (r, p, j) => wp(r.map[j]).add(
      p[j].arm.clone().applyQuaternion(r.map[j].getWorldQuaternion(new THREE.Quaternion()).multiply(p[j].rest)));
    let maxPos = 0, maxAngle = 0, maxRoll = 0, lowest = Infinity, elbowRoll = 0;
    const rel = new THREE.Quaternion(), axis = new THREE.Vector3();
    for (const m of motions) {
      for (let i = 0; i < 16; i++) {
        sampleMotion(m, (m.duration * (i + 0.5)) / 16, pose);
        rt.apply(pose);
        ref.apply(pose);
        rt.group.updateMatrixWorld(true);
        ref.group.updateMatrixWorld(true);
        // with twist bones, an elbow bends and never rolls: the forearm, seen
        // from its upper arm, may turn only about an axis across it
        if (forearmTwisted) {
          for (const [U, L, rest0, along] of Object.values(elbowRest)) {
            // how the forearm has turned on its upper arm since the neutral pose, in its own frame
            rel.copy(rest0).invert().multiply(U.getWorldQuaternion(new THREE.Quaternion()).invert()
              .multiply(L.getWorldQuaternion(new THREE.Quaternion())));
            axis.copy(along);
            const d = axis.x * rel.x + axis.y * rel.y + axis.z * rel.z;
            const tw = new THREE.Quaternion(axis.x * d, axis.y * d, axis.z * d, rel.w).normalize();
            elbowRoll = Math.max(elbowRoll, THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(tw.w)))));
          }
        }
        for (const j of c.opts.hands ? JOINTS : BODY) {
          if (!ref.map[j] || !(rt.map[j] || expected[j])) continue;
          const p = wp(rt.map[j] || expected[j]);
          maxPos = Math.max(maxPos, p.distanceTo(wp(ref.map[j])));
          if (/Foot|Toes/.test(j)) lowest = Math.min(lowest, p.y);
        }
        for (const j of Object.keys(pa)) {
          if (pb[j]) maxRoll = Math.max(maxRoll, tip(rt, pa, j).distanceTo(tip(ref, pb, j)));
        }
        for (const j of Object.keys(ALIGN)) {
          if (!rt.map[j] || !rt.map[CHILD[j]]) continue;
          const dir = wp(rt.map[CHILD[j]]).sub(wp(rt.map[j])).normalize();
          want.fromArray(ALIGN[j]).applyQuaternion(pose.quats[BODY.indexOf(j)]);
          maxAngle = Math.max(maxAngle, THREE.MathUtils.radToDeg(dir.angleTo(want)));
        }
      }
    }
    const posLimit = c.opts.pose === 'a' ? 0.02 : 0.002;
    results.push({
      id: c.id,
      // 8 mm at the end of a 25 cm arm is under 2 degrees of roll
      ok: wrong.length === 0 && maxAngle < 0.2 && maxPos < posLimit && maxRoll < 0.008 && (!hands || hands.ok)
        && twistAtRest < 0.01 && rt.twists.length === (c.twists ?? rt.twists.length) && elbowRoll < 0.5,
      twistBones: rt.twists.length,
      twistAtRestDeg: +twistAtRest.toFixed(4),
      ...(forearmTwisted ? { elbowRollDeg: +elbowRoll.toFixed(3) } : {}),
      matched: `${BODY.length - wrong.length}/${BODY.length}`,
      wrong,
      ...(hands ? { hands } : {}),
      limbAngleErrorDeg: +maxAngle.toFixed(4),
      jointOffsetMm: +(maxPos * 1000).toFixed(2),
      rollOffsetMm: +(maxRoll * 1000).toFixed(2),
      lowestFootJointMm: +(lowest * 1000).toFixed(1),
    });
  }
  results.push(standCheck(motions[0]));
  return { ok: results.every((r) => r.ok), results };
}

/**
 * A character must come out the same wherever it was standing when it was
 * given a new animation.
 *
 * The viewer stands each performer on a wrapper it can slide and turn, and
 * half of a pair is turned a long way round to face its partner. The reference
 * pose was being measured through that turn, so picking another animation
 * while a pair was up left the performer with limbs straightened towards the
 * wrong front: arms pinned to the body and wrung, on every animation after
 * it, until the page was reloaded. None of the rigs above could show it,
 * because none of them was ever stood anywhere but the origin.
 */
export function standCheck(motion) {
  const opts = { scheme: 'mixamo', axes: 'y', hands: true };
  const open = new Retargeter(makeFigure(opts));
  const stood = new Retargeter(makeFigure(opts));
  const stand = new THREE.Group();
  stand.add(stood.group);
  // as a pair leaves it: turned most of the way round and off to one side
  stand.position.set(1.1, 0, -0.7);
  stand.rotation.y = 2.6;
  stand.updateMatrixWorld(true);
  open.setReference(motion.rest);
  stood.setReference(motion.rest);
  // and then put back, which is what loading a single animation does
  stand.position.set(0, 0, 0);
  stand.rotation.y = 0;
  const pose = new Pose();
  let worstDeg = 0, worstMm = 0, at = '';
  for (let i = 0; i < 12; i++) {
    sampleMotion(motion, (motion.duration * (i + 0.5)) / 12, pose);
    open.apply(pose);
    stood.apply(pose);
    open.group.updateMatrixWorld(true);
    stand.updateMatrixWorld(true);
    for (const j of JOINTS) {
      if (!open.map[j] || !stood.map[j]) continue;
      const deg = THREE.MathUtils.radToDeg(wq(open.map[j]).angleTo(wq(stood.map[j])));
      const mm = wp(open.map[j]).distanceTo(wp(stood.map[j])) * 1000;
      if (deg > worstDeg) { worstDeg = deg; at = j; }
      worstMm = Math.max(worstMm, mm);
    }
  }
  return {
    id: 'Given a new animation while stood turned and off to one side of the stage',
    ok: stood.group.parent === stand && worstDeg < 0.05 && worstMm < 0.5,
    worstJointTurnDeg: +worstDeg.toFixed(3),
    worstJointAt: at,
    worstJointOffsetMm: +worstMm.toFixed(2),
  };
}
