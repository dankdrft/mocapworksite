// Loading characters: the house mannequin, and whatever a visitor brings.
import * as THREE from 'three';
import { Retargeter } from './engine.js';

// keep this version in step with the import map in the pages
export const DRACO = 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/';

const TEXTURE_SLOTS = ['map', 'normalMap', 'bumpMap', 'specularMap', 'emissiveMap', 'alphaMap', 'aoMap',
  'roughnessMap', 'metalnessMap', 'displacementMap', 'lightMap'];

/** Make a freshly loaded model presentable: it must have normals, and no texture slot may point at nothing. */
export function tidy(object) {
  object.traverse((o) => {
    if (!o.isMesh) return;
    if (o.geometry && !o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    for (const m of [].concat(o.material)) {
      if (!m) continue;
      for (const slot of TEXTURE_SLOTS) {
        const img = m[slot] && m[slot].image;
        // a texture that never arrived, or the one-pixel stand-in for a file the visitor did not include
        if (m[slot] && (!img || ((img.width || 0) <= 1 && (img.height || 0) <= 1))) {
          m[slot] = null;
          m.needsUpdate = true;
        }
      }
    }
  });
  return object;
}

function patch(bytes, lead, text, at, to) {
  // find `lead` bytes followed by `text`, and change the character at `at` of the text
  const pat = [...lead, ...[...text].map((c) => c.charCodeAt(0))];
  let n = 0;
  for (let i = bytes.indexOf(pat[0]); i !== -1 && i <= bytes.length - pat.length; i = bytes.indexOf(pat[0], i + 1)) {
    let hit = true;
    for (let k = 1; k < pat.length; k++) if (bytes[i + k] !== pat[k]) { hit = false; break; }
    if (hit) { bytes[i + lead.length + at] = to.charCodeAt(0); n += 1; }
  }
  return n;
}

/**
 * Look at an FBX before the loader does, and lighten it in place.
 *
 * A character from Character Creator, iClone, Daz or a game pipeline often
 * carries hundreds of facial morphs and a baked animation. Neither is used
 * here (the preview drives the skeleton), and unpacking them is what runs a
 * browser tab out of memory. Both are switched off by renaming their records
 * so the loader passes over them. Returns { binary, version, morphs, curves }.
 */
export function prepareFbx(buffer) {
  const bytes = new Uint8Array(buffer);
  const magic = 'Kaydara FBX Binary  ';
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) return { binary: false, version: null, morphs: 0, curves: 0 };
  }
  const version = new DataView(buffer).getUint32(23, true);
  // a set of blend shapes: a Deformer whose type is the string "BlendShape" ('S', length 10)
  const morphs = patch(bytes, [0x53, 10, 0, 0, 0], 'BlendShape', 9, 'X');
  // animation curves: records named "AnimationCurve" (a one-byte length, 14, then the name)
  const curves = patch(bytes, [14], 'AnimationCurve', 13, 'X');
  return { binary: true, version, morphs, curves };
}

/**
 * Scale down oversized textures before anything is drawn, one at a time, so
 * a character with dozens of 4K or 8K maps does not exhaust graphics memory.
 * Colour maps keep up to `colour` pixels a side, every other map up to `other`.
 * Returns how many were reduced.
 */
export async function shrinkTextures(object, { colour = 2048, other = 1024, onProgress } = {}) {
  const limits = new Map();
  object.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (!m) continue;
      for (const slot of TEXTURE_SLOTS) {
        const t = m[slot];
        if (!t || !t.image) continue;
        const cap = slot === 'map' || slot === 'emissiveMap' ? colour : other;
        limits.set(t, Math.max(limits.get(t) || 0, cap));
      }
    }
  });
  let done = 0, reduced = 0;
  for (const [tex, cap] of limits) {
    done += 1;
    const img = tex.image;
    const w = img.naturalWidth || img.width || 0, h = img.naturalHeight || img.height || 0;
    if (Math.max(w, h) > cap) {
      const k = cap / Math.max(w, h);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      tex.image = canvas;
      tex.needsUpdate = true;
      if (typeof img.close === 'function') img.close();
      else if (img.src && String(img.src).startsWith('blob:')) { URL.revokeObjectURL(img.src); img.removeAttribute('src'); }
      reduced += 1;
      if (onProgress) onProgress(done, limits.size);
      await new Promise((r) => setTimeout(r));          // let the page breathe between big images
    }
  }
  return reduced;
}

export async function parseGltf(buffer, manager) {
  const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/DRACOLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader(manager);
  loader.setDRACOLoader(new DRACOLoader(manager).setDecoderPath(DRACO));
  loader.setMeshoptDecoder(MeshoptDecoder);
  return tidy((await loader.parseAsync(buffer, '')).scene);
}

/**
 * Give the mannequin's arms twist bones, as a game rig has (the Unreal
 * mannequin and MetaHumans carry upper-arm and forearm twist bones), so a
 * turned arm turns along its length instead of wringing at one joint.
 *
 * The mannequin was built with an upper arm, a forearm and a hand and nothing
 * between, so all of a forearm's turn could only show at the elbow and all of
 * an upper arm's at the shoulder, where it wrung like a sweet wrapper with the
 * arm overhead. This hangs `count` bones evenly along each upper arm and each
 * forearm and shares the bone's skin out among them by how far along it each
 * point sits. At rest every one of them sits exactly where its bone does (its
 * inverse bind is the bone's shifted by its own offset), so the mesh is
 * unchanged until something turns them; the retargeter then turns each by its
 * share of the roll. Upper-arm ones are marked (`userData.upperTwist` = share)
 * for the retargeter to find. Returns how many bones it added.
 */
function addArmTwist(root, count = 3) {
  let mesh = null;
  root.traverse((o) => { if (o.isSkinnedMesh && !mesh) mesh = o; });
  if (!mesh || !mesh.skeleton) return 0;
  const geo = mesh.geometry;
  const pos = geo.attributes.position, idx = geo.attributes.skinIndex, wt = geo.attributes.skinWeight;
  if (!pos || !idx || !wt || pos.isInterleavedBufferAttribute || idx.isInterleavedBufferAttribute
      || wt.isInterleavedBufferAttribute || wt.normalized || !(wt.array instanceof Float32Array)
      || pos.itemSize !== 3 || idx.itemSize !== 4 || wt.itemSize !== 4) return 0;
  const old = mesh.skeleton;
  const bones = old.bones.slice();
  const inverses = old.boneInverses.map((x) => x.clone());
  const find = (name) => bones.findIndex((b) => b.name === name);
  const inMesh = (i) => new THREE.Vector3()
    .setFromMatrixPosition(new THREE.Matrix4().copy(inverses[i]).invert())
    .applyMatrix4(mesh.bindMatrixInverse);
  const I = idx.array, W = wt.array, P = pos.array;
  const v = new THREE.Vector3();
  let added = 0;
  const limbs = [['Arm', 'ForeArm', 'ArmTwist', true], ['ForeArm', 'Hand', 'ForeArmTwist', false]];
  for (const side of ['Left', 'Right']) for (const [from, to, label, upper] of limbs) {
    const iF = find(`${side}${from}`), iH = find(`${side}${to}`);
    if (iF < 0 || iH < 0 || bones[iH].parent !== bones[iF]) continue;
    const F = bones[iF], H = bones[iH];
    const elbow = inMesh(iF), span = inMesh(iH).sub(elbow), reach = span.lengthSq();
    if (reach < 1e-12) continue;
    const station = [iF];
    for (let k = 1; k <= count; k++) {
      const t = new THREE.Bone();
      t.name = `${side}${label}${k}`;
      t.position.copy(H.position).multiplyScalar(k / (count + 1));
      if (upper) t.userData.upperTwist = k / (count + 1);
      F.add(t);
      t.updateMatrix();
      bones.push(t);
      inverses.push(new THREE.Matrix4().copy(t.matrix).invert().multiply(inverses[iF]));
      station.push(bones.length - 1);
      added += 1;
    }
    for (let i = 0; i < pos.count; i++) {
      let slot = -1;
      for (let k = 0; k < 4; k++) if (I[4 * i + k] === iF && W[4 * i + k] > 0) { slot = k; break; }
      if (slot < 0) continue;
      v.set(P[3 * i], P[3 * i + 1], P[3 * i + 2]).sub(elbow);
      const s = Math.min(Math.max(v.dot(span) / reach, 0), 1) * (count + 1);   // in stations
      const a = Math.min(Math.floor(s), count);
      const frac = a === count ? 0 : s - a;
      const w = W[4 * i + slot];
      const inf = [];
      for (let k = 0; k < 4; k++) if (k !== slot && W[4 * i + k] > 0) inf.push([I[4 * i + k], W[4 * i + k]]);
      inf.push([station[a], w * (1 - frac)]);
      if (frac > 0) inf.push([station[a + 1], w * frac]);
      inf.sort((x, y) => y[1] - x[1]);
      const top = inf.slice(0, 4);
      const total = top.reduce((sum, x) => sum + x[1], 0) || 1;
      for (let k = 0; k < 4; k++) {
        I[4 * i + k] = k < top.length ? top[k][0] : 0;
        W[4 * i + k] = k < top.length ? top[k][1] / total : 0;
      }
    }
  }
  if (!added) return 0;
  idx.needsUpdate = true;
  wt.needsUpdate = true;
  mesh.bind(new THREE.Skeleton(bones, inverses), mesh.bindMatrix);
  old.dispose();
  return added;
}

/**
 * Give the mannequin's shoulders a cap bone, the corrective a game rig carries
 * over the joint, so an arm lifted overhead does not crush the shoulder.
 *
 * The skin over the joint went from the chest to the upper arm within a few
 * centimetres, so with the arm up it folded in one sharp step: the round of the
 * shoulder caved in and the arm pinched where it meets the chest. The cap bone
 * sits on the shoulder joint, hangs from the collarbone and is turned half as far
 * as the upper arm (the retargeter does that), and the skin within `reach` of the
 * joint (as a share of the upper arm's length) is handed to it: most of it right
 * at the joint, less and less further off. The bend is then taken in two steps.
 * At rest the cap sits exactly where the upper arm bone does, so the mesh is
 * unchanged until the arm moves. Returns how many bones it added.
 */
function addShoulderCap(root, reach = 0.55, most = 0.85) {
  let mesh = null;
  root.traverse((o) => { if (o.isSkinnedMesh && !mesh) mesh = o; });
  if (!mesh || !mesh.skeleton) return 0;
  const geo = mesh.geometry;
  const pos = geo.attributes.position, idx = geo.attributes.skinIndex, wt = geo.attributes.skinWeight;
  if (!pos || !idx || !wt || pos.isInterleavedBufferAttribute || idx.isInterleavedBufferAttribute
      || wt.isInterleavedBufferAttribute || wt.normalized || !(wt.array instanceof Float32Array)
      || pos.itemSize !== 3 || idx.itemSize !== 4 || wt.itemSize !== 4) return 0;
  const old = mesh.skeleton;
  const bones = old.bones.slice();
  const inverses = old.boneInverses.map((x) => x.clone());
  const find = (name) => bones.findIndex((b) => b.name === name);
  const inMesh = (i) => new THREE.Vector3()
    .setFromMatrixPosition(new THREE.Matrix4().copy(inverses[i]).invert())
    .applyMatrix4(mesh.bindMatrixInverse);
  const I = idx.array, W = wt.array, P = pos.array;
  const v = new THREE.Vector3();
  let added = 0;
  for (const side of ['Left', 'Right']) {
    const iC = find(`${side}Shoulder`), iA = find(`${side}Arm`), iE = find(`${side}ForeArm`);
    if (iC < 0 || iA < 0 || iE < 0 || bones[iA].parent !== bones[iC]) continue;
    const A = bones[iA];
    const joint = inMesh(iA);
    const along = inMesh(iE).sub(joint);
    const far = reach * along.length();
    if (far < 1e-6) continue;
    // Only the top and the outside of the shoulder are handed over. The armpit and
    // the chest under it close up well enough as they are, and folded when they
    // were made to follow the cap (Party at 62.5 s, hands on the chest).
    const iN = find('Neck'), iS = bones.indexOf(bones[iC].parent);
    let up = null;
    if (iN >= 0 && iS >= 0) {
      along.normalize();
      up = inMesh(iN).sub(inMesh(iS));
      up.addScaledVector(along, -up.dot(along));
      if (up.lengthSq() < 1e-12) up = null; else up.normalize();
    }
    const cap = new THREE.Bone();
    cap.name = `${side}ShoulderCorrective`;       // "corrective": the bone matcher leaves helpers alone
    cap.position.copy(A.position);
    cap.quaternion.copy(A.quaternion);
    cap.scale.copy(A.scale);
    cap.userData.shoulderCap = true;
    bones[iC].add(cap);
    cap.updateMatrix();
    bones.push(cap);
    inverses.push(inverses[iA].clone());
    const iCap = bones.length - 1;
    added += 1;
    for (let i = 0; i < pos.count; i++) {
      const d = v.set(P[3 * i], P[3 * i + 1], P[3 * i + 2]).distanceTo(joint) / far;
      if (d >= 1) continue;
      let share = most * (1 - d * d) * (1 - d * d);         // most at the joint, none at `reach`
      if (up) share *= THREE.MathUtils.smoothstep(v.sub(joint).dot(up) / far, -0.3, 0.05);   // none below the joint
      if (share < 1e-4) continue;
      const inf = [[iCap, share]];
      for (let k = 0; k < 4; k++) if (W[4 * i + k] > 0) inf.push([I[4 * i + k], W[4 * i + k] * (1 - share)]);
      inf.sort((x, y) => y[1] - x[1]);
      const top = inf.slice(0, 4);
      const total = top.reduce((sum, x) => sum + x[1], 0) || 1;
      for (let k = 0; k < 4; k++) {
        I[4 * i + k] = k < top.length ? top[k][0] : 0;
        W[4 * i + k] = k < top.length ? top[k][1] / total : 0;
      }
    }
  }
  if (!added) return 0;
  idx.needsUpdate = true;
  wt.needsUpdate = true;
  mesh.bind(new THREE.Skeleton(bones, inverses), mesh.bindMatrix);
  old.dispose();
  return added;
}

/** The character the site shows until a visitor loads their own, ready to be posed. */
export async function loadMannequin() {
  const res = await fetch(new URL('./assets/mannequin.glb', import.meta.url));
  if (!res.ok) throw new Error(`The mannequin could not be loaded (${res.status}).`);
  const model = await parseGltf(await res.arrayBuffer());
  addArmTwist(model);
  addShoulderCap(model);
  return new Retargeter(model);
}
