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
