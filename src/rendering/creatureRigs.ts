/**
 * creatureRigs.ts — articulated, animated procedural creature models for Underkeep.
 *
 * Each creature kind is described once as a "blueprint": a joint hierarchy plus
 * a set of merged geometries (cached at module level).  A CreatureRig instance
 * clones the joint tree as THREE.Groups, creates its own materials (so tint /
 * hit-flash can modify them) and evaluates a procedural pose every frame.
 *
 * Conventions: feet on y = 0 at root origin, creature faces +Z, +X is its left.
 */
import * as THREE from 'three';
import { bakeRigOcclusion } from './rigOcclusion';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CreatureKind } from '../game/types';

export type RigAction =
  | 'idle' | 'walk' | 'dig' | 'work' | 'sleep' | 'eat' | 'attack'
  | 'pray' | 'held' | 'ko' | 'prisoner' | 'stunned' | 'cast';

export interface RigState {
  action: RigAction;
  time: number;
  dt: number;
  moveSpeed: number;
  selected: boolean;
  showHp: boolean;
  hpFrac: number;
  level: number;
  tint: 'heal' | 'feast' | null;
  carrying: boolean;
  hostile: boolean;
  /** Wave boss: swaps the hero into its champion livery. */
  champion?: boolean;
}

// ───────────────────────────────────────────────────────────── basics ──

const PI = Math.PI;
const TAU = PI * 2;
const SIDES = [1, -1] as const;
const sn = (s: number): string => (s > 0 ? 'L' : 'R');
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
const fract = (v: number): number => v - Math.floor(v);
const fin = (v: number, d = 0): number => (Number.isFinite(v) ? v : d);

/** Piecewise smooth keyframes: ks = [t0, v0, t1, v1, ...] with ascending t. */
function key(u: number, ks: number[]): number {
  if (u <= ks[0]) return ks[1];
  for (let i = 2; i < ks.length; i += 2) {
    if (u <= ks[i]) {
      const t = (u - ks[i - 2]) / Math.max(1e-6, ks[i] - ks[i - 2]);
      return lerp(ks[i - 1], ks[i + 1], smooth(t));
    }
  }
  return ks[ks.length - 1];
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ───────────────────────────────────────────────── geometry helpers ──
// These return fresh temporary geometries; only the merged results inside a
// blueprint are kept (and cached for the lifetime of the module).

const sph = (r: number, w = 14, h = 10): THREE.BufferGeometry => new THREE.SphereGeometry(r, w, h);
/** Partial sphere shell. phiC: PI/2 = front (+Z), PI = left (+X), 3PI/2 = back. */
const shell = (r: number, phiC: number, phiW: number, th0: number, thL: number, w = 14, h = 8): THREE.BufferGeometry =>
  new THREE.SphereGeometry(r, w, h, phiC - phiW / 2, phiW, th0, thL);
const cap = (r: number, len: number, rs = 10): THREE.BufferGeometry => new THREE.CapsuleGeometry(r, len, 4, rs);
const cyl = (rt: number, rb: number, h: number, rs = 10, open = false): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(rt, rb, h, rs, 1, open);
const cone = (r: number, h: number, rs = 8): THREE.BufferGeometry => new THREE.ConeGeometry(r, h, rs);
const tor = (R: number, r: number, arc = TAU, ts = 18, rs = 6): THREE.BufferGeometry =>
  new THREE.TorusGeometry(R, r, rs, ts, arc);

/** Lathe from flat [r0,y0,r1,y1,…] (ascending y → outward normals). phi 0 = +Z. */
function lathe(pts: number[], segs = 16, phiStart = 0, phiLen = TAU): THREE.BufferGeometry {
  const v: THREE.Vector2[] = [];
  for (let i = 0; i < pts.length; i += 2) v.push(new THREE.Vector2(Math.max(0.0001, pts[i]), pts[i + 1]));
  return new THREE.LatheGeometry(v, segs, phiStart, phiLen);
}

/** Tapered, round-capped limb hanging from the origin down to y = -len. */
function limb(r1: number, r2: number, len: number, bulge = 1, rs = 10): THREE.BufferGeometry {
  const p: number[] = [];
  for (let i = 0; i <= 3; i++) {
    const a = (i / 3) * (PI / 2);
    p.push(Math.sin(a) * r2, -len - Math.cos(a) * r2);
  }
  p.push(((r1 + r2) / 2) * bulge, -len * 0.5);
  for (let i = 0; i <= 3; i++) {
    const a = (i / 3) * (PI / 2);
    p.push(Math.cos(a) * r1, Math.sin(a) * r1);
  }
  return lathe(p, rs);
}

/** Rounded box centred on the origin. */
function rbox(w: number, h: number, d: number, r?: number): THREE.BufferGeometry {
  const b = Math.min(w, h, d) * 0.22;
  const rr = Math.max(0.001, Math.min(r ?? Math.min(w, h) * 0.25, w / 2 - b - 0.0005, h / 2 - b - 0.0005));
  const x = w / 2 - b;
  const y = h / 2 - b;
  const s = new THREE.Shape();
  s.moveTo(-x + rr, -y);
  s.lineTo(x - rr, -y);
  s.quadraticCurveTo(x, -y, x, -y + rr);
  s.lineTo(x, y - rr);
  s.quadraticCurveTo(x, y, x - rr, y);
  s.lineTo(-x + rr, y);
  s.quadraticCurveTo(-x, y, -x, y - rr);
  s.lineTo(-x, -y + rr);
  s.quadraticCurveTo(-x, -y, -x + rr, -y);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(0.0005, d - 2 * b),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 3,
  });
  g.translate(0, 0, -(d - 2 * b) / 2);
  return g;
}

function poly(pts: number[]): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) s.lineTo(pts[i], pts[i + 1]);
  s.closePath();
  return s;
}

/** Extrude a shape (or flat polygon) along Z, centred in Z. */
function ext(shape: THREE.Shape | number[], depth: number, bevel = 0, curveSegments = 6): THREE.BufferGeometry {
  const s = Array.isArray(shape) ? poly(shape) : shape;
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Flame / droplet: fat near the base, pointed top. Base at y = 0. */
function teardrop(r: number, h: number, rs = 8): THREE.BufferGeometry {
  return lathe([0, 0, r * 0.75, h * 0.08, r, h * 0.25, r * 0.8, h * 0.45, r * 0.42, h * 0.7, r * 0.12, h * 0.9, 0, h], rs);
}

/** Zig-zag the lowest ring of a lathe to make a tattered / pointed hem. */
function hem(g: THREE.BufferGeometry, amp: number, n: number): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) minY = Math.min(minY, pos.getY(i));
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) < minY + 1e-4) {
      const a = Math.atan2(pos.getX(i), pos.getZ(i));
      const f = fract((a / TAU) * n + 0.25);
      const tri = Math.abs(f * 2 - 1);
      pos.setY(i, minY + tri * amp);
    }
  }
  return g;
}

/** Tube along a list of [x,y,z] points. */
function tube(pts: number[], r: number, segs = 16, rs = 6): THREE.BufferGeometry {
  const v: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i += 3) v.push(new THREE.Vector3(pts[i], pts[i + 1], pts[i + 2]));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v), segs, r, rs, false);
}

/** Thin cylinder between two points. */
function rod(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, rs = 6): THREE.BufferGeometry {
  const a = new THREE.Vector3(ax, ay, az);
  const b = new THREE.Vector3(bx, by, bz);
  const d = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), rs);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  g.applyQuaternion(q);
  const m = a.add(b).multiplyScalar(0.5);
  g.translate(m.x, m.y, m.z);
  return g;
}

// ───────────────────────────────────────────────────────── materials ──

interface MatDef {
  color: number;
  rough?: number;
  metal?: number;
  emissive?: number;
  ei?: number;
  opacity?: number;
  double?: boolean;
  cracks?: boolean;
  noShadow?: boolean;
  flat?: boolean;
  /** Surface grain strength (albedo mottling); defaults by material type. */
  grain?: number;
  /** Procedural surface pattern; inferred from the material key when omitted. */
  look?: Look;
  /** Per-individual colour channel (1-3): this material is recoloured from the blueprint's palette. */
  accent?: 1 | 2 | 3;
}

type Look = 'skin' | 'scales' | 'cloth' | 'velvet' | 'chitin' | 'mail' | 'wood' | 'bone' | 'hair' | 'leather' | 'metal' | 'rock' | 'plain';
const LOOK_ID: Record<Look, number> = {
  skin: 0, scales: 1, cloth: 2, velvet: 3, chitin: 4, mail: 5, wood: 6, bone: 7, hair: 8, leather: 9, metal: 10, rock: 11, plain: 15,
};
const LOOK_BY_KEY: Record<string, Look> = {
  skin: 'skin', skinD: 'skin', hide: 'skin', hideD: 'skin', pale: 'skin', paleD: 'skin', crest: 'skin',
  scale: 'scales', scaleD: 'scales', belly: 'scales',
  leather: 'leather', leatherD: 'leather', apron: 'leather', book: 'leather',
  cloth: 'cloth', robe: 'cloth', robeD: 'cloth', robeL: 'cloth', dress: 'cloth', dressL: 'cloth', black: 'cloth',
  cloak: 'cloth', cloakD: 'cloth', cloakL: 'cloth', cape: 'cloth', blue: 'cloth', white: 'cloth', scarf: 'cloth',
  page: 'cloth', leaf: 'cloth', lace: 'cloth', paint: 'plain',
  lining: 'velvet', vest: 'velvet', coat: 'velvet', rose: 'velvet',
  wood: 'wood', thorn: 'wood', vine: 'wood',
  bone: 'bone', boneD: 'bone', tusk: 'bone', tooth: 'bone', claw: 'bone', fang: 'bone',
  hair: 'hair', beard: 'hair', plume: 'hair', rope: 'hair', fletch: 'hair',
  chitin: 'chitin', chitinD: 'chitin', membrane: 'chitin',
  steel: 'metal', steelD: 'mail', iron: 'metal', ironD: 'metal', rust: 'metal', edge: 'metal', silver: 'metal',
  gold: 'metal', brass: 'metal', trim: 'metal', plateD: 'metal', horn: 'bone',
  rock: 'rock', obsidian: 'plain', dark: 'plain', void: 'plain', string: 'plain',
};
function lookId(key: string, def: MatDef): number {
  if (def.noShadow) return LOOK_ID.plain;
  if (def.look) return LOOK_ID[def.look];
  if (key === 'plate') return (def.metal ?? 0) > 0.3 ? LOOK_ID.metal : LOOK_ID.rock;
  return LOOK_ID[LOOK_BY_KEY[key] ?? 'skin'];
}

const MATTE = '_matte';
const MATTE_D = '_matteD';
const isMatte = (d: MatDef): boolean =>
  !d.metal && !d.emissive && d.opacity === undefined && !d.cracks && d.rough === undefined;

let crackTex: THREE.Texture | null | undefined;
function getCrackTexture(): THREE.Texture | null {
  if (crackTex !== undefined) return crackTex;
  if (typeof document === 'undefined') return (crackTex = null);
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  if (!g) return (crackTex = null);
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  const rnd = mulberry(7731);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const crack = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    const steps = Math.max(2, Math.floor(len / 9));
    for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) {
      let px = x + ox;
      let py = y + oy;
      let aa = a;
      const r2 = mulberry(Math.floor(x * 31 + y * 17 + depth * 101));
      g.beginPath();
      g.moveTo(px, py);
      for (let i = 0; i < steps; i++) {
        aa += (r2() - 0.5) * 1.3;
        px += Math.cos(aa) * 9;
        py += Math.sin(aa) * 9;
        g.lineTo(px, py);
      }
      g.stroke();
    }
    void w;
  };
  for (const pass of [0, 1]) {
    const r3 = mulberry(99);
    for (let i = 0; i < 26; i++) {
      const x = r3() * S;
      const y = r3() * S;
      const a = r3() * TAU;
      const len = 40 + r3() * 90;
      const w = 1.6 + r3() * 2.6;
      if (pass === 0) {
        g.strokeStyle = 'rgba(255,255,255,0.28)';
        g.lineWidth = w * 3.4;
      } else {
        g.strokeStyle = 'rgba(255,255,255,1)';
        g.lineWidth = w;
      }
      crack(x, y, a, len, w, i);
    }
  }
  void rnd;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (crackTex = t);
}

/** Tiny warm/cool gradient environment so metals read as metal even when the scene has no env map. */
let envTex: THREE.Texture | null | undefined;
function getEnvTexture(): THREE.Texture | null {
  if (envTex !== undefined) return envTex;
  if (typeof document === 'undefined') return (envTex = null);
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const g = c.getContext('2d');
  if (!g) return (envTex = null);
  const v = g.createLinearGradient(0, 0, 0, 32);
  v.addColorStop(0, '#6a6470');
  v.addColorStop(0.42, '#3a3640');
  v.addColorStop(0.55, '#19161a');
  v.addColorStop(1, '#0b0908');
  g.fillStyle = v;
  g.fillRect(0, 0, 64, 32);
  const blob = (x: number, y: number, r: number, col: string): void => {
    for (const ox of [-64, 0, 64]) {
      const rg = g.createRadialGradient(x + ox, y, 0, x + ox, y, r);
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, 64, 32);
    }
  };
  blob(14, 8, 12, 'rgba(255,214,160,0.95)');
  blob(46, 10, 10, 'rgba(150,190,255,0.7)');
  blob(30, 3, 9, 'rgba(255,255,255,0.55)');
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return (envTex = t);
}

/**
 * Shared creature surface shader, patched into MeshStandardMaterial so lights, shadows and fog
 * still work. Adds, in joint space so nothing swims while the rig animates:
 *  - a surface pattern per material "look" (scales, weave, mail rings, wood grain, bone cracks…),
 *    faded out by screen-space derivative so it never shimmers when the creature is small;
 *  - per-individual accent colours and tint (so two of the same kind are not identical);
 *  - a cool rim light, a velvet sheen and chitin iridescence.
 */
interface RigUniforms {
  uRigFx: { value: THREE.Vector4 };
  uRigAcc: { value: THREE.Color[] };
  uRigTint: { value: THREE.Color };
}

function patchRigShader(m: THREE.MeshStandardMaterial, mottle: number, freq: number, rim: number, wear: number): void {
  const u: RigUniforms = {
    uRigFx: { value: new THREE.Vector4(mottle, freq, rim, wear) },
    uRigAcc: { value: [new THREE.Color(1, 1, 1), new THREE.Color(1, 1, 1), new THREE.Color(1, 1, 1)] },
    uRigTint: { value: new THREE.Color(1, 1, 1) },
  };
  m.userData.rigU = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float rigLook;\nattribute float rigEdge;\nvarying float vRigEdge;\nattribute float rigShade;\nvarying float vRigShade;\nvarying vec3 vRigPos;\nvarying float vRigLook;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRigEdge = rigEdge; vRigPos = position;\nvRigLook = rigLook;\nvRigShade = rigShade;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vRigEdge;
varying vec3 vRigPos;
varying float vRigLook;
varying float vRigShade;
uniform vec4 uRigFx;
uniform vec3 uRigAcc[3];
uniform vec3 uRigTint;
float rigGrain;
float rigRough;
float rigRelief;
float rigLk;
float rigHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float rigNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(rigHash(i), rigHash(i + vec3(1, 0, 0)), f.x), mix(rigHash(i + vec3(0, 1, 0)), rigHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(rigHash(i + vec3(0, 0, 1)), rigHash(i + vec3(1, 0, 1)), f.x), mix(rigHash(i + vec3(0, 1, 1)), rigHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// distance to the nearest feature point of a jittered lattice (cheap 2x2x2 cellular noise)
float rigCell(vec3 x) {
  vec3 i = floor(x - 0.5); vec3 f = x - i; float d = 4.0;
  for (int a = 0; a < 2; a++) for (int b = 0; b < 2; b++) for (int c = 0; c < 2; c++) {
    vec3 g = vec3(float(a), float(b), float(c));
    vec3 o = vec3(rigHash(i + g), rigHash(i + g + 7.31), rigHash(i + g + 13.17));
    vec3 r = g + o - f;
    d = min(d, dot(r, r));
  }
  return sqrt(d);
}
float rigLine(float n, float w) { return 1.0 - smoothstep(0.0, w, abs(n - 0.5)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
rigLk = floor(mod(vRigLook + 0.5, 16.0));
float rigAc = floor((vRigLook + 0.5) / 16.0);
if (rigAc > 2.5) diffuseColor.rgb *= uRigAcc[2];
else if (rigAc > 1.5) diffuseColor.rgb *= uRigAcc[1];
else if (rigAc > 0.5) diffuseColor.rgb *= uRigAcc[0];
else diffuseColor.rgb *= uRigTint;
diffuseColor.rgb *= vRigShade;
vec3 rp = vRigPos;
vec2 stitch = vec2(rp.x + rp.z * 0.79, rp.y + rp.z * 0.19);
float rigPx = length(fwidth(rp));
#define RIGFADE(f) clamp(1.0 - rigPx * (f) * 0.45, 0.0, 1.0)
rigGrain = rigNoise(rp * uRigFx.y) * 0.6 + rigNoise(rp * uRigFx.y * 2.9) * 0.4;
float rigM = 1.0 + (rigGrain - 0.5) * uRigFx.x;
rigRough = (rigGrain - 0.5) * uRigFx.w;
if (rigLk < 0.5) { // skin: freckles and pores
  float pores = rigNoise(rp * 46.0);
  rigM *= 1.0 - 0.24 * smoothstep(0.62, 0.81, pores) * RIGFADE(46.0);
  rigRough += (pores - 0.5) * 0.24 * RIGFADE(46.0);
} else if (rigLk < 1.5) { // scales
  float fd = RIGFADE(26.0);
  float d = rigCell(rp * vec3(25.0, 31.0, 25.0));
  rigM *= 1.0 + fd * (0.26 * rigLine(d + 0.11, 0.08) - 0.23 * rigLine(d - 0.04, 0.06));
  rigM *= 1.0 + fd * (0.16 * (1.0 - d * 1.6) - 0.32 * smoothstep(0.38, 0.62, d));
  rigRough -= 0.2 * fd * (1.0 - d);
} else if (rigLk < 2.5) { // cloth: folds and weave
  rigM *= 0.86 + 0.28 * rigNoise(vec3(rp.x * 16.0, rp.y * 2.2, rp.z * 16.0));
  // Twill thread and a larger woven diamond. Fade each independently at map scale.
  vec2 loom = stitch * 61.0;
  float diamond = abs(sin(loom.x + loom.y) * sin(loom.x - loom.y));
  float twill = sin(stitch.x * 412.0 + 1.4 * sin(stitch.y * 380.0));
  rigM *= 1.0 + 0.16 * twill * RIGFADE(142.0) + 0.36 * (diamond - 0.405) * RIGFADE(30.0);
  rigRough += (diamond - 0.4) * 0.25 * RIGFADE(30.0);
} else if (rigLk < 3.5) { // velvet: deep folds
  rigM *= 0.78 + 0.34 * rigNoise(vec3(rp.x * 12.0, rp.y * 2.0, rp.z * 12.0));
} else if (rigLk < 4.5) { // chitin: fine ridges
  float stria = sin(rp.z * 150.0 + rigGrain * 6.0);
  rigM *= 1.0 + 0.19 * stria * RIGFADE(54.0);
  rigRough -= (0.12 + 0.12 * stria) * RIGFADE(54.0);
} else if (rigLk < 5.5) { // mail rings
  vec2 uvMail = stitch * vec2(26.0, 36.0);
  uvMail.x += mod(floor(uvMail.y), 2.0) * 0.5;
  float ring = length(fract(uvMail) - 0.5);
  float metalLink = rigLine(ring + 0.14, 0.155);
  rigM *= mix(0.92, 0.60 + 0.90 * metalLink, RIGFADE(38.0));
  rigRough += 0.14 - 0.24 * metalLink * RIGFADE(38.0);
} else if (rigLk < 6.5) { // wood grain
  rigM *= 0.78 + 0.44 * rigNoise(vec3(rp.x * 70.0, rp.y * 5.0, rp.z * 70.0));
} else if (rigLk < 7.5) { // bone: stains, hairline cracks, pits
  rigM *= 0.82 + 0.3 * rigNoise(rp * 8.0);
  rigM *= 1.0 - 0.42 * rigLine(rigNoise(rp * 21.0), 0.035) * RIGFADE(60.0);
  rigM *= 1.0 - 0.22 * smoothstep(0.7, 0.8, rigNoise(rp * 80.0)) * RIGFADE(80.0);
} else if (rigLk < 8.5) { // hair strands
  float g = rigNoise(vec3(rp.x * 120.0, rp.y * 6.0, rp.z * 120.0));
  rigM *= mix(1.0, 0.6 + 0.8 * g, RIGFADE(60.0));
  rigRough -= 0.15 * g;
} else if (rigLk < 9.5) { // leather: creases and grain
  rigM *= 1.0 - 0.28 * rigLine(rigNoise(rp * 17.0), 0.06) * RIGFADE(40.0);
  float pebble = rigNoise(rp * 64.0);
  rigM *= 1.0 + 0.44 * (pebble - 0.5) * RIGFADE(64.0);
  rigRough += 0.26 * (pebble - 0.5) * RIGFADE(64.0);
} else if (rigLk < 10.5) { // hammered, scratched metal
  float d = rigCell(rp * 22.0);
  float polish = sin(stitch.y * 354.0 + stitch.x * 56.0 + rigGrain * 8.0);
  float score = rigLine(fract(dot(stitch,vec2(3.0,9.0)) + 0.05 * rigGrain), 0.033);
  rigM *= 0.89 + 0.26 * d + 0.08 * polish * RIGFADE(124.0);
  rigM *= 1.0 - 0.27 * score * RIGFADE(72.0);
  rigRough += (0.11 * polish + 0.26 * score) * RIGFADE(88.0);
  rigRough += (d - 0.45) * 0.3 + 0.25 * rigLine(rigNoise(vec3(rp.x * 9.0, rp.y * 90.0, rp.z * 9.0)), 0.08);
} else if (rigLk < 11.5) { // craggy rock
  float flake = rigCell(rp * 11.0);
  rigM *= 0.74 + 0.5 * flake + 0.25 * rigLine(flake, 0.06) * RIGFADE(32.0);
  rigRough += 0.35 * (flake - 0.55);
}
// Keep the engraved contours in joint space even on a moving weapon.
float temper = smoothstep(0.30, 0.88, vRigEdge);
float alloy = 1.0 - step(0.5, abs(rigLk - 10.0));
float grainBand = sin(47.0 * (stitch.x * 0.75 + stitch.y) + 8.0 * rigGrain);
float filigree = smoothstep(0.79, 0.98, grainBand) * RIGFADE(29.0);
float exposed = smoothstep(0.65,0.98,vRigShade) * temper;
float patina = (1.0 - exposed) * alloy * smoothstep(0.29,0.68,rigGrain);
diffuseColor.rgb *= mix(vec3(0.69,0.76,0.91),vec3(1.30,1.19,1.05),temper);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.032,0.125,0.14),0.33*patina);
rigM += alloy * (0.32 * exposed + 0.25 * filigree - 0.11);
rigRough += 0.12 * patina - 0.17 * exposed;
rigRelief = (rigM - 1.0) * RIGFADE(40.0);
diffuseColor.rgb *= max(0.22, 1.0 + (rigM - 1.0) * 1.42);
if (rigLk < 0.5) diffuseColor.rgb *= mix(vec3(0.65,0.54,0.48), vec3(1.24,1.18,1.05), rigGrain);
if (rigLk > 9.5 && rigLk < 10.5) diffuseColor.rgb *= mix(vec3(0.54,0.68,0.73), vec3(1.27,1.17,1.0), rigGrain);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + rigRough, 0.06, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // Project the grain onto the surface tangent plane. Preserve the silhouette.
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 tx = cross(dy, normal), ty = cross(normal, dx);
        float det = dot(dx, tx);
        vec3 slope = dFdx(rigRelief) * tx + dFdy(rigRelief) * ty;
        normal = normalize(normal - sign(det) * slope * 0.0023 / max(abs(det), 0.00000001));`)
      .replace('#include <opaque_fragment>', `vec3 rigN = normalize(normal);
float rigF = 1.0 - saturate(dot(rigN, normalize(vViewPosition)));
vec3 rigRim = vec3(0.35, 0.68, 0.96) * rigF * rigF * rigF * uRigFx.z * (0.3 + 0.7 * smoothstep(-0.35, 0.6, rigN.y));
if (rigLk > 2.5 && rigLk < 3.5) rigRim = rigRim * 0.5 + diffuseColor.rgb * rigF * rigF * 1.3;
if (rigLk > 3.5 && rigLk < 4.5) rigRim += mix(vec3(0.15, 0.75, 0.6), vec3(0.6, 0.25, 0.85), saturate(rigF * 1.3 + (rigGrain - 0.5) * 0.5)) * rigF * rigF * 0.55;
// Broad enamel reflection and a smaller warm catchlight along the bevels.
vec3 specDir = normalize(vec3(-0.44,0.81,0.41) + normalize(vViewPosition));
float glint = pow(max(0.0,dot(rigN,specDir)),28.0);
rigRim += vec3(1.0,0.84,0.61) * glint * (0.05 + alloy * 0.46 + 0.13 * temper);
rigRim += vec3(0.22,0.33,0.43) * rigF*rigF * exposed;
outgoingLight = (outgoingLight + rigRim) * mix(1.0, vRigShade, 0.36);
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'rigfx5';
}

function makeMaterial(key: string, def: MatDef | undefined): THREE.MeshStandardMaterial {
  if (key === MATTE || key === MATTE_D || !def) {
    const mm = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0,
      side: key === MATTE_D ? THREE.DoubleSide : THREE.FrontSide,
    });
    patchRigShader(mm, 0.22, 26, 0.5, 0.25);
    return mm;
  }
  const m = new THREE.MeshStandardMaterial({
    color: def.color,
    roughness: def.rough ?? 0.75,
    metalness: def.metal ?? 0,
    side: def.double ? THREE.DoubleSide : THREE.FrontSide,
    flatShading: !!def.flat,
  });
  if (def.emissive !== undefined) {
    m.emissive.setHex(def.emissive);
    m.emissiveIntensity = def.ei ?? 1;
  }
  if (def.opacity !== undefined) {
    m.transparent = true;
    m.opacity = def.opacity;
    m.depthWrite = false;
  }
  if (def.cracks) {
    const t = getCrackTexture();
    if (t) m.emissiveMap = t;
    else m.emissiveIntensity = 0;
  }
  const metal = (def.metal ?? 0) > 0.3;
  if (metal) {
    const e = getEnvTexture();
    if (e) {
      m.envMap = e;
      m.envMapIntensity = 1.0;
    }
  }
  if (!def.noShadow) {
    if (metal) patchRigShader(m, def.grain ?? 0.2, 34, 0.3, 0.42);
    else patchRigShader(m, def.grain ?? 0.2, 26, def.opacity !== undefined ? 0.25 : 0.5, 0.25);
  }
  return m;
}

// ──────────────────────────────────────────────────────── blueprints ──

type AttackKind = 'chop' | 'thrust' | 'claw' | 'staff' | 'whip' | 'bow' | 'dive';

interface Style {
  height: number;
  ring: number;
  hipY: number;
  legU: number;
  hunch: number;
  stride: number;
  swing: number;
  bob: number;
  cadence: number;
  maxRate: number;
  lean: number;
  lieY: number;
  attack: AttackKind;
  atkDur: number;
  hover: number;
  stance: (P: Pose) => void;
}

interface JointDef {
  name: string;
  parent: number;
  pos: [number, number, number];
  rot: [number, number, number];
}

interface PartDef {
  joint: number;
  mat: string;
  geo: THREE.BufferGeometry;
  shadow: boolean;
}

interface Blueprint {
  joints: JointDef[];
  index: Map<string, number>;
  parts: PartDef[];
  mats: Record<string, MatDef>;
  tris: number;
  style: Style;
  /** Palettes for accent channels 1-3; entry 0 is the default livery. */
  accents: number[][];
  /** Accent channels that must pick the same palette index (e.g. tabard and plume). */
  tie: number[];
  /** Optional eye/soul colours as [colour, emissive] pairs. */
  eyes: [number, number][];
  /** Optional hue shifts (in turns) for every glowing material: fire, magma, orbs. One is picked per individual. */
  hues: number[];
  /** Champion livery: accent overrides and recoloured named materials. */
  champion: { accents: (number | null)[]; mats: Record<string, number> } | null;
}

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _col = new THREE.Color();
const _col2 = new THREE.Color();

class Builder {
  joints: JointDef[] = [];
  index = new Map<string, number>();
  mats: Record<string, MatDef> = {};
  accents: number[][] = [[], [], []];
  tie: number[] = [];
  eyes: [number, number][] = [];
  hues: number[] = [];
  champion: Blueprint['champion'] = null;
  private bins = new Map<string, { joint: number; mat: string; geos: THREE.BufferGeometry[] }>();

  constructor() {
    this.j('body', null, 0, 0, 0);
    this.mat('dark', { color: 0x0b090a });
  }

  mat(key: string, def: MatDef): void {
    this.mats[key] = def;
  }

  /** Declare the palette for an accent channel (call before adding geometry that uses it). */
  accent(ch: 1 | 2 | 3, palette: number[]): void {
    this.accents[ch - 1] = palette;
  }

  j(name: string, parent: string | null, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const p = parent === null ? -1 : this.index.get(parent);
    if (p === undefined) throw new Error(`rig: unknown parent joint ${parent}`);
    this.index.set(name, this.joints.length);
    this.joints.push({ name, parent: p, pos: [x, y, z], rot: [rx, ry, rz] });
  }

  /** Add geometry to a joint: transform = T(x,y,z) · R(euler XYZ) · S. */
  add(
    joint: string, mat: string, src: THREE.BufferGeometry,
    x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx,
  ): void {
    const ji = this.index.get(joint);
    const def = this.mats[mat];
    if (ji === undefined || !def) throw new Error(`rig: bad joint/material ${joint}/${mat}`);
    let g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    const count = g.getAttribute('position').count;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    // Preserve the individual piece's convex edges through the joint merge.
    // Low-frequency shaping is baked once, before animation and instancing.
    g.computeBoundingBox();
    const bounds = g.boundingBox!;
    const edge = new Uint8Array(count);
    const pos = g.getAttribute('position'), normals = g.getAttribute('normal');
    const size = bounds.getSize(_p);
    const ix = 2 / Math.max(size.x, 0.0001);
    const iy = 2 / Math.max(size.y, 0.0001);
    const iz = 2 / Math.max(size.z, 0.0001);
    for (let i = 0; i < count; i++) {
      const u = (pos.getX(i) - bounds.min.x) * ix - 1;
      const v = (pos.getY(i) - bounds.min.y) * iy - 1;
      const w = (pos.getZ(i) - bounds.min.z) * iz - 1;
      const facing = normals.getX(i)*u + normals.getY(i)*v + normals.getZ(i)*w;
      const corner = Math.max(0, u*u + v*v + w*w - facing*facing);
      edge[i] = 255 * clamp(0.32 + 0.27 * v + 0.24 * corner + 0.14 * normals.getY(i), 0, 1);
    }
    g.setAttribute('rigEdge', new THREE.BufferAttribute(edge, 1, true));
    _m4.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'XYZ')), _s.set(sx, sy, sz));
    g.applyMatrix4(_m4);
    if (sx * sy * sz < 0) flipWinding(g);
    let binMat = mat;
    if (isMatte(def)) {
      binMat = def.double ? MATTE_D : MATTE;
      _col.setHex(def.color);
      if (def.accent) {
        // store the ratio to the palette's default colour; the shader multiplies the chosen colour back in
        const pal = this.accents[def.accent - 1];
        if (!pal.length) throw new Error(`rig: accent ${def.accent} used by ${mat} has no palette`);
        _col2.setHex(pal[0]);
        _col.setRGB(_col.r / Math.max(1e-4, _col2.r), _col.g / Math.max(1e-4, _col2.g), _col.b / Math.max(1e-4, _col2.b));
      }
      const c = new Float32Array(count * 3);
      const nrm = g.getAttribute('normal');
      for (let i = 0; i < count; i++) {
        // baked soft shading: undersides darker, upward faces a touch lighter
        const f = lerp(0.7, 1.06, clamp(nrm.getY(i) * 0.6 + 0.55, 0, 1));
        c[i * 3] = _col.r * f;
        c[i * 3 + 1] = _col.g * f;
        c[i * 3 + 2] = _col.b * f;
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    {
      const lk = new Float32Array(count).fill(lookId(mat, def) + (def.accent && isMatte(def) ? 16 * def.accent : 0));
      g.setAttribute('rigLook', new THREE.BufferAttribute(lk, 1));
    }
    const k = ji + '|' + binMat;
    let bin = this.bins.get(k);
    if (!bin) this.bins.set(k, (bin = { joint: ji, mat: binMat, geos: [] }));
    bin.geos.push(g);
    g = src;
  }

  finish(style: Style): Blueprint {
    const parts: PartDef[] = [];
    let tris = 0;
    for (const bin of this.bins.values()) {
      const merged = bin.geos.length === 1 ? bin.geos[0] : mergeGeometries(bin.geos, false);
      if (!merged) continue;
      if (bin.geos.length > 1) for (const g of bin.geos) g.dispose();
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      tris += merged.getAttribute('position').count / 3;
      const def = this.mats[bin.mat];
      parts.push({ joint: bin.joint, mat: bin.mat, geo: merged, shadow: !(def && def.noShadow) });
    }
    bakeRigOcclusion(parts);
    return { joints: this.joints, index: this.index, parts, mats: this.mats, tris, style, accents: this.accents, tie: this.tie, eyes: this.eyes, hues: this.hues, champion: this.champion };
  }
}

function flipWinding(g: THREE.BufferGeometry): void {
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name) as THREE.BufferAttribute;
    const n = a.itemSize;
    const arr = a.array as Float32Array;
    for (let i = 0; i + 3 * n <= arr.length; i += 3 * n) {
      for (let k = 0; k < n; k++) {
        const t = arr[i + n + k];
        arr[i + n + k] = arr[i + 2 * n + k];
        arr[i + 2 * n + k] = t;
      }
    }
  }
}

// ────────────────────────────────────────────────────────────── pose ──

class Pose {
  readonly rot: Float32Array;
  readonly pos: Float32Array;
  constructor(private readonly index: Map<string, number>, n: number) {
    this.rot = new Float32Array(n * 3);
    this.pos = new Float32Array(n * 3);
  }
  clear(): void {
    this.rot.fill(0);
    this.pos.fill(0);
  }
  copy(o: Pose): void {
    this.rot.set(o.rot);
    this.pos.set(o.pos);
  }
  mixFrom(a: Pose, b: Pose, t: number): void {
    for (let i = 0; i < this.rot.length; i++) {
      this.rot[i] = a.rot[i] + (b.rot[i] - a.rot[i]) * t;
      this.pos[i] = a.pos[i] + (b.pos[i] - a.pos[i]) * t;
    }
  }
  has(name: string): boolean {
    return this.index.has(name);
  }
  /** Additive rotation (radians, on top of rest). */
  r(name: string, x: number, y = 0, z = 0): void {
    const i = this.index.get(name);
    if (i === undefined) return;
    this.rot[i * 3] += x;
    this.rot[i * 3 + 1] += y;
    this.rot[i * 3 + 2] += z;
  }
  /** Absolute rotation offset (overrides whatever stance wrote). */
  set(name: string, x: number, y = 0, z = 0): void {
    const i = this.index.get(name);
    if (i === undefined) return;
    this.rot[i * 3] = x;
    this.rot[i * 3 + 1] = y;
    this.rot[i * 3 + 2] = z;
  }
  /** Blend toward an absolute rotation offset. */
  mix(name: string, x: number, y: number, z: number, w: number): void {
    const i = this.index.get(name);
    if (i === undefined) return;
    this.rot[i * 3] += (x - this.rot[i * 3]) * w;
    this.rot[i * 3 + 1] += (y - this.rot[i * 3 + 1]) * w;
    this.rot[i * 3 + 2] += (z - this.rot[i * 3 + 2]) * w;
  }
  /** Additive position offset. */
  p(name: string, x: number, y: number, z: number): void {
    const i = this.index.get(name);
    if (i === undefined) return;
    this.pos[i * 3] += x;
    this.pos[i * 3 + 1] += y;
    this.pos[i * 3 + 2] += z;
  }
  getY(name: string): number {
    const i = this.index.get(name);
    return i === undefined ? 0 : this.pos[i * 3 + 1];
  }
}

// ──────────────────────────────────────────────── shared body pieces ──

interface SkelOpts {
  hipY: number; hipW: number; legU: number; torsoY?: number; lean?: number;
  shY: number; shW: number; neckY: number; neckZ?: number; headLean?: number;
  armU: number; armF: number; legs?: boolean;
}

function skel(B: Builder, o: SkelOpts): void {
  B.j('hips', 'body', 0, o.hipY, 0);
  B.j('torso', 'hips', 0, o.torsoY ?? 0, 0, o.lean ?? 0, 0, 0);
  B.j('head', 'torso', 0, o.neckY, o.neckZ ?? 0, o.headLean ?? 0, 0, 0);
  for (const s of SIDES) {
    B.j('arm' + sn(s), 'torso', s * o.shW, o.shY, 0);
    B.j('fore' + sn(s), 'arm' + sn(s), 0, -o.armU, 0);
    if (o.legs !== false) {
      B.j('leg' + sn(s), 'hips', s * o.hipW, 0, 0);
      B.j('shin' + sn(s), 'leg' + sn(s), 0, -o.legU, 0);
    }
  }
}

function hand(B: Builder, joint: string, mat: string, y: number, r: number, s: number, clawMat?: string, clawLen = 0): void {
  B.add(joint, mat, sph(r, 10, 8), 0, y, 0, 0, 0, 0, 1, 1.1, 0.8);
  for (let i = -1; i <= 1; i++) {
    B.add(joint, mat, cap(r * 0.27, r * 0.75, 6), i * r * 0.58, y - r * 1.05, r * 0.22, -0.45, 0, 0);
    if (clawMat) B.add(joint, clawMat, cone(r * 0.24, clawLen, 6), i * r * 0.58, y - r * 1.55 - clawLen * 0.4, r * 0.5, PI - 0.5, 0, 0);
  }
  B.add(joint, mat, cap(r * 0.27, r * 0.5, 6), -s * r * 0.85, y - r * 0.35, r * 0.45, -0.9, 0, -s * 0.6);
}

function foot(B: Builder, joint: string, mat: string, y: number, r: number, clawMat?: string, stretch = 1.9): void {
  B.add(joint, mat, sph(r, 12, 8), 0, y, r * 0.9, 0, 0, 0, 1, 0.58, stretch);
  if (clawMat) {
    for (let i = -1; i <= 1; i++) {
      B.add(joint, clawMat, cone(r * 0.26, r * 1.1, 6), i * r * 0.55, y - r * 0.2, r * (0.9 + stretch * 0.95), PI / 2 + 0.25, i * 0.25, 0);
    }
  }
}

// ───────────────────────────────────────────────────────── creatures ──

const baseStyle = (o: Partial<Style> & { height: number }): Style => ({
  ring: 0.5, hipY: 0.5, legU: 0.25, hunch: 0, stride: 0.5, swing: 0.5, bob: 0.03, cadence: 6, maxRate: 14,
  lean: 0.06, lieY: 0.15, attack: 'chop', atkDur: 0.42, hover: 0, stance: () => undefined, ...o,
});

// ── Scrabbler: hunched goblin digger ─────────────────────────────────
function buildScrabbler(): Blueprint {
  const B = new Builder();
  B.accent(1, [0xa8322a, 0x2a5aa8, 0xc89a28, 0x2a8a6a, 0x7a3a9a, 0xd8d0c0]); // neckerchief
  B.accent(2, [0x7a9c3e, 0x8fae4a, 0x5f8f58, 0xa0a040, 0x6a8a30, 0x7e9a6e]); // skin
  B.eyes = [[0xfff0a0, 0xffc820], [0xffd0a0, 0xff8a20], [0xe8ffb0, 0xb0ff40], [0xfff0a0, 0xffc820]];
  B.mat('skin', { accent: 2, color: 0x7a9c3e });
  B.mat('skinD', { accent: 2, color: 0x4f6a2a });
  B.mat('leather', { color: 0x7a4e28 });
  B.mat('leatherD', { color: 0x3e2716 });
  B.mat('wood', { color: 0x8a5c30 });
  B.mat('tooth', { color: 0xe8dfc0 });
  B.mat('cloth', { color: 0x8a6f3c });
  B.mat('iron', { color: 0x9aa0aa, metal: 0.85, rough: 0.34 });
  B.mat('eye', { color: 0xfff0a0, emissive: 0xffc820, ei: 3.2, noShadow: true });
  B.mat('gold', { color: 0xffd040, emissive: 0xffa010, ei: 2.2, metal: 0.6, rough: 0.35 });

  skel(B, { hipY: 0.3, hipW: 0.085, legU: 0.13, torsoY: 0.02, lean: 0.32, shY: 0.27, shW: 0.2, neckY: 0.33, neckZ: 0.02, headLean: -0.24, armU: 0.19, armF: 0.18 });

  // hips & belt
  B.add('hips', 'leatherD', sph(0.135), 0, 0.01, 0, 0, 0, 0, 1.12, 0.8, 0.98);
  B.add('hips', 'leather', tor(0.15, 0.024), 0, 0.075, 0, PI / 2, 0, 0, 1, 0.95, 1);
  B.add('hips', 'iron', rbox(0.06, 0.05, 0.02), 0, 0.075, 0.148);
  // loincloth flap of the apron
  B.add('hips', 'leather', rbox(0.17, 0.17, 0.016), 0, -0.03, 0.135, 0.12, 0, 0);

  // torso: pot belly + shoulder hump + apron
  B.add('torso', 'skin', sph(0.172, 16, 12), 0, 0.12, 0.012, 0, 0, 0, 1.06, 1.08, 0.97);
  B.add('torso', 'skin', sph(0.15, 16, 10), 0, 0.25, -0.01, 0, 0, 0, 1.3, 0.82, 0.95);
  B.add('torso', 'skinD', sph(0.06, 8, 6), 0, 0.31, -0.11, 0, 0, 0, 1, 0.7, 1); // spine knob
  B.add('torso', 'skinD', sph(0.05, 8, 6), 0, 0.22, -0.145, 0, 0, 0, 1, 0.7, 1);
  B.add('torso', 'leather', shell(0.188, PI / 2, 1.9, 0.22 * PI, 0.62 * PI, 12, 8), 0, 0.12, 0.012, 0, 0, 0, 1.06, 1.08, 0.97);
  B.add('torso', 'leatherD', tor(0.2, 0.013, TAU, 20, 5), 0, 0.19, 0, PI / 2 - 0.2, 0.9, 0, 1, 0.82, 1); // satchel strap
  B.add('torso', 'leatherD', rbox(0.13, 0.12, 0.07), 0.185, 0.03, -0.03, 0, 0.25, 0.1);
  B.add('torso', 'leather', rbox(0.135, 0.06, 0.075), 0.187, 0.075, -0.03, 0, 0.25, 0.1);
  B.add('torso', 'iron', sph(0.014, 6, 5), 0.2, 0.05, 0.012);
  B.add('torso', 'iron', sph(0.016, 6, 5), -0.07, 0.24, 0.165);
  B.add('torso', 'iron', sph(0.016, 6, 5), 0.07, 0.24, 0.165);

  // gold sack (shown when carrying)
  B.j('sack', 'torso', 0, 0.26, -0.2, -0.2, 0, 0);
  B.add('sack', 'cloth', sph(0.125, 12, 9), 0, 0, 0, 0, 0, 0, 1.05, 0.95, 0.95);
  B.add('sack', 'cloth', cyl(0.05, 0.035, 0.06, 8), 0, 0.115, 0);
  B.add('sack', 'leatherD', tor(0.04, 0.012, TAU, 10, 5), 0, 0.095, 0, PI / 2, 0, 0);
  B.add('sack', 'gold', sph(0.05, 8, 6), 0, 0.15, 0, 0, 0, 0, 1, 0.6, 1);
  B.add('sack', 'gold', cyl(0.022, 0.022, 0.008, 8), 0.05, 0.13, 0.04, 0.6, 0, 0.5);
  B.add('sack', 'gold', cyl(0.022, 0.022, 0.008, 8), -0.04, 0.135, -0.04, -0.5, 0, 0.3);

  // head
  B.add('head', 'skin', sph(0.17, 16, 12), 0, 0.14, 0.02, 0, 0, 0, 1.1, 0.92, 1);
  B.add('head', 'skin', sph(0.105, 12, 9), 0, 0.075, 0.115, 0, 0, 0, 1.15, 0.72, 1);
  B.add('head', 'skinD', cone(0.036, 0.15, 8), 0, 0.125, 0.225, PI / 2 + 0.15, 0, 0);
  B.add('head', 'skinD', cap(0.02, 0.08, 6), 0.08, 0.222, 0.14, 0, 0, PI / 2 - 0.38);
  B.add('head', 'skinD', cap(0.02, 0.08, 6), -0.08, 0.222, 0.14, 0, 0, PI / 2 + 0.38);
  B.add('head', 'dark', sph(0.07, 10, 6), 0, 0.048, 0.155, 0, 0, 0, 1.15, 0.22, 0.7);
  for (const s of SIDES) {
    B.add('head', 'eye', sph(0.047, 12, 9), s * 0.078, 0.168, 0.15, 0, 0, 0, 1, 1, 0.7);
    B.add('head', 'dark', sph(0.016, 6, 5), s * 0.074, 0.166, 0.182, 0, 0, 0, 0.6, 1.3, 0.5);
    B.add('head', 'tooth', cone(0.014, 0.05, 5), s * 0.052, 0.07, 0.2);
    B.add('head', 'tooth', cone(0.01, 0.03, 5), s * 0.022, 0.04, 0.215, PI, 0, 0);
    // big bat-like ears on their own joints
    B.j('ear' + sn(s), 'head', s * 0.15, 0.17, -0.02, 0, -s * 0.35, s * 0.42);
    B.add('ear' + sn(s), 'skin', cone(0.085, 0.32, 10), s * 0.15, 0, 0, 0, 0, -s * PI / 2, 0.95, 1, 0.3);
    B.add('ear' + sn(s), 'skinD', cone(0.055, 0.22, 8), s * 0.12, 0, 0.014, 0, 0, -s * PI / 2, 0.9, 1, 0.25);
  }
  B.add('head', 'skinD', sph(0.03, 6, 5), 0.06, 0.28, -0.02, 0, 0, 0, 1, 0.5, 1); // warts
  B.add('head', 'skinD', sph(0.022, 6, 5), -0.09, 0.26, 0.0, 0, 0, 0, 1, 0.5, 1);

  // arms: long, with oversized hands
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'skin', sph(0.066, 10, 8));
    B.add(a, 'skin', limb(0.052, 0.042, 0.19, 1.05));
    B.add(f, 'skin', limb(0.043, 0.052, 0.18, 1.0));
    B.add(f, 'leather', cyl(0.056, 0.058, 0.05, 10), 0, -0.15, 0);
    hand(B, f, 'skin', -0.215, 0.072, s, 'tooth', 0.035);
  }
  // pickaxe (right hand). Haft along +Y of the weapon joint.
  B.j('wpnR', 'foreR', 0, -0.22, 0.03);
  B.add('wpnR', 'wood', cyl(0.017, 0.02, 0.56, 8), 0, 0.14, 0);
  B.add('wpnR', 'leather', cyl(0.023, 0.023, 0.09, 8), 0, 0, 0);
  {
    const s = new THREE.Shape();
    s.moveTo(-0.25, -0.075);
    s.quadraticCurveTo(-0.1, 0.05, 0, 0.055);
    s.quadraticCurveTo(0.1, 0.05, 0.25, -0.075);
    s.quadraticCurveTo(0.1, 0.0, 0, 0.002);
    s.quadraticCurveTo(-0.1, 0.0, -0.25, -0.075);
    B.add('wpnR', 'iron', ext(s, 0.026, 0.008), 0, 0.39, 0, 0, -PI / 2, 0);
    B.add('wpnR', 'iron', rbox(0.06, 0.075, 0.07), 0, 0.405, 0);
  }

  // legs
  for (const s of SIDES) {
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'leatherD', limb(0.068, 0.052, 0.13, 1.05));
    B.add(sh, 'skin', limb(0.046, 0.04, 0.11));
    B.add(sh, 'leatherD', sph(0.055, 8, 6), 0, 0, 0.01);
    foot(B, sh, 'skin', -0.125, 0.06, 'tooth', 1.8);
  }

  // ── detail pass: miner's cap with candle lamp, neckerchief, earring, rope, patches ──
  B.mat('scarf', { accent: 1, color: 0xa8322a });
  B.mat('flame', { color: 0xffd070, emissive: 0xffa028, ei: 3.4, noShadow: true });
  B.j('altHatA', 'head', 0, 0, 0);
  B.add('altHatA', 'leatherD', shell(0.182, 0, TAU, 0, PI * 0.32, 16, 6), 0, 0.14, 0.02, -0.1, 0, 0, 1.1, 0.94, 1.02);
  B.add('altHatA', 'leather', tor(0.153, 0.015, TAU, 20, 5), 0, 0.232, 0.012, PI / 2 - 0.1, 0, 0, 1.1, 1.02, 1);
  B.add('altHatA', 'leather', rbox(0.034, 0.1, 0.012), 0, 0.298, 0.09, -1.0, 0, 0);
  B.add('altHatA', 'iron', cyl(0.032, 0.037, 0.046, 8), 0, 0.268, 0.166, PI / 2 - 0.3, 0, 0);
  B.add('altHatA', 'iron', tor(0.036, 0.007, TAU, 10, 4), 0, 0.274, 0.188, -0.3, 0, 0);
  B.add('altHatA', 'flame', sph(0.027, 8, 6), 0, 0.275, 0.19, 0, 0, 0, 1, 1, 0.6);
  B.j('optRing', 'earL', 0, 0, 0);
  B.add('optRing', 'gold', tor(0.026, 0.007, TAU, 10, 4), 0.085, -0.06, 0.004);
  B.add('earR', 'skinD', rbox(0.03, 0.05, 0.02), -0.2, 0.03, 0, 0, 0, 0.5); // torn notch scar
  // neckerchief
  B.add('torso', 'scarf', tor(0.1, 0.03, TAU, 14, 6), 0, 0.335, 0.035, PI / 2 + 0.25, 0, 0, 1.15, 0.85, 1);
  B.add('torso', 'scarf', sph(0.032, 8, 6), 0.03, 0.3, 0.135);
  B.add('torso', 'scarf', cone(0.034, 0.11, 5), 0.015, 0.245, 0.155, PI + 0.15, 0, 0.2, 1, 1, 0.4);
  B.add('torso', 'scarf', cone(0.03, 0.09, 5), 0.065, 0.258, 0.145, PI + 0.15, 0, -0.55, 1, 1, 0.4);
  // apron patches
  B.add('torso', 'cloth', rbox(0.075, 0.065, 0.012), 0.055, 0.075, 0.192, 0.15, 0.3, 0.15);
  B.add('torso', 'leatherD', rbox(0.06, 0.05, 0.012), -0.07, 0.03, 0.183, 0.35, -0.38, -0.12);
  // rope coil at the hip
  B.add('hips', 'cloth', tor(0.055, 0.015, TAU, 12, 5), -0.168, -0.015, 0.0, 0, PI / 2, 0);
  B.add('hips', 'cloth', tor(0.05, 0.015, TAU, 12, 5), -0.185, -0.02, 0.005, 0.2, PI / 2, 0);
  // arm bandage + pick binding
  B.add('foreL', 'cloth', cyl(0.05, 0.047, 0.045, 10), 0, -0.07, 0);
  B.add('foreL', 'cloth', cyl(0.049, 0.05, 0.03, 10), 0, -0.035, 0, 0, 0, 0.12);
  B.add('wpnR', 'leather', cyl(0.027, 0.027, 0.05, 8), 0, 0.345, 0);
  for (const s of SIDES) B.add('shin' + sn(s), 'leather', sph(0.05, 8, 6), 0, 0.005, 0.03, 0, 0, 0, 1, 1, 0.6); // knee pads

  // ── third pass: alternative headgear, tufted tail, ore haul, tools, eye patch ──
  B.mat('lens', { color: 0x9ad8e8, metal: 0.3, rough: 0.1, emissive: 0x2a7088, ei: 0.9 });
  B.mat('ore', { color: 0x5a544e, look: 'rock' });
  B.mat('gem', { color: 0x8af0ff, emissive: 0x30c8ff, ei: 2.4, noShadow: true });
  // bandana with goggles pushed up
  B.j('altHatB', 'head', 0, 0, 0);
  B.add('altHatB', 'scarf', shell(0.183, 0, TAU, 0, PI * 0.36, 16, 6), 0, 0.14, 0.02, -0.2, 0, 0, 1.1, 0.94, 1.02);
  B.add('altHatB', 'scarf', sph(0.032, 8, 6), 0, 0.2, -0.165);
  B.add('altHatB', 'scarf', cone(0.03, 0.13, 5), 0.025, 0.14, -0.2, PI + 0.55, 0, 0.25, 1, 1, 0.4);
  B.add('altHatB', 'scarf', cone(0.026, 0.1, 5), -0.03, 0.15, -0.2, PI + 0.35, 0, -0.45, 1, 1, 0.4);
  B.add('altHatB', 'leatherD', tor(0.168, 0.012, TAU, 20, 4), 0, 0.245, 0.02, PI / 2 - 0.3, 0, 0, 1.1, 1, 1);
  for (const s of SIDES) {
    B.add('altHatB', 'iron', tor(0.036, 0.011, TAU, 10, 5), s * 0.062, 0.268, 0.148, -0.4, 0, 0);
    B.add('altHatB', 'lens', sph(0.031, 8, 6), s * 0.062, 0.268, 0.15, -0.4, 0, 0, 1, 1, 0.35);
  }
  // dented cooking-pot helmet with a candle stub
  B.j('altHatC', 'head', 0, 0, 0);
  B.add('altHatC', 'iron', shell(0.188, 0, TAU, 0, PI * 0.4, 16, 7), 0, 0.14, 0.02, -0.1, 0, 0, 1.1, 0.98, 1.03);
  B.add('altHatC', 'iron', tor(0.172, 0.013, TAU, 20, 5), 0, 0.205, 0.02, PI / 2 - 0.1, 0, 0, 1.1, 1.03, 1);
  B.add('altHatC', 'iron', tube([-0.17, 0.25, -0.02, -0.26, 0.27, -0.02, -0.34, 0.25, -0.02], 0.014, 6, 5));
  B.add('altHatC', 'tooth', cyl(0.02, 0.024, 0.05, 8), 0.02, 0.335, 0.03);
  B.add('altHatC', 'flame', teardrop(0.018, 0.055, 6), 0.02, 0.36, 0.03);
  // eye patch (some scrabblers have had mining accidents)
  B.j('rarePatch', 'head', 0, 0, 0);
  B.add('rarePatch', 'leatherD', sph(0.053, 10, 8), -0.078, 0.168, 0.153, 0, 0, 0, 1, 1, 0.74);
  B.add('rarePatch', 'leatherD', tor(0.176, 0.008, TAU, 20, 4), 0, 0.17, 0.02, PI / 2 + 0.1, 0, 0.3, 1.1, 1, 1);
  // thin tufted tail
  {
    let prev = 'hips';
    for (let i = 0; i < 3; i++) {
      const n = 'tail' + (i + 1);
      B.j(n, prev, 0, i === 0 ? 0.02 : 0, i === 0 ? -0.1 : -0.1, i === 0 ? 0.5 : -0.35, 0, 0);
      B.add(n, 'skin', cap(0.017 - i * 0.004, 0.1, 6), 0, 0, -0.05, PI / 2, 0, 0);
      prev = n;
    }
    B.add('tail3', 'skinD', teardrop(0.03, 0.09, 6), 0, 0, -0.085, -PI / 2, 0, 0);
  }
  // ore and a glowing crystal poking out of the satchel
  B.add('torso', 'ore', sph(0.04, 5, 4), 0.165, 0.112, -0.035, 0.4, 0.3, 0);
  B.add('torso', 'ore', sph(0.034, 5, 4), 0.21, 0.108, -0.01, 0, 0.9, 0.3);
  B.add('torso', 'gem', cone(0.018, 0.085, 5), 0.19, 0.15, -0.035, 0.15, 0, -0.2);
  B.add('torso', 'gem', cone(0.013, 0.06, 5), 0.212, 0.135, -0.05, -0.3, 0, -0.5);
  // chisel and mallet on the belt
  B.add('hips', 'iron', cyl(0.009, 0.006, 0.13, 6), 0.158, -0.02, 0.045, 0.15, 0, 0.12);
  B.add('hips', 'wood', cyl(0.011, 0.011, 0.11, 6), 0.12, -0.03, 0.125, 0.25, 0, 0.05);
  B.add('hips', 'wood', cyl(0.024, 0.024, 0.055, 8), 0.12, 0.03, 0.14, 0, 0, PI / 2);
  // lower lip, nose wart, stitched apron seam
  B.add('head', 'skinD', sph(0.014, 6, 5), 0.03, 0.14, 0.27);
  B.add('head', 'skin', sph(0.06, 10, 6), 0, 0.03, 0.15, 0, 0, 0, 1.25, 0.28, 0.8);
  for (let i = 0; i < 4; i++) B.add('torso', 'tooth', rbox(0.02, 0.005, 0.006), -0.01, 0.06 + i * 0.03, 0.2 - i * 0.004, 0, 0, 0.5);

  // Reinforced shoulder harness, lantern guards and hammer-wrapped grip.
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    B.add(a, 'leatherD', shell(0.086, 0, TAU, 0, 1.68, 12, 5), s * 0.01, 0.008, 0, 0, 0, -s * 0.4);
    B.add(a, 'leather', tor(0.086, 0.009, TAU, 14, 5), s * 0.01, 0, 0, PI / 2, -s * 0.4);
    for (let i = -1; i <= 1; i++) B.add(a, 'tooth', sph(0.009, 6, 4), s * (0.076 - Math.abs(i) * 0.019), 0.054, i * 0.052);
    B.add('altHatA', 'iron', tube([s * 0.14, 0.235, 0.101, s * 0.082, 0.297, 0.07, 0, 0.315, 0.018], 0.009, 8, 5));
    B.add('ear' + sn(s), 'skinD', tube([0, -0.045, 0.018, s * 0.12, 0, 0.028, s * 0.26, 0.015, 0.009], 0.008, 8, 4));
  }
  for (let i = 0; i < 5; i++) B.add('wpnR', 'cloth', tor(0.019, 0.005, TAU, 10, 4), 0, 0.26 + i * 0.017, 0, 1.72);

  // Waxed stitching follows the apron flap and the edge of the lamp bezel.
  for (const side of SIDES) for (let i = 0; i < 7; i++) {
    const y = i * 0.021 - 0.097;
    B.add('hips', 'cloth', rod(0.067 * side, y, 0.148 + y * 0.12,
      0.074 * side, y + 0.01, 0.149 + y * 0.12, 0.003, 4));
  }
  for (let i = 0; i < 8; i++) {
    const a = i * PI / 4;
    B.add('altHatA', 'tooth', sph(0.004, 5, 3), 0.035 * Math.cos(a), 0.276 + Math.sin(a) * 0.034, 0.195 - Math.sin(a) * 0.01);
  }

  // Survey goggles with open eyepieces. Keep the pupils clear across hat variants.
  B.mat('copper', { color: 0xd68b43, metal: 0.7, rough: 0.32 });
  for (const side of SIDES) {
    const x = 0.078 * side;
    B.add('head', 'leatherD', tube([x,0.17,0.154, side*0.165,0.18,0.102, side*0.17,0.19,-0.05],0.021,8,5));
    B.add('head', 'leatherD', tor(0.058,0.016,TAU,16,5),x,0.168,0.166);
    B.add('head', 'copper', tor(0.055,0.011,TAU,18,5),x,0.168,0.19);
    B.add('head', 'lens', tor(0.046,0.004,TAU,16,4),x,0.168,0.19);
    for (let i=0;i<6;i++) {
      const a = TAU*i/6;
      B.add('head','iron',sph(0.005,5,3),x+0.057*Math.cos(a),0.168+0.057*Math.sin(a),0.2);
    }
    // Buckled ore sample tubes on the front of the apron.
    B.add('torso','leatherD',cyl(0.021,0.021,0.082,8),side*0.052,0.128,0.199);
    for (const y of [0.093,0.162]) B.add('torso','copper',cyl(0.023,0.023,0.012,8),side*0.052,y,0.199);
    B.add('torso',side>0?'lens':'gold',new THREE.OctahedronGeometry(0.02),side*0.052,0.172,0.199);
  }
  B.add('head','copper',rod(-0.025,0.18,0.193,0.025,0.18,0.193,0.008));

  // A copper cage lamp carried in the free hand. Keep the handle on the wrist rig.
  B.j('lamp','foreL',.013,-.176,.139,.13);
  B.add('lamp','leatherD',tube([0,0,-.14,0,.056,-.06,0,.037,0,0,-.026,0],.011,10,5));
  B.add('lamp','copper',tor(.03,.007,TAU,12,5),0,-.035,0);
  B.add('lamp','iron',cyl(.035,.091,.038,8),0,-.076,0);
  B.add('lamp','flame',teardrop(.052,.137),0,-.212,0);
  for(const y of [-.094,-.214]) B.add('lamp','copper',cyl(.084,.082,.021,8),0,y,0);
  for(let i=0;i<6;i++) {
    const a=TAU*i/6;
    B.add('lamp','iron',cyl(.006,.007,.12,5),.069*Math.sin(a),-.153,.069*Math.cos(a));
  }
  B.add('lamp','gem',new THREE.OctahedronGeometry(.024),0,-.236,0);
  // Crystal teeth and two bindings distinguish the cutting edge from the shaft.
  for(const y of [.353,.446]) B.add('wpnR','copper',cyl(.043,.043,.021,8),0,y,0);
  for (const side of SIDES) {
    B.add('wpnR','gem',ext([0,0,.055,.089,.143,.119,.097,.028],.024),
      0,.418,0,0,.34,0,side,1,1);
  }

  {
    // Brass survey lamp with a fluted bonnet and a reinforced ore pick.
    B.add('head','copper',cyl(.052,.074,.052,10),0,.30,.032);
    B.add('head','lens',cyl(.043,.049,.078,8),0,.358,.032);
    B.add('head','gold',cone(.068,.067,8),0,.429,.032);
    for (const s of SIDES) {
      B.add('head','copper',rod(.047*s,.317,.057,.043*s,.399,.057,.006,5));
      B.add('head','leatherD',tor(.056,.008,TAU,14,4),s*.078,.168,.182);
      B.add('wpnR','copper',tube([0,.28,0,0,.358,s*.092,0,.348,s*.19],.014,7,5));
      B.add('wpnR','gem',new THREE.OctahedronGeometry(.044),s*.044,.405,0);
    }
  }
  return B.finish(baseStyle({
    height: 0.95, ring: 0.42, hipY: 0.3, legU: 0.13, hunch: 0.32, stride: 0.75, swing: 0.45, bob: 0.035,
    cadence: 9, maxRate: 17, lean: 0.14, lieY: 0.17, attack: 'chop',
    stance: (P) => {
      P.r('armR', -0.35, 0, -0.12); P.r('foreR', -0.75); P.r('wpnR', 0.75, 0, 0);
      P.r('armL', -0.15, 0, 0.12); P.r('foreL', -0.45);
    },
  }));
}

// ── Skitterwing: bat/dragonfly scout ─────────────────────────────────
function buildSkitterwing(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x1c9a90, 0x7a3ab0, 0xb8862a, 0xa83040, 0x4a9a2a, 0x2a5ab8]); // carapace
  B.accent(2, [0x7ff2e2, 0xd0a8ff, 0xffe0a0, 0xffa8b0, 0xc0f0a0, 0xa0c8ff]); // wing membrane
  B.accent(3, [0x8fe0c4, 0xd8b8f0, 0xf0dca0, 0xf0b8b0, 0xc8e8a0, 0xb0c8f0]); // underside
  B.tie = [1, 2, 3];
  B.eyes = [[0xffe0a0, 0xff9a18], [0xffb0e0, 0xff30a0], [0xe0ffa0, 0xa0ff20], [0xc0f0ff, 0x40c0ff]];
  B.mat('chitin', { accent: 1, color: 0x1c9a90, metal: 0.32, rough: 0.32 });
  B.mat('chitinD', { accent: 1, color: 0x0d4a52, metal: 0.32, rough: 0.4 });
  B.mat('belly', { accent: 3, color: 0x8fe0c4 });
  B.mat('fang', { color: 0xf0ead0 });
  B.mat('membrane', { accent: 2, color: 0x7ff2e2, opacity: 0.5, double: true, rough: 0.35, emissive: 0x30c8b8, ei: 0.35 });
  B.mat('eye', { color: 0xffe0a0, emissive: 0xff9a18, ei: 3.4, noShadow: true });

  B.j('hips', 'body', 0, 0, 0); // thorax
  B.add('hips', 'chitin', sph(0.17, 16, 12), 0, 0, 0, 0, 0, 0, 0.95, 0.9, 1.22);
  B.add('hips', 'chitinD', sph(0.13, 12, 8), 0, 0.075, -0.02, 0, 0, 0, 0.9, 0.6, 1.25);
  B.add('hips', 'chitinD', sph(0.07, 10, 6), 0, 0.12, 0.08, 0, 0, 0, 1.2, 0.5, 1);
  B.add('hips', 'belly', sph(0.14, 12, 8), 0, -0.05, 0.02, 0, 0, 0, 0.8, 0.6, 1.2);
  for (const s of SIDES) B.add('hips', 'chitinD', cone(0.03, 0.12, 6), s * 0.11, 0.1, -0.02, 0, 0, -s * 0.9);

  // head
  B.j('head', 'hips', 0, 0.03, 0.19);
  B.add('head', 'chitin', sph(0.13, 16, 12), 0, 0.01, 0.03, 0, 0, 0, 1.08, 0.95, 1);
  B.add('head', 'chitinD', sph(0.06, 10, 7), 0, -0.04, 0.13, 0, 0, 0, 1.1, 0.8, 1.1);
  B.add('head', 'dark', sph(0.02, 6, 5), 0, -0.03, 0.19);
  for (const s of SIDES) {
    B.add('head', 'eye', sph(0.062, 12, 9), s * 0.078, 0.04, 0.095, 0, s * 0.4, 0, 0.85, 1.1, 0.8);
    B.add('head', 'chitin', cone(0.055, 0.24, 8), s * 0.085, 0.17, -0.02, -0.25, 0, -s * 0.35, 1, 1, 0.35);
    B.add('head', 'belly', cone(0.034, 0.17, 6), s * 0.082, 0.16, -0.006, -0.25, 0, -s * 0.35, 1, 1, 0.25);
    B.add('head', 'fang', cone(0.013, 0.06, 5), s * 0.03, -0.1, 0.15, PI, 0, 0);
    B.add('head', 'chitinD', cap(0.008, 0.14, 5), s * 0.035, 0.14, 0.1, 0.7, 0, -s * 0.3); // antennae
  }

  // abdomen (3 segments + stinger)
  const ar = [0.115, 0.09, 0.066];
  let prev = 'hips';
  for (let i = 0; i < 3; i++) {
    const n = 'ab' + (i + 1);
    B.j(n, prev, 0, i === 0 ? -0.02 : 0, i === 0 ? -0.17 : -0.14, i === 0 ? -0.35 : -0.28, 0, 0);
    B.add(n, i % 2 ? 'chitinD' : 'chitin', sph(ar[i], 12, 9), 0, 0, -0.07, 0, 0, 0, 1, 0.9, 1.05);
    B.add(n, 'belly', sph(ar[i] * 0.8, 10, 6), 0, -ar[i] * 0.32, -0.07, 0, 0, 0, 0.9, 0.7, 0.95);
    prev = n;
  }
  // tail tip: one of stinger / pincer / lantern bulb
  B.j('altTailA', 'ab3', 0, 0, 0);
  B.add('altTailA', 'chitinD', cone(0.03, 0.14, 8), 0, 0, -0.18, -PI / 2, 0, 0);
  B.add('altTailA', 'fang', cone(0.012, 0.09, 6), 0, 0, -0.28, -PI / 2, 0, 0);
  B.add('altTailA', 'fang', cone(0.009, 0.035, 4), 0, 0.012, -0.235, -2.5, 0, 0);
  B.add('altTailA', 'eye', sph(0.015, 6, 5), 0, -0.004, -0.33, 0, 0, 0, 1, 1, 1.5);
  B.j('altTailB', 'ab3', 0, 0, 0);
  B.add('altTailB', 'chitinD', sph(0.04, 8, 6), 0, 0, -0.13);
  for (const s of SIDES) {
    B.add('altTailB', 'chitinD', tube([s * 0.02, 0, -0.14, s * 0.075, 0, -0.22, s * 0.012, 0, -0.31], 0.014, 8, 5));
    B.add('altTailB', 'fang', cone(0.012, 0.05, 5), s * 0.008, 0, -0.33, -PI / 2, 0, s * 0.4);
  }
  B.j('altTailC', 'ab3', 0, 0, 0);
  B.add('altTailC', 'eye', sph(0.058, 10, 8), 0, 0, -0.17, 0, 0, 0, 1, 1, 1.2);
  B.add('altTailC', 'chitinD', tor(0.056, 0.008, TAU, 12, 4), 0, 0, -0.15);
  B.add('altTailC', 'chitinD', tor(0.046, 0.007, TAU, 12, 4), 0, 0, -0.2);
  B.add('altTailC', 'chitinD', cone(0.012, 0.05, 5), 0, 0, -0.255, -PI / 2, 0, 0);

  // wings: fore pair bat-like, hind pair dragonfly-like. Geometry built for +X, mirrored for -X.
  for (const s of SIDES) {
    const wf = 'wingF' + sn(s);
    const wh = 'wingH' + sn(s);
    B.j(wf, 'hips', s * 0.085, 0.1, 0.05);
    B.j(wh, 'hips', s * 0.075, 0.085, -0.07);
    const fs = new THREE.Shape();
    fs.moveTo(0, 0.05);
    fs.quadraticCurveTo(0.3, 0.2, 0.68, 0.1);
    fs.quadraticCurveTo(0.56, 0.02, 0.5, -0.12);
    fs.quadraticCurveTo(0.42, -0.02, 0.33, -0.2);
    fs.quadraticCurveTo(0.24, -0.06, 0.13, -0.19);
    fs.quadraticCurveTo(0.08, -0.08, 0, -0.07);
    const fg = new THREE.ShapeGeometry(fs, 5);
    fg.rotateX(PI / 2);
    B.add(wf, 'membrane', fg, 0, 0, 0, 0, 0, 0, s, 1, 1);
    for (const [bx, bz, br] of [[0.68, 0.1, 0.012], [0.5, -0.12, 0.008], [0.33, -0.2, 0.008], [0.13, -0.19, 0.007]]) {
      B.add(wf, 'chitinD', rod(0, 0, 0.02, bx, 0, bz, br), 0, 0, 0, 0, 0, 0, s, 1, 1);
    }
    B.add(wf, 'chitinD', sph(0.025, 6, 5));
    const hs = new THREE.Shape();
    hs.moveTo(0, 0.03);
    hs.quadraticCurveTo(0.3, 0.1, 0.5, 0.02);
    hs.quadraticCurveTo(0.54, -0.04, 0.46, -0.07);
    hs.quadraticCurveTo(0.2, -0.12, 0, -0.04);
    const hg = new THREE.ShapeGeometry(hs, 6);
    hg.rotateX(PI / 2);
    B.add(wh, 'membrane', hg, 0, 0, 0, 0, s * 0.55, 0, s, 1, 1);
    B.add(wh, 'chitinD', rod(0, 0, 0.01, 0.5, 0, 0.0, 0.007), 0, 0, 0, 0, s * 0.55, 0, s, 1, 1);
    B.add(wh, 'chitinD', rod(0, 0, 0, 0.3, 0, -0.085, 0.005), 0, 0, 0, 0, s * 0.55, 0, s, 1, 1);
  }

  // dangling legs
  B.j('legsF', 'hips', 0, -0.1, 0.08);
  B.j('legsB', 'hips', 0, -0.1, -0.06);
  for (const s of SIDES) {
    for (const [j, sc] of [['legsF', 0.9], ['legsB', 1.1]] as [string, number][]) {
      B.add(j, 'chitinD', rod(s * 0.05, 0, 0, s * 0.11, -0.09 * sc, 0.02, 0.016));
      B.add(j, 'chitinD', rod(s * 0.11, -0.09 * sc, 0.02, s * 0.085, -0.22 * sc, 0.05, 0.011));
      B.add(j, 'chitinD', sph(0.02, 6, 5), s * 0.11, -0.09 * sc, 0.02);
      B.add(j, 'fang', cone(0.012, 0.05, 5), s * 0.083, -0.24 * sc, 0.06, PI - 0.4, 0, 0);
    }
  }

  // ── detail pass: mandibles, pupils, ruff, glow sacs, wing bones, third leg pair ──
  for (const s of SIDES) {
    B.add('head', 'chitinD', tube([s * 0.05, -0.06, 0.12, s * 0.078, -0.1, 0.19, s * 0.03, -0.115, 0.245], 0.014, 8, 5));
    B.add('head', 'fang', cone(0.012, 0.045, 5), s * 0.02, -0.117, 0.262, PI / 2, 0, s * 0.5);
    B.add('head', 'dark', sph(0.02, 6, 5), s * 0.098, 0.042, 0.142, 0, s * 0.4, 0, 0.45, 1.5, 0.4);
    B.add('head', 'eye', sph(0.013, 6, 5), s * 0.058, 0.197, 0.148);
    B.add('head', 'eye', sph(0.017, 6, 5), s * 0.03, 0.105, 0.125, 0, 0, 0, 1, 1, 0.6); // ocelli
    // bioluminescent sacs along the abdomen
    B.add('ab1', 'eye', sph(0.022, 6, 5), s * 0.1, 0.01, -0.07, 0, 0, 0, 0.6, 1, 1.3);
    B.add('ab2', 'eye', sph(0.018, 6, 5), s * 0.078, 0.01, -0.07, 0, 0, 0, 0.6, 1, 1.3);
    // third leg pair
    B.add('legsB', 'chitinD', rod(s * 0.05, 0, -0.1, s * 0.13, -0.08, -0.13, 0.016));
    B.add('legsB', 'chitinD', rod(s * 0.13, -0.08, -0.13, s * 0.11, -0.25, -0.1, 0.011));
    B.add('legsB', 'chitinD', sph(0.02, 6, 5), s * 0.13, -0.08, -0.13);
    B.add('legsB', 'fang', cone(0.012, 0.05, 5), s * 0.108, -0.27, -0.09, PI - 0.4, 0, 0);
    // wing bones and cross veins
    const wf = 'wingF' + sn(s);
    B.add(wf, 'chitinD', tube([0, 0, 0.05, 0.32, 0, 0.142, 0.68, 0, 0.1], 0.012, 10, 5), 0, 0, 0, 0, 0, 0, s, 1, 1);
    B.add(wf, 'chitinD', rod(0.3, 0, 0.13, 0.42, 0, -0.08, 0.005, 4), 0, 0, 0, 0, 0, 0, s, 1, 1);
    B.add(wf, 'chitinD', rod(0.18, 0, 0.1, 0.24, 0, -0.1, 0.005, 4), 0, 0, 0, 0, 0, 0, s, 1, 1);
    B.add(wf, 'chitinD', rod(0.48, 0, 0.14, 0.58, 0, 0.0, 0.005, 4), 0, 0, 0, 0, 0, 0, s, 1, 1);
    B.add(wf, 'fang', cone(0.014, 0.06, 5), s * 0.69, 0, 0.125, PI / 2, 0, 0);
    const wh = 'wingH' + sn(s);
    B.add(wh, 'chitinD', rod(0.14, 0, 0.03, 0.2, 0, -0.085, 0.004, 4), 0, 0, 0, 0, s * 0.55, 0, s, 1, 1);
    B.add(wh, 'chitinD', rod(0.3, 0, 0.045, 0.36, 0, -0.085, 0.004, 4), 0, 0, 0, 0, s * 0.55, 0, s, 1, 1);
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 6 - 0.5) * 2.7;
    B.add('hips', 'chitinD', cone(0.022, 0.11, 5), Math.sin(a) * 0.125, 0.02 + Math.cos(a) * 0.112, 0.1, -0.9, 0, -a);
  }
  for (let i = 0; i < 3; i++) B.add('hips', 'chitin', cone(0.024, 0.09 - i * 0.015, 5), 0, 0.155 - i * 0.012, -0.03 - i * 0.07, -0.7, 0, 0);
  for (let i = 0; i < 3; i++) B.add('ab' + (i + 1), 'belly', tor(ar[i] * 0.86, 0.01, TAU, 12, 4), 0, 0, -0.012, 0, 0, 0, 1, 0.9, 1);

  // ── third pass: wing eye-spots, dorsal sail, leg bands, feelers ──
  for (const s of SIDES) {
    const sp = 'optSpot' + sn(s);
    B.j(sp, 'wingF' + sn(s), 0, 0, 0);
    B.add(sp, 'dark', cyl(0.055, 0.055, 0.005, 14), s * 0.44, 0, 0.03);
    B.add(sp, 'eye', cyl(0.028, 0.028, 0.009, 12), s * 0.44, 0, 0.03);
    B.add(sp, 'dark', cyl(0.011, 0.011, 0.012, 8), s * 0.445, 0, 0.034);
    B.add(sp, 'dark', cyl(0.026, 0.026, 0.005, 10), s * 0.25, 0, -0.03);
    B.add(sp, 'eye', cyl(0.012, 0.012, 0.009, 8), s * 0.25, 0, -0.03);
    // banded legs
    for (const [j, sc] of [['legsF', 0.9], ['legsB', 1.1]] as [string, number][]) {
      B.add(j, 'belly', sph(0.016, 6, 5), s * 0.098, -0.155 * sc, 0.035);
    }
    // long trailing feelers
    B.add('head', 'chitinD', tube([s * 0.04, 0.2, 0.15, s * 0.1, 0.3, 0.1, s * 0.17, 0.33, -0.04, s * 0.2, 0.28, -0.2], 0.005, 12, 4));
  }
  // dorsal sail (some individuals)
  B.j('rareSail', 'hips', 0, 0, 0);
  B.add('rareSail', 'membrane', ext([-0.13, 0, 0.1, 0, 0.07, 0.12, 0, 0.2, -0.06, 0.13, -0.1, 0.17], 0.004), 0, 0.12, -0.02, 0, PI / 2, 0);
  for (const [z, h, a] of [[0.05, 0.12, 0.2], [-0.02, 0.2, 0], [-0.09, 0.16, -0.25]] as number[][]) {
    B.add('rareSail', 'chitinD', cone(0.01, h, 4), 0, 0.13 + h / 2, z, a, 0, 0);
  }

  // Iridescent eyespots and luminous wing veins ride the beating forewings.
  B.mat('azure', { color: 0x79faff, emissive: 0x0dbbaa, ei: 1.5 });
  for (const s of SIDES) {
    const w = 'wingF' + sn(s);
    B.add(w, 'chitinD', sph(0.073, 12, 7), s * 0.47, 0, 0.042, 0, -s * 0.42, 0, 1.19, 0.08, 0.76);
    B.add(w, 'azure', tor(0.047, 0.007, TAU, 18, 4), s * 0.47, 0.005, 0.042, PI / 2, 0, s * 0.42, 1.32, 0.79, 1);
    B.add(w, 'azure', tube([s * 0.02, 0.008, 0.036, s * 0.26, 0.006, 0.091, s * 0.62, 0.006, 0.10], 0.004, 12, 4));
    B.add(w, 'eye', sph(0.018, 7, 4), s * 0.47, 0.006, 0.042, 0, 0, 0, 1, 0.3, 1);
  }

  // Branching capillaries stop just inside the existing wing spars.
  for (const side of SIDES) {
    const wing = 'wingF' + sn(side);
    for (let i = 0; i < 5; i++) {
      const x = 0.09 + 0.063 * i;
      B.add(wing, 'chitinD', rod(side * x, 0.006, 0.042 + x * 0.15,
        side * (x + 0.068), 0.005, 0.005, 0.0036, 4));
    }
    B.add(wing, 'azure', tor(0.028, 0.003, TAU, 16, 4), side * 0.47, 0.009, 0.042, PI / 2, 0, side * 0.42, 1.25, 0.8, 1);
  }

  // Sensory fans sit behind the eyes. Their filaments move with the skull.
  B.mat('amber', {color:0xffcd54, emissive:0xeb640d, ei:1.25});
  for (const s of SIDES) {
    B.add('head','chitinD',ext([0,0, .06,.17, .18,.21, .13,.086, .18,.08, .066,.01],.012),
      s*.093,.019,.025, -.42,s*.42,0, s,1,1);
    for (let i=0;i<3;i++) {
      const x=s*(.15+i*.043), y=.2-i*.044;
      B.add('head','azure',rod(s*.097,.044,.05,x,y,-.105,.009,6));
      B.add('head','amber',sph(.017,7,5),x,y,-.105);
    }
    const w='wingF'+sn(s);
    B.add(w,'azure',tube([s*.02,.006,.046,s*.31,.006,.128,s*.68,.006,.10],.009,10,5));
    for (const [x,z] of [[.68,.1],[.5,-.12],[.33,-.2]]) {
      B.add(w,'chitinD',rod(s*x,0,z,s*(x+.078),0,z-.035,.014,6));
      B.add(w,'azure',new THREE.OctahedronGeometry(.041),s*(x+.072),0,z-.034,0,s*.45,0,1.65,.48,.64);
    }
    B.add(w,'amber',tor(.066,.008,TAU,16,4),s*.47,.009,.042,PI/2,0,s*.42,1.35,.85,1);
  }
  // Curved swallowtails fan down from the rear wings. Each foil and its
  // luminous leading edge share the hind wing's motion and colour variant.
  for (const side of SIDES) {
    const wing='wingH'+sn(side);
    for (let i=0;i<2;i++) {
      const span=.82-i*.23, drop=.31+i*.15;
      const foil = new THREE.Shape();
      foil.moveTo(.16,0);
      foil.quadraticCurveTo(.49,-.06,span,-drop);
      foil.quadraticCurveTo(.45,-drop-.048,.16,0);
      B.add(wing,'membrane',new THREE.ShapeGeometry(foil,10),0,0,-.026,.22,0,0,side,1,1);
      for(const [material,r,z] of [['chitinD',.019,0],['azure',.008,.016]] as const) {
        B.add(wing,material,tube([.16,0,z,.285+.25*span,-.03-.25*drop,z,span,-drop,z],r,12,5),
          0,0,-.026,.22,0,0,side,1,1);
      }
      B.add(wing,'amber',tor(.048,.009,TAU,14,4),side*span,-drop,-.064,.2,0,-side*.76,1.45,.79,1);
      B.add(wing,'azure',new THREE.OctahedronGeometry(.038),side*span,-drop,-.064,.2,0,-side*.76,1.4,.65,.65);
    }
  }

  {
    // Long iridescent tails and a second ridge along each moving wing.
    for (const s of SIDES) {
      const w='wingF'+sn(s);
      B.add(w,'azure',tube([s*.07,.016,.06,s*.34,.017,.132,s*.68,.013,.10],.008,10,5));
      B.add(w,'membrane',ext([.34,-.19,.55,-.064,.81,-.315,.63,-.248],.005),0,0,0,PI/2,0,0,s,1,1);
      B.add(w,'amber',tube([s*.36,0,-.16,s*.55,0,-.17,s*.81,0,-.315],.008,8,4));
      B.add(w,'azure',tor(.05,.009,TAU,12,4),s*.55,.008,-.157,PI/2,0,0,1,.68,1);
      B.add('head','amber',cone(.028,.18,5),.055*s,.171,.06,-.57,0,-s*.4);
    }
  }
  return B.finish(baseStyle({ height: 1.5, ring: 0.42, lieY: 0.2, attack: 'dive', hover: 1.08, atkDur: 0.42 }));
}

// ── Rattlekin: lizard-folk spear warrior ─────────────────────────────
function buildRattlekin(): Blueprint {
  const B = new Builder();
  B.accent(1, [0xb58a44, 0x7a8a3e, 0xa85a34, 0x5a7a8a, 0x6a6058, 0x9a9a5a]); // scales
  B.accent(2, [0xd04a26, 0xe0a020, 0x2aa0c8, 0x9a4ad0, 0xe8e0d0, 0x3ab85a]); // crest, frills and war paint
  B.accent(3, [0xe2cf92, 0xd8d8a8, 0xe8c8a0, 0xc8d8d8, 0xd0c8b8]); // belly
  B.eyes = [[0xf4ffb0, 0xc8ff30], [0xffe0a0, 0xffa020], [0xb0f4ff, 0x30d0ff], [0xffb0a0, 0xff3020]];
  B.mat('scale', { accent: 1, color: 0xb58a44 });
  B.mat('scaleD', { accent: 1, color: 0x7a5626 });
  B.mat('belly', { accent: 3, color: 0xe2cf92 });
  B.mat('crest', { accent: 2, color: 0xd04a26, double: true });
  B.mat('bone', { color: 0xece2c4 });
  B.mat('leather', { color: 0x5a3a22 });
  B.mat('wood', { color: 0x6e4c2a });
  B.mat('hide', { color: 0xa07848 });
  B.mat('eye', { color: 0xf4ffb0, emissive: 0xc8ff30, ei: 2.8, noShadow: true });

  skel(B, { hipY: 0.52, hipW: 0.11, legU: 0.24, torsoY: 0.04, lean: 0.18, shY: 0.37, shW: 0.205, neckY: 0.43, neckZ: 0.02, headLean: -0.08, armU: 0.24, armF: 0.22 });

  B.add('hips', 'scale', sph(0.155), 0, 0, 0, 0, 0, 0, 1.1, 0.85, 1);
  B.add('hips', 'leather', tor(0.165, 0.025), 0, 0.06, 0, PI / 2, 0, 0, 1, 0.95, 1);
  B.add('hips', 'hide', ext([-0.09, 0.1, 0.09, 0.1, 0.1, -0.12, 0.04, -0.19, 0, -0.13, -0.05, -0.2, -0.1, -0.12], 0.014), 0, -0.04, 0.155, 0.1, 0, 0);
  B.add('hips', 'hide', ext([-0.09, 0.1, 0.09, 0.1, 0.1, -0.1, 0.03, -0.17, -0.04, -0.12, -0.1, -0.16], 0.014), 0, -0.04, -0.15, -0.25, 0, 0);
  for (const s of SIDES) B.add('hips', 'bone', cone(0.018, 0.07, 5), s * 0.12, 0.055, 0.115, PI, 0, 0);

  // torso
  const tp = [0.11, -0.02, 0.14, 0.03, 0.155, 0.13, 0.175, 0.28, 0.16, 0.37, 0.1, 0.44, 0.02, 0.47];
  B.add('torso', 'scale', lathe(tp, 16), 0, 0, 0, 0, 0, 0, 1, 1, 0.84);
  B.add('torso', 'belly', lathe(tp, 8, -0.8, 1.6), 0, 0, 0.004, 0, 0, 0, 1.03, 1, 0.87);
  for (let i = 0; i < 4; i++) B.add('torso', 'crest', cone(0.028, 0.1, 5), 0, 0.1 + i * 0.1, -0.135 - (i < 3 ? i * 0.006 : -0.02), -1.1, 0, 0, 0.5, 1, 1);
  B.add('torso', 'bone', tor(0.105, 0.011, TAU, 14, 5), 0, 0.4, 0.02, PI / 2 + 0.35, 0, 0);
  for (const dx of [-0.05, 0, 0.05]) B.add('torso', 'bone', cone(0.014, 0.055, 5), dx, 0.345, 0.125 - Math.abs(dx) * 0.3, PI + 0.3, 0, 0);
  B.add('torso', 'leather', tor(0.18, 0.014, TAU, 18, 5), 0, 0.22, 0, PI / 2 - 0.15, -0.75, 0, 1, 0.82, 1);

  // head with snout, crest and frills
  B.add('head', 'scale', cap(0.066, 0.1, 10), 0, 0.045, 0.0, 0.25, 0, 0);
  B.add('head', 'scale', sph(0.105, 14, 10), 0, 0.155, 0.035, 0, 0, 0, 1, 0.9, 1.15);
  B.add('head', 'scale', sph(0.078, 12, 8), 0, 0.135, 0.17, 0, 0, 0, 0.95, 0.68, 1.65);
  B.add('head', 'belly', sph(0.068, 12, 7), 0, 0.085, 0.145, 0.12, 0, 0, 0.92, 0.42, 1.6);
  B.add('head', 'dark', sph(0.06, 8, 5), 0, 0.103, 0.17, 0.06, 0, 0, 0.95, 0.14, 1.5);
  for (const s of SIDES) {
    B.add('head', 'eye', sph(0.03, 10, 7), s * 0.076, 0.182, 0.1, 0, s * 0.5, 0, 0.7, 1, 1);
    B.add('head', 'dark', sph(0.012, 5, 4), s * 0.092, 0.182, 0.115, 0, 0, 0, 0.5, 1.4, 0.6);
    B.add('head', 'scaleD', cap(0.018, 0.07, 6), s * 0.075, 0.215, 0.085, PI / 2 - 0.25, s * 0.3, 0);
    B.add('head', 'dark', sph(0.01, 5, 4), s * 0.03, 0.16, 0.285);
    for (let i = 0; i < 3; i++) B.add('head', 'bone', cone(0.009, 0.03, 4), s * (0.056 - i * 0.008), 0.098, 0.16 + i * 0.045, PI, 0, 0);
    // side frill
    B.add('head', 'crest', ext([0, 0, 0.13, 0.06, 0.1, 0.0, 0.14, -0.06, 0.07, -0.05, 0.06, -0.12, 0, -0.07], 0.01), s * 0.085, 0.16, -0.03, 0, s * (PI / 2 + 0.75) - PI / 2, 0, 1, 1, 1);
  }
  // dorsal crest: shape X → -Z (back), Y up
  B.j('altCrestA', 'head', 0, 0, 0);
  B.add('altCrestA', 'crest', ext([-0.1, 0.0, -0.07, 0.11, -0.03, 0.045, 0.02, 0.15, 0.06, 0.05, 0.1, 0.13, 0.13, 0.02, 0.17, 0.07, 0.2, -0.06, 0.16, -0.15, 0.0, -0.04], 0.012), 0, 0.235, 0.0, 0, PI / 2, 0);

  // arms
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'scaleD', sph(0.075, 10, 8), 0, 0.01, 0, 0, 0, 0, 1, 0.9, 1);
    B.add(a, 'scale', limb(0.056, 0.046, 0.24, 1.08));
    B.add(a, 'crest', cone(0.022, 0.08, 5), s * 0.045, 0.05, -0.01, 0, 0, -s * 0.8, 1, 1, 0.5);
    B.add(f, 'scale', limb(0.046, 0.04, 0.22, 1.05));
    B.add(f, 'leather', cyl(0.05, 0.046, 0.1, 10), 0, -0.13, 0);
    hand(B, f, 'scale', -0.25, 0.046, s, 'bone', 0.04);
  }
  // round hide shield on the left forearm (normal = +X)
  {
    const d = lathe([0.0, -0.012, 0.2, -0.012, 0.205, 0.0, 0.19, 0.012, 0.1, 0.035, 0.0, 0.045], 20);
    d.rotateZ(-PI / 2);
    B.add('foreL', 'hide', d, 0.07, -0.13, 0);
    const rim = tor(0.2, 0.016, TAU, 20, 5);
    rim.rotateY(PI / 2);
    B.add('foreL', 'leather', rim, 0.072, -0.13, 0);
    const boss = sph(0.05, 10, 6);
    B.add('foreL', 'bone', boss, 0.105, -0.13, 0, 0, 0, 0, 0.6, 1, 1);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      B.add('foreL', 'bone', sph(0.016, 5, 4), 0.085, -0.13 + Math.cos(a) * 0.15, Math.sin(a) * 0.15);
    }
    const mark = ext([-0.012, -0.1, 0.012, -0.1, 0.03, 0.1, -0.03, 0.1], 0.006);
    mark.rotateY(PI / 2);
    B.j('altMarkA', 'foreL', 0, 0, 0);
    B.add('altMarkA', 'crest', mark, 0.093, -0.13, 0.085, 0.3, 0, 0);
    B.add('altMarkA', 'crest', mark.clone(), 0.093, -0.13, -0.085, -0.3, 0, 0);
    // painted eye
    B.j('altMarkB', 'foreL', 0, 0, 0);
    const ring = tor(0.105, 0.014, TAU, 20, 4);
    ring.rotateY(PI / 2);
    B.add('altMarkB', 'crest', ring, 0.09, -0.13, 0, 0, 0, 0, 1, 0.62, 1);
    B.add('altMarkB', 'crest', sph(0.03, 8, 6), 0.143, -0.13, 0, 0, 0, 0, 0.3, 1.5, 0.7);
    // three claw slashes
    B.j('altMarkC', 'foreL', 0, 0, 0);
    for (const dz of [-0.07, 0, 0.07]) {
      const cl = ext([-0.01, -0.13, 0.01, -0.13, 0.02, 0.11, 0, 0.15, -0.02, 0.11], 0.006);
      cl.rotateY(PI / 2);
      B.add('altMarkC', 'crest', cl, 0.094 - Math.abs(dz) * 0.1, -0.13, dz, 0.25, 0, 0);
    }
  }
  // spear
  B.j('wpnR', 'foreR', 0, -0.25, 0.03);
  B.add('wpnR', 'wood', cyl(0.014, 0.016, 1.42, 8), 0, 0.2, 0);
  B.add('wpnR', 'bone', cone(0.04, 0.24, 8), 0, 1.02, 0, 0, 0, 0, 1, 1, 0.4);
  B.add('wpnR', 'leather', cyl(0.024, 0.02, 0.08, 8), 0, 0.89, 0);
  B.add('wpnR', 'leather', cyl(0.02, 0.02, 0.1, 8), 0, 0.0, 0);
  B.add('wpnR', 'crest', cone(0.022, 0.13, 5), 0.03, 0.8, 0, PI, 0, 0.35, 1, 1, 0.3);
  B.add('wpnR', 'crest', cone(0.02, 0.11, 5), -0.028, 0.81, 0.01, PI, 0, -0.35, 1, 1, 0.3);
  B.add('wpnR', 'bone', sph(0.022, 6, 5), 0, -0.52, 0);

  // legs
  for (const s of SIDES) {
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'scale', limb(0.088, 0.06, 0.24, 1.12));
    B.add(sh, 'scaleD', sph(0.062, 8, 6), 0, 0, 0.012);
    B.add(sh, 'scale', limb(0.056, 0.042, 0.21, 1.1));
    B.add(sh, 'leather', cyl(0.046, 0.05, 0.05, 8), 0, -0.19, 0);
    foot(B, sh, 'scale', -0.23, 0.056, 'bone', 1.9);
  }

  // tail: 5 segments built along -Z, ending in a bone rattle
  const tr = [0.085, 0.07, 0.054, 0.04, 0.028, 0.02];
  const tl = 0.17;
  let prev = 'hips';
  for (let i = 0; i < 5; i++) {
    const n = 'tail' + (i + 1);
    B.j(n, prev, 0, i === 0 ? 0.0 : 0, i === 0 ? -0.1 : -tl, i === 0 ? -0.55 : 0.2, 0, 0);
    const g = limb(tr[i], tr[i + 1], tl, 1, 9);
    g.rotateX(PI / 2);
    B.add(n, i % 2 ? 'scaleD' : 'scale', g);
    if (i < 3) B.add(n, 'crest', cone(0.02, 0.07 - i * 0.012, 5), 0, tr[i] * 0.9, -tl * 0.5, -0.9, 0, 0, 0.5, 1, 1);
    prev = n;
  }
  for (let i = 0; i < 3; i++) B.add('tail5', 'bone', sph(0.036 - i * 0.006, 8, 6), 0, 0, -tl - 0.02 - i * 0.042, 0, 0, 0, 1, 1, 0.62);

  // ── detail pass: belly scutes, horns, shoulder guard, war paint, anklets ──
  for (let i = 0; i < 5; i++) {
    const y = 0.05 + i * 0.062;
    const R = (y < 0.13 ? 0.14 + (y - 0.03) * 0.15 : 0.155 + (y - 0.13) * 0.133) * 1.04;
    B.add('torso', 'scaleD', tor(R, 0.006, 1.4, 10, 4), 0, y, 0.004, PI / 2, 0, PI / 2 - 0.7, 1, 0.87, 1);
  }
  for (const s of SIDES) {
    B.add('head', 'bone', cone(0.023, 0.15, 6), s * 0.058, 0.25, -0.055, -1.05, 0, -s * 0.3);
    B.add('head', 'scaleD', sph(0.03, 6, 5), s * 0.058, 0.225, -0.01, 0, 0, 0, 1, 0.7, 1);
    const a = 'arm' + sn(s);
    B.add(a, 'crest', tor(0.055, 0.007, TAU, 10, 4), 0, -0.1, 0, PI / 2, 0, 0);
    B.add(a, 'crest', tor(0.053, 0.007, TAU, 10, 4), 0, -0.128, 0, PI / 2, 0, 0);
    const l = 'leg' + sn(s);
    for (let i = 0; i < 3; i++) B.add(l, 'scaleD', sph(0.03, 6, 5), s * (0.078 - i * 0.008), -0.05 - i * 0.055, 0.0, 0, 0, 0, 0.35, 1, 1);
    const sh = 'shin' + sn(s);
    B.add(sh, 'bone', tor(0.05, 0.009, TAU, 10, 4), 0, -0.155, 0, PI / 2, 0, 0);
    B.add(sh, 'bone', cone(0.011, 0.04, 4), s * 0.05, -0.175, 0.01, PI, 0, 0);
  }
  // hide shoulder guard with bone spikes (spear arm)
  B.add('armR', 'hide', shell(0.092, 0, TAU, 0, PI * 0.52, 12, 6), -0.012, 0.012, 0, 0, 0, 0.4, 1.1, 1, 1.1);
  B.add('armR', 'leather', tor(0.093, 0.01, TAU, 14, 4), -0.014, 0.006, 0, PI / 2, 0.4, 0, 1.1, 1.1, 1);
  for (const dz of [-0.05, 0, 0.05]) B.add('armR', 'bone', cone(0.018, 0.09, 5), -0.075, 0.085 - Math.abs(dz) * 0.3, dz, dz * 6, 0, 0.75);
  // painted loincloth + spear wrap
  B.add('hips', 'crest', rbox(0.17, 0.02, 0.008), 0, -0.02, 0.168, 0.1, 0, 0);
  B.add('hips', 'crest', rbox(0.15, 0.016, 0.008), 0, -0.085, 0.162, 0.1, 0, 0);
  B.add('wpnR', 'crest', cyl(0.02, 0.02, 0.05, 8), 0, 0.55, 0);
  B.add('wpnR', 'bone', sph(0.016, 6, 5), 0.024, 0.86, 0);
  B.add('wpnR', 'bone', sph(0.014, 6, 5), -0.022, 0.845, 0.008);

  // ── third pass: alternative crests, skull helm, tongue, dewlap, javelins, charms ──
  B.mat('tongue', { color: 0xc23a52, look: 'plain' });
  // feather mohawk
  B.j('altCrestB', 'head', 0, 0, 0);
  for (let i = 0; i < 6; i++) {
    const h = 0.16 - Math.abs(i - 2) * 0.022;
    B.add('altCrestB', 'crest', cone(0.026, h, 5), 0, 0.245 + h * 0.35, 0.09 - i * 0.045, -0.35 - i * 0.17, 0, 0, 0.35, 1, 1);
    B.add('altCrestB', 'bone', cyl(0.004, 0.004, h * 0.9, 4), 0, 0.245 + h * 0.33, 0.092 - i * 0.045, -0.35 - i * 0.17, 0, 0);
  }
  // twin swept fins
  B.j('altCrestC', 'head', 0, 0, 0);
  for (const s of SIDES) {
    B.add('altCrestC', 'crest', ext([-0.06, 0, 0.0, 0.1, 0.06, 0.06, 0.12, 0.17, 0.19, 0.08, 0.24, 0.12, 0.22, -0.02, 0.1, -0.05], 0.01), s * 0.045, 0.235, 0.02, 0, PI / 2, -s * 0.5);
    B.add('altCrestC', 'bone', cone(0.014, 0.07, 5), s * 0.07, 0.25, 0.07, 0.3, 0, -s * 0.5);
  }
  // beast-skull helm (veterans)
  B.j('rareSkull', 'head', 0, 0, 0);
  B.add('rareSkull', 'bone', shell(0.112, 0, TAU, 0, PI * 0.5, 14, 6), 0, 0.16, 0.035, 0.1, 0, 0, 1.04, 0.95, 1.18);
  B.add('rareSkull', 'bone', sph(0.076, 10, 7), 0, 0.172, 0.19, 0.1, 0, 0, 1, 0.42, 1.55);
  for (const s of SIDES) {
    B.add('rareSkull', 'dark', sph(0.026, 8, 6), s * 0.05, 0.2, 0.125, 0, s * 0.4, 0, 1, 0.8, 1.2);
    B.add('rareSkull', 'bone', cone(0.011, 0.04, 4), s * 0.045, 0.14, 0.27, PI, 0, 0);
    B.add('rareSkull', 'bone', cone(0.011, 0.036, 4), s * 0.06, 0.14, 0.22, PI, 0, 0);
  }
  // forked tongue and throat dewlap
  B.add('head', 'tongue', tube([0, 0.105, 0.26, 0, 0.09, 0.33, 0, 0.1, 0.38], 0.008, 8, 4));
  for (const s of SIDES) B.add('head', 'tongue', cone(0.006, 0.045, 4), s * 0.012, 0.106, 0.398, PI / 2 - 0.2, 0, -s * 0.35);
  B.add('head', 'belly', sph(0.052, 10, 7), 0, 0.055, 0.075, 0, 0, 0, 0.75, 1, 1.25);
  B.add('head', 'crest', sph(0.03, 8, 6), 0, 0.03, 0.08, 0, 0, 0, 0.5, 1, 1.4);
  // javelin quiver across the back
  B.add('torso', 'leather', cyl(0.05, 0.04, 0.3, 8), -0.07, 0.24, -0.17, 0.15, 0, 0.5);
  B.add('torso', 'crest', tor(0.05, 0.008, TAU, 10, 4), -0.135, 0.365, -0.19, PI / 2 + 0.15, 0, 0.5);
  for (const [dx, dz, len] of [[0, 0, 0.3], [0.03, 0.02, 0.26], [-0.025, 0.02, 0.22]] as number[][]) {
    B.add('torso', 'wood', cyl(0.008, 0.008, len, 5), -0.17 + dx - len * 0.24, 0.42 + len * 0.44, -0.2 + dz, 0.15, 0, 0.5);
    B.add('torso', 'bone', cone(0.016, 0.07, 5), -0.17 + dx - len * 0.48 - 0.016, 0.42 + len * 0.88 + 0.03, -0.195 + dz, 0.15, 0, 0.5, 1, 1, 0.4);
  }
  // hip charms: small skull, pouch, obsidian knife on the thigh
  B.add('hips', 'bone', sph(0.034, 8, 6), -0.145, -0.03, 0.08, 0, 0, 0, 1, 1.1, 1);
  B.add('hips', 'dark', sph(0.01, 5, 4), -0.16, -0.025, 0.105);
  B.add('hips', 'dark', sph(0.01, 5, 4), -0.138, -0.025, 0.112);
  B.add('hips', 'leather', sph(0.045, 8, 6), 0.15, -0.02, 0.06, 0, 0, 0, 0.7, 1, 1);
  B.add('legL', 'leather', tor(0.085, 0.01, TAU, 12, 4), 0, -0.07, 0, PI / 2, 0, 0);
  B.add('legL', 'dark', cone(0.016, 0.1, 4), 0.088, -0.12, 0.01, PI, 0, 0, 1, 1, 0.4);
  B.add('legL', 'bone', cyl(0.012, 0.012, 0.05, 6), 0.088, -0.045, 0.01);

  // A ribbed warning fan flares behind the jaw.
  for (const s of SIDES) for (let i = 0; i < 6; i++) {
    const a = 0.62 + i * 0.39, len = 0.19 + 0.053 * Math.sin(i * 0.65);
    B.add('head', 'crest', cone(0.049, len, 6), s * Math.sin(a) * 0.125, 0.135 + Math.cos(a) * 0.125, -0.03, -0.28, 0, -s * a, 1, 1, 0.28);
    B.add('head', 'bone', rod(s * 0.068, 0.15, -0.008, s * Math.sin(a) * len, 0.135 + Math.cos(a) * len, -0.022, 0.006));
  }

  // Hide lacing around the shield and a second line inside its rim.
  B.add('foreL', 'leather', tor(0.168, 0.005, TAU, 24, 4), 0.089, -0.13, 0, 0, PI / 2);
  for (let i = 0; i < 24; i++) {
    const a = i * TAU / 24;
    B.add('foreL', 'bone', rod(0.092, -0.13 + 0.17 * Math.cos(a), 0.17 * Math.sin(a),
      0.088, -0.13 + 0.19 * Math.cos(a + 0.085), 0.19 * Math.sin(a + 0.085), 0.004, 4));
  }

  // Sunburst drum shield, its boss and rays follow the existing forearm.
  B.mat('bronze', { color: 0xe0a448, metal: 0.74, rough: 0.32 });
  B.add('foreL','scaleD',cyl(0.151,0.16,0.021,18),0.116,-0.13,0,0,0,-PI/2);
  B.add('foreL','bronze',tor(0.154,0.009,TAU,24,5),0.128,-0.13,0,0,PI/2);
  for (let i=0;i<12;i++) {
    const a=i*TAU/12;
    const ray=ext([-0.024,0, 0,0.079, 0.024,0, 0,-0.014],0.009,0.002);
    ray.rotateZ(a).rotateY(PI/2);
    B.add('foreL',i%2?'crest':'bronze',ray,0.134,-0.13+0.059*Math.cos(a),0.059*Math.sin(a));
  }
  B.add('foreL','bronze',tor(0.061,0.012,TAU,16,5),0.14,-0.13,0,0,PI/2);
  B.add('foreL','crest',new THREE.IcosahedronGeometry(0.053),0.146,-0.13,0);
  for (let i=0;i<3;i++) {
    const y=0.15+i*0.069;
    B.add('torso','leather',ext([-0.117,0.03,0,-0.026,0.117,0.03,0.102,-0.023,0,-0.078,-0.102,-0.023],0.022),0,y,0.14);
    B.add('torso','bronze',tube([-0.115,y+0.025,0.15,0,y-0.024,0.17,0.115,y+0.025,0.15],0.009,8,4));
  }

  // A notched pennon flies away from the shield, fixed to the spear socket.
  const pennon = [0,0,-.124,.025,-.284,-.013,-.421,.027,-.347,-.088,-.438,-.186,
    -.265,-.218,-.135,-.161,0,-.19];
  B.add('wpnR','crest',ext(pennon,.012),0,.858,0,.04,-.22);
  for (const face of [-1,1]) {
    const z = face*.009;
    B.add('wpnR','bronze',tube([0,0,z,-.124,.025,z,-.284,-.013,z,-.421,.027,z],.008,12,4),0,.858,0,.04,-.22);
    B.add('wpnR','bone',ext([-.07,-.074,-.174,-.016,-.31,-.098,-.19,-.065,-.214,-.145],.004),
      0,.858,z,.04,-.22);
    B.add('wpnR','bronze',new THREE.OctahedronGeometry(.031),-.176,.769,z-.037,0,-.22,0,1,1,.35);
  }
  for (const y of [.678,.859,.922]) B.add('wpnR','bronze',cyl(.033,.033,.025,8),0,y,0);
  for (const side of SIDES) {
    B.add('wpnR','bronze',ext([0,0,.09,.037,.122,.145,.075,.092,.02,.077],.021,.003),
      0,.913,0,0,0,0,side,1,1);
  }

  {
    // Split ivory spearhead and a swept bronze frill.
    for (const s of SIDES) {
      B.add('wpnR','bronze',ext([0,.854,.104,.946,.125,1.063,.073,1.005,0,.956],.016,.003),0,0,0,0,0,0,s,1,1);
      for(let i=0;i<3;i++) {
        const x=.118+i*.032;
        B.add('head','crest',cone(.045,.225-i*.025,6),s*x,.233-i*.038,-.048,-.58,0,-s*(.52+i*.21),1,1,.48);
        B.add('head','bronze',sph(.022,6,4),s*(x-.045),.155-i*.022,.026);
      }
    }
    B.add('wpnR','bronze',cyl(.036,.026,.085,8),0,.87,0);
  }
  return B.finish(baseStyle({
    height: 1.38, ring: 0.55, hipY: 0.52, legU: 0.24, hunch: 0.18, stride: 0.55, swing: 0.4, bob: 0.035,
    cadence: 6.2, maxRate: 13, lean: 0.1, lieY: 0.16, attack: 'thrust',
    stance: (P) => {
      P.r('armR', -0.3, 0, -0.1); P.r('foreR', -0.6); P.r('wpnR', 1.0, 0, 0);
      P.r('armL', -0.25, -0.75, 0.12); P.r('foreL', -1.25);
    },
  }));
}

// ── Emberling: fire salamander brute ─────────────────────────────────
// Forks share the source joint's flicker and never create another light.
function forkFlames(B: Builder, reach: number): void {
  for (const name of ['flameA','flameB','flameH','flameT']) {
    const width = name === 'flameT' ? .047 : .069;
    for (const side of SIDES) {
      const h = reach * (side > 0 ? .83 : .59);
      B.add(name,'flame',cone(.46*width,h,6),side*width,.48*h,-.021,.23,0,-side*.39);
      B.add(name,'flameC',cone(.24*width,h*.74,5),side*width,.38*h,.008,.18,0,-side*.41);
      B.add(name,'flameC',new THREE.OctahedronGeometry(.009),side*width*1.83,h*1.23,-.044,0,0,0,1,1.98,1);
    }
  }
}

function buildEmberling(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x2c2420, 0x3a3038, 0x4a3a2a, 0x20242c, 0x3a2a24]); // rock
  B.hues = [0, 0, 0, -0.018, 0.035, 0, 0.52]; // most burn orange; a few red, yellow or blue-white
  B.mat('rock', { accent: 1, color: 0x2c2420, rough: 0.92, emissive: 0xff5a12, ei: 2.8, cracks: true });
  B.mat('plate', { accent: 1, color: 0x40342e });
  B.mat('magma', { color: 0xffa040, emissive: 0xff5a10, ei: 3.0, noShadow: true });
  B.mat('flame', { color: 0xff9030, emissive: 0xff6a10, ei: 3.2, noShadow: true });
  B.mat('flameC', { color: 0xfff0a0, emissive: 0xffd050, ei: 4.0, noShadow: true });
  B.mat('eye', { color: 0xfff8d0, emissive: 0xffe070, ei: 4.0, noShadow: true });

  skel(B, { hipY: 0.42, hipW: 0.15, legU: 0.2, torsoY: 0.03, lean: 0.45, shY: 0.41, shW: 0.31, neckY: 0.45, neckZ: 0.09, headLean: -0.38, armU: 0.3, armF: 0.29 });

  B.add('hips', 'rock', sph(0.2, 14, 10), 0, 0.02, 0, 0, 0, 0, 1.15, 0.85, 1);
  // torso
  B.add('torso', 'rock', sph(0.26, 18, 14), 0, 0.2, 0, 0, 0, 0, 1.15, 1.05, 0.95);
  B.add('torso', 'rock', sph(0.2, 16, 10), 0, 0.39, -0.03, 0, 0, 0, 1.65, 0.8, 0.95);
  B.add('torso', 'magma', sph(0.15, 14, 10), 0, 0.17, 0.155, 0, 0, 0, 1.0, 1.15, 0.5);
  for (let i = 0; i < 4; i++) {
    B.add('torso', 'plate', sph(0.13 - i * 0.012, 10, 6), 0, 0.46 - i * 0.12, -0.17 - (i === 0 ? -0.03 : i === 3 ? -0.02 : 0.03), 0.5 - i * 0.35, 0, 0, 1.5, 0.45, 1);
  }
  for (const s of SIDES) {
    B.add('torso', 'plate', cone(0.045, 0.14, 6), s * 0.17, 0.5, -0.1, -0.5, 0, -s * 0.5);
    B.add('torso', 'magma', sph(0.035, 8, 6), s * 0.16, 0.3, 0.2, 0, 0, 0, 1, 1.6, 0.4);
  }
  // back flames
  B.j('flameA', 'torso', 0, 0.52, -0.1, -0.5, 0, 0);
  B.j('flameB', 'torso', 0, 0.3, -0.24, -1.0, 0, 0);
  for (const [j, sc] of [['flameA', 1], ['flameB', 0.8]] as [string, number][]) {
    B.add(j, 'flame', teardrop(0.075 * sc, 0.34 * sc), 0, 0, 0);
    B.add(j, 'flame', teardrop(0.05 * sc, 0.22 * sc), 0.09 * sc, -0.01, 0.01, 0, 0, -0.35);
    B.add(j, 'flame', teardrop(0.05 * sc, 0.22 * sc), -0.09 * sc, -0.01, 0.01, 0, 0, 0.35);
    B.add(j, 'flameC', teardrop(0.04 * sc, 0.2 * sc), 0, 0.02, 0.05 * sc);
  }

  // head
  B.add('head', 'rock', sph(0.16, 16, 12), 0, 0.08, 0.06, 0, 0, 0, 1.12, 0.86, 1.12);
  B.add('head', 'plate', sph(0.13, 12, 8), 0, 0.15, 0.03, -0.2, 0, 0, 1.15, 0.5, 1.1);
  B.add('head', 'magma', sph(0.125, 12, 6), 0, 0.025, 0.12, 0, 0, 0, 1.05, 0.22, 0.95);
  for (const s of SIDES) {
    B.add('head', 'eye', sph(0.032, 10, 7), s * 0.075, 0.105, 0.2, 0, 0, 0, 1.2, 0.7, 0.6);
    B.add('head', 'plate', cap(0.026, 0.09, 6), s * 0.075, 0.15, 0.19, 0, 0, PI / 2 - s * 0.45);
    B.add('head', 'plate', cone(0.045, 0.2, 7), s * 0.15, 0.2, -0.02, -0.5, 0, -s * 0.75);
    B.add('head', 'flameC', cone(0.018, 0.06, 5), s * 0.215, 0.275, -0.065, -0.5, 0, -s * 0.75);
  }
  B.j('jaw', 'head', 0, 0.0, 0.02);
  B.add('jaw', 'rock', sph(0.135, 14, 8), 0, -0.02, 0.08, 0.1, 0, 0, 1.15, 0.5, 1.12);
  for (const dx of [-0.09, -0.035, 0.035, 0.09]) {
    B.add('jaw', 'magma', cone(0.02, 0.08, 5), dx, 0.045, 0.19 - Math.abs(dx) * 0.35);
  }
  B.j('flameH', 'head', 0, 0.2, 0.0, -0.25, 0, 0);
  B.add('flameH', 'flame', teardrop(0.07, 0.3), 0, 0, 0.02);
  B.add('flameH', 'flame', teardrop(0.055, 0.24), 0, -0.01, -0.09, -0.3, 0, 0);
  B.add('flameH', 'flame', teardrop(0.045, 0.17), 0, -0.02, 0.11, 0.3, 0, 0);
  B.add('flameH', 'flameC', teardrop(0.038, 0.19), 0, 0.02, 0.05);

  // arms — long, heavy, knuckle-dragging
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'plate', sph(0.125, 12, 9), s * 0.01, 0.02, 0, 0, 0, 0, 1.05, 0.9, 1.05);
    B.add(a, 'plate', cone(0.04, 0.12, 6), s * 0.06, 0.12, 0, 0, 0, -s * 0.5);
    B.add(a, 'rock', limb(0.1, 0.085, 0.3, 1.1));
    B.add(f, 'rock', limb(0.085, 0.105, 0.29, 1.05));
    B.add(f, 'magma', tor(0.09, 0.016, TAU, 12, 5), 0, -0.02, 0, PI / 2, 0, 0);
    B.add(f, 'rock', sph(0.115, 12, 9), 0, -0.33, 0.01, 0, 0, 0, 1, 0.95, 0.95);
    for (let i = -1; i <= 1; i++) B.add(f, 'magma', cone(0.03, 0.15, 6), i * 0.065, -0.44, 0.06, PI - 0.5, 0, i * 0.15);
  }
  // legs
  for (const s of SIDES) {
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'rock', limb(0.125, 0.09, 0.2, 1.1));
    B.add(sh, 'plate', sph(0.085, 8, 6), 0, 0, 0.03);
    B.add(sh, 'rock', limb(0.085, 0.08, 0.15, 1.05));
    B.add(sh, 'rock', sph(0.095, 12, 8), 0, -0.175, 0.07, 0, 0, 0, 1.1, 0.5, 1.5);
    for (let i = -1; i <= 1; i++) B.add(sh, 'magma', cone(0.026, 0.1, 6), i * 0.06, -0.19, 0.22, PI / 2 + 0.2, i * 0.2, 0);
  }
  // tail with a flame tip
  let prev = 'hips';
  const tr = [0.13, 0.095, 0.065, 0.04];
  for (let i = 0; i < 3; i++) {
    const n = 'tail' + (i + 1);
    B.j(n, prev, 0, 0, i === 0 ? -0.12 : -0.17, i === 0 ? -0.45 : 0.28, 0, 0);
    const g = limb(tr[i], tr[i + 1], 0.17, 1, 9);
    g.rotateX(PI / 2);
    B.add(n, 'rock', g);
    B.add(n, 'plate', cone(0.035 - i * 0.006, 0.09, 5), 0, tr[i] * 0.85, -0.08, -0.7, 0, 0);
    prev = n;
  }
  B.j('flameT', 'tail3', 0, 0, -0.19, -1.1, 0, 0);
  B.add('flameT', 'flame', teardrop(0.06, 0.24));
  B.add('flameT', 'flameC', teardrop(0.032, 0.14), 0, 0.02, 0.03);

  // ── detail pass: obsidian shards, fangs, furnace ribs, drifting embers ──
  B.mat('obsidian', { color: 0x1a1620, metal: 0.55, rough: 0.2, flat: true });
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    B.add(a, 'obsidian', cone(0.05, 0.24, 5), s * 0.02, 0.15, -0.06, -0.45, 0, -s * 0.15);
    B.add(a, 'obsidian', cone(0.04, 0.16, 5), s * 0.11, 0.1, 0.02, 0.2, 0, -s * 0.95);
    B.add(a, 'obsidian', cone(0.035, 0.13, 5), s * 0.05, 0.13, 0.07, 0.6, 0, -s * 0.5);
    B.add('torso', 'obsidian', cone(0.05, 0.26, 5), s * 0.11, 0.56, -0.15, -0.75, 0, -s * 0.3);
    B.add('fore' + sn(s), 'obsidian', cone(0.035, 0.15, 5), 0, 0.0, -0.1, -PI / 2 - 0.35, 0, 0);
    B.add('head', 'flameC', cone(0.016, 0.06, 5), s * 0.06, 0.02, 0.2, PI, 0, 0);
    B.add('head', 'flameC', cone(0.013, 0.045, 5), s * 0.11, 0.025, 0.16, PI, 0, 0);
  }
  for (const dx of [-0.075, 0, 0.075]) B.add('torso', 'plate', cap(0.017, 0.2, 5), dx, 0.17, 0.228 - Math.abs(dx) * 0.3, 0, 0, dx * 1.5);
  B.add('flameA', 'flameC', sph(0.013, 5, 4), 0.07, 0.42, 0.02);
  B.add('flameA', 'flameC', sph(0.01, 5, 4), -0.05, 0.5, -0.03);
  B.add('flameA', 'flame', sph(0.011, 5, 4), 0.02, 0.6, 0.04);
  B.add('flameH', 'flameC', sph(0.011, 5, 4), 0.04, 0.36, 0);
  B.add('flameH', 'flame', sph(0.01, 5, 4), -0.03, 0.44, 0.03);

  // ── third pass: basalt horns, lava drool, spine ridge, chimney vents, geode back ──
  for (const s of SIDES) {
    const h = 'optHorn' + sn(s);
    B.j(h, 'head', 0, 0, 0);
    B.add(h, 'obsidian', tube([s * 0.15, 0.14, 0.02, s * 0.26, 0.2, 0.04, s * 0.27, 0.31, 0.12], 0.034, 8, 6));
    B.add(h, 'obsidian', cone(0.034, 0.12, 6), s * 0.262, 0.36, 0.165, 0.75, 0, s * 0.1);
    B.add(h, 'magma', tor(0.038, 0.008, TAU, 8, 4), s * 0.2, 0.165, 0.03, 0.3, 0, s * 0.9);
    // chimney vents on the shoulders
    B.add('torso', 'plate', cyl(0.045, 0.06, 0.1, 7), s * 0.17, 0.53, -0.13, -0.3, 0, -s * 0.25);
    B.add('torso', 'magma', cyl(0.036, 0.036, 0.02, 7), s * 0.183, 0.575, -0.146, -0.3, 0, -s * 0.25);
    B.add('flameA', 'flame', teardrop(0.035, 0.13, 6), s * 0.18, 0.12, 0.02);
    B.add('flameA', 'flameC', teardrop(0.018, 0.08, 5), s * 0.18, 0.12, 0.02);
    // stone knuckles
    for (let i = -1; i <= 1; i++) B.add('fore' + sn(s), 'obsidian', cone(0.02, 0.05, 4), s * 0.03 + i * 0.03, -0.3, 0.055, PI / 2, 0, 0);
  }
  // molten drool and a stalactite beard
  B.add('jaw', 'magma', teardrop(0.014, 0.09, 5), 0.04, -0.075, 0.17, PI, 0, 0);
  B.add('jaw', 'magma', teardrop(0.01, 0.06, 5), -0.05, -0.065, 0.16, PI, 0, 0);
  for (const dx of [-0.05, 0, 0.05]) B.add('jaw', 'obsidian', cone(0.02, 0.07 - Math.abs(dx) * 0.4, 4), dx, -0.1, 0.1, PI - 0.2, 0, 0);
  // jagged ridge down the spine
  for (let i = 0; i < 5; i++) B.add('torso', 'obsidian', cone(0.03, 0.12 - Math.abs(i - 1.5) * 0.02, 4), 0, 0.5 - i * 0.1, -0.2 - (i < 2 ? i * 0.04 : 0.08 - (i - 2) * 0.03), -1.0 - i * 0.12, 0, 0, 0.6, 1, 1);
  // geode back: glowing crystals erupting between the shoulders (rare)
  B.j('rareGeode', 'torso', 0, 0, 0);
  for (const [x, y, z, h, rx, rz] of [[0.09, 0.5, -0.2, 0.22, -0.7, -0.35], [-0.08, 0.48, -0.21, 0.26, -0.6, 0.3], [0.02, 0.4, -0.25, 0.2, -1.1, 0.05], [-0.14, 0.38, -0.2, 0.15, -0.9, 0.6], [0.16, 0.38, -0.2, 0.14, -0.9, -0.7]] as number[][]) {
    B.add('rareGeode','obsidian',cyl(.036,.059,h*.41,5),x,y-.034,z+.03,rx,0,rz);
    B.add('rareGeode', 'magma', cone(0.04, h, 5), x, y, z, rx, 0, rz);
  }

  // Split volcanic crown with incandescent fissures.
  for (let i = -3; i <= 3; i++) {
    const h = 0.24 - 0.035 * Math.abs(i);
    B.add('head', 'obsidian', cone(0.051, h, 5), i * 0.053, 0.18 + h * 0.26, -0.018, -0.55, 0, -i * 0.19);
    B.add('head', 'magma', cone(0.016, h * 0.78, 4), i * 0.053, 0.18 + h * 0.26, 0.019, -0.55, 0, -i * 0.19);
  }

  // Hairline heat fractures run down each basalt gauntlet.
  for (const side of SIDES) {
    const fore = 'fore' + sn(side);
    B.add(fore, 'magma', tube([0.028, -0.024, 0.085, -0.01, -0.097, 0.095,
      0.031, -0.136, 0.093, -0.013, -0.214, 0.104, 0.018, -0.29, 0.11], 0.005, 12, 4));
    B.add(fore, 'magma', rod(0.03, -0.136, 0.094, 0.071, -0.18, 0.068, 0.003, 4));
  }

  // A vented furnace embedded in the rib cage. Segmented obsidian cuffs
  // overlap the lava bands as the shoulders and elbows flex.
  B.add('torso','plate',tor(0.121,0.026,TAU,12,5),0,0.181,0.235);
  B.add('torso','magma',cyl(0.108,0.108,0.028,10),0,0.181,0.244,PI/2);
  B.add('torso','flameC',new THREE.IcosahedronGeometry(0.076),0,0.181,0.26);
  for (let i=-1;i<=1;i++) B.add('torso','plate',tube([i*0.052,0.077,0.25,i*0.065,0.181,0.336,i*0.052,0.278,0.25],0.012,8,5));
  for (const side of SIDES) {
    const arm='arm'+sn(side);
    for (let j=0;j<3;j++) {
      const y=0.045-j*0.061, r=0.163-j*0.009;
      B.add(arm,'plate',cyl(r-0.021,r,0.056,8),side*0.01,y,0);
      B.add(arm,'magma',cyl(r-0.009,r-0.013,0.017,8),side*0.01,y-0.033,0);
    }
    for (let j=-1;j<=1;j++) {
      const dx=side*(0.096-0.018*Math.abs(j));
      B.add(arm,'rock',cone(0.056,0.204,5),dx,0.108,j*0.075,0.4*j,0,-side*0.58);
      B.add(arm,'flame',cone(0.021,0.089,5),dx+side*0.046,0.181,j*0.104,0.4*j,0,-side*0.58);
    }
  }

  // The furnace backplate follows the forward lean of the torso.
  B.j('kiln','torso',0,.414,-.29,-.39);
  B.add('kiln','obsidian',tor(.423,.031,TAU,32,6));
  B.add('kiln','magma',tor(.421,.011,TAU,32,4),0,0,.029);
  for (let i=-5;i<=5;i++) {
    const a=i*PI/10, x=Math.sin(a), y=Math.cos(a);
    const h=i%2 ? .141 : .204;
    B.add('kiln','obsidian',ext([-.061,0,0,h,.061,0,0,-.054],.059),
      x*.432,y*.432,0,0,0,-a);
    B.add('kiln','flame',ext([-.022,.016,0,h*.82,.022,.016,0,-.022],.008),
      x*.432,y*.432,.034,0,0,-a);
    B.add('kiln','flameC',new THREE.OctahedronGeometry(.022),x*(.47+h),y*(.47+h),0,0,0,-a,.76,1.6,1);
  }

  {
    // Black glass gauntlets, with lava visible between the fingers.
    for(const s of SIDES) {
      const f='fore'+sn(s);
      for(let i=-1;i<=1;i++) {
        B.add(f,'obsidian',new THREE.IcosahedronGeometry(.071),i*.069,-.29,.074,0,0,0,.81,1.85,1);
        B.add(f,'magma',cone(.019,.126,5),i*.069,-.27,.14,.12);
      }
      for(let i=0;i<3;i++) {
        B.add('arm'+sn(s),'obsidian',cone(.071,.295-i*.042,5),s*(.056+i*.05),.14-i*.028,0,-.28,0,-s*(.26+i*.35));
        B.add('arm'+sn(s),'magma',tor(.059,.009,TAU,8,4),s*(.056+i*.05),.14-i*.028,0,PI/2,0,0);
      }
    }
  }
  forkFlames(B, 0.29);
  return B.finish(baseStyle({
    height: 1.25, ring: 0.68, hipY: 0.42, legU: 0.2, hunch: 0.45, stride: 0.5, swing: 0.5, bob: 0.045,
    cadence: 6.5, maxRate: 11, lean: 0.08, lieY: 0.26, attack: 'claw',
    stance: (P) => {
      P.r('armR', -0.42, 0, -0.22); P.r('foreR', -0.22);
      P.r('armL', -0.42, 0, 0.22); P.r('foreL', -0.22);
    },
  }));
}

// ── Gravemage: hooded necromancer scholar ────────────────────────────
function buildGravemage(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x5a3492, 0x2a3a82, 0x7a2030, 0x35583a, 0x4a4450, 0x8a6a3a]); // robes
  B.hues = [0, 0, 0.17, 0.4, -0.26]; // spell-light: green, blue, magenta, amber
  B.eyes = [[0xd0ffe6, 0x60ffb0], [0xffffff, 0xa0d0ff], [0xffd0d0, 0xff4040], [0xfff0b0, 0xffc030]];
  B.mat('robe', { accent: 1, color: 0x5a3492, double: true });
  B.mat('robeD', { accent: 1, color: 0x321c56, double: true });
  B.mat('robeL', { accent: 1, color: 0x7a52b8, double: true });
  B.mat('void', { color: 0x050308 });
  B.mat('bone', { color: 0xd6ceb4 });
  B.mat('wood', { color: 0x3c2b22 });
  B.mat('book', { color: 0x7a2a2a });
  B.mat('page', { color: 0xe6dcc0 });
  B.mat('rope', { color: 0x9a8a58 });
  B.mat('trim', { color: 0xc8a850, metal: 0.7, rough: 0.38 });
  B.mat('eye', { color: 0xd0ffe6, emissive: 0x60ffb0, ei: 3.6, noShadow: true });
  B.mat('orb', { color: 0xc0ffd8, emissive: 0x48ff98, ei: 3.4, noShadow: true });
  B.mat('halo', { color: 0xd0a0ff, emissive: 0x9a48ff, ei: 3.2, noShadow: true });

  skel(B, { hipY: 0.72, hipW: 0.08, legU: 0.3, shY: 0.45, shW: 0.19, neckY: 0.52, armU: 0.24, armF: 0.22, legs: false, lean: 0.06 });

  // skirt
  B.j('skirt', 'hips', 0, 0.04, 0);
  const sp = [0.33, -0.76, 0.29, -0.62, 0.23, -0.38, 0.185, -0.14, 0.158, 0.02];
  B.add('skirt', 'robe', hem(lathe(sp, 28), 0.09, 9), 0, 0, 0);
  B.add('skirt', 'robeD', hem(lathe([0.3, -0.7, 0.26, -0.55, 0.2, -0.3, 0.15, -0.05], 20), 0.07, 7), 0, 0, 0);
  B.add('skirt', 'trim', lathe(sp.slice(2), 3, -0.16, 0.32), 0, 0, 0.006);
  B.add('skirt', 'robeD', sph(0.07, 8, 6), 0.09, -0.72, 0.12, 0, 0, 0, 1, 0.6, 1.7);
  B.add('skirt', 'robeD', sph(0.07, 8, 6), -0.09, -0.72, 0.1, 0, 0, 0, 1, 0.6, 1.7);
  // belt, book and charms on the hips
  B.add('hips', 'rope', tor(0.165, 0.018, TAU, 18, 6), 0, 0.03, 0, PI / 2, 0, 0, 1, 0.84, 1);
  B.add('hips', 'rope', cap(0.014, 0.2, 5), -0.06, -0.09, 0.15, 0.1, 0, 0.1);
  B.add('hips', 'rope', sph(0.025, 6, 5), -0.07, -0.21, 0.165);
  B.add('hips', 'book', rbox(0.15, 0.19, 0.06), 0.185, -0.13, 0.04, 0, PI / 2 - 0.3, 0.12);
  B.add('hips', 'page', rbox(0.13, 0.17, 0.04), 0.192, -0.13, 0.05, 0, PI / 2 - 0.3, 0.12);
  B.add('hips', 'trim', rbox(0.03, 0.05, 0.07), 0.2, -0.13, 0.11, 0, PI / 2 - 0.3, 0.12);
  B.add('hips', 'trim', rod(0.17, 0.02, 0.03, 0.185, -0.04, 0.04, 0.008, 5));
  B.add('hips', 'bone', sph(0.04, 8, 6), -0.17, -0.07, 0.06, 0, 0, 0, 0.9, 1, 1); // skull charm
  B.add('hips', 'dark', sph(0.012, 5, 4), -0.19, -0.065, 0.085);
  B.add('hips', 'dark', sph(0.012, 5, 4), -0.165, -0.065, 0.097);

  // torso + mantle
  B.add('torso', 'robe', lathe([0.15, 0, 0.165, 0.1, 0.18, 0.3, 0.16, 0.42, 0.09, 0.5, 0.02, 0.53], 18), 0, 0, 0, 0, 0, 0, 1, 1, 0.8);
  B.add('torso', 'robeD', hem(lathe([0.29, 0.27, 0.25, 0.36, 0.16, 0.47, 0.08, 0.545], 20), 0.05, 8), 0, 0, 0, 0, 0, 0, 1, 1, 0.84);
  B.add('torso', 'trim', tor(0.085, 0.014, TAU, 14, 5), 0, 0.535, 0, PI / 2, 0, 0, 1, 0.9, 1);
  B.add('torso', 'trim', sph(0.03, 8, 6), 0, 0.46, 0.14, 0, 0, 0, 1, 1, 0.6);
  B.add('torso', 'orb', sph(0.016, 6, 5), 0, 0.46, 0.158);
  B.add('torso', 'trim', lathe([0.156, 0.0, 0.17, 0.1, 0.184, 0.3], 3, -0.14, 0.28), 0, 0, 0.004, 0, 0, 0, 1, 1, 0.8);

  // hood with a void face
  const open = 1.5;
  B.add('head', 'robeD', new THREE.SphereGeometry(0.175, 18, 12, PI / 2 + open / 2, TAU - open), 0, 0.13, -0.005, 0.1, 0, 0, 1, 1.12, 1.12);
  B.add('head', 'robeL', tor(0.127, 0.024, TAU, 18, 6), 0, 0.13, 0.13, 0.1, 0, 0, 1, 1.2, 1);
  B.add('head', 'robeD', cone(0.1, 0.26, 10), 0, 0.27, -0.14, -1.25, 0, 0, 1, 1, 0.8);
  B.add('head', 'void', sph(0.14, 12, 9), 0, 0.125, 0.0, 0, 0, 0, 1, 1.1, 1);
  for (const s of SIDES) B.add('head', 'eye', sph(0.026, 8, 6), s * 0.05, 0.15, 0.122, 0, 0, s * 0.25, 1.35, 0.7, 0.5);

  // arms with bell sleeves
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'robe', sph(0.075, 10, 8));
    B.add(a, 'robe', limb(0.062, 0.056, 0.24));
    B.add(f, 'robe', lathe([0.115, -0.26, 0.082, -0.12, 0.058, 0.0, 0.03, 0.03], 12));
    B.add(f, 'trim', tor(0.115, 0.012, TAU, 14, 5), 0, -0.26, 0, PI / 2, 0, 0);
    B.add(f, 'bone', cap(0.022, 0.1, 6), 0, -0.2, 0);
    hand(B, f, 'bone', -0.285, 0.036, s);
  }
  // staff
  B.j('wpnR', 'foreR', 0, -0.285, 0.03);
  B.add('wpnR', 'wood', tube([0, -0.84, 0, 0.012, -0.4, 0.008, -0.01, 0, 0, 0.012, 0.4, -0.01, 0, 0.74, 0], 0.02, 14, 7));
  B.add('wpnR', 'wood', sph(0.03, 6, 5), 0.01, 0.3, -0.006);
  B.add('wpnR', 'wood', sph(0.028, 6, 5), 0.008, -0.35, 0.008);
  B.add('wpnR', 'trim', cyl(0.024, 0.016, 0.07, 8), 0, -0.82, 0);
  B.add('wpnR', 'trim', cyl(0.03, 0.026, 0.04, 8), 0, 0.73, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    B.add('wpnR', 'wood', tube([0, 0.73, 0, Math.sin(a) * 0.1, 0.8, Math.cos(a) * 0.1, Math.sin(a) * 0.12, 0.92, Math.cos(a) * 0.12, Math.sin(a) * 0.07, 1.03, Math.cos(a) * 0.07], 0.014, 8, 5));
    B.add('wpnR', 'bone', cone(0.014, 0.05, 5), Math.sin(a) * 0.055, 1.05, Math.cos(a) * 0.055, 0, 0, 0);
  }
  B.j('orb', 'wpnR', 0, 0.93, 0);
  B.add('orb', 'orb', sph(0.075, 16, 12));
  for (const side of SIDES) B.add('orb','trim',tor(.078,.006,TAU,16,4),0,0,0,.61,side*.69);
  B.j('halo', 'orb', 0, 0, 0);
  for (let i=0;i<6;i++) {
    const a = i*PI/3;
    B.add('halo','halo',new THREE.OctahedronGeometry(.019),.15*Math.sin(a),.15*Math.cos(a),0,0,0,-a,1,2.2,1);
  }
  B.add('halo', 'halo', tor(0.125, 0.008, TAU, 24, 5), 0, 0, 0, PI / 2 - 0.3, 0, 0);
  B.add('halo', 'halo', tor(0.15, 0.006, TAU, 24, 5), 0, 0, 0, 0.5, 0.4, 0);
  B.add('halo', 'halo', sph(0.016, 6, 5), 0.15, 0.03, 0.0);
  B.add('halo', 'halo', sph(0.013, 6, 5), -0.1, -0.05, 0.09);
  // floating tome shown while researching
  B.j('tome', 'foreL', 0, -0.36, 0.02, 1.1, 0, 0);
  B.add('tome', 'book', rbox(0.15, 0.02, 0.2), 0.07, 0, 0, 0, 0, 0.22);
  B.add('tome', 'book', rbox(0.15, 0.02, 0.2), -0.07, 0, 0, 0, 0, -0.22);
  B.add('tome', 'page', rbox(0.13, 0.022, 0.18), 0.068, 0.014, 0, 0, 0, 0.22);
  B.add('tome', 'page', rbox(0.13, 0.022, 0.18), -0.068, 0.014, 0, 0, 0, -0.22);
  B.add('tome', 'orb', sph(0.014, 6, 5), 0.06, 0.05, 0.03);
  B.add('tome', 'orb', sph(0.01, 6, 5), -0.05, 0.07, -0.04);

  // ── detail pass: rune hem, mantle trim, staff skull, vials, scroll case, hood gem ──
  B.add('skirt', 'trim', lathe([0.29, -0.6, 0.28, -0.56], 28), 0, 0, 0);
  B.add('skirt', 'trim', lathe([0.279, -0.545, 0.2765, -0.535], 28), 0, 0, 0);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.35;
    const g = i % 3 === 0 ? tor(0.018, 0.005, TAU, 8, 4) : i % 3 === 1 ? rbox(0.012, 0.05, 0.006) : cone(0.02, 0.045, 3);
    B.add('skirt', 'orb', g, Math.sin(a) * 0.268, -0.49, Math.cos(a) * 0.268, 0.12, a, 0, 1, 1, i % 3 === 2 ? 0.3 : 1);
  }
  B.add('torso', 'trim', tor(0.253, 0.008, TAU, 24, 4), 0, 0.362, 0, PI / 2, 0, 0, 1, 0.84, 1);
  // little skull on the left shoulder
  B.add('torso', 'bone', sph(0.046, 10, 8), 0.2, 0.525, 0.005, 0, 0.3, 0, 0.95, 1, 1.05);
  B.add('torso', 'bone', sph(0.03, 8, 6), 0.207, 0.495, 0.03, 0, 0.3, 0, 1, 0.7, 0.9);
  B.add('torso', 'dark', sph(0.013, 5, 4), 0.196, 0.53, 0.047);
  B.add('torso', 'dark', sph(0.013, 5, 4), 0.228, 0.53, 0.037);
  // staff: skull under the cradle, hanging charms
  B.add('wpnR', 'bone', sph(0.042, 10, 8), 0, 0.665, 0.03, 0, 0, 0, 0.95, 1.05, 1);
  B.add('wpnR', 'bone', sph(0.028, 8, 6), 0, 0.632, 0.045, 0, 0, 0, 1, 0.7, 0.9);
  B.add('wpnR', 'eye', sph(0.011, 5, 4), 0.016, 0.67, 0.066);
  B.add('wpnR', 'eye', sph(0.011, 5, 4), -0.016, 0.67, 0.066);
  B.add('wpnR', 'rope', cap(0.005, 0.1, 4), 0.035, 0.64, -0.015, 0, 0, 0.15);
  B.add('wpnR', 'bone', sph(0.015, 6, 5), 0.044, 0.578, -0.015);
  B.add('wpnR', 'rope', cap(0.005, 0.07, 4), -0.034, 0.66, -0.01, 0, 0, -0.15);
  B.add('wpnR', 'robeL', cone(0.02, 0.08, 4), -0.042, 0.585, -0.01, PI, 0, -0.1, 1, 1, 0.25);
  B.add('wpnR', 'rope', cyl(0.024, 0.024, 0.09, 7), 0, 0.02, 0); // grip wrap
  // potion vials on the belt
  B.add('hips', 'orb', cyl(0.018, 0.021, 0.06, 6), 0.075, -0.045, 0.152);
  B.add('hips', 'wood', cyl(0.012, 0.012, 0.02, 6), 0.075, -0.008, 0.152);
  B.add('hips', 'halo', cyl(0.015, 0.018, 0.05, 6), 0.118, -0.05, 0.138);
  B.add('hips', 'wood', cyl(0.01, 0.01, 0.018, 6), 0.118, -0.018, 0.138);
  // scroll case slung across the back
  B.add('torso', 'page', cyl(0.034, 0.034, 0.34, 8), -0.02, 0.2, -0.165, 0, 0, 0.9);
  B.add('torso', 'trim', cyl(0.04, 0.04, 0.035, 8), -0.153, 0.306, -0.165, 0, 0, 0.9);
  B.add('torso', 'trim', cyl(0.04, 0.04, 0.035, 8), 0.113, 0.094, -0.165, 0, 0, 0.9);
  B.add('torso', 'rope', tor(0.165, 0.008, TAU, 18, 4), 0, 0.22, 0, PI / 2 + 0.2, -0.7, 0, 1, 0.82, 1);
  // hood gem
  B.add('head', 'trim', rbox(0.036, 0.036, 0.014), 0, 0.287, 0.112, 0.1, 0, PI / 4);
  B.add('head', 'orb', sph(0.012, 6, 5), 0, 0.287, 0.124);

  // ── third pass: masks in the hood, crow, staff censer, finger-bone necklace, sleeve runes ──
  B.mat('feather', { color: 0x15131c, look: 'hair' });
  B.j('altMaskA', 'head', 0, 0, 0); // nothing but the eyes in the dark
  // plague-doctor beak
  B.j('altMaskB', 'head', 0, 0, 0);
  B.add('altMaskB', 'bone', sph(0.09, 12, 9), 0, 0.132, 0.07, 0, 0, 0, 0.95, 1.12, 0.52);
  B.add('altMaskB', 'bone', cone(0.05, 0.22, 8), 0, 0.085, 0.2, PI / 2 + 0.3, 0, 0, 1, 1, 0.85);
  B.add('altMaskB', 'dark', rbox(0.004, 0.05, 0.12), 0, 0.08, 0.2, 0.3, 0, 0);
  for (const s of SIDES) {
    B.add('altMaskB', 'trim', tor(0.032, 0.007, TAU, 10, 4), s * 0.05, 0.15, 0.117, 0, 0, 0);
    B.add('altMaskB', 'bone', sph(0.008, 4, 3), s * 0.03, 0.1, 0.16);
  }
  // antlered skull mask
  B.j('altMaskC', 'head', 0, 0, 0);
  B.add('altMaskC', 'bone', sph(0.088, 12, 9), 0, 0.14, 0.068, 0, 0, 0, 0.95, 1.08, 0.56);
  B.add('altMaskC', 'bone', sph(0.05, 10, 7), 0, 0.075, 0.105, 0.2, 0, 0, 0.9, 0.9, 0.9);
  B.add('altMaskC', 'dark', cone(0.016, 0.035, 3), 0, 0.105, 0.148, 0.3, 0, 0, 1, 1, 0.4);
  for (let i = -2; i <= 2; i++) B.add('altMaskC', 'dark', rbox(0.005, 0.03, 0.006), i * 0.016, 0.055, 0.148 - Math.abs(i) * 0.004);
  for (const s of SIDES) {
    B.add('altMaskC', 'dark', sph(0.034, 8, 6), s * 0.05, 0.15, 0.1, 0, 0, s * 0.25, 1.2, 0.85, 0.5);
    B.add('altMaskC', 'bone', tube([s * 0.09, 0.26, 0.03, s * 0.17, 0.36, 0.02, s * 0.2, 0.5, 0.05], 0.014, 10, 5));
    B.add('altMaskC', 'bone', tube([s * 0.165, 0.35, 0.02, s * 0.25, 0.41, 0.0, s * 0.29, 0.5, 0.0], 0.01, 8, 4));
    B.add('altMaskC', 'bone', tube([s * 0.19, 0.44, 0.035, s * 0.15, 0.5, 0.08, s * 0.14, 0.57, 0.09], 0.009, 8, 4));
  }
  // crow on the shoulder (rare)
  B.j('rareCrow', 'torso', -0.2, 0.545, 0.0);
  B.add('rareCrow', 'feather', sph(0.05, 10, 8), 0, 0.045, 0, -0.35, 0, 0, 0.8, 0.85, 1.45);
  B.add('rareCrow', 'feather', sph(0.032, 8, 6), 0, 0.1, 0.055);
  B.add('rareCrow', 'bone', cone(0.012, 0.05, 5), 0, 0.097, 0.1, PI / 2 + 0.2, 0, 0);
  B.add('rareCrow', 'feather', cone(0.03, 0.12, 5), 0, 0.02, -0.1, -PI / 2 - 0.5, 0, 0, 1, 1, 0.3);
  for (const s of SIDES) {
    B.add('rareCrow', 'eye', sph(0.007, 4, 3), s * 0.02, 0.108, 0.075);
    B.add('rareCrow', 'feather', sph(0.045, 8, 6), s * 0.035, 0.045, -0.02, -0.4, 0, 0, 0.3, 0.75, 1.5);
    B.add('rareCrow', 'bone', cyl(0.004, 0.004, 0.03, 4), s * 0.015, -0.005, 0.01);
  }
  // censer swinging from the staff
  B.add('wpnR', 'trim', rod(0, 0.66, 0.012, 0.05, 0.52, 0.03, 0.004, 4));
  B.add('wpnR', 'trim', tor(0.034, 0.006, TAU, 10, 4), 0.05, 0.48, 0.03);
  B.add('wpnR', 'trim', tor(0.034, 0.006, TAU, 10, 4), 0.05, 0.48, 0.03, 0, PI / 2, 0);
  B.add('wpnR', 'trim', cone(0.03, 0.04, 6), 0.05, 0.525, 0.03);
  B.add('wpnR', 'orb', sph(0.024, 8, 6), 0.05, 0.48, 0.03);
  B.add('wpnR', 'trim', cone(0.014, 0.04, 5), 0.05, 0.435, 0.03, PI, 0, 0);
  // finger-bone necklace over the mantle
  for (let i = 0; i < 7; i++) {
    const a = (i - 3) * 0.3;
    B.add('torso', 'bone', cap(0.007, 0.04, 4), Math.sin(a) * 0.125, 0.455 - Math.cos(a) * 0.035, 0.1 + Math.cos(a) * 0.045, 0.5, 0, -a * 0.6);
  }
  // glowing sigils on the sleeves
  for (const s of SIDES) {
    B.add('fore' + sn(s), 'orb', tor(0.018, 0.004, TAU, 6, 3), s * 0.075, -0.12, 0.02, 0, PI / 2, 0);
    B.add('fore' + sn(s), 'orb', rbox(0.004, 0.05, 0.006), s * 0.076, -0.12, 0.02);
  }

  // A broken astrolabe mounted behind the hood.
  B.add('head', 'trim', tor(0.263, 0.012, TAU, 36, 6), 0, 0.151, -0.15);
  for (let i = -5; i <= 5; i++) {
    const a = i * PI / 7;
    B.add('head', 'trim', ext([-0.026, 0, 0, 0.09, 0.026, 0, 0, -0.028], 0.011, 0.003),
      0.268 * Math.sin(a), 0.151 + 0.268 * Math.cos(a), -0.15, 0, 0, -a);
    B.add('head', 'orb', new THREE.OctahedronGeometry(0.014), 0.27 * Math.sin(a), 0.151 + 0.27 * Math.cos(a), -0.136);
  }

  // Engraved divisions on the astrolabe and star points along the robe.
  for (let i = -19; i <= 19; i++) {
    if (!(i % 4)) continue;
    const a = i * PI / 28, r = i % 2 ? 0.28 : 0.29;
    B.add('head', 'trim', rod(0.262 * Math.sin(a), 0.151 + 0.262 * Math.cos(a), -0.15,
      r * Math.sin(a), 0.151 + r * Math.cos(a), -0.15, 0.0038, 4));
  }
  for (let i = 0; i < 16; i++) {
    const a = (i + 0.5) * PI / 8;
    B.add('skirt', 'trim', ext([0, 0.047, 0.017, 0, 0, -0.047, -0.017, 0], 0.007),
      0.281 * Math.sin(a), -0.575, 0.281 * Math.cos(a), 0.24, a, 0);
  }

  // Gilded funerary mask. The split cheek plates frame the eye lights.
  for (const side of SIDES) {
    B.add('head','trim',ext([0.01,0.027,0.092,0.085,0.106,0.029,0.054,-0.062,0.018,-0.045],0.014,0.003),
      0,0.082,0.14,0,side*0.14,0,side,1,1);
    B.add('head','trim',tube([0,0.18,0.151,side*0.048,0.183,0.157,side*0.112,0.216,0.141],0.012,10,5));
    B.add('head','halo',rod(side*0.072,0.107,0.15,side*0.042,0.063,0.152,0.004));
    B.add('head','trim',cone(0.026,0.129,5),side*0.095,0.28,0.125,-0.16,0,-side*0.36);
    // Star clasp and a pair of split stole panels.
    B.add('torso','robeD',ext([-0.04,0.15,0.04,0.15,0.04,-0.14,0,-0.208,-0.04,-0.14],0.015),
      side*0.092,0.241,0.143,0,0,-side*0.1);
    B.add('torso','trim',rod(side*0.13,0.404,0.151,side*0.11,0.108,0.16,0.007));
    for(let i=0;i<3;i++) B.add('torso','orb',new THREE.OctahedronGeometry(0.012),side*0.09,0.14+i*0.081,0.159,0,0,0,1,1.8,1);
  }
  B.add('head','trim',ext([0,0.096,0.039,0.012,0,-0.119,-0.039,0.012],0.014,0.004),0,0.187,0.154);
  B.add('head','orb',new THREE.OctahedronGeometry(0.019),0,0.218,0.174,0,0,0,1,1.8,1);

  // An hourglass suspended within two brass meridians above the open palm.
  B.j('chronometer','torso',.436,.421,.261,-.05,-.24,-.16);
  B.add('chronometer','trim',tor(.202,.015,TAU,28,6));
  B.add('chronometer','halo',tor(.176,.006,TAU,28,5),0,0,0,0,.42);
  for(const side of SIDES) {
    B.add('chronometer','trim',cyl(.108,.108,.025,10),0,.115*side,0);
    B.add('chronometer','orb',cone(.071,.097,10),0,.06*side,0,side>0?PI:0);
    B.add('chronometer','trim',cyl(.009,.009,.23,6),side*.09,0,0);
    B.add('torso','trim',tube([0,.20,.15,side*.173,.131,.079,side*.181,.005,-.011],.009,10,5));
  }
  B.add('chronometer','halo',cyl(.008,.008,.056,5));
  for(let i=0;i<12;i++) {
    const a=i*TAU/12;
    B.add('chronometer',i%3?'trim':'orb',new THREE.OctahedronGeometry(i%3?.015:.026),
      .208*Math.sin(a),.208*Math.cos(a),.008,0,0,-a,1,1.55,1);
  }

  {
    // Celestial staff cage with crescent blades and floating script.
    B.add('wpnR','trim',tor(.181,.012,TAU,22,5),0,.922,0);
    for(const s of SIDES) {
      B.add('wpnR','bone',ext([0,.72,.145,.813,.212,.976,.204,1.124,.155,.981,.11,.894],.026,.003),0,0,0,0,0,0,s,1,1);
      B.add('altMaskA','trim',tube([s*.065,.042,.12,s*.103,.134,.135,s*.075,.234,.116],.009,7,4));
      B.add('altMaskA','orb',new THREE.OctahedronGeometry(.014),s*.07,.065,.14);
    }
    for(let i=0;i<8;i++) {
      const a=i*PI/4;
      B.add('wpnR','orb',new THREE.OctahedronGeometry(.023),.181*Math.cos(a),.922+.181*Math.sin(a),.018,0,0,a,1.75,.75,.8);
    }
  }
  return B.finish(baseStyle({
    height: 1.52, ring: 0.55, hipY: 0.72, legU: 0.3, hunch: 0.06, stride: 0.3, swing: 0.15, bob: 0.02,
    cadence: 6, maxRate: 10, lean: 0.07, lieY: 0.17, attack: 'staff', atkDur: 0.5,
    stance: (P) => {
      P.r('armR', -0.3, 0, -0.12); P.r('foreR', -0.9); P.r('wpnR', 1.2, 0, 0);
      P.r('armL', -0.2, 0, 0.05); P.r('foreL', -0.9, 0, -0.3);
    },
  }));
}

// ── Thornwitch: briar sorceress ──────────────────────────────────────
function buildThornwitch(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x9a1228, 0x5a1a7a, 0x1a2e6a, 0x1a5a3a, 0xa89878, 0xb04a10]); // gown
  B.accent(2, [0xd01830, 0xb040e0, 0x4a80ff, 0xf0e8d0, 0xf0b020, 0xff7ab0]); // roses
  B.accent(3, [0x140c16, 0xd8d4d0, 0x6a2416, 0x24402a, 0x3a1a4a]); // hair
  B.tie = [1, 2];
  B.eyes = [[0xe8ffc0, 0x90ff40], [0xe0c0ff, 0xa040ff], [0xffe0a0, 0xffa020], [0xffc0d0, 0xff4080]];
  B.mat('dress', { accent: 1, color: 0x9a1228, double: true });
  B.mat('black', { color: 0x1a121c, double: true });
  B.mat('skin', { color: 0xe2dad0 });
  B.mat('hair', { accent: 3, color: 0x140c16, double: true });
  B.mat('thorn', { color: 0x4a3222 });
  B.mat('vine', { color: 0x356a2c });
  B.mat('rose', { accent: 2, color: 0xd01830 });
  B.mat('eye', { color: 0xe8ffc0, emissive: 0x90ff40, ei: 2.8, noShadow: true });

  skel(B, { hipY: 0.78, hipW: 0.08, legU: 0.3, shY: 0.4, shW: 0.175, neckY: 0.46, armU: 0.25, armF: 0.23, legs: false });

  B.j('skirt', 'hips', 0, 0.02, 0);
  B.add('skirt', 'dress', hem(lathe([0.36, -0.8, 0.3, -0.6, 0.21, -0.32, 0.15, -0.1, 0.122, 0.04], 28), 0.12, 7));
  B.add('skirt', 'black', hem(lathe([0.3, -0.52, 0.25, -0.38, 0.185, -0.18, 0.14, 0.0, 0.126, 0.05], 24), 0.2, 6));
  B.add('skirt', 'black', sph(0.06, 8, 6), 0.07, -0.76, 0.1, 0, 0, 0, 0.9, 0.6, 1.9);
  B.add('skirt', 'black', sph(0.06, 8, 6), -0.07, -0.76, 0.08, 0, 0, 0, 0.9, 0.6, 1.9);
  // briar vines spiralling round the skirt
  B.add('skirt', 'vine', tor(0.235, 0.013, TAU, 22, 5), 0, -0.36, 0, PI / 2 + 0.22, 0, 0.1);
  B.add('skirt', 'vine', tor(0.3, 0.013, TAU, 22, 5), 0, -0.58, 0, PI / 2 - 0.16, 0, -0.12);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.3;
    B.add('skirt', 'thorn', cone(0.014, 0.07, 5), Math.sin(a) * 0.25, -0.36 - Math.cos(a) * 0.05, Math.cos(a) * 0.25, PI / 2, 0, 0);
    B.add('skirt', 'thorn', cone(0.014, 0.07, 5), Math.sin(a + 0.4) * 0.315, -0.58 + Math.cos(a + 0.4) * 0.05, Math.cos(a + 0.4) * 0.315, PI / 2, 0, 0);
  }
  B.add('hips', 'thorn', tor(0.135, 0.016, TAU, 16, 5), 0, 0.06, 0, PI / 2, 0, 0, 1, 0.8, 1);
  B.add('hips', 'rose', sph(0.035, 8, 6), 0.06, 0.06, 0.105, 0, 0, 0, 1, 1, 0.6);

  // torso: corset, crimson panel, high collar
  B.add('torso', 'black', lathe([0.125, 0, 0.105, 0.1, 0.112, 0.19, 0.15, 0.32, 0.135, 0.39, 0.07, 0.44, 0.02, 0.46], 18), 0, 0, 0, 0, 0, 0, 1, 1, 0.76);
  B.add('torso', 'dress', lathe([0.128, 0, 0.108, 0.1, 0.115, 0.19, 0.153, 0.32], 6, -0.45, 0.9), 0, 0, 0.003, 0, 0, 0, 1, 1, 0.78);
  B.add('torso', 'skin', lathe([0.14, 0.33, 0.125, 0.39, 0.06, 0.445], 8, -0.8, 1.6), 0, 0.003, 0.004, 0, 0, 0, 1, 1, 0.78);
  B.add('torso', 'black', lathe([0.1, 0.39, 0.15, 0.5, 0.2, 0.62], 14, PI - 1.35, 2.7), 0, 0, 0, 0, 0, 0, 1, 1, 0.8);
  B.add('torso', 'dress', lathe([0.098, 0.4, 0.146, 0.5, 0.193, 0.6], 14, PI - 1.25, 2.5), 0, 0, 0, 0, 0, 0, 1, 1, 0.8);
  B.add('torso', 'rose', sph(0.036, 8, 6), 0, 0.33, 0.118, 0, 0, 0, 1, 1, 0.7);
  B.add('torso', 'vine', cone(0.02, 0.06, 4), 0.035, 0.31, 0.112, 0, 0, -1.2, 1, 1, 0.3);
  B.add('torso', 'vine', cone(0.02, 0.06, 4), -0.035, 0.31, 0.112, 0, 0, 1.2, 1, 1, 0.3);

  // head
  B.add('head', 'skin', cap(0.04, 0.06, 8), 0, 0.02, 0);
  B.add('head', 'skin', sph(0.1, 16, 12), 0, 0.14, 0.012, 0, 0, 0, 0.9, 1.1, 0.96);
  B.add('head', 'skin', cone(0.014, 0.04, 5), 0, 0.125, 0.105, PI / 2, 0, 0);
  B.add('head', 'rose', sph(0.022, 8, 5), 0, 0.085, 0.088, 0, 0, 0, 1.2, 0.4, 0.6);
  for (const s of SIDES) {
    B.add('head', 'dark', sph(0.026, 8, 6), s * 0.038, 0.155, 0.082, 0, 0, s * 0.25, 1.35, 0.75, 0.5);
    B.add('head', 'eye', sph(0.016, 8, 6), s * 0.038, 0.154, 0.092, 0, 0, s * 0.25, 1.4, 0.6, 0.5);
    B.add('head', 'hair', cap(0.01, 0.045, 4), s * 0.04, 0.185, 0.088, 0, 0, PI / 2 + s * 0.35);
  }
  B.add('head', 'hair', new THREE.SphereGeometry(0.112, 16, 10, PI / 2 + 0.95, TAU - 1.9), 0, 0.15, 0.0, 0.2, 0, 0, 0.98, 1.1, 1.05);
  B.j('hair', 'head', 0, 0.16, -0.075, 0.1, 0, 0);
  B.add('hair', 'hair', limb(0.105, 0.035, 0.55, 1.15, 10), 0, 0, 0, 0, 0, 0, 1.25, 1, 0.5);
  for (const s of SIDES) B.add('hair', 'hair', limb(0.04, 0.012, 0.36, 1, 6), s * 0.095, 0.03, 0.075, -0.12, 0, s * 0.06);
  // crown of thorns
  B.j('altCrownA', 'head', 0, 0, 0);
  B.add('altCrownA', 'thorn', tor(0.097, 0.014, TAU, 16, 5), 0, 0.225, 0.0, PI / 2 + 0.12, 0, 0);
  B.add('altCrownA', 'thorn', tor(0.1, 0.01, TAU, 16, 5), 0, 0.235, 0.0, PI / 2 + 0.02, 0, 0.1);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    const hgt = i % 2 ? 0.1 : 0.16;
    B.add('altCrownA', 'thorn', cone(0.014, hgt, 5), Math.sin(a) * 0.105, 0.24 + hgt * 0.42 + Math.cos(a) * 0.012, Math.cos(a) * 0.105, Math.cos(a) * 0.35, 0, -Math.sin(a) * 0.35);
  }

  // arms with thorny pauldrons
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'black', sph(0.078, 12, 8), s * 0.005, 0.012, 0, 0, 0, 0, 1.1, 0.82, 1.1);
    for (const [tz, len, up] of [[0, 0.17, 0.75], [0.055, 0.12, 1.05], [-0.055, 0.12, 1.05], [0, 0.11, 0.2]]) {
      B.add(a, 'thorn', cone(0.02, len, 5), s * (0.04 + Math.sin(up) * len * 0.42), 0.04 + Math.cos(up) * len * 0.42, tz, tz * 6, 0, -s * up);
    }
    B.add(a, 'skin', limb(0.04, 0.034, 0.25));
    B.add(f, 'black', limb(0.037, 0.03, 0.23));
    B.add(f, 'vine', tor(0.04, 0.008, TAU, 10, 4), 0, -0.07, 0, PI / 2 + 0.3, 0, 0);
    hand(B, f, 'skin', -0.262, 0.033, s, 'rose', 0.035);
  }
  // vine whip: handle + 5 jointed segments (each along +Y)
  B.j('wpnR', 'foreR', 0, -0.265, 0.025);
  B.add('wpnR', 'thorn', cyl(0.017, 0.02, 0.15, 8), 0, 0.02, 0);
  B.add('wpnR', 'rose', sph(0.024, 6, 5), 0, -0.06, 0);
  let prev = 'wpnR';
  const wl = 0.19;
  for (let i = 0; i < 5; i++) {
    const n = 'whip' + (i + 1);
    B.j(n, prev, 0, i === 0 ? 0.09 : wl, 0);
    const r = 0.017 - i * 0.0022;
    B.add(n, 'vine', cap(r, wl, 6), 0, wl / 2, 0);
    B.add(n, 'thorn', cone(0.011, 0.05, 4), 0.02, wl * 0.35, 0, 0, 0, -1.2);
    B.add(n, 'thorn', cone(0.011, 0.05, 4), -0.02, wl * 0.7, 0, 0, 0, 1.2);
    prev = n;
  }
  B.add('whip5', 'thorn', cone(0.014, 0.08, 5), 0, wl + 0.04, 0);

  // ── detail pass: petal underskirt, roses, choker, collar thorns, spell seed ──
  B.mat('dressL', { accent: 1, color: 0xc42a46, double: true });
  B.mat('leaf', { color: 0x4a8a34, double: true });
  B.add('skirt', 'dressL', hem(lathe([0.335, -0.67, 0.278, -0.5, 0.203, -0.27, 0.146, -0.06], 24), 0.15, 8));
  const rose = (j: string, x: number, y: number, z: number, r: number): void => {
    B.add(j, 'rose', sph(r, 8, 6), x, y, z, 0, 0, 0, 1, 0.8, 1);
    B.add(j, 'dressL', sph(r * 0.6, 6, 5), x * 1.04, y + r * 0.35, z * 1.04);
    B.add(j, 'leaf', cone(r * 0.7, r * 2.6, 4), x, y - r * 0.5, z, PI / 2, 0, 0.6, 1, 1, 0.25);
    B.add(j, 'leaf', cone(r * 0.7, r * 2.4, 4), x, y - r * 0.5, z, PI / 2, 0, 2.6, 1, 1, 0.25);
  };
  for (const a of [0.9, 3.9]) rose('skirt', Math.sin(a) * 0.245, -0.36 - Math.cos(a) * 0.05, Math.cos(a) * 0.245, 0.03);
  for (const a of [-0.5, 2.3, 4.4]) rose('skirt', Math.sin(a) * 0.325, -0.58 + Math.cos(a) * 0.05, Math.cos(a) * 0.325, 0.032);
  rose('head', 0.085, 0.212, 0.04, 0.03);
  B.add('head', 'thorn', tor(0.044, 0.007, TAU, 12, 4), 0, 0.035, 0, PI / 2, 0, 0);
  B.add('head', 'rose', sph(0.013, 6, 5), 0, 0.03, 0.045);
  for (let i = 0; i < 7; i++) {
    const phi = PI + (i / 6 - 0.5) * 2.4;
    B.add('torso', 'thorn', cone(0.012, 0.09, 4), Math.sin(phi) * 0.2, 0.645, Math.cos(phi) * 0.16, Math.cos(phi) * 0.45, 0, -Math.sin(phi) * 0.45);
  }
  for (const s of SIDES) {
    B.add('head', 'rose', sph(0.012, 6, 5), s * 0.09, 0.095, 0.005, 0, 0, 0, 1, 1.7, 1);
    const a = 'arm' + sn(s);
    B.add(a, 'leaf', cone(0.035, 0.12, 4), s * 0.07, -0.03, 0.02, 0, 0, -s * 2.0, 1, 1, 0.25);
    B.add(a, 'leaf', cone(0.03, 0.1, 4), s * 0.06, -0.035, -0.04, 0.5, 0, -s * 2.2, 1, 1, 0.25);
    const f = 'fore' + sn(s);
    B.add(f, 'vine', tor(0.038, 0.007, TAU, 10, 4), 0, -0.13, 0, PI / 2 - 0.35, 0, 0);
    B.add(f, 'vine', tor(0.035, 0.007, TAU, 10, 4), 0, -0.19, 0, PI / 2 + 0.3, 0, 0);
    B.add(f, 'thorn', cone(0.009, 0.035, 4), s * 0.04, -0.13, 0, 0, 0, -s * 1.4);
    B.add(f, 'thorn', cone(0.009, 0.035, 4), -s * 0.036, -0.19, 0, 0, 0, s * 1.4);
    B.add('hair', 'hair', limb(0.032, 0.008, 0.6 + (s > 0 ? 0.08 : 0), 1, 5), s * 0.065, 0, -0.02, 0.04, 0, s * 0.05);
  }
  // spell seed hovering over the open left hand
  B.add('foreL', 'eye', sph(0.03, 10, 8), 0, -0.345, 0.05);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    B.add('foreL', 'leaf', cone(0.016, 0.06, 4), Math.sin(a) * 0.045, -0.345, 0.05 + Math.cos(a) * 0.045, 0, 0, 0, 1, 1, 0.3);
  }

  // ── third pass: witch hat / antler wreath, briar wings, glow moths, corset lacing ──
  B.mat('moth', { color: 0xdcf0a0, emissive: 0xa0e850, ei: 1.5, double: true, noShadow: true });
  // crooked wide-brimmed hat
  B.j('altCrownB', 'head', 0, 0, 0);
  B.add('altCrownB', 'black', cyl(0.215, 0.23, 0.012, 20), 0, 0.222, -0.005, 0.12, 0, 0.05);
  B.add('altCrownB', 'black', cone(0.105, 0.2, 12), 0, 0.325, -0.02, 0.12, 0, 0.05);
  B.add('altCrownB', 'black', cone(0.05, 0.17, 8), 0.005, 0.455, -0.065, -0.75, 0, 0.2);
  B.add('altCrownB', 'dress', tor(0.1, 0.014, TAU, 16, 5), 0, 0.243, -0.008, PI / 2 + 0.12, 0, 0.05);
  B.add('altCrownB', 'thorn', tor(0.215, 0.007, TAU, 20, 4), 0, 0.224, -0.005, PI / 2 + 0.12, 0, 0.05);
  rose('altCrownB', 0.07, 0.255, 0.075, 0.032);
  // antler wreath
  B.j('altCrownC', 'head', 0, 0, 0);
  B.add('altCrownC', 'vine', tor(0.1, 0.014, TAU, 16, 5), 0, 0.225, 0, PI / 2 + 0.1, 0, 0);
  for (const s of SIDES) {
    B.add('altCrownC', 'thorn', tube([s * 0.08, 0.23, 0.0, s * 0.15, 0.33, -0.02, s * 0.16, 0.47, 0.02], 0.013, 10, 5));
    B.add('altCrownC', 'thorn', tube([s * 0.14, 0.32, -0.02, s * 0.23, 0.38, -0.04, s * 0.26, 0.47, -0.03], 0.009, 8, 4));
    B.add('altCrownC', 'thorn', tube([s * 0.158, 0.4, 0.0, s * 0.11, 0.45, 0.04, s * 0.1, 0.52, 0.05], 0.008, 8, 4));
    B.add('altCrownC', 'leaf', cone(0.02, 0.06, 4), s * 0.27, 0.49, -0.03, 0, 0, -s * 0.4, 1, 1, 0.3);
    rose('altCrownC', s * 0.085, 0.235, 0.055, 0.026);
  }
  rose('altCrownC', 0, 0.24, 0.1, 0.03);
  // briar wings arching up behind the shoulders
  for (const s of SIDES) {
    const b = 'optBriar' + sn(s);
    B.j(b, 'torso', 0, 0, 0);
    B.add(b, 'thorn', tube([s * 0.06, 0.26, -0.09, s * 0.2, 0.44, -0.17, s * 0.33, 0.66, -0.15, s * 0.3, 0.84, -0.06], 0.016, 14, 5));
    B.add(b, 'thorn', tube([s * 0.2, 0.44, -0.17, s * 0.36, 0.46, -0.2, s * 0.46, 0.56, -0.16], 0.011, 10, 4));
    B.add(b, 'thorn', cone(0.016, 0.07, 4), s * 0.29, 0.88, -0.035, 0.5, 0, s * 0.15);
    for (const [x, y, z, rz] of [[0.14, 0.37, -0.15, -1.2], [0.27, 0.56, -0.17, -1.4], [0.335, 0.72, -0.12, -1.7], [0.3, 0.46, -0.19, 0.4], [0.42, 0.52, -0.18, -2.2]] as number[][]) {
      B.add(b, 'thorn', cone(0.011, 0.055, 4), s * x, y, z, 0, 0, s * rz);
    }
    B.add(b, 'leaf', cone(0.03, 0.08, 4), s * 0.48, 0.59, -0.15, 0, 0, -s * 0.9, 1, 1, 0.25);
    rose(b, s * 0.33, 0.67, -0.125, 0.032);
  }
  // glow moths circling her head
  B.j('orb', 'torso', 0, 0.72, 0);
  B.j('halo', 'orb', 0, 0, 0);
  for (const [mx, my, mz] of [[0.3, 0.03, 0], [-0.24, -0.1, 0.12], [0.02, 0.1, -0.3]] as number[][]) {
    B.add('halo', 'moth', sph(0.011, 5, 4), mx, my, mz, 0, 0, 0, 1, 1, 1.6);
    for (const s of SIDES) {
      B.add('halo','rose',new THREE.OctahedronGeometry(.017),mx+.038*s,my+.029,mz-.003,0,0,-s*.86,.83,1.92,.4);
      B.add('halo', 'moth', cone(0.02, 0.045, 4), mx + s * 0.022, my + 0.016, mz + 0.004, 0, 0, -s * 0.95, 1, 1, 0.12);
      B.add('halo', 'moth', cone(0.014, 0.03, 4), mx + s * 0.018, my - 0.004, mz - 0.01, 0, 0, -s * 1.9, 1, 1, 0.12);
    }
  }
  // corset lacing down the bodice
  for (let i = 0; i < 4; i++) {
    const y = 0.07 + i * 0.058;
    const z = 0.092 + i * 0.006;
    B.add('torso', 'thorn', rod(-0.022, y, z, 0.022, y + 0.045, z + 0.004, 0.004, 4));
    B.add('torso', 'thorn', rod(0.022, y, z, -0.022, y + 0.045, z + 0.004, 0.004, 4));
  }

  // Layered petal rosettes along both shoulders.
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    for (let i = 0; i < 9; i++) {
      const f = i * 2.4, r = 0.052 - 0.004 * i;
      B.add(a, i < 4 ? 'dressL' : 'rose', sph(r, 9, 5), s * 0.026 + r * Math.sin(f), 0.045 + r * Math.cos(f), 0.054 + i * 0.003, 0.4, 0, f, 1.05, 0.75, 0.34);
    }
    for (let i = 0; i < 3; i++) B.add(a, 'thorn', cone(0.021, 0.14, 5), s * (0.04 + i * 0.028), 0.091 - i * 0.02, 0, -0.1, 0, -s * (0.32 + i * 0.49));
  }

  for (const side of SIDES) {
    const joint = 'arm' + sn(side);
    for (let i = 0; i < 6; i++) {
      const a = i * PI / 3;
      B.add(joint, 'skin', sph(0.005, 5, 3), side * 0.026 + 0.014 * Math.sin(a), 0.045 + 0.014 * Math.cos(a), 0.09);
    }
  }
  // Tone-on-tone vines embroidered along the lower skirt.
  for (let i = 0; i < 16; i++) {
    const a = i * PI / 8;
    B.add('skirt', 'rose', tube([0.274 * Math.sin(a), -0.47, 0.274 * Math.cos(a),
      0.254 * Math.sin(a + 0.15), -0.409, 0.254 * Math.cos(a + 0.15),
      0.233 * Math.sin(a + 0.09), -0.35, 0.233 * Math.cos(a + 0.09)], 0.005, 8, 4));
  }

  // Arched flowering trellis rooted behind the shoulder blades.
  B.mat('pollen',{color:0xffcc76,emissive:0xff8022,ei:1.1});
  B.mat('leaf',{color:0x62ae72, double:true});
  for (const s of SIDES) {
    B.add('torso','vine',tube([s*.1,.29,-.07,s*.3,.5,-.14,s*.315,.73,-.14,
      s*.16,.895,-.11,0,.92,-.08],.018,18,6));
    for(let i=0;i<6;i++) {
      const a=i*.28, x=.319*Math.cos(a), y=.60+.32*Math.sin(a);
      B.add('torso','leaf',ext([0,0,.048,.067,.029,.139,-.018,.075],.007),s*x,y,-.136,
        .04,0,-s*(1.48-a),s,1,1);
      if (i%2) continue;
      for(let j=0;j<5;j++) {
        const f=j*TAU/5;
        B.add('torso','rose',sph(.032,7,5),s*x+Math.sin(f)*.032,y+Math.cos(f)*.032,-.106,
          -.15,0,-f,.79,1.25,.54);
      }
      B.add('torso','pollen',sph(.021,7,5),s*x,y,-.083);
    }
  }
  for (let i=0;i<12;i++) {
    const a=i*TAU/12;
    B.add('skirt','leaf',ext([0,.11,.051,.004,0,-.125,-.051,.004],.008),
      .315*Math.sin(a),-.594,.315*Math.cos(a),0,a,0);
  }
  // Twin climbing rose sprays pinned to the moving skirt.
  for (const side of SIDES) {
    B.add('skirt','vine',tube([0,-.015,.15,side*.117,-.18,.159,side*.264,-.304,.128,
      side*.39,-.24,.117,side*.405,-.131,.116],.017,15,5));
    B.add('skirt','vine',tube([side*.253,-.299,.12,side*.33,-.39,.1,side*.27,-.57,.146],.014,10,5));
    for (const [x,y,z,size] of [[.404,-.139,.12,1.25],[.328,-.395,.112,.96],[.137,-.2,.168,.69]]) {
      for(let i=0;i<6;i++) {
        const a=i*TAU/6;
        B.add('skirt','rose',sph(.042*size,7,5),side*x+Math.sin(a)*.043*size,y+Math.cos(a)*.043*size,z,
          -.26,0,-a+.36,.89,1.3,.68);
        if (i%2===0) B.add('skirt','leaf',ext([0,.03,.044,.095,0,.172,-.029,.106],.008),
          side*x,y,z-.02,0,0,-a-.24, size,size,1);
      }
      B.add('skirt','pollen',new THREE.IcosahedronGeometry(.031*size),side*x,y,z+.028);
    }
  }
  B.add('skirt','pollen',tor(.051,.009,TAU,10,4),0,-.024,.156);
  B.add('skirt','rose',new THREE.OctahedronGeometry(.041),0,-.024,.161,0,0,0,1,1.5,.65);

  {
    // Scarlet fan of thorn leaves and a trail of pollen on the orbit pivot.
    for(const s of SIDES) {
      for(let i=0;i<4;i++) {
        const x=.11+.035*i;
        B.add('torso','leaf',ext([0,0,.062,.108,0,.31,-.055,.118],.008),s*x,.403,-.062,0,0,-s*(.43+.198*i));
        B.add('torso','rose',new THREE.IcosahedronGeometry(.044),s*(x+.034),.484-i*.009,.018);
      }
      B.add('wpnR','thorn',tube([0,-.048,0,s*.068,.03,0,0,.076,0],.009,8,5));
      for(let i=0;i<5;i++) B.add('orb','pollen',new THREE.OctahedronGeometry(.013-i*.0016),
        s*Math.cos(i*.15)*.295,.022+.022*Math.sin(i),s*Math.sin(i*.15)*.295);
    }
  }
  return B.finish(baseStyle({
    height: 1.55, ring: 0.58, hipY: 0.78, legU: 0.3, hunch: 0, stride: 0.3, swing: 0.2, bob: 0.02,
    cadence: 6, maxRate: 10, lean: 0.05, lieY: 0.15, attack: 'whip', atkDur: 0.5,
    stance: (P) => {
      P.r('armR', -0.15, 0, -0.22); P.r('foreR', -0.4); P.r('wpnR', 2.55, 0, 0);
      for (let i = 1; i <= 5; i++) P.r('whip' + i, 0.3, 0, 0);
      P.r('armL', -0.3, 0, 0.18); P.r('foreL', -1.3, 0, -0.2);
    },
  }));
}

// ── Bonewretch: raised skeleton ──────────────────────────────────────
function buildBonewretch(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x3c3450, 0x5a2020, 0x2a4030, 0x4a4030, 0x20283a]); // cape
  B.eyes = [[0xd0ffc0, 0x50ff40], [0xc0e8ff, 0x40a0ff], [0xe8c0ff, 0xa040ff], [0xffd0a0, 0xff6a10], [0xffc0c0, 0xff2020]]; // soul fire
  B.mat('bone', { color: 0xddd5ba });
  B.mat('boneD', { color: 0x9a9076 });
  B.mat('cloth', { color: 0x5c4a3a, double: true });
  B.mat('rope', { color: 0x7a6a44 });
  B.mat('wood', { color: 0x5a3c24 });
  B.mat('rust', { color: 0x8a5234, metal: 0.55, rough: 0.62 });
  B.mat('edge', { color: 0xb8b8b0, metal: 0.8, rough: 0.38 });
  B.mat('eye', { color: 0xd0ffc0, emissive: 0x50ff40, ei: 4.0, noShadow: true });

  skel(B, { hipY: 0.6, hipW: 0.085, legU: 0.28, torsoY: 0.03, lean: 0.22, shY: 0.37, shW: 0.175, neckY: 0.42, headLean: -0.05, armU: 0.26, armF: 0.25 });

  // pelvis
  B.add('hips', 'bone', sph(0.07, 10, 8), 0, 0.01, -0.01, 0, 0, 0, 1, 0.9, 0.8);
  for (const s of SIDES) {
    B.add('hips', 'bone', sph(0.085, 10, 8), s * 0.075, 0.035, 0, 0, 0, s * 0.5, 0.75, 1, 0.5);
    B.add('hips', 'boneD', sph(0.04, 8, 6), s * 0.085, 0, 0);
  }
  B.add('hips', 'rope', tor(0.125, 0.016, TAU, 16, 5), 0, 0.07, 0, PI / 2, 0, 0, 1, 0.75, 1);
  B.add('hips', 'cloth', ext([-0.1, 0.07, 0.1, 0.07, 0.11, -0.16, 0.06, -0.26, 0.03, -0.17, -0.01, -0.3, -0.05, -0.19, -0.09, -0.24], 0.008), 0, 0, 0.1, 0.1, 0, 0);
  B.add('hips', 'cloth', ext([-0.1, 0.07, 0.1, 0.07, 0.09, -0.2, 0.04, -0.14, 0, -0.25, -0.06, -0.15, -0.1, -0.22], 0.008), 0, 0, -0.095, -0.15, 0, 0);

  // spine + ribcage
  for (let i = 0; i < 6; i++) B.add('torso', 'bone', sph(0.03, 8, 6), 0, i * 0.065, -0.035 - Math.sin(i * 0.6) * 0.01, 0, 0, 0, 1, 0.85, 1);
  const ribs: [number, number][] = [[0.1, 0.085], [0.155, 0.118], [0.21, 0.135], [0.265, 0.138], [0.32, 0.122]];
  const gap = 0.55;
  for (const [y, R] of ribs) {
    B.add('torso', 'bone', tor(R, 0.0145, TAU - gap, 16, 5), 0, y, 0.01, PI / 2 + 0.12, 0, PI / 2 + gap / 2, 1, 0.8, 1);
  }
  B.add('torso', 'bone', cap(0.02, 0.2, 6), 0, 0.225, 0.118, -0.08, 0, 0, 1.3, 1, 0.7);
  B.add('torso', 'bone', cap(0.018, 0.3, 6), 0, 0.37, 0.03, 0, 0, PI / 2); // clavicles
  B.add('torso', 'dark', sph(0.07, 8, 6), 0, 0.2, -0.035, 0, 0, 0, 1.1, 1.4, 0.45);
  for (const s of SIDES) B.add('torso', 'boneD', sph(0.07, 8, 6), s * 0.1, 0.3, -0.085, 0, 0, s * 0.3, 0.9, 1.1, 0.3); // scapulae
  // rusted pauldron on the left shoulder
  B.add('armL', 'rust', new THREE.SphereGeometry(0.085, 12, 6, 0, TAU, 0, PI * 0.55), 0.01, 0.01, 0, 0, 0, -0.35, 1.05, 1, 1.05);
  B.add('armL', 'rust', cone(0.028, 0.12, 6), 0.05, 0.11, 0, 0, 0, -0.45);
  B.add('armL', 'edge', tor(0.083, 0.008, TAU, 14, 4), 0.012, -0.004, 0, PI / 2, -0.35, 0);

  // skull
  B.add('head', 'bone', sph(0.025, 6, 5), 0, 0.03, -0.01);
  B.add('head', 'bone', sph(0.115, 16, 12), 0, 0.175, 0.0, 0, 0, 0, 0.95, 1, 1.08);
  B.add('head', 'bone', sph(0.074, 12, 8), 0, 0.105, 0.058, 0, 0, 0, 1, 0.8, 0.9);
  B.add('head', 'dark', cone(0.018, 0.04, 4), 0, 0.125, 0.118, 0, 0, 0, 1, 1, 0.5);
  for (const s of SIDES) {
    B.add('head', 'dark', sph(0.036, 10, 7), s * 0.044, 0.168, 0.088, 0, 0, s * 0.2, 1.05, 1, 0.55);
    B.add('head', 'eye', sph(0.016, 8, 6), s * 0.044, 0.166, 0.098);
    B.add('head', 'bone', cap(0.014, 0.06, 5), s * 0.045, 0.207, 0.09, 0, 0, PI / 2 - s * 0.3);
    B.add('head', 'boneD', sph(0.03, 6, 5), s * 0.09, 0.12, 0.03, 0, 0, 0, 0.5, 1, 1.2);
  }
  for (let i = -2; i <= 2; i++) B.add('head', 'bone', rbox(0.014, 0.026, 0.012), i * 0.017, 0.063, 0.112 - Math.abs(i) * 0.006);
  B.add('head', 'boneD', rbox(0.02, 0.05, 0.004), 0.03, 0.26, 0.07, 0.6, 0, 0.5); // crack
  B.j('jaw', 'head', 0, 0.075, 0.0);
  B.add('jaw', 'bone', tor(0.064, 0.016, PI, 10, 5), 0, -0.032, 0.035, PI / 2, 0, 0, 1, 1.15, 1);
  for (const s of SIDES) B.add('jaw', 'bone', cap(0.012, 0.05, 5), s * 0.064, -0.005, 0.03, 0.3, 0, 0);
  for (let i = -2; i <= 2; i++) B.add('jaw', 'bone', rbox(0.013, 0.022, 0.011), i * 0.017, -0.014, 0.105 - Math.abs(i) * 0.007);

  // arms
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'boneD', sph(0.036, 8, 6));
    B.add(a, 'bone', limb(0.024, 0.02, 0.26, 0.8, 7));
    B.add(f, 'boneD', sph(0.032, 8, 6));
    B.add(f, 'bone', limb(0.016, 0.014, 0.24, 1, 6), 0.013, 0, 0);
    B.add(f, 'bone', limb(0.014, 0.013, 0.24, 1, 6), -0.013, 0, 0.004);
    B.add(f, 'boneD', sph(0.026, 6, 5), 0, -0.25, 0);
    for (let i = -1; i <= 2; i++) {
      B.add(f, 'bone', cap(0.008, 0.07, 4), (i - 0.5) * 0.017, -0.3, 0.01, -0.3, 0, (i - 0.5) * 0.12);
    }
  }
  // rusty cleaver
  B.j('wpnR', 'foreR', 0, -0.285, 0.02);
  B.add('wpnR', 'wood', cyl(0.018, 0.02, 0.17, 8), 0, 0.02, 0);
  {
    const s = new THREE.Shape();
    s.moveTo(-0.03, 0.1);
    s.lineTo(0.13, 0.1);
    s.quadraticCurveTo(0.17, 0.3, 0.14, 0.46);
    s.lineTo(0.04, 0.47);
    s.lineTo(0.02, 0.42);
    s.lineTo(-0.03, 0.44);
    s.closePath();
    const hole = new THREE.Path();
    hole.absarc(0.01, 0.38, 0.016, 0, TAU, true);
    s.holes.push(hole);
    B.add('wpnR', 'rust', ext(s, 0.01, 0.004), 0, 0, 0, 0, -PI / 2, 0);
    const e = new THREE.Shape();
    e.moveTo(0.118, 0.1);
    e.lineTo(0.134, 0.1);
    e.quadraticCurveTo(0.176, 0.3, 0.145, 0.46);
    e.lineTo(0.128, 0.46);
    e.quadraticCurveTo(0.155, 0.3, 0.118, 0.1);
    B.add('wpnR', 'edge', ext(e, 0.012, 0.003), 0, 0, 0, 0, -PI / 2, 0);
  }
  // legs
  for (const s of SIDES) {
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'bone', limb(0.03, 0.025, 0.28, 0.78, 7));
    B.add(sh, 'boneD', sph(0.04, 8, 6), 0, 0, 0.008);
    B.add(sh, 'bone', limb(0.022, 0.018, 0.26, 1, 6), 0.008, 0, 0);
    B.add(sh, 'bone', limb(0.013, 0.012, 0.25, 1, 5), -0.016, 0, -0.008);
    B.add(sh, 'boneD', sph(0.03, 6, 5), 0, -0.275, 0);
    B.add(sh, 'bone', sph(0.04, 8, 6), 0, -0.295, 0.035, 0, 0, 0, 1, 0.55, 1.6);
    for (let i = -1; i <= 1; i++) B.add(sh, 'bone', cap(0.011, 0.06, 4), i * 0.024, -0.305, 0.115, PI / 2, 0, -i * 0.25);
  }

  // ── detail pass: soul fire, dented helm, tattered cape, arrow, shackle ──
  B.mat('cape', { accent: 1, color: 0x3c3450, double: true });
  B.mat('fletch', { color: 0xb03a2a });
  B.add('torso', 'eye', teardrop(0.045, 0.16, 7), 0, 0.11, 0.025);
  B.add('torso', 'eye', sph(0.028, 8, 6), 0, 0.15, 0.03);
  // rusted helm: cap, neck guard, nasal, spike
  B.j('altHelmA', 'head', 0, 0, 0);
  B.add('altHelmA', 'rust', shell(0.126, 0, TAU, 0, PI * 0.37, 16, 6), 0, 0.175, 0, -0.1, 0, 0.1, 0.96, 1, 1.09);
  B.add('altHelmA', 'rust', shell(0.127, PI * 1.5, 3.9, PI * 0.36, PI * 0.2, 12, 3), 0, 0.175, 0, -0.1, 0, 0.1, 0.97, 1, 1.09);
  B.add('altHelmA', 'edge', tor(0.116, 0.008, TAU, 18, 4), -0.004, 0.225, 0.004, PI / 2 - 0.1, 0.1, 0, 0.96, 1.09, 1);
  B.add('altHelmA', 'rust', rbox(0.024, 0.1, 0.014), 0, 0.185, 0.123, 0.12, 0, 0.04);
  B.add('altHelmA', 'rust', cone(0.022, 0.08, 6), -0.012, 0.325, -0.012, -0.1, 0, 0.1);
  // tattered cape on its own joint so it sways
  B.j('cloak', 'torso', 0, 0.37, -0.1, 0.08, 0, 0);
  B.add('cloak', 'cape', ext([-0.14, 0, 0.14, 0, 0.16, -0.3, 0.1, -0.52, 0.055, -0.36, 0.0, -0.62, -0.06, -0.4, -0.105, -0.55, -0.16, -0.28], 0.008), 0, 0, 0);
  B.add('torso', 'cape', tor(0.095, 0.024, TAU, 14, 5), 0, 0.385, -0.005, PI / 2 + 0.15, 0, 0, 1.25, 0.9, 1);
  B.add('torso', 'edge', sph(0.02, 6, 5), 0.06, 0.375, 0.085);
  // an arrow still lodged in the ribs
  B.add('torso', 'wood', rod(0.04, 0.19, 0.0, 0.17, 0.31, 0.29, 0.007, 5));
  B.add('torso', 'fletch', rod(0.14, 0.282, 0.223, 0.17, 0.31, 0.29, 0.02, 4));
  // shackle and broken chain on the left wrist
  B.add('foreL', 'rust', tor(0.03, 0.009, TAU, 10, 4), 0, -0.215, 0, PI / 2, 0, 0);
  for (let i = 0; i < 3; i++) B.add('foreL', 'rust', tor(0.016, 0.005, TAU, 8, 4), 0.032, -0.24 - i * 0.027, 0, 0, i % 2 ? PI / 2 : 0, 0);

  // ── third pass: other headgear, buckler, soul lantern, moss, rag wraps ──
  B.mat('crown', { color: 0xa88838, metal: 0.8, rough: 0.5 });
  B.mat('moss', { color: 0x4a6a2e, look: 'rock' });
  // bare skull with a hatchet still lodged in it
  B.j('altHelmB', 'head', 0, 0, 0);
  B.add('altHelmB', 'wood', cyl(0.012, 0.014, 0.2, 6), 0.07, 0.36, -0.03, 0.2, 0, -0.75);
  B.add('altHelmB', 'edge', ext([0, -0.045, 0.085, -0.07, 0.1, 0.06, 0, 0.04], 0.012, 0.003), 0.02, 0.27, -0.012, 0, 0, 0.8);
  B.add('altHelmB', 'dark', rbox(0.006, 0.07, 0.05), 0.045, 0.265, 0.0, 0, 0, 0.8);
  // horned half-helm
  B.j('altHelmC', 'head', 0, 0, 0);
  B.add('altHelmC', 'rust', shell(0.127, 0, TAU, 0, PI * 0.42, 16, 6), 0, 0.175, 0, 0.05, 0, -0.06, 0.97, 1, 1.09);
  B.add('altHelmC', 'edge', tor(0.117, 0.009, TAU, 18, 4), 0.003, 0.212, -0.002, PI / 2 + 0.05, -0.06, 0, 0.97, 1.09, 1);
  B.add('altHelmC', 'rust', rbox(0.02, 0.22, 0.012), 0, 0.26, 0.0, PI / 2, 0, 0, 1, 1, 1);
  for (const s of SIDES) {
    B.add('altHelmC', 'boneD', tube([s * 0.1, 0.24, 0, s * 0.19, 0.27, 0.0, s * 0.215, 0.38, 0.02], 0.024, 10, 6));
    B.add('altHelmC', 'boneD', cone(0.024, 0.09, 6), s * 0.218, 0.425, 0.03, 0.2, 0, s * 0.05);
    B.add('altHelmC', 'edge', tor(0.028, 0.008, TAU, 8, 4), s * 0.115, 0.245, 0, 0, PI / 2, 0);
  }
  // a dead king's tarnished crown, askew
  B.j('altHelmD', 'head', 0, 0.01, 0, 0.1, 0, 0.22);
  B.add('altHelmD', 'crown', cyl(0.106, 0.1, 0.05, 14, true), 0, 0.265, 0);
  for (let i = 0; i < 7; i++) {
    if (i === 4) continue; // a broken point
    const a = (i / 7) * TAU;
    B.add('altHelmD', 'crown', cone(0.022, 0.07, 4), Math.sin(a) * 0.103, 0.32, Math.cos(a) * 0.103);
  }
  B.add('altHelmD', 'eye', sph(0.014, 6, 5), 0, 0.268, 0.106);
  // rusted buckler strapped to the left forearm
  {
    const d = lathe([0.0, 0.03, 0.05, 0.026, 0.06, 0.012, 0.12, 0.004, 0.125, -0.006, 0.0, -0.006], 16);
    d.rotateZ(-PI / 2);
    B.add('foreL', 'rust', d, 0.05, -0.11, 0);
    const rim = tor(0.123, 0.009, TAU, 16, 4);
    rim.rotateY(PI / 2);
    B.add('foreL', 'edge', rim, 0.052, -0.11, 0);
    for (let i = 0; i < 6; i++) B.add('foreL', 'edge', sph(0.009, 4, 3), 0.058, -0.11 + Math.cos(i * TAU / 6) * 0.095, Math.sin(i * TAU / 6) * 0.095);
    B.add('foreL', 'dark', rbox(0.004, 0.09, 0.012), 0.062, -0.085, 0.045, 0.6, 0, 0); // old gash
  }
  // soul lantern hanging at the hip
  B.add('hips', 'rust', rod(0.1, 0.03, 0.05, 0.125, -0.06, 0.07, 0.004, 4));
  B.add('hips', 'rust', cone(0.034, 0.03, 6), 0.125, -0.07, 0.07);
  B.add('hips', 'rust', cyl(0.032, 0.032, 0.008, 6), 0.125, -0.15, 0.07);
  for (let i = 0; i < 4; i++) B.add('hips', 'rust', cyl(0.004, 0.004, 0.07, 4), 0.125 + Math.cos(i * PI / 2 + 0.6) * 0.028, -0.115, 0.07 + Math.sin(i * PI / 2 + 0.6) * 0.028);
  B.add('hips', 'eye', teardrop(0.018, 0.05, 6), 0.125, -0.145, 0.07);
  // moss and grave dirt
  B.add('armL', 'moss', sph(0.04, 6, 5), -0.02, 0.082, 0.03, 0, 0, 0, 1.2, 0.35, 1);
  B.add('head', 'moss', sph(0.035, 6, 5), -0.06, 0.2, -0.085, 0.6, 0, 0.5, 1.2, 0.4, 1);
  B.add('shinR', 'moss', sph(0.026, 6, 5), -0.01, -0.1, 0.02, 0, 0, 0, 0.8, 1.6, 0.6);
  // rag wraps with trailing ends
  B.add('foreR', 'cloth', cyl(0.026, 0.024, 0.07, 8), 0, -0.07, 0);
  B.add('foreR', 'cloth', ext([-0.015, 0, 0.015, 0, 0.02, -0.1, 0, -0.07, -0.012, -0.12], 0.003), -0.026, -0.1, 0, 0, PI / 2, 0.2);
  B.add('shinL', 'cloth', cyl(0.03, 0.027, 0.06, 8), 0, -0.14, 0);
  B.add('shinL', 'cloth', ext([-0.015, 0, 0.015, 0, 0.018, -0.08, -0.004, -0.1], 0.003), 0.03, -0.16, 0, 0, PI / 2, -0.2);

  // Ragged, asymmetrical bone mantle lashed to the bare shoulder.
  for (let i = 0; i < 5; i++) {
    const z = (i - 2) * 0.035;
    B.add('armR', 'boneD', tube([0, 0.05, z, -0.081, 0.067, z, -0.119, -0.044 - i * 0.014, z], 0.015, 9, 5));
    B.add('armR', 'bone', cone(0.015, 0.077, 5), -0.12, -0.079 - i * 0.014, z, PI);
  }
  B.add('armR', 'rope', tor(0.089, 0.01, TAU, 14, 4), -0.025, 0.022, 0, PI / 2);

  // Individual knots fasten the mantle. Fine sutures bridge the sternum.
  for (let i = 0; i < 4; i++) {
    const y = 0.155 + i * 0.043;
    B.add('torso', 'boneD', rod(-0.019, y, 0.132 - (y - 0.225) * 0.08,
      0.019, y + 0.009, 0.132 - (y - 0.225) * 0.08, 0.0035, 4));
    B.add('armR', 'rope', tor(0.019, 0.004, TAU, 9, 4), -0.115, -0.016, 0.035 * (i - 2), PI / 2);
  }

  // A reliquary clasp and paired articulated lamellar guards.
  B.mat('verdigris',{color:0x27606b, metal:.5, rough:.48});
  B.mat('relic',{color:0xffca7e,metal:.68,rough:.38});
  B.mat('soul',{color:0x6cffe8,emissive:0x16d1bd,ei:1.6});
  for(const s of SIDES) {
    const arm='arm'+sn(s);
    for(let i=0;i<3;i++) {
      const r=.109-i*.008, y=.026-.059*i;
      B.add(arm,'verdigris',shell(r,PI/2,TAU,.32,.49*PI,12,5),s*.025,y,0,0,0,-s*.19);
      B.add(arm,'relic',tor(r,.009,TAU,14,4),s*.025,y-.027,0,PI/2,-s*.19);
    }
    B.add('torso','relic',tube([s*.176,.375,.045,s*.114,.302,.104,0,.245,.15],.012,8,5));
    B.add('shin'+sn(s),'verdigris',ext([-.041,0,0,.045,.041,0,.023,-.155,0,-.19,-.023,-.155],.018),
      0,-.032,.033);
    B.add('shin'+sn(s),'relic',rod(0,0,.055,0,-.21,.055,.007));
  }
  B.add('torso','verdigris',cyl(.081,.081,.026,8),0,.245,.146,PI/2);
  B.add('torso','relic',tor(.066,.009,TAU,8,5),0,.245,.163);
  B.add('torso','soul',new THREE.OctahedronGeometry(.05),0,.245,.167,0,0,0,.67,1,.52);
  // Tombstone buckler with a lit reliquary and bone ribs.
  B.j('reliquary','foreL',.037,-.185,.139,.14,-.19,-.11);
  const slab=[-.153,-.18,-.153,.12,-.109,.188,0,.231,.109,.188,.153,.12,.153,-.18,0,-.263];
  B.add('reliquary','relic',ext(slab,.038,.006));
  B.add('reliquary','verdigris',ext(slab,.021),0,0,.028,0,0,0,.9,.92,1);
  B.add('reliquary','soul',new THREE.OctahedronGeometry(.071),0,.048,.059,0,0,0,.76,1.51,.61);
  B.add('reliquary','bone',rod(0,-.185,.049,0,-.059,.049,.015));
  for (const side of SIDES) {
    B.add('reliquary','relic',tube([0,.169,.044,side*.09,.07,.048,0,-.074,.044],.012,12,5));
    for(let i=0;i<3;i++) {
      const y=-.059-i*.046;
      B.add('reliquary','bone',tube([0,y-.033,.048,side*.064,y-.026,.064,side*(.122-i*.016),y+.021,.052],.011,7,5));
    }
    B.add('reliquary','soul',new THREE.OctahedronGeometry(.021),side*.105,.125,.046);
  }

  {
    // Vertebrae bound to the cleaver, with a hooked chopping edge.
    B.add('wpnR','edge',ext([.12,.115,.211,.049,.184,.165,.19,.362,.224,.504,.132,.455,.116,.27],.018,.004),0,0,0,0,-PI/2);
    for(let i=0;i<5;i++){
      B.add('wpnR','bone',cyl(.018,.024,.044,6),0,.15+i*.061,-.022,0,0,i%2?.18:-.18);
      B.add('wpnR','soul',new THREE.OctahedronGeometry(.016),.018,.15+i*.061,.087);
    }
    for(const s of SIDES) {
      B.add('arm'+sn(s),'verdigris',sph(.088,8,5),s*.021,0,0,0,0,0,1.34,.77,1.09);
      B.add('arm'+sn(s),'bone',cone(.03,.17,6),s*.081,.092,0,0,0,-s*.59);
    }
  }
  return B.finish(baseStyle({
    height: 1.4, ring: 0.5, hipY: 0.6, legU: 0.28, hunch: 0.22, stride: 0.42, swing: 0.2, bob: 0.03,
    cadence: 5.6, maxRate: 11, lean: 0.12, lieY: 0.1, attack: 'chop',
    stance: (P) => {
      P.r('armR', -0.45, 0, -0.15); P.r('foreR', -0.55); P.r('wpnR', 1.5, 0, 0);
      P.r('armL', -0.8, 0, 0.1); P.r('foreL', -0.35);
      P.r('head', 0, 0, 0.14);
    },
  }));
}

// ── Hero Knight ──────────────────────────────────────────────────────
function buildKnight(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x2458d0, 0xb02030, 0x1e7a3a, 0x6a2ab0, 0x2a2a34, 0xd06a18, 0x18808a]); // livery
  B.accent(2, [0xeeeef2, 0xeeeef2, 0xe8dcb0, 0xf0c838, 0xd8d8e0]); // second tincture
  B.accent(3, [0xd0d6e0, 0xd0d6e0, 0xa8acb4, 0xc8b890, 0x7c8088]); // armour: bright, dull, bronzed, blackened
  // Sir Brightbane: gilded plate, ivory and gold livery
  B.champion = { accents: [0xf4f0e0, 0xd8a830, 0xf0d070], mats: {} };
  B.mat('steel', { accent: 3, color: 0xd0d6e0, metal: 0.85, rough: 0.3 });
  B.mat('steelD', { accent: 3, color: 0x6e7684, metal: 0.8, rough: 0.48 });
  B.mat('gold', { color: 0xe0b040, metal: 0.8, rough: 0.34 });
  B.mat('blue', { accent: 1, color: 0x2458d0, double: true });
  B.mat('white', { accent: 2, color: 0xeeeef2, double: true });
  B.mat('leather', { color: 0x4a3222 });
  B.mat('plume', { accent: 1, color: 0x2a66ee });
  B.mat('eye', { color: 0xe0f2ff, emissive: 0x80c8ff, ei: 2.4, noShadow: true });

  skel(B, { hipY: 0.78, hipW: 0.11, legU: 0.36, torsoY: 0.04, shY: 0.44, shW: 0.265, neckY: 0.53, armU: 0.28, armF: 0.26 });

  // hips: mail fauld, belt, tabard skirts (own joints so they swing)
  B.add('hips', 'steelD', lathe([0.215, -0.17, 0.205, -0.04, 0.18, 0.07], 16), 0, 0, 0, 0, 0, 0, 1, 1, 0.82);
  B.add('hips', 'steelD', sph(0.15, 12, 8), 0, -0.04, 0, 0, 0, 0, 1.1, 0.8, 0.9);
  B.add('hips', 'leather', tor(0.19, 0.026, TAU, 18, 6), 0, 0.07, 0, PI / 2, 0, 0, 1, 0.82, 1);
  B.add('hips', 'gold', rbox(0.07, 0.065, 0.025), 0, 0.07, 0.16);
  for (const [j, z, flip] of [['tabF', 0.172, 1], ['tabB', -0.172, -1]] as [string, number, number][]) {
    B.j(j, 'hips', 0, 0.05, z);
    for (const s of SIDES) {
      for (const top of [0, 1]) {
        const blue = (s > 0 ? 1 : 0) ^ top ^ (flip > 0 ? 0 : 1);
        B.add(j, blue ? 'blue' : 'white', rbox(0.105, top ? 0.2 : 0.21, 0.014, 0.004), s * 0.0525, top ? -0.1 : -0.305, 0, flip * 0.06, 0, 0);
      }
    }
    B.add(j, 'gold', ext([-0.105, 0, 0.105, 0, 0.105, -0.03, 0, -0.085, -0.105, -0.03], 0.014), 0, -0.41, flip * -0.027, flip * 0.06, 0, 0);
  }

  // cuirass + tabard chest + gorget
  const cp = [0.175, 0, 0.185, 0.1, 0.22, 0.26, 0.235, 0.36, 0.2, 0.46, 0.11, 0.51, 0.02, 0.53];
  B.add('torso', 'steel', lathe(cp, 20), 0, 0, 0, 0, 0, 0, 1, 1, 0.78);
  const tb = cp.slice(0, 10);
  B.add('torso', 'blue', lathe(tb, 5, 0, 0.62), 0, 0, 0.004, 0, 0, 0, 1.04, 1, 0.81);
  B.add('torso', 'white', lathe(tb, 5, -0.62, 0.62), 0, 0, 0.004, 0, 0, 0, 1.04, 1, 0.81);
  B.add('torso', 'white', lathe(tb, 5, PI, 0.62), 0, 0, -0.004, 0, 0, 0, 1.04, 1, 0.81);
  B.add('torso', 'blue', lathe(tb, 5, PI - 0.62, 0.62), 0, 0, -0.004, 0, 0, 0, 1.04, 1, 0.81);
  // gold sunburst emblem on the chest
  B.add('torso', 'gold', cyl(0.045, 0.045, 0.012, 10), 0, 0.3, 0.19, PI / 2, 0, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    B.add('torso', 'gold', cone(0.014, 0.05, 4), Math.sin(a) * 0.066, 0.3 + Math.cos(a) * 0.066, 0.186, 0, 0, -a, 1, 1, 0.4);
  }
  B.add('torso', 'steel', tor(0.105, 0.04, TAU, 16, 6), 0, 0.51, 0, PI / 2, 0, 0, 1, 0.9, 1);

  // great helm
  B.add('head', 'steel', lathe([0.118, -0.01, 0.132, 0.04, 0.14, 0.19, 0.128, 0.27, 0.085, 0.315, 0.0, 0.33], 20), 0, 0, 0, 0, 0, 0, 1, 1, 1.06);
  B.add('head', 'dark', lathe([0.1425, 0.188, 0.1425, 0.214], 10, -0.95, 1.9), 0, 0, 0, 0, 0, 0, 1, 1, 1.06);
  B.add('head', 'gold', lathe([0.146, 0.02, 0.148, 0.19, 0.136, 0.275, 0.09, 0.322], 2, -0.075, 0.15), 0, 0, 0, 0, 0, 0, 1, 1, 1.06);
  B.add('head', 'gold', lathe([0.1445, 0.214, 0.144, 0.236], 12, -1.1, 2.2), 0, 0, 0, 0, 0, 0, 1, 1, 1.06);
  B.add('head', 'gold', tor(0.127, 0.012, TAU, 20, 5), 0, 0.012, 0, PI / 2, 0, 0, 1, 1.06, 1);
  for (const s of SIDES) {
    B.add('head', 'eye', sph(0.02, 8, 6), s * 0.055, 0.201, 0.136, 0, 0, 0, 1.8, 0.45, 0.4);
    for (let i = 0; i < 3; i++) for (let k = 0; k < 2; k++) {
      const a = s * (0.3 + i * 0.16);
      B.add('head', 'dark', sph(0.009, 5, 4), Math.sin(a) * 0.141, 0.09 + k * 0.045, Math.cos(a) * 0.149);
    }
  }
  B.j('plume', 'head', 0, 0.315, 0.0);
  B.add('plume', 'gold', cyl(0.022, 0.03, 0.04, 8), 0, 0.015, 0);
  const pl: [number, number, number][] = [[0.07, 0.03, 0.062], [0.14, -0.03, 0.075], [0.16, -0.13, 0.075], [0.12, -0.23, 0.066], [0.04, -0.3, 0.052], [-0.05, -0.33, 0.036]];
  for (const [y, z, r] of pl) B.add('plume', 'plume', sph(r, 10, 8), 0, y, z, 0, 0, 0, 0.6, 1, 1.1);

  // arms
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'steel', sph(0.118, 14, 10), s * 0.012, 0.03, 0, 0, 0, s * 0.15, 1.1, 0.85, 1.12);
    B.add(a, 'steel', sph(0.1, 12, 8), s * 0.035, -0.045, 0, 0, 0, s * 0.15, 1.05, 0.75, 1.08);
    B.add(a, 'gold', tor(0.105, 0.01, TAU, 16, 4), s * 0.035, -0.075, 0, PI / 2, s * 0.15, 0, 1, 1.05, 1);
    B.add(a, 'steelD', limb(0.066, 0.058, 0.28));
    B.add(a, 'steel', cyl(0.07, 0.066, 0.11, 10), 0, -0.17, 0);
    B.add(f, 'steel', sph(0.068, 10, 8), 0, 0, -0.008);
    B.add(f, 'steel', cone(0.03, 0.08, 5), 0, 0, -0.07, -PI / 2, 0, 0, 0.5, 1, 1);
    B.add(f, 'steel', limb(0.06, 0.05, 0.25, 1.08));
    B.add(f, 'steel', lathe([0.056, -0.26, 0.07, -0.19, 0.062, -0.17], 10));
    B.add(f, 'steelD', sph(0.058, 10, 8), 0, -0.3, 0.005, 0, 0, 0, 1, 1.05, 0.85);
    for (let i = -1; i <= 1; i++) B.add(f, 'steelD', cap(0.017, 0.04, 5), i * 0.034, -0.355, 0.018, -0.5, 0, 0);
  }
  // longsword
  B.j('wpnR', 'foreR', 0, -0.31, 0.025);
  B.add('wpnR', 'leather', cyl(0.017, 0.019, 0.17, 8), 0, -0.005, 0);
  B.add('wpnR', 'gold', sph(0.034, 10, 8), 0, -0.115, 0);
  B.add('wpnR', 'gold', rbox(0.036, 0.04, 0.27, 0.008), 0, 0.095, 0);
  B.add('wpnR', 'gold', sph(0.024, 6, 5), 0, 0.095, 0.135);
  B.add('wpnR', 'gold', sph(0.024, 6, 5), 0, 0.095, -0.135);
  B.add('wpnR', 'steel', ext([-0.034, 0.11, 0.034, 0.11, 0.03, 0.86, 0, 1.0, -0.03, 0.86], 0.006, 0.01), 0, 0, 0, 0, -PI / 2, 0);
  B.add('wpnR', 'steelD', rbox(0.03, 0.62, 0.016, 0.004), 0, 0.45, 0, 0, -PI / 2, 0);

  // kite shield on the left forearm: face normal +X, long axis along forearm-local +Z
  {
    const ks = (k: number): THREE.Shape => {
      const s = new THREE.Shape();
      s.moveTo(-0.21 * k, 0.27 * k);
      s.quadraticCurveTo(0, 0.33 * k, 0.21 * k, 0.27 * k);
      s.quadraticCurveTo(0.22 * k, -0.08 * k, 0, -0.4 * k);
      s.quadraticCurveTo(-0.22 * k, -0.08 * k, -0.21 * k, 0.27 * k);
      return s;
    };
    const orient = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
      g.rotateX(PI / 2);
      g.rotateZ(PI / 2);
      return g;
    };
    const sx = 0.085, sy = -0.14, sz = 0.03;
    B.add('foreL', 'steel', orient(ext(ks(1.08), 0.02, 0.008)), sx - 0.008, sy, sz);
    B.add('foreL', 'blue', orient(ext(ks(0.97), 0.02, 0.006)), sx + 0.008, sy, sz);
    // shield device: cross / chevrons / star
    B.j('altDevA', 'foreL', 0, 0, 0);
    B.add('altDevA', 'white', orient(rbox(0.085, 0.56, 0.012, 0.004)), sx + 0.026, sy, sz - 0.03);
    B.add('altDevA', 'white', orient(rbox(0.36, 0.085, 0.012, 0.004)), sx + 0.026, sy, sz + 0.1);
    B.j('altDevB', 'foreL', 0, 0, 0);
    for (const dz of [0.13, -0.02, -0.17]) {
      B.add('altDevB', 'white', orient(ext([-0.17, 0.07, 0, -0.07, 0.17, 0.07, 0.17, 0.15, 0, 0.01, -0.17, 0.15], 0.012)), sx + 0.02, sy, sz + dz, 0, 0, 0, dz < -0.1 ? 0.6 : 1, 1, 1);
    }
    B.j('altDevC', 'foreL', 0, 0, 0);
    {
      const st: number[] = [];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU;
        const r = i % 2 ? 0.07 : i % 4 ? 0.12 : 0.17;
        st.push(Math.sin(a) * r, Math.cos(a) * r);
      }
      B.add('altDevC', 'white', orient(ext(st, 0.012)), sx + 0.02, sy, sz + 0.02);
    }
    B.add('foreL', 'gold', sph(0.05, 10, 7), sx + 0.03, sy, sz + 0.1, 0, 0, 0, 0.55, 1, 1);
    B.add('foreL', 'leather', tor(0.07, 0.014, TAU, 10, 4), 0.03, -0.12, 0, 0, 0, 0);
  }

  // legs
  for (const s of SIDES) {
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'steel', limb(0.098, 0.076, 0.36, 1.1));
    B.add(l, 'steelD', sph(0.1, 10, 8), 0, 0.0, 0, 0, 0, 0, 1, 0.9, 1);
    B.add(sh, 'steel', sph(0.084, 12, 8), 0, 0.0, 0.022, 0, 0, 0, 1, 1.05, 0.95);
    B.add(sh, 'steel', cone(0.035, 0.09, 5), s * 0.085, 0, 0.01, 0, 0, -s * PI / 2, 1, 1, 0.4);
    B.add(sh, 'gold', sph(0.02, 6, 5), 0, 0, 0.1);
    B.add(sh, 'steel', limb(0.072, 0.056, 0.33, 1.14));
    B.add(sh, 'steel', sph(0.066, 12, 8), 0, -0.365, 0.06, 0, 0, 0, 1, 0.62, 1.9);
    B.add(sh, 'steel', cone(0.045, 0.1, 6), 0, -0.375, 0.19, PI / 2, 0, 0, 1, 1, 0.6);
    B.add(sh, 'steelD', tor(0.06, 0.012, TAU, 10, 4), 0, -0.32, 0, PI / 2, 0, 0);
  }

  // ── detail pass: cape, winged helm, fuller plume, clasps, rivets, dagger, spurs ──
  B.j('cloak', 'torso', 0, 0.48, -0.06, 0.05, 0, 0);
  B.j('altCrestA', 'head', 0, 0, 0);
  B.add('cloak', 'blue', hem(lathe([0.37, -1.02, 0.34, -0.65, 0.28, -0.28, 0.21, -0.02], 16, PI - 1.0, 2.0), 0.05, 10), 0, 0, 0, 0, 0, 0, 1, 1, 0.72);
  B.add('cloak', 'white', lathe([0.362, -1.0, 0.332, -0.65, 0.272, -0.28, 0.202, -0.02], 16, PI - 0.96, 1.92), 0, 0, 0, 0, 0, 0, 1, 1, 0.72);
  B.add('cloak', 'gold', lathe([0.368, -0.93, 0.364, -0.895], 16, PI - 1.0, 2.0), 0, 0, 0, 0, 0, 0, 1, 1, 0.72);
  B.add('torso', 'gold', tube([-0.16, 0.47, 0.11, 0, 0.425, 0.165, 0.16, 0.47, 0.11], 0.007, 10, 5));
  B.add('torso', 'gold', tor(0.112, 0.01, TAU, 16, 4), 0, 0.472, 0, PI / 2, 0, 0, 1, 0.9, 1);
  for (const s of SIDES) {
    B.add('torso', 'gold', sph(0.032, 8, 6), s * 0.165, 0.475, 0.1, 0, 0, 0, 1, 1, 0.5);
    B.add('altCrestA', 'gold', ext([0, 0, -0.03, 0.1, 0, 0.21, 0.04, 0.13, 0.075, 0.14, 0.055, 0.04], 0.008, 0.002), s * 0.146, 0.17, -0.005, -0.3, s * PI / 2, 0, 1.45);
    const a = 'arm' + sn(s);
    for (const dz of [-0.075, 0, 0.075]) B.add(a, 'gold', sph(0.014, 5, 4), s * (0.14 - Math.abs(dz) * 0.35), 0.05, dz);
    B.add('shin' + sn(s), 'gold', cone(0.018, 0.08, 5), 0, -0.375, -0.075, -PI / 2, 0, 0);
  }
  for (const [y, z, r] of pl) {
    B.add('plume', 'plume', sph(r * 0.8, 8, 6), 0.035, y - 0.01, z - 0.015, 0, 0, 0, 0.7, 1, 1.1);
    B.add('plume', 'plume', sph(r * 0.8, 8, 6), -0.035, y - 0.01, z - 0.015, 0, 0, 0, 0.7, 1, 1.1);
  }
  // shield rivets
  {
    const sx = 0.085 + 0.03, sy = -0.14, sz = 0.03;
    for (const [dy, dz] of [[0.15, 0.1], [-0.15, 0.1], [0, 0.23], [0, -0.27]]) B.add('foreL', 'gold', sph(0.017, 6, 5), sx, sy + dy, sz + dz, 0, 0, 0, 0.6, 1, 1);
  }
  // belt pouch and dagger
  B.add('hips', 'leather', rbox(0.08, 0.09, 0.05), -0.2, -0.0, 0.03, 0, -1.25, 0);
  B.add('hips', 'gold', sph(0.012, 5, 4), -0.232, 0.01, 0.04);
  B.add('hips', 'leather', cone(0.022, 0.2, 6), 0.215, -0.1, 0.02, PI + 0.15, 0, 0.12);
  B.add('hips', 'gold', rbox(0.06, 0.014, 0.022), 0.204, 0.004, 0.035, 0.15, 0, 0.12);
  B.add('hips', 'leather', cyl(0.013, 0.013, 0.07, 6), 0.199, 0.045, 0.041, 0.15, 0, 0.12);
  B.add('hips', 'gold', sph(0.018, 6, 5), 0.194, 0.085, 0.047);

  // ── third pass: other helm crests, scabbard, reliquary, champion regalia ──
  B.mat('halo', { color: 0xfff0b0, emissive: 0xffc840, ei: 2.6, noShadow: true });
  // coronet of fleurs
  B.j('altCrestB', 'head', 0, 0, 0);
  B.add('altCrestB', 'gold', cyl(0.136, 0.14, 0.035, 18, true), 0, 0.262, 0, 0, 0, 0, 1, 1, 1.06);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.39;
    B.add('altCrestB', 'gold', cone(0.02, i % 2 ? 0.05 : 0.085, 4), Math.sin(a) * 0.132, 0.3 + (i % 2 ? 0 : 0.016), Math.cos(a) * 0.14, 0, a, 0, 1, 1, 0.5);
  }
  // bull horns
  B.j('altCrestC', 'head', 0, 0, 0);
  for (const s of SIDES) {
    B.add('altCrestC', 'steelD', cyl(0.036, 0.04, 0.03, 8), s * 0.142, 0.2, 0, 0, 0, PI / 2);
    B.add('altCrestC', 'white', tube([s * 0.15, 0.2, 0, s * 0.24, 0.21, 0.01, s * 0.27, 0.32, 0.03], 0.027, 10, 6));
    B.add('altCrestC', 'white', cone(0.027, 0.1, 6), s * 0.272, 0.37, 0.04, 0.2, 0, s * 0.05);
  }
  // scabbard on the left hip
  B.add('hips', 'leather', cyl(0.028, 0.016, 0.62, 6), 0.19, -0.2, -0.1, 0.5, 0, 0.14, 1, 1, 0.55);
  B.add('hips', 'gold', cyl(0.03, 0.03, 0.05, 6), 0.153, 0.065, 0.045, 0.5, 0, 0.14, 1, 1, 0.55);
  B.add('hips', 'gold', cone(0.02, 0.07, 6), 0.232, -0.5, -0.265, PI + 0.5, 0, 0.14, 1, 1, 0.55);
  B.add('hips', 'leather', rod(0.12, 0.06, 0.08, 0.16, 0.0, 0.01, 0.008, 4));
  // reliquary and prayer beads at the belt
  B.add('hips', 'gold', rbox(0.05, 0.065, 0.03), -0.06, -0.04, 0.165, 0.1, 0, 0);
  B.add('hips', 'white', rbox(0.012, 0.04, 0.008), -0.06, -0.04, 0.183);
  B.add('hips', 'white', rbox(0.03, 0.012, 0.008), -0.06, -0.032, 0.183);
  for (let i = 0; i < 6; i++) B.add('hips', 'leather', sph(0.009, 5, 4), 0.05 + Math.sin(i * 0.6) * 0.03, 0.0 - i * 0.022, 0.172 - i * 0.004);
  B.add('hips', 'gold', rbox(0.01, 0.036, 0.006), 0.062, -0.15, 0.15);
  B.add('hips', 'gold', rbox(0.026, 0.01, 0.006), 0.062, -0.142, 0.15);
  // engraved lames on the pauldrons, crest on the tabard skirt
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    for (let i = 0; i < 2; i++) B.add(a, 'gold', tor(0.1 - i * 0.012, 0.005, PI, 4, 12), s * 0.02, 0.02 - i * 0.045, 0, PI / 2, 0, s > 0 ? -0.4 : 0.4 + PI, 1.05, 1.1, 1);
  }
  // ── champion regalia (Sir Brightbane only) ──
  B.j('champCrown', 'head', 0, 0, 0);
  B.add('champCrown', 'gold', cyl(0.142, 0.146, 0.04, 20, true), 0, 0.255, 0, 0, 0, 0, 1, 1, 1.06);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU;
    B.add('champCrown', 'gold', cone(0.02, i % 2 ? 0.08 : 0.15, 4), Math.sin(a) * 0.15, 0.31 + (i % 2 ? 0 : 0.03), Math.cos(a) * 0.158, Math.cos(a) * 0.3, 0, -Math.sin(a) * 0.3);
  }
  B.add('champCrown', 'halo', sph(0.02, 6, 5), 0, 0.258, 0.156);
  for (const s of SIDES) {
    B.add('champCrown', 'gold', ext([0, 0, -0.04, 0.14, 0, 0.3, 0.05, 0.18, 0.1, 0.2, 0.07, 0.05], 0.008, 0.002), s * 0.146, 0.16, -0.005, -0.3, s * PI / 2, 0, 1.5);
  }
  B.j('champHalo', 'head', 0, 0.2, -0.13);
  B.add('champHalo', 'halo', tor(0.25, 0.012, TAU, 30, 5));
  B.add('champHalo', 'halo', tor(0.2, 0.006, TAU, 26, 4));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    B.add('champHalo', 'halo', cone(0.012, i % 2 ? 0.07 : 0.13, 4), Math.sin(a) * (0.27 + (i % 2 ? 0.03 : 0.06)), Math.cos(a) * (0.27 + (i % 2 ? 0.03 : 0.06)), 0, 0, 0, -a);
  }
  B.j('champBlade', 'wpnR', 0, 0, 0);
  B.add('champBlade', 'halo', rbox(0.04, 0.64, 0.03, 0.004), 0, 0.47, 0, 0, -PI / 2, 0);
  for (let i = 0; i < 5; i++) B.add('champBlade', 'halo', rbox(0.03, 0.012, 0.03), 0, 0.22 + i * 0.12, 0, 0, PI / 4, 0);
  for (const s of SIDES) {
    const j = 'champFin' + sn(s);
    B.j(j, 'arm' + sn(s), 0, 0, 0);
    B.add(j, 'gold', ext([-0.02, 0, 0.05, 0.04, 0.03, 0.2, 0.11, 0.1, 0.16, 0.16, 0.13, 0.02, 0.08, -0.03], 0.012, 0.003), s * 0.03, 0.09, -0.006, 0, s > 0 ? 0 : PI, 0);
  }

  // Gilt winged temple guards with overlapping steel feathers.
  for (const s of SIDES) {
    B.add('head', 'gold', cyl(0.049, 0.049, 0.038, 12), s * 0.14, 0.191, 0.01, 0, 0, PI / 2);
    for (let i = 0; i < 4; i++) {
      const len = 0.24 - i * 0.032;
      B.add('head', i === 0 ? 'gold' : 'steel', ext([-0.018, 0, -0.026, len * 0.5, 0, len, 0.021, len * 0.3, 0.013, 0], 0.018, 0.004),
        s * 0.147, 0.19, -i * 0.016, -0.32 - i * 0.22, 0, -s * (0.44 + i * 0.18));
    }
  }

  // Fine gilt piping inside the shield rim follows the original kite shape.
  for (const side of SIDES) {
    B.add('foreL', 'gold', tube([0.105, -0.14, 0.298, 0.105, -0.14 + side * 0.178, 0.267,
      0.105, -0.14 + side * 0.157, 0.02, 0.105, -0.14 + side * 0.097, -0.143,
      0.105, -0.14, -0.316], 0.005, 20, 5));
  }
  B.add('altDevA', 'gold', tor(0.052, 0.006, TAU, 20, 5), 0.12, -0.14, 0.13, 0, PI / 2);

  {
    // Winged crossguard and an eight-ray reliquary on Brightbane's halo.
    for(const s of SIDES) {
      B.add('wpnR','gold',ext([0,.069,.119,.081,.228,.166,.115,.14,0,.128],.02,.003),0,0,0,0,-PI/2,0,s,1,1);
      B.add('wpnR','steel',ext([0,.121,.072,.172,.026,.351],.012),0,0,0,0,-PI/2,0,s,1,1);
      for(let i=0;i<3;i++){
        const k='arm'+sn(s);
        B.add(k,'blue',ext([-.072,.018,.08,.042,.108,-.069,0,-.164,-.102,-.052],.022),s*.052,.021-i*.047,.103-i*.007,0,s*.43,0);
        B.add(k,'gold',rod(s*.062,-.13-i*.047,.113,s*.136,-.028-i*.047,.08,.009,6));
      }
    }
    for(let i=0;i<8;i++){
      const a=i*PI/4;
      B.add('champHalo','gold',cone(.047,.209,5),.382*Math.sin(a),.382*Math.cos(a),0,0,0,-a,1,1,.44);
      B.add('champHalo','halo',new THREE.OctahedronGeometry(.037),.318*Math.sin(a),.318*Math.cos(a),.019);
    }
    B.add('champBlade','halo',cyl(.01,.016,.781,6),.022,.553,0);
  }
  return B.finish(baseStyle({
    height: 1.72, ring: 0.62, hipY: 0.78, legU: 0.36, hunch: 0, stride: 0.42, swing: 0.3, bob: 0.03,
    cadence: 4.8, maxRate: 11, lean: 0.05, lieY: 0.2, attack: 'chop',
    stance: (P) => {
      P.r('armR', -0.2, 0, -0.16); P.r('foreR', -0.5); P.r('wpnR', 1.15, 0, 0);
      P.r('armL', -0.2, -0.55, 0.14); P.r('foreL', -1.3);
    },
  }));
}

// ── Hero Archer ──────────────────────────────────────────────────────
function buildArcher(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x3a6e3c, 0x8a4a22, 0x4a6078, 0x6a3a6a, 0x9a8428, 0x5a5a5a]); // cloak
  B.accent(2, [0x6a3c1c, 0xc8a050, 0x1e1612, 0xa0401a, 0x9a9a9a]); // hair
  B.accent(3, [0xdcaa80, 0xb8805a, 0x8a5a3a, 0xf0c8a8]); // skin
  B.mat('cloak', { accent: 1, color: 0x3a6e3c, double: true });
  B.mat('cloakD', { accent: 1, color: 0x234a2a, double: true });
  B.mat('leather', { color: 0x8a5c32 });
  B.mat('leatherD', { color: 0x4a3020 });
  B.mat('skin', { accent: 3, color: 0xdcaa80 });
  B.mat('cloth', { color: 0x4e4a38 });
  B.mat('wood', { color: 0x9a6228 });
  B.mat('string', { color: 0xf0e8d0 });
  B.mat('fletch', { color: 0xd0402c });
  B.mat('hair', { accent: 2, color: 0x6a3c1c });
  B.mat('steel', { color: 0xc8ccd4, metal: 0.85, rough: 0.32 });

  skel(B, { hipY: 0.76, hipW: 0.09, legU: 0.36, torsoY: 0.03, shY: 0.42, shW: 0.195, neckY: 0.49, armU: 0.27, armF: 0.25 });

  B.add('hips', 'cloth', sph(0.14, 12, 8), 0, -0.01, 0, 0, 0, 0, 1.08, 0.85, 0.88);
  B.add('hips', 'leather', hem(lathe([0.2, -0.2, 0.175, -0.02, 0.15, 0.07], 18), 0.07, 6), 0, 0, 0, 0, 0, 0, 1, 1, 0.8);
  B.add('hips', 'leatherD', tor(0.165, 0.022, TAU, 18, 6), 0, 0.055, 0, PI / 2, 0, 0, 1, 0.8, 1);
  B.add('hips', 'steel', rbox(0.05, 0.05, 0.02), 0, 0.055, 0.135);
  B.add('hips', 'leatherD', rbox(0.09, 0.1, 0.05), -0.15, -0.02, 0.06, 0, -0.5, 0);
  B.add('hips', 'leather', rbox(0.095, 0.045, 0.055), -0.152, 0.01, 0.062, 0, -0.5, 0);

  // jerkin, strap, shoulder cape
  B.add('torso', 'leather', lathe([0.145, 0, 0.15, 0.12, 0.172, 0.3, 0.178, 0.38, 0.14, 0.45, 0.07, 0.49, 0.02, 0.5], 18), 0, 0, 0, 0, 0, 0, 1, 1, 0.76);
  B.add('torso', 'leatherD', tor(0.165, 0.016, TAU, 20, 5), 0, 0.24, 0, PI / 2 - 0.1, 0.85, 0, 1, 0.8, 1);
  B.add('torso', 'steel', sph(0.02, 6, 5), 0.03, 0.27, 0.132);
  for (let i = 0; i < 3; i++) B.add('torso', 'leatherD', cap(0.007, 0.05, 4), 0, 0.12 + i * 0.07, 0.117 + i * 0.008, 0, 0, PI / 2);
  B.add('torso', 'cloak', hem(lathe([0.275, 0.28, 0.24, 0.38, 0.15, 0.47, 0.075, 0.54], 20), 0.06, 7), 0, 0, 0, 0, 0, 0, 1, 1, 0.82);
  B.add('torso', 'steel', sph(0.024, 8, 6), 0, 0.47, 0.125, 0, 0, 0, 1, 1, 0.6);
  // long cloak down the back
  B.j('cloak', 'torso', 0, 0.46, -0.03, 0.06, 0, 0);
  B.add('cloak', 'cloakD', hem(lathe([0.33, -0.95, 0.3, -0.6, 0.24, -0.25, 0.16, 0.0], 16, PI - 1.2, 2.4), 0.08, 8), 0, 0, 0, 0, 0, 0, 1, 1, 0.75);
  // quiver + arrows
  {
    const qx = -0.07, qy = 0.27, qz = -0.2, tilt = 0.42;
    B.add('torso', 'leatherD', cyl(0.055, 0.045, 0.42, 10), qx, qy, qz, 0.12, 0, tilt);
    B.add('torso', 'leather', tor(0.056, 0.01, TAU, 10, 4), qx - Math.sin(tilt) * 0.19, qy + Math.cos(tilt) * 0.19, qz + 0.02, PI / 2 + 0.12, tilt, 0);
    B.add('torso', 'leather', tor(0.05, 0.01, TAU, 10, 4), qx + Math.sin(tilt) * 0.1, qy - Math.cos(tilt) * 0.1, qz - 0.01, PI / 2 + 0.12, tilt, 0);
    for (let i = 0; i < 5; i++) {
      const ox = (i % 3 - 1) * 0.022;
      const oz = (i > 2 ? 0.02 : -0.012) + 0.02;
      const d = 0.27 + (i % 2) * 0.04;
      const ax = qx - Math.sin(tilt) * d + ox;
      const ay = qy + Math.cos(tilt) * d;
      B.add('torso', 'wood', cyl(0.006, 0.006, 0.14, 5), ax, ay - 0.03, qz + oz, 0.12, 0, tilt);
      B.add('torso', i % 2 ? 'string' : 'fletch', cone(0.02, 0.09, 4), ax - Math.sin(tilt) * 0.03, ay + 0.02, qz + oz + 0.006, PI + 0.12, 0, tilt, 1, 1, 0.3);
    }
  }

  // head + hood
  B.add('head', 'skin', cap(0.042, 0.05, 8), 0, 0.02, 0);
  B.add('head', 'skin', sph(0.097, 16, 12), 0, 0.14, 0.015, 0, 0, 0, 0.92, 1.06, 0.96);
  B.add('head', 'skin', cone(0.016, 0.045, 5), 0, 0.13, 0.108, PI / 2 - 0.2, 0, 0);
  B.add('head', 'hair', sph(0.09, 10, 6), 0, 0.185, 0.03, 0.4, 0, 0, 0.95, 0.5, 0.95);
  B.add('head', 'leatherD', sph(0.02, 6, 4), 0, 0.09, 0.094, 0, 0, 0, 1.3, 0.25, 0.5);
  for (const s of SIDES) {
    B.add('head', 'string', sph(0.017, 8, 6), s * 0.036, 0.15, 0.092, 0, 0, 0, 1.3, 0.8, 0.5);
    B.add('head', 'dark', sph(0.0095, 6, 5), s * 0.036, 0.15, 0.1);
    B.add('head', 'hair', cap(0.008, 0.04, 4), s * 0.036, 0.173, 0.096, 0, 0, PI / 2 - s * 0.15);
  }
  const open = 1.85;
  B.add('head', 'cloak', new THREE.SphereGeometry(0.128, 18, 12, PI / 2 + open / 2, TAU - open), 0, 0.15, -0.005, 0.18, 0, 0, 1, 1.1, 1.12);
  B.add('head', 'cloakD', tor(0.105, 0.017, TAU, 18, 5), 0, 0.155, 0.078, 0.18, 0, 0, 1, 1.18, 1);
  B.add('head', 'cloak', cone(0.08, 0.24, 8), 0, 0.24, -0.14, -1.45, 0, 0, 1, 1, 0.7);

  // arms
  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'cloakD', sph(0.062, 10, 8));
    B.add(a, 'cloakD', limb(0.052, 0.044, 0.27, 1.05));
    B.add(f, 'cloakD', limb(0.044, 0.036, 0.25));
    B.add(f, 'leather', cyl(0.045, 0.041, 0.15, 10), 0, -0.15, 0);
    B.add(f, 'leatherD', tor(0.045, 0.007, TAU, 10, 4), 0, -0.09, 0, PI / 2, 0, 0);
    B.add(f, 'leatherD', tor(0.042, 0.007, TAU, 10, 4), 0, -0.2, 0, PI / 2, 0, 0);
    hand(B, f, s > 0 ? 'leatherD' : 'skin', -0.282, 0.036, s);
  }
  // longbow in the LEFT hand. Bow stave along Y, belly toward +Z, string on the -Z side.
  B.j('wpnL', 'foreL', 0, -0.285, 0.03);
  B.add('wpnL', 'wood', tube([0, -0.66, -0.2, 0, -0.56, -0.17, 0, -0.3, -0.05, 0, 0, 0, 0, 0.3, -0.05, 0, 0.56, -0.17, 0, 0.66, -0.2], 0.016, 28, 7));
  B.add('wpnL', 'leatherD', cyl(0.023, 0.023, 0.14, 8), 0, 0, 0);
  B.add('wpnL', 'steel', sph(0.02, 6, 5), 0, 0.66, -0.2);
  B.add('wpnL', 'steel', sph(0.02, 6, 5), 0, -0.66, -0.2);
  B.j('string', 'wpnL', 0, 0, -0.2);
  B.add('string', 'string', rod(0, 0.66, 0, 0, 0, -1, 0.004, 4));
  B.add('string', 'string', rod(0, -0.66, 0, 0, 0, -1, 0.004, 4));
  B.j('arrow', 'wpnL', 0.012, 0.0, 0);
  B.add('arrow', 'wood', cyl(0.007, 0.007, 0.78, 5), 0, 0, -0.11, PI / 2, 0, 0);
  B.add('arrow', 'steel', cone(0.018, 0.07, 6), 0, 0, 0.31, PI / 2, 0, 0);
  for (let i = 0; i < 3; i++) B.add('arrow', 'fletch', ext([0, 0, 0.1, 0, 0.12, 0.03, 0.03, 0.03], 0.003), 0, 0, -0.38, 0, -PI / 2, 0, 1, 1, 1);

  // legs
  for (const s of SIDES) {
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'cloth', limb(0.078, 0.06, 0.36, 1.08));
    B.add(sh, 'leatherD', limb(0.062, 0.05, 0.32, 1.1));
    B.add(sh, 'leather', lathe([0.064, -0.07, 0.074, -0.01, 0.066, 0.02], 10));
    B.add(sh, 'leather', sph(0.045, 8, 6), 0, 0, 0.03, 0, 0, 0, 1, 1.1, 0.8);
    B.add(sh, 'leatherD', sph(0.058, 12, 8), 0, -0.345, 0.05, 0, 0, 0, 1, 0.62, 1.95);
  }

  // ── detail pass: hood feather, layered mantle, scarf, shoulder guard, dagger, bow wraps ──
  B.mat('gold', { color: 0xd8a83a, metal: 0.8, rough: 0.36 });
  B.mat('cloakL', { accent: 1, color: 0x5c9650, double: true });
  {
    const fs = [0, 0, 0.026, 0.06, 0.022, 0.17, 0, 0.22, -0.022, 0.17, -0.026, 0.06];
    B.add('head', 'fletch', ext(fs, 0.004), -0.112, 0.19, -0.03, -0.85, PI / 2, 0, 0.85);
    const q = cap(0.004, 0.22, 4);
    q.translate(0, 0.1, 0);
    B.add('head', 'string', q, -0.116, 0.19, -0.03, -0.85, PI / 2, 0, 0.85);
  }
  B.add('torso', 'cloakL', hem(lathe([0.28, 0.2, 0.236, 0.34, 0.15, 0.45], 20), 0.075, 9), 0, 0, 0, 0, 0.2, 0, 1, 1, 0.82);
  B.add('torso', 'gold', cone(0.032, 0.085, 4), 0, 0.455, 0.135, -0.2, 0, 0.5, 1, 1, 0.3);
  B.add('head', 'cloakL', tor(0.07, 0.03, TAU, 14, 6), 0, 0.03, 0.012, PI / 2 + 0.15, 0, 0, 1, 0.9, 1);
  // leather guard on the draw shoulder
  B.add('armR', 'leather', shell(0.076, 0, TAU, 0, PI * 0.5, 12, 5), -0.01, 0.015, 0, 0, 0, 0.4, 1.12, 1, 1.12);
  B.add('armR', 'leatherD', tor(0.078, 0.009, TAU, 14, 4), -0.012, 0.01, 0, PI / 2, 0.4, 0, 1.12, 1.12, 1);
  for (const dz of [-0.045, 0, 0.045]) B.add('armR', 'steel', sph(0.011, 5, 4), -0.062 + Math.abs(dz) * 0.3, 0.062, dz);
  // bracer lacing on the bow arm
  for (let i = 0; i < 3; i++) B.add('foreL', 'string', tor(0.046, 0.004, TAU, 10, 3), 0, -0.115 - i * 0.035, 0, PI / 2, 0, 0);
  // bow: limb wraps and gilded nocks
  for (const sy of [1, -1]) {
    B.add('wpnL', 'leather', cyl(0.021, 0.021, 0.05, 7), 0, sy * 0.3, -0.05, sy * 0.35, 0, 0);
    B.add('wpnL', 'gold', cyl(0.02, 0.014, 0.05, 7), 0, sy * 0.625, -0.188, -sy * 0.3 + (sy < 0 ? PI : 0), 0, 0);
  }
  // hunting dagger on the left hip
  B.add('hips', 'leatherD', cone(0.022, 0.2, 6), 0.165, -0.1, 0.03, PI + 0.15, 0, 0.18);
  B.add('hips', 'steel', rbox(0.06, 0.013, 0.02), 0.148, 0.004, 0.045, 0.15, 0, 0.18);
  B.add('hips', 'leather', cyl(0.013, 0.013, 0.07, 6), 0.141, 0.045, 0.051, 0.15, 0, 0.18);
  B.add('hips', 'steel', sph(0.017, 6, 5), 0.134, 0.085, 0.057);
  // boot straps and toe caps
  for (const s of SIDES) {
    const sh = 'shin' + sn(s);
    B.add(sh, 'leather', tor(0.055, 0.008, TAU, 10, 4), 0, -0.2, 0, PI / 2, 0, 0);
    B.add(sh, 'steel', rbox(0.022, 0.022, 0.01), 0, -0.2, 0.055);
    B.add(sh, 'leatherD', sph(0.046, 8, 6), 0, -0.348, 0.112, 0, 0, 0, 1, 0.62, 1);
  }

  // ── third pass: mask / war paint, braid, falcon, hunting horn, rope, throwing knives ──
  B.mat('feather', { color: 0x6a4a2e, look: 'hair' });
  B.j('altFaceA', 'head', 0, 0, 0);
  // cloth half-mask
  B.j('altFaceB', 'head', 0, 0, 0);
  B.add('altFaceB', 'cloakD', sph(0.086, 12, 8), 0, 0.098, 0.04, 0.1, 0, 0, 0.98, 0.52, 1.0);
  B.add('altFaceB', 'cloakD', cone(0.02, 0.05, 5), 0, 0.128, 0.11, PI / 2 - 0.2, 0, 0);
  // red war paint on the cheeks and brow
  B.j('altFaceC', 'head', 0, 0, 0);
  for (const s of SIDES) {
    B.add('altFaceC', 'fletch', rbox(0.04, 0.009, 0.006), s * 0.058, 0.122, 0.079, 0, s * 0.6, s * 0.25);
    B.add('altFaceC', 'fletch', rbox(0.034, 0.008, 0.006), s * 0.06, 0.106, 0.075, 0, s * 0.6, s * 0.25);
  }
  B.add('altFaceC', 'fletch', rbox(0.01, 0.04, 0.006), 0, 0.18, 0.105, -0.3, 0, 0);
  // long braid over the shoulder
  for (let i = 0; i < 6; i++) B.add('head', 'hair', sph(0.02 - i * 0.0015, 6, 5), 0.075 - i * 0.004, 0.05 - i * 0.03, 0.07 + Math.sin(i * 0.5) * 0.012, 0, 0, 0, 1, 1.15, 1);
  B.add('head', 'fletch', tor(0.014, 0.005, TAU, 6, 3), 0.053, -0.125, 0.076, PI / 2, 0, 0);
  // falcon on the shoulder (rare)
  B.j('rareFalcon', 'torso', 0.2, 0.47, 0.0);
  B.add('rareFalcon', 'feather', sph(0.05, 10, 8), 0, 0.055, 0, -0.5, 0, 0, 0.8, 0.9, 1.4);
  B.add('rareFalcon', 'string', sph(0.036, 8, 6), 0, 0.045, 0.03, -0.5, 0, 0, 0.8, 0.9, 1);
  B.add('rareFalcon', 'feather', sph(0.03, 8, 6), 0, 0.118, 0.04);
  B.add('rareFalcon', 'gold', cone(0.011, 0.035, 5), 0, 0.108, 0.075, PI / 2 + 0.7, 0, 0);
  B.add('rareFalcon', 'feather', cone(0.03, 0.12, 5), 0, 0.0, -0.085, -PI / 2 - 0.9, 0, 0, 1, 1, 0.3);
  for (const s of SIDES) {
    B.add('rareFalcon', 'dark', sph(0.007, 4, 3), s * 0.019, 0.125, 0.06);
    B.add('rareFalcon', 'feather', sph(0.046, 8, 6), s * 0.037, 0.05, -0.02, -0.55, 0, 0, 0.3, 0.8, 1.5);
    B.add('rareFalcon', 'gold', cyl(0.004, 0.004, 0.03, 4), s * 0.015, 0.0, 0.01);
  }
  // hunting horn, rope coil, thigh knives
  B.add('hips', 'string', tube([-0.02, -0.02, -0.17, -0.1, -0.08, -0.16, -0.17, -0.04, -0.1], 0.02, 10, 6));
  B.add('hips', 'gold', tor(0.026, 0.007, TAU, 8, 4), -0.185, -0.03, -0.085, 0, 0.9, 0.5);
  B.add('hips', 'gold', tor(0.02, 0.006, TAU, 8, 4), -0.03, -0.025, -0.172, 0, PI / 2, 0);
  B.add('hips', 'leatherD', tor(0.05, 0.014, TAU, 10, 5), 0.1, -0.06, -0.14, 0.2, 0.5, 0);
  B.add('hips', 'leatherD', tor(0.044, 0.014, TAU, 10, 5), 0.11, -0.065, -0.15, 0.2, 0.5, 0);
  B.add('legR', 'leatherD', tor(0.078, 0.009, TAU, 12, 4), 0, -0.1, 0, PI / 2, 0, 0);
  B.add('legR', 'leatherD', tor(0.074, 0.009, TAU, 12, 4), 0, -0.17, 0, PI / 2, 0, 0);
  for (const dz of [-0.02, 0.025]) {
    B.add('legR', 'steel', cone(0.012, 0.075, 4), -0.08, -0.155, dz, PI, 0, 0, 0.4, 1, 1);
    B.add('legR', 'leatherD', cyl(0.008, 0.008, 0.04, 5), -0.08, -0.095, dz);
  }

  // Two-tone fletching pinned to a bronze clasp on the cowl.
  B.add('head', 'gold', cyl(0.032, 0.032, 0.024, 10), 0.122, 0.19, 0.034, 0, 0, PI / 2);
  for (let i = 0; i < 3; i++) {
    const a = -0.47 - i * 0.34;
    B.add('head', i === 1 ? 'cloakL' : 'fletch', ext([-0.006, 0, -0.029, 0.13, 0, 0.234, 0.026, 0.11, 0.01, 0], 0.006),
      0.127, 0.19, 0.034, a, -0.82, -0.18);
    B.add('head', 'cloth', cyl(0.002, 0.004, 0.21, 5), 0.141, 0.19 + 0.105 * Math.cos(a), 0.034 + 0.105 * Math.sin(a), a, 0, -0.14);
  }

  // Scalloped running stitch along the lower edge of the green mantle.
  for (let i = -13; i <= 13; i++) {
    const a = 0.095 * i;
    B.add('torso', 'cloth', rod(0.274 * Math.sin(a), 0.23, 0.225 * Math.cos(a),
      0.271 * Math.sin(a + 0.055), 0.24, 0.223 * Math.cos(a + 0.055), 0.004, 4));
  }
  for (let i = 0; i < 7; i++) B.add('wpnL', 'string', tor(0.024, 0.003, TAU, 10, 4), 0, -0.055 + 0.018 * i, 0, 1.66);

  {
    // Recurved horn bow, split limbs and a green, gilt-edged hood.
    for(const s of SIDES) {
      B.add('wpnL','gold',tube([0,.083*s,0,0,.32*s,.038,0,.52*s,-.086,0,.648*s,-.19],.012,11,5));
      B.add('wpnL','wood',ext([-.168,.555,-.19,.661,-.108,.759,-.123,.68,-.079,.586],.018,.003),0,0,0,0,-PI/2,0,1,s,1);
      B.add('wpnL','gold',rod(0,.39*s,-.092,0,.39*s,.011,.009,5));
      B.add('altFaceA','gold',tube([s*.087,.078,.086,s*.101,.18,.061,s*.042,.241,.084],.007,8,4));
      for(let i=0;i<3;i++)
        B.add('arm'+sn(s),'cloakL',ext([0,.026,.083,-.041,.03,-.202,-.044,-.074],.012),
          s*(.023+i*.037),.065-i*.018,.065-i*.016,0,0,s*(.15+.183*i));
    }
  }
  return B.finish(baseStyle({
    height: 1.58, ring: 0.52, hipY: 0.76, legU: 0.36, hunch: 0, stride: 0.5, swing: 0.4, bob: 0.03,
    cadence: 4.9, maxRate: 12, lean: 0.07, lieY: 0.15, attack: 'bow', atkDur: 0.6,
    stance: (P) => {
      P.r('armL', -0.12, 0, 0.16); P.r('foreL', -0.3); P.r('wpnL', 0.55, 0, 0);
      P.r('armR', -0.08, 0, -0.1); P.r('foreR', -0.3);
    },
  }));
}

// ── Nightleech: gaunt high-collared drinker ──────────────────────────
function buildNightleech(): Blueprint {
  const B = new Builder();
  B.accent(1, [0xa01836, 0x5a1a8a, 0x146a44, 0x1a3a9a, 0x9a7418, 0x8a8a94]); // lining and waistcoat
  B.accent(2, [0x120a0e, 0xdcd8d4, 0x6a6a72, 0x5a0a12]); // hair
  B.eyes = [[0xff8080, 0xff1828], [0xffd080, 0xffa010], [0xe0b0ff, 0xb030ff], [0xffffff, 0xc0d0ff]];
  B.mat('pale', { color: 0xe0d2cc, look: 'plain' });
  B.mat('paleD', { color: 0x94797a });
  B.mat('cloak', { color: 0x2c0a18, double: true });
  B.mat('lining', { accent: 1, color: 0xa01836, double: true });
  B.mat('coat', { color: 0x221828 });
  B.mat('vest', { accent: 1, color: 0x74142c });
  B.mat('leather', { color: 0x1c1216 });
  B.mat('hair', { accent: 2, color: 0x120a0e });
  B.mat('lace', { color: 0xece6de });
  B.mat('claw', { color: 0xe8ded0 });
  B.mat('silver', { color: 0xc8ccd8, metal: 0.85, rough: 0.3 });
  B.mat('gem', { color: 0xff3040, emissive: 0xc01020, ei: 2.6, noShadow: true });
  B.mat('eye', { color: 0xff8080, emissive: 0xff1828, ei: 4.0, noShadow: true });

  skel(B, { hipY: 0.68, hipW: 0.09, legU: 0.33, torsoY: 0.03, lean: 0.16, shY: 0.42, shW: 0.2, neckY: 0.48, headLean: -0.1, armU: 0.3, armF: 0.3 });

  // hips: belt, buckle, split coat tails
  B.add('hips', 'coat', sph(0.115, 14, 10), 0, 0.02, 0, 0, 0, 0, 1.05, 0.85, 0.85);
  B.add('hips', 'leather', tor(0.115, 0.016, TAU, 18, 5), 0, 0.08, 0, PI / 2, 0, 0, 1, 0.8, 1);
  B.add('hips', 'silver', rbox(0.055, 0.048, 0.02), 0, 0.08, 0.098);
  B.add('hips', 'gem', sph(0.012, 6, 5), 0, 0.08, 0.111);
  B.add('hips', 'coat', lathe([0.2, -0.47, 0.17, -0.2, 0.126, 0.06], 6, PI - 0.98, 0.92), 0, 0, 0, 0, 0, 0, 1, 1, 0.85);
  B.add('hips', 'coat', lathe([0.2, -0.47, 0.17, -0.2, 0.126, 0.06], 6, PI + 0.06, 0.92), 0, 0, 0, 0, 0, 0, 1, 1, 0.85);

  // frock coat, waistcoat, lapels, lace jabot
  const cp = [0.001, 0, 0.115, 0.02, 0.12, 0.16, 0.168, 0.34, 0.178, 0.42, 0.1, 0.48, 0.001, 0.5];
  B.add('torso', 'coat', lathe(cp, 16), 0, 0, 0, 0, 0, 0, 1, 1, 0.78);
  B.add('torso', 'vest', lathe([0.119, 0.02, 0.124, 0.16, 0.172, 0.34, 0.181, 0.4], 6, -0.42, 0.84), 0, 0, 0.002, 0, 0, 0, 1, 1, 0.78);
  for (const [y, z] of [[0.1, 0.098], [0.17, 0.106], [0.24, 0.12], [0.31, 0.134]]) B.add('torso', 'silver', sph(0.013, 6, 5), 0, y, z);
  for (const s of SIDES) {
    B.add('torso', 'cloak', ext([0, 0, 0.085, 0.17, 0.03, 0.22, -0.012, 0.09], 0.012, 0.003), s * 0.035, 0.235, 0.128, -0.3, s * 0.35, 0, s, 1, 1);
  }
  B.add('torso', 'lace', sph(0.04, 8, 6), 0, 0.44, 0.112, 0, 0, 0, 1.3, 0.8, 0.5);
  B.add('torso', 'lace', sph(0.046, 8, 6), 0, 0.4, 0.124, 0, 0, 0, 1.3, 0.8, 0.5);
  B.add('torso', 'lace', sph(0.04, 8, 6), 0, 0.36, 0.132, 0, 0, 0, 1.2, 0.8, 0.5);
  B.add('torso', 'silver', sph(0.022, 8, 6), 0, 0.445, 0.132, 0, 0, 0, 1, 1, 0.6);
  B.add('torso', 'gem', sph(0.015, 8, 6), 0, 0.445, 0.142);
  // towering collar
  B.add('torso', 'cloak', lathe([0.105, 0.4, 0.17, 0.55, 0.25, 0.76], 14, PI - 1.45, 2.9), 0, 0, 0, 0, 0, 0, 1, 1, 0.82);
  B.add('torso', 'lining', lathe([0.1, 0.41, 0.163, 0.55, 0.24, 0.745], 14, PI - 1.35, 2.7), 0, 0, 0, 0, 0, 0, 1, 1, 0.82);
  // long scalloped cape on its own joint so it sways
  B.j('cloak', 'torso', 0, 0.46, -0.03, 0.04, 0, 0);
  B.add('cloak', 'cloak', hem(lathe([0.42, -1.16, 0.34, -0.88, 0.225, -0.46, 0.215, -0.1, 0.12, 0.02], 24, PI * 0.4, PI * 1.2), 0.12, 11), 0, 0, 0.01);
  B.add('cloak', 'lining', hem(lathe([0.41, -1.14, 0.33, -0.88, 0.215, -0.46, 0.205, -0.1, 0.11, 0.01], 24, PI * 0.42, PI * 1.16), 0.12, 11), 0, 0, 0.015);
  B.add('cloak', 'lining', lathe([0.352, -0.9, 0.34, -0.86], 24, PI * 0.4, PI * 1.2), 0, 0, 0.01);
  B.add('cloak', 'silver', lathe([0.338, -0.845, 0.335, -0.835], 24, PI * 0.4, PI * 1.2), 0, 0, 0.01);
  B.add('cloak', 'silver', sph(0.03, 8, 6), 0, -0.02, -0.125, 0, 0, 0, 1.6, 1, 0.5);
  B.add('cloak', 'gem', sph(0.014, 6, 5), 0, -0.02, -0.142);

  // head: gaunt, long-eared, slicked hair
  B.add('head', 'pale', sph(0.105, 18, 14), 0, 0.13, 0, 0, 0, 0, 0.9, 1.18, 0.98);
  B.add('head', 'pale', cone(0.06, 0.1, 8), 0, 0.045, 0.035, PI - 0.25, 0, 0, 1, 1, 0.8);
  B.add('head', 'pale', cap(0.014, 0.075, 5), 0, 0.172, 0.086, 0, 0, PI / 2);
  B.j('altHairA', 'head', 0, 0, 0);
  B.add('altHairA', 'hair', shell(0.118, 0, TAU, 0, PI * 0.38, 18, 8), 0, 0.155, -0.012, -0.3, 0, 0, 0.95, 1.1, 1.05);
  B.add('altHairA', 'hair', sph(0.095, 12, 8), 0, 0.15, -0.05, 0, 0, 0, 0.95, 1.12, 0.9);
  B.add('altHairA', 'hair', cone(0.03, 0.09, 4), 0, 0.215, 0.09, PI - 0.6, 0, 0, 1, 1, 0.5); // widow's peak
  B.add('head', 'paleD', cone(0.018, 0.065, 5), 0, 0.112, 0.112, 1.9, 0, 0);
  B.add('head', 'dark', rbox(0.06, 0.014, 0.01), 0, 0.06, 0.092);
  for (const s of SIDES) {
    B.add('head', 'dark', sph(0.03, 8, 6), s * 0.038, 0.14, 0.082, 0, 0, 0, 1.2, 0.8, 0.5);
    B.add('head', 'eye', sph(0.014, 8, 6), s * 0.038, 0.14, 0.097);
    B.add('head', 'hair', cap(0.008, 0.05, 4), s * 0.042, 0.176, 0.098, 0, 0, PI / 2 + s * 0.4);
    B.add('head', 'paleD', sph(0.03, 8, 6), s * 0.058, 0.085, 0.058, 0, 0, 0, 0.5, 1.3, 0.8);
    B.add('head', 'pale', cone(0.024, 0.13, 6), s * 0.128, 0.16, -0.012, -0.3, 0, -s * 1.15, 1, 1, 0.45);
    B.add('head', 'claw', cone(0.009, 0.048, 5), s * 0.019, 0.036, 0.096, PI, 0, 0);
  }

  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'coat', sph(0.06, 10, 8));
    B.add(a, 'cloak', cone(0.058, 0.17, 6), s * 0.045, 0.045, 0, 0, 0, -s * 1.15, 1, 1, 0.85); // pointed epaulette
    B.add(a, 'silver', sph(0.016, 6, 5), s * 0.02, 0.06, 0.04);
    B.add(a, 'coat', limb(0.046, 0.036, 0.3, 1, 8));
    B.add(f, 'coat', limb(0.036, 0.03, 0.2, 1.1, 8));
    B.add(f, 'cloak', cone(0.072, 0.17, 10), 0, -0.14, 0);
    B.add(f, 'silver', tor(0.068, 0.006, TAU, 12, 4), 0, -0.218, 0, PI / 2, 0, 0);
    B.add(f, 'lace', cyl(0.04, 0.056, 0.03, 10), 0, -0.238, 0);
    B.add(f, 'pale', limb(0.02, 0.016, 0.12, 1, 6), 0, -0.19, 0);
    hand(B, f, 'pale', -0.31, 0.034, s, 'claw', 0.075);
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'coat', limb(0.056, 0.04, 0.33, 1, 9));
    B.add(sh, 'leather', limb(0.044, 0.03, 0.31, 1.1, 9));
    B.add(sh, 'leather', lathe([0.05, -0.07, 0.064, 0.0, 0.056, 0.02], 10));
    B.add(sh, 'silver', rbox(0.03, 0.03, 0.012), 0, -0.03, 0.055);
    foot(B, sh, 'leather', -0.33, 0.045);
    B.add(sh, 'leather', cone(0.026, 0.08, 6), 0, -0.338, 0.15, PI / 2, 0, 0, 1, 1, 0.7);
  }

  // two familiars circling overhead (driven by the orb/halo animation hooks)
  B.j('orb', 'torso', 0, 0.74, 0);
  B.j('halo', 'orb', 0, 0, 0);
  for (const [bx, by, ry] of [[0.36, 0.06, 0], [-0.3, -0.04, PI]] as const) {
    const wing = (side: number): THREE.BufferGeometry => {
      const g = ext([0, 0.02, 0.1, 0.045, 0.085, -0.005, 0.058, 0.012, 0.035, -0.02, 0, -0.02], 0.003);
      g.rotateX(-PI / 2);
      g.rotateZ(0.35);
      if (side < 0) { g.scale(-1, 1, 1); flipWinding(g); }
      g.rotateY(ry);
      return g;
    };
    B.add('halo', 'dark', sph(0.022, 6, 5), bx, by, 0, 0, ry, 0, 1, 0.9, 1.5);
    B.add('halo', 'cloak', wing(1), bx, by, 0);
    B.add('halo', 'cloak', wing(-1), bx, by, 0);
    B.add('halo', 'eye', sph(0.006, 4, 3), bx + 0.009, by + 0.006, ry ? 0.03 : -0.03);
    B.add('halo', 'eye', sph(0.006, 4, 3), bx - 0.009, by + 0.006, ry ? 0.03 : -0.03);
  }

  // ── third pass: other hair, rapier, monocle, watch chain, signet rings, shoulder claws ──
  // long straight hair down the back
  B.j('altHairB', 'head', 0, 0, 0);
  B.add('altHairB', 'hair', shell(0.118, 0, TAU, 0, PI * 0.42, 18, 8), 0, 0.155, -0.012, -0.25, 0, 0, 0.97, 1.1, 1.05);
  B.add('altHairB', 'hair', cap(0.06, 0.3, 8), 0, -0.02, -0.085, 0.12, 0, 0, 1.55, 1, 0.5);
  B.add('altHairB', 'hair', cone(0.03, 0.09, 4), 0, 0.215, 0.09, PI - 0.6, 0, 0, 1, 1, 0.5);
  for (const s of SIDES) B.add('altHairB', 'hair', cap(0.018, 0.2, 5), s * 0.088, 0.07, 0.02, 0.05, 0, s * 0.06, 1, 1, 0.7);
  // bald, ridged and ancient
  B.j('altHairC', 'head', 0, 0, 0);
  for (let i = 0; i < 4; i++) B.add('altHairC', 'paleD', sph(0.022, 6, 5), 0, 0.245 - i * 0.006 - (i > 1 ? (i - 1) * 0.02 : 0), 0.045 - i * 0.045, 0, 0, 0, 0.6, 0.5, 1.2);
  for (const s of SIDES) {
    B.add('altHairC', 'paleD', tube([s * 0.03, 0.22, 0.07, s * 0.06, 0.2, 0.02, s * 0.05, 0.19, -0.04], 0.004, 8, 3));
    B.add('altHairC', 'pale', cone(0.02, 0.08, 5), s * 0.165, 0.215, -0.03, -0.3, 0, -s * 0.9, 1, 1, 0.45);
  }
  // rapier at the hip
  B.j('optRapier', 'hips', 0.12, 0.06, 0.0, 0.55, 0, 0.12);
  B.add('optRapier', 'leather', cyl(0.012, 0.006, 0.52, 6), 0, -0.26, 0);
  B.add('optRapier', 'silver', cone(0.008, 0.03, 5), 0, -0.53, 0, PI, 0, 0);
  B.add('optRapier', 'silver', cyl(0.007, 0.007, 0.1, 6), 0, 0.06, 0);
  B.add('optRapier', 'silver', sph(0.014, 6, 5), 0, 0.118, 0);
  B.add('optRapier', 'silver', tor(0.032, 0.005, PI, 10, 4), 0, 0.045, 0.01, 0, PI / 2, PI / 2);
  B.add('optRapier', 'silver', cyl(0.03, 0.03, 0.006, 10), 0, 0.005, 0);
  B.add('optRapier', 'gem', sph(0.008, 5, 4), 0, 0.118, 0.012);
  // monocle on a chain
  B.j('rareMonocle', 'head', 0, 0, 0);
  B.add('rareMonocle', 'silver', tor(0.03, 0.005, TAU, 12, 4), -0.038, 0.14, 0.101);
  B.add('rareMonocle', 'silver', tube([-0.066, 0.13, 0.095, -0.09, 0.06, 0.07, -0.07, 0.0, 0.06], 0.003, 8, 3));
  // pocket-watch chain across the waistcoat
  B.add('torso', 'silver', tube([0.0, 0.17, 0.11, 0.045, 0.13, 0.108, 0.085, 0.16, 0.088], 0.004, 8, 3));
  B.add('torso', 'silver', cyl(0.016, 0.016, 0.006, 8), 0.088, 0.15, 0.092, PI / 2, 0, 0);
  // signet rings and wing-claws on the shoulders
  for (const s of SIDES) {
    B.add('fore' + sn(s), 'silver', tor(0.012, 0.004, TAU, 6, 3), s * 0.012, -0.37, 0.01, PI / 2, 0, 0);
    B.add('fore' + sn(s), 'gem', sph(0.006, 4, 3), s * 0.012, -0.37, 0.024);
    B.add('arm' + sn(s), 'claw', cone(0.014, 0.085, 5), s * 0.045, 0.095, -0.02, -0.3, 0, -s * 0.5);
    B.add('arm' + sn(s), 'claw', cone(0.011, 0.06, 5), s * 0.075, 0.07, -0.02, -0.3, 0, -s * 0.9);
  }

  // Gothic collar with silver spines and ruby drops.
  for (const s of SIDES) for (let i = 0; i < 4; i++) {
    const h = 0.16 + i * 0.048, x = s * (0.17 - i * 0.019);
    B.add('torso', 'lining', cone(0.061, h, 6), x, 0.411 + h * 0.42, -i * 0.05, -0.45, 0, -s * 0.53, 0.39, 1, 1);
    B.add('torso', 'silver', rod(x, 0.419, -i * 0.05, x + s * h * 0.26, 0.42 + h * 0.82, -i * 0.05 - h * 0.17, 0.007));
    B.add('torso', 'gem', new THREE.OctahedronGeometry(0.016), x + s * h * 0.26, 0.42 + h * 0.82, -i * 0.05 - h * 0.17);
  }

  // Silver thread either side of the vest and small settings for the buttons.
  for (const side of SIDES) B.add('torso', 'silver', tube([side * 0.044, 0.055, 0.089,
    side * 0.048, 0.16, 0.095, side * 0.064, 0.32, 0.124], 0.004, 9, 4));
  for (const [y, z] of [[0.1, 0.098], [0.17, 0.106], [0.24, 0.12], [0.31, 0.134]])
    B.add('torso', 'gem', new THREE.OctahedronGeometry(0.008), 0, y, z + 0.011);

  // Fan-shaped bat wings, with silver leading edges and scalloped membranes.
  for(const s of SIDES) {
    const edge=[.135,.46,.30,.755,.565,.855,.505,.55,.42,.61,.395,.37,.306,.51,.238,.315];
    B.add('torso','cloak',ext(edge,.02,.004),0,0,-.18,0,s*.28,0,s,1,1);
    B.add('torso','lining',ext([.193,.488,.322,.735,.538,.823,.488,.60,.421,.66,.387,.44,.31,.57,.238,.38],.007),
      0,0,-.16,0,s*.28,0,s,1,1);
    for(const [x,y] of [[.565,.855],[.505,.55],[.395,.37],[.238,.315]]) {
      B.add('torso','silver',rod(.30,.755,0,x,y,0,.009,6),0,0,-.149,0,s*.28,0,s,1,1);
      B.add('torso','gem',new THREE.OctahedronGeometry(.026),s*x*.96,y,-.149-x*.276,0,0,0,.74,1.5,.74);
    }
    B.add('torso','silver',rod(.135,.46,0,.30,.755,0,.014),0,0,-.149,0,s*.28,0,s,1,1);
    B.add('torso','silver',tube([s*.195,.425,.042,s*.104,.335,.135,0,.316,.155],.009,9,5));
  }
  B.add('torso','gem',new THREE.OctahedronGeometry(.049),0,.31,.161,0,0,0,.69,1.45,.6);
  // A second pair of swept cape panels and hooked silver knives.
  for(const side of SIDES) {
    const panel=[.078,-.091,.238,-.159,.424,-.49,.581,-.811,.379,-.702,.295,-.864,.179,-.61];
    B.add('cloak','cloak',ext(panel,.028),0,0,-.071,.13,side*.41,0,side,1,1);
    B.add('cloak','lining',ext(panel,.009),0,-.017,-.05,.13,side*.41,0,side*.928,.948,1);
    B.add('cloak','silver',tube([.238,-.159,0,.424,-.49,0,.581,-.811,0],.009,10,5),
      0,0,-.051,.13,side*.41,0,side,1,1);
    const knife='knife'+sn(side);
    B.j(knife,'fore'+sn(side),0,-.328,.033,0,-side*.32,side*.16);
    B.add(knife,'leather',cyl(.019,.017,.172,7),0,0,0,0,0,PI/2);
    B.add(knife,'silver',ext([.059,.014,.174,.094,.214,.196,.228,.059,.157,-.018,.058,-.024],.017,.003),
      0,0,0,0,0,0,side,1,1);
    B.add(knife,'gem',rod(side*.096,.012,.013,side*.163,.048,.013,.007));
    B.add(knife,'silver',tor(.046,.012,TAU,12,5),side*.068,0,0);
    B.add(knife,'gem',new THREE.OctahedronGeometry(.034),side*.068,0,.015);
  }

  {
    // High swept collar, bloodstone brooch, twin trails behind the familiars.
    for(const s of SIDES) {
      for(let i=0;i<3;i++){
        const x=.16+i*.048, y=.742+i*.041;
        B.add('torso','lining',ext([.049,.374,x,y,.132,.615],.014),0,0,-.064,0,0,0,s,1,1);
        B.add('torso','silver',rod(.063*s,.399,-.052,x*s,y,-.052,.007,5));
        B.add('orb','gem',new THREE.OctahedronGeometry(.017-i*.003),s*(s>0?.36:.3),.045*s,-.08*s*(1+i*.69));
      }
      B.add('knife'+sn(s),'silver',tube([-.041,-.026,0,.022,.09,0,.169,.12,0],.008,6,4));
    }
    B.add('torso','gem',new THREE.OctahedronGeometry(.054),0,.411,.155,0,0,0,.81,1.4,.67);
  }
  return B.finish(baseStyle({
    height: 1.72, ring: 0.52, hipY: 0.68, legU: 0.33, hunch: 0.16, stride: 0.5, swing: 0.25, bob: 0.025,
    cadence: 5.2, lean: 0.14, attack: 'claw',
    stance: (P) => {
      for (const s of SIDES) { P.r('arm' + sn(s), -0.35, 0, s * 0.22); P.r('fore' + sn(s), -0.7); }
    },
  }));
}

// ── Forgebrute: hunched anvil-backed smith ───────────────────────────
function buildForgebrute(): Blueprint {
  const B = new Builder();
  B.accent(1, [0xb0a89c, 0x2a2420, 0xb05a20, 0xe0dcd0, 0x6a4a2a]); // beard
  B.accent(2, [0x9a5a32, 0x7a6a5a, 0x8a4a3a, 0x6a7a4a, 0xb07a52, 0x5a5a6a]); // hide
  B.eyes = [[0xfff0a0, 0xffa020], [0xffc0a0, 0xff5010], [0xd0f0ff, 0x60c0ff], [0xfff0a0, 0xffa020]];
  B.mat('hide', { accent: 2, color: 0x9a5a32 });
  B.mat('hideD', { accent: 2, color: 0x6a3818 });
  B.mat('apron', { color: 0x3a2a1c });
  B.mat('wood', { color: 0x6a4626 });
  B.mat('tusk', { color: 0xe6dcc0 });
  B.mat('iron', { color: 0x8d9398, metal: 0.82, rough: 0.34 });
  B.mat('ironD', { color: 0x484c52, metal: 0.75, rough: 0.48 });
  B.mat('magma', { color: 0xffa040, emissive: 0xff5a10, ei: 2.8, noShadow: true });
  B.mat('eye', { color: 0xfff0a0, emissive: 0xffa020, ei: 3.4, noShadow: true });

  skel(B, { hipY: 0.46, hipW: 0.17, legU: 0.22, torsoY: 0.03, lean: 0.34, shY: 0.42, shW: 0.36, neckY: 0.43, neckZ: 0.14, headLean: -0.3, armU: 0.3, armF: 0.28 });

  B.add('hips', 'hideD', sph(0.2, 14, 10), 0, 0.02, 0, 0, 0, 0, 1.15, 0.85, 0.95);
  B.add('hips', 'apron', tor(0.21, 0.034, TAU, 20, 6), 0, 0.09, 0, PI / 2, 0, 0, 1.08, 0.92, 1);
  B.add('hips', 'iron', rbox(0.1, 0.08, 0.03), 0, 0.09, 0.21);
  B.add('hips', 'apron', rbox(0.3, 0.34, 0.025), 0, -0.1, 0.19, -0.08, 0, 0);

  B.add('torso', 'hide', sph(0.27, 18, 14), 0, 0.2, 0.01, 0, 0, 0, 1.12, 1, 0.95);
  B.add('torso', 'hide', sph(0.24, 18, 12), 0, 0.37, -0.03, 0, 0, 0, 1.55, 0.85, 1);
  B.add('torso', 'apron', shell(0.29, PI / 2, 1.7, 0.3 * PI, 0.5 * PI, 14, 8), 0, 0.2, 0.01, 0, 0, 0, 1.12, 1, 0.96);
  // anvil strapped across the shoulders
  B.add('torso', 'ironD', rbox(0.3, 0.1, 0.2), 0, 0.5, -0.24, 0.35, 0, 0);
  B.add('torso', 'iron', rbox(0.46, 0.09, 0.24), 0, 0.59, -0.27, 0.35, 0, 0);
  B.add('torso', 'iron', cone(0.07, 0.2, 10), 0.32, 0.59, -0.27, 0, 0, -PI / 2);
  for (const s of SIDES) B.add('torso', 'apron', tor(0.27, 0.022, TAU, 22, 5), s * 0.16, 0.27, -0.01, 0.1, PI / 2, 0, 1, 1.05, 1);
  B.add('torso', 'magma', sph(0.03, 8, 6), 0, 0.2, 0.27);

  B.add('head', 'hide', sph(0.145, 16, 12), 0, 0.1, 0, 0, 0, 0, 1.08, 0.95, 1);
  B.add('head', 'hideD', sph(0.1, 12, 8), 0, 0.045, 0.07, 0, 0, 0, 1.25, 0.75, 0.9);
  B.add('head', 'hide', sph(0.05, 8, 6), 0, 0.1, 0.14, 0, 0, 0, 1.2, 0.8, 0.9);
  B.add('head', 'ironD', tor(0.13, 0.028, PI, 14, 6), 0, 0.17, 0.02, PI / 2 - 0.2, 0, PI);
  B.add('head', 'iron', shell(0.155, 0, TAU, 0, PI * 0.36, 16, 8), 0, 0.11, -0.005, -0.15, 0, 0);
  for (const s of SIDES) {
    B.add('head', 'dark', sph(0.03, 8, 6), s * 0.055, 0.125, 0.118, 0, 0, 0, 1.1, 0.8, 0.5);
    B.add('head', 'eye', sph(0.014, 8, 6), s * 0.055, 0.125, 0.135);
    B.add('head', 'hide', cone(0.04, 0.11, 7), s * 0.165, 0.12, -0.01, 0, 0, -s * 1.3, 1, 1, 0.5);
  }

  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'hide', sph(0.11, 12, 10));
    B.add(a, 'hide', limb(0.095, 0.072, 0.3, 1.15, 10));
    B.add(f, 'hide', limb(0.075, 0.068, 0.27, 1.2, 10));
    B.add(f, 'ironD', cyl(0.083, 0.08, 0.1, 12), 0, -0.2, 0);
    hand(B, f, 'hideD', -0.33, 0.072, s);
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'hideD', limb(0.11, 0.085, 0.22, 1.1, 10));
    B.add(sh, 'apron', limb(0.085, 0.07, 0.19, 1, 10));
    B.add(sh, 'ironD', sph(0.09, 12, 8), 0, -0.2, 0.05, 0, 0, 0, 1, 0.65, 1.5);
  }
  // forge hammer
  B.j('wpnR', 'foreR', 0, -0.33, 0.03);
  B.add('wpnR', 'wood', cyl(0.024, 0.028, 0.5, 8), 0, 0.16, 0);
  B.add('wpnR', 'iron', rbox(0.15, 0.15, 0.27, 0.025), 0, 0.45, 0);
  B.add('wpnR', 'magma', rbox(0.12, 0.12, 0.012), 0, 0.45, 0.14);

  // ── detail pass: braided beard, bigger tusks, helm nasal, hot ingot, banded hammer, tools ──
  B.mat('beard', { accent: 1, color: 0xb0a89c });
  B.mat('brass', { color: 0xb08838, metal: 0.8, rough: 0.35 });
  B.j('altBeardA', 'head', 0, 0, 0);
  B.add('altBeardA', 'beard', sph(0.075, 12, 8), 0, -0.015, 0.1, 0.3, 0, 0, 1.25, 0.8, 0.7);
  B.add('head', 'hideD', cap(0.022, 0.15, 6), 0, 0.15, 0.118, 0, 0, PI / 2);
  B.add('head', 'iron', rbox(0.032, 0.1, 0.02), 0, 0.165, 0.145, 0.35, 0, 0);
  B.add('head', 'brass', tor(0.02, 0.005, TAU, 10, 4), 0, 0.068, 0.187, 0.3, 0, 0);
  B.add('head', 'brass', tor(0.022, 0.006, TAU, 10, 4), 0.2, 0.085, -0.012);
  for (const s of SIDES) {
    B.add('head', 'tusk', cone(0.028, 0.125, 7), s * 0.103, 0.078, 0.132, 0.15, 0, -s * 0.35);
    B.add('altBeardA', 'beard', cone(0.026, 0.1, 5), s * 0.05, 0.055, 0.155, 0.2, 0, -s * 2.0);
    B.add('altBeardA', 'beard', limb(0.03, 0.016, 0.15, 1.1, 6), s * 0.05, -0.05, 0.125, -0.2, 0, s * 0.12);
    B.add('altBeardA', 'iron', tor(0.021, 0.007, TAU, 8, 4), s * 0.064, -0.165, 0.149, PI / 2, 0, 0);
    for (const a of [0.55, 1.05]) B.add('head', 'brass', sph(0.012, 5, 4), s * Math.sin(a) * 0.14, 0.168, 0.02 + Math.cos(a) * 0.14);
    B.add('torso', 'brass', rbox(0.045, 0.05, 0.02), s * 0.165, 0.43, 0.215, -0.5, 0, 0);
    const f = 'fore' + sn(s);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      B.add(f, 'iron', sph(0.014, 5, 4), Math.sin(a) * 0.084, -0.2, Math.cos(a) * 0.084);
    }
    B.add('shin' + sn(s), 'iron', tor(0.08, 0.012, TAU, 12, 4), 0, -0.1, 0, PI / 2, 0, 0);
  }
  B.add('head', 'brass', tor(0.03, 0.009, TAU, 8, 4), 0.11, 0.1, 0.14, PI / 2 - 0.15, 0, -0.35); // tusk band
  // glowing ingot resting on the anvil
  B.add('torso', 'magma', rbox(0.16, 0.035, 0.06), 0.02, 0.652, -0.25, 0.35, 0.35, 0);
  // iron plate over the hammer shoulder
  B.add('armR', 'iron', shell(0.128, 0, TAU, 0, PI * 0.5, 12, 6), -0.012, 0.012, 0, 0, 0, 0.4, 1.05, 1, 1.05);
  B.add('armR', 'ironD', tor(0.128, 0.012, TAU, 14, 4), -0.014, 0.008, 0, PI / 2, 0.4, 0, 1.05, 1.05, 1);
  for (const dz of [-0.07, 0, 0.07]) B.add('armR', 'brass', sph(0.016, 5, 4), -0.085 + Math.abs(dz) * 0.3, 0.085, dz);
  // hammer: bands, back spike, wrapped grip, pommel
  B.add('wpnR', 'ironD', rbox(0.164, 0.164, 0.04, 0.025), 0, 0.45, 0.075);
  B.add('wpnR', 'ironD', rbox(0.164, 0.164, 0.04, 0.025), 0, 0.45, -0.075);
  B.add('wpnR', 'iron', cone(0.05, 0.14, 6), 0, 0.45, -0.19, -PI / 2, 0, 0);
  B.add('wpnR', 'magma', rbox(0.01, 0.07, 0.06), 0.079, 0.45, 0);
  B.add('wpnR', 'magma', rbox(0.01, 0.07, 0.06), -0.079, 0.45, 0);
  B.add('wpnR', 'apron', cyl(0.031, 0.031, 0.13, 8), 0, 0.0, 0);
  B.add('wpnR', 'iron', sph(0.036, 8, 6), 0, -0.1, 0);
  // apron pocket with tongs, hot horseshoe on the belt
  B.add('hips', 'hideD', rbox(0.13, 0.1, 0.02), 0.07, -0.13, 0.208, -0.08, 0, 0);
  B.add('hips', 'ironD', rod(0.05, -0.11, 0.218, 0.035, 0.03, 0.232, 0.008, 5));
  B.add('hips', 'ironD', rod(0.085, -0.11, 0.218, 0.105, 0.03, 0.232, 0.008, 5));
  B.add('hips', 'magma', tor(0.038, 0.011, PI * 1.35, 10, 5), -0.19, -0.02, 0.13, 0, -0.6, PI * 0.82);

  // ── third pass: other beards, goggles, jaw guard, arm chain, brands, belt tools ──
  B.mat('lens', { color: 0x30180c, emissive: 0xff7a20, ei: 1.8, metal: 0.3, rough: 0.15 });
  B.mat('tattoo', { color: 0x2c1a12, look: 'plain' });
  // great bushy forked beard
  B.j('altBeardB', 'head', 0, 0, 0);
  B.add('altBeardB', 'beard', sph(0.1, 12, 9), 0, -0.03, 0.1, 0.3, 0, 0, 1.3, 1.0, 0.75);
  for (const s of SIDES) {
    B.add('altBeardB', 'beard', cone(0.055, 0.2, 7), s * 0.045, -0.16, 0.11, PI - 0.1, 0, s * 0.18, 1, 1, 0.7);
    B.add('altBeardB', 'beard', sph(0.05, 8, 6), s * 0.11, 0.03, 0.1, 0, 0, 0, 0.7, 1.2, 0.8);
    B.add('altBeardB', 'beard', cone(0.026, 0.1, 5), s * 0.05, 0.055, 0.155, 0.2, 0, -s * 2.0);
  }
  // shaved chin, enormous handlebar moustache
  B.j('altBeardC', 'head', 0, 0, 0);
  B.add('altBeardC', 'hideD', sph(0.07, 10, 7), 0, -0.01, 0.1, 0.3, 0, 0, 1.2, 0.7, 0.7);
  for (const s of SIDES) {
    B.add('altBeardC', 'beard', tube([s * 0.01, 0.058, 0.165, s * 0.1, 0.03, 0.15, s * 0.17, 0.06, 0.12, s * 0.19, 0.13, 0.11], 0.022, 12, 6));
    B.add('altBeardC', 'beard', sph(0.022, 6, 5), s * 0.19, 0.14, 0.11);
  }
  // forge goggles pushed up on the helm
  B.j('optGoggles', 'head', 0, 0, 0);
  B.add('optGoggles', 'apron', tor(0.158, 0.014, TAU, 20, 4), 0, 0.2, -0.005, PI / 2 - 0.3, 0, 0);
  for (const s of SIDES) {
    B.add('optGoggles', 'brass', cyl(0.04, 0.044, 0.03, 10), s * 0.058, 0.218, 0.128, PI / 2 - 0.55, 0, 0);
    B.add('optGoggles', 'lens', sph(0.036, 8, 6), s * 0.058, 0.228, 0.14, -0.55, 0, 0, 1, 1, 0.3);
  }
  // iron jaw guard (rare)
  B.j('rareMuzzle', 'head', 0, 0, 0);
  B.add('rareMuzzle', 'ironD', tor(0.125, 0.012, 2.6, 5, 12), 0, 0.03, 0.03, PI / 2, 0, 0.27, 1.1, 1, 1);
  B.add('rareMuzzle', 'ironD', tor(0.125, 0.012, 2.6, 5, 12), 0, 0.085, 0.02, PI / 2, 0, 0.27, 1.12, 1, 1);
  for (const dx of [-0.07, -0.025, 0.025, 0.07]) B.add('rareMuzzle', 'iron', cyl(0.008, 0.008, 0.075, 5), dx, 0.058, 0.145 - Math.abs(dx) * 0.25);
  // chain wound round the left arm, ending in a hook
  for (let i = 0; i < 4; i++) B.add('armL', 'ironD', tor(0.108 - i * 0.004, 0.013, TAU, 12, 5), 0, -0.06 - i * 0.045, 0, PI / 2 + (i % 2 ? 0.22 : -0.18), 0, 0.1);
  for (let i = 0; i < 3; i++) B.add('armL', 'ironD', tor(0.02, 0.006, TAU, 8, 4), 0.1, -0.24 - i * 0.032, 0.02, 0, i % 2 ? PI / 2 : 0, 0);
  B.add('armL', 'iron', tor(0.03, 0.008, PI * 1.2, 5, 10), 0.1, -0.36, 0.02, 0, 0, PI * 0.9);
  // guild brands on the right arm, burn scars on the left
  B.add('armR', 'tattoo', tor(0.106, 0.006, TAU, 12, 3), 0, -0.1, 0, PI / 2, 0, 0);
  B.add('armR', 'tattoo', tor(0.103, 0.006, TAU, 12, 3), 0, -0.13, 0, PI / 2, 0, 0);
  for (let i = 0; i < 4; i++) B.add('armR', 'tattoo', cone(0.016, 0.04, 3), -0.1, -0.19, -0.03 + i * 0.025, 0, 0, PI / 2, 1, 1, 0.3);
  B.add('foreL', 'hideD', sph(0.04, 8, 6), 0.07, -0.08, 0.03, 0, 0, 0, 0.3, 1.5, 1);
  B.add('foreL', 'hideD', sph(0.03, 8, 6), 0.06, -0.14, -0.04, 0, 0, 0, 0.3, 1.2, 1);
  // belt: chisels, punch, and a brand-iron still glowing
  for (const [x, len] of [[-0.17, 0.12], [-0.135, 0.1], [-0.2, 0.09]] as number[][]) {
    B.add('hips', 'iron', cyl(0.009, 0.005, len, 5), x, -0.03 - len / 2, 0.15 - Math.abs(x + 0.17) * 0.3, 0.12, 0, 0);
    B.add('hips', 'wood', cyl(0.013, 0.013, 0.045, 6), x, 0.0, 0.153 - Math.abs(x + 0.17) * 0.3, 0.12, 0, 0);
  }
  B.add('hips', 'wood', cyl(0.014, 0.014, 0.1, 6), 0.22, 0.04, 0.06, 0.2, 0, -0.3);
  B.add('hips', 'ironD', cyl(0.008, 0.008, 0.2, 5), 0.25, -0.1, 0.035, 0.2, 0, -0.3);
  B.add('hips', 'magma', rbox(0.045, 0.02, 0.045), 0.283, -0.2, 0.014, 0.2, 0, -0.3);
  // soot-black fingertips and a cracked tusk cap
  for (const s of SIDES) B.add('fore' + sn(s), 'tattoo', sph(0.05, 8, 6), 0, -0.36, 0.01, 0, 0, 0, 1, 0.5, 0.9);

  // Furnace vents with brass flanges fitted into the back harness.
  for (const s of SIDES) {
    B.add('torso', 'ironD', cyl(0.079, 0.082, 0.47, 10), s * 0.21, 0.39, -0.19, -0.28, 0, -s * 0.24);
    for (let i = 0; i < 4; i++) B.add('torso', 'brass', tor(0.081, 0.012, TAU, 12, 5),
      s * (0.21 + i * 0.015), 0.39 + i * 0.061, -0.19 - i * 0.018, PI / 2 - 0.28, -s * 0.24);
    B.add('torso', 'magma', cyl(0.056, 0.061, 0.018, 10), s * 0.266, 0.612, -0.255, -0.28, 0, -s * 0.24);
  }

  // Twin rows of brass fasteners along the leather apron.
  for (const side of SIDES) {
    for (let i = 0; i < 6; i++) B.add('hips', 'brass', cyl(0.009, 0.01, 0.009, 7),
      0.131 * side, -0.237 + 0.05 * i, 0.215 - 0.004 * i, PI / 2 - 0.08);
    B.add('hips', 'ironD', rod(0.131 * side, -0.251, 0.215, 0.131 * side, 0.03, 0.193, 0.005));
  }

  // Each arm carries a separate twin-shell furnace with a slotted faceplate.
  for (const s of SIDES) {
    const a='arm'+sn(s);
    B.add(a,'ironD',shell(.187,0,TAU,0,PI*.61,16,8),s*.021,.01,0,0,0,-s*.16,1.15,.96,1.08);
    B.add(a,'brass',tor(.193,.017,TAU,18,5),s*.017,-.042,0,PI/2,-s*.16,0,1.09,1,1);
    B.add(a,'iron',rbox(.248,.142,.062),s*.035,.041,.159);
    for(let i=-2;i<=2;i++) {
      const h=.112-.014*Math.abs(i);
      B.add(a,'magma',rbox(.023,h,.014),s*.035+i*.04,.042,.193);
    }
    for(const side of SIDES)
      B.add(a,'brass',sph(.022,7,5),s*.036+side*.101,.096,.183);
    B.add(a,'brass',cyl(.075,.086,.04,12),s*.082,.166,0);
    B.add(a,'magma',cyl(.055,.055,.017,12),s*.082,.189,0);
    B.add('fore'+sn(s),'ironD',cyl(.104,.092,.148,10),0,-.149,0);
    for(let i=0;i<3;i++) B.add('fore'+sn(s),i===1?'magma':'brass',tor(.101,.009,TAU,12,4),0,-.10-i*.052,0,PI/2);
  }
  // Twin exhausts with ribbed heat guards, piped into the backplate.
  for(const side of SIDES) {
    const flue='flue'+sn(side);
    B.j(flue,'torso',side*.221,.433,-.191,-.32,0,-side*.33);
    B.add(flue,'ironD',cyl(.078,.106,.42,10),0,.121,0);
    for(const y of [.042,.204,.327]) B.add(flue,'brass',cyl(.102,.105,.029,10),0,y,0);
    B.add(flue,'magma',cyl(.078,.076,.013,10),0,.341,0);
    B.add(flue,'ironD',tor(.09,.016,TAU,10,5),0,.35,0,PI/2);
    for(let i=-1;i<=1;i++) B.add(flue,'magma',rbox(.018,.102,.013),i*.038,.123,.092-Math.abs(i)*.008);
    B.add(flue,'brass',tube([0,.189,-.09,-side*.041,.127,-.139,-side*.174,.005,-.151],.021,9,5));
    B.add('wpnR','brass',rbox(.031,.206,.085),side*.09,.45,.104);
  }
  B.add('wpnR','ironD',cyl(.134,.115,.079,8),0,.45,.162,PI/2);
  B.add('wpnR','magma',tor(.093,.012,TAU,8,4),0,.45,.206);
  B.add('wpnR','brass',new THREE.OctahedronGeometry(.066),0,.45,.205);

  {
    // Twin pressure valves on the hammer cheeks and flared exhaust stacks.
    for(const s of SIDES) {
      B.add('wpnR','brass',tor(.088,.013,TAU,14,5),s*.091,.448,0,0,PI/2);
      B.add('wpnR','magma',cyl(.062,.062,.024,10),s*.097,.448,0,0,0,PI/2);
      for(let i=-1;i<=1;i++) B.add('wpnR','iron',rod(.117*s,.448+i*.035,-.067,.117*s,.448+i*.035,.067,.01,5));
      const j='flue'+sn(s);
      B.add(j,'brass',cyl(.121,.071,.113,10,true),0,.375,0);
      B.add(j,'magma',cyl(.099,.084,.019,10),0,.404,0);
      B.add(j,'ironD',tor(.12,.017,TAU,12,5),0,.435,0,PI/2);
    }
  }
  return B.finish(baseStyle({
    height: 1.55, ring: 0.66, hipY: 0.46, legU: 0.22, hunch: 0.34, stride: 0.45, swing: 0.3, bob: 0.035,
    cadence: 5, maxRate: 10, lean: 0.1, attack: 'chop', atkDur: 0.5,
    stance: (P) => {
      P.r('armR', -0.35, 0, -0.2); P.r('foreR', -0.7); P.r('wpnR', 1.25, 0, 0);
      P.r('armL', -0.25, 0, 0.3); P.r('foreL', -0.45);
    },
  }));
}

// ── Ironhide: slow shell of riveted plate ────────────────────────────
function buildIronhide(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x59604e, 0x8a7a5a, 0x4a5560, 0x6a4a3a, 0x8a8e84]); // hide
  B.accent(2, [0xa83020, 0xe8e0d0, 0x2a5aa8, 0xd8a820, 0x3a8a4a]); // war paint and banner
  B.accent(3, [0x6c757e, 0x8a7a5a, 0x4a4e56, 0x7a5a4a]); // plate: steel, bronze, black iron, rusted
  B.eyes = [[0xfff0c0, 0xffc050], [0xffc0b0, 0xff4020], [0xc0ffd0, 0x50ff80]];
  B.mat('hide', { accent: 1, color: 0x59604e });
  B.mat('hideD', { accent: 1, color: 0x373c30 });
  B.mat('tusk', { color: 0xe6dcc0 });
  B.mat('plate', { accent: 3, color: 0x6c757e, metal: 0.82, rough: 0.34 });
  B.mat('plateD', { accent: 3, color: 0x343a42, metal: 0.72, rough: 0.46 });
  B.mat('brass', { color: 0xb08838, metal: 0.8, rough: 0.35 });
  B.mat('eye', { color: 0xfff0c0, emissive: 0xffc050, ei: 3.6, noShadow: true });

  skel(B, { hipY: 0.42, hipW: 0.27, legU: 0.19, torsoY: 0.02, lean: 0.12, shY: 0.36, shW: 0.55, neckY: 0.42, neckZ: 0.3, headLean: -0.1, armU: 0.27, armF: 0.27 });

  B.add('hips', 'plateD', sph(0.33, 18, 12), 0, 0.03, 0, 0, 0, 0, 1.2, 0.7, 0.95);
  B.add('hips', 'brass', tor(0.36, 0.028, TAU, 26, 6), 0, 0.08, 0, PI / 2, 0, 0, 1.13, 0.9, 1);
  B.add('torso', 'hide', sph(0.38, 22, 16), 0, 0.22, 0.02, 0, 0, 0, 1.25, 0.95, 0.95);
  // overlapping shell plates
  for (let i = 0; i < 3; i++) {
    const r = 0.47 - i * 0.07;
    B.add('torso', i === 1 ? 'plateD' : 'plate', shell(r, 0, TAU, 0, PI * 0.42, 26, 8), 0, 0.14 + i * 0.13, -0.06 - i * 0.015, -0.22, 0, 0, 1.3, 0.95, 1.05);
  }
  for (let i = 0; i < 9; i++) {
    const a = PI * 0.15 + (i / 8) * PI * 1.7 + PI / 2;
    B.add('torso', 'brass', sph(0.028, 8, 6), Math.sin(a) * 0.56, 0.34, -0.06 + Math.cos(a) * 0.45);
  }
  for (const [y, z] of [[0.72, -0.08], [0.66, -0.3], [0.52, -0.46]] as const) {
    B.add('torso', 'plateD', cone(0.055, 0.17, 7), 0, y, z, -0.5 - (0.72 - y) * 3, 0, 0);
  }

  B.add('head', 'hide', sph(0.17, 16, 12), 0, 0.04, 0.03, 0, 0, 0, 1.15, 0.9, 1);
  B.add('head', 'plate', shell(0.19, 0, TAU, 0, PI * 0.45, 18, 8), 0, 0.06, 0.02, 0.15, 0, 0, 1.2, 0.95, 1.05);
  B.add('head', 'plateD', rbox(0.34, 0.05, 0.08), 0, 0.085, 0.19);
  B.add('head', 'hideD', sph(0.12, 12, 8), 0, -0.045, 0.1, 0, 0, 0, 1.3, 0.7, 0.9);
  for (const s of SIDES) {
    B.add('head', 'eye', sph(0.022, 8, 6), s * 0.075, 0.045, 0.19);
    B.add('head', 'tusk', tube([s * 0.11, -0.08, 0.15, s * 0.19, -0.11, 0.24, s * 0.22, 0.0, 0.31], 0.028, 12, 7), 0, 0, 0);
    B.add('head', 'tusk', cone(0.028, 0.07, 7), s * 0.22, 0.035, 0.32, 0.25, 0, -s * 0.2);
  }

  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'plate', shell(0.19, 0, TAU, 0, PI * 0.55, 18, 8), s * 0.02, 0, 0, 0, 0, -s * 0.45);
    B.add(a, 'brass', tor(0.18, 0.016, TAU, 20, 5), s * 0.02, -0.02, 0, PI / 2, -s * 0.45, 0);
    B.add(a, 'hide', limb(0.12, 0.1, 0.27, 1.1, 12));
    B.add(f, 'plateD', limb(0.105, 0.125, 0.24, 1, 12));
    B.add(f, 'brass', tor(0.122, 0.014, TAU, 18, 5), 0, -0.22, 0, PI / 2, 0, 0);
    hand(B, f, 'hideD', -0.33, 0.1, s, 'tusk', 0.06);
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'hide', limb(0.15, 0.12, 0.2, 1.1, 12));
    B.add(sh, 'plateD', limb(0.12, 0.13, 0.17, 1, 12));
    B.add(sh, 'plate', sph(0.14, 14, 10), 0, -0.19, 0.05, 0, 0, 0, 1, 0.6, 1.3);
  }

  // ── detail pass: banded plate rims, rivets, belly plate, nose horn, club tail ──
  for (let i = 0; i < 3; i++) {
    const r = 0.47 - i * 0.07;
    const band = tor(r * 0.968, 0.014, TAU, 28, 4);
    band.rotateX(PI / 2);
    band.translate(0, r * 0.249, 0);
    B.add('torso', 'plateD', band, 0, 0.14 + i * 0.13, -0.06 - i * 0.015, -0.22, 0, 0, 1.3, 0.95, 1.05);
    const n = 12 - i * 2;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + i * 0.3;
      const rv = sph(0.019, 5, 4);
      rv.translate(Math.sin(a) * r * 0.93, r * 0.36, Math.cos(a) * r * 0.93);
      B.add('torso', 'brass', rv, 0, 0.14 + i * 0.13, -0.06 - i * 0.015, -0.22, 0, 0, 1.3, 0.95, 1.05);
    }
  }
  B.add('torso', 'plateD', shell(0.392, PI / 2, 1.7, PI * 0.47, PI * 0.28, 12, 5), 0, 0.22, 0.02, 0, 0, 0, 1.25, 0.95, 0.95);
  for (const a of [-0.6, -0.2, 0.2, 0.6]) B.add('torso', 'brass', sph(0.022, 6, 5), Math.sin(a) * 0.485, 0.162, 0.02 + Math.cos(a) * 0.37);
  B.add('head', 'tusk', cone(0.042, 0.17, 7), 0, 0.0, 0.272, 1.1, 0, 0);
  B.add('head', 'plateD', tor(0.04, 0.012, TAU, 10, 4), 0, -0.03, 0.212, 1.1 + PI / 2, 0, 0);
  for (const s of SIDES) {
    B.add('head', 'brass', tor(0.031, 0.01, TAU, 8, 4), s * 0.19, -0.11, 0.24, 0.9, s * 0.7, 0);
    const a = 'arm' + sn(s);
    B.add(a, 'plateD', cone(0.045, 0.16, 6), s * 0.11, 0.17, 0, 0, 0, -s * 0.6);
    B.add(a, 'plateD', cone(0.035, 0.11, 6), s * 0.09, 0.15, 0.1, 0.5, 0, -s * 0.6);
    B.add(a, 'plateD', cone(0.035, 0.11, 6), s * 0.09, 0.15, -0.1, -0.5, 0, -s * 0.6);
    const f = 'fore' + sn(s);
    B.add(f, 'plate', sph(0.09, 10, 7), s * 0.045, -0.32, 0, 0, 0, 0, 0.55, 1, 1);
    for (const dz of [-0.045, 0, 0.045]) B.add(f, 'brass', sph(0.015, 5, 4), s * 0.094, -0.32, dz);
    B.add('shin' + sn(s), 'brass', tor(0.128, 0.013, TAU, 16, 4), 0, -0.09, 0, PI / 2, 0, 0);
  }
  {
    let prev = 'hips';
    const tr = [0.13, 0.1, 0.075, 0.06];
    for (let i = 0; i < 3; i++) {
      const n = 'tail' + (i + 1);
      B.j(n, prev, 0, i === 0 ? -0.04 : 0, i === 0 ? -0.26 : -0.19, i === 0 ? -0.5 : 0.24, 0, 0);
      const g = limb(tr[i], tr[i + 1], 0.19, 1, 9);
      g.rotateX(PI / 2);
      B.add(n, i % 2 ? 'plate' : 'plateD', g);
      B.add(n, 'brass', tor(tr[i] * 0.99, 0.012, TAU, 12, 4), 0, 0, -0.012);
      prev = n;
    }
    B.add('tail3', 'plate', sph(0.105, 12, 8), 0, 0, -0.25);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      B.add('tail3', 'plateD', cone(0.035, 0.11, 6), Math.sin(a) * 0.12, Math.cos(a) * 0.12, -0.25, 0, 0, -a);
    }
    B.add('tail3', 'plateD', cone(0.035, 0.11, 6), 0, 0, -0.39, -PI / 2, 0, 0);
  }

  // ── third pass: war paint, banner, brow armour, chains, scars ──
  B.mat('paint', { accent: 2, color: 0xa83020, look: 'plain', double: true });
  B.mat('wood', { color: 0x5a3c24 });
  // painted stripes over the shell plates (same transform as the plates, a hair larger)
  for (let i = 0; i < 3; i++) {
    const r = 0.47 - i * 0.07 + 0.004;
    for (const s of SIDES) {
      B.add('torso', 'paint', shell(r, PI / 2 - s * 0.95 - 0.09, 0.18, PI * 0.1, PI * 0.3, 3, 6), 0, 0.14 + i * 0.13, -0.06 - i * 0.015, -0.22, 0, 0, 1.3, 0.95, 1.05);
      if (i === 0) B.add('torso', 'paint', shell(r, PI / 2 - s * 1.35 - 0.06, 0.12, PI * 0.14, PI * 0.26, 3, 6), 0, 0.14, -0.06, -0.22, 0, 0, 1.3, 0.95, 1.05);
    }
  }
  // war banner on a back pole (some carry one)
  B.j('optBanner', 'torso', -0.16, 0.6, -0.26, -0.12, 0, 0.05);
  B.add('optBanner', 'wood', cyl(0.018, 0.022, 0.86, 6), 0, 0.4, 0);
  B.add('optBanner', 'wood', cyl(0.013, 0.013, 0.4, 6), 0, 0.78, 0, 0, 0, PI / 2);
  B.add('optBanner', 'tusk', sph(0.045, 8, 6), 0, 0.86, 0, 0, 0, 0, 1, 1.1, 1);
  B.add('optBanner', 'dark', sph(0.012, 5, 4), 0.018, 0.865, 0.036);
  B.add('optBanner', 'dark', sph(0.012, 5, 4), -0.018, 0.865, 0.036);
  B.add('optBanner', 'paint', ext([-0.17, 0, 0.17, 0, 0.17, -0.38, 0.09, -0.3, 0.0, -0.42, -0.09, -0.31, -0.17, -0.4], 0.004), 0, 0.77, -0.012);
  B.add('optBanner', 'tusk', tube([-0.07, 0.6, 0.0, -0.1, 0.52, 0.0, -0.05, 0.47, 0.0], 0.012, 8, 4));
  B.add('optBanner', 'tusk', tube([0.07, 0.6, 0.0, 0.1, 0.52, 0.0, 0.05, 0.47, 0.0], 0.012, 8, 4));
  for (const s of SIDES) B.add('optBanner', 'plateD', sph(0.014, 5, 4), s * 0.195, 0.78, 0);
  // brow armour: nothing / spiked brow plate / riveted face cage
  B.j('altBrowA', 'head', 0, 0, 0);
  B.j('altBrowB', 'head', 0, 0, 0);
  B.add('altBrowB', 'plate', shell(0.182, 0, TAU, 0, PI * 0.3, 14, 5), 0, 0.04, 0.03, 0.45, 0, 0, 1.15, 0.92, 1);
  B.add('altBrowB', 'brass', tor(0.148, 0.009, TAU, 16, 4), 0, 0.142, 0.08, PI / 2 + 0.45, 0, 0, 1.15, 1, 1);
  B.add('altBrowB', 'plateD', cone(0.03, 0.13, 6), 0, 0.235, 0.115, 0.55, 0, 0);
  B.j('altBrowC', 'head', 0, 0, 0);
  B.add('altBrowC', 'plateD', tor(0.185, 0.014, PI, 5, 14), 0, 0.05, 0.03, 0, 0, 0, 1.15, 0.95, 1);
  B.add('altBrowC', 'plateD', tor(0.185, 0.014, PI, 5, 14), 0, 0.05, 0.03, 0, PI / 2, 0, 1, 0.95, 1.15);
  B.add('altBrowC', 'plateD', tor(0.19, 0.014, TAU, 5, 18), 0, 0.06, 0.03, PI / 2, 0, 0, 1.15, 1, 1);
  for (const [x, z] of [[0.21, 0.03], [-0.21, 0.03], [0, 0.22], [0, -0.16]]) B.add('altBrowC', 'brass', sph(0.02, 6, 5), x, 0.06, z);
  // chains hanging off the lowest plate, a scar across the snout, notched ears
  for (const s of SIDES) {
    for (let i = 0; i < 4; i++) B.add('torso', 'plateD', tor(0.026, 0.008, TAU, 8, 4), s * 0.54, 0.12 - i * 0.042, 0.17, 0, i % 2 ? PI / 2 : 0, 0);
    B.add('torso', 'plateD', sph(0.03, 6, 5), s * 0.54, -0.06, 0.17);
    B.add('head', 'hideD', cone(0.03, 0.09, 4), s * 0.2, 0.12, -0.06, 0, 0, -s * 1.0, 1, 1, 0.4);
  }
  B.add('head', 'dark', rbox(0.16, 0.012, 0.012), 0.03, -0.02, 0.2, 0.2, 0.2, 0.5);
  B.add('head', 'paint', sph(0.05, 8, 6), 0, 0.165, 0.11, 0.5, 0, 0, 1.4, 0.2, 0.9);

  // Riveted overlapping flutes on the armoured carapace.
  for (const s of SIDES) for (let i = 0; i < 3; i++) {
    const z = -0.35 + i * 0.18, y = 0.59 + (i === 0 ? -0.07 : 0);
    B.add('torso', 'brass', tube([0, y + 0.089, z, 0.32 * s, y, z + 0.047, s * 0.51, y - 0.18, z + 0.055], 0.022, 10, 5));
    B.add('torso', 'plateD', cone(0.069, 0.211, 6), s * 0.33, y + 0.046, z + 0.043, -0.45, 0, -s * 0.58);
  }

  // Paired brass lines, then recessed rivet heads around each vambrace.
  for (const side of SIDES) {
    const fore = 'fore' + sn(side);
    for (const y of [-0.056, -0.188]) B.add(fore, 'brass', tor(0.105 - y * 0.094, 0.005, TAU, 16, 4), 0, y, 0, PI / 2);
    for (let i = 0; i < 8; i++) B.add(fore, 'brass', sph(0.012, 6, 4),
      0.117 * Math.sin(i * PI / 4), -0.119, 0.117 * Math.cos(i * PI / 4));
  }

  // Portable ramparts. Each tower shield travels with its own gauntlet.
  for (const side of SIDES) {
    const joint='fore'+sn(side);
    const outline=[-0.17,0.23,-0.094,0.23,-0.094,0.164,-0.038,0.164,-0.038,0.23,
      0.038,0.23,0.038,0.164,0.094,0.164,0.094,0.23,0.17,0.23,0.17,-0.118,0,-0.244,-0.17,-0.118];
    B.add(joint,'brass',ext(outline,0.045,0.009),0,-0.136,0.136);
    B.add(joint,'plateD',ext(outline,0.022,0.005),0,-0.136,0.166,0,0,0,0.88,0.92,1);
    B.add(joint,'paint',ext([0,0.11,0.113,0,0,-0.157,-0.113,0],0.013),0,-0.14,0.184);
    B.add(joint,'brass',tor(0.061,0.012,TAU,12,5),0,-0.15,0.199);
    B.add(joint,'plate',new THREE.IcosahedronGeometry(0.054),0,-0.15,0.201);
    for(const x of [-0.13,0.13]) for(const y of [-0.228,-0.036]) B.add(joint,'brass',sph(0.013,6,4),x,y,0.183);
    B.add('head','brass',tube([0,0.243,0.02,side*0.103,0.179,0.174,side*0.184,0.096,0.21],0.018,8,5));
    B.add('head','tusk',cone(0.061,0.264,8),side*0.18,0.213,0.055,-0.45,0,-side*0.63);
  }
  B.add('head','brass',ext([0,0.12,0.05,0,0,-0.12,-0.05,0],0.02,0.007),0,0.109,0.22,-0.3);

  // Brass-tipped spikes on the shield bosses and layered shoulder guards.
  for (const side of SIDES) {
    const arm='arm'+sn(side), fore='fore'+sn(side);
    for (let i=0;i<3;i++) {
      const x=side*(.065+i*.073), y=.117+i*.055;
      B.add(arm,'plateD',ext([-.085,-.09,-.073,.047,.092,.193,.063,-.064],.118,.008),
        x,y,0,0,0,-side*.16,side,1,1);
      B.add(arm,'brass',ext([-.069,.033,.09,.19,.018,.039,-.066,-.03],.014),
        x,y,.069,0,0,-side*.16,side,1,1);
      B.add(arm,'paint',sph(.027,7,5),x,y-.023,.075);
    }
    B.add(fore,'brass',tor(.096,.011,TAU,8,4),0,-.15,.2);
    B.add(fore,'plate',cone(.073,.175,8),0,-.15,.287,PI/2);
    B.add(fore,'brass',cone(.034,.084,8),0,-.15,.339,PI/2);
    for (let i=0;i<4;i++) {
      const a = i*PI/2;
      B.add(fore,'tusk',new THREE.OctahedronGeometry(.025),.098*Math.sin(a),-.15+.098*Math.cos(a),.21);
    }
  }

  {
    // Alternating brass and steel tusk guards under a central brow horn.
    B.add('altBrowA','brass',cone(.066,.231,7),0,.17,.186,.63);
    B.add('altBrowA','plateD',tor(.063,.014,TAU,10,4),0,.096,.132,PI/2+.63);
    for(const s of SIDES) {
      B.add('head','tusk',tube([s*.161,-.061,.169,s*.241,-.03,.311,s*.251,.135,.343],.034,9,7));
      B.add('head','brass',cyl(.041,.044,.05,9),s*.244,.023,.326,.23);
      B.add('head','tusk',cone(.035,.117,7),s*.246,.185,.327,-.32);
      for(let i=0;i<3;i++){
        const j='arm'+sn(s);
        B.add(j,'plateD',cone(.079,.268,6),s*(.105+i*.065),.238-i*.063,.01,-.26,0,-s*(.48+i*.282));
        B.add(j,'brass',cone(.039,.129,6),s*(.166+i*.08),.329-i*.085,-.018,-.26,0,-s*(.48+i*.282));
      }
    }
  }
  return B.finish(baseStyle({
    height: 1.45, ring: 0.85, hipY: 0.42, legU: 0.19, hunch: 0.12, stride: 0.34, swing: 0.18, bob: 0.03,
    cadence: 4, maxRate: 8, lean: 0.05, lieY: 0.3, attack: 'claw', atkDur: 0.55,
    stance: (P) => {
      for (const s of SIDES) { P.r('arm' + sn(s), -0.15, 0, s * 0.24); P.r('fore' + sn(s), -0.35); }
    },
  }));
}

// ── Ashreaver: horned cinder colossus ────────────────────────────────
function buildAshreaver(): Blueprint {
  const B = new Builder();
  B.accent(1, [0x4a2014, 0x2a2430, 0x4a3a14, 0x3a1430]); // crust plates
  B.accent(2, [0x34140e, 0x1c1c24, 0x3a2410, 0x2a0e1c]); // rock
  B.tie = [1, 2];
  B.hues = [0, 0, 0, -0.018, 0.03];
  B.mat('rock', { accent: 2, color: 0x34140e, rough: 0.9, emissive: 0xff3a08, ei: 2.4, cracks: true });
  B.mat('plate', { accent: 1, color: 0x4a2014 });
  B.mat('horn', { color: 0x1c100e, rough: 0.45, metal: 0.4 });
  B.mat('iron', { color: 0x52505a, metal: 0.8, rough: 0.4 });
  B.mat('magma', { color: 0xffa040, emissive: 0xff5a10, ei: 3.0, noShadow: true });
  B.mat('flame', { color: 0xff7020, emissive: 0xff4808, ei: 3.0, noShadow: true });
  B.mat('flameC', { color: 0xfff0a0, emissive: 0xffd050, ei: 4.0, noShadow: true });
  B.mat('eye', { color: 0xfff8d0, emissive: 0xffd060, ei: 4.2, noShadow: true });

  skel(B, { hipY: 0.86, hipW: 0.17, legU: 0.42, torsoY: 0.04, lean: 0.2, shY: 0.6, shW: 0.45, neckY: 0.68, neckZ: 0.08, headLean: -0.18, armU: 0.44, armF: 0.42 });

  B.add('hips', 'rock', sph(0.21, 16, 12), 0, 0.02, 0, 0, 0, 0, 1.2, 0.85, 0.95);
  B.add('hips', 'iron', tor(0.23, 0.036, TAU, 22, 6), 0, 0.09, 0, PI / 2, 0, 0, 1.1, 0.88, 1);
  B.add('hips', 'plate', ext([-0.14, 0.07, 0.14, 0.07, 0.1, -0.32, 0, -0.42, -0.1, -0.32], 0.035, 0.008), 0, 0, 0.21, -0.06, 0, 0);

  B.add('torso', 'rock', sph(0.26, 20, 14), 0, 0.22, 0, 0, 0, 0, 1.05, 1.15, 0.9);
  B.add('torso', 'rock', sph(0.34, 22, 16), 0, 0.5, -0.01, 0, 0, 0, 1.45, 0.95, 0.95);
  for (const s of SIDES) B.add('torso', 'plate', sph(0.19, 16, 10), s * 0.17, 0.52, 0.17, 0.1, s * 0.25, 0, 1.15, 0.85, 0.6);
  B.add('torso', 'magma', sph(0.07, 12, 8), 0, 0.42, 0.29, 0, 0, 0, 0.8, 1.6, 0.5);
  for (let i = 0; i < 4; i++) B.add('torso', 'horn', cone(0.055, 0.22 - i * 0.02, 7), 0, 0.72 - i * 0.16, -0.31 + i * 0.03, -1.0 - i * 0.12, 0, 0);

  B.add('head', 'rock', sph(0.17, 18, 12), 0, 0.12, 0.02, 0, 0, 0, 1, 1, 1.05);
  B.add('head', 'plate', sph(0.11, 12, 8), 0, 0.05, 0.12, 0, 0, 0, 1.1, 0.75, 1);
  B.add('head', 'plate', rbox(0.3, 0.06, 0.1), 0, 0.18, 0.14, 0.15, 0, 0);
  B.add('head', 'magma', rbox(0.11, 0.014, 0.02), 0, 0.03, 0.225);
  for (const s of SIDES) {
    B.add('head', 'eye', sph(0.024, 8, 6), s * 0.065, 0.14, 0.17, 0, 0, 0, 1.4, 0.7, 0.6);
    B.add('head', 'horn', tube([s * 0.13, 0.2, 0.02, s * 0.3, 0.27, 0.0, s * 0.39, 0.45, 0.04], 0.052, 14, 9), 0, 0, 0);
    B.add('head', 'horn', cone(0.05, 0.22, 9), s * 0.41, 0.55, 0.07, 0.25, 0, -s * 0.2);
  }
  B.j('flameH', 'head', 0, 0.27, -0.02);
  B.add('flameH', 'flame', teardrop(0.085, 0.34, 10), 0, 0, 0);
  B.add('flameH', 'flameC', teardrop(0.045, 0.2, 8), 0, 0.01, 0.01);

  for (const s of SIDES) {
    const a = 'arm' + sn(s);
    const f = 'fore' + sn(s);
    B.add(a, 'plate', sph(0.19, 16, 10), s * 0.03, 0.02, 0, 0, 0, -s * 0.4, 1.1, 0.85, 1.05);
    B.add(a, 'horn', cone(0.06, 0.22, 7), s * 0.14, 0.17, 0, 0, 0, -s * 0.8);
    B.add(a, 'rock', limb(0.12, 0.085, 0.44, 1.15, 12));
    B.add(f, 'rock', limb(0.09, 0.08, 0.4, 1.25, 12));
    B.add(f, 'iron', cyl(0.108, 0.1, 0.13, 14), 0, -0.3, 0);
    hand(B, f, 'plate', -0.49, 0.088, s, 'horn', 0.07);
    const l = 'leg' + sn(s);
    const sh = 'shin' + sn(s);
    B.add(l, 'rock', limb(0.14, 0.095, 0.42, 1.15, 12));
    B.add(sh, 'plate', sph(0.09, 10, 8), 0, 0, 0.04);
    B.add(sh, 'rock', limb(0.095, 0.065, 0.36, 1.2, 12));
    B.add(sh, 'horn', sph(0.11, 12, 8), 0, -0.39, 0.06, 0, 0, 0, 1.05, 0.65, 1.55);
  }
  // cinder cleaver
  B.j('wpnR', 'foreR', 0, -0.49, 0.03);
  B.add('wpnR', 'horn', cyl(0.03, 0.035, 0.75, 8), 0, 0.22, 0);
  B.add('wpnR', 'iron', ext([0, 0.42, 0.1, 0.4, 0.3, 0.5, 0.33, 0.66, 0.24, 0.82, 0.06, 0.86, 0, 0.76], 0.035, 0.008), 0, 0, 0, 0, -PI / 2, 0);
  B.add('wpnR', 'magma', tube([0, 0.5, 0.29, 0, 0.66, 0.31, 0, 0.8, 0.22], 0.016, 10, 6), 0, 0, 0);

  // ── detail pass: furnace gut, shoulder fires, second horns, tusks, trophies, flame tail ──
  B.mat('bone', { color: 0xd8ceb0 });
  B.add('torso', 'magma', sph(0.125, 12, 8), 0, 0.24, 0.15, 0, 0, 0, 1.05, 1.2, 0.75);
  for (const dx of [-0.105, -0.035, 0.035, 0.105]) B.add('torso', 'plate', cap(0.021, 0.25, 5), dx, 0.24, 0.252 - Math.abs(dx) * 0.42, 0, 0, dx * 1.2);
  B.add('torso', 'iron', tor(0.15, 0.018, TAU, 16, 5), 0, 0.24, 0.2, 0, 0, 0, 1, 1.15, 1);
  B.j('flameA', 'armL', 0.04, 0.15, -0.05, -0.2, 0, -0.25);
  B.j('flameB', 'armR', -0.04, 0.15, -0.05, -0.2, 0, 0.25);
  for (const j of ['flameA', 'flameB']) {
    B.add(j, 'flame', teardrop(0.075, 0.32, 8));
    B.add(j, 'flame', teardrop(0.045, 0.2, 6), 0.07, -0.01, -0.03, 0, 0, -0.3);
    B.add(j, 'flameC', teardrop(0.038, 0.19, 6), 0, 0.02, 0.02);
    B.add(j, 'flameC', sph(0.012, 5, 4), 0.05, 0.42, 0);
    B.add(j, 'flame', sph(0.01, 5, 4), -0.04, 0.5, 0.02);
  }
  for (const s of SIDES) {
    B.add('head', 'horn', tube([s * 0.1, 0.24, -0.06, s * 0.21, 0.33, -0.13, s * 0.23, 0.48, -0.11], 0.032, 10, 7));
    B.add('head', 'horn', cone(0.031, 0.13, 7), s * 0.232, 0.54, -0.1, 0.1, 0, -s * 0.05);
    B.add('head', 'bone', cone(0.024, 0.11, 6), s * 0.078, 0.045, 0.19, -0.15, 0, -s * 0.25);
    B.add('head', 'horn', cone(0.022, 0.07, 5), s * 0.1, 0.235, 0.15, 0.4, 0, -s * 0.3);
    // skull trophies on the belt
    B.add('hips', 'bone', sph(0.056, 10, 8), s * 0.215, -0.02, 0.15, 0, s * 0.5, 0, 0.95, 1, 1.05);
    B.add('hips', 'bone', sph(0.036, 8, 6), s * 0.228, -0.06, 0.175, 0, s * 0.5, 0, 1, 0.7, 0.9);
    B.add('hips', 'dark', sph(0.016, 5, 4), s * 0.215, -0.015, 0.203);
    B.add('hips', 'dark', sph(0.016, 5, 4), s * 0.255, -0.015, 0.182);
    const f = 'fore' + sn(s);
    B.add(f, 'horn', cone(0.03, 0.12, 5), s * 0.13, -0.3, 0, 0, 0, -s * PI / 2);
    B.add(f, 'horn', cone(0.026, 0.1, 5), s * 0.09, -0.3, -0.09, -0.8, 0, -s * PI / 2);
    const sh = 'shin' + sn(s);
    B.add(sh, 'horn', cone(0.04, 0.14, 6), 0, 0.03, 0.12, 0.9, 0, 0);
    B.add(sh, 'iron', tor(0.082, 0.02, TAU, 12, 5), 0, -0.27, 0, PI / 2, 0, 0);
    B.add(sh, 'iron', tor(0.024, 0.008, TAU, 8, 4), s * 0.1, -0.29, 0, 0, 0, 0);
    B.add(sh, 'iron', tor(0.024, 0.008, TAU, 8, 4), s * 0.115, -0.325, 0, 0, PI / 2, 0);
  }
  B.add('hips', 'magma', rbox(0.055, 0.055, 0.012), 0, -0.13, 0.236, -0.06, 0, PI / 4);
  // cleaver: runes and a back spike
  for (const [y, z] of [[0.54, 0.13], [0.63, 0.17], [0.72, 0.13]]) {
    B.add('wpnR', 'magma', sph(0.02, 6, 5), 0.02, y, z, 0, 0, 0, 0.4, 1, 1);
    B.add('wpnR', 'magma', sph(0.02, 6, 5), -0.02, y, z, 0, 0, 0, 0.4, 1, 1);
  }
  B.add('wpnR', 'iron', cone(0.045, 0.16, 5), 0, 0.68, -0.07, -PI / 2, 0, 0);
  B.add('wpnR', 'iron', tor(0.04, 0.012, TAU, 8, 4), 0, 0.4, 0, PI / 2, 0, 0);
  // tail tipped with fire
  {
    let prev = 'hips';
    const tr = [0.11, 0.08, 0.055, 0.035];
    for (let i = 0; i < 3; i++) {
      const n = 'tail' + (i + 1);
      B.j(n, prev, 0, 0, i === 0 ? -0.14 : -0.24, i === 0 ? -0.75 : 0.32, 0, 0);
      const g = limb(tr[i], tr[i + 1], 0.24, 1, 9);
      g.rotateX(PI / 2);
      B.add(n, 'rock', g);
      B.add(n, 'horn', cone(0.035 - i * 0.006, 0.1, 5), 0, tr[i] * 0.85, -0.11, -0.7, 0, 0);
      prev = n;
    }
    B.j('flameT', 'tail3', 0, 0, -0.26, -1.1, 0, 0);
    B.add('flameT', 'flame', teardrop(0.07, 0.28));
    B.add('flameT', 'flameC', teardrop(0.036, 0.16), 0, 0.02, 0.03);
  }

  // ── third pass: folded demon wings, chest chain and padlock, brand, back spines ──
  B.mat('wingM', { accent: 1, color: 0x9a3018, double: true, look: 'leather' });
  for (const s of SIDES) {
    const w = 'dwing' + sn(s);
    B.j(w, 'torso', s * 0.2, 0.66, -0.26, 0.1, s * 0.72, 0);
    // wing plane is local XY: arm up to the wrist, three fingers fanning down, scalloped membrane between
    const m = new THREE.Shape();
    m.moveTo(0, 0);
    m.lineTo(0.42, 0.78);
    m.lineTo(1.0, 0.12);
    m.quadraticCurveTo(0.74, 0.2, 0.74, -0.34);
    m.quadraticCurveTo(0.52, -0.06, 0.4, -0.6);
    m.quadraticCurveTo(0.24, -0.22, 0.02, -0.34);
    m.lineTo(0, 0);
    // The membrane stays within the original spars as the wing flexes.
    for (const [tx, ty] of [[0.2, -0.2], [0.32, -0.31], [0.52, -0.24], [0.64, -0.19], [0.82, 0.09]]) {
      B.add(w, 'horn', tube([0.42 * s, 0.74, 0, (0.19 + tx * 0.5) * s, 0.31 + ty * 0.42, 0.002,
        tx * s, ty, 0.002], 0.006, 10, 4));
    }
    B.add(w, 'wingM', new THREE.ShapeGeometry(m, 5), 0, 0, 0, 0, 0, 0, s, 1, 1);
    B.add(w, 'horn', tube([0, 0, 0, 0.16, 0.46, 0, 0.42, 0.78, 0], 0.04, 10, 7), 0, 0, 0, 0, 0, 0, s, 1, 1);
    for (const [tx, ty, r] of [[1.0, 0.12, 0.022], [0.74, -0.34, 0.02], [0.4, -0.6, 0.018]]) {
      B.add(w, 'horn', rod(0.42, 0.78, 0, tx, ty, 0, r, 6), 0, 0, 0, 0, 0, 0, s, 1, 1);
      B.add(w, 'bone', cone(0.02, 0.07, 5), s * tx, ty - 0.03, 0, PI, 0, 0);
    }
    B.add(w, 'bone', cone(0.034, 0.16, 6), s * 0.43, 0.86, 0, 0, 0, -s * 0.2);
    B.add(w, 'horn', sph(0.055, 8, 6), s * 0.42, 0.78, 0);
    // back spines
    for (let i = 0; i < 4; i++) B.add('torso', 'horn', cone(0.04, 0.2 - i * 0.025, 6), s * 0.07, 0.72 - i * 0.16, -0.3 + (i > 1 ? (i - 1) * 0.05 : 0), -1.2 - i * 0.1, 0, -s * 0.25);
  }
  // heavy chain slung across the chest with a glowing padlock
  B.add('torso', 'iron', tube([0.4, 0.76, 0.1, 0.2, 0.56, 0.37, -0.12, 0.3, 0.34, -0.3, 0.1, 0.16], 0.026, 16, 6));
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    B.add('torso', 'iron', tor(0.04, 0.012, TAU, 8, 4), 0.37 - t * 0.62, 0.73 - t * 0.56, 0.16 + Math.sin(t * PI) * 0.22, 0.4, i % 2 ? PI / 2 : 0.2, 0);
  }
  B.add('torso', 'iron', rbox(0.11, 0.12, 0.05), -0.02, 0.36, 0.385, 0.25, 0, 0.3);
  B.add('torso', 'iron', tor(0.04, 0.012, PI, 5, 10), -0.035, 0.425, 0.365, 0.25, 0, 0.3);
  B.add('torso', 'magma', sph(0.022, 6, 5), -0.02, 0.36, 0.412);
  B.add('torso', 'magma', rbox(0.01, 0.05, 0.01), -0.014, 0.33, 0.41, 0.25, 0, 0.3);
  // molten brand on the left pectoral
  for (const [x, y, len, rz] of [[0.2, 0.58, 0.11, 0], [0.165, 0.6, 0.07, 1.0], [0.235, 0.6, 0.07, -1.0], [0.2, 0.53, 0.08, PI / 2]] as number[][]) {
    B.add('torso', 'magma', rbox(0.012, len, 0.012), x, y, 0.305 - Math.abs(x - 0.2) * 0.5, 0.2, 0.25, rz);
  }

  // Volcanic pauldrons with exposed molten cores between basalt ridges.
  for (const s of SIDES) for (let i = 0; i < 4; i++) {
    const a = 'arm' + sn(s), z = (i - 1.5) * 0.092;
    const h = 0.23 + 0.12 * Math.sin(i);
    B.add(a, 'rock', cone(0.081, h, 5), s * 0.195, 0.108, z, -0.18, 0, -s * 1.06);
    B.add(a, 'magma', cone(0.042, h * 0.83, 5), s * 0.197, 0.142, z, -0.18, 0, -s * 1.06);
  }

  {
    // Barbed wing spars and hot channels along both faces of the cleaver.
    for(const s of SIDES) {
      const j='dwing'+sn(s);
      for(let i=0;i<3;i++) {
        const x=.41+i*.153,y=.773-.171*i;
        B.add(j,'horn',cone(.06,.25-i*.029,6),s*(x+.05),y+.083,.018,0,0,-s*.62);
        B.add(j,'magma',tube([s*x,y,.048,s*(x-.047),y-.169,.029,s*(x+.07),y-.331,.014],.011,7,4));
      }
      B.add('wpnR','magma',tube([s*.035,.452,.108,s*.035,.554,.261,s*.035,.687,.268,s*.035,.789,.16],.014,10,5));
      B.add('wpnR','horn',cone(.045,.219,5),s*.028,.826,.111,-.47,0,-s*.257);
    }
  }
  forkFlames(B, 0.39);
  return B.finish(baseStyle({
    height: 2.35, ring: 0.8, hipY: 0.86, legU: 0.42, hunch: 0.2, stride: 0.45, swing: 0.3, bob: 0.04,
    cadence: 4.4, maxRate: 9, lean: 0.1, lieY: 0.24, attack: 'chop', atkDur: 0.55,
    stance: (P) => {
      P.r('armR', -0.3, 0, -0.3); P.r('foreR', -0.55); P.r('wpnR', 1.2, 0, 0);
      P.r('armL', -0.15, 0, 0.34); P.r('foreL', -0.4);
    },
  }));
}

const BUILDERS: Record<string, () => Blueprint> = {
  [CreatureKind.Scrabbler]: buildScrabbler,
  [CreatureKind.Skitterwing]: buildSkitterwing,
  [CreatureKind.Rattlekin]: buildRattlekin,
  [CreatureKind.Emberling]: buildEmberling,
  [CreatureKind.Gravemage]: buildGravemage,
  [CreatureKind.Thornwitch]: buildThornwitch,
  [CreatureKind.Bonewretch]: buildBonewretch,
  [CreatureKind.HeroKnight]: buildKnight,
  [CreatureKind.HeroArcher]: buildArcher,
  nightleech: buildNightleech,
  forgebrute: buildForgebrute,
  ironhide: buildIronhide,
  ashreaver: buildAshreaver,
};

const blueprintCache = new Map<string, Blueprint>();
function getBlueprint(kind: CreatureKind): Blueprint {
  let bp = blueprintCache.get(kind);
  if (!bp) {
    const build = BUILDERS[kind] ?? buildScrabbler;
    bp = build();
    blueprintCache.set(kind, bp);
  }
  return bp;
}

/** Dev/diagnostic helper: triangle and mesh counts for a creature kind. */
export function rigStats(kind: CreatureKind): { triangles: number; meshes: number; joints: number } {
  const bp = getBlueprint(kind);
  return { triangles: Math.round(bp.tris), meshes: bp.parts.length, joints: bp.joints.length };
}

// ───────────────────────────────────────────────────────── animation ──

interface PoseCtx {
  kind: CreatureKind;
  st: Style;
  t: number;
  ph: number;   // walk phase (radians)
  amt: number;  // walk amplitude 0..1
  seed: number; // per-instance phase offset so crowds do not move in sync
}

/** One attack swing. u = 0..1 progress, w = blend weight. */
function attackOverlay(P: Pose, c: PoseCtx, u: number, w: number): void {
  if (w <= 0.001) return;
  const st = c.st;
  switch (st.attack) {
    case 'chop': {
      const a = key(u, [0, -0.6, 0.38, -2.75, 0.6, -0.5, 1, -0.6]);
      const f = key(u, [0, -0.6, 0.38, -0.95, 0.6, -0.12, 1, -0.6]);
      const wp = key(u, [0, 1.2, 0.38, 1.45, 0.6, 2.05, 1, 1.2]);
      const ty = key(u, [0, 0, 0.38, -0.4, 0.6, 0.45, 1, 0]) * w;
      const tx = key(u, [0, 0, 0.38, -0.16, 0.6, 0.32, 1, 0]) * w;
      P.mix('armR', a, 0, -0.1, w);
      P.mix('foreR', f, 0, 0, w);
      P.mix('wpnR', wp, 0, 0, w);
      P.r('torso', tx, ty, 0);
      P.r('head', -tx * 0.6, -ty * 0.6, 0);
      P.p('body', 0, -0.03 * w * key(u, [0, 0, 0.6, 1, 1, 0]), 0.1 * w * key(u, [0, 0, 0.38, -0.3, 0.6, 1, 1, 0]));
      break;
    }
    case 'thrust': {
      const a = key(u, [0, -0.3, 0.38, 0.5, 0.58, -1.35, 1, -0.3]);
      const f = key(u, [0, -0.6, 0.38, -1.75, 0.58, -0.12, 1, -0.6]);
      const th = key(u, [0, 0.1, 0.38, 1.4, 0.58, 1.52, 1, 0.1]);
      const ty = key(u, [0, 0, 0.38, -0.45, 0.58, 0.35, 1, 0]) * w;
      P.mix('armR', a, 0, -0.12, w);
      P.mix('foreR', f, 0, 0, w);
      P.mix('wpnR', th - a - f, 0, 0, w);
      P.r('torso', 0.2 * w * key(u, [0, 0, 0.58, 1, 1, 0]), ty, 0);
      P.r('head', 0, -ty * 0.7, 0);
      P.p('body', 0, -0.05 * w, 0.2 * w * key(u, [0, 0, 0.38, -0.3, 0.58, 1, 1, 0]));
      P.r('legL', -0.3 * w, 0, 0); P.r('shinL', 0.3 * w, 0, 0); P.r('legR', 0.25 * w, 0, 0);
      break;
    }
    case 'claw': {
      const a = key(u, [0, -0.4, 0.4, -2.5, 0.6, -0.95, 1, -0.4]);
      const z = key(u, [0, 0.22, 0.4, 0.75, 0.6, 0.05, 1, 0.22]);
      const f = key(u, [0, -0.22, 0.4, -0.9, 0.6, -0.2, 1, -0.22]);
      const tx = key(u, [0, 0, 0.4, -0.38, 0.6, 0.42, 1, 0]) * w;
      P.mix('armR', a, 0, -z, w); P.mix('armL', a * 0.92, 0, z, w);
      P.mix('foreR', f, 0, 0, w); P.mix('foreL', f, 0, 0, w);
      P.r('torso', tx, 0, 0);
      P.r('head', -tx * 0.7, 0, 0);
      P.r('jaw', 0.5 * w * key(u, [0, 0, 0.4, 1, 0.75, 0.3, 1, 0]), 0, 0);
      P.p('body', 0, 0.05 * w * key(u, [0, 0, 0.4, 1, 0.6, -1, 1, 0]), 0.16 * w * key(u, [0, 0, 0.4, -0.3, 0.6, 1, 1, 0]));
      break;
    }
    case 'staff': {
      const a = key(u, [0, -0.3, 0.4, -0.95, 0.62, -1.5, 1, -0.3]);
      const f = key(u, [0, -0.9, 0.4, -1.3, 0.62, -0.3, 1, -0.9]);
      const th = key(u, [0, 0, 0.4, -0.3, 0.62, 0.8, 1, 0]);
      P.mix('armR', a, 0, -0.1, w);
      P.mix('foreR', f, 0, 0, w);
      P.mix('wpnR', th - a - f, 0, 0, w);
      P.mix('armL', key(u, [0, -0.2, 0.4, -0.6, 0.62, -1.3, 1, -0.2]), 0, 0.35, w);
      P.mix('foreL', -0.5, 0, 0, w);
      P.r('torso', key(u, [0, 0, 0.4, -0.15, 0.62, 0.2, 1, 0]) * w, 0, 0);
      break;
    }
    case 'whip': {
      const a = key(u, [0, -0.15, 0.4, -2.7, 0.62, -1.15, 1, -0.15]);
      const f = key(u, [0, -0.4, 0.4, -1.1, 0.62, -0.1, 1, -0.4]);
      const th = key(u, [0, 2.2, 0.4, -1.2, 0.62, 1.55, 1, 2.2]);
      P.mix('armR', a, 0, -0.15, w);
      P.mix('foreR', f, 0, 0, w);
      P.mix('wpnR', th - a - f, 0, 0, w);
      for (let i = 1; i <= 5; i++) {
        const lag = i * 0.045;
        const curl = key(u - lag, [0, 0.3, 0.38, -0.55, 0.6, 0.12, 0.75, -0.08, 1, 0.3]);
        P.mix('whip' + i, curl, 0, 0, w);
      }
      const ty = key(u, [0, 0, 0.4, -0.4, 0.62, 0.4, 1, 0]) * w;
      P.r('torso', key(u, [0, 0, 0.4, -0.12, 0.62, 0.2, 1, 0]) * w, ty, 0);
      P.r('head', 0, -ty * 0.7, 0);
      break;
    }
    case 'bow': {
      const d = bowDraw(u);
      P.mix('armL', -PI / 2 + 0.05, 0, 0.3, w);
      P.mix('foreL', -0.05, 0, 0, w);
      P.mix('wpnL', PI / 2, 0, 0, w);
      P.mix('armR', lerp(-1.5, -1.25, d), 0, lerp(0.55, 0.2, d), w);
      P.mix('foreR', lerp(-0.25, -2.05, d), 0, 0, w);
      P.r('torso', -0.08 * w, -0.3 * w, 0);
      P.r('head', 0, 0.26 * w, 0);
      P.r('legL', -0.2 * w, 0, 0.06 * w); P.r('legR', 0.16 * w, 0, -0.06 * w);
      break;
    }
    case 'dive': {
      const k = Math.sin(clamp(u, 0, 1) * PI) * w;
      P.p('body', 0, -0.3 * k, 0.45 * k);
      P.r('body', 0.75 * k, 0, 0);
      P.r('head', -0.5 * k, 0, 0);
      P.r('ab1', -0.55 * k, 0, 0); P.r('ab2', -0.55 * k, 0, 0); P.r('ab3', -0.5 * k, 0, 0);
      P.r('legsF', -0.9 * k, 0, 0);
      break;
    }
  }
}

function bowDraw(u: number): number {
  return key(u, [0, 0, 0.12, 0, 0.62, 1, 0.7, 1, 0.74, 0, 1, 0]);
}

function poseBiped(P: Pose, action: RigAction, c: PoseCtx): void {
  const { st, t, ph, kind } = c;
  const tt = t + c.seed;
  st.stance(P);
  const br = Math.sin(tt * 1.9);
  const skirted = !P.has('legL');
  const shamble = kind === CreatureKind.Bonewretch;
  const brute = kind === CreatureKind.Emberling;
  const H = st.height;

  switch (action) {
    case 'idle':
    default: {
      P.p('torso', 0, br * 0.006, 0);
      P.r('torso', br * 0.018, 0, 0);
      P.r('head', -br * 0.012, Math.sin(tt * 0.55) * 0.22 + Math.sin(tt * 1.3) * 0.05, 0);
      P.r('hips', 0, 0, Math.sin(tt * 0.7) * 0.02);
      P.r('armL', br * 0.02, 0, br * 0.02);
      P.r('armR', br * 0.02, 0, -br * 0.02);
      P.r('foreL', br * 0.03); P.r('foreR', br * 0.02);
      P.r('skirt', 0, 0, Math.sin(tt * 0.7) * 0.012);
      if (shamble) { P.r('torso', 0, 0, Math.sin(tt * 0.9) * 0.05); P.r('armL', Math.sin(tt * 1.1) * 0.08); }
      break;
    }
    case 'walk': {
      const k = c.amt;
      const a = Math.sin(ph);
      const co = Math.cos(ph);
      const S = st.stride * k;
      P.r('legL', -a * S + 0.05 * k, 0, 0);
      P.r('legR', a * S * (shamble ? 0.6 : 1) + 0.05 * k, 0, 0);
      P.r('shinL', (Math.max(0, co) * 1.25 + 0.12) * S, 0, 0);
      P.r('shinR', (Math.max(0, -co) * (shamble ? 0.6 : 1.25) + 0.12) * S, 0, 0);
      P.p('body', 0, Math.cos(ph * 2) * st.bob * 0.5 * k - st.bob * 0.5 * k, 0);
      P.r('armL', a * st.swing * k, 0, 0);
      P.r('armR', -a * st.swing * k * 0.7, 0, 0);
      P.r('foreL', -0.2 * k - Math.max(0, -a) * 0.25 * k);
      P.r('foreR', -Math.max(0, a) * 0.15 * k);
      P.r('torso', st.lean * k, a * 0.09 * k, 0);
      P.r('hips', 0, -a * 0.07 * k, co * 0.035 * k);
      P.r('head', -st.lean * 0.6 * k, -a * 0.04 * k, 0);
      if (skirted) {
        P.r('skirt', 0.05 * k + Math.sin(ph * 2) * 0.035 * k, 0, a * 0.05 * k);
        P.r('body', 0, 0, a * 0.02 * k);
      }
      if (shamble) {
        P.r('torso', 0.06, 0, a * 0.13 * k);
        P.r('head', 0.05, 0, -a * 0.16 * k + 0.1);
        P.r('armL', Math.sin(ph * 2) * 0.08);
      }
      if (brute) { P.r('torso', 0, 0, a * 0.07 * k); P.r('body', 0, 0, -a * 0.03 * k); }
      break;
    }
    case 'dig': {
      const u = fract(tt / 0.85);
      const A = key(u, [0, -0.75, 0.5, -2.75, 0.6, -2.8, 0.74, -0.7, 0.86, -0.85, 1, -0.75]);
      const lean = key(u, [0, 0.3, 0.5, -0.28, 0.6, -0.3, 0.74, 0.5, 1, 0.3]);
      P.set('armR', A, 0, 0.32);
      P.set('armL', A * 0.93, 0, -0.42);
      P.set('foreR', -0.35, 0, 0); P.set('foreL', -0.55, 0, -0.2);
      P.set('wpnR', key(u, [0, 1.95, 0.5, 1.55, 0.74, 2.0, 1, 1.95]), 0, 0);
      P.r('torso', lean, 0, 0);
      P.r('head', -lean * 0.6, 0, 0);
      const crouch = key(u, [0, 0.6, 0.5, 0, 0.74, 1, 1, 0.6]);
      P.p('body', 0, -0.04 * crouch, 0);
      P.r('legL', -0.35 - 0.25 * crouch, 0, 0.05); P.r('shinL', 0.4 + 0.5 * crouch);
      P.r('legR', 0.3 - 0.1 * crouch, 0, -0.05); P.r('shinR', 0.25 + 0.2 * crouch);
      P.r('skirt', 0.05 * crouch, 0, 0);
      break;
    }
    case 'work': {
      if (kind === CreatureKind.Gravemage || kind === CreatureKind.Thornwitch) {
        // reading / gesturing
        const g = Math.sin(tt * 2.2);
        P.set('armL', -0.75, 0, 0.1); P.set('foreL', -1.15, 0, -0.25);
        P.r('armR', Math.sin(tt * 1.4) * 0.06, 0, 0);
        P.r('head', 0.32 + Math.sin(tt * 0.8) * 0.06, 0.18 + g * 0.05, 0);
        P.r('torso', 0.08 + br * 0.015, 0.08, 0);
        if (kind === CreatureKind.Thornwitch) {
          P.set('armR', -1.0 + g * 0.2, 0, -0.3); P.set('foreR', -0.9 - g * 0.3, 0, 0);
        }
      } else {
        const u = fract(tt / 0.5);
        const A = key(u, [0, -0.75, 0.55, -1.75, 0.75, -0.7, 1, -0.75]);
        P.set('armR', A, 0, 0.15);
        P.set('foreR', key(u, [0, -0.5, 0.55, -1.2, 0.75, -0.4, 1, -0.5]), 0, 0);
        P.set('wpnR', 1.7, 0, 0);
        P.set('armL', -0.95, 0, -0.2); P.set('foreL', -0.5, 0, 0);
        const lean = 0.25 + key(u, [0, 0.08, 0.55, -0.06, 0.75, 0.1, 1, 0.08]);
        P.r('torso', lean, 0.1, 0);
        P.r('head', 0.12, -0.05, 0);
        P.p('body', 0, -0.03, 0);
        P.r('legL', -0.3, 0, 0.04); P.r('shinL', 0.5); P.r('legR', 0.15, 0, -0.04); P.r('shinR', 0.25);
      }
      break;
    }
    case 'sleep': {
      P.set('body', 0, 0, PI / 2 + Math.sin(tt * 1.1) * 0.012);
      P.p('body', H * 0.42, st.lieY + Math.sin(tt * 1.1) * 0.008, 0);
      P.r('torso', 0.3 - st.hunch * 0.3 + Math.sin(tt * 1.1) * 0.03, 0, 0);
      P.r('head', 0.3, 0, -0.25);
      P.set('legL', -1.15, 0, 0); P.set('shinL', 1.5, 0, 0);
      P.set('legR', -0.85, 0, 0); P.set('shinR', 1.3, 0, 0);
      P.set('armL', -0.9, 0, -0.2); P.set('foreL', -1.0, 0, 0);
      P.set('armR', -0.6, 0, 0.1); P.set('foreR', -1.2, 0, 0);
      P.set('wpnR', 1.6, 0, 0);
      P.r('skirt', 0.12, 0, 0);
      break;
    }
    case 'ko': {
      P.set('body', -PI / 2, 0, 0);
      P.p('body', 0, st.lieY, H * 0.45);
      P.r('torso', -st.hunch * 0.85, 0, 0.06);
      P.r('head', st.hunch * 0.4 - 0.1, 0.55, 0);
      P.set('armL', -0.1, 0, 1.25); P.set('foreL', -0.4, 0, 0);
      P.set('armR', -0.1, 0, -1.0); P.set('foreR', -0.3, 0, 0);
      P.set('wpnR', 1.57, 0, 0.3);
      P.set('legL', -0.08, 0, 0.26); P.set('shinL', 0.12, 0, 0);
      P.set('legR', -0.05, 0, -0.2); P.set('shinR', 0.3, 0, 0);
      break;
    }
    case 'held': {
      const sw = Math.sin(tt * 2.3);
      P.p('body', 0, 1.3 + Math.sin(tt * 2.1) * 0.05, 0);
      P.set('body', 0.22 + Math.sin(tt * 1.7) * 0.12, Math.sin(tt * 0.9) * 0.25, sw * 0.16);
      P.r('torso', 0.12, 0, -sw * 0.06);
      P.r('head', 0.3, Math.sin(tt * 3.1) * 0.3, 0);
      P.set('armL', 0.1 + Math.sin(tt * 4.3) * 0.25, 0, 0.4 - sw * 0.15); P.set('foreL', -0.35 + Math.sin(tt * 5) * 0.15, 0, 0);
      P.set('armR', 0.1 - Math.sin(tt * 4.3) * 0.25, 0, -0.4 - sw * 0.15); P.set('foreR', -0.35, 0, 0);
      P.set('legL', -0.1 + Math.sin(tt * 6) * 0.35, 0, 0.1); P.set('shinL', 0.6 + Math.cos(tt * 6) * 0.3, 0, 0);
      P.set('legR', -0.1 - Math.sin(tt * 6) * 0.35, 0, -0.1); P.set('shinR', 0.6 - Math.cos(tt * 6) * 0.3, 0, 0);
      P.r('skirt', -0.1 + Math.sin(tt * 2.3 + 1) * 0.1, 0, -sw * 0.12);
      break;
    }
    case 'prisoner': {
      const sway = Math.sin(tt * 0.8);
      if (skirted) P.p('body', 0, -st.hipY * 0.55, 0);
      else P.p('body', 0, -(st.hipY - 0.13 - st.lieY * 0.3), 0);
      P.set('legL', -1.95, 0, 0.16); P.set('shinL', 1.75, 0, 0);
      P.set('legR', -1.8, 0, -0.16); P.set('shinR', 1.5, 0, 0);
      P.r('torso', 0.42 - st.hunch * 0.4 + sway * 0.03, 0, sway * 0.03);
      P.r('head', 0.5, sway * 0.12, 0);
      P.set('armL', -0.75, 0, -0.3); P.set('foreL', -0.8, 0, 0);
      P.set('armR', -0.75, 0, 0.3); P.set('foreR', -0.8, 0, 0);
      P.set('wpnR', 1.9, 0, 0);
      P.r('skirt', 0.1, 0, 0);
      break;
    }
    case 'stunned': {
      const w = tt * 3.4;
      P.set('body', Math.cos(w) * 0.1, 0, Math.sin(w) * 0.12);
      P.p('body', Math.sin(w) * 0.03, -0.035, Math.cos(w) * 0.03);
      P.r('torso', 0.12, 0, -Math.sin(w) * 0.06);
      P.r('head', 0.15 + Math.cos(tt * 4.6) * 0.18, Math.sin(tt * 2.3) * 0.4, Math.sin(tt * 4.6) * 0.3);
      P.set('armL', 0.1, 0, 0.25 + Math.sin(w) * 0.1); P.set('foreL', -0.25, 0, 0);
      P.set('armR', 0.1, 0, -0.25 + Math.sin(w) * 0.1); P.set('foreR', -0.25, 0, 0);
      P.set('wpnR', 2.4, 0, 0);
      P.r('legL', -0.12, 0, 0.1); P.r('shinL', 0.3); P.r('legR', -0.08, 0, -0.1); P.r('shinR', 0.25);
      break;
    }
    case 'eat': {
      const chew = Math.sin(tt * 9);
      const alt = Math.sin(tt * 2.6);
      P.p('body', 0, -0.07, 0);
      P.r('torso', 0.5 - st.hunch * 0.5, 0, 0);
      P.r('head', 0.3 + chew * 0.07, 0, 0);
      P.r('jaw', 0.25 + chew * 0.22, 0, 0);
      P.set('armL', -1.0 - Math.max(0, alt) * 0.5, 0, -0.35); P.set('foreL', -1.5 - Math.max(0, alt) * 0.5, 0, 0);
      P.set('armR', -0.8 - Math.max(0, -alt) * 0.35, 0, 0.3); P.set('foreR', -1.2 - Math.max(0, -alt) * 0.4, 0, 0);
      P.r('legL', -0.45, 0, 0.08); P.r('shinL', 0.8); P.r('legR', -0.35, 0, -0.08); P.r('shinR', 0.65);
      P.r('skirt', 0.08, 0, 0);
      break;
    }
    case 'pray': {
      const bow = Math.sin(tt * 1.2) * 0.5 + 0.5;
      if (skirted) P.p('body', 0, -st.hipY * 0.5, 0);
      else P.p('body', 0, -(st.hipY - st.legU - 0.07), 0);
      P.set('legL', -0.1, 0, 0.08); P.set('shinL', PI / 2 + 0.05, 0, 0);
      P.set('legR', -0.1, 0, -0.08); P.set('shinR', PI / 2 + 0.05, 0, 0);
      P.r('torso', 0.15 + bow * 0.55 - st.hunch * 0.3, 0, 0);
      P.r('head', 0.15 + bow * 0.3, 0, 0);
      P.set('armL', -2.5 + bow * 1.3, 0, 0.3); P.set('foreL', -0.35, 0, 0);
      P.set('armR', -2.5 + bow * 1.3, 0, -0.3); P.set('foreR', -0.35, 0, 0);
      P.set('wpnR', 2.0, 0, 0);
      break;
    }
    case 'attack': {
      const period = st.atkDur * 2.1;
      const u = fract(tt / period) * 2.1;
      P.p('body', 0, -0.035, 0);
      P.r('legL', -0.28, 0, 0.06); P.r('shinL', 0.35);
      P.r('legR', 0.22, 0, -0.06); P.r('shinR', 0.25);
      P.r('torso', 0.06 + br * 0.015, 0, 0);
      const w = u < 1 ? smooth(u / 0.12) * smooth((1 - u) / 0.22) : 0;
      attackOverlay(P, c, Math.min(u, 1), w);
      break;
    }
    case 'cast': {
      const pulse = Math.sin(tt * 5);
      P.set('armR', -2.35 + pulse * 0.06, 0, -0.25); P.set('foreR', -0.35, 0, 0);
      P.set('wpnR', 2.7 + (st.attack === 'whip' ? -1.2 : 0), 0, 0);
      P.set('armL', -1.5 + pulse * 0.08, 0, 0.45); P.set('foreL', -0.5, 0, 0);
      P.r('torso', -0.16, 0, 0);
      P.r('head', -0.22, 0, 0);
      P.p('body', 0, 0.02 + pulse * 0.012, 0);
      P.r('legL', -0.15, 0, 0.08); P.r('legR', 0.12, 0, -0.08);
      break;
    }
  }

  // secondary motion: tails, hair, cloaks, plumes
  const lying = action === 'sleep' || action === 'ko';
  const wa = action === 'walk' ? Math.sin(ph) * c.amt : 0;
  if (P.has('tail1')) {
    const n = kind === CreatureKind.Rattlekin ? 5 : 3;
    const amp = lying ? 0.03 : action === 'held' ? 0.3 : 0.16;
    for (let i = 1; i <= n; i++) {
      P.r('tail' + i, 0, Math.sin(tt * 1.6 - i * 0.7) * amp + wa * 0.14, 0);
    }
    if (action === 'ko') { P.r('tail1', -1.0, 0.5, 0); P.r('tail2', -0.3, 0.3, 0); }
    else if (action === 'sleep') { for (let i = 1; i <= n; i++) P.r('tail' + i, 0.05, -0.45, 0); }
    else if (action === 'held') { P.r('tail1', -0.5, 0, 0); P.r('tail2', -0.3, 0, 0); }
    else if (action === 'prisoner' || action === 'pray') { P.r('tail1', 0.55, 0.3, 0); P.r('tail2', 0.0, 0.5, 0); P.r('tail3', 0, 0.5, 0); }
    if (kind === CreatureKind.Rattlekin && (action === 'attack' || action === 'stunned' || (action === 'idle' && Math.sin(tt * 0.9) > 0.75))) {
      P.r('tail5', Math.sin(tt * 48) * 0.22, Math.cos(tt * 44) * 0.22, 0);
      P.r('tail4', 0.15, 0, 0);
    }
  }
  if (P.has('hair')) {
    P.r('hair', lying ? 0 : 0.03 + Math.abs(wa) * 0.12 + br * 0.015, 0, lying ? 0 : Math.sin(tt * 1.3) * 0.04 - wa * 0.06);
    if (action === 'held') P.r('hair', -0.25, 0, Math.sin(tt * 2.3) * 0.15);
  }
  if (P.has('cloak')) {
    P.r('cloak', lying ? -0.05 : 0.04 + (action === 'walk' ? 0.22 * c.amt + Math.sin(ph * 2) * 0.05 : 0) + br * 0.012, 0, lying ? 0 : Math.sin(tt * 1.1) * 0.025);
    if (action === 'held') P.r('cloak', -0.2, 0, Math.sin(tt * 2.3) * 0.12);
    if (action === 'prisoner' || action === 'pray') P.r('cloak', -0.3, 0, 0);
  }
  for (const s of SIDES) {
    const w = 'dwing' + sn(s);
    if (P.has(w)) P.r(w, lying ? 0.4 : Math.sin(tt * 1.3) * 0.04, s * (lying ? 0.45 : (action === 'attack' ? -0.3 : 0) + Math.sin(tt * 1.3 + 0.6) * 0.07), 0);
  }
  if (P.has('plume')) P.r('plume', lying ? 0 : (action === 'walk' ? -0.12 * c.amt : 0) + Math.sin(tt * 2.2) * 0.04, 0, lying ? 0 : Math.sin(tt * 1.7) * 0.05);
  if (P.has('tabF')) {
    const lf = action === 'walk' ? c.amt : 0;
    const legF = Math.max(0, Math.abs(Math.sin(ph))) * st.stride * lf;
    P.r('tabF', lying ? 0 : -legF * 0.75 + br * 0.01, 0, 0);
    P.r('tabB', lying ? 0 : legF * 0.6, 0, 0);
    if (action === 'prisoner') { P.r('tabF', -1.5, 0, 0); P.r('tabB', 0.9, 0, 0); }
    if (action === 'pray') { P.r('tabB', 1.2, 0, 0); }
    if (action === 'sleep') { P.r('tabF', -0.9, 0, 0); }
  }
  if (P.has('earL')) {
    const tw = Math.max(0, Math.sin(tt * 2.1 + 1) - 0.8) * 5;
    P.r('earL', 0, tw * 0.25 + wa * 0.1, br * 0.03 + Math.abs(wa) * -0.12);
    P.r('earR', 0, -tw * 0.1 + wa * 0.1, -br * 0.03 + Math.abs(wa) * 0.12);
    if (lying || action === 'prisoner') { P.r('earL', 0, 0, -0.45); P.r('earR', 0, 0, 0.45); }
  }
  if (P.has('jaw') && kind === CreatureKind.Bonewretch) {
    const chat = action === 'attack' || action === 'stunned' || Math.sin(tt * 0.8) > 0.6;
    P.r('jaw', lying ? 0.35 : chat ? 0.14 + Math.sin(tt * 22) * 0.12 : 0.03, 0, 0);
  }
  if (P.has('whip1') && action !== 'attack') {
    for (let i = 1; i <= 5; i++) P.r('whip' + i, Math.sin(tt * 1.7 - i * 0.8) * 0.06, 0, Math.sin(tt * 1.3 - i * 0.6) * 0.07 + wa * 0.05);
  }
}

function poseSkitter(P: Pose, action: RigAction, c: PoseCtx): void {
  const tt = c.t + c.seed;
  const hov = c.st.hover;
  let y = hov + Math.sin(tt * 2.3) * 0.07;
  let flapHz = 9;
  let flapAmp = 0.75;
  let fold = 0;     // 0 = spread, 1 = folded along the back
  let droop = 0;    // wings sagging below horizontal
  let pitch = 0.06;
  let roll = 0;
  let yaw = 0;
  let px = 0;
  let pz = 0;
  let headX = 0;
  let legs = 0.25 + Math.sin(tt * 3.1) * 0.1;
  let curl = Math.sin(tt * 2.3 + 1) * 0.06;

  switch (action) {
    case 'walk': pitch = 0.32; flapHz = 11; legs = 0.8; curl = 0.12; y = hov + Math.sin(tt * 4) * 0.04; roll = Math.sin(tt * 3) * 0.08; break;
    case 'dig':
    case 'work': {
      const peck = Math.sin(tt * 8);
      y = 0.62 + Math.sin(tt * 2.3) * 0.03; pitch = 0.45 + peck * 0.2; headX = 0.2 + peck * 0.25; pz = peck * 0.05; legs = -0.5 + peck * 0.3; break;
    }
    case 'eat': {
      const peck = Math.sin(tt * 7);
      y = 0.26; flapAmp = 0.12; flapHz = 3; fold = 0.75; pitch = 0.3 + peck * 0.12; headX = 0.35 + peck * 0.3; legs = -0.2; break;
    }
    case 'sleep': y = 0.19 + Math.sin(tt * 1.1) * 0.01; flapAmp = 0; fold = 1; pitch = 0.1; headX = 0.5; legs = -0.9; curl = 0.2; break;
    case 'ko': y = 0.17; flapAmp = 0; roll = PI; droop = -0.12; fold = 0.25; legs = -1.3 + Math.sin(tt * 9) * 0.03; headX = -0.3; curl = -0.1; break;
    case 'held': y = 1.3 + Math.sin(tt * 2.1) * 0.05; flapAmp = 0.3; flapHz = 15; pitch = 0.5 + Math.sin(tt * 1.7) * 0.15; roll = Math.sin(tt * 2.3) * 0.25; yaw = Math.sin(tt * 0.9) * 0.3; legs = Math.sin(tt * 7) * 0.5; curl = 0.25; droop = 0.2; break;
    case 'prisoner': y = 0.22; flapAmp = 0.02; flapHz = 2; droop = 0.5; fold = 0.35; pitch = 0.22; headX = 0.5 + Math.sin(tt * 0.8) * 0.08; legs = -0.9; curl = 0.25; break;
    case 'stunned': y = 0.75 + Math.sin(tt * 5) * 0.12; flapAmp = 0.45; flapHz = 6; roll = Math.sin(tt * 3.4) * 0.45; pitch = Math.cos(tt * 3.4) * 0.35; yaw = tt * 2.5; px = Math.sin(tt * 3.4) * 0.12; pz = Math.cos(tt * 3.4) * 0.12; headX = Math.sin(tt * 6) * 0.3; break;
    case 'pray': y = 0.5 + Math.sin(tt * 1.2) * 0.04; flapHz = 6; flapAmp = 0.45; pitch = 0.55 + Math.sin(tt * 1.2) * 0.15; headX = 0.4; legs = 0.9; break;
    case 'attack':
    case 'cast': {
      const period = c.st.atkDur * 2.1;
      const u = fract(tt / period) * 2.1;
      flapHz = 11;
      if (u < 1) attackOverlay(P, c, u, 1);
      break;
    }
    default: headX = Math.sin(tt * 0.9) * 0.1; yaw = Math.sin(tt * 0.6) * 0.12; break;
  }

  P.p('body', px, y, pz);
  P.r('body', pitch, yaw, roll);
  P.r('head', headX - pitch * 0.5, action === 'idle' ? Math.sin(tt * 0.7) * 0.25 : 0, 0);
  const flap = Math.sin(tt * TAU * flapHz);
  const flap2 = Math.sin(tt * TAU * flapHz - 1.1);
  for (const s of SIDES) {
    P.r('wingF' + sn(s), 0, s * fold * 1.25, s * ((0.28 + flap * flapAmp) * (1 - fold) - droop + fold * 0.12));
    P.r('wingH' + sn(s), 0, s * fold * 0.8, s * ((0.12 + flap2 * flapAmp * 0.8) * (1 - fold) - droop * 1.1 + fold * 0.05));
  }
  P.r('legsF', legs, 0, 0);
  P.r('legsB', legs * 0.8 + 0.1, 0, 0);
  P.r('ab1', curl, Math.sin(tt * 1.9) * 0.05, 0);
  P.r('ab2', curl, Math.sin(tt * 1.9 - 0.6) * 0.07, 0);
  P.r('ab3', curl, Math.sin(tt * 1.9 - 1.2) * 0.09, 0);
}

// ──────────────────────────────────────────────────── overlay assets ──

let ringGeo: THREE.BufferGeometry | null = null;
function getRingGeometry(): THREE.BufferGeometry {
  if (ringGeo) return ringGeo;
  const parts: THREE.BufferGeometry[] = [];
  const n = 10;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU;
    parts.push(new THREE.RingGeometry(0.88, 1.0, 6, 1, a0, (TAU / n) * 0.66).toNonIndexed());
  }
  parts.push(new THREE.RingGeometry(0.78, 0.81, 48, 1).toNonIndexed());
  const g = mergeGeometries(parts, false) ?? new THREE.RingGeometry(0.88, 1, 32);
  g.rotateX(-PI / 2);
  ringGeo = g;
  return g;
}

const HP_W = 128;
const HP_H = 32;
const FLASH_HEAL = new THREE.Color(0x40ff70);
const FLASH_FEAST = new THREE.Color(0xffb040);
const FLASH_HIT = new THREE.Color(0xff5a48);
const FLASH_HIT_W = new THREE.Color(0xffffff);
const RING_FRIEND = 0xffc83a;
const RING_HOSTILE = 0xbfe4ff;
const _c1 = new THREE.Color();
const _c2 = new THREE.Color();

interface RigMat {
  mat: THREE.MeshStandardMaterial;
  key: string;
  baseE: THREE.Color;
  baseI: number;
  pulse: number;
  flashGain: number;
}

// ──────────────────────────────────────────────────────── CreatureRig ──

export class CreatureRig {
  readonly root: THREE.Group;
  readonly height: number;

  private readonly kind: CreatureKind;
  private readonly bp: Blueprint;
  private readonly joints: THREE.Group[] = [];
  private readonly jmap = new Map<string, THREE.Group>();
  private readonly mats: RigMat[] = [];
  private readonly matByKey = new Map<string, RigMat>();
  private readonly cur: Pose;
  private readonly from: Pose;
  private readonly out: Pose;
  private readonly ctx: PoseCtx;

  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private hpSprite: THREE.Sprite | null = null;
  private hpMat: THREE.SpriteMaterial | null = null;
  private hpTex: THREE.CanvasTexture | null = null;
  private hpCanvas: HTMLCanvasElement | null = null;
  private hpKey = '';

  private action: RigAction | null = null;
  private blend = 1;
  private phase = 0;
  private atkT = -1;
  private hitT = 0;
  private tintAmt = 0;
  private tintKind: 'heal' | 'feast' = 'heal';
  private eyeGlow = 1;
  private castGlow = 0;
  private lift = 0;
  private disposed = false;
  private isChampion = false;
  private readonly pick = [0, 0, 0];

  /**
   * @param look optional seed. Two rigs of the same kind with different seeds differ in livery,
   *   build, headgear and eye colour; the same seed always gives the same individual. Omit for
   *   the canonical look.
   */
  constructor(kind: CreatureKind, look?: number) {
    this.kind = kind;
    const bp = (this.bp = getBlueprint(kind));
    this.height = bp.style.height;
    this.root = new THREE.Group();
    this.root.name = 'rig:' + kind;

    for (const jd of bp.joints) {
      const g = new THREE.Group();
      g.name = jd.name;
      g.position.set(jd.pos[0], jd.pos[1], jd.pos[2]);
      g.rotation.set(jd.rot[0], jd.rot[1], jd.rot[2]);
      (jd.parent < 0 ? this.root : this.joints[jd.parent]).add(g);
      this.joints.push(g);
      this.jmap.set(jd.name, g);
    }
    for (const part of bp.parts) {
      let rm = this.matByKey.get(part.mat);
      if (!rm) {
        const mat = makeMaterial(part.mat, bp.mats[part.mat]);
        rm = { mat, key: part.mat, baseE: mat.emissive.clone(), baseI: mat.emissiveIntensity, pulse: 1, flashGain: mat.emissiveMap ? 2.5 : 1 };
        this.matByKey.set(part.mat, rm);
        this.mats.push(rm);
      }
      const mesh = new THREE.Mesh(part.geo, rm.mat);
      mesh.castShadow = part.shadow;
      mesh.receiveShadow = false;
      if (rm.mat.transparent) mesh.renderOrder = 2;
      this.joints[part.joint].add(mesh);
    }

    const n = bp.joints.length;
    this.cur = new Pose(bp.index, n);
    this.from = new Pose(bp.index, n);
    this.out = new Pose(bp.index, n);
    this.ctx = { kind, st: bp.style, t: 0, ph: 0, amt: 1, seed: Math.random() * 20 };
    this.phase = Math.random() * TAU;

    this.ringMat = new THREE.MeshBasicMaterial({
      color: RING_FRIEND, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false,
    });
    this.ring = new THREE.Mesh(getRingGeometry(), this.ringMat);
    this.ring.position.y = 0.05;
    this.ring.scale.setScalar(bp.style.ring);
    this.ring.renderOrder = 900;
    this.ring.visible = false;
    this.ring.castShadow = false;
    this.ring.receiveShadow = false;
    this.root.add(this.ring);

    for (const name of ['sack', 'tome', 'arrow']) {
      const j = this.jmap.get(name);
      if (j) j.visible = false;
    }
    const str = this.jmap.get('string');
    if (str) str.scale.z = 0.001;
    this.applyLook(look);
  }

  /** Per-individual variation. Joints named opt* are optional extras, alt* are exclusive choices, champ* are champion-only. */
  private applyLook(look?: number): void {
    const bp = this.bp;
    const rnd = look === undefined || !Number.isFinite(look) ? null : mulberry((Math.floor(look) ^ 0x9e3779b9) >>> 0);
    if (rnd) for (let i = 0; i < 3; i++) rnd();
    for (let c = 0; c < 3; c++) {
      const n = bp.accents[c].length;
      this.pick[c] = rnd && n ? Math.min(n - 1, Math.floor(rnd() * n)) : 0;
    }
    if (bp.tie.length > 1) {
      const lead = this.pick[bp.tie[0] - 1];
      for (const ch of bp.tie) this.pick[ch - 1] = Math.min(lead, Math.max(0, bp.accents[ch - 1].length - 1));
    }
    this.setAccents(this.pick.map((i, c) => bp.accents[c][i] ?? null));

    const alts: THREE.Group[] = [];
    const rolls = new Map<string, boolean>();
    for (const j of this.joints) {
      if (j.name.startsWith('champ')) j.visible = false;
      else if (j.name.startsWith('alt')) alts.push(j);
      else if (j.name.startsWith('opt') || j.name.startsWith('rare')) {
        // left/right twins (optSpotL, optSpotR) share one roll
        const stem = j.name.replace(/[LR]$/, '');
        let on = rolls.get(stem);
        if (on === undefined) {
          on = j.name.startsWith('opt') ? (rnd ? rnd() < 0.62 : true) : rnd ? rnd() < 0.26 : false;
          rolls.set(stem, on);
        }
        j.visible = on;
      }
    }
    const groups = new Map<string, THREE.Group[]>();
    for (const j of alts) {
      const g = j.name.slice(0, -1);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(j);
    }
    for (const list of groups.values()) {
      const keep = rnd ? Math.min(list.length - 1, Math.floor(rnd() * list.length)) : 0;
      list.forEach((j, i) => (j.visible = i === keep));
    }
    if (!rnd) return;

    // build: overall size, girth and head size
    const size = 0.94 + rnd() * 0.13;
    const girth = 0.96 + rnd() * 0.1;
    this.joints[0].scale.set(size * girth, size, size * girth);
    this.jmap.get('head')?.scale.setScalar(0.96 + rnd() * 0.11);
    // complexion: a small brightness and warmth shift on everything that is not an accent
    const b = 0.92 + rnd() * 0.14;
    const w = (rnd() - 0.5) * 0.07;
    for (const m of this.mats) {
      const u = m.mat.userData.rigU as RigUniforms | undefined;
      if (u && (m.key === MATTE || m.key === MATTE_D)) u.uRigTint.value.setRGB(b * (1 + w), b, b * (1 - w));
    }
    if (bp.hues.length) {
      const h = bp.hues[Math.min(bp.hues.length - 1, Math.floor(rnd() * bp.hues.length))];
      if (h !== 0) {
        for (const m of this.mats) {
          const def = bp.mats[m.key];
          if (!def || def.emissive === undefined || m.key === 'eye' || m.key === 'gold' || m.key === 'gem') continue;
          m.baseE.offsetHSL(h, 0, 0);
          m.mat.emissive.copy(m.baseE);
          if (def.noShadow) m.mat.color.offsetHSL(h, 0, 0);
        }
      }
    }
    if (bp.eyes.length) {
      const [col, em] = bp.eyes[Math.min(bp.eyes.length - 1, Math.floor(rnd() * bp.eyes.length))];
      const eye = this.matByKey.get('eye');
      if (eye) {
        eye.mat.color.setHex(col);
        eye.baseE.setHex(em);
        eye.mat.emissive.setHex(em);
      }
    }
  }

  private setAccents(cols: (number | null)[]): void {
    const bp = this.bp;
    for (const m of this.mats) {
      const u = m.mat.userData.rigU as RigUniforms | undefined;
      if (u) cols.forEach((c, i) => { if (c !== null) u.uRigAcc.value[i].setHex(c); });
      const def = bp.mats[m.key];
      if (def?.accent && !isMatte(def)) {
        const c = cols[def.accent - 1];
        const base = bp.accents[def.accent - 1][0];
        if (c === null || base === undefined) continue;
        _c1.setHex(def.color);
        _c2.setHex(base);
        m.mat.color.setHex(c);
        m.mat.color.r *= _c1.r / Math.max(1e-4, _c2.r);
        m.mat.color.g *= _c1.g / Math.max(1e-4, _c2.g);
        m.mat.color.b *= _c1.b / Math.max(1e-4, _c2.b);
        if (def.emissive !== undefined && def.opacity !== undefined) {
          m.baseE.copy(m.mat.color).multiplyScalar(0.5);
          m.mat.emissive.copy(m.baseE);
        }
      }
    }
  }

  private applyChampion(): void {
    this.isChampion = true;
    const ch = this.bp.champion;
    for (const j of this.joints) {
      if (j.name.startsWith('champ')) j.visible = true;
      else if (j.name.startsWith('rare')) j.visible = false;
    }
    if (!ch) return;
    this.setAccents(ch.accents);
    for (const [key, hex] of Object.entries(ch.mats)) this.matByKey.get(key)?.mat.color.setHex(hex);
  }

  /** Make the walk/idle cycles deterministic (used by the dev viewer). */
  setSeed(seed: number): void {
    this.ctx.seed = seed;
    this.phase = seed;
  }

  triggerAttack(): void {
    this.atkT = 0;
  }

  triggerHit(): void {
    this.hitT = 0.15;
  }

  update(s: RigState): void {
    if (this.disposed) return;
    try {
      this.step(s);
    } catch {
      /* never throw from update() */
    }
  }

  private step(s: RigState): void {
    const st = this.bp.style;
    const t = fin(s.time);
    const dt = clamp(fin(s.dt), 0, 0.1);
    const speed = Math.max(0, fin(s.moveSpeed));
    const action: RigAction = s.action ?? 'idle';
    const c = this.ctx;
    if (s.champion && !this.isChampion) this.applyChampion();

    if (action !== this.action) {
      if (this.action !== null) {
        this.from.copy(this.out);
        this.blend = 0;
      }
      this.action = action;
    }
    if (this.blend < 1) this.blend = Math.min(1, this.blend + dt / 0.15);

    // walk phase driven by distance travelled
    const ws = action === 'walk' ? (speed > 0.05 ? speed : 2.2) : speed;
    this.phase += Math.min(ws * st.cadence, st.maxRate) * dt;
    if (this.phase > 1e4) this.phase -= Math.floor(this.phase / TAU) * TAU;
    c.t = t;
    c.ph = this.phase;
    c.amt = clamp(ws / 1.4, 0.45, 1);

    const P = this.cur;
    P.clear();
    if (this.kind === CreatureKind.Skitterwing) poseSkitter(P, action, c);
    else poseBiped(P, action, c);

    // Weight transfers through the root before the shoulders follow.
    // No offset is applied to world coordinates or incapacitated poses.
    if (action === 'idle' || action === 'walk') {
      const load = clamp(st.height * 0.46, 0.4, 1.15);
      const shift = action === 'walk' ? Math.sin(c.ph) * c.amt : Math.sin(t * 1.68 + c.seed) * 0.33;
      P.r('body', 0, 0.036 * shift, -0.034 * shift / load);
      P.p('body', 0.014 * shift * load, 0, 0);
    }
    const O = this.out;
    if (this.blend < 1) O.mixFrom(this.from, P, smooth(this.blend));
    else O.copy(P);

    // one-shot attack layered on top
    let atkU = -1;
    if (this.atkT >= 0) {
      this.atkT += dt;
      atkU = this.atkT / st.atkDur;
      if (atkU >= 1) {
        this.atkT = -1;
        atkU = -1;
      } else if (action !== 'attack') {
        const w = smooth(atkU / 0.12) * smooth((1 - atkU) / 0.22);
        attackOverlay(O, c, atkU, w);
      }
    }
    if (action === 'attack' || action === 'cast') {
      const u = fract((t + c.seed) / (st.atkDur * 2.1)) * 2.1;
      if (u < 1 && action === 'attack') atkU = u;
    }

    // hit recoil
    let hit = 0;
    if (this.hitT > 0) {
      this.hitT = Math.max(0, this.hitT - dt);
      hit = this.hitT / 0.15;
      O.p('body', 0, 0, -0.09 * hit);
      O.r('body', -0.14 * hit, 0, 0);
      O.r('head', -0.2 * hit, 0, 0);
    }

    // apply to joints
    const defs = this.bp.joints;
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      const j = this.joints[i];
      j.rotation.set(d.rot[0] + O.rot[i * 3], d.rot[1] + O.rot[i * 3 + 1], d.rot[2] + O.rot[i * 3 + 2]);
      j.position.set(d.pos[0] + O.pos[i * 3], d.pos[1] + O.pos[i * 3 + 1], d.pos[2] + O.pos[i * 3 + 2]);
    }

    this.extras(s, action, t + c.seed, dt, atkU);
    this.updateMaterials(s, t, dt, hit);

    // overlays
    const selected = !!s.selected;
    this.ring.visible = selected;
    if (selected) {
      this.ring.rotation.y = t * 0.6;
      const pulse = 1 + Math.sin(t * 4) * 0.03;
      this.ring.scale.setScalar(st.ring * pulse);
      this.ringMat.color.setHex(s.hostile ? RING_HOSTILE : RING_FRIEND);
    }
    const bodyY = O.getY('body') - st.hover;
    const targetLift = bodyY > 0.2 ? bodyY : bodyY < -0.2 || action === 'sleep' || action === 'ko' ? -st.height * 0.45 : 0;
    this.lift += (targetLift - this.lift) * (1 - Math.exp(-dt * 10));
    this.updateHp(s);
  }

  private extras(s: RigState, action: RigAction, tt: number, dt: number, atkU: number): void {
    const J = this.jmap;
    const k = 1 - Math.exp(-dt * 12);
    const sack = J.get('sack');
    if (sack) {
      const want = s.carrying ? 1 : 0;
      const cur = sack.visible ? sack.scale.x : 0;
      const v = cur + (want - cur) * k;
      sack.visible = v > 0.03;
      sack.scale.setScalar(Math.max(0.03, v) * (1 + Math.sin(tt * 6) * 0.015));
    }
    const tome = J.get('tome');
    if (tome) {
      const want = action === 'work' ? 1 : 0;
      const cur = tome.visible ? tome.scale.x : 0;
      const v = cur + (want - cur) * k;
      tome.visible = v > 0.03;
      tome.scale.setScalar(Math.max(0.03, v));
      tome.position.y = this.bp.joints[this.bp.index.get('tome') ?? 0].pos[1] + Math.sin(tt * 2) * 0.012;
    }
    // flames flicker
    for (const [name, sp] of [['flameA', 0], ['flameB', 1.7], ['flameH', 3.1], ['flameT', 4.4]] as [string, number][]) {
      const f = J.get(name);
      if (!f) continue;
      const dim = action === 'sleep' ? 0.45 : action === 'ko' ? 0.18 : action === 'prisoner' ? 0.6 : action === 'attack' || atkU >= 0 ? 1.25 : 1;
      const n = Math.sin(tt * 13 + sp) * 0.5 + Math.sin(tt * 21.7 + sp * 2) * 0.3 + Math.sin(tt * 5.3 + sp) * 0.2;
      const target = dim * (1 + n * 0.22);
      f.scale.y += (target - f.scale.y) * Math.min(1, k * 2);
      const w = dim * (1 - n * 0.1);
      f.scale.x = f.scale.z = lerp(f.scale.x, clamp(w, 0.15, 1.3), Math.min(1, k * 2));
      f.rotation.z += Math.sin(tt * 9 + sp) * 0.06;
    }
    // soul orb
    const orb = J.get('orb');
    if (orb) {
      const od = this.bp.joints[this.bp.index.get('orb') ?? 0];
      const want = action === 'cast' || atkU >= 0 ? 1 : action === 'work' ? 0.35 : 0;
      this.castGlow += (want - this.castGlow) * k;
      const dead = action === 'ko' || action === 'sleep';
      orb.position.y = od.pos[1] + (dead ? -0.02 : Math.sin(tt * 2.4) * 0.03 + 0.02);
      orb.scale.setScalar((dead ? 0.7 : 1) * (1 + Math.sin(tt * 5) * 0.05 + this.castGlow * 0.45));
      const halo = J.get('halo');
      if (halo) {
        halo.rotation.y = tt * (1.5 + this.castGlow * 5);
        halo.rotation.x = Math.sin(tt * 0.9) * 0.3;
      }
    }
    // bow string + arrow
    const str = J.get('string');
    if (str) {
      const d = atkU >= 0 ? bowDraw(atkU) : 0;
      const wgt = atkU >= 0 ? smooth(atkU / 0.12) : 0;
      str.scale.z = Math.max(0.001, d * 0.4 * wgt);
      const arrow = J.get('arrow');
      if (arrow) {
        arrow.visible = atkU >= 0.08 && atkU < 0.72;
        arrow.position.z = -0.2 - d * 0.4 * wgt + 0.5;
      }
    }
  }

  private updateMaterials(s: RigState, t: number, dt: number, hit: number): void {
    const action = this.action;
    const k = 1 - Math.exp(-dt * 8);
    const asleep = action === 'sleep' || action === 'ko';
    this.eyeGlow += ((asleep ? 0.06 : 1) - this.eyeGlow) * k;
    if (s.tint === 'heal' || s.tint === 'feast') this.tintKind = s.tint;
    this.tintAmt += ((s.tint ? 1 : 0) - this.tintAmt) * k;
    if (this.tintAmt < 0.004) this.tintAmt = 0;

    let flash = 0;
    const fc = _c1;
    if (hit > 0) {
      flash = 0.75 * hit;
      fc.copy(FLASH_HIT).lerp(FLASH_HIT_W, hit * hit);
    } else if (this.tintAmt > 0) {
      flash = this.tintAmt * (0.3 + 0.14 * Math.sin(t * 9));
      fc.copy(this.tintKind === 'heal' ? FLASH_HEAL : FLASH_FEAST);
    }
    const tt = t + this.ctx.seed;
    for (const m of this.mats) {
      let pulse = 1;
      switch (m.key) {
        case 'eye': pulse = this.eyeGlow * (1 + Math.sin(tt * 3.1) * 0.08); break;
        case 'rock': pulse = (asleep ? 0.3 : 1) * (0.82 + Math.sin(tt * 2.1) * 0.18 + (action === 'attack' ? 0.3 : 0)); break;
        case 'magma': pulse = (asleep ? 0.35 : 1) * (0.9 + Math.sin(tt * 2.1 + 0.5) * 0.12); break;
        case 'flame':
        case 'flameC': pulse = (asleep ? 0.5 : 1) * (0.9 + Math.sin(tt * 17) * 0.1); break;
        case 'orb': pulse = (asleep ? 0.3 : 1) * (0.9 + Math.sin(tt * 5) * 0.1 + this.castGlow * 0.6); break;
        case 'halo': pulse = (asleep ? 0.2 : 1) * (0.9 + Math.sin(tt * 3.3) * 0.1 + this.castGlow * 0.5); break;
        case 'gold': pulse = 0.85 + Math.sin(tt * 6) * 0.15; break;
        default: break;
      }
      const mat = m.mat;
      if (flash > 0) {
        _c2.copy(m.baseE).multiplyScalar(m.baseI * pulse);
        _c2.lerp(fc, Math.min(1, flash));
        if (m.flashGain !== 1) _c2.multiplyScalar(lerp(1, m.flashGain, Math.min(1, flash)));
        mat.emissive.copy(_c2);
        mat.emissiveIntensity = 1;
      } else {
        mat.emissive.copy(m.baseE);
        mat.emissiveIntensity = m.baseI * pulse;
      }
    }
  }

  private updateHp(s: RigState): void {
    if (!s.showHp) {
      if (this.hpSprite) this.hpSprite.visible = false;
      return;
    }
    if (!this.hpSprite) {
      if (typeof document === 'undefined') return;
      const cv = document.createElement('canvas');
      cv.width = HP_W;
      cv.height = HP_H;
      this.hpCanvas = cv;
      this.hpTex = new THREE.CanvasTexture(cv);
      this.hpTex.colorSpace = THREE.SRGBColorSpace;
      this.hpTex.minFilter = THREE.LinearFilter;
      this.hpTex.generateMipmaps = false;
      this.hpMat = new THREE.SpriteMaterial({ map: this.hpTex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false, fog: false });
      this.hpSprite = new THREE.Sprite(this.hpMat);
      this.hpSprite.scale.set(1.0, 0.25, 1);
      this.hpSprite.renderOrder = 950;
      this.hpSprite.castShadow = false;
      this.hpSprite.receiveShadow = false;
      this.root.add(this.hpSprite);
    }
    const spr = this.hpSprite;
    spr.visible = true;
    spr.position.set(0, this.height + 0.32 + this.lift, 0);
    const hp = clamp(fin(s.hpFrac, 1), 0, 1);
    const lvl = clamp(Math.round(fin(s.level, 1)), 1, 99);
    const keyStr = Math.round(hp * 48) + '|' + lvl + '|' + (s.hostile ? 1 : 0);
    if (keyStr === this.hpKey || !this.hpCanvas || !this.hpTex) return;
    this.hpKey = keyStr;
    const g = this.hpCanvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, HP_W, HP_H);
    const badge = lvl > 1;
    const x0 = badge ? 30 : 6;
    const x1 = HP_W - 6;
    const y0 = 10;
    const h = 12;
    const rr = (x: number, y: number, w: number, hh: number, r: number): void => {
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + hh, r);
      g.arcTo(x + w, y + hh, x, y + hh, r);
      g.arcTo(x, y + hh, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.closePath();
    };
    g.fillStyle = 'rgba(10,8,12,0.88)';
    rr(x0 - 3, y0 - 3, x1 - x0 + 6, h + 6, 6);
    g.fill();
    g.fillStyle = s.hostile ? '#3a1414' : '#14301a';
    rr(x0, y0, x1 - x0, h, 4);
    g.fill();
    const fw = Math.max(0, (x1 - x0) * hp);
    if (fw > 1) {
      const grad = g.createLinearGradient(0, y0, 0, y0 + h);
      if (s.hostile) {
        grad.addColorStop(0, '#ff8a70');
        grad.addColorStop(0.5, '#e8402e');
        grad.addColorStop(1, '#a81c18');
      } else if (hp < 0.3) {
        grad.addColorStop(0, '#ffd070');
        grad.addColorStop(0.5, '#f09a20');
        grad.addColorStop(1, '#b06010');
      } else {
        grad.addColorStop(0, '#a8ff88');
        grad.addColorStop(0.5, '#48d848');
        grad.addColorStop(1, '#1e8a2a');
      }
      g.fillStyle = grad;
      rr(x0, y0, Math.max(fw, 5), h, 4);
      g.fill();
    }
    if (badge) {
      g.fillStyle = 'rgba(10,8,12,0.92)';
      g.beginPath();
      g.arc(15, 16, 13, 0, TAU);
      g.fill();
      g.strokeStyle = s.hostile ? '#bfe4ff' : '#ffc83a';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(15, 16, 11.5, 0, TAU);
      g.stroke();
      g.fillStyle = s.hostile ? '#e8f4ff' : '#ffe08a';
      g.font = 'bold 17px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(lvl), 15, 17);
    }
    this.hpTex.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const m of this.mats) m.mat.dispose(); // shared textures / geometries are module-level and stay alive
    this.ringMat.dispose();
    this.hpMat?.dispose();
    this.hpTex?.dispose();
    this.root.removeFromParent();
  }
}
