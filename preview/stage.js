// The 3D stage: floor, lights, camera, and the loop that plays a motion on
// whatever character is standing on it. The preview page uses it with mouse
// controls; the home page hero uses it as a backdrop that takes no input.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { JOINTS, JOINT_PARENT, Player } from './engine.js';

const INK = 0x0b0b0b;
const ACCENT = 0xa3e635;
const CELL = 0.5;
// How far back framing a take will ever stand the camera. Someone who walks
// the length of a gallery for two minutes would otherwise be framed from the
// next postcode, and two ants on a floor is a worse shot than two people and
// a bit of walking off the side.
const FAREST = 14;

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _ndc = new THREE.Vector2();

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

/** A square drawn on the floor under whichever performer is selected. */
function marker() {
  const g = new THREE.BufferGeometry();
  const r = 0.42;
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -r, 0, -r, r, 0, -r, r, 0, -r, r, 0, r, r, 0, r, -r, 0, r, -r, 0, r, -r, 0, -r,
  ], 3));
  const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.85 }));
  m.position.y = 0.004;
  m.visible = false;
  m.frustumCulled = false;
  return m;
}

export class Stage {
  /**
   * @param {HTMLElement} el  the element to fill
   * @param {object} [opts]
   *   transparent    let the page show through behind the floor
   *   controls       false for a backdrop that takes no mouse input
   *   maxPixelRatio  cap on device pixel ratio (default 2)
   *   follow         keep the camera on the performer (default: only backdrops)
   */
  constructor(el, opts = {}) {
    this.el = el;
    this.player = new Player();
    this.retargeter = null;
    this.onFrame = null;
    this.onSelect = null;
    // A backdrop has no one to drive it, so it keeps the walking figure in
    // shot by itself. On the preview page the camera stays where it is put:
    // chasing the performer is what stops you orbiting the scene.
    this.follow = opts.follow !== undefined ? !!opts.follow : opts.controls === false;
    this.shift = { x: 0, y: 0 };
    this._bonesWanted = false;
    this._running = false;
    this.actors = [];
    this.selected = null;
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
    // Pan the pivot about the floor, the way a scene camera works in Unreal or
    // iClone: right-drag or two fingers slides the point everything orbits.
    controls.enablePan = opts.controls !== false;
    controls.screenSpacePanning = false;        // slide along the floor, not the screen
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,                  // the wheel already zooms, so middle pans
      RIGHT: THREE.MOUSE.PAN,
    };
    controls.minDistance = 0.6;
    controls.maxDistance = 30;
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
    // wide enough for two performers slid apart, not just one
    sc.left = -4; sc.right = 4; sc.top = 3.2; sc.bottom = -1.4; sc.near = 0.5; sc.far = 16;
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

    this.marker = marker();
    scene.add(this.marker);

    if (controls.enabled) this._armPicking();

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

  // -------------------------------------------------------------------------
  // picking and the move/turn widget
  // -------------------------------------------------------------------------
  /** The widget that moves and turns a performer, plus click-to-select. */
  _armPicking() {
    const gizmo = new TransformControls(this.camera, this.renderer.domElement);
    gizmo.size = 0.8;
    gizmo.space = 'local';
    gizmo.setTranslationSnap(null);
    gizmo.addEventListener('dragging-changed', (e) => {
      this.controls.enabled = !e.value;                 // one drag at a time
      if (!e.value) this._readPlacement();
    });
    gizmo.addEventListener('objectChange', () => {
      if (this.selected) this.selected.stand.position.y = 0;   // keep them on the floor
      this._readPlacement();
    });
    this.scene.add(gizmo);
    this.gizmo = gizmo;
    this.gizmoMode = 'translate';
    this.setGizmoMode('translate');

    const ray = new THREE.Raycaster();
    const dom = this.renderer.domElement;
    let downAt = null;

    const toNdc = (e) => {
      const b = dom.getBoundingClientRect();
      _ndc.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
      return _ndc;
    };
    const hitActor = (e) => {
      ray.setFromCamera(toNdc(e), this.camera);
      const boxes = this.actors.map((a) => a.hitbox);
      const hit = ray.intersectObjects(boxes, false)[0];
      return hit ? this.actors.find((a) => a.hitbox === hit.object) : null;
    };

    dom.addEventListener('pointerdown', (e) => {
      downAt = { x: e.clientX, y: e.clientY };
    });
    dom.addEventListener('pointerup', (e) => {
      if (!downAt) return;
      const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
      downAt = null;
      // a look-around, or a poke at the widget's own handles, is not a pick
      if (moved > 4 || this.gizmo.dragging || this.gizmo.axis) return;
      this.select(hitActor(e));
    });
    // Put the pivot where you double-click, so the orbit is about the scene
    // rather than about whoever happens to be loaded.
    dom.addEventListener('dblclick', (e) => {
      ray.setFromCamera(toNdc(e), this.camera);
      const a = hitActor(e);
      if (a) {
        a.hitbox.getWorldPosition(_p);
        this.focus(_p);
        return;
      }
      const hit = ray.intersectObject(this.ground, false)[0];
      if (hit) this.focus(hit.point);
    });
  }

  /** 'translate' to slide a performer about the floor, 'rotate' to turn them. */
  setGizmoMode(mode) {
    if (!this.gizmo) return;
    this.gizmoMode = mode;
    this.gizmo.setMode(mode === 'rotate' ? 'rotate' : 'translate');
    // the floor is the only place to stand, and upright is the only way to
    // stand on it: one axis of turn, two of travel
    this.gizmo.showX = mode !== 'rotate';
    this.gizmo.showZ = mode !== 'rotate';
    this.gizmo.showY = mode === 'rotate';
  }

  /** Select a performer so the widget can move them, or null for none. */
  select(actor) {
    this.selected = actor && this.actors.includes(actor) ? actor : null;
    if (this.gizmo) {
      if (this.selected) this.gizmo.attach(this.selected.stand);
      else this.gizmo.detach();
    }
    this.marker.visible = !!this.selected;
    if (this.onSelect) this.onSelect(this.selected);
  }

  /** Remember where the widget left a performer, as their own offset from the recording. */
  _readPlacement() {
    const a = this.selected;
    if (!a) return;
    const want = this._wanted(a);
    a.moved.x = a.stand.position.x - want.x;
    a.moved.z = a.stand.position.z - want.z;
    a.moved.yaw = a.stand.rotation.y - want.yaw;
  }

  /** Has anyone been moved by hand? */
  get moved() {
    return this.actors.some((a) => Math.abs(a.moved.x) > 1e-4 || Math.abs(a.moved.z) > 1e-4 || Math.abs(a.moved.yaw) > 1e-4);
  }

  /** Put everyone back where the recording had them. */
  resetPlacement() {
    for (const a of this.actors) a.moved = { x: 0, z: 0, yaw: 0 };
    this.placeAll();
  }

  // -------------------------------------------------------------------------
  // who is on the stage
  // -------------------------------------------------------------------------
  /** An invisible body to click on: skinned meshes are no use to a raycaster. */
  _hitbox() {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.33, 0.33, 1.7, 10, 1, true),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
    );
    m.position.y = 0.85;
    m.castShadow = false;
    m.receiveShadow = false;
    return m;
  }

  _adopt(retargeter, player) {
    retargeter.character.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.frustumCulled = false;         // a skinned mesh walks away from where its bounds were measured
      }
      if (o.isLight || o.isCamera) o.visible = false;
    });
    // The character's own group carries the turn that stands it upright, so
    // where it stands on the floor goes on a wrapper around it.
    const stand = new THREE.Group();
    stand.name = 'preview-actor';
    stand.add(retargeter.group);
    const hitbox = this._hitbox();
    stand.add(hitbox);
    this.scene.add(stand);
    return { rt: retargeter, player, stand, hitbox, base: { x: 0, z: 0, yaw: 0 }, moved: { x: 0, z: 0, yaw: 0 } };
  }

  _drop(actor) {
    this.scene.remove(actor.stand);
    actor.hitbox.geometry.dispose();
    actor.hitbox.material.dispose();
  }

  /** Stand a character (a Retargeter) on the stage, replacing the one there. */
  setCharacter(retargeter) {
    const was = this.actors[0];
    if (was) {
      this._drop(was);
      if (this.selected === was) this.select(null);
    }
    this.retargeter = retargeter;
    let meshes = 0;
    retargeter.character.traverse((o) => { if (o.isMesh) meshes += 1; });
    this.hasMeshes = meshes > 0;
    if (this.player.motion) retargeter.setReference(this.player.motion.rest);
    const actor = this._adopt(retargeter, this.player);
    if (was) actor.moved = was.moved;
    this.actors[0] = actor;
    this.lines.setMap(retargeter.map);
    this._applyBones();
    this.layout();
    this.update(0);
    this.reframe();
  }

  /**
   * Put the camera back on what is now on the stage.
   *
   * A camera that is following gets there by itself every frame, and a
   * backdrop was placed by hand with `frame`, so neither wants moving.
   */
  reframe() {
    if (this.follow) this.snapCamera();
    else if (this.controls.enabled) this.frameAll();
  }

  /**
   * Stand the other half of a two-person recording beside this one.
   *
   * @param {Retargeter|null} retargeter  null takes the partner away
   * @param {object} [motion]  what the partner performs
   */
  setPartner(retargeter, motion) {
    const was = this.actors[1];
    if (was) {
      this._drop(was);
      if (this.selected === was) this.select(null);
      this.actors.length = 1;
    }
    if (!retargeter || !motion) {
      this.layout();
      this.update(0);
      this.reframe();
      return;
    }

    retargeter.setReference(motion.rest);
    retargeter.inPlace = this.retargeter ? this.retargeter.inPlace : false;

    const player = new Player();
    player.setMotion(motion, this.player.time || 0);
    player.playing = this.player.playing;
    player.speed = this.player.speed;          // `rate` is not a thing a Player has
    player.loop = this.player.loop;

    this.actors[1] = this._adopt(retargeter, player);
    this.layout();
    this.update(0);
    this.reframe();
  }

  /** The other performer, when there is one. */
  get partner() { return this.actors[1] || null; }

  // -------------------------------------------------------------------------
  // where they stood
  // -------------------------------------------------------------------------
  /**
   * Work out where everyone belongs, from what the files remember.
   *
   * Each take was normalised on export to start at its own origin facing +Z,
   * which is right for watching one performer and would stand a pair inside
   * each other. Each file also carries where its performer really stood and
   * which way they faced, on a ground frame built from the up axis alone, so
   * both halves of a recording describe the same ground.
   *
   * The pair is then put down as one piece: the line between the two runs
   * left to right across the view, and the midpoint sits at the stage origin.
   * Two people walking side by side therefore both face the camera, and two
   * facing each other are seen from the side -- so neither hides the other,
   * and it comes out the same whichever half was loaded first. Rotating and
   * sliding the pair as a whole leaves the one thing that matters, how they
   * stand relative to each other, exactly as it was recorded.
   */
  layout() {
    const leg = this.retargeter ? this.retargeter.leg : 1;
    const st = this.actors.map((a) => a.player.motion && a.player.motion.stance);
    if (this.actors.length < 2 || !st[0] || !st[1]) {
      // one performer, or a file too old to say: at the origin facing front,
      // and anyone else a stride to the side rather than inside them
      this.actors.forEach((a, i) => { a.base = { x: i ? 1.2 : 0, z: 0, yaw: 0 }; });
    } else {
      const dx = st[1].x - st[0].x, dz = st[1].z - st[0].z;
      const sep = Math.hypot(dx, dz);
      // the turn that lays the line between them across the view
      const face = sep > 1e-6 ? Math.atan2(dz, -dx) : st[0].yaw;
      const ox = 0.5 * (st[0].x + st[1].x), oz = 0.5 * (st[0].z + st[1].z);
      const s = Math.sin(face), c = Math.cos(face);
      this.actors.forEach((a, i) => {
        const vx = st[i].x - ox, vz = st[i].z - oz;
        a.base = {
          x: (s * vz - c * vx) * leg,
          z: (s * vx + c * vz) * leg,
          yaw: face - st[i].yaw,
        };
      });
    }
    this.placeAll();
  }

  /** Where a performer belongs: where they stood, plus any space asked for. */
  _wanted(actor) {
    const i = this.actors.indexOf(actor);
    const b = actor.base;
    if (this.actors.length < 2) return { x: b.x, z: b.z, yaw: b.yaw };
    // the layout puts the pair along x, so the extra space goes along x too,
    // half to each of them, which keeps the pair centred as it opens up
    const half = 0.5 * this.spread * (i === 0 ? -1 : 1);
    return { x: b.x + half, z: b.z, yaw: b.yaw };
  }

  placeAll() {
    for (const a of this.actors) {
      const w = this._wanted(a);
      a.stand.position.set(w.x + a.moved.x, 0, w.z + a.moved.z);
      a.stand.rotation.y = w.yaw + a.moved.yaw;
      a.stand.updateMatrixWorld(true);
    }
  }

  /**
   * Slide a pair further apart than they really were, without losing it.
   *
   * Pulling two performers apart makes each easier to watch, and it is a lie
   * about the recording, so the true placement is kept and this is only ever
   * added to it. Zero puts them back.
   *
   * @param {number} metres  how much further apart than they really were
   */
  setSpread(metres) {
    this.spread = Math.max(0, metres || 0);
    this.placeAll();
  }

  /** How far apart they stand now, and how far apart they really were. */
  spacing() {
    if (this.actors.length < 2) return null;
    const [a, b] = this.actors;
    const truth = Math.hypot(b.base.x - a.base.x, b.base.z - a.base.z);
    const now = Math.hypot(b.stand.position.x - a.stand.position.x, b.stand.position.z - a.stand.position.z);
    return { truth, now, added: this.spread, moved: this.moved };
  }

  set showBones(on) { this._bonesWanted = !!on; this._applyBones(); }

  get showBones() { return this._bonesWanted; }

  _applyBones() { this.lines.visible = this._bonesWanted || this.hasMeshes === false; }

  setMotion(motion) {
    if (this.retargeter) this.retargeter.setReference(motion.rest);
    this.player.setMotion(motion, 0);
    if (this.actors[0]) this.actors[0].moved = { x: 0, z: 0, yaw: 0 };
    this.setPartner(null);          // a different animation is a different pairing
    this.layout();
    this.reframe();
  }

  // -------------------------------------------------------------------------
  // camera
  // -------------------------------------------------------------------------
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

  /** Move the point the camera orbits, taking the camera with it. */
  focus(point) {
    _d.set(point.x, this.focusHeight, point.z).sub(this.controls.target);
    this.camera.position.add(_d);
    this.controls.target.add(_d);
  }

  /**
   * The ground this take covers, as a circle on the floor: everywhere anyone
   * goes between the first frame and the last, in stage metres.
   *
   * A camera that chases the performer needs none of this. One that stays
   * where it is put does: a shot framed on where a walk begins is a shot the
   * walk leaves.
   */
  _extent() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const a of this.actors) {
      const w = this._wanted(a);
      const x0 = w.x + a.moved.x, z0 = w.z + a.moved.z;
      const yaw = w.yaw + a.moved.yaw;
      const sy = Math.sin(yaw), cy = Math.cos(yaw);
      const take = (px, pz) => {
        const x = x0 + cy * px + sy * pz;        // the turn the performer stands at
        const z = z0 - sy * px + cy * pz;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      };
      const m = a.player.motion;
      // held in place, or a file with no root track: they cover where they stand
      if (!m || !m.pos || a.rt.inPlace) { take(0, 0); continue; }
      const k = a.rt.leg / m.posScale;
      // a few hundred samples find the corners of a walk; reading every frame
      // of a two-minute take to place a camera is work for nothing
      const step = Math.max(1, Math.ceil(m.frames / 400));
      for (let i = 0; i < m.frames; i += step) take(m.pos[i * 3] * k, m.pos[i * 3 + 2] * k);
      const last = (m.frames - 1) * 3;
      take(m.pos[last] * k, m.pos[last + 2] * k);
    }
    if (minX > maxX) return null;
    return { x: 0.5 * (minX + maxX), z: 0.5 * (minZ + maxZ), r: 0.5 * Math.hypot(maxX - minX, maxZ - minZ) };
  }

  /**
   * Stand the camera back far enough to hold the whole take, keeping whatever
   * angle it is already looking from.
   *
   * This is what a viewport does when you open something: it frames it once,
   * and from then on it is yours. Keeping the angle means a visitor who has
   * turned the scene the way they like it keeps that view as they click down
   * the list, instead of being snapped back to a stock three-quarter shot.
   */
  frameAll({ margin = 1.2 } = {}) {
    const ext = this._extent();
    if (!ext) return;
    const t = this.controls.target;
    _d.copy(this.camera.position).sub(t);
    if (_d.lengthSq() < 1e-6) _d.set(0.44, 0.3, 0.9);
    _d.normalize();
    const halfV = 0.5 * THREE.MathUtils.degToRad(this.camera.fov);
    const halfH = Math.atan(Math.tan(halfV) * this.camera.aspect);
    // across the floor, the ground they cover; up and down, a standing body,
    // whichever of the two wants more room
    const across = (ext.r * margin + 0.4) / Math.sin(halfH);
    const upright = 1.05 / Math.sin(halfV);
    const dist = Math.min(Math.max(Math.max(across, upright), this.controls.minDistance), FAREST);
    t.set(ext.x, this.focusHeight, ext.z);
    this.camera.position.copy(t).addScaledVector(_d, dist);
    this.camera.lookAt(t);
  }

  /** Put the camera's aim on a performer (or on the pair's middle). */
  snapCamera() {
    const who = this.selected || this.actors[0];
    if (!who) return;
    if (this.actors.length > 1 && !this.selected) {
      _p.set(0, 0, 0);
      for (const a of this.actors) {
        a.rt.group.updateMatrixWorld(true);
        a.rt.map.hips.getWorldPosition(_v);
        _p.add(_v);
      }
      _p.multiplyScalar(1 / this.actors.length);
    } else {
      who.rt.group.updateMatrixWorld(true);
      who.rt.map.hips.getWorldPosition(_p);
    }
    this.focus(_p);
  }

  /** Advance the motion and the camera by dt seconds. */
  update(dt) {
    const lead = this.actors[0];
    if (lead && lead.player.motion) {
      const pose = lead.player.update(dt);
      const cut = lead.player.takeCut();
      lead.rt.apply(pose);
      lead.stand.updateMatrixWorld(true);
      // When the take loops, the performer jumps back to the start. A camera
      // that is following has to jump with them; one left where it was put
      // must not be dragged along.
      if (cut && this.follow && !lead.rt.inPlace) {
        _d.set(cut.x, 0, cut.z).multiplyScalar(lead.rt.leg);
        this.camera.position.add(_d);
        this.controls.target.add(_d);
      }
    }
    // The other half of a recording is a separate file with a clock of its
    // own, and it is run off the first performer's rather than its own. A pair
    // a few frames out of step is a pair walking through each other, and
    // keeping two clocks means every pause, scrub and change of speed has to
    // remember to reach both. Driving one from the other cannot drift.
    for (let i = 1; i < this.actors.length; i++) {
      const a = this.actors[i];
      if (!a.player.motion || !lead || !lead.player.motion) continue;
      a.player.playing = lead.player.playing;
      a.player.speed = lead.player.speed;
      a.player.loop = lead.player.loop;
      a.player.time = Math.min(lead.player.time, a.player.duration);
      a.rt.apply(a.player.sample());
      a.stand.updateMatrixWorld(true);
    }
    if (this.follow && lead && lead.player.motion) {
      lead.rt.map.hips.getWorldPosition(_v);
      _d.set(_v.x, this.focusHeight, _v.z).sub(this.controls.target).multiplyScalar(1 - Math.exp(-dt * 6));
      this.camera.position.add(_d);
      this.controls.target.add(_d);
    }
    if (this.selected) {
      this.selected.hitbox.getWorldPosition(_v);
      this.marker.position.set(_v.x, 0.004, _v.z);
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
    else if (!this.gizmo || !this.gizmo.dragging) this.camera.lookAt(t);
    if (this.lines.visible) this.lines.refresh();
    if (this.onFrame) this.onFrame(this);
  }

  render() { this.renderer.render(this.scene, this.camera); }

  dispose() {
    this.setRunning(false);
    this._observer.disconnect();
    if (this.gizmo) this.gizmo.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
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
}
