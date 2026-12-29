/**
 * Procedural PBR surface sets (albedo + tangent-space normal + roughness/metalness [+ emissive]).
 *
 * Every surface is described by a tileable function of (u, v) that returns height, colour,
 * roughness and metalness. The baker turns that into GPU textures; normals come from the
 * height field so lighting, albedo and relief always agree.
 */
import * as THREE from 'three';

export interface Surf {
  /** Height 0..1 — drives the normal map. */
  h: number;
  /** sRGB colour 0..255. */
  r: number;
  g: number;
  b: number;
  rough: number;
  metal: number;
  /** Optional emissive mask 0..1. */
  em?: number;
}

export interface SurfaceSet {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  ormMap: THREE.DataTexture;
  emissiveMap: THREE.DataTexture | null;
}

export type SurfaceName =
  | 'earth'
  | 'rock'
  | 'gold'
  | 'brick'
  | 'dirt'
  | 'flag'
  | 'planks'
  | 'straw'
  | 'marble';

/* ------------------------------------------------------------------ noise */

function hash(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const sstep = (a: number, b: number, x: number) => smooth(clamp01((x - a) / (b - a)));

/** Periodic value noise; x,y in lattice units, wraps every `period` cells. */
function pnoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const xa = mod(x0, period);
  const xb = mod(x0 + 1, period);
  const ya = mod(y0, period);
  const yb = mod(y0 + 1, period);
  const a = hash(xa, ya, seed);
  const b = hash(xb, ya, seed);
  const c = hash(xa, yb, seed);
  const d = hash(xb, yb, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Tileable fractal noise over u,v in [0,1). */
function fbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * pnoise(u * p, v * p, p, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

interface Cell {
  f1: number;
  f2: number;
  id: number;
}
const cellOut: Cell = { f1: 0, f2: 0, id: 0 };

/** Periodic Worley noise. Distances are in cell units. Returns a shared object. */
function worley(u: number, v: number, period: number, seed: number): Cell {
  const x = u * period;
  const y = v * period;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx;
      const cy = yi + dy;
      const wx = mod(cx, period);
      const wy = mod(cy, period);
      const px = cx + hash(wx, wy, seed);
      const py = cy + hash(wx, wy, seed + 53);
      const d = Math.hypot(px - x, py - y);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash(wx, wy, seed + 101);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  cellOut.f1 = f1;
  cellOut.f2 = f2;
  cellOut.id = id;
  return cellOut;
}

/* ------------------------------------------------------------- surfaces */

const S: Surf = { h: 0, r: 0, g: 0, b: 0, rough: 1, metal: 0, em: 0 };

function earth(u: number, v: number): Surf {
  const big = fbm(u, v, 3, 3, 11);
  const fine = fbm(u, v, 16, 4, 23);
  const c = worley(u + fine * 0.051, v + big * 0.067, 7, 31);
  const clump = 1 - clamp01(c.f1 * 1.25);
  const crack = sstep(0.0, 0.09, c.f2 - c.f1);
  let h = big * 0.3 + fine * 0.3 + clump * 0.4;
  h *= 0.69 + 0.31 * crack;
  // Soft horizontal strata so wall faces read as layered soil
  const strata = 0.5 + 0.5 * Math.sin((v + big * 0.12) * Math.PI * 2 * 5);
  const tone = clamp01(h * 0.95 + strata * 0.14 + (c.id - 0.5) * 0.18);
  S.r = mix(40, 146, tone);
  S.g = mix(33, 108, tone);
  S.b = mix(36, 83, tone);
  // reddish clay patches
  const clay = sstep(0.55, 0.8, fbm(u, v, 4, 2, 77));
  S.r += clay * 12;
  S.g -= clay * 4;
  // embedded pebbles
  const p = worley(u, v, 26, 91);
  if (p.id > 0.8 && p.f1 < 0.3) {
    const k = sstep(0.3, 0.12, p.f1);
    const grey = 58 + p.id * 44;
    S.r = mix(S.r, grey, k);
    S.g = mix(S.g, grey * 0.96, k);
    S.b = mix(S.b, grey * 0.9, k);
    h = mix(h, 0.95, k * 0.8);
  }
  S.h = h;
  S.rough = 0.59 + 0.36 * fine;
  S.metal = 0;
  S.em = 0;
  return S;
}

function rock(u: number, v: number): Surf {
  const c = worley(u, v, 5, 7);
  const id = c.id;
  const edge = c.f2 - c.f1;
  const crack = sstep(0.0, 0.07, edge);
  const fine = fbm(u, v, 20, 4, 5);
  const big = fbm(u, v, 3, 3, 61);
  const facet = 0.35 + id * 0.5 + (0.5 - c.f1) * 0.25;
  const h = clamp01(facet * crack + fine * 0.16);
  const tone = clamp01(0.2 + h * 0.6 + (fine - 0.5) * 0.5 + (big - 0.5) * 0.3);
  S.r = mix(34, 118, tone);
  S.g = mix(36, 120, tone);
  S.b = mix(46, 136, tone);
  // mineral veining
  const vein = sstep(0.035, 0.0, Math.abs(fbm(u, v, 6, 3, 133) - 0.5));
  S.r = mix(S.r, 168, vein * 0.5);
  S.g = mix(S.g, 172, vein * 0.5);
  S.b = mix(S.b, 186, vein * 0.5);
  S.h = h;
  S.rough = 0.72 + fine * 0.2;
  S.metal = 0;
  S.em = 0;
  return S;
}

function gold(u: number, v: number): Surf {
  earth(u, v);
  // darker host rock so the ore pops
  S.r *= 0.72;
  S.g *= 0.7;
  S.b *= 0.74;
  const vein = sstep(0.045, 0.009, Math.abs(fbm(u, v, 5, 3, 201) - 0.5)) * sstep(0.45, 0.6, fbm(u, v, 3, 2, 207));
  const n = worley(u, v, 11, 211);
  const nugget = n.id > 0.6 ? sstep(0.3, 0.16, n.f1) : 0;
  const k = clamp01(Math.max(vein * 0.9, nugget));
  if (k > 0) {
    const sparkle = fbm(u, v, 48, 2, 222);
    const lum = 0.7 + sparkle * 0.5;
    S.r = mix(S.r, 255 * lum, k);
    S.g = mix(S.g, 196 * lum, k);
    S.b = mix(S.b, 52 * lum, k);
    S.h = mix(S.h, 0.75 + sparkle * 0.25, k);
    S.rough = mix(0.92, 0.24 + sparkle * 0.2, k);
    S.metal = k;
    S.em = k * (0.08 + sstep(0.7, 0.9, sparkle) * 0.9);
  }
  return S;
}

function brick(u: number, v: number): Surf {
  const rows = 8;
  const cols = 4;
  const row = Math.floor(v * rows);
  const fy = v * rows - row;
  const ushift = u * cols + (row % 2) * 0.5;
  const col = Math.floor(ushift);
  const fx = ushift - col;
  const id = hash(mod(col, cols), row, 301);
  const id2 = hash(mod(col, cols), row, 302);
  const warp = (fbm(u, v, 24, 2, 303) - 0.5) * 0.05;
  const ex = Math.min(fx, 1 - fx) * (1 / cols) * 4 + warp;
  const ey = Math.min(fy, 1 - fy) * (1 / rows) * 8 + warp;
  const d = Math.min(ex * 0.5, ey);
  const face = sstep(0.045, 0.13, d);
  const grain = fbm(u, v, 32, 3, 304);
  const chip = sstep(0.62, 0.8, fbm(u, v, 14, 3, 305)) * (1 - sstep(0.12, 0.3, d));
  const h = clamp01(face * (0.62 + id * 0.22 + grain * 0.16) - chip * 0.35);
  const tone = clamp01(0.3 + id * 0.45 + (grain - 0.5) * 0.5);
  const br = mix(74, 142, tone);
  const bg = mix(68, 132, tone);
  const bb = mix(80, 146, tone);
  // a few warmer, mossy or scorched stones
  const warm = id2 > 0.8 ? 1 : 0;
  const moss = id2 < 0.12 ? sstep(0.4, 0.7, grain) : 0;
  let r = br + warm * 16;
  let g = bg + warm * 4 + moss * 14;
  let b = bb - warm * 14 - moss * 18;
  const m = 1 - face;
  r = mix(r, 30, m);
  g = mix(g, 26, m);
  b = mix(b, 32, m);
  S.r = r * (1 - chip * 0.3);
  S.g = g * (1 - chip * 0.3);
  S.b = b * (1 - chip * 0.3);
  S.h = h;
  S.rough = mix(0.95, 0.68 + grain * 0.2, face);
  S.metal = 0;
  S.em = 0;
  return S;
}

function dirt(u: number, v: number): Surf {
  const big = fbm(u, v, 4, 3, 401);
  const fine = fbm(u, v, 22, 4, 402);
  const c = worley(u, v, 14, 403);
  const crack = sstep(0.0, 0.05, c.f2 - c.f1);
  let h = (big * 0.45 + fine * 0.55) * (0.7 + 0.3 * crack);
  const tone = clamp01(h * 1.1 + (c.id - 0.5) * 0.12);
  S.r = mix(40, 104, tone);
  S.g = mix(28, 74, tone);
  S.b = mix(20, 48, tone);
  const p = worley(u, v, 30, 404);
  if (p.id > 0.8 && p.f1 < 0.26) {
    const k = sstep(0.26, 0.1, p.f1);
    const grey = 80 + p.id * 50;
    S.r = mix(S.r, grey, k);
    S.g = mix(S.g, grey * 0.95, k);
    S.b = mix(S.b, grey * 0.9, k);
    h = mix(h, 0.9, k * 0.7);
  }
  S.h = h;
  S.rough = 0.96;
  S.metal = 0;
  S.em = 0;
  return S;
}

/** Fitted flagstones — 4×4 pavers per texture (texture spans 2×2 tiles → joints sit on tile edges). */
function flag(u: number, v: number): Surf {
  const n = 4;
  const cx = Math.floor(u * n);
  const cy = Math.floor(v * n);
  const fx = u * n - cx;
  const fy = v * n - cy;
  const id = hash(cx, cy, 501);
  const id2 = hash(cx, cy, 502);
  const warp = (fbm(u, v, 20, 2, 503) - 0.5) * 0.035;
  const d = Math.min(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy)) + warp;
  const face = sstep(0.006, 0.052, d);
  const u0 = Math.abs(fx - 0.5), v0 = Math.abs(fy - 0.5);
  // Chamfered slate, with a bronze lozenge at each four-way junction.
  const corner = 1 - u0 - v0;
  const pin = 1 - sstep(0.087, 0.109, corner);
  const bevel = 1 - sstep(0.012, 0.028, Math.abs(corner - 0.153));
  const fillet = 1 - sstep(0.004, 0.016, Math.abs(d - 0.079));
  const lip = 1 - sstep(0.005, 0.02, Math.abs(d - 0.111));
  const inlay = Math.max(pin, bevel * 0.84, fillet * 0.52, lip * 0.23);
  const etch = (1 - sstep(0.008, 0.025, Math.abs(corner - 0.115))) * face;
  const grain = fbm(u, v, 28, 4, 504);
  const wear = fbm(u, v, 5, 3, 505);
  const cr = worley(u, v, 7, 506);
  const crack = id2 > 0.55 ? 1 - sstep(0.0, 0.025, cr.f2 - cr.f1) * 1 : 0;
  const crackK = crack * face * 0.55;
  const h = clamp01(face * (0.66 + id * 0.14 + grain * 0.2) - crackK * 0.4);
  const tone = clamp01(0.42 + (id - 0.5) * 0.34 + (grain - 0.5) * 0.4 + (wear - 0.5) * 0.3);
  let r = mix(63, 139, tone);
  let g = mix(68, 146, tone);
  let b = mix(84, 172, tone);
  const m = 1 - face;
  r = mix(r, 26, m);
  g = mix(g, 22, m);
  b = mix(b, 22, m);
  const dk = 1 - crackK - etch * 0.32;
  S.r = mix(r * dk, 203, inlay);
  S.g = mix(g * dk, 151, inlay);
  S.b = mix(b * dk, 89, inlay);
  S.h = mix(h, 0.82, pin) - bevel * 0.09 - etch * 0.065 + fillet * 0.035;
  S.rough = mix(mix(0.95, 0.35 + grain * 0.29 + wear * 0.16, face), 0.31, inlay);
  S.metal = inlay * 0.72;
  S.em = 0;
  return S;
}

function planks(u: number, v: number): Surf {
  const boards = 8;
  const bi = Math.floor(v * boards);
  const fy = v * boards - bi;
  const off = hash(bi, 0, 601);
  const seg = 2;
  const us = u * seg + off;
  const si = Math.floor(us);
  const fx = us - si;
  const id = hash(mod(si, seg), bi, 602);
  const dy = Math.min(fy, 1 - fy);
  const dx = Math.min(fx, 1 - fx) * (boards / seg);
  const face = sstep(0.03, 0.09, Math.min(dy, dx));
  // wood grain: noise stretched along the board
  const g1 = pnoise(u * 6 + id * 7, v * 96, 96, 603);
  const g2 = pnoise(u * 3, v * 192 + id * 31, 192, 604);
  const rings = Math.sin(Math.PI * 2 * (v * 52 + g1 * 2.2 + id));
  const grain = g1 * 0.64 + g2 * 0.36 + rings * 0.105;
  const knotC = worley(u * 0.5 + id, v, 6, 605);
  const knot = id > 0.6 ? sstep(0.16, 0.05, knotC.f1) : 0;
  const h = clamp01(face * (0.6 + grain * 0.25 + id * 0.1) - knot * 0.15);
  const tone = clamp01(0.3 + id * 0.4 + (grain - 0.5) * 0.55 - knot * 0.3);
  let r = mix(88, 184, tone);
  let g = mix(58, 132, tone);
  let b = mix(34, 84, tone);
  const m = 1 - face;
  r = mix(r, 20, m);
  g = mix(g, 13, m);
  b = mix(b, 9, m);
  // nail heads near board ends
  const nx = Math.abs(fx - 0.06) < 0.012 || Math.abs(fx - 0.94) < 0.012;
  const ny = Math.abs(fy - 0.25) < 0.06 || Math.abs(fy - 0.75) < 0.06;
  let metal = 0;
  if (nx && ny) {
    r = 70;
    g = 68;
    b = 72;
    metal = 0.8;
  }
  S.r = r;
  S.g = g;
  S.b = b;
  S.h = h;
  S.rough = metal ? 0.45 : 0.62 + grain * 0.25;
  S.metal = metal;
  S.em = 0;
  return S;
}

/** Value noise with independent periods per axis (for stretched, still-tileable fibres). */
function pnoise2(x: number, y: number, px: number, py: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const xa = mod(x0, px);
  const xb = mod(x0 + 1, px);
  const ya = mod(y0, py);
  const yb = mod(y0 + 1, py);
  const a = hash(xa, ya, seed);
  const b = hash(xb, ya, seed);
  const c = hash(xa, yb, seed);
  const d = hash(xb, yb, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

const STRAW_DIRS: Array<[number, number]> = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/** Trampled straw over packed earth — used for lairs, hatcheries and the sand of the pit. */
function straw(u: number, v: number): Surf {
  let h = 0;
  let tone = 0.5;
  for (let i = 0; i < 4; i++) {
    const [k1, k2] = STRAW_DIRS[i];
    const uu = u * k1 + v * k2; // across the fibre
    const vv = -u * k2 + v * k1; // along the fibre
    const f = pnoise2(uu * 72, vv * 6, 72, 6, 701 + i * 9);
    const w = pnoise2(uu * 10, vv * 10, 10, 10, 741 + i * 9);
    const line = sstep(0.6, 0.88, f) * sstep(0.35, 0.6, w);
    if (line > h) {
      h = line;
      tone = pnoise2(uu * 36, vv * 3, 36, 3, 781 + i * 9);
    }
  }
  const base = fbm(u, v, 8, 4, 791);
  const k = h;
  S.r = mix(mix(74, 120, base), mix(170, 226, tone), k);
  S.g = mix(mix(56, 92, base), mix(140, 190, tone), k);
  S.b = mix(mix(34, 58, base), mix(72, 104, tone), k);
  S.h = clamp01(base * 0.35 + h * 0.65);
  S.rough = 0.9;
  S.metal = 0;
  S.em = 0;
  return S;
}

/** Polished veined slabs with thin bronze inlay — 2×2 slabs per texture (one slab per tile). */
function marble(u: number, v: number): Surf {
  const n = 2;
  const cx = Math.floor(u * n);
  const cy = Math.floor(v * n);
  const fx = u * n - cx;
  const fy = v * n - cy;
  const id = hash(cx, cy, 801);
  const d = Math.min(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy));
  const inlay = 1 - sstep(0.012, 0.03, d);
  // inner diamond inlay
  const dia = Math.abs(Math.abs(fx - 0.5) + Math.abs(fy - 0.5) - 0.34);
  const inlay2 = 1 - sstep(0.006, 0.016, dia);
  const w1 = fbm(u, v, 4, 4, 802);
  const w2 = fbm(u, v, 9, 3, 803);
  const vein = sstep(0.06, 0.0, Math.abs(Math.sin((u * 2 + v * 3 + w1 * 2.4) * Math.PI * 2) * 0.5 + (w2 - 0.5)));
  const cloud = fbm(u, v, 6, 4, 804);
  const tone = clamp01(0.62 + (id - 0.5) * 0.12 + (cloud - 0.5) * 0.4 - vein * 0.45);
  let r = mix(110, 214, tone);
  let g = mix(106, 208, tone);
  let b = mix(108, 204, tone);
  const keyline = 1 - sstep(0.003, 0.011, Math.abs(dia - 0.034));
  const k = Math.max(inlay, inlay2 * 0.85, keyline * 0.58);
  r = mix(r, 150, k);
  g = mix(g, 106, k);
  b = mix(b, 46, k);
  S.r = r;
  S.g = g;
  S.b = b;
  S.h = clamp01(0.6 - vein * 0.05 - k * 0.18 + (cloud - 0.5) * 0.04);
  S.rough = mix(0.28 + cloud * 0.14, 0.36, k);
  S.metal = k * 0.85;
  S.em = 0;
  return S;
}

const SURFACES: Record<SurfaceName, { fn: (u: number, v: number) => Surf; bump: number }> = {
  earth: { fn: earth, bump: 5.5 },
  rock: { fn: rock, bump: 6.5 },
  gold: { fn: gold, bump: 5.5 },
  brick: { fn: brick, bump: 5.0 },
  dirt: { fn: dirt, bump: 3.5 },
  flag: { fn: flag, bump: 3.8 },
  planks: { fn: planks, bump: 3.0 },
  straw: { fn: straw, bump: 3.0 },
  marble: { fn: marble, bump: 1.6 },
};

/* ---------------------------------------------------------------- baker */

const cache = new Map<string, SurfaceSet>();
let texSize = 512;
let maxAniso = 8;

export function configurePbr(size: number, anisotropy: number): void {
  texSize = size;
  maxAniso = anisotropy;
}

function finish(tex: THREE.DataTexture, srgb: boolean): THREE.DataTexture {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = maxAniso;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function surface(name: SurfaceName): SurfaceSet {
  const hit = cache.get(name);
  if (hit) return hit;
  const { fn, bump } = SURFACES[name];
  const n = texSize;
  const mineral = name === 'rock' || name === 'earth' || name === 'gold' || name === 'dirt';
  const stone = name === 'brick' || name === 'flag' || name === 'marble';
  const albedo = new Uint8Array(n * n * 4);
  const orm = new Uint8Array(n * n * 4);
  const height = new Float32Array(n * n);
  let anyEm = false;
  const emData = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const s = fn((x + 0.5) / n, (y + 0.5) / n);
      // Bake fine grain into the existing mipmapped maps, including roughness.
      // Integral frequencies keep the veins continuous at texture boundaries.
      const u = (x + 0.5) / n, v = (y + 0.5) / n;
      const dust = hash(x, y, 966) - 0.5;
      const strata = mineral
        ? Math.sin(2 * Math.PI * (v * 17 + u * 4 + pnoise(u * 6, v * 6, 6, 961) * 1.7))
        : 0;
      const tooth = mineral ? 0.18 : stone ? 0.095 : 0.13;
      const fleck = mineral && dust > 0.47 && s.h > 0.45 ? 0.24 : 0;
      const value = 1 + dust * tooth + strata * 0.054 + fleck;
      s.r *= value;
      s.g *= value;
      s.b *= value;
      s.h += (value - 1) * (name === 'marble' ? 0.05 : 0.125);
      s.rough -= dust * 0.14 + fleck;
      const i = y * n + x;
      const j = i * 4;
      albedo[j] = s.r < 0 ? 0 : s.r > 255 ? 255 : s.r;
      albedo[j + 1] = s.g < 0 ? 0 : s.g > 255 ? 255 : s.g;
      albedo[j + 2] = s.b < 0 ? 0 : s.b > 255 ? 255 : s.b;
      albedo[j + 3] = 255;
      orm[j] = 255;
      orm[j + 1] = clamp01(s.rough) * 255;
      orm[j + 2] = clamp01(s.metal) * 255;
      orm[j + 3] = 255;
      height[i] = s.h;
      const em = s.em ?? 0;
      if (em > 0.01) anyEm = true;
      emData[j] = emData[j + 1] = emData[j + 2] = clamp01(em) * 255;
      emData[j + 3] = 255;
    }
  }
  // Normal map from height (wrapping Sobel)
  const normal = new Uint8Array(n * n * 4);
  const at = (x: number, y: number) => height[mod(y, n) * n + mod(x, n)];
  const k = bump * (n / 512);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx =
        at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const dy =
        at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      let nx = -dx * k;
      let ny = -dy * k;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      const j = (y * n + x) * 4;
      normal[j] = (nx * 0.5 + 0.5) * 255;
      normal[j + 1] = (ny * 0.5 + 0.5) * 255;
      normal[j + 2] = (nz / len) * 0.5 * 255 + 127.5;
      normal[j + 3] = 255;
      // bake a touch of cavity shading into albedo so relief reads even in flat light
      const lap = 4 * height[y * n + x] - at(x + 2, y) - at(x - 2, y) - at(x, y + 2) - at(x, y - 2);
      const span = n / 64;
      const wide = 4 * height[y * n + x] - at(x + span, y) - at(x - span, y) - at(x, y - span) - at(x, y + span);
      const cav = clamp01(0.88 + (height[y * n + x] - 0.5) * 0.34 + lap * 0.18 + wide * 0.075);
      albedo[j] *= cav;
      albedo[j + 1] *= cav;
      albedo[j + 2] *= cav;
    }
  }
  const set: SurfaceSet = {
    map: finish(new THREE.DataTexture(albedo, n, n, THREE.RGBAFormat), true),
    normalMap: finish(new THREE.DataTexture(normal, n, n, THREE.RGBAFormat), false),
    ormMap: finish(new THREE.DataTexture(orm, n, n, THREE.RGBAFormat), false),
    emissiveMap: anyEm ? finish(new THREE.DataTexture(emData, n, n, THREE.RGBAFormat), false) : null,
  };
  cache.set(name, set);
  return set;
}

/** Standard material wired to a baked surface set. Vertex colours tint + bake AO. */
export function surfaceMaterial(
  name: SurfaceName,
  opts: { color?: number; envMapIntensity?: number; emissive?: number; emissiveIntensity?: number; normalScale?: number } = {}
): THREE.MeshStandardMaterial {
  const s = surface(name);
  const mat = new THREE.MeshStandardMaterial({
    map: s.map,
    normalMap: s.normalMap,
    roughnessMap: s.ormMap,
    metalnessMap: s.ormMap,
    roughness: 1,
    metalness: 1,
    vertexColors: true,
    color: opts.color ?? 0xffffff,
    envMapIntensity: opts.envMapIntensity ?? 0.35,
  });
  const ns = opts.normalScale ?? 1;
  mat.normalScale.set(ns, ns);
  if (s.emissiveMap) {
    mat.emissiveMap = s.emissiveMap;
    mat.emissive = new THREE.Color(opts.emissive ?? 0xffffff);
    mat.emissiveIntensity = opts.emissiveIntensity ?? 1;
  }
  return mat;
}
