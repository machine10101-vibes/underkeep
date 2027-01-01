/**
 * Chunked terrain mesher.
 *
 * The old renderer created one Mesh (+ edge lines + props) per tile — thousands of draw calls and
 * geometries that were rebuilt wholesale on every dig. Here the dungeon is meshed into 8×8-tile
 * chunks with one merged geometry per material, only visible faces are emitted, and only chunks
 * whose tiles actually changed are rebuilt.
 */
import * as THREE from 'three';
import { Grid } from '../game/Grid';
import { DoorState, RoomType, TILE_SIZE, Tile, TileKind, TrapType, isDiggableKind } from '../game/types';
import {
  PropGeo,
  bridgeGeo,
  outcropGeo,
  doorFrameGeo,
  heartPedestalGeo,
  rallyFlagGeo,
  roomPropGeo,
  sentryBaseGeo, spikeTrapGeo, heroGateGeo, gemClusterGeo,
  torchSconceGeo,
  TORCH_FLAME_Y,
  TORCH_FLAME_Z,
} from './props';
import type { SurfaceName } from './pbr';

export const WALL_H = 2.4;
export const CHUNK = 8;
export const LIQUID_Y = -0.3;

export type SurfBucket = SurfaceName | 'fog';
export type BucketName = SurfBucket | 'lava' | 'water' | 'matte' | 'metal' | 'glow';

const SURF_BUCKETS: SurfBucket[] = ['earth', 'rock', 'gold', 'brick', 'dirt', 'flag', 'planks', 'straw', 'marble', 'fog'];
export const ALL_BUCKETS: BucketName[] = [...SURF_BUCKETS, 'lava', 'water', 'matte', 'metal', 'glow'];

class Bucket {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
}

export interface TorchSpot {
  x: number;
  y: number;
  z: number;
}
export interface DoorSpot {
  tx: number;
  ty: number;
  wx: number;
  wz: number;
  rotY: number;
  open: boolean;
}
export interface SentrySpot {
  tx: number;
  ty: number;
  wx: number;
  wz: number;
}
export interface PortalSpot {
  wx: number;
  wz: number;
}
export interface GoldSpot {
  wx: number;
  wz: number;
  h: number;
}

export interface ChunkFeatures {
  torches: TorchSpot[];
  doors: DoorSpot[];
  sentries: SentrySpot[];
  portals: PortalSpot[];
  gold: GoldSpot[];
  lava: Array<{ wx: number; wz: number }>;
  heart: { wx: number; wz: number } | null;
}

export interface ChunkBuild {
  geos: Partial<Record<BucketName, THREE.BufferGeometry>>;
  features: ChunkFeatures;
}

/* ------------------------------------------------------------ tile model */

interface Info {
  h: number;
  top: SurfBucket | 'lava' | 'water';
  side: SurfBucket;
  /** Natural (displaced) wall. */
  natural: boolean;
  wall: boolean;
  tr: number;
  tg: number;
  tb: number;
}

function hash2(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}

function vnoise(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

const ROOM_FLOOR: Record<number, { s: SurfBucket; c: [number, number, number] }> = {
  [RoomType.None]: { s: 'flag', c: [0.96, 1.0, 1.05] },
  [RoomType.Treasury]: { s: 'marble', c: [1.0, 0.82, 0.5] },
  [RoomType.Lair]: { s: 'straw', c: [0.56, 0.44, 0.46] },
  [RoomType.Hatchery]: { s: 'straw', c: [1.0, 0.94, 0.66] },
  [RoomType.Training]: { s: 'planks', c: [1.0, 0.9, 0.76] },
  [RoomType.Library]: { s: 'planks', c: [0.66, 0.36, 0.32] },
  [RoomType.Portal]: { s: 'marble', c: [0.4, 0.34, 0.62] },
  [RoomType.Guard]: { s: 'flag', c: [0.56, 0.66, 0.92] },
  [RoomType.Workshop]: { s: 'planks', c: [0.6, 0.6, 0.64] },
  [RoomType.Prison]: { s: 'flag', c: [0.42, 0.48, 0.54] },
  [RoomType.Torture]: { s: 'flag', c: [0.78, 0.36, 0.34] },
  [RoomType.Graveyard]: { s: 'dirt', c: [0.74, 0.95, 0.74] },
  [RoomType.Temple]: { s: 'marble', c: [0.92, 0.94, 1.0] },
  [RoomType.CombatPit]: { s: 'straw', c: [1.15, 0.98, 0.72] },
  [RoomType.Casino]: { s: 'planks', c: [0.42, 0.72, 0.48] },
};

const OOB: Info = { h: WALL_H, top: 'fog', side: 'fog', natural: false, wall: true, tr: 1, tg: 1, tb: 1 };

function liquidUnderBridge(grid: Grid, x: number, y: number): 'lava' | 'water' {
  for (let r = 1; r <= 3; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const t = grid.get(x + dx, y + dy);
        if (!t) continue;
        if (t.kind === TileKind.Lava) return 'lava';
        if (t.kind === TileKind.Water) return 'water';
      }
    }
  }
  return 'water';
}

function infoOf(grid: Grid, x: number, y: number): Info {
  const t = grid.get(x, y);
  if (!t) return OOB;
  // The overview shows the earth mass itself; only unexplored open ground stays black.
  if (!t.explored && !(isDiggableKind(t.kind) || t.kind === TileKind.Rock || t.fortified)) {
    return { h: WALL_H, top: 'fog', side: 'fog', natural: false, wall: true, tr: 1, tg: 1, tb: 1 };
  }
  if (t.kind === TileKind.Rock) {
    const h = WALL_H + 0.25 + hash2(x, y, 9) * 0.45;
    // bedrock sits back: a touch darker and less blue than the raw surface so the keep leads the eye
    const rv = 0.7 + hash2(x, y, 6) * 0.12;
    return { h, top: 'rock', side: 'rock', natural: true, wall: true, tr: rv, tg: rv * 0.97, tb: rv * 0.9 };
  }
  if (t.fortified) {
    return { h: WALL_H, top: 'brick', side: 'brick', natural: false, wall: true, tr: 1, tg: 1, tb: 1 };
  }
  if (isDiggableKind(t.kind) || t.kind === TileKind.Wall) {
    const dig = Math.max(0, Math.min(0.95, t.digProgress || 0));
    const h = WALL_H * (1 - dig * 0.62);
    // gem seams share the ore surface, tinted so they read as a different vein
    const s: SurfBucket = t.kind === TileKind.Gold || t.kind === TileKind.Gem ? 'gold' : 'earth';
    const v = 0.9 + hash2(x, y, 4) * 0.2;
    if (t.kind === TileKind.Gem) return { h, top: s, side: s, natural: true, wall: true, tr: v * 0.42, tg: v * 0.85, tb: v * 1.9 };
    return { h, top: s, side: s, natural: true, wall: true, tr: v, tg: v, tb: v };
  }
  if (t.kind === TileKind.HeroGate) {
    return { h: 0, top: 'marble', side: 'dirt', natural: false, wall: false, tr: 0.55, tg: 0.62, tb: 0.85 };
  }
  if (t.kind === TileKind.Lava) {
    return { h: LIQUID_Y, top: 'lava', side: 'dirt', natural: false, wall: false, tr: 1, tg: 1, tb: 1 };
  }
  if (t.kind === TileKind.Water) {
    return { h: LIQUID_Y, top: 'water', side: 'dirt', natural: false, wall: false, tr: 1, tg: 1, tb: 1 };
  }
  if (t.kind === TileKind.BridgeWood || t.kind === TileKind.BridgeStone) {
    return { h: LIQUID_Y, top: liquidUnderBridge(grid, x, y), side: 'dirt', natural: false, wall: false, tr: 1, tg: 1, tb: 1 };
  }
  if (t.kind === TileKind.Heart) {
    return { h: 0, top: 'marble', side: 'dirt', natural: false, wall: false, tr: 0.62, tg: 0.2, tb: 0.2 };
  }
  if (t.kind === TileKind.Claimed) {
    const f = ROOM_FLOOR[t.room] ?? ROOM_FLOOR[RoomType.None];
    const v = 0.94 + hash2(x, y, 5) * 0.12;
    return { h: 0, top: f.s, side: 'dirt', natural: false, wall: false, tr: f.c[0] * v, tg: f.c[1] * v, tb: f.c[2] * v };
  }
  // Dirt (dug, unclaimed)
  const v = 0.85 + hash2(x, y, 6) * 0.2;
  return { h: -0.06, top: 'dirt', side: 'dirt', natural: false, wall: false, tr: v, tg: v, tb: v };
}

/** Top surface height of a tile (for picking, cursors and marks). */
export function tileTopHeight(grid: Grid, x: number, y: number): number {
  const t = grid.get(x, y);
  if (!t) return WALL_H;
  if (t.kind === TileKind.BridgeWood || t.kind === TileKind.BridgeStone) return t.explored ? 0.12 : WALL_H;
  return infoOf(grid, x, y).h;
}

/** Compact signature of everything about a tile that affects its mesh. */
export function tileSignature(t: Tile): number {
  const dig = Math.round(Math.max(0, Math.min(1, t.digProgress || 0)) * 20);
  return (
    t.kind |
    (t.room << 4) |
    ((t.fortified ? 1 : 0) << 8) |
    ((t.explored ? 1 : 0) << 9) |
    (t.door << 10) |
    (t.trap << 12) |
    ((t.rally ? 1 : 0) << 14) |
    ((t.torch ? 1 : 0) << 15) |
    (dig << 16)
  );
}

/* ---------------------------------------------------------------- mesher */

const SEG = 3;

/** How many tiles into solid ground the light from open floor reaches. */
export const DEPTH_REACH = 5;

export class TerrainMesher {
  private grid!: Grid;
  private info: Info[] = [];
  /** Tiles of solid ground between this tile and the nearest open floor (0 on open floor). */
  private depth: Float32Array = new Float32Array(0);
  private b: Record<string, Bucket> = {};
  private m4 = new THREE.Matrix4();
  private n3 = new THREE.Matrix3();
  private v = new THREE.Vector3();

  /** Cache tile infos for the whole grid (cheap; called before a batch of chunk builds). */
  prepare(grid: Grid): void {
    this.grid = grid;
    const n = grid.width * grid.height;
    if (this.info.length !== n) this.info = new Array(n);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        this.info[y * grid.width + x] = infoOf(grid, x, y);
      }
    }
    this.computeDepth();
  }

  /** Breadth-first distance from open floor, so solid ground can fall away into the dark. */
  private computeDepth(): void {
    const w = this.grid.width;
    const h = this.grid.height;
    const n = w * h;
    if (this.depth.length !== n) this.depth = new Float32Array(n);
    const d = this.depth;
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < n; i++) {
      if (this.info[i].wall) {
        d[i] = DEPTH_REACH;
      } else {
        d[i] = 0;
        queue[tail++] = i;
      }
    }
    while (head < tail) {
      const i = queue[head++];
      const nd = d[i] + 1;
      if (nd >= DEPTH_REACH) continue;
      const x = i % w;
      const y = (i - x) / w;
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (d[j] > nd) {
          d[j] = nd;
          queue[tail++] = j;
        }
      }
    }
  }

  private depthAt(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) return DEPTH_REACH;
    return this.depth[y * this.grid.width + x];
  }

  /** Brightness of a wall-top lattice point: full beside open floor, dim deep inside the mass. */
  private depthShade(i: number, j: number): number {
    const u = i / SEG - 0.5;
    const v = j / SEG - 0.5;
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const fx = u - x0;
    const fy = v - y0;
    const a = this.depthAt(x0, y0);
    const b = this.depthAt(x0 + 1, y0);
    const c = this.depthAt(x0, y0 + 1);
    const e = this.depthAt(x0 + 1, y0 + 1);
    const dd = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
    const t = Math.max(0, Math.min(1, (dd - 1) / (DEPTH_REACH - 1)));
    const sm = t * t * (3 - 2 * t);
    return 1 - 0.68 * sm;
  }

  private at(x: number, y: number): Info {
    if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) return OOB;
    return this.info[y * this.grid.width + x];
  }

  /**
   * Classify a nominal lattice point (i,j in 1/SEG tile units from the grid origin) by the tiles touching it.
   * Returns weight for natural displacement, whether it borders open ground, and AO terms.
   */
  private pointClass(i: number, j: number): { w: number; open: boolean; wallTouch: number; lava: boolean } {
    const xa = Math.floor((i - 0.5) / SEG);
    const xb = Math.floor((i + 0.5) / SEG);
    const ya = Math.floor((j - 0.5) / SEG);
    const yb = Math.floor((j + 0.5) / SEG);
    let w = 1;
    let open = false;
    let wallTouch = 0;
    let lava = false;
    for (let ty = ya; ty <= yb; ty++) {
      for (let tx = xa; tx <= xb; tx++) {
        const inf = this.at(tx, ty);
        if (inf.wall) {
          wallTouch++;
          if (!inf.natural) w = 0;
        } else {
          open = true;
          if (inf.top === 'lava') lava = true;
        }
      }
    }
    return { w, open, wallTouch, lava };
  }

  private px(i: number): number {
    return (i / SEG - this.grid.width / 2) * TILE_SIZE;
  }
  private pz(j: number): number {
    return (j / SEG - this.grid.height / 2) * TILE_SIZE;
  }

  /** Displaced position of a wall-top lattice point at base height h. */
  private wallPoint(i: number, j: number, h: number, out: THREE.Vector3): THREE.Vector3 {
    const x = this.px(i);
    const z = this.pz(j);
    const pc = this.pointClass(i, j);
    if (pc.w <= 0) return out.set(x, h, z);
    const dx = (vnoise(x * 0.85, z * 0.85, 1) - 0.5) * 0.36;
    const dz = (vnoise(x * 0.85, z * 0.85, 2) - 0.5) * 0.36;
    const dy = (vnoise(x * 0.6, z * 0.6, 3) - 0.5) * 0.54 + (vnoise(x * 2.1, z * 2.1, 4) - 0.5) * 0.12;
    const drop = pc.open ? 0.28 : 0;
    return out.set(x + dx, h + dy - drop, z + dz);
  }

  /** Horizontal-only displacement (wall foot / skirt bottoms). */
  private footPoint(i: number, j: number, y: number, out: THREE.Vector3): THREE.Vector3 {
    const x = this.px(i);
    const z = this.pz(j);
    const pc = this.pointClass(i, j);
    if (pc.w <= 0) return out.set(x, y, z);
    const dx = (vnoise(x * 0.85, z * 0.85, 1) - 0.5) * 0.36;
    const dz = (vnoise(x * 0.85, z * 0.85, 2) - 0.5) * 0.36;
    return out.set(x + dx, y, z + dz);
  }

  private bucket(name: string): Bucket {
    let b = this.b[name];
    if (!b) {
      b = new Bucket();
      this.b[name] = b;
    }
    return b;
  }

  private quad(
    b: Bucket,
    p: THREE.Vector3[],
    uv: number[],
    col: number[]
  ): void {
    // p: 4 corners counter-clockwise when seen from the front. Two triangles: 0-1-2, 0-2-3
    const ax = p[1].x - p[0].x;
    const ay = p[1].y - p[0].y;
    const az = p[1].z - p[0].z;
    const bx = p[3].x - p[0].x;
    const by = p[3].y - p[0].y;
    const bz = p[3].z - p[0].z;
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (const k of [0, 1, 2, 0, 2, 3]) {
      b.pos.push(p[k].x, p[k].y, p[k].z);
      b.nrm.push(nx, ny, nz);
      b.uv.push(uv[k * 2], uv[k * 2 + 1]);
      b.col.push(col[k * 3], col[k * 3 + 1], col[k * 3 + 2]);
    }
  }

  private q = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  private emitTop(tx: number, ty: number, inf: Info): void {
    const b = this.bucket(inf.top);
    const q = this.q;
    const i0 = tx * SEG;
    const j0 = ty * SEG;
    const liquid = inf.top === 'lava' || inf.top === 'water';
    const flatTop = !inf.wall || !inf.natural;
    const t = this.grid.get(tx, ty)!;
    const room = t.room;
    // Fog caps & liquids: a single quad is enough
    const seg = inf.top === 'fog' || liquid ? 1 : SEG;
    const stepI = SEG / seg;
    const cols: number[] = new Array(12);
    const uvs: number[] = new Array(8);
    for (let a = 0; a < seg; a++) {
      for (let c = 0; c < seg; c++) {
        const ia = i0 + a * stepI;
        const ib = ia + stepI;
        const ja = j0 + c * stepI;
        const jb = ja + stepI;
        const corners: Array<[number, number]> = [
          [ia, jb],
          [ib, jb],
          [ib, ja],
          [ia, ja],
        ];
        for (let k = 0; k < 4; k++) {
          const [ci, cj] = corners[k];
          if (flatTop) q[k].set(this.px(ci), inf.h, this.pz(cj));
          else this.wallPoint(ci, cj, inf.h, q[k]);
          uvs[k * 2] = q[k].x / 4;
          uvs[k * 2 + 1] = q[k].z / 4;
          let r = inf.tr;
          let g = inf.tg;
          let bl = inf.tb;
          if (!liquid && inf.top !== 'fog') {
            const pc = this.pointClass(ci, cj);
            if (!inf.wall) {
              // contact shadow where floors meet walls
              const onEdge = ci % SEG === 0 || cj % SEG === 0;
              if (onEdge && pc.wallTouch > 0) {
                const ao = pc.wallTouch >= 2 ? 0.42 : 0.6;
                r *= ao;
                g *= ao;
                bl *= ao;
              }
              // inlaid trim around room perimeters
              if (room !== RoomType.None && onEdge) {
                const li = ci - i0;
                const lj = cj - j0;
                let border = false;
                if (li === 0 && this.grid.get(tx - 1, ty)?.room !== room) border = true;
                if (li === SEG && this.grid.get(tx + 1, ty)?.room !== room) border = true;
                if (lj === 0 && this.grid.get(tx, ty - 1)?.room !== room) border = true;
                if (lj === SEG && this.grid.get(tx, ty + 1)?.room !== room) border = true;
                if (border) {
                  r *= 0.5;
                  g *= 0.5;
                  bl *= 0.5;
                }
              }
              if (pc.lava) {
                r = r * 1.25 + 0.5;
                g = g * 0.95 + 0.14;
                bl *= 0.7;
              }
            } else {
              if (pc.open) {
                // rim light on wall shoulders
                r *= 1.1;
                g *= 1.1;
                bl *= 1.1;
              }
              // solid ground recedes: warm and lit at the dig face, cool and dim deep inside
              const ds = this.depthShade(ci, cj);
              const mineral = vnoise(q[k].x * 0.27, q[k].z * 0.27, 71);
              r *= ds * (0.56 + 0.78 * mineral);
              g *= ds * (0.83 + 0.36 * mineral);
              bl *= ds * (1.39 - 0.51 * mineral) + (1 - ds) * 0.32;
            }
          }
          cols[k * 3] = r;
          cols[k * 3 + 1] = g;
          cols[k * 3 + 2] = bl;
        }
        this.quad(b, q, uvs, cols);
      }
    }
  }

  /** Skirt between this tile's top and a lower neighbour across edge (dx,dy). */
  private emitSide(tx: number, ty: number, inf: Info, dx: number, dy: number): void {
    const nb = this.at(tx + dx, ty + dy);
    if (nb.h >= inf.h - 0.02) return;
    const b = this.bucket(inf.side);
    const q = this.q;
    const i0 = tx * SEG;
    const j0 = ty * SEG;
    const lava = nb.top === 'lava';
    const cols: number[] = new Array(12);
    const uvs: number[] = new Array(8);
    for (let s = 0; s < SEG; s++) {
      // lattice endpoints of this segment, ordered so the face winds counter-clockwise seen from outside
      let ia: number, ja: number, ib: number, jb: number;
      if (dx === 1) {
        ia = i0 + SEG; ib = ia; ja = j0 + s + 1; jb = j0 + s;
      } else if (dx === -1) {
        ia = i0; ib = ia; ja = j0 + s; jb = j0 + s + 1;
      } else if (dy === 1) {
        ja = j0 + SEG; jb = ja; ia = i0 + s; ib = i0 + s + 1;
      } else {
        ja = j0; jb = ja; ia = i0 + s + 1; ib = i0 + s;
      }
      const topA = new THREE.Vector3();
      const topB = new THREE.Vector3();
      const botA = new THREE.Vector3();
      const botB = new THREE.Vector3();
      if (inf.wall && inf.natural) {
        this.wallPoint(ia, ja, inf.h, topA);
        this.wallPoint(ib, jb, inf.h, topB);
      } else {
        topA.set(this.px(ia), inf.h, this.pz(ja));
        topB.set(this.px(ib), inf.h, this.pz(jb));
      }
      if (nb.wall && nb.natural) {
        this.wallPoint(ia, ja, nb.h, botA);
        this.wallPoint(ib, jb, nb.h, botB);
      } else if (inf.wall && inf.natural) {
        this.footPoint(ia, ja, nb.h - 0.03, botA);
        this.footPoint(ib, jb, nb.h - 0.03, botB);
      } else {
        botA.set(this.px(ia), nb.h - 0.03, this.pz(ja));
        botB.set(this.px(ib), nb.h - 0.03, this.pz(jb));
      }
      // vertical subdivision so AO gradient + per-vertex lighting behave
      const rows = inf.h - nb.h > 1.2 ? 3 : 1;
      for (let r = 0; r < rows; r++) {
        const f0 = r / rows;
        const f1 = (r + 1) / rows;
        q[0].copy(botA).lerp(topA, f0);
        q[1].copy(botB).lerp(topB, f0);
        q[2].copy(botB).lerp(topB, f1);
        q[3].copy(botA).lerp(topA, f1);
        for (let k = 0; k < 4; k++) {
          const along = dx !== 0 ? q[k].z : q[k].x;
          uvs[k * 2] = along / 4;
          uvs[k * 2 + 1] = q[k].y / 4;
          const f = k < 2 ? f0 : f1;
          // darker at the foot, brighter toward the lip
          const ao = inf.wall ? 0.5 + 0.5 * Math.min(1, f * 1.6) : 0.55 + 0.3 * f;
          let cr = inf.wall ? inf.tr * ao : 0.55 * ao;
          let cg = inf.wall ? inf.tg * ao : 0.5 * ao;
          let cb = inf.wall ? inf.tb * ao : 0.48 * ao;
          if (lava) {
            const heat = 1 - f;
            cr = cr * (1 + heat * 1.2) + heat * 0.9;
            cg = cg * (1 + heat * 0.1) + heat * 0.22;
            cb *= 1 - heat * 0.4;
          }
          cols[k * 3] = cr;
          cols[k * 3 + 1] = cg;
          cols[k * 3 + 2] = cb;
        }
        this.quad(b, q, uvs, cols);
      }
    }
  }

  private appendProp(geo: PropGeo | null, wx: number, wy: number, wz: number, rotY = 0): void {
    if (!geo) return;
    this.m4.makeRotationY(rotY);
    this.m4.setPosition(wx, wy, wz);
    this.n3.getNormalMatrix(this.m4);
    const parts: Array<['matte' | 'metal' | 'glow', THREE.BufferGeometry | null]> = [
      ['matte', geo.matte],
      ['metal', geo.metal],
      ['glow', geo.glow],
    ];
    for (const [name, g] of parts) {
      if (!g) continue;
      const b = this.bucket(name);
      const pos = g.getAttribute('position');
      const nrm = g.getAttribute('normal');
      const col = g.getAttribute('color');
      const v = this.v;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(this.m4);
        b.pos.push(v.x, v.y, v.z);
        if (nrm) {
          v.fromBufferAttribute(nrm, i).applyMatrix3(this.n3).normalize();
          b.nrm.push(v.x, v.y, v.z);
        } else {
          b.nrm.push(0, 1, 0);
        }
        if (col) b.col.push(col.getX(i), col.getY(i), col.getZ(i));
        else b.col.push(1, 1, 1);
      }
    }
  }

  private isSolidTile(x: number, y: number): boolean {
    return this.at(x, y).wall;
  }

  buildChunk(cx: number, cy: number): ChunkBuild {
    this.b = {};
    const grid = this.grid;
    const features: ChunkFeatures = {
      torches: [],
      doors: [],
      sentries: [],
      portals: [],
      gold: [],
      lava: [],
      heart: null,
    };
    const x0 = cx * CHUNK;
    const y0 = cy * CHUNK;
    const x1 = Math.min(grid.width, x0 + CHUNK);
    const y1 = Math.min(grid.height, y0 + CHUNK);
    for (let ty = y0; ty < y1; ty++) {
      for (let tx = x0; tx < x1; tx++) {
        const t = grid.get(tx, ty)!;
        const inf = this.at(tx, ty);
        const w = grid.tileToWorld(tx, ty);
        this.emitTop(tx, ty, inf);
        let exposed = false;
        let minOpen = 0;
        {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nb = this.at(tx + dx, ty + dy);
            if (tx + dx < 0 || ty + dy < 0 || tx + dx >= grid.width || ty + dy >= grid.height) continue;
            if (nb.h < inf.h - 0.02) {
              this.emitSide(tx, ty, inf, dx, dy);
              if (!nb.wall) {
                exposed = true;
                minOpen = Math.min(minOpen, nb.h);
              }
            }
          }
        }
        const ore = t.kind === TileKind.Gold && !t.fortified;
        if (ore || (t.kind === TileKind.Rock && hash2(tx, ty, 58) > 0.65)) {
          this.appendProp(outcropGeo(tx, ty, ore), w.x, inf.h, w.z, hash2(tx, ty, 28) * Math.PI);
        }
        if (!t.explored) continue;

        // Ground plate under displaced walls so receding outlines never reveal the void
        if (inf.wall && inf.natural && exposed) {
          const q = this.q;
          const y = minOpen - 0.02;
          q[0].set(w.x - 1, y, w.z + 1);
          q[1].set(w.x + 1, y, w.z + 1);
          q[2].set(w.x + 1, y, w.z - 1);
          q[3].set(w.x - 1, y, w.z - 1);
          const c = 0.3;
          this.quad(
            this.bucket('dirt'),
            q,
            [q[0].x / 4, q[0].z / 4, q[1].x / 4, q[1].z / 4, q[2].x / 4, q[2].z / 4, q[3].x / 4, q[3].z / 4],
            [c, c, c, c, c, c, c, c, c, c, c, c]
          );
        }

        if ((t.kind === TileKind.Gold || t.kind === TileKind.Gem) && !t.fortified) features.gold.push({ wx: w.x, wz: w.z, h: inf.h });
        if (t.kind === TileKind.Lava) features.lava.push({ wx: w.x, wz: w.z });
        if (t.kind === TileKind.BridgeWood || t.kind === TileKind.BridgeStone) {
          // run the deck along the crossing direction
          const ns = !this.isSolidTile(tx, ty - 1) && this.at(tx, ty - 1).h > LIQUID_Y + 0.1;
          const ss = !this.isSolidTile(tx, ty + 1) && this.at(tx, ty + 1).h > LIQUID_Y + 0.1;
          const nB = grid.isBridge(tx, ty - 1) || grid.isBridge(tx, ty + 1);
          const alongZ = ns || ss || nB;
          this.appendProp(bridgeGeo(t.kind === TileKind.BridgeStone), w.x, 0, w.z, alongZ ? 0 : Math.PI / 2);
        }
        if (t.kind === TileKind.Gem && !t.fortified) this.appendProp(gemClusterGeo(tx, ty), w.x, inf.h, w.z);
        if (t.kind === TileKind.HeroGate && t.explored) this.appendProp(heroGateGeo(), w.x, 0, w.z);
        if (t.kind === TileKind.Heart) {
          this.appendProp(heartPedestalGeo(), w.x, 0, w.z);
          features.heart = { wx: w.x, wz: w.z };
        }
        if (t.kind === TileKind.Claimed && t.room !== RoomType.None) {
          let mask = 0;
          if (grid.get(tx, ty - 1)?.room === t.room) mask |= 1;
          if (grid.get(tx + 1, ty)?.room === t.room) mask |= 2;
          if (grid.get(tx, ty + 1)?.room === t.room) mask |= 4;
          if (grid.get(tx - 1, ty)?.room === t.room) mask |= 8;
          // Anchor a single landmark in rectangular rooms, even as they expand east or south.
          const landmark = mask === 15 && grid.get(tx-2,ty)?.room !== t.room && grid.get(tx,ty-2)?.room !== t.room;
          this.appendProp(roomPropGeo(t.room, tx, ty, mask, landmark), w.x, 0, w.z);
          if (t.room === RoomType.Portal) features.portals.push({ wx: w.x, wz: w.z });
        }
        if (t.door !== DoorState.None && !inf.wall) {
          // Passage runs between the two open sides; frame spans the solid sides
          const solidX = this.isSolidTile(tx + 1, ty) || this.isSolidTile(tx - 1, ty);
          const solidY = this.isSolidTile(tx, ty + 1) || this.isSolidTile(tx, ty - 1);
          const rotY = solidX || !solidY ? 0 : Math.PI / 2;
          this.appendProp(doorFrameGeo(), w.x, 0, w.z, rotY);
          features.doors.push({ tx, ty, wx: w.x, wz: w.z, rotY, open: t.door === DoorState.Open });
        }
        if (t.trap === TrapType.Sentry && !inf.wall) {
          this.appendProp(sentryBaseGeo(), w.x, 0, w.z);
          features.sentries.push({ tx, ty, wx: w.x, wz: w.z });
        }
        if (t.trap === TrapType.Spike && !inf.wall) {
          this.appendProp(spikeTrapGeo(), w.x, 0, w.z);
        }
        if (t.rally && !inf.wall) {
          this.appendProp(rallyFlagGeo(), w.x, 0, w.z);
        }
        if (t.torch && !inf.wall) {
          // mount on the first solid neighbouring wall face
          const dirs: Array<[number, number, number]> = [
            [0, -1, 0],
            [1, 0, -Math.PI / 2],
            [0, 1, Math.PI],
            [-1, 0, Math.PI / 2],
          ];
          for (const [dx, dy, rot] of dirs) {
            const nb = this.at(tx + dx, ty + dy);
            if (!nb.wall || nb.top === 'fog' || nb.h < 2) continue;
            // sconce geometry points out toward +Z from a wall at local z=0
            const inset = nb.natural ? 0.2 : 0.02;
            const sx = w.x + dx * (1 - inset);
            const sz = w.z + dy * (1 - inset);
            this.appendProp(torchSconceGeo(), sx, 1.25, sz, rot);
            features.torches.push({
              x: sx + Math.sin(rot) * TORCH_FLAME_Z,
              y: 1.25 + TORCH_FLAME_Y,
              z: sz + Math.cos(rot) * TORCH_FLAME_Z,
            });
            break;
          }
        }
      }
    }

    const geos: Partial<Record<BucketName, THREE.BufferGeometry>> = {};
    for (const name of ALL_BUCKETS) {
      const b = this.b[name];
      if (!b || b.pos.length === 0) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
      if (b.uv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      g.computeBoundingSphere();
      geos[name] = g;
    }
    this.b = {};
    return { geos, features };
  }
}
