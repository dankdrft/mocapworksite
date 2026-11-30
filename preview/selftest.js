// Checks the retarget engine against skeletons built the way other tools
// build them. Run from the preview page with ?selftest, or call
// window.__preview.selfTest() in the console.
import * as THREE from 'three';
import { ALIGN, CHILD, BODY, Pose, Retargeter, autoMap, listBones, sampleMotion } from './engine.js';
import { makeFigure } from './figure.js';

const CASES = [
  { id: 'Mixamo names, bones pointing down their length', opts: { scheme: 'mixamo', axes: 'y' } },
  { id: 'Unreal names, A-pose, centimetres, Z up', opts: { scheme: 'unreal', axes: 'x', pose: 'a', model: 'zup-cm' } },
  { id: 'Daz names, A-pose, twist bones inside the limbs', opts: { scheme: 'daz', axes: 'random', pose: 'a' } },
  { id: 'Blender names, limbs split in two, turned and off centre', opts: { scheme: 'blender', axes: 'y', model: 'turned' } },
  { id: 'Character Creator names, armature scaled 0.01', opts: { scheme: 'cc', axes: 'random', armature: 'scaled' } },
  { id: '3ds Max Biped names', opts: { scheme: 'biped', axes: 'x' } },
  { id: 'VRoid names, steep A-pose', opts: { scheme: 'vroid', axes: 'world', pose: 'a', armsDown: 70 } },
  { id: 'Long legs, short arms', opts: { scheme: 'mixamo', axes: 'y', proportions: { legs: 1.25, arms: 0.8, torso: 0.85 } } },
  { id: 'Short legs, broad, A-pose', opts: { scheme: 'unreal', axes: 'random', pose: 'a', proportions: { legs: 0.75, arms: 1.1, width: 1.3 } } },
];

const wp = (o) => o.getWorldPosition(new THREE.Vector3());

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
  const steps = 80;
  for (let i = 0; i < steps; i++) {
    const t = (motion.duration * i) / (steps - 1);
    mixer.setTime(t + t0);
    a.updateMatrixWorld(true);
    sampleMotion(motion, t, pose);
    rt.apply(pose);
    rt.group.updateMatrixWorld(true);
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
  return {
    bones: listBones(b).length, matched: Object.keys(rt.map).length, clipSeconds: +clip.duration.toFixed(2), clipStart: t0,
    meanShapeError: +(sum / n).toFixed(3), worstShapeError: +worst.toFixed(3), worstPair,
    hipsTravelled: +moved.toFixed(1), travelRatio: +(movedB / moved).toFixed(4), worstStepTravelError: +travel.toFixed(3),
    leg: +(rt.leg / scale).toFixed(2), ankle: +(rt.ankle / scale).toFixed(2), units: 'the take\'s own units (cm)',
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
    const ref = new Retargeter(makeFigure({ proportions: c.opts.proportions }));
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
    const pa = probe(rt);
    const pb = probe(ref);
    const tip = (r, p, j) => wp(r.map[j]).add(
      p[j].arm.clone().applyQuaternion(r.map[j].getWorldQuaternion(new THREE.Quaternion()).multiply(p[j].rest)));
    let maxPos = 0, maxAngle = 0, maxRoll = 0, lowest = Infinity;
    for (const m of motions) {
      for (let i = 0; i < 16; i++) {
        sampleMotion(m, (m.duration * (i + 0.5)) / 16, pose);
        rt.apply(pose);
        ref.apply(pose);
        rt.group.updateMatrixWorld(true);
        ref.group.updateMatrixWorld(true);
        for (const j of BODY) {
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
      ok: wrong.length === 0 && maxAngle < 0.2 && maxPos < posLimit && maxRoll < 0.008,
      matched: `${BODY.length - wrong.length}/${BODY.length}`,
      wrong,
      limbAngleErrorDeg: +maxAngle.toFixed(4),
      jointOffsetMm: +(maxPos * 1000).toFixed(2),
      rollOffsetMm: +(maxRoll * 1000).toFixed(2),
      lowestFootJointMm: +(lowest * 1000).toFixed(1),
    });
  }
  return { ok: results.every((r) => r.ok), results };
}
