import * as THREE from 'three';
import { studioStage } from '../rendering/studioStage';
import { surface } from '../rendering/pbr';
import {
  CREATURE_STATS,
  CreatureKind,
  DoorState,
  RoomType,
  Tile,
  TileKind,
  TrapType,
} from '../game/types';
import { makeGoldBag, makeHealthFlower, makeKeeperHand } from '../rendering/meshes';
import type { CreatureRig, RigAction } from '../rendering/creatureRigs';
import type { DungeonRenderer } from '../rendering/DungeonRenderer';

/** Set while a studio exists; catalog entries build through the live renderer. */
let kit: DungeonRenderer;

export type StudioPose = 'idle' | 'walk' | 'dig' | 'attack';

interface CatalogEntry {
  id: string;
  name: string;
  group: string;
  poses?: StudioPose[];
  build: () => THREE.Object3D;
}

const POSE_LABEL: Record<StudioPose, string> = {
  idle: 'Idle',
  walk: 'Walk',
  dig: 'Dig',
  attack: 'Attack',
};

function creatureMesh(kind: CreatureKind): THREE.Group {
  const stats = CREATURE_STATS[kind];
  const mesh = kit.createEntityVisual(kind, stats.color, stats.scale);
  const extras = mesh as THREE.Group & { healthFlower?: THREE.Object3D };
  if (extras.healthFlower) extras.healthFlower.visible = false;
  return mesh;
}

/** One tile of interest in the middle of a patch of floor. */
function single(mid: Partial<Tile>): THREE.Group {
  return kit.previewPatch((x, y) => (x === 1 && y === 1 ? mid : {}));
}

/** A tile spanning a corridor: solid rock to the left and right. */
function corridor(mid: Partial<Tile>): THREE.Group {
  return kit.previewPatch((x, y) =>
    x === 1 ? (y === 1 ? { kind: TileKind.Claimed, ...mid } : { kind: TileKind.Claimed }) : { kind: TileKind.Earth }
  );
}

function bridge(kind: TileKind): THREE.Group {
  return kit.previewPatch((x) => ({ kind: x === 1 ? kind : TileKind.Water }));
}

function roomPreview(room: RoomType): THREE.Group {
  return kit.previewPatch(() => ({ kind: TileKind.Claimed, room }));
}

const CREATURE_POSES: StudioPose[] = ['idle', 'walk', 'attack'];
const WORKER_POSES: StudioPose[] = ['idle', 'walk', 'dig', 'attack'];

const CATALOG: CatalogEntry[] = [
  {
    id: 'scrabbler',
    name: 'Scrabbler',
    group: 'Minions',
    poses: WORKER_POSES,
    build: () => creatureMesh(CreatureKind.Scrabbler),
  },
  {
    id: 'skitterwing',
    name: 'Skitterwing',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Skitterwing),
  },
  {
    id: 'rattlekin',
    name: 'Rattlekin',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Rattlekin),
  },
  {
    id: 'emberling',
    name: 'Emberling',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Emberling),
  },
  {
    id: 'gravemage',
    name: 'Gravemage',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Gravemage),
  },
  {
    id: 'thornwitch',
    name: 'Thornwitch',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Thornwitch),
  },
  {
    id: 'bonewretch',
    name: 'Bonewretch',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Bonewretch),
  },
  {
    id: 'nightleech',
    name: 'Nightleech',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Nightleech),
  },
  {
    id: 'forgebrute',
    name: 'Forgebrute',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Forgebrute),
  },
  {
    id: 'ironhide',
    name: 'Ironhide',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Ironhide),
  },
  {
    id: 'ashreaver',
    name: 'Ashreaver',
    group: 'Minions',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.Ashreaver),
  },
  {
    id: 'hero-knight',
    name: 'Hero Knight',
    group: 'Enemies',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.HeroKnight),
  },
  {
    id: 'hero-archer',
    name: 'Hero Archer',
    group: 'Enemies',
    poses: CREATURE_POSES,
    build: () => creatureMesh(CreatureKind.HeroArcher),
  },
  { id: 'brightbane', name: 'Sir Brightbane', group: 'Enemies', poses: CREATURE_POSES, build: () => creatureMesh(CreatureKind.HeroKnight) },
  { id: 'door-closed', name: 'Door (closed)', group: 'Items', build: () => corridor({ door: DoorState.Closed }) },
  { id: 'hero-gate', name: 'Hero Gate', group: 'Items', build: () => single({ kind: TileKind.HeroGate }) },
  { id: 'door-open', name: 'Door (open)', group: 'Items', build: () => corridor({ door: DoorState.Open }) },
  { id: 'sentry', name: 'Sentry Trap', group: 'Items', build: () => single({ kind: TileKind.Claimed, trap: TrapType.Sentry }) },
  { id: 'spike', name: 'Spike Trap', group: 'Items', build: () => single({ kind: TileKind.Claimed, trap: TrapType.Spike }) },
  { id: 'rally', name: 'Rally Flag', group: 'Items', build: () => single({ kind: TileKind.Claimed, rally: true }) },
  { id: 'gold-bag', name: 'Gold Bag', group: 'Items', build: () => makeGoldBag() },
  { id: 'torch', name: 'Torch', group: 'Items', build: () => corridor({ torch: true }) },
  { id: 'flower-minion', name: 'Health Flower', group: 'Items', build: () => makeHealthFlower(false) },
  { id: 'flower-hero', name: 'Hero Health Flower', group: 'Items', build: () => makeHealthFlower(true) },
  { id: 'keeper-hand', name: 'Keeper Hand', group: 'Items', build: () => makeKeeperHand() },
  { id: 'earth', name: 'Earth Wall', group: 'Terrain', build: () => single({ kind: TileKind.Earth }) },
  { id: 'rock', name: 'Rock', group: 'Terrain', build: () => single({ kind: TileKind.Rock }) },
  { id: 'gold-vein', name: 'Gold Vein', group: 'Terrain', build: () => single({ kind: TileKind.Gold }) },
  { id: 'gem-vein', name: 'Gem Seam', group: 'Terrain', build: () => single({ kind: TileKind.Gem }) },
  { id: 'fort-wall', name: 'Fortified Wall', group: 'Terrain', build: () => single({ kind: TileKind.Earth, fortified: true }) },
  { id: 'dirt', name: 'Dirt Floor', group: 'Terrain', build: () => kit.previewPatch(() => ({ kind: TileKind.Dirt })) },
  { id: 'claimed', name: 'Claimed Floor', group: 'Terrain', build: () => kit.previewPatch(() => ({ kind: TileKind.Claimed })) },
  { id: 'heart', name: 'Dungeon Heart', group: 'Terrain', build: () => single({ kind: TileKind.Heart }) },
  { id: 'lava', name: 'Lava', group: 'Terrain', build: () => single({ kind: TileKind.Lava }) },
  { id: 'water', name: 'Water', group: 'Terrain', build: () => single({ kind: TileKind.Water }) },
  { id: 'bridge-wood', name: 'Wooden Bridge', group: 'Terrain', build: () => bridge(TileKind.BridgeWood) },
  { id: 'bridge-stone', name: 'Stone Bridge', group: 'Terrain', build: () => bridge(TileKind.BridgeStone) },
  { id: 'room-treasury', name: 'Treasury', group: 'Rooms', build: () => roomPreview(RoomType.Treasury) },
  { id: 'room-lair', name: 'Lair', group: 'Rooms', build: () => roomPreview(RoomType.Lair) },
  { id: 'room-hatchery', name: 'Hatchery', group: 'Rooms', build: () => roomPreview(RoomType.Hatchery) },
  { id: 'room-training', name: 'Training Room', group: 'Rooms', build: () => roomPreview(RoomType.Training) },
  { id: 'room-library', name: 'Library', group: 'Rooms', build: () => roomPreview(RoomType.Library) },
  { id: 'room-portal', name: 'Portal', group: 'Rooms', build: () => roomPreview(RoomType.Portal) },
  { id: 'room-guard', name: 'Guard Room', group: 'Rooms', build: () => roomPreview(RoomType.Guard) },
  { id: 'room-workshop', name: 'Workshop', group: 'Rooms', build: () => roomPreview(RoomType.Workshop) },
  { id: 'room-prison', name: 'Prison', group: 'Rooms', build: () => roomPreview(RoomType.Prison) },
  { id: 'room-torture', name: 'Torture Chamber', group: 'Rooms', build: () => roomPreview(RoomType.Torture) },
  { id: 'room-graveyard', name: 'Graveyard', group: 'Rooms', build: () => roomPreview(RoomType.Graveyard) },
  { id: 'room-temple', name: 'Temple', group: 'Rooms', build: () => roomPreview(RoomType.Temple) },
  { id: 'room-pit', name: 'Combat Pit', group: 'Rooms', build: () => roomPreview(RoomType.CombatPit) },
  { id: 'room-wagerden', name: 'Wagerden', group: 'Rooms', build: () => roomPreview(RoomType.Casino) },
];

/**
 * In-game model inspect window. Click-drag orbits each procedural mesh
 * so lighting, silhouette, and animation can be reviewed.
 */
export class ModelStudio {
  private root: HTMLElement;
  private listEl: HTMLElement;
  private poseEl: HTMLElement;
  private titleEl: HTMLElement;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private current: THREE.Object3D | null = null;
  private entry: CatalogEntry | null = null;
  private pose: StudioPose = 'idle';
  private animT = 0;
  private spherical = new THREE.Spherical(5.2, 1.08, 0.28);
  private look = new THREE.Vector3(0, 1, 0);
  private fingers = new Map<number, THREE.Vector2>();
  private dragging = false;
  private dragBtn = 0;
  private lastX = 0;
  private lastY = 0;
  private autoSpin = false;
  private openFlag = false;
  private previousCursor = '';
  private plinth!: THREE.Group;
  private stage!: THREE.Group;
  private prevClear = new THREE.Color();
  private digWall: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial> | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private gl: THREE.WebGLRenderer,
    dungeon: DungeonRenderer
  ) {
    kit = dungeon;
    this.scene.environment = dungeon.scene.environment;
    this.camera = new THREE.PerspectiveCamera(42, Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight), 0.08, 80);
    if (matchMedia('(pointer: coarse)').matches) {
      const hint = document.getElementById('studio-hint');
      if (hint) hint.textContent = 'Drag to orbit · Pinch to zoom';
    }
    this.root = document.getElementById('studio') as HTMLElement;
    this.listEl = document.getElementById('studio-list') as HTMLElement;
    this.poseEl = document.getElementById('studio-poses') as HTMLElement;
    this.titleEl = document.getElementById('studio-model-name') as HTMLElement;
    this.buildScene();
    this.buildList();
    this.bindUi();
    this.bindOrbit();
    window.addEventListener('resize', () => this.resize(this.canvas.clientWidth, this.canvas.clientHeight));
  }

  isOpen(): boolean {
    return this.openFlag;
  }

  catalogCount(): number {
    return CATALOG.length;
  }

  toggle(): void {
    if (this.openFlag) this.close();
    else this.open();
  }

  open(): void {
    if (this.openFlag) return;
    this.previousCursor = this.canvas.style.cursor;
    this.openFlag = true;
    this.root.hidden = false;
    const hud = document.getElementById('hud');
    if (hud) hud.hidden = true;
    this.canvas.style.cursor = 'grab';
    if (!this.entry) this.select(CATALOG[0].id);
    this.fitCurrent();
  }

  close(): void {
    if (!this.openFlag) return;
    this.canvas.style.cursor = this.previousCursor;
    this.openFlag = false;
    this.dragging = false;
    this.fingers.clear();
    this.root.hidden = true;
    const hud = document.getElementById('hud');
    if (hud) hud.hidden = false;
  }

  resize(w: number, h: number): void {
    this.camera.aspect = Math.max(1, w) / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    if (this.openFlag) this.fitCurrent();
  }

  tick(dt: number): void {
    if (!this.openFlag) return;
    this.animT += dt;
    if (this.autoSpin) this.spherical.theta += dt * 0.55;
    kit.tickPreview(this.animT);
    this.applyPose(dt);
    this.updateCamera();
  }

  render(): void {
    this.gl.getClearColor(this.prevClear);
    const prevA = this.gl.getClearAlpha();
    this.gl.setClearColor(0x140c08, 1);
    this.gl.render(this.scene, this.camera);
    this.gl.setClearColor(this.prevClear, prevA);
  }

  private buildScene(): void {
    this.plinth = studioStage(this.scene);
    this.stage = new THREE.Group();
    this.scene.add(this.stage);
  }

  private buildList(): void {
    const jump = document.querySelector<HTMLSelectElement>('#studio-jump')!;
    for (const group of new Set(CATALOG.map(e => e.group))) {
      jump.add(new Option(group, group));
    }
    jump.onchange = () => {
      const first = CATALOG.find(e => e.group === jump.value);
      if (first) this.select(first.id);
    };
    this.listEl.innerHTML = '';
    let lastGroup = '';
    for (const entry of CATALOG) {
      if (entry.group !== lastGroup) {
        lastGroup = entry.group;
        const h = document.createElement('div');
        h.className = 'studio-group';
        h.textContent = entry.group;
        this.listEl.appendChild(h);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'studio-item';
      btn.dataset.id = entry.id;
      btn.textContent = entry.name;
      btn.addEventListener('click', () => this.select(entry.id));
      this.listEl.appendChild(btn);
    }
  }

  private bindUi(): void {
    document.getElementById('btn-studio')?.addEventListener('click', () => this.toggle());
    document.getElementById('btn-studio-mobile')?.addEventListener('click', () => this.toggle());
    document.getElementById('studio-close')?.addEventListener('click', () => this.close());
    document.getElementById('studio-reset')?.addEventListener('click', () => this.fitCurrent());
    document.getElementById('studio-spin')?.addEventListener('click', (ev) => {
      this.autoSpin = !this.autoSpin;
      (ev.currentTarget as HTMLButtonElement).classList.toggle('on', this.autoSpin);
    });
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLSelectElement && e.key !== 'Escape') return;
      if (this.openFlag && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.entry) {
        const i = CATALOG.indexOf(this.entry) + (e.key === 'ArrowRight' ? 1 : -1);
        this.select(CATALOG[(i + CATALOG.length) % CATALOG.length].id);
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape' && this.openFlag) {
        this.close();
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (!e.repeat && !document.querySelector('#overlay:not(.hidden), .modal:not(.hidden)') && e.key.toLowerCase() === 'v' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
        this.toggle();
        e.preventDefault();
      }
    });
  }

  private bindOrbit(): void {
    const onDown = (ev: PointerEvent) => {
      if (!this.openFlag) return;
      if (ev.target !== this.canvas) return;
      if (this.fingers.size >= 2) return;
      this.fingers.set(ev.pointerId, new THREE.Vector2(ev.clientX, ev.clientY));
      this.dragging = true;
      this.dragBtn = ev.button;
      this.lastX = ev.clientX;
      this.lastY = ev.clientY;
      this.canvas.style.cursor = 'grabbing';
      this.canvas.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    };
    const onMove = (ev: PointerEvent) => {
      if (!this.openFlag || !this.dragging) return;
      const point = this.fingers.get(ev.pointerId);
      if (!point) return;
      if (this.fingers.size === 2) {
        const [a, b] = this.fingers.values();
        const previous = a.distanceTo(b);
        point.set(ev.clientX, ev.clientY);
        const distance = a.distanceTo(b);
        if (distance > 2 && previous > 2) {
          this.spherical.radius = THREE.MathUtils.clamp(this.spherical.radius * previous / distance, 0.38, 50);
        }
        return;
      }
      point.set(ev.clientX, ev.clientY);
      const dx = ev.clientX - this.lastX;
      const dy = ev.clientY - this.lastY;
      this.lastX = ev.clientX;
      this.lastY = ev.clientY;
      if (this.dragBtn === 2 || ev.shiftKey) {
        const pan = this.spherical.radius * 0.0016;
        const right = new THREE.Vector3();
        const up = new THREE.Vector3();
        this.camera.matrix.extractBasis(right, up, new THREE.Vector3());
        this.look.addScaledVector(right, -dx * pan);
        this.look.addScaledVector(up, dy * pan);
      } else {
        this.spherical.theta -= dx * 0.007;
        this.spherical.phi -= dy * 0.007;
        this.spherical.phi = Math.max(0.06, Math.min(Math.PI - 0.06, this.spherical.phi));
      }
    };
    const onUp = (ev: PointerEvent) => {
      if (!this.fingers.delete(ev.pointerId)) return;
      const remaining = this.fingers.values().next().value;
      if (remaining) {
        this.lastX = remaining.x;
        this.lastY = remaining.y;
        return;
      }
      this.dragging = false;
      if (this.openFlag) this.canvas.style.cursor = 'grab';
      try {
        this.canvas.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
    };
    this.canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    this.canvas.addEventListener('lostpointercapture', onUp);
    this.canvas.addEventListener('contextmenu', (ev) => {
      if (this.openFlag) ev.preventDefault();
    });
    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        if (!this.openFlag) return;
        ev.preventDefault();
        ev.stopPropagation();
        const next = this.spherical.radius * (ev.deltaY > 0 ? 1.08 : 0.92);
        this.spherical.radius = Math.max(0.38, Math.min(50, next));
      },
      { passive: false, capture: true }
    );
  }

  private select(id: string): void {
    const entry = CATALOG.find((e) => e.id === id);
    if (!entry) return;
    if (this.digWall) this.digWall.visible = false;
    this.entry = entry;
    if (this.current) this.discard(this.current);
    this.current = entry.build();
    this.current.position.set(0, 0, 0);
    this.current.rotation.set(0, 0, 0);
    this.stage.add(this.current);
    this.animT = 0;
    this.pose = entry.poses?.[0] ?? 'idle';
    this.titleEl.textContent = entry.name;
    const kicker = this.root.querySelector('.studio-kicker');
    if (kicker) kicker.textContent = entry.group + '  /  ' + String(CATALOG.indexOf(entry) + 1).padStart(2, '0') + ' of ' + CATALOG.length;
    this.listEl.querySelectorAll('.studio-item').forEach((btn) => {
      btn.classList.toggle('on', (btn as HTMLElement).dataset.id === id);
    });
    document.querySelector<HTMLSelectElement>('#studio-jump')!.value = entry.group;
    this.listEl.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.buildPoseBar();
    this.fitCurrent();
  }

  /** Rigs and preview patches own GPU resources; free them when swapped out. */
  private discard(model: THREE.Object3D): void {
    this.stage.remove(model);
    (model.userData.rig as CreatureRig | undefined)?.dispose();
    model.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o.userData.ownsGeometry) (o as THREE.Mesh).geometry.dispose();
    });
  }

  private buildPoseBar(): void {
    this.poseEl.innerHTML = '';
    const poses = this.entry?.poses;
    if (!poses?.length) {
      this.poseEl.hidden = true;
      return;
    }
    this.poseEl.hidden = false;
    for (const pose of poses) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'studio-pose';
      btn.textContent = POSE_LABEL[pose];
      btn.classList.toggle('on', pose === this.pose);
      btn.addEventListener('click', () => {
        this.pose = pose;
        this.animT = 0;
        this.buildPoseBar();
      });
      this.poseEl.appendChild(btn);
    }
  }

  private fitCurrent(): void {
    if (!this.current) return;
    this.applyPose(0);
    this.current.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const part = new THREE.Box3();
    // Hidden variants and the selection ring are not part of the silhouette.
    this.current.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      // An instanced mesh's source shape can be much larger than the finished
      // pieces (such as the individual stitches around the gold pouch).
      const shape = o instanceof THREE.InstancedMesh ? o : o.geometry;
      if (!shape.boundingBox) shape.computeBoundingBox();
      part.copy(shape.boundingBox!).applyMatrix4(o.matrixWorld);
      box.union(part);
    });
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    if (!Number.isFinite(center.y)) center.set(0, 0.8, 0);
    this.look.copy(center);
    const patch = this.current.userData.patch === true;
    const phone = innerWidth <= 700;
    const vacant = phone ? 0 : 184;
    this.camera.setViewOffset(innerWidth, innerHeight, -vacant / 2, phone ? 34 : 0, innerWidth, innerHeight);
    const aspect = Math.max(0.28, (innerWidth - vacant) / innerHeight);
    const extent = Math.max(size.x, size.z);
    const flying = this.entry?.id === 'skitterwing';
    this.plinth.position.y = patch ? -0.33 : flying ? 0 : box.min.y - 0.004;
    this.plinth.scale.setScalar(patch ? 4.66 : Math.max(0.28, size.y * 0.85, extent * 0.83));
    this.spherical.phi = patch ? 0.81 : flying ? 0.98 : 1.29;
    this.spherical.theta = patch ? 0.48 : 0.39;
    const height = size.y + extent * (patch ? 0.85 : flying ? 0.52 : 0.16);
    const width = extent * (patch ? 1.38 : 1.15);
    const room = Math.max(0.35, Math.min(0.78, 1 - (phone ? 188 : 132) / innerHeight));
    this.spherical.radius = Math.max(0.4, height / room, width / aspect) * 0.5 /
      Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + 0.22 * extent;
    const id = this.entry?.id;
    if (id === 'keeper-hand' || id?.startsWith('flower-')) {
      this.spherical.phi = id === 'keeper-hand' ? 0.62 : 0.32;
      this.spherical.theta = id === 'keeper-hand' ? 2.44 : 0.39;
      this.spherical.radius = extent * Math.max(2.18, 1.6 / aspect);
    } else if (id === 'torch') {
      this.look.set(0.44, 1.42, 0);
      this.spherical.theta = -0.21;
      this.spherical.phi = 1.21;
      this.spherical.radius = Math.max(2.9, 2.35 / aspect);
    } else if (id?.startsWith('door-')) {
      this.spherical.theta = 0.07;
      this.spherical.phi = 1.15;
      this.spherical.radius = Math.max(5.75, 4.8 / aspect);
    } else if ((this.entry?.group === 'Items' && patch) || id === 'heart') {
      const tall = id === 'hero-gate' || id === 'rally' || id === 'heart';
      this.look.y = tall ? 1.05 : id === 'spike' ? 0.22 : 0.8;
      this.spherical.radius = Math.max(tall ? 5.35 : 4.5, 3.8 / aspect);
      this.spherical.phi = tall ? 1.19 : 0.96;
    }
    this.autoSpin = false;
    document.getElementById('studio-spin')?.classList.remove('on');
  }

  private updateCamera(): void {
    const pos = new THREE.Vector3().setFromSpherical(this.spherical).add(this.look);
    this.camera.position.copy(pos);
    this.camera.lookAt(this.look);
  }

  private applyPose(dt: number): void {
    if (!this.current || !this.entry) return;
    const core = this.current.userData.heartCore as THREE.Mesh | undefined;
    if (core) {
      core.rotation.y = this.animT * 0.35;
      core.scale.setScalar(1 + 0.08 * Math.pow(Math.max(0, Math.sin(this.animT * 7)), 5));
    }
    const light = this.current.userData.torchLight as THREE.PointLight | undefined;
    if (light) light.intensity = 3.1 + 0.45 * Math.sin(17 * this.animT) + 0.23 * Math.cos(31 * this.animT);
    if (this.current.userData.portalAnimated) {
      const ring = this.current.userData.portalRing as THREE.Object3D | undefined;
      const core = this.current.userData.portalCore as THREE.Object3D | undefined;
      if (ring) ring.rotation.y += dt * 0.8;
      if (core) {
        const s = 1 + Math.sin(this.animT * 3) * 0.04;
        core.scale.set(s, 1, 1);
      }
    }
    if (!this.entry.poses?.length) return;
    this.applyCreatureMotion(this.current, this.pose, this.animT, dt);
  }

  private applyCreatureMotion(mesh: THREE.Object3D, pose: StudioPose, t: number, dt: number): void {
    const rig = mesh.userData.rig as CreatureRig | undefined;
    if (rig) {
      const action: RigAction = pose === 'idle' ? 'idle' : pose === 'walk' ? 'walk' : pose === 'dig' ? 'dig' : 'attack';
      if (pose === 'attack' && (t <= dt || Math.floor(t / 1.2) !== Math.floor((t - dt) / 1.2))) rig.triggerAttack();
      rig.update({
        action, time: t, dt, moveSpeed: pose === 'walk' ? 3 : 0, selected: false, showHp: false,
        hpFrac: 1, level: 1, tint: null, carrying: false, hostile: false, champion: this.entry?.id === 'brightbane',
      });
    }
    if (pose === 'dig') {
      if (!this.digWall) {
        this.digWall = new THREE.Mesh(
          new THREE.BoxGeometry(1.6, 1.6, 0.8),
          new THREE.MeshStandardMaterial({ map: surface('earth').map, normalMap: surface('earth').normalMap, roughness: 0.95 })
        );
        this.digWall.position.set(-0.65, 0.36, 1.22);
        this.digWall.scale.set(0.65, 0.45, 0.6);
        this.stage.add(this.digWall);
      }
      this.digWall.visible = true;
    } else if (this.digWall) {
      this.digWall.visible = false;
    }
  }
}
