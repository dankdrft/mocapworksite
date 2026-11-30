// Loading characters: the house mannequin, and whatever a visitor brings.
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

/** The character the site shows until a visitor loads their own, ready to be posed. */
export async function loadMannequin() {
  const res = await fetch(new URL('./assets/mannequin.glb', import.meta.url));
  if (!res.ok) throw new Error(`The mannequin could not be loaded (${res.status}).`);
  return new Retargeter(await parseGltf(await res.arrayBuffer()));
}
