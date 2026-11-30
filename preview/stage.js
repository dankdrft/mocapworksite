// The 3D stage: floor, lights, camera, and the loop that plays a motion on
// whatever character is standing on it. The preview page uses it with mouse
// controls; the home page hero uses it as a backdrop that takes no input.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { JOINTS, JOINT_PARENT, Player } from './engine.js';

const INK = 0x0b0b0b;
const ACCENT = 0xa3e635;
const CELL = 0.5;

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();

/** A stick figure drawn through a character's matched joints. */
class BoneLines extends THREE.LineSegments {
  constructor() {
    super(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true, opacity: 0.9 }));
    this.renderOrder = 10;
    this.frustumCulled = false;
    this.pairs = [];
  }

  setMap(map) {
    this.pairs = [];
    for (const j of JOINTS) {
      if (!map[j]) continue;
      let p = JOINT_PARENT[j];
      while (p && !map[p]) p = JOINT_PARENT[p];
      if (p) this.pairs.push([map[p], map[j]]);
    }
    this.geometry.dispose();
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pairs.length * 6), 3));
  }

  refresh() {
    const a = this.geometry.attributes.position;
    if (!a) return;
    this.pairs.forEach(([p, c], i) => {
      p.getWorldPosition(_v);
      a.setXYZ(i * 2, _v.x, _v.y, _v.z);
      c.getWorldPosition(_v);
      a.setXYZ(i * 2 + 1, _v.x, _v.y, _v.z);
    });
    a.needsUpdate = true;
  }
}

export class Stage {
  /**
   * @param {HTMLElement} el  the element to fill
   * @param {object} [opts]
   *   transparent    let the page show through behind the floor
   *   controls       false for a backdrop that takes no mouse input
   *   maxPixelRatio  cap on device pixel ratio (default 2)
   */
  constructor(el, opts = {}) {
    this.el = el;
    this.player = new Player();
    this.retargeter = null;
    this.onFrame = null;
    this.follow = true;
    this.shift = { x: 0, y: 0 };
    this._bonesWanted = false;
    this._running = false;
    this.partner = null;
    this.spread = 0;          // extra metres between a pair, on top of where they stood

    const r = new THREE.WebGLRenderer({ antialias: true, alpha: !!opts.transparent, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio || 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.domElement.style.cssText = 'display:block;width:100%;height:100%;outline:none';
    el.appendChild(r.domElement);
    this.renderer = r;

    const scene = new THREE.Scene();
    if (!opts.transparent) scene.background = new THREE.Color(INK);
    scene.fog = new THREE.Fog(INK, 8, 22);
    const pmrem = new THREE.PMREMGenerator(r);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
    camera.position.set(1.9, 1.3, 3.9);
    this.camera = camera;
    this.focusHeight = 0.92;
    const controls = new OrbitControls(camera, r.domElement);
    controls.target.set(0, this.focusHeight, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.enablePan = false;
    controls.minDistance = 1.4;
    controls.maxDistance = 14;
    controls.maxPolarAngle = Math.PI * 0.53;
    controls.enabled = opts.controls !== false;
    if (!controls.enabled) r.domElement.style.pointerEvents = 'none';
    controls.update();
    this.controls = controls;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x20201c, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    const sc = key.shadow.camera;
    sc.left = -2.4; sc.right = 2.4; sc.top = 2.8; sc.bottom = -1.2; sc.near = 0.5; sc.far = 14;
    scene.add(key, key.target);
    this.key = key;
    this.keyOffset = new THREE.Vector3(2.2, 5.2, 3.4);
    const rim = new THREE.DirectionalLight(0xdfe9c8, 1.6);
    scene.add(rim, rim.target);
    this.rim = rim;
    this.rimOffset = new THREE.Vector3(-3, 2.6, -4);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.5 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    const grid = new THREE.GridHelper(80, 80 / CELL, 0x3a3a3a, 0x1e1e1e);
    grid.material.transparent = true;
    grid.material.opacity = 0.9;
    grid.position.y = 0.001;
    scene.add(ground, grid);
    this.ground = ground;
    this.grid = grid;

    this.lines = new BoneLines();
    this.lines.visible = false;
    scene.add(this.lines);

    this._resize = () => {
      const w = Math.max(el.clientWidth, 1), h = Math.max(el.clientHeight, 1);
      r.setSize(w, h, false);
      camera.aspect = w / h;
      if (this.shift.x || this.shift.y) camera.setViewOffset(w, h, this.shift.x * w, this.shift.y * h, w, h);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    };
    this._observer = new ResizeObserver(this._resize);
    this._observer.observe(el);
    this._resize();
    this.setRunning(true);
  }

  /** Start or stop drawing frames (stop it while the stage is off screen). */
  setRunning(on) {
    if (on === this._running) return;
    this._running = on;
    this._last = performance.now();
    this.renderer.setAnimationLoop(on ? (now) => {
      const dt = Math.min(Math.max((now - this._last) / 1000, 0), 0.1);
      this._last = now;
      this.update(dt);
      this.render();
    } : null);
  }

  /**
   * Slide the picture sideways or up without turning the camera: x = 0.25
   * puts the character a quarter of the width left of centre.
   */
  setShift(x, y = 0) {
    this.shift = { x, y };
    this._resize();
  }

  /** Place the camera around the point it follows: distance, height above the floor, and angle round it in radians. */
  frame({ distance = 4.4, height = 1.3, yaw = 0.45, focusHeight = this.focusHeight, fov = this.camera.fov } = {}) {
    this.focusHeight = focusHeight;
    this.camera.fov = fov;
    const t = this.controls.target;
    t.y = focusHeight;
    this.camera.position.set(t.x + Math.sin(yaw) * distance, height, t.z + Math.cos(yaw) * distance);
    this.camera.lookAt(t);
    this._resize();
  }

  /** Stand a character (a Retargeter) on the stage, replacing the one there. */
  setCharacter(retargeter) {
    if (this.retargeter) this.scene.remove(this.retargeter.group);
    this.retargeter = retargeter;
    let meshes = 0;
    retargeter.character.traverse((o) => {
      if (o.isMesh) {
        meshes += 1;
        o.castShadow = true;
        o.frustumCulled = false;         // a skinned mesh walks away from where its bounds were measured
      }
      if (o.isLight || o.isCamera) o.visible = false;
    });
    this.hasMeshes = meshes > 0;
    if (this.player.motion) retargeter.setReference(this.player.motion.rest);
    this.scene.add(retargeter.group);
    this.lines.setMap(retargeter.map);
    this._applyBones();
    this.update(0);
    this.snapCamera();
  }

  /**
   * Stand the other half of a two-person recording beside this one.
   *
   * Both takes were normalised on export to start at the origin facing front,
   * which is right for watching one and would stand them inside each other
   * here. Each file carries where its performer actually stood, so the second
   * is put back at the offset and turn that separates them. The character's
   * own group already carries the turn that stands it upright, so the
   * placement goes on a wrapper around it rather than on the group itself.
   *
   * @param {Retargeter|null} retargeter  null takes the partner away
   * @param {object} [motion]  what the partner performs
   */
  setPartner(retargeter, motion) {
    if (this.partner) {
      this.scene.remove(this.partner.stand);
      this.partner = null;
    }
    if (!retargeter || !motion) return;

    retargeter.character.traverse((o) => {
      if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; }
      if (o.isLight || o.isCamera) o.visible = false;
    });
    retargeter.setReference(motion.rest);
    retargeter.inPlace = this.retargeter ? this.retargeter.inPlace : false;

    const stand = new THREE.Group();
    stand.name = 'preview-partner';
    stand.add(retargeter.group);
    this.scene.add(stand);

    const player = new Player();
    player.setMotion(motion, this.player.time || 0);
    player.playing = this.player.playing;
    player.rate = this.player.rate;
    player.loop = this.player.loop;

    this.partner = { rt: retargeter, player, stand, truth: new THREE.Vector3() };
    this.placePartner();
    this.update(0);
  }

  /** Work out where the partner really stood, from what both files remember. */
  placePartner() {
    const p = this.partner;
    if (!p) return;
    const mine = this.player.motion && this.player.motion.stance;
    const theirs = p.player.motion && p.player.motion.stance;
    if (!mine || !theirs || !this.retargeter) {
      // nothing to go on: stand them a stride to the side rather than inside
      p.truth.set(1.2, 0, 0);
      p.stand.rotation.y = 0;
    } else {
      const leg = this.retargeter.leg;
      const s = Math.sin(mine.yaw), c = Math.cos(mine.yaw);
      const dx = theirs.x - mine.x, dz = theirs.z - mine.z;
      // into the frame of the one we are watching: it faces +z, its right is +x
      p.truth.set((s * dz - c * dx) * leg, 0, (s * dx + c * dz) * leg);
      // minus, not plus: the stance yaw is measured anticlockwise on the stage
      // ground and three.js turns the other way about y. With both performers
      // facing nearly the same way the sign makes no visible difference, which
      // is how it survived being checked against a take where they did.
      p.stand.rotation.y = mine.yaw - theirs.yaw;
    }
    this.setSpread(this.spread);
  }

  /**
   * Slide the partner further off, along the line between the two, without
   * losing where they really stood.
   *
   * Pulling two performers apart makes each easier to watch, and it is a lie
   * about the recording, so the true placement is kept and this is only ever
   * added to it. Zero puts them back.
   *
   * @param {number} metres  how much further apart than they really were
   */
  setSpread(metres) {
    this.spread = Math.max(0, metres || 0);
    const p = this.partner;
    if (!p) return;
    const away = _d.copy(p.truth).setY(0);
    // two performers who began on the same spot give no line to slide along
    if (away.lengthSq() < 1e-6) away.set(1, 0, 0); else away.normalize();
    p.stand.position.copy(p.truth).addScaledVector(away, this.spread);
    p.stand.updateMatrixWorld(true);
  }

  /** How far apart they stand now, and how far apart they really were. */
  spacing() {
    const p = this.partner;
    if (!p) return null;
    const truth = Math.hypot(p.truth.x, p.truth.z);
    return { truth, now: truth + this.spread, added: this.spread };
  }

  set showBones(on) { this._bonesWanted = !!on; this._applyBones(); }

  get showBones() { return this._bonesWanted; }

  _applyBones() { this.lines.visible = this._bonesWanted || this.hasMeshes === false; }

  setMotion(motion) {
    if (this.retargeter) this.retargeter.setReference(motion.rest);
    this.player.setMotion(motion, 0);
    this.setPartner(null);          // a different animation is a different pairing
  }

  /** Put the camera's aim straight on the character (after loading one, or a big jump). */
  snapCamera() {
    if (!this.retargeter) return;
    this.retargeter.group.updateMatrixWorld(true);
    this.retargeter.map.hips.getWorldPosition(_v);
    _d.set(_v.x, this.focusHeight, _v.z).sub(this.controls.target);
    this.camera.position.add(_d);
    this.controls.target.add(_d);
  }

  /** Advance the motion and the camera by dt seconds. */
  update(dt) {
    const rt = this.retargeter;
    if (rt && this.player.motion) {
      const pose = this.player.update(dt);
      const cut = this.player.takeCut();
      rt.apply(pose);
      rt.group.updateMatrixWorld(true);
      if (cut && !rt.inPlace) {
        _d.set(cut.x, 0, cut.z).multiplyScalar(rt.leg);
        this.camera.position.add(_d);
        this.controls.target.add(_d);
      }
      if (this.follow) {
        rt.map.hips.getWorldPosition(_v);
        _d.set(_v.x, this.focusHeight, _v.z).sub(this.controls.target).multiplyScalar(1 - Math.exp(-dt * 6));
        this.camera.position.add(_d);
        this.controls.target.add(_d);
      }
    }
    // the partner runs off the same dt, so the two stay in step however the
    // transport is being played with
    if (this.partner && this.partner.player.motion) {
      const theirs = this.partner.player.update(dt);
      this.partner.player.takeCut();
      this.partner.rt.apply(theirs);
      this.partner.stand.updateMatrixWorld(true);
    }
    const t = this.controls.target;
    this.grid.position.x = Math.round(t.x / CELL) * CELL;
    this.grid.position.z = Math.round(t.z / CELL) * CELL;
    this.ground.position.set(t.x, 0, t.z);
    this.key.position.copy(t).add(this.keyOffset);
    this.key.target.position.copy(t);
    this.rim.position.copy(t).add(this.rimOffset);
    this.rim.target.position.copy(t);
    const dist = this.camera.position.distanceTo(t);
    this.scene.fog.near = dist + 3;
    this.scene.fog.far = dist + 16;
    if (this.controls.enabled) this.controls.update();
    else this.camera.lookAt(t);
    if (this.lines.visible) this.lines.refresh();
    if (this.onFrame) this.onFrame(this);
  }

  render() { this.renderer.render(this.scene, this.camera); }

  dispose() {
    this.setRunning(false);
    this._observer.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
