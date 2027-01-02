/**
 * Procedural high-detail prop geometry for Underkeep.
 *
 * Everything here is pure geometry: non-indexed position/normal/color buffers split into three
 * material buckets (matte / metal / glow). The terrain builder merges them into chunk meshes.
 *
 * Conventions: tile-local space, tile centred on the origin, floor at y = 0, +Y up, tile spans
 * x,z in [-1, 1]. Tile "north" (y-1) is -Z, "east" (x+1) is +X.
 */
import * as THREE from 'three';
import { RoomType } from '../game/types';

/** Geometry buckets for one prop set. Each geometry is NON-INDEXED with exactly the attributes
 *  `position` (Float32, 3), `normal` (Float32, 3) and `color` (Float32, 3, LINEAR rgb). No uv.
 *  Any bucket may be null. Geometries are cached inside props.ts and must never be mutated/disposed by callers. */
export interface PropGeo {
  matte: THREE.BufferGeometry | null;
  metal: THREE.BufferGeometry | null;
  glow: THREE.BufferGeometry | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Builder
// ─────────────────────────────────────────────────────────────────────────────

type Bucket = 0 | 1 | 2;
const MATTE: Bucket = 0;
const METAL: Bucket = 1;
const GLOW: Bucket = 2;
const PI = Math.PI;
const TAU = Math.PI * 2;
type V = [number, number, number];
type RGB = [number, number, number];

interface O {
  /** bucket */ b?: Bucket;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  /** colour jitter amplitude (per piece) */ j?: number;
  /** glow intensity multiplier */ g?: number;
  /** bevel size (box) */ bev?: number;
  /** radial segments */ seg?: number;
  /** secondary segments (torus tube / sphere rings) */ tseg?: number;
  /** open-ended cylinder */ open?: boolean;
  /** arc length for torus */ arc?: number;
  /** floor ambient-occlusion darkening */ ao?: boolean;
  /** smooth lathe profile */ smooth?: boolean;
  /** lathe start angle */ a0?: number;
  /** irregularity of flat discs */ irr?: number;
}

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

const colorCache = new Map<number, RGB>();
function lin(hex: number): RGB {
  let c = colorCache.get(hex);
  if (!c) {
    const t = new THREE.Color(hex);
    c = [t.r, t.g, t.b];
    colorCache.set(hex, c);
  }
  return c;
}

class PB {
  private P: number[][] = [[], [], []];
  private N: number[][] = [[], [], []];
  private C: number[][] = [[], [], []];
  private st: THREE.Matrix4[] = [new THREE.Matrix4()];
  private M = new THREE.Matrix4();
  private nm = new THREE.Matrix3();
  private flip = false;
  private bk: Bucket = 0;
  private col: RGB = [1, 1, 1];
  private ao = true;
  private readonly tv = new THREE.Vector3();
  private readonly tn = new THREE.Vector3();
  private readonly te = new THREE.Euler();
  private readonly tq = new THREE.Quaternion();
  private readonly ts = new THREE.Vector3();
  private readonly tm = new THREE.Matrix4();
  readonly rnd: () => number;
  /** global AO switch (off for props whose y=0 is not the floor) */
  aoOn = true;

  constructor(seed: number) {
    this.rnd = mulberry32(seed);
  }

  /** uniform random in [a,b] */
  r(a = 1, b?: number): number {
    if (b === undefined) return this.rnd() * a;
    return a + this.rnd() * (b - a);
  }
  ri(n: number): number {
    return Math.floor(this.rnd() * n);
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.rnd() * arr.length)];
  }

  /** run fn inside a nested transform */
  at(x: number, y: number, z: number, ry: number, fn: () => void, s = 1, rx = 0, rz = 0): void {
    this.te.set(rx, ry, rz, 'YXZ');
    this.tq.setFromEuler(this.te);
    this.tm.compose(this.tv.set(x, y, z), this.tq, this.ts.set(s, s, s));
    const m = this.st[this.st.length - 1].clone().multiply(this.tm);
    this.st.push(m);
    fn();
    this.st.pop();
  }

  private begin(x: number, y: number, z: number, hex: number, o: O): void {
    this.te.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ');
    this.tq.setFromEuler(this.te);
    this.tm.compose(this.tv.set(x, y, z), this.tq, this.ts.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1));
    this.M.copy(this.st[this.st.length - 1]).multiply(this.tm);
    this.nm.getNormalMatrix(this.M);
    this.flip = this.M.determinant() < 0;
    this.bk = o.b ?? MATTE;
    this.col = this.mkcol(hex, o);
    this.ao = this.aoOn && (o.ao ?? true) && this.bk !== GLOW;
  }

  private mkcol(hex: number, o: O): RGB {
    const c = lin(hex);
    if ((o.b ?? MATTE) === GLOW) {
      const g = o.g ?? 2.5;
      return [c[0] * g, c[1] * g, c[2] * g];
    }
    const j = o.j ?? 0.07;
    const f = 1 + (this.rnd() - 0.5) * 2 * j;
    // slight hue drift along with value jitter
    const h = (this.rnd() - 0.5) * j * 0.6;
    return [c[0] * f * (1 + h), c[1] * f, c[2] * f * (1 - h)];
  }

  private emit(p: V, n: V, c: RGB): void {
    const e = this.M.elements;
    const x = e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12];
    const y = e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13];
    const z = e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14];
    const m = this.nm.elements;
    let nx = m[0] * n[0] + m[3] * n[1] + m[6] * n[2];
    let ny = m[1] * n[0] + m[4] * n[1] + m[7] * n[2];
    let nz = m[2] * n[0] + m[5] * n[1] + m[8] * n[2];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    let f = 1;
    if (this.bk !== GLOW) {
      f = 1 + (this.rnd() - 0.5) * 0.06;
      if (this.ao) {
        const t = Math.min(1, Math.max(0, y / 0.42));
        f *= 0.58 + 0.42 * t * (2 - t);
      }
    }
    const b = this.bk;
    this.P[b].push(x, y, z);
    this.N[b].push(nx, ny, nz);
    this.C[b].push(c[0] * f, c[1] * f, c[2] * f);
  }

  /** Emit a triangle. With normals: winding is fixed to agree with them. Without: flat, winding trusted. */
  private tri(a: V, b: V, c: V, na?: V, nb?: V, nc?: V, col?: RGB): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const gl = Math.hypot(gx, gy, gz);
    if (gl < 1e-12) return;
    let swap = false;
    if (na && nb && nc) {
      swap = gx * (na[0] + nb[0] + nc[0]) + gy * (na[1] + nb[1] + nc[1]) + gz * (na[2] + nb[2] + nc[2]) < 0;
    } else {
      na = nb = nc = [gx / gl, gy / gl, gz / gl];
    }
    if (this.flip) swap = !swap;
    const cc = col ?? this.col;
    this.emit(a, na, cc);
    if (swap) {
      this.emit(c, nc, cc);
      this.emit(b, nb, cc);
    } else {
      this.emit(b, nb, cc);
      this.emit(c, nc, cc);
    }
  }

  /** flat triangle oriented away from the local origin */
  private triOut(a: V, b: V, c: V): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    if (gx * (a[0] + b[0] + c[0]) + gy * (a[1] + b[1] + c[1]) + gz * (a[2] + b[2] + c[2]) < 0) this.tri(a, c, b);
    else this.tri(a, b, c);
  }
  private quadOut(a: V, b: V, c: V, d: V): void {
    this.triOut(a, b, c);
    this.triOut(a, c, d);
  }

  /** add any three.js geometry (consumed) */
  geo(src: THREE.BufferGeometry, x: number, y: number, z: number, hex: number, o: O = {}): void {
    this.begin(x, y, z, hex, o);
    const g = src.index ? src.toNonIndexed() : src;
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const cnt = p.count;
    for (let i = 0; i + 2 < cnt; i += 3) {
      const a: V = [p.getX(i), p.getY(i), p.getZ(i)];
      const b: V = [p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)];
      const c: V = [p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)];
      const na: V = [n.getX(i), n.getY(i), n.getZ(i)];
      const nb: V = [n.getX(i + 1), n.getY(i + 1), n.getZ(i + 1)];
      const nc: V = [n.getX(i + 2), n.getY(i + 2), n.getZ(i + 2)];
      this.tri(a, b, c, na, nb, nc);
    }
    if (g !== src) g.dispose();
    src.dispose();
  }

  /** chamfered box centred at (x,y,z) */
  box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    this.begin(x, y, z, hex, o);
    const hx = w / 2, hy = h / 2, hz = d / 2;
    const b = Math.min(o.bev ?? Math.min(0.025, Math.min(w, h, d) * 0.14), Math.min(hx, hy, hz) * 0.9);
    const S = [-1, 1];
    const fx = (sx: number, sy: number, sz: number): V => [sx * hx, sy * (hy - b), sz * (hz - b)];
    const fy = (sx: number, sy: number, sz: number): V => [sx * (hx - b), sy * hy, sz * (hz - b)];
    const fz = (sx: number, sy: number, sz: number): V => [sx * (hx - b), sy * (hy - b), sz * hz];
    for (const s of S) {
      this.quadOut(fx(s, -1, -1), fx(s, 1, -1), fx(s, 1, 1), fx(s, -1, 1));
      this.quadOut(fy(-1, s, -1), fy(1, s, -1), fy(1, s, 1), fy(-1, s, 1));
      this.quadOut(fz(-1, -1, s), fz(1, -1, s), fz(1, 1, s), fz(-1, 1, s));
    }
    if (b > 1e-5) {
      // Polished corner wear uses the existing chamfers on all room furnishings.
      if (this.bk !== GLOW) {
        const gain = this.bk === METAL ? 1.34 : 1.19;
        this.col = [this.col[0] * gain, this.col[1] * gain, this.col[2] * gain];
      }
      for (const a of S)
        for (const c of S) {
          this.quadOut(fy(-1, a, c), fy(1, a, c), fz(1, a, c), fz(-1, a, c));
          this.quadOut(fx(a, -1, c), fx(a, 1, c), fz(a, 1, c), fz(a, -1, c));
          this.quadOut(fx(a, c, -1), fx(a, c, 1), fy(a, c, 1), fy(a, c, -1));
          for (const d2 of S) this.triOut(fx(a, c, d2), fy(a, c, d2), fz(a, c, d2));
        }
    }
  }

  /** chamfered box whose BOTTOM is at y */
  slab(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    if (o.rx || o.rz) {
      // rotate about the bottom centre
      this.at(x, y, z, o.ry ?? 0, () => this.box(w, h, d, 0, h / 2, 0, hex, { ...o, rx: 0, ry: 0, rz: 0 }), 1, o.rx ?? 0, o.rz ?? 0);
    } else this.box(w, h, d, x, y + h / 2, z, hex, o);
  }

  /** cylinder / cone centred at (x,y,z), axis +Y */
  cyl(rt: number, rb: number, h: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    this.geo(new THREE.CylinderGeometry(rt, rb, h, o.seg ?? 8, 1, o.open ?? false), x, y, z, hex, o);
  }
  /** cylinder whose bottom is at y */
  post(r: number, h: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    this.cyl(r, r, h, x, y + h / 2, z, hex, o);
  }

  sph(r: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    const seg = o.seg ?? 8;
    this.geo(new THREE.SphereGeometry(r, seg, o.tseg ?? Math.max(2, Math.round(seg * 0.7))), x, y, z, hex, o);
  }

  /** torus, ring lies in the local XY plane (axis Z) unless rotated */
  torus(R: number, t: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    this.geo(new THREE.TorusGeometry(R, t, o.tseg ?? 4, o.seg ?? 10, o.arc ?? TAU), x, y, z, hex, o);
  }

  /** extruded 2D polygon (flat [x,y,...]) in the XY plane, centred in depth along Z */
  extrude(pts: number[], depth: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    const sh = new THREE.Shape();
    sh.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) sh.lineTo(pts[i], pts[i + 1]);
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, -depth / 2);
    this.geo(g, x, y, z, hex, o);
  }

  /** surface of revolution about +Y. Profile is flat [r0,y0,r1,y1,...]; the surface normal points to the
   *  right of the direction of travel (trace outside bottom → top → over rim → down the inside). */
  lathe(pr: number[], x: number, y: number, z: number, hex: number, o: O = {}): void {
    this.begin(x, y, z, hex, o);
    const seg = o.seg ?? 10;
    const a0 = o.a0 ?? 0;
    const n = pr.length / 2;
    const sn: [number, number][] = [];
    for (let i = 0; i < n - 1; i++) {
      const dr = pr[i * 2 + 2] - pr[i * 2], dy = pr[i * 2 + 3] - pr[i * 2 + 1];
      const L = Math.hypot(dr, dy) || 1;
      sn.push([dy / L, -dr / L]);
    }
    const blend = (i: number, k: number): [number, number] => {
      if (!o.smooth || k < 0 || k >= sn.length) return sn[i];
      const a = sn[i], b = sn[k];
      if (a[0] * b[0] + a[1] * b[1] < 0.3) return a;
      const L = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
      return [(a[0] + b[0]) / L, (a[1] + b[1]) / L];
    };
    for (let i = 0; i < n - 1; i++) {
      const r0 = pr[i * 2], y0 = pr[i * 2 + 1], r1 = pr[i * 2 + 2], y1 = pr[i * 2 + 3];
      if (Math.hypot(r1 - r0, y1 - y0) < 1e-7) continue;
      const nS = blend(i, i - 1), nE = blend(i, i + 1);
      for (let s = 0; s < seg; s++) {
        const aa = a0 + (s / seg) * TAU, ab = a0 + ((s + 1) / seg) * TAU;
        const c0 = Math.cos(aa), s0 = Math.sin(aa), c1 = Math.cos(ab), s1 = Math.sin(ab);
        const A: V = [r0 * c0, y0, r0 * s0], B: V = [r1 * c0, y1, r1 * s0];
        const Cc: V = [r1 * c1, y1, r1 * s1], D: V = [r0 * c1, y0, r0 * s1];
        let nA: V, nB: V, nC: V, nD: V;
        if (seg <= 6) {
          // faceted around the axis
          const am = (aa + ab) / 2, cm = Math.cos(am), sm = Math.sin(am);
          nA = nD = [nS[0] * cm, nS[1], nS[0] * sm];
          nB = nC = [nE[0] * cm, nE[1], nE[0] * sm];
        } else {
          nA = [nS[0] * c0, nS[1], nS[0] * s0];
          nD = [nS[0] * c1, nS[1], nS[0] * s1];
          nB = [nE[0] * c0, nE[1], nE[0] * s0];
          nC = [nE[0] * c1, nE[1], nE[0] * s1];
        }
        if (r1 > 1e-6) this.tri(A, B, Cc, nA, nB, nC);
        if (r0 > 1e-6) this.tri(A, Cc, D, nA, nC, nD);
      }
    }
  }

  /** tapered tube through points; rad = constant or function of t in [0,1] */
  tube(pts: V[], rad: number | ((t: number) => number), hex: number, o: O = {}): void {
    this.begin(0, 0, 0, hex, o);
    const sides = o.seg ?? 5;
    const n = pts.length;
    if (n < 2) return;
    const rf = typeof rad === 'number' ? () => rad : rad;
    const rings: V[][] = [];
    const norms: V[][] = [];
    const tans: V[] = [];
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      tans.push([tx, ty, tz]);
      if (i === 0) {
        // pick reference axis least aligned with the tangent
        const ax: V = Math.abs(ty) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        nx = ty * ax[2] - tz * ax[1]; ny = tz * ax[0] - tx * ax[2]; nz = tx * ax[1] - ty * ax[0];
      } else {
        const d = nx * tx + ny * ty + nz * tz;
        nx -= tx * d; ny -= ty * d; nz -= tz * d;
      }
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
      const r = rf(i / (n - 1));
      const ring: V[] = [], nr: V[] = [];
      for (let s = 0; s < sides; s++) {
        const an = (s / sides) * TAU, c = Math.cos(an), sn = Math.sin(an);
        const dx = c * nx + sn * bx, dy = c * ny + sn * by, dz = c * nz + sn * bz;
        ring.push([pts[i][0] + dx * r, pts[i][1] + dy * r, pts[i][2] + dz * r]);
        nr.push([dx, dy, dz]);
      }
      rings.push(ring);
      norms.push(nr);
    }
    for (let i = 0; i < n - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const s2 = (s + 1) % sides;
        this.tri(rings[i][s], rings[i + 1][s], rings[i + 1][s2], norms[i][s], norms[i + 1][s], norms[i + 1][s2]);
        this.tri(rings[i][s], rings[i + 1][s2], rings[i][s2], norms[i][s], norms[i + 1][s2], norms[i][s2]);
      }
    }
    // caps
    for (const end of [0, n - 1]) {
      if (rf(end / (n - 1)) < 1e-4) continue;
      const t = tans[end];
      const cn: V = end === 0 ? [-t[0], -t[1], -t[2]] : t;
      for (let s = 0; s < sides; s++) this.tri(pts[end], rings[end][s], rings[end][(s + 1) % sides], cn, cn, cn);
    }
  }

  /** flat, up-facing n-gon decal */
  disc(r: number, x: number, y: number, z: number, hex: number, o: O = {}): void {
    this.begin(x, y, z, hex, { ao: false, ...o });
    const seg = o.seg ?? 10;
    const irr = o.irr ?? 0;
    const up: V = [0, 1, 0];
    const rs: number[] = [];
    for (let i = 0; i < seg; i++) rs.push(r * (1 + (this.rnd() - 0.5) * 2 * irr));
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU, b = ((i + 1) / seg) * TAU;
      const r0 = rs[i], r1 = rs[(i + 1) % seg];
      this.tri([0, 0, 0], [Math.cos(a) * r0, 0, Math.sin(a) * r0], [Math.cos(b) * r1, 0, Math.sin(b) * r1], up, up, up);
    }
  }

  /** flat, up-facing annulus (optionally an arc from a0 to a1) */
  ring(r0: number, r1: number, x: number, y: number, z: number, hex: number, o: O = {}, a0 = 0, a1 = TAU): void {
    this.begin(x, y, z, hex, { ao: false, ...o });
    const seg = Math.max(1, Math.round(((o.seg ?? 16) * (a1 - a0)) / TAU));
    const up: V = [0, 1, 0];
    for (let i = 0; i < seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg, b = a0 + ((a1 - a0) * (i + 1)) / seg;
      const A: V = [Math.cos(a) * r0, 0, Math.sin(a) * r0], B: V = [Math.cos(a) * r1, 0, Math.sin(a) * r1];
      const Cc: V = [Math.cos(b) * r1, 0, Math.sin(b) * r1], D: V = [Math.cos(b) * r0, 0, Math.sin(b) * r0];
      this.tri(A, B, Cc, up, up, up);
      this.tri(A, Cc, D, up, up, up);
    }
  }

  /** hanging cloth in the local XY plane: top edge at y, centred on x, hangs down by h. Double sided with thickness.
   *  wave(u,v) gives z offset; colFn(u,v) may override the colour per quad; dag = zig-zag depth of bottom edge (0..1). */
  cloth(
    w: number, h: number, nx: number, ny: number, x: number, y: number, z: number, hex: number,
    o: O & { wave?: (u: number, v: number) => number; colFn?: (u: number, v: number) => number | undefined; dag?: number; teeth?: number } = {}
  ): void {
    this.begin(x, y, z, hex, o);
    const wave = o.wave ?? (() => 0);
    const dag = o.dag ?? 0;
    const teeth = o.teeth ?? 2;
    const P = (i: number, j: number): V => {
      const u = i / nx, v = j / ny;
      const tw = Math.abs(((u * teeth) % 1) - 0.5) * 2; // 1 at tooth edge, 0 at tooth centre
      const hh = h * (1 - dag * tw);
      return [(u - 0.5) * w, -v * hh, wave(u, v)];
    };
    const nrm = (i: number, j: number): V => {
      const a = P(Math.max(0, i - 1), j), b = P(Math.min(nx, i + 1), j);
      const c = P(i, Math.max(0, j - 1)), d = P(i, Math.min(ny, j + 1));
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - d[0], vy = c[1] - d[1], vz = c[2] - d[2];
      const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
      const l = Math.hypot(gx, gy, gz) || 1;
      return [gx / l, gy / l, gz / l];
    };
    const th = 0.012;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const ch = o.colFn ? o.colFn((i + 0.5) / nx, (j + 0.5) / ny) : undefined;
        const col = ch === undefined ? this.col : this.mkcol(ch, { ...o, j: 0.03 });
        const A = P(i, j), B = P(i + 1, j), Cc = P(i + 1, j + 1), D = P(i, j + 1);
        const nA = nrm(i, j), nB = nrm(i + 1, j), nC = nrm(i + 1, j + 1), nD = nrm(i, j + 1);
        this.tri(A, B, Cc, nA, nB, nC, col);
        this.tri(A, Cc, D, nA, nC, nD, col);
        const back = (p: V, n2: V): V => [p[0] - n2[0] * th, p[1] - n2[1] * th, p[2] - n2[2] * th];
        const neg = (n2: V): V => [-n2[0], -n2[1], -n2[2]];
        this.tri(back(A, nA), back(B, nB), back(Cc, nC), neg(nA), neg(nB), neg(nC), col);
        this.tri(back(A, nA), back(Cc, nC), back(D, nD), neg(nA), neg(nC), neg(nD), col);
      }
  }

  triCount(): number {
    return (this.P[0].length + this.P[1].length + this.P[2].length) / 9;
  }

  build(): PropGeo {
    const mk = (b: Bucket): THREE.BufferGeometry | null => {
      if (this.P[b].length === 0) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.P[b]), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.N[b]), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.C[b]), 3));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      return g;
    };
    return { matte: mk(MATTE), metal: mk(METAL), glow: mk(GLOW) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Palette
// ─────────────────────────────────────────────────────────────────────────────

const C = {
  wood: 0x6e4a2a,
  woodD: 0x46301d,
  woodL: 0x92703f,
  woodR: 0x5c3421,
  bark: 0x3a2a1e,
  iron: 0x70747e,
  ironD: 0x41444c,
  steel: 0xaeb4bd,
  gold: 0xe6ae30,
  goldD: 0xb9841c,
  bronze: 0xa8733a,
  stone: 0x6a6870,
  stoneD: 0x48464e,
  stoneL: 0x8c8a92,
  obsid: 0x1e1b26,
  straw: 0xc4a24a,
  strawD: 0x94742e,
  bone: 0xd8cfb6,
  wax: 0xdcd2ac,
  leather: 0x4c301e,
  rope: 0x9c8660,
  sack: 0x9a855a,
  linen: 0xa69a7c,
  page: 0xd8ccA6,
  dirt: 0x3c2e22,
  sand: 0xa48c58,
  flame: 0xffa030,
  ember: 0xff4a12,
  red: 0x7a1c22,
  purple: 0x45285e,
  blue: 0x25406e,
  green: 0x2e4a34,
  blood: 0x3c0c0c,
  dark: 0x15110e,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Shared prop pieces (all drawn in the builder's current frame)
// ─────────────────────────────────────────────────────────────────────────────

function candle(p: PB, x: number, y: number, z: number, h = 0.16, flame: number = C.flame, r = 0.022): void {
  p.cyl(r, r * 1.15, h, x, y + h / 2, z, C.wax, { seg: 6 });
  p.cyl(r * 1.9, r * 2.1, 0.012, x, y + 0.006, z, C.wax, { seg: 6 });
  p.sph(r * 0.95, x, y + h + r * 1.6, z, flame, { b: GLOW, sy: 2.0, seg: 6, g: 3 });
}

function barrel(p: PB, x: number, z: number, s = 1, open = false): void {
  p.at(x, 0, z, p.r(TAU), () => {
    const pr = [0, 0, 0.2, 0, 0.245, 0.14, 0.26, 0.3, 0.245, 0.46, 0.2, 0.6];
    if (open) pr.push(0.175, 0.6, 0.18, 0.5, 0, 0.5);
    else pr.push(0.185, 0.6, 0.185, 0.575, 0, 0.575);
    p.lathe(pr, 0, 0, 0, C.wood, { seg: 10, smooth: true });
    // stave lines
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      p.box(0.012, 0.5, 0.006, Math.cos(a) * 0.256, 0.3, Math.sin(a) * 0.256, C.woodD, { ry: -a + PI / 2, bev: 0, sy: 1 });
    }
    for (const [yy, rr] of [[0.09, 0.232], [0.3, 0.264], [0.51, 0.232]]) {
      p.torus(rr, 0.013, 0, yy, 0, C.iron, { b: METAL, rx: PI / 2, seg: 10, tseg: 4 });
    }
  }, s);
}

function crate(p: PB, x: number, z: number, s = 0.4, ry = 0): void {
  p.at(x, 0, z, ry, () => {
    p.slab(1, 1, 1, 0, 0, 0, C.wood, { bev: 0.02 });
    for (const sx of [-1, 1]) {
      for (const k of [-0.42, 0.42]) {
        p.box(0.06, 0.1, 1.04, sx * 0.5, 0.5 + k, 0, C.woodD, { bev: 0.01 });
        p.box(1.04, 0.1, 0.06, 0, 0.5 + k, sx * 0.5, C.woodD, { bev: 0.01 });
      }
      p.box(0.05, 0.08, 1.25, sx * 0.51, 0.5, 0, C.woodD, { rx: 0.72, bev: 0.01 });
    }
    p.slab(1.04, 0.05, 1.04, 0, 0.98, 0, C.woodL, { bev: 0.01 });
  }, s);
}

function coin(p: PB, x: number, y: number, z: number, flat = false): void {
  p.cyl(0.034, 0.034, 0.011, x, y, z, p.rnd() < 0.3 ? C.goldD : C.gold, {
    b: METAL, seg: 6, j: 0.16, ry: p.r(TAU), rx: flat ? 0 : p.r(-0.7, 0.7), rz: flat ? 0 : p.r(-0.7, 0.7),
  });
}

function gem(p: PB, x: number, y: number, z: number, hex: number, s = 0.035): void {
  p.sph(s, x, y, z, hex, { b: GLOW, seg: 4, tseg: 2, g: 1.5, sy: 1.25, ry: p.r(TAU) });
}

const GEMS = [0xff2848, 0x30e070, 0x4080ff, 0xc050ff] as const;

function coinHeap(p: PB, x: number, z: number, R: number, H: number, n: number, gems = 0): void {
  const yAt = (rr: number): number => H * Math.pow(Math.max(0, 1 - (rr / R) * (rr / R)), 1.25);
  const pr: number[] = [];
  for (let i = 0; i <= 5; i++) {
    const rr = R * (1 - i / 5);
    pr.push(rr, yAt(rr));
  }
  p.lathe(pr, x, 0, z, C.goldD, { b: METAL, seg: 9, smooth: true, j: 0.05 });
  for (let i = 0; i < n; i++) {
    const a = p.r(TAU), rr = R * Math.sqrt(p.rnd()) * 1.02;
    coin(p, x + Math.cos(a) * rr, yAt(rr) + 0.012, z + Math.sin(a) * rr);
  }
  for (let i = 0; i < Math.round(n * 0.3); i++) {
    const a = p.r(TAU), rr = R * p.r(1.02, 1.5);
    coin(p, x + Math.cos(a) * rr, 0.008, z + Math.sin(a) * rr, true);
  }
  for (let i = 0; i < gems; i++) {
    const a = p.r(TAU), rr = R * p.r(0.1, 0.8);
    gem(p, x + Math.cos(a) * rr, yAt(rr) + 0.03, z + Math.sin(a) * rr, p.pick(GEMS));
  }
}

function ingot(p: PB, x: number, y: number, z: number, ry = 0, hex: number = C.gold): void {
  p.extrude([-0.055, 0, 0.055, 0, 0.038, 0.045, -0.038, 0.045], 0.2, x, y, z, hex, { b: METAL, ry, j: 0.1 });
}

function ingotStack(p: PB, x: number, z: number, ry: number, rows = 3): void {
  p.at(x, 0, z, ry, () => {
    for (let l = 0; l < rows; l++)
      for (let i = 0; i < rows - l; i++)
        for (const zz of [-0.11, 0.11]) ingot(p, (i - (rows - l - 1) / 2) * 0.118, l * 0.047, zz + p.r(-0.01, 0.01), p.r(-0.05, 0.05));
  });
}

function chest(p: PB, x: number, z: number, ry: number, open: boolean, coins: boolean, s = 1): void {
  p.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.slab(0.06, 0.04, 0.06, sx * 0.23, 0, sz * 0.13, C.woodD);
    // plank body
    for (let i = 0; i < 3; i++) p.slab(0.56, 0.085, 0.36, 0, 0.035 + i * 0.085, 0, C.wood, { bev: 0.008, j: 0.12 });
    for (const sx of [-0.19, 0.19]) p.slab(0.05, 0.265, 0.375, sx, 0.032, 0, C.iron, { b: METAL, bev: 0.006 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.slab(0.035, 0.265, 0.035, sx * 0.272, 0.032, sz * 0.172, C.ironD, { b: METAL, bev: 0.005 });
    p.box(0.08, 0.09, 0.025, 0, 0.25, 0.185, C.gold, { b: METAL });
    // lid (hinged at the back)
    p.at(0, 0.292, -0.18, 0, () => {
      p.slab(0.57, 0.06, 0.37, 0, 0, 0.18, C.wood, { bev: 0.012 });
      p.slab(0.52, 0.045, 0.3, 0, 0.06, 0.18, C.woodL, { bev: 0.02 });
      p.slab(0.44, 0.03, 0.2, 0, 0.105, 0.18, C.wood, { bev: 0.015 });
      for (const sx of [-0.19, 0.19]) {
        p.slab(0.05, 0.066, 0.38, sx, 0, 0.18, C.iron, { b: METAL, bev: 0.006 });
        p.slab(0.05, 0.05, 0.31, sx, 0.062, 0.18, C.iron, { b: METAL, bev: 0.006 });
      }
    }, 1, open ? -1.85 : 0);
    if (open && coins) {
      p.sph(0.24, 0, 0.2, 0, C.goldD, { b: METAL, sy: 0.5, sz: 0.62, seg: 8 });
      for (let i = 0; i < 16; i++) coin(p, p.r(-0.22, 0.22), 0.3 + p.r(0, 0.03), p.r(-0.12, 0.12));
      for (let i = 0; i < 2; i++) gem(p, p.r(-0.18, 0.18), 0.34, p.r(-0.1, 0.1), p.pick(GEMS));
      for (let i = 0; i < 5; i++) coin(p, p.r(-0.3, 0.3), 0.008, p.r(0.24, 0.42), true);
    } else if (open) {
      p.slab(0.5, 0.01, 0.3, 0, 0.285, 0, C.dark, { bev: 0, ao: false });
    }
  }, s);
}

function sack(p: PB, x: number, z: number, s = 1, ry = 0, fallen = false): void {
  p.at(x, fallen ? 0.16 * s : 0, z, ry, () => {
    p.sph(0.2, 0, 0.19, 0, C.sack, { sy: 1.05, sz: 0.85, seg: 8, j: 0.1 });
    p.cyl(0.05, 0.075, 0.07, 0, 0.4, 0, C.sack, { seg: 6 });
    p.cyl(0.085, 0.05, 0.05, 0, 0.455, 0, C.sack, { seg: 6 });
    p.torus(0.055, 0.012, 0, 0.425, 0, C.rope, { rx: PI / 2, seg: 6, tseg: 3 });
  }, s, fallen ? PI / 2 - 0.1 : 0);
}

function skull(p: PB, x: number, y: number, z: number, ry = 0, s = 1): void {
  p.at(x, y, z, ry, () => {
    p.sph(0.075, 0, 0.085, 0, C.bone, { sz: 1.15, seg: 8 });
    p.box(0.085, 0.05, 0.07, 0, 0.03, 0.04, C.bone, { bev: 0.012 });
    for (const sx of [-1, 1]) p.sph(0.022, sx * 0.03, 0.085, 0.074, C.dark, { seg: 5, ao: false, j: 0 });
    p.box(0.014, 0.022, 0.01, 0, 0.055, 0.08, C.dark, { bev: 0, ao: false, j: 0 });
    p.box(0.062, 0.012, 0.008, 0, 0.022, 0.077, 0xefe8d2, { bev: 0, ao: false });
  }, s);
}

function bone(p: PB, x: number, y: number, z: number, len: number, ry: number, rz = 0): void {
  p.at(x, y, z, ry, () => {
    p.cyl(0.012, 0.012, len, 0, 0, 0, C.bone, { rz: PI / 2, seg: 5 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.sph(0.018, sx * len * 0.5, 0, sz * 0.011, C.bone, { seg: 5, tseg: 3 });
  }, 1, 0, rz);
}

function strawPile(p: PB, x: number, z: number, R: number, n: number, h = 0.07): void {
  p.sph(R, x, 0, z, C.strawD, { sy: h / R, seg: 9, tseg: 4, j: 0.05 });
  for (let i = 0; i < n; i++) {
    const a = p.r(TAU), rr = R * Math.sqrt(p.rnd());
    const yy = h * Math.sqrt(Math.max(0, 1 - (rr / R) * (rr / R))) + 0.012;
    p.box(p.r(0.2, 0.36), 0.012, 0.016, x + Math.cos(a) * rr, yy, z + Math.sin(a) * rr, p.rnd() < 0.5 ? C.straw : 0xd8ba62, {
      ry: p.r(PI), rz: p.r(-0.22, 0.22), bev: 0, j: 0.15, ao: false,
    });
  }
}

function brazier(p: PB, x: number, z: number, s = 1, irons = false): void {
  p.at(x, 0, z, p.r(TAU), () => {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      p.tube([[Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24], [Math.cos(a) * 0.13, 0.25, Math.sin(a) * 0.13], [Math.cos(a) * 0.15, 0.46, Math.sin(a) * 0.15]], 0.018, C.ironD, { b: METAL, seg: 4 });
    }
    p.torus(0.14, 0.012, 0, 0.24, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
    p.lathe([0, 0.4, 0.1, 0.405, 0.2, 0.47, 0.245, 0.56, 0.255, 0.61, 0.225, 0.61, 0.19, 0.54, 0, 0.52], 0, 0, 0, C.ironD, { b: METAL, seg: 10 });
    p.disc(0.2, 0, 0.545, 0, 0xff5a14, { b: GLOW, g: 1.6, seg: 8 });
    for (let i = 0; i < 9; i++) {
      const a = p.r(TAU), rr = p.r(0, 0.16);
      const hot = p.rnd() < 0.6;
      p.sph(p.r(0.03, 0.05), Math.cos(a) * rr, 0.56 + p.r(0, 0.025), Math.sin(a) * rr, hot ? (p.rnd() < 0.5 ? C.ember : 0xffa028) : 0x1a1512, {
        b: hot ? GLOW : MATTE, seg: 5, tseg: 3, g: 2.6, ao: false,
      });
    }
    if (irons) {
      for (let i = 0; i < 3; i++) {
        const a = 0.6 + i * 1.9;
        const dx = Math.cos(a), dz = Math.sin(a);
        p.tube([[dx * 0.05, 0.57, dz * 0.05], [dx * 0.5, 0.82, dz * 0.5]], 0.011, C.ironD, { b: METAL, seg: 4 });
        p.tube([[dx * 0.03, 0.56, dz * 0.03], [dx * 0.13, 0.615, dz * 0.13]], 0.014, 0xff7a20, { b: GLOW, seg: 4, g: 2.6 });
        p.cyl(0.018, 0.018, 0.12, dx * 0.55, 0.848, dz * 0.55, C.leather, { seg: 5, rz: 0, rx: 0 });
      }
    }
  }, s);
}

function rug(p: PB, w: number, d: number, hex: number, border: number, x = 0, z = 0, ry = 0): void {
  p.at(x, 0, z, ry, () => {
    p.slab(w, 0.012, d, 0, 0, 0, border, { bev: 0.004, ao: false });
    p.slab(w - 0.14, 0.016, d - 0.14, 0, 0, 0, hex, { bev: 0.004, ao: false });
    p.slab(w - 0.36, 0.019, d - 0.36, 0, 0, 0, border, { bev: 0.003, ao: false, j: 0.02 });
    p.slab(w - 0.42, 0.021, d - 0.42, 0, 0, 0, hex, { bev: 0.003, ao: false, j: 0.03 });
    p.box(0.16, 0.006, 0.16, 0, 0.022, 0, border, { ry: PI / 4, bev: 0, ao: false });
    const n = Math.round(d / 0.09);
    for (let i = 0; i < n; i++)
      for (const sx of [-1, 1]) p.box(0.05, 0.008, 0.02, sx * (w / 2 + 0.025), 0.006, -d / 2 + ((i + 0.5) * d) / n, border, { bev: 0, ao: false, j: 0.15 });
  });
}

/** chain of torus links from a to b with optional sag */
function chain(p: PB, a: V, b: V, sag = 0, hex: number = C.iron, link = 0.05): void {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * (1 + sag * 0.8);
  const n = Math.max(2, Math.round(len / link));
  const pt = (t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t) * len * 0.5, a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const q = pt(t), q0 = pt(t - 0.02), q1 = pt(t + 0.02);
    const dx = q1[0] - q0[0], dy = q1[1] - q0[1], dz = q1[2] - q0[2];
    const dl = Math.hypot(dx, dy, dz) || 1;
    const yaw = Math.atan2(dx, dz), pitch = -Math.asin(Math.max(-1, Math.min(1, dy / dl)));
    p.at(q[0], q[1], q[2], yaw, () => {
      p.torus(link * 0.44, link * 0.14, 0, 0, 0, hex, { b: METAL, seg: 6, tseg: 3, ry: PI / 2, rx: i % 2 ? PI / 2 : 0, sx: 1.5 });
    }, 1, pitch);
  }
}

/** sword standing on its pommel, blade along +Y */
function sword(p: PB, len = 0.7, wooden = false): void {
  const bm: Bucket = wooden ? MATTE : METAL;
  p.sph(0.024, 0, 0.012, 0, wooden ? C.woodD : C.bronze, { b: bm, seg: 6 });
  p.cyl(0.014, 0.014, 0.12, 0, 0.085, 0, wooden ? C.woodD : C.leather, { seg: 6 });
  p.box(0.15, 0.022, 0.032, 0, 0.155, 0, wooden ? C.woodD : C.bronze, { b: bm, bev: 0.006 });
  p.box(0.046, len, 0.012, 0, 0.165 + len / 2, 0, wooden ? C.woodL : C.steel, { b: bm, bev: 0.005 });
  p.cyl(0, 0.023, 0.08, 0, 0.165 + len + 0.04, 0, wooden ? C.woodL : C.steel, { b: bm, seg: 4, sz: 0.27 });
}

function axe(p: PB, len = 0.75, double = false): void {
  p.cyl(0.015, 0.018, len, 0, len / 2, 0, C.wood, { seg: 6 });
  const blade = [0, -0.045, 0.1, -0.12, 0.135, -0.06, 0.145, 0, 0.135, 0.06, 0.1, 0.12, 0, 0.045];
  p.extrude(blade, 0.018, 0.012, len - 0.11, 0, C.steel, { b: METAL });
  if (double) p.extrude(blade, 0.018, -0.012, len - 0.11, 0, C.steel, { b: METAL, ry: PI });
  else p.box(0.05, 0.06, 0.03, -0.03, len - 0.11, 0, C.iron, { b: METAL });
  p.torus(0.02, 0.007, 0, 0.12, 0, C.leather, { rx: PI / 2, seg: 6, tseg: 3 });
}

function spear(p: PB, len = 1.6, halberd = false): void {
  p.cyl(0.014, 0.016, len, 0, len / 2, 0, C.wood, { seg: 6 });
  p.cyl(0.02, 0.02, 0.05, 0, len - 0.02, 0, C.iron, { b: METAL, seg: 6 });
  p.cyl(0, 0.035, 0.2, 0, len + 0.1, 0, C.steel, { b: METAL, seg: 4, sz: 0.3 });
  if (halberd) {
    p.extrude([0, -0.05, 0.1, -0.13, 0.14, 0, 0.1, 0.13, 0, 0.05], 0.014, 0.012, len - 0.1, 0, C.steel, { b: METAL });
    p.cyl(0, 0.022, 0.1, -0.06, len - 0.1, 0, C.steel, { b: METAL, seg: 4, rz: PI / 2, sz: 0.4 });
  }
}

/** round shield facing +Z, centred */
function shield(p: PB, hex: number, r = 0.24): void {
  p.cyl(r, r, 0.035, 0, 0, 0, C.wood, { rx: PI / 2, seg: 12 });
  p.cyl(r * 0.9, r * 0.9, 0.01, 0, 0, 0.02, hex, { rx: PI / 2, seg: 12 });
  p.box(r * 1.7, r * 0.22, 0.01, 0, 0, 0.026, C.linen, { bev: 0, j: 0.03 });
  p.box(r * 0.22, r * 1.7, 0.01, 0, 0, 0.026, C.linen, { bev: 0, j: 0.03 });
  p.torus(r, 0.017, 0, 0, 0.005, C.iron, { b: METAL, seg: 12, tseg: 4 });
  p.sph(r * 0.27, 0, 0, 0.03, C.steel, { b: METAL, sz: 0.6, seg: 7 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.5;
    p.sph(0.012, Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78, 0.028, C.steel, { b: METAL, seg: 4, tseg: 3 });
  }
}

function helmet(p: PB, x: number, y: number, z: number, ry = 0): void {
  p.at(x, y, z, ry, () => {
    p.lathe([0.115, 0, 0.12, 0.06, 0.1, 0.13, 0.05, 0.175, 0, 0.185], 0, 0, 0, C.steel, { b: METAL, seg: 8, smooth: true });
    p.torus(0.118, 0.012, 0, 0.012, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
    p.box(0.022, 0.11, 0.014, 0, 0.02, 0.118, C.iron, { b: METAL });
    p.box(0.016, 0.2, 0.012, 0, 0.14, 0, C.bronze, { b: METAL, rx: PI / 2, bev: 0.004, sy: 1 });
  });
}

function stool(p: PB, x: number, z: number, h = 0.26): void {
  p.at(x, 0, z, p.r(TAU), () => {
    p.cyl(0.14, 0.13, 0.04, 0, h, 0, C.wood, { seg: 8 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      p.tube([[Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14], [Math.cos(a) * 0.07, h, Math.sin(a) * 0.07]], 0.018, C.woodD, { seg: 5 });
    }
  });
}

/** plank table centred at origin of current frame, long axis X */
function table(p: PB, w: number, d: number, h: number, hex: number = C.wood): void {
  const n = Math.max(2, Math.round(d / 0.16));
  for (let i = 0; i < n; i++) {
    p.box(w + p.r(-0.03, 0.03), 0.045, d / n - 0.006, p.r(-0.012, 0.012), h - 0.022, -d / 2 + ((i + 0.5) * d) / n, hex, { j: 0.13, bev: 0.008, ry: p.r(-0.01, 0.01) });
  }
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) p.slab(0.07, h - 0.045, 0.07, sx * (w / 2 - 0.08), 0, sz * (d / 2 - 0.07), C.woodD, { bev: 0.012 });
  for (const sx of [-1, 1]) p.box(0.04, 0.05, d - 0.2, sx * (w / 2 - 0.08), h * 0.3, 0, C.woodD);
  p.box(w - 0.2, 0.05, 0.04, 0, h * 0.3, 0, C.woodD);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.sph(0.012, sx * (w / 2 - 0.08), h + 0.002, sz * (d / 2 - 0.07), C.ironD, { b: METAL, seg: 4, tseg: 3 });
}

function bucket(p: PB, x: number, z: number, s = 1): void {
  p.at(x, 0, z, p.r(TAU), () => {
    p.lathe([0, 0, 0.1, 0, 0.13, 0.22, 0.115, 0.22, 0.09, 0.03, 0, 0.03], 0, 0, 0, C.wood, { seg: 8 });
    p.torus(0.108, 0.008, 0, 0.06, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
    p.torus(0.127, 0.008, 0, 0.18, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
    p.torus(0.125, 0.006, 0, 0.22, 0, C.ironD, { b: METAL, seg: 8, tseg: 3, arc: PI, rx: -0.5 });
    p.disc(0.11, 0, 0.16, 0, 0x1a2228, { seg: 8 });
  }, s);
}

/** banner cloth + crossbar hanging from (0,y,0), facing +Z */
function banner(p: PB, w: number, h: number, y: number, hex: number, trim: number, emblem: (u: number, v: number) => boolean): void {
  p.cyl(0.016, 0.016, w + 0.12, 0, y, 0, C.woodD, { rz: PI / 2, seg: 6 });
  for (const sx of [-1, 1]) p.sph(0.026, sx * (w / 2 + 0.06), y, 0, C.bronze, { b: METAL, seg: 6 });
  const ph = p.r(TAU);
  p.cloth(w, h, 8, 10, 0, y - 0.01, 0.018, hex, {
    wave: (u, v) => Math.sin(u * 7 + ph + v * 2) * 0.03 * v + Math.sin(v * 5 + ph) * 0.012,
    dag: 0.16, teeth: 2,
    colFn: (u, v) => (u < 0.13 || u > 0.87 || v < 0.07 ? trim : emblem(u, v) ? trim : undefined),
    j: 0.04,
  });
}

const diamondEmblem = (u: number, v: number): boolean => Math.abs(u - 0.5) + Math.abs(v - 0.42) * 0.8 < 0.17;
const clawEmblem = (u: number, v: number): boolean =>
  v > 0.22 && v < 0.62 && (Math.abs(u - 0.5) < 0.06 || Math.abs(Math.abs(u - 0.5) - 0.2 + (v - 0.22) * 0.2) < 0.05);
const eyeEmblem = (u: number, v: number): boolean => {
  const du = (u - 0.5) / 0.26, dv = (v - 0.4) / 0.13;
  const d = du * du + dv * dv;
  return d < 1 && d > 0.25;
};

interface Side {
  ry: number;
  x0: number;
  x1: number;
  idx: number;
}
/** Sides of the tile that have NO same-room neighbour. In each side's frame the boundary is at local z = -1. */
function openSides(mask: number): Side[] {
  const n = !(mask & 1), e = !(mask & 2), s = !(mask & 4), w = !(mask & 8);
  const T = 0.52;
  const out: Side[] = [];
  if (n) out.push({ ry: 0, x0: -1, x1: 1, idx: 0 });
  if (s) out.push({ ry: PI, x0: -1, x1: 1, idx: 2 });
  if (e) out.push({ ry: -PI / 2, x0: n ? -1 + T : -1, x1: s ? 1 - T : 1, idx: 1 });
  if (w) out.push({ ry: PI / 2, x0: s ? -1 + T : -1, x1: n ? 1 - T : 1, idx: 3 });
  return out;
}
function onEdges(p: PB, mask: number, fn: (x0: number, x1: number, k: number, idx: number) => void): void {
  openSides(mask).forEach((s, k) => p.at(0, 0, 0, s.ry, () => fn(s.x0, s.x1, k, s.idx)));
}

// ─────────────────────────────────────────────────────────────────────────────
// Rooms
// ─────────────────────────────────────────────────────────────────────────────

type RoomFn = (p: PB, v: number, mask: number) => void;

// ── Treasury ────────────────────────────────────────────────────────────────
function goblet(p: PB, x: number, y: number, z: number): void {
  p.lathe([0, 0, 0.05, 0, 0.05, 0.012, 0.012, 0.03, 0.012, 0.09, 0.05, 0.13, 0.058, 0.19, 0.048, 0.19, 0.04, 0.14, 0, 0.125], x, y, z, C.gold, { b: METAL, seg: 8 });
}
// Ritual landmarks share the cached geometry and material buckets of the room.
// Keep the approach to each tile clear by mounting them along its open edges.
function ritualTrim(p: PB, room: RoomType, mask: number, v: number): void {
  if (room === RoomType.Portal) {
    if (mask !== 15 && mask !== 0 && openSides(mask).length !== 3) return;
    p.at(0,1.15,0,0,() => {
      p.torus(.81,.085,0,0,0,0x39304d,{b:METAL,seg:24,tseg:6});
      for (const r of [.73,.89])
        p.torus(r,.018,0,0,0,0xd26fff,{b:GLOW,g:1.7,seg:32});
      for (let i=0;i<12;i++) {
        const a = i*TAU/12, x = Math.sin(a), y = Math.cos(a);
        p.box(.135,.195,.22,.81*x,.81*y,0,C.bronze,{b:METAL,rz:-a,bev:.018});
        p.sph(.068,1.02*x,1.02*y,0,0xb789ff,{b:GLOW,seg:5,tseg:2,sy:1.8,rz:-a,g:1.5});
      }
      for (const s of [-1,1]) {
        p.cyl(.13,.23,.34,s*.49,-.98,0,0x443d62,{seg:8});
        p.torus(.16,.022,s*.49,-.94,0,0xba72ff,{b:GLOW,g:1.3,rx:PI/2});
      }
      p.sph(.21,0,0,0,0xb780ff,{b:GLOW,g:1.4,sy:1.85,seg:6,tseg:2});
    });
    return;
  }
  if (![RoomType.Treasury,RoomType.Hatchery,RoomType.Temple,RoomType.Library].includes(room)) return;
  onEdges(p,mask,(x0,x1,k) => {
    const x = (x0+x1)/2;
    if (room === RoomType.Library) {
      const h = (v+k)%3 !== 2 || x1-x0 < 1.6 ? 2.04 : 1.6;
      // Gilded tracery on both sides, including the formerly blank shelf backs.
      for (const side of [-1,1]) {
        p.box(.045,h,.035,x+side*(x1-x0)*.39,h/2,-.964,C.goldD,{b:METAL});
        p.box(.055,.31,.12,x+side*.275,h+.17,-.76,C.goldD,{b:METAL});
      }
      p.box(x1-x0-.04,.046,.456,x,h+.055,-.76,C.goldD,{b:METAL});
      p.torus(.27,.031,x,h+.3,-.76,C.gold,{b:METAL,seg:18});
      p.torus(.212,.014,x,h+.3,-.76,0x51cfff,{b:GLOW,g:1.6,seg:16});
      p.sph(.095,x,h+.3,-.76,0x7de8ff,{b:GLOW,g:1.3,sy:1.74,seg:5,tseg:2});
      p.torus(.28,.029,x,h*.54,-.98,C.goldD,{b:METAL,seg:12});
      glyph(p,x,h*.54,-.993,v+k,1.5,0x58ccff,1.5);
      return;
    }
    if (k > 0 || x1-x0 < 1.3) return;
    if (room === RoomType.Treasury) {
      // Paired scales with individual hanging pans.
      p.post(.065,1.32,x,0,-.88,C.bronze,{b:METAL});
      p.box(1.34,.072,.09,x,1.21,-.85,C.gold,{b:METAL});
      p.torus(.135,.033,x,1.32,-.85,C.gold,{b:METAL});
      p.sph(.078,x,1.32,-.85,0x42ecc4,{b:GLOW,g:1.6,seg:6,tseg:2});
      for(const side of [-1,1]) {
        const cx=x+side*.51;
        for (const d of [-1,1])
          p.tube([[cx,1.21,-.85],[cx+d*.19,.81,-.79]],.013,C.gold,{b:METAL,seg:4});
        p.cyl(.212,.114,.091,cx,.77,-.79,C.goldD,{b:METAL,seg:10});
        p.sph(.127,cx,.84,-.79,side>0?0xffca34:0x27d5ab,{b:GLOW,g:1.1,sy:.6,seg:6,tseg:3});
      }
    } else if (room === RoomType.Hatchery) {
      // Raised moss-green shingle awning over the woven fence.
      for(const side of [-1,1]) {
        p.post(.045,.91,x+side*.54,0,-.77,C.woodR,{seg:6});
        p.box(1.35,.055,.45,x,1.035,-.59+side*.173,0x33664c,{rx:side*.52});
        for(let n=-3;n<=3;n++) p.box(.164,.045,.46,x+n*.186,1.075,-.59+side*.173,
          (n+v)%2?0x529568:0x78ae73,{rx:side*.52,bev:.014});
      }
      p.box(1.4,.064,.075,x,1.205,-.59,C.woodL);
      p.post(.018,.23,x,.825,-.55,C.bronze,{seg:5});
      p.sph(.097,x,.739,-.55,0xffc747,{b:GLOW,g:1.4,sy:1.26,seg:7});
      p.torus(.098,.011,x,.73,-.55,C.bronze,{b:METAL,rx:PI/2});
    } else {
      // Gold sunburst behind the altar with a suspended amber core.
      for (const side of [-1,1]) p.post(.041,1.72,x+side*.37,0,-.926,C.goldD,{b:METAL,seg:7});
      p.torus(.4,.042,x,1.84,-.904,C.gold,{b:METAL,seg:24});
      p.torus(.321,.019,x,1.84,-.904,0xffc04d,{b:GLOW,g:1.8,seg:20});
      for(let i=-5;i<=5;i++){
        const a=i*PI/8, r=i%2?.5:.565;
        p.cyl(.012,.074,(r-.38)*2,x+Math.sin(a)*r,1.84+Math.cos(a)*r,-.9,C.gold,{b:METAL,seg:5,rz:-a});
      }
      p.sph(.157,x,1.84,-.904,0xff9527,{b:GLOW,g:1.65,sy:1.56,seg:6,tseg:2});
    }
  });
}

const treasury: RoomFn = (p, v, mask) => {
  for (let i = 0; i < 12; i++) coin(p, p.r(-0.9, 0.9), 0.008, p.r(-0.9, 0.9), true);
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    switch ((v + k) % 3) {
      case 0:
        chest(p, cx - 0.3, -0.7, p.r(-0.15, 0.15), true, true, 1.05);
        if (w > 1.6) barrel(p, cx + 0.55, -0.7, 0.9, true);
        if (w > 1.6) {
          p.sph(0.16, cx + 0.55, 0.5, -0.7, C.goldD, { b: METAL, sy: 0.45, seg: 8 });
          for (let i = 0; i < 10; i++) coin(p, cx + 0.55 + p.r(-0.12, 0.12), 0.56 + p.r(0.02), -0.7 + p.r(-0.12, 0.12));
        }
        break;
      case 1:
        ingotStack(p, cx - 0.35, -0.72, p.r(-0.1, 0.1), 4);
        sack(p, cx + 0.3, -0.76, 0.95, p.r(TAU));
        if (w > 1.6) sack(p, cx + 0.66, -0.7, 0.85, p.r(TAU));
        coinHeap(p, cx + 0.45, -0.42, 0.2, 0.08, 10);
        break;
      default:
        coinHeap(p, cx, -0.62, Math.min(0.55, w * 0.3), 0.36, 60, 3);
        chest(p, cx + (w > 1.6 ? 0.55 : 0.2), -0.74, -0.3, false, false, 0.9);
        goblet(p, cx - 0.5, 0, -0.5);
        break;
    }
  });
  if (mask === 15) {
    switch (v) {
      case 0:
        coinHeap(p, 0.05, -0.05, 0.6, 0.3, 70, 4);
        goblet(p, -0.2, 0.2, 0.05);
        break;
      case 1:
        chest(p, -0.3, -0.35, 0.35, true, true, 1.1);
        coinHeap(p, 0.4, 0.3, 0.36, 0.16, 32, 2);
        break;
      case 2:
        ingotStack(p, -0.35, -0.3, 0.3, 4);
        coinHeap(p, 0.35, 0.3, 0.42, 0.2, 40, 2);
        goblet(p, 0.5, 0, -0.5);
        break;
      default:
        coinHeap(p, -0.4, -0.35, 0.4, 0.22, 40, 2);
        coinHeap(p, 0.42, 0.38, 0.34, 0.15, 28, 1);
        chest(p, 0.45, -0.5, -0.5, false, false, 0.85);
        break;
    }
  } else {
    coinHeap(p, p.r(-0.2, 0.2), p.r(0.1, 0.35), 0.34, 0.14, 28, 1);
  }
};

// ── Lair ────────────────────────────────────────────────────────────────────
const BLANKETS = [0x6e2026, 0x2f4d3c, 0x40306a, 0x6c4c1e] as const;
const lair: RoomFn = (p, v, mask) => {
  const sides = openSides(mask);
  const ry = sides.length ? sides[v % sides.length].ry : (v % 4) * (PI / 2);
  p.at(0, 0, 0, ry, () => {
    if (v % 2 === 0) {
      // timber cot along the back edge
      p.at(-0.2, 0, -0.52, 0, () => {
        const L = 1.36, W = 0.72;
        for (const sx of [-1, 1])
          for (const sz of [-1, 1]) {
            const hh = sx < 0 ? 0.62 : 0.42;
            p.lathe([0.045, 0, 0.045, hh - 0.12, 0.03, hh - 0.1, 0.055, hh - 0.05, 0.03, hh - 0.01, 0, hh], (sx * L) / 2, 0, (sz * W) / 2, C.woodD, { seg: 6 });
          }
        for (const sz of [-1, 1]) p.box(L, 0.1, 0.04, 0, 0.24, (sz * W) / 2, C.wood, { j: 0.12 });
        p.box(0.04, 0.26, W, -L / 2, 0.38, 0, C.wood, { j: 0.12 });
        p.box(0.04, 0.12, W, L / 2, 0.26, 0, C.wood, { j: 0.12 });
        for (let i = 0; i < 6; i++) p.box(0.14, 0.02, W - 0.04, -L / 2 + 0.16 + i * 0.21, 0.22, 0, C.woodL, { j: 0.15, bev: 0.004, ry: p.r(-0.03, 0.03) });
        p.box(L - 0.08, 0.1, W - 0.08, 0, 0.29, 0, C.linen, { bev: 0.04 });
        // straw poking out
        for (let i = 0; i < 10; i++) p.box(0.16, 0.01, 0.014, p.r(-0.6, 0.6), 0.245, (p.rnd() < 0.5 ? -1 : 1) * (W / 2 - 0.02), C.straw, { ry: p.r(1.2, 1.9), rz: p.r(-0.3, 0.3), bev: 0, j: 0.15 });
        // A stitched half-canopy leaves the foot of the bed visible from overhead.
        for (const z of [-0.36,0.36]) {
          p.cyl(0.032,0.044,0.97,-0.675,0.52,z,C.woodR,{seg:6});
          p.cyl(0.049,0.049,0.065,-0.675,0.946,z,C.bronze,{b:METAL,seg:6});
          p.sph(0.061,-0.675,1.034,z,0x8df8da,{b:GLOW,g:1.3,seg:6,tseg:4});
          p.tube([[-0.67,0.94,z],[-0.49,0.907,z],[-0.29,0.81,z],[-0.19,0.68,z]],
            0.025,C.gold,{b:METAL,seg:5});
        }
        for (let i=0;i<5;i++) {
          const z=(i-2)*0.14;
          p.box(0.51,0.044,0.141,-0.44,0.84,z,i%2 ? 0x31767b : 0x23515e,{rz:-0.38,bev:0.01});
          p.box(0.03,0.094,0.094,-0.205,0.715,z,C.gold,{b:METAL,rx:PI/4});
        }
        const bc = BLANKETS[v % 4];
        p.box(L * 0.6, 0.05, W - 0.02, L * 0.17, 0.345, 0, bc, { bev: 0.022 });
        p.box(0.09, 0.065, W - 0.01, -L * 0.13, 0.355, 0, 0xb8ac90, { bev: 0.03 });
        p.box(L * 0.6, 0.2, 0.02, L * 0.17, 0.25, W / 2 + 0.005, bc, { bev: 0.008, j: 0.03 });
        for (const x of [-0.059,0.516]) p.box(0.032,0.012,0.66,x,0.375,0,0xe9bc65,{bev:0});
        p.box(0.23,0.015,0.23,0.23,0.377,0,0xf6cd80,{ry:PI/4});
        p.box(0.15,0.016,0.15,0.23,0.386,0,bc,{ry:PI/4});
        p.sph(0.17, -L / 2 + 0.22, 0.37, 0, 0xb4a888, { sy: 0.4, sz: 1.35, seg: 8 });
      });
    } else {
      // bone-and-fur nest
      p.at(-0.15, 0, -0.42, 0, () => {
        p.torus(0.46, 0.13, 0, 0.07, 0, C.strawD, { rx: PI / 2, sz: 0.75, seg: 12, tseg: 5 });
        for (let i = 0; i < 26; i++) {
          const a = p.r(TAU), rr = p.r(0.36, 0.58);
          p.box(p.r(0.2, 0.32), 0.012, 0.016, Math.cos(a) * rr, p.r(0.08, 0.17), Math.sin(a) * rr, C.straw, { ry: -a + PI / 2 + p.r(-0.5, 0.5), rz: p.r(-0.3, 0.3), bev: 0, j: 0.18 });
        }
        p.sph(0.4, 0, 0.06, 0, 0x4a3524, { sy: 0.28, seg: 9, tseg: 5 });
        // fur tufts
        for (let i = 0; i < 14; i++) {
          const a = p.r(TAU), rr = p.r(0, 0.32);
          p.cyl(0, 0.045, 0.09, Math.cos(a) * rr, 0.17 - rr * 0.12, Math.sin(a) * rr, p.rnd() < 0.5 ? 0x5a4230 : 0x3e2c1e, { seg: 4, rx: p.r(-0.6, 0.6), rz: p.r(-0.6, 0.6) });
        }
        // rib arches at the back
        for (let i = 0; i < 5; i++) {
          const a = PI * 1.12 + (i / 4) * PI * 0.76;
          const cx = Math.cos(a), cz = Math.sin(a);
          const hh = 0.55 + (i === 2 ? 0.14 : i % 2 ? 0.06 : 0);
          p.tube([[cx * 0.56, 0, cz * 0.56], [cx * 0.66, hh * 0.45, cz * 0.66], [cx * 0.56, hh * 0.85, cz * 0.56], [cx * 0.36, hh, cz * 0.36]], (t) => 0.032 * (1 - t * 0.75), C.bone, { seg: 5 });
        }
      });
    }
    // personal items on the right
    switch (v) {
      case 0:
        chest(p, 0.72, -0.66, -0.25, false, false, 0.62);
        candle(p, 0.72, 0.262, -0.66, 0.12);
        break;
      case 1:
        p.post(0.022, 0.6, 0.7, 0, -0.72, C.woodD, { seg: 5, rz: 0.06 });
        skull(p, 0.7, 0.56, -0.72, 0.3, 1.3);
        candle(p, 0.55, 0, -0.42, 0.1);
        bone(p, 0.75, 0.02, -0.35, 0.3, 0.7);
        break;
      case 2:
        stool(p, 0.7, -0.66);
        candle(p, 0.66, 0.28, -0.66, 0.14);
        p.lathe([0, 0, 0.04, 0, 0.045, 0.09, 0.035, 0.09, 0.03, 0.02, 0, 0.02], 0.78, 0.28, -0.6, C.woodR, { seg: 6 });
        break;
      default:
        for (let i = 0; i < 4; i++) bone(p, 0.66 + p.r(-0.1, 0.1), 0.02 + i * 0.012, -0.62 + p.r(-0.12, 0.12), p.r(0.22, 0.34), p.r(TAU), p.r(-0.1, 0.1));
        skull(p, 0.74, 0.02, -0.5, -0.5);
        candle(p, 0.52, 0, -0.78, 0.13);
        break;
    }
    if (v%2) {
      // Nest wards: small suspended lamps on the back ribs.
      for (const dx of [-0.32,0.32]) {
        p.tube([[-0.15+dx,0,-0.81],[-0.15+dx,0.71,-0.81],[-0.15+dx,0.83,-0.64]],
          0.024,C.bronze,{b:METAL,seg:5});
        p.lathe([0,-0.19,0.083,-0.066,0.073,0,0,0.06],-0.15+dx,0.77,-0.64,0x85efd3,{b:GLOW,g:1.25,seg:6});
        p.cyl(0.105,0.086,0.046,-0.15+dx,0.766,-0.64,C.gold,{b:METAL,seg:6});
      }
    }
    // pelt rug in front
    p.disc(0.34, 0.1, 0.014, 0.42, v % 2 ? 0x56402c : 0x6a5a48, { irr: 0.22, seg: 11, sx: 1.5, ry: p.r(-0.4, 0.4), ao: false });
    p.disc(0.22, 0.1, 0.017, 0.42, v % 2 ? 0x6a5038 : 0x80705a, { irr: 0.2, seg: 9, sx: 1.5, ao: false });
  });
};

// ── Hatchery ────────────────────────────────────────────────────────────────
function egg(p: PB, x: number, y: number, z: number, s = 1): void {
  const hex = p.pick([0xe6dcc0, 0xd4d8c8, 0xe0cfa8, 0xcfc6b4] as const);
  p.sph(0.058 * s, x, y, z, hex, { sy: 1.32, seg: 7, tseg: 5, rx: p.r(-0.5, 0.5), rz: p.r(-0.5, 0.5), j: 0.04 });
}
function nest(p: PB, x: number, z: number, R: number, eggs: number): void {
  p.at(x, 0, z, p.r(TAU), () => {
    p.torus(R * 0.76, R * 0.3, 0, R * 0.2, 0, C.strawD, { rx: PI / 2, sz: 0.62, seg: 11, tseg: 5 });
    p.disc(R * 0.7, 0, 0.03, 0, 0x7a5e26, { seg: 8 });
    const n = Math.round(R * 90);
    for (let i = 0; i < n; i++) {
      const a = p.r(TAU), rr = R * p.r(0.55, 1.08);
      p.box(p.r(0.16, 0.3), 0.012, 0.015, Math.cos(a) * rr, R * p.r(0.12, 0.42), Math.sin(a) * rr, p.rnd() < 0.5 ? C.straw : 0xd9bc66, {
        ry: -a + PI / 2 + p.r(-0.45, 0.45), rz: p.r(-0.25, 0.25), bev: 0, j: 0.16,
      });
    }
    for (let i = 0; i < eggs; i++) {
      const a = (i / Math.max(1, eggs)) * TAU + p.r(0.4), rr = eggs === 1 ? 0 : R * (i % 2 ? 0.34 : 0.2);
      egg(p, Math.cos(a) * rr, 0.085, Math.sin(a) * rr);
    }
  });
}
/** original plump "cave-fowl": slate-violet body, pale belly, ember crest, twin tail plumes */
function fowl(p: PB, x: number, z: number, ry: number, s = 1, pecking = false): void {
  p.at(x, 0, z, ry, () => {
    p.sph(0.16, 0, 0.21, 0, 0x5c5670, { sx: 0.92, sy: 0.95, sz: 1.22, seg: 8, tseg: 6 });
    p.sph(0.13, 0, 0.17, 0.05, 0xa29cb0, { sx: 0.9, sy: 0.85, sz: 1.1, seg: 7, tseg: 5 });
    for (const sx of [-1, 1]) p.sph(0.11, sx * 0.115, 0.23, -0.02, 0x45405a, { sx: 0.35, sy: 0.8, sz: 1.25, seg: 6, tseg: 4, rx: 0.25 });
    const hy = pecking ? 0.2 : 0.4, hz = pecking ? 0.24 : 0.14;
    p.tube([[0, 0.3, 0.1], [0, hy, hz]], 0.06, 0x5c5670, { seg: 6 });
    p.sph(0.078, 0, hy, hz, 0x645e7a, { seg: 7, tseg: 5 });
    p.cyl(0, 0.028, 0.085, 0, hy - (pecking ? 0.05 : 0.01), hz + (pecking ? 0.07 : 0.1), 0xdc9a2c, { seg: 5, rx: pecking ? 2.4 : PI / 2 });
    for (const sx of [-1, 1]) {
      p.sph(0.019, sx * 0.058, hy + 0.02, hz + 0.045, 0xf2e8b8, { seg: 5, tseg: 3, ao: false });
      p.sph(0.009, sx * 0.07, hy + 0.02, hz + 0.055, C.dark, { seg: 4, tseg: 2, ao: false });
    }
    for (let i = 0; i < 3; i++) p.cyl(0, 0.02, 0.07 - i * 0.012, 0, hy + 0.095 - i * 0.01, hz + 0.03 - i * 0.04, 0xd2502a, { seg: 4, sx: 0.5, rx: -0.3 - i * 0.3, ao: false });
    for (const sx of [-1, 1]) {
      p.box(0.035, 0.26, 0.012, sx * 0.045, 0.36, -0.24, sx < 0 ? 0x3c3850 : 0x4a4662, { rx: -0.75, rz: sx * 0.18, bev: 0.005 });
      p.cyl(0.011, 0.011, 0.1, sx * 0.06, 0.05, 0.02, 0xcc8a2c, { seg: 4 });
      p.box(0.05, 0.012, 0.075, sx * 0.06, 0.008, 0.045, 0xcc8a2c, { bev: 0.003 });
    }
    p.box(0.04, 0.2, 0.012, 0, 0.33, -0.22, 0x565070, { rx: -0.95, bev: 0.005 });
  }, s);
}
const hatchery: RoomFn = (p, v, mask) => {
  for (let i = 0; i < 16; i++) p.box(p.r(0.14, 0.28), 0.008, 0.014, p.r(-0.9, 0.9), 0.008, p.r(-0.9, 0.9), C.straw, { ry: p.r(PI), bev: 0, j: 0.2, ao: false });
  for (let i = 0; i < 14; i++) p.disc(0.014, p.r(-0.8, 0.8), 0.006, p.r(-0.8, 0.8), 0xd8b860, { seg: 4 });
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    // wicker fence
    const np = Math.max(3, Math.round(w / 0.4) + 1);
    for (let i = 0; i < np; i++) {
      const x = x0 + 0.06 + ((w - 0.12) * i) / (np - 1);
      p.post(0.028, 0.46 + p.r(0.05), x, 0, -0.9, C.woodD, { seg: 5, rz: p.r(-0.05, 0.05) });
    }
    for (let r = 0; r < 5; r++) {
      const pts: V[] = [];
      for (let i = 0; i < np; i++) {
        const x = x0 + 0.06 + ((w - 0.12) * i) / (np - 1);
        pts.push([x, 0.07 + r * 0.085 + p.r(-0.008, 0.008), -0.9 + ((i + r) % 2 ? 0.034 : -0.034)]);
      }
      p.tube(pts, 0.017, r % 2 ? 0x8c6c3c : 0x7a5a30, { seg: 4, j: 0.12 });
    }
    if ((v + k) % 2 === 0) {
      // feed trough
      p.at(cx, 0, -0.66, 0, () => {
        const L = Math.min(1.1, w - 0.4);
        for (const sx of [-1, 1]) p.slab(0.05, 0.2, 0.3, sx * (L / 2), 0, 0, C.woodD);
        p.box(L, 0.03, 0.2, 0, 0.07, 0, C.wood, { j: 0.1 });
        for (const sz of [-1, 1]) p.box(L, 0.14, 0.03, 0, 0.13, sz * 0.115, C.wood, { rx: sz * -0.3, j: 0.12 });
        p.box(L - 0.06, 0.03, 0.17, 0, 0.14, 0, 0xd8b860, { bev: 0.012, ao: false });
        for (let i = 0; i < 12; i++) p.sph(0.014, p.r(-L / 2 + 0.06, L / 2 - 0.06), 0.16, p.r(-0.06, 0.06), 0xe6c870, { seg: 4, tseg: 2, ao: false });
      });
    } else {
      sack(p, cx - 0.35, -0.68, 0.95, p.r(TAU));
      if (w > 1.6) sack(p, cx + 0.1, -0.7, 0.85, p.r(TAU));
      if (w > 1.6) sack(p, cx + 0.52, -0.6, 0.8, 0.6, true);
      for (let i = 0; i < 10; i++) p.disc(0.016, cx + 0.5 + p.r(-0.2, 0.2), 0.007, -0.38 + p.r(-0.1, 0.1), 0xe6c870, { seg: 4 });
    }
  });
  const interior = mask === 15;
  switch (v) {
    case 0:
      nest(p, -0.2, 0.05, 0.3, 4);
      fowl(p, 0.42, 0.3, -2.2);
      break;
    case 1:
      nest(p, 0.38, -0.2, 0.24, 2);
      fowl(p, -0.35, 0.25, 0.7, 1, true);
      if (interior) fowl(p, -0.15, -0.4, 2.6, 0.9);
      break;
    case 2:
      nest(p, 0.05, 0.0, 0.36, 6);
      fowl(p, -0.5, 0.45, 1.2, 0.95);
      // hatched shell
      p.lathe([0, 0, 0.04, 0.012, 0.058, 0.05, 0.05, 0.05, 0.035, 0.02, 0, 0.012], 0.55, 0.005, 0.3, 0xe6dcc0, { seg: 6 });
      break;
    default:
      nest(p, 0.25, 0.25, 0.28, 3);
      fowl(p, -0.4, -0.1, 0.4);
      for (let i = 0; i < 3; i++) fowl(p, -0.15 + i * 0.2, 0.55 - i * 0.08, p.r(TAU), 0.36);
      break;
  }
};

// ── Training ────────────────────────────────────────────────────────────────
function strawMat(p: PB, x: number, z: number, w: number, d: number, ry: number): void {
  p.at(x, 0, z, ry, () => {
    const n = Math.round(d / 0.07);
    for (let i = 0; i < n; i++) p.box(w + p.r(-0.03, 0.03), 0.03, d / n - 0.004, 0, 0.018, -d / 2 + ((i + 0.5) * d) / n, i % 2 ? C.straw : 0xb8963e, { bev: 0.01, j: 0.1, ao: false });
    for (const sx of [-0.3, 0, 0.3]) p.box(0.025, 0.036, d + 0.01, sx * w, 0.02, 0, C.leather, { bev: 0.005, ao: false });
  });
}
function dummy(p: PB, x: number, z: number, ry: number, withShield: boolean): void {
  p.at(x, 0, z, ry, () => {
    p.box(0.7, 0.07, 0.1, 0, 0.035, 0, C.woodD, { ry: PI / 4 });
    p.box(0.7, 0.07, 0.1, 0, 0.05, 0, C.woodD, { ry: -PI / 4 });
    p.post(0.05, 1.3, 0, 0, 0, C.wood, { seg: 7 });
    for (const a of [0, PI / 2, PI, -PI / 2]) p.box(0.04, 0.34, 0.04, Math.cos(a) * 0.12, 0.18, Math.sin(a) * 0.12, C.woodD, { ry: -a, rz: -0.75 });
    p.box(0.96, 0.07, 0.07, 0, 1.06, 0, C.wood, { bev: 0.015 });
    p.lathe([0, 0.55, 0.15, 0.57, 0.2, 0.72, 0.215, 1.0, 0.18, 1.18, 0.09, 1.26, 0, 1.27], 0, 0, 0, C.sack, { seg: 9, smooth: true });
    p.torus(0.17, 0.014, 0, 0.62, 0, C.rope, { rx: PI / 2, seg: 9, tseg: 3 });
    p.torus(0.105, 0.014, 0, 1.24, 0, C.rope, { rx: PI / 2, seg: 8, tseg: 3 });
    p.sph(0.125, 0, 1.38, 0, 0xa8925e, { seg: 8, sy: 1.08 });
    for (const sx of [-1, 1]) {
      p.box(0.045, 0.012, 0.01, sx * 0.045, 1.4, 0.118, C.dark, { rz: 0.7, bev: 0, ao: false });
      p.box(0.045, 0.012, 0.01, sx * 0.045, 1.4, 0.118, C.dark, { rz: -0.7, bev: 0, ao: false });
      for (let i = 0; i < 5; i++) p.box(0.14, 0.01, 0.012, sx * 0.52, 1.06 + p.r(-0.03, 0.03), p.r(-0.03, 0.03), C.straw, { rz: p.r(-0.5, 0.5), ry: p.r(-0.4, 0.4), bev: 0, j: 0.15 });
    }
    p.box(0.09, 0.012, 0.01, 0, 1.33, 0.12, C.dark, { bev: 0, ao: false });
    // target rings
    p.cyl(0.14, 0.14, 0.012, 0, 0.92, 0.212, 0x9a2222, { rx: PI / 2, seg: 12, ao: false });
    p.cyl(0.095, 0.095, 0.012, 0, 0.92, 0.218, 0xd8d0b8, { rx: PI / 2, seg: 12, ao: false });
    p.cyl(0.045, 0.045, 0.012, 0, 0.92, 0.224, 0x9a2222, { rx: PI / 2, seg: 10, ao: false });
    // A painted sparring circle doubles as a footwork guide.
    p.ring(0.44,0.49,0,0.04,0,0x9c2520,{seg:24});
    p.ring(0.492,0.507,0,0.041,0,C.gold,{b:METAL,seg:24});
    for (let j=0;j<8;j++) {
      const a=j*PI/4;
      p.box(0.074,0.013,0.074,0.47*Math.cos(a),0.046,0.47*Math.sin(a),C.straw,{ry:PI/4-a,bev:0});
    }
    for (const side of [-1,1]) {
      p.sph(0.161,side*0.29,1.075,0,0x862729,{sy:0.76,sz:1.16,seg:7,tseg:4});
      p.cyl(0.168,0.178,0.047,side*0.29,1.044,0,C.bronze,{b:METAL,seg:8});
    }
    p.cyl(0.174,0.183,0.039,0,1.412,0,C.goldD,{b:METAL,seg:10});
    p.extrude([-0.135,0,-0.1,0.14,0.07,0.23,0.242,0.15,0.079,0.105,0.045,0],
      0.059,0,1.536,0,0xc73726,{ry:PI/2});
    // battered pot helm
    p.lathe([0.135, 0, 0.14, 0.09, 0.1, 0.15, 0, 0.17], 0, 1.4, 0, C.iron, { b: METAL, seg: 8 });
    if (withShield) p.at(-0.44, 0.9, 0.07, 0.15, () => shield(p, C.blue, 0.2));
  });
}
function archeryTarget(p: PB, x: number, z: number, ry: number): void {
  p.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) p.tube([[sx * 0.34, 0, 0.12], [sx * 0.06, 1.1, -0.06]], 0.025, C.woodD, { seg: 5 });
    p.tube([[0, 0, -0.42], [0, 1.1, -0.06]], 0.025, C.woodD, { seg: 5 });
    p.at(0, 0.72, 0.05, 0, () => {
      p.cyl(0.36, 0.36, 0.1, 0, 0, 0, C.straw, { rx: PI / 2, seg: 14 });
      p.torus(0.36, 0.03, 0, 0, 0, C.strawD, { seg: 14, tseg: 4 });
      const cols = [0xd8d0b8, 0x2a2a30, 0x2c5a8a, 0x9a2222, 0xd8a020];
      cols.forEach((c, i) => p.cyl(0.32 - i * 0.065, 0.32 - i * 0.065, 0.01, 0, 0, 0.052 + i * 0.004, c, { rx: PI / 2, seg: 14, ao: false, j: 0.03 }));
      for (let i = 0; i < 3; i++) {
        const ax = p.r(-0.18, 0.18), ay = p.r(-0.18, 0.18);
        p.cyl(0.007, 0.007, 0.34, ax, ay, 0.23, C.woodL, { rx: PI / 2 + p.r(-0.15, 0.15), seg: 4 });
        p.box(0.05, 0.004, 0.08, ax, ay, 0.37, 0xb03030, { bev: 0 });
        p.box(0.004, 0.05, 0.08, ax, ay, 0.37, 0xb03030, { bev: 0 });
      }
    }, 1, -0.16);
  });
}
function weaponRack(p: PB, cx: number, w: number): void {
  const hw = Math.min(0.7, w / 2 - 0.2);
  p.at(cx, 0, -0.8, 0, () => {
    for (const sx of [-1, 1]) {
      p.slab(0.07, 1.35, 0.07, sx * hw, 0, 0, C.woodD, { bev: 0.012 });
      p.slab(0.09, 0.06, 0.36, sx * hw, 0, 0.06, C.woodD);
      p.box(0.05, 0.4, 0.05, sx * hw, 0.2, 0.13, C.woodD, { rx: -0.6 });
    }
    p.box(hw * 2 + 0.2, 0.06, 0.05, 0, 1.2, 0.05, C.wood, { j: 0.1 });
    p.box(hw * 2 + 0.2, 0.06, 0.05, 0, 0.5, 0.05, C.wood, { j: 0.1 });
    p.box(hw * 2 + 0.1, 0.05, 0.22, 0, 0.06, 0.16, C.wood, { j: 0.1 });
    const n = Math.max(3, Math.round(hw * 2 / 0.24));
    for (let i = 0; i < n; i++) {
      const x = -hw + 0.14 + ((hw * 2 - 0.28) * i) / (n - 1);
      const kind = (i + p.ri(4)) % 4;
      p.at(x, 0.09, 0.2, p.r(-0.3, 0.3), () => {
        if (kind === 0) sword(p, 0.75);
        else if (kind === 1) axe(p, 0.95, p.rnd() < 0.5);
        else if (kind === 2) spear(p, 1.45, true);
        else spear(p, 1.55);
      }, 1, -0.085);
    }
  });
}
const training: RoomFn = (p, v, mask) => {
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    if ((v + k) % 2 === 0) weaponRack(p, cx, w);
    else {
      // pell posts wrapped in rope + practice swords in a barrel
      const n = w > 1.6 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const x = cx - 0.62 + i * 0.5 + (w > 1.6 ? 0 : 0.3);
        const hh = 1.25 + p.r(0.2);
        p.post(0.075, hh, x, 0, -0.76, C.wood, { seg: 7, j: 0.12 });
        p.cyl(0.085, 0.1, 0.1, x, 0.05, -0.76, C.stoneD, { seg: 7 });
        for (let r = 0; r < 5; r++) p.torus(0.08, 0.016, x, hh * 0.5 + r * 0.034, -0.76, C.rope, { rx: PI / 2, seg: 8, tseg: 3, j: 0.1 });
        for (let c = 0; c < 4; c++) p.box(0.1, 0.012, 0.02, x + p.r(-0.02, 0.02), hh * p.r(0.35, 0.95), -0.69, C.woodD, { rz: p.r(-0.6, 0.6), bev: 0 });
      }
      if (w > 1.6) {
        barrel(p, cx + 0.68, -0.72, 0.8, true);
        for (let i = 0; i < 3; i++) p.at(cx + 0.68 + p.r(-0.06, 0.06), 0.15, -0.72 + p.r(-0.06, 0.06), p.r(TAU), () => sword(p, 0.6, true), 1, p.r(-0.2, 0.2), PI + p.r(-0.2, 0.2));
      }
    }
  });
  const interior = mask === 15;
  switch (v) {
    case 0:
      dummy(p, interior ? -0.42 : 0.0, interior ? -0.42 : 0.15, 0.5, false);
      if (interior) strawMat(p, 0.3, 0.4, 0.9, 0.6, 0.1);
      break;
    case 1:
      strawMat(p, 0, 0.1, 1.2, 0.8, p.r(-0.1, 0.1));
      p.at(-0.15, 0.06, 0.1, 0.5, () => sword(p, 0.6, true), 1, PI / 2);
      p.at(0.2, 0.065, 0.2, -0.9, () => sword(p, 0.6, true), 1, PI / 2);
      if (interior) bucket(p, 0.72, -0.7);
      break;
    case 2:
      dummy(p, interior ? 0.45 : 0.0, interior ? -0.4 : 0.2, -0.4, true);
      if (interior) strawMat(p, -0.35, 0.45, 0.8, 0.55, -0.15);
      break;
    default:
      archeryTarget(p, interior ? -0.45 : 0, interior ? -0.45 : 0.1, 0.45);
      if (interior) strawMat(p, 0.4, 0.5, 0.7, 0.5, 0.3);
      break;
  }
};

// ── Library ─────────────────────────────────────────────────────────────────
const BOOKS = [0x7c2222, 0x21406e, 0x2e5c36, 0x6e4c1e, 0x4c2c62, 0x8c6c2e, 0x2c2c34, 0x7e5c3c, 0x8a3a1a, 0x1e5058] as const;
function bookRow(p: PB, x0: number, x1: number, y: number, z: number): void {
  let x = x0 + 0.01;
  while (x < x1 - 0.05) {
    const roll = p.rnd();
    if (roll < 0.07) {
      x += p.r(0.05, 0.14);
      continue;
    }
    if (roll < 0.15 && x < x1 - 0.3) {
      // horizontal stack
      const n = 2 + p.ri(3);
      for (let i = 0; i < n; i++) p.box(0.22, 0.045, 0.17, x + 0.12, y + 0.024 + i * 0.047, z + p.r(-0.02, 0.02), p.pick(BOOKS), { bev: 0.004, j: 0.14, ry: p.r(-0.15, 0.15) });
      x += 0.26;
      continue;
    }
    const w = p.r(0.035, 0.075), h = p.r(0.22, 0.34), d = p.r(0.2, 0.26);
    const lean = roll > 0.93 ? 0.22 : 0;
    const hex = p.pick(BOOKS);
    p.at(x + w / 2 + (lean ? 0.03 : 0), y, z + 0.13 - d / 2, 0, () => {
      p.box(w, h, d, 0, h / 2, 0, hex, { bev: 0.005, j: 0.16 });
      if (p.rnd() < 0.6) p.box(w + 0.003, 0.016, 0.01, 0, h * p.r(0.65, 0.85), d / 2, C.gold, { bev: 0, j: 0.1 });
      if (p.rnd() < 0.3) p.box(w + 0.003, 0.016, 0.01, 0, h * 0.2, d / 2, C.gold, { bev: 0, j: 0.1 });
    }, 1, 0, lean);
    x += w + 0.004 + (lean ? 0.06 : 0);
  }
}
function bookshelf(p: PB, x0: number, x1: number, tall: boolean): void {
  const a = x0 + 0.05, b = x1 - 0.05, w = b - a, cx = (a + b) / 2;
  const H = tall ? 2.04 : 1.6, zc = -0.76, D = 0.38;
  p.slab(w, H, 0.03, cx, 0, -0.945, C.woodD, { bev: 0.004 });
  const bays = w > 1.2 ? 2 : 1;
  for (let i = 0; i <= bays; i++) p.slab(0.06, H, D, a + 0.03 + ((w - 0.06) * i) / bays, 0, zc, C.wood, { bev: 0.01, j: 0.1 });
  p.slab(w + 0.04, 0.09, D + 0.03, cx, 0, zc, C.woodD, { bev: 0.015 });
  p.slab(w + 0.1, 0.08, D + 0.07, cx, H, zc, C.woodD, { bev: 0.025 });
  p.slab(w + 0.04, 0.03, D + 0.03, cx, H - 0.03, zc, C.woodL, { bev: 0.008 });
  const n = tall ? 5 : 4;
  for (let s = 0; s < n; s++) {
    const y = 0.09 + (s * (H - 0.14)) / n;
    if (s > 0) p.slab(w - 0.04, 0.035, D - 0.03, cx, y - 0.035, zc, C.wood, { bev: 0.006, j: 0.1 });
    for (let i = 0; i < bays; i++) {
      const bx0 = a + 0.06 + ((w - 0.06) * i) / bays, bx1 = a + ((w - 0.06) * (i + 1)) / bays;
      if (p.rnd() < 0.12) {
        // a shelf bay of scrolls instead of books
        for (let k = 0; k < 7; k++) p.cyl(0.035, 0.035, 0.3, bx0 + 0.06 + (k % 4) * 0.085 + (k > 3 ? 0.04 : 0), y + 0.036 + (k > 3 ? 0.062 : 0), zc, C.page, { rx: PI / 2, seg: 6, j: 0.1 });
      } else bookRow(p, bx0, bx1, y, zc);
    }
  }
  // clutter on top
  if (tall) {
    if (p.rnd() < 0.5) skull(p, cx + p.r(-0.4, 0.4), H + 0.08, zc, p.r(-0.4, 0.4));
    else candle(p, cx + p.r(-0.4, 0.4), H + 0.08, zc, 0.14);
    for (let i = 0; i < 2; i++) p.box(0.24, 0.045, 0.18, cx + p.r(-0.5, 0.5), H + 0.103 + i * 0.001, zc, p.pick(BOOKS), { ry: p.r(-0.5, 0.5), bev: 0.005, j: 0.15 });
  }
}
function openTome(p: PB, x: number, y: number, z: number, ry: number, s = 1): void {
  p.at(x, y, z, ry, () => {
    p.box(0.38, 0.016, 0.27, 0, 0.008, 0, p.pick(BOOKS), { bev: 0.004 });
    for (const sx of [-1, 1]) {
      p.box(0.175, 0.03, 0.25, sx * 0.09, 0.03, 0, C.page, { rz: sx * 0.1, bev: 0.008, ao: false });
      for (let i = 0; i < 5; i++) p.box(0.12, 0.002, 0.008, sx * 0.095, 0.048 + (sx * sx) * 0.001, -0.08 + i * 0.04, 0x3a3026, { rz: sx * 0.1, bev: 0, ao: false, j: 0 });
    }
    p.box(0.02, 0.004, 0.3, 0.02, 0.05, 0.03, 0x9a2222, { bev: 0, ao: false });
  }, s);
}
const library: RoomFn = (p, v, mask) => {
  const nOpen = openSides(mask).length;
  onEdges(p, mask, (x0, x1, k) => {
    if (nOpen >= 3 && k >= 2) return;
    bookshelf(p, x0, x1, (v + k) % 3 !== 2 || x1 - x0 < 1.6);
    if (p.rnd() < 0.4) {
      // rolling ladder leaning on the shelf
      const lx = (x0 + x1) / 2 + p.r(-0.5, 0.5);
      p.at(lx, 0, -0.36, 0, () => {
        for (const sx of [-1, 1]) p.box(0.035, 1.7, 0.035, sx * 0.14, 0.84, 0, C.woodL, { bev: 0.006 });
        for (let i = 0; i < 7; i++) p.cyl(0.013, 0.013, 0.28, 0, 0.2 + i * 0.22, 0, C.woodL, { rz: PI / 2, seg: 5 });
      }, 1, -0.13);
    }
  });
  const interior = mask === 15;
  if (!interior) {
    rug(p, 0.9, 0.6, C.blue, 0x9a7a2c, 0, 0.25, v % 2 ? PI / 2 : 0);
    if (v % 2) {
      for (let i = 0; i < 4; i++) p.box(0.24, 0.045, 0.18, 0.5, 0.024 + i * 0.047, 0.45, p.pick(BOOKS), { ry: p.r(-0.5, 0.5), bev: 0.005, j: 0.15 });
    }
    return;
  }
  switch (v) {
    case 0: {
      rug(p, 1.5, 1.05, C.purple, 0x9a7a2c, 0, 0, 0);
      p.at(0, 0, -0.28, 0, () => {
        table(p, 1.0, 0.5, 0.5, C.woodR);
        openTome(p, -0.05, 0.5, 0.02, 0.12);
        candle(p, 0.36, 0.5, -0.12, 0.16);
        // inkwell + quill
        p.lathe([0, 0, 0.03, 0, 0.035, 0.035, 0.018, 0.05, 0.018, 0.06, 0, 0.06], -0.38, 0.5, 0.1, 0x18202c, { seg: 6 });
        p.box(0.012, 0.2, 0.03, -0.37, 0.64, 0.1, 0xe8e4d8, { rz: -0.4, rx: 0.2, bev: 0.004 });
        for (let i = 0; i < 3; i++) p.box(0.22, 0.04, 0.16, 0.3, 0.52 + i * 0.042, 0.14, p.pick(BOOKS), { ry: p.r(-0.4, 0.4), bev: 0.005, j: 0.15 });
      });
      stool(p, 0, 0.3);
      break;
    }
    case 1: {
      rug(p, 1.2, 1.2, C.blue, 0x9a7a2c, 0, 0, 0);
      // scroll basket + book piles
      p.at(-0.5, 0, -0.5, 0, () => {
        p.lathe([0, 0, 0.17, 0, 0.22, 0.34, 0.2, 0.34, 0.15, 0.03, 0, 0.03], 0, 0, 0, 0x8c6c3c, { seg: 9 });
        for (let r = 0; r < 4; r++) p.torus(0.175 + r * 0.013, 0.012, 0, 0.05 + r * 0.085, 0, 0x7a5a30, { rx: PI / 2, seg: 9, tseg: 3 });
        for (let i = 0; i < 6; i++) {
          const a = p.r(TAU), rr = p.r(0.02, 0.11);
          p.cyl(0.03, 0.03, 0.5, Math.cos(a) * rr, 0.3, Math.sin(a) * rr, C.page, { seg: 6, rx: p.r(-0.25, 0.25), rz: p.r(-0.25, 0.25), j: 0.1 });
        }
      });
      for (const [bx, bz, n] of [[0.5, -0.45, 6], [0.55, 0.5, 3], [-0.5, 0.45, 4]] as const)
        for (let i = 0; i < n; i++) p.box(0.26, 0.05, 0.19, bx + p.r(-0.02, 0.02), 0.026 + i * 0.052, bz + p.r(-0.02, 0.02), p.pick(BOOKS), { ry: p.r(-0.6, 0.6), bev: 0.005, j: 0.15 });
      openTome(p, 0.05, 0.022, 0.05, 0.6, 1.1);
      candle(p, -0.5, 0.21 + 0.026, 0.45, 0.1);
      break;
    }
    case 2: {
      rug(p, 1.0, 1.4, C.red, 0x9a7a2c, 0, 0, 0);
      // lectern
      p.at(-0.1, 0, -0.45, 0.2, () => {
        p.lathe([0.2, 0, 0.2, 0.04, 0.08, 0.08, 0.05, 0.2, 0.07, 0.3, 0.045, 0.4, 0.045, 0.8, 0.09, 0.86, 0, 0.88], 0, 0, 0, C.woodR, { seg: 8 });
        p.at(0, 0.9, 0, 0, () => {
          p.box(0.5, 0.035, 0.38, 0, 0, 0, C.wood, { bev: 0.01 });
          p.box(0.5, 0.04, 0.03, 0, 0.03, 0.18, C.woodD);
          openTome(p, 0, 0.018, 0, 0, 1.05);
        }, 1, 0.45);
      });
      // floor candlestick
      p.lathe([0.12, 0, 0.12, 0.02, 0.03, 0.06, 0.02, 0.5, 0.035, 0.54, 0.02, 0.58, 0.02, 0.95, 0.07, 1.0, 0.07, 1.02, 0, 1.02], 0.5, 0, -0.55, C.bronze, { b: METAL, seg: 8 });
      candle(p, 0.5, 1.02, -0.55, 0.2, C.flame, 0.028);
      break;
    }
    default: {
      p.disc(0.72, 0, 0.012, 0, 0x9a7a2c, { seg: 16 });
      p.disc(0.65, 0, 0.016, 0, C.blue, { seg: 16, j: 0.03 });
      p.ring(0.4, 0.44, 0, 0.019, 0, 0x9a7a2c, { seg: 16 });
      // orrery
      p.at(0.0, 0, -0.15, 0, () => {
        p.lathe([0.16, 0, 0.16, 0.03, 0.05, 0.07, 0.03, 0.2, 0.05, 0.25, 0.025, 0.3, 0.025, 0.52, 0, 0.53], 0, 0, 0, C.bronze, { b: METAL, seg: 8 });
        p.sph(0.085, 0, 0.62, 0, 0x5a8cff, { b: GLOW, seg: 8, g: 1.5 });
        p.torus(0.2, 0.01, 0, 0.62, 0, C.gold, { b: METAL, seg: 14, tseg: 3, rx: PI / 2 + 0.3 });
        p.torus(0.27, 0.01, 0, 0.62, 0, C.bronze, { b: METAL, seg: 14, tseg: 3, rx: 0.5, ry: 0.8 });
        p.torus(0.33, 0.01, 0, 0.62, 0, C.gold, { b: METAL, seg: 16, tseg: 3, rx: PI / 2 - 0.2, rz: 0.2 });
        p.sph(0.03, 0.2, 0.67, 0.02, C.steel, { b: METAL, seg: 5 });
        p.sph(0.022, -0.3, 0.6, 0.12, C.gold, { b: METAL, seg: 5 });
      });
      for (let i = 0; i < 4; i++) p.box(0.26, 0.05, 0.19, 0.55, 0.026 + i * 0.052, 0.5, p.pick(BOOKS), { ry: p.r(-0.6, 0.6), bev: 0.005, j: 0.15 });
      break;
    }
  }
};

// ── Portal ──────────────────────────────────────────────────────────────────
const VIOLET = 0x9a4cff;
/** glowing rune on a plane facing +Z */
function glyph(p: PB, x: number, y: number, z: number, kind: number, s: number, hex: number, g = 2.4): void {
  const o = { b: GLOW, bev: 0, g };
  const t = 0.022 * s, d = 0.012;
  p.at(x, y, z, 0, () => {
    switch (kind % 5) {
      case 0:
        p.box(t, 0.2 * s, d, 0, 0, 0, hex, o);
        p.box(0.1 * s, t, d, 0.035 * s, 0.05 * s, 0, hex, { ...o, rz: 0.7 });
        p.box(0.1 * s, t, d, -0.035 * s, -0.04 * s, 0, hex, { ...o, rz: 0.7 });
        break;
      case 1:
        for (const a of [PI / 4, -PI / 4])
          for (const sg of [-1, 1]) p.box(0.12 * s, t, d, sg * 0.042 * s * (a > 0 ? 1 : -1), sg * 0.042 * s, 0, hex, { ...o, rz: -a });
        p.box(t * 1.4, t * 1.4, d, 0, 0, 0, hex, o);
        break;
      case 2:
        for (const yy of [-0.05, 0.03]) {
          p.box(0.1 * s, t, d, -0.033 * s, yy * s, 0, hex, { ...o, rz: 0.8 });
          p.box(0.1 * s, t, d, 0.033 * s, yy * s, 0, hex, { ...o, rz: -0.8 });
        }
        break;
      case 3:
        p.torus(0.07 * s, t * 0.5, 0, 0, 0, hex, { b: GLOW, g, seg: 8, tseg: 3 });
        p.box(t, 0.24 * s, d, 0, 0, 0, hex, o);
        break;
      default:
        p.box(0.14 * s, t, d, 0, 0.07 * s, 0, hex, o);
        p.box(t, 0.16 * s, d, 0, 0, 0, hex, o);
        p.box(0.09 * s, t, d, 0, -0.07 * s, 0, hex, { ...o, rz: 0.5 });
        break;
    }
  });
}
function monolith(p: PB, x: number, z: number, h: number, ry: number, hex: number, runeHex: number): void {
  p.at(x, 0, z, ry, () => {
    const lean = p.r(-0.05, 0.05);
    p.slab(0.46, 0.1, 0.38, 0, 0, 0, C.stoneD, { bev: 0.03 });
    p.at(0, 0.08, 0, 0, () => {
      // tapered 4-sided shaft with chipped facets
      p.lathe([0.24, 0, 0.215, h * 0.55, 0.17, h * 0.92, 0.1, h, 0, h + 0.02], 0, 0, 0, hex, { seg: 4, a0: PI / 4, sz: 0.72, j: 0.08 });
      p.box(0.12, 0.16, 0.1, 0.13, h * 0.7, 0.07, hex, { ry: 0.5, rz: 0.3, j: 0.12 });
      p.box(0.14, 0.2, 0.1, -0.14, h * 0.25, 0.08, hex, { ry: -0.4, rz: -0.2, j: 0.12 });
      const n = Math.max(2, Math.floor(h / 0.36));
      for (let i = 0; i < n; i++) {
        const yy = 0.28 + (i * (h - 0.5)) / Math.max(1, n - 1);
        const zz = 0.24 * 0.72 * 0.707 * (1 - (yy / h) * 0.2) + 0.012;
        glyph(p, 0, yy, zz, p.ri(5), 1.05, runeHex);
      }
    }, 1, 0, lean);
  });
}
const portal: RoomFn = (p, v, mask) => {
  // floor sigil
  const ph = v * 0.4;
  for (let i = 0; i < 8; i++) {
    const a = ph + (i / 8) * TAU;
    p.ring(0.6, 0.655, 0, 0.014, 0, VIOLET, { b: GLOW, g: 2.0, seg: 24 }, a + 0.06, a + TAU / 8 - 0.06);
  }
  p.ring(0.72, 0.74, 0, 0.014, 0, VIOLET, { b: GLOW, g: 1.2, seg: 20 });
  for (let i = 0; i < 4; i++) {
    const a = ph + (i / 4) * TAU + PI / 8;
    p.at(Math.cos(a) * 0.86, 0.016, Math.sin(a) * 0.86, -a + PI / 2, () => glyph(p, 0, 0, 0, v + i, 0.7, VIOLET, 1.8), 1, -PI / 2);
  }
  p.ring(0.5, 0.78, 0, 0.008, 0, 0x1a1626, { seg: 16 });
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    const stone = 0x4c4a64;
    if ((v + k) % 2 === 0 && w > 1.6) {
      // trilithon arch
      const h = 1.62;
      monolith(p, cx - 0.56, -0.74, h, 0.06, stone, VIOLET);
      monolith(p, cx + 0.56, -0.74, h, -0.06, stone, VIOLET);
      p.box(1.62, 0.26, 0.36, cx, h + 0.2, -0.74, stone, { bev: 0.05, rz: p.r(-0.02, 0.02) });
      p.box(0.3, 0.34, 0.4, cx, h + 0.2, -0.74, 0x3c3a52, { bev: 0.05 });
      glyph(p, cx, h + 0.2, -0.53, 3, 1.1, VIOLET, 3);
      for (const sx of [-1, 1]) glyph(p, cx + sx * 0.5, h + 0.2, -0.555, 2 + (sx > 0 ? 2 : 0), 0.7, VIOLET, 1.8);
    } else {
      monolith(p, cx - (w > 1.6 ? 0.5 : 0), -0.74, p.r(1.25, 1.7), p.r(-0.25, 0.25), stone, VIOLET);
      if (w > 1.6) {
        monolith(p, cx + 0.5, -0.76, p.r(0.8, 1.15), p.r(-0.25, 0.25), stone, VIOLET);
        // floating shard
        p.sph(0.1, cx + 0.5, 1.7, -0.76, 0x3c3a52, { seg: 4, tseg: 2, sy: 1.8, ry: p.r(TAU) });
        p.sph(0.045, cx + 0.5, 1.7, -0.76, VIOLET, { b: GLOW, seg: 4, tseg: 2, sy: 4.4, g: 1.6, ry: 0.4 });
      }
    }
    // rubble
    for (let i = 0; i < 4; i++) p.box(p.r(0.06, 0.14), p.r(0.05, 0.09), p.r(0.06, 0.12), cx + p.r(-0.8, 0.8) * (w / 2), 0.03, -0.45 + p.r(-0.08, 0.08), stone, { ry: p.r(TAU), j: 0.15 });
  });
  if (mask === 15) {
    // corner crystal studs
    for (let i = 0; i < 4; i++) {
      if ((i + v) % 2) continue;
      const sx = i & 1 ? 1 : -1, sz = i & 2 ? 1 : -1;
      p.lathe([0.1, 0, 0.08, 0.1, 0.05, 0.13, 0, 0.13], sx * 0.84, 0, sz * 0.84, 0x4c4a64, { seg: 5 });
      p.sph(0.04, sx * 0.84, 0.2, sz * 0.84, VIOLET, { b: GLOW, seg: 4, tseg: 2, sy: 2.2, g: 2.2 });
    }
  }
};

// ── Guard ───────────────────────────────────────────────────────────────────
const GUARD_BLUE = 0x2c4672;
function sandbags(p: PB, x0: number, x1: number, z: number): void {
  const w = x1 - x0;
  const n = Math.max(2, Math.round(w / 0.44));
  for (let row = 0; row < 3; row++) {
    const cnt = n - (row % 2);
    for (let i = 0; i < cnt; i++) {
      const x = x0 + (w * (i + 0.5 + (row % 2) * 0.5)) / n;
      p.sph(0.24, x + p.r(-0.02, 0.02), 0.085 + row * 0.15, z + p.r(-0.02, 0.02), p.rnd() < 0.5 ? 0x8c7e5e : 0x7c7054, {
        sy: 0.4, sz: 0.68, seg: 8, tseg: 5, ry: p.r(-0.15, 0.15), j: 0.1,
      });
      p.box(0.012, 0.1, 0.2, x - 0.21, 0.085 + row * 0.15, z, 0x6a6048, { bev: 0.004 });
    }
  }
}
function bannerStand(p: PB, x: number, z: number, ry: number, hex: number, emblem: (u: number, v: number) => boolean, h = 1.9): void {
  p.at(x, 0, z, ry, () => {
    p.lathe([0.17, 0, 0.17, 0.05, 0.07, 0.1, 0.04, 0.16, 0, 0.16], 0, 0, 0, C.stoneD, { seg: 8 });
    p.post(0.022, h, 0, 0, 0, C.woodD, { seg: 6 });
    p.cyl(0, 0.03, 0.14, 0, h + 0.07, 0, C.steel, { b: METAL, seg: 4, sz: 0.4 });
    banner(p, 0.46, 0.95, h - 0.12, hex, 0xb9b4a8, emblem);
  });
}
// Bronze watch beacons face the hall. A single post marks each outside edge.
function watchBeacon(p: PB, x: number): void {
  p.lathe([0.13,0,0.135,0.14,0.068,0.2,0.055,1.26,0.16,1.35,0.16,1.42,0,1.42],
    x,0,-0.48,0x203148,{b:METAL,seg:6});
  for (const y of [0.19,1.25,1.43,1.72]) {
    const r=y<1.4 ? 0.095 : 0.166;
    p.cyl(r,r,0.055,x,y,-0.48,C.bronze,{b:METAL,seg:6});
  }
  p.lathe([0,1.4,0.12,1.46,0.12,1.71,0,1.84],x,0,-0.48,0x51caff,{b:GLOW,g:1.65,seg:6});
  for(const side of [-1,1]) p.box(0.029,0.3,0.03,x+side*0.085,1.58,-0.382,C.ironD,{b:METAL});
  p.cyl(0,0.18,0.28,x,1.87,-0.48,C.goldD,{b:METAL,seg:6});
  p.at(x,1.01,-0.39,0,()=>shield(p,GUARD_BLUE,0.195));
}
const guard: RoomFn = (p, v, mask) => {
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    switch ((v + k) % 3) {
      case 0:
        sandbags(p, x0 + 0.08, x1 - 0.08, -0.78);
        p.at(cx + 0.3, 0, -0.6, 0.4, () => spear(p, 1.5), 1, -0.28);
        break;
      case 1: {
        // shield + crossed halberds trophy rack
        p.at(cx, 0, -0.86, 0, () => {
          for (const sx of [-1, 1]) {
            p.slab(0.08, 1.75, 0.08, sx * 0.5, 0, 0, C.woodD, { bev: 0.015 });
            p.slab(0.1, 0.06, 0.34, sx * 0.5, 0, 0.1, C.woodD);
          }
          p.box(1.2, 0.09, 0.06, 0, 1.7, 0, C.wood);
          p.box(1.1, 0.07, 0.05, 0, 0.75, 0, C.wood);
          p.box(1.0, 0.05, 0.2, 0, 0.45, 0.1, C.wood, { j: 0.1 });
          for (const sg of [-1, 1]) p.at(sg * 0.42, 0.05, 0.07, 0, () => spear(p, 1.55, true), 1, 0, sg * 0.5);
          p.at(0, 1.12, 0.1, 0, () => shield(p, GUARD_BLUE, 0.27));
          helmet(p, -0.26, 0.475, 0.1, 0.3);
          helmet(p, 0.24, 0.475, 0.1, -0.2);
        });
        break;
      }
      default:
        bannerStand(p, cx - 0.55, -0.78, 0.1, GUARD_BLUE, diamondEmblem);
        if (w > 1.6) {
          barrel(p, cx + 0.5, -0.72, 0.85, true);
          for (let i = 0; i < 3; i++) p.at(cx + 0.5 + p.r(-0.07, 0.07), 0.05, -0.72 + p.r(-0.07, 0.07), p.r(TAU), () => spear(p, 1.3 + p.r(0.25), i === 0), 1, p.r(-0.12, 0.12), p.r(-0.12, 0.12));
        }
        crate(p, cx + (w > 1.6 ? 0.05 : 0.3), -0.74, 0.34, p.r(-0.3, 0.3));
        break;
    }
  });
  onEdges(p,mask,(x0,x1) => {
    if (x1-x0 > 1.1) watchBeacon(p,x0+0.25);
  });
  p.ring(0.52,0.556,0,0.029,0,0x438ed4,{b:GLOW,g:0.84,seg:16});
  for(const side of [-1,1]) p.box(0.13,0.022,0.13,side*0.54,0.034,0,C.goldD,{b:METAL,ry:PI/4});
  const interior = mask === 15;
  switch (v) {
    case 0:
      p.ring(0.34, 0.42, 0, 0.012, 0, C.stoneD, { seg: 12 });
      brazier(p, 0, 0, 1);
      break;
    case 1:
      if (interior) {
        p.at(-0.25, 0, -0.3, 0.3, () => {
          table(p, 0.7, 0.5, 0.42);
          helmet(p, -0.15, 0.42, 0.05, 0.6);
          p.lathe([0, 0, 0.04, 0, 0.045, 0.1, 0.036, 0.1, 0.032, 0.02, 0, 0.02], 0.18, 0.42, -0.08, C.woodR, { seg: 6 });
          for (let i = 0; i < 2; i++) p.box(0.035, 0.035, 0.035, 0.1 + i * 0.07, 0.44, 0.12, C.bone, { ry: p.r(1), bev: 0.006 });
          candle(p, -0.02, 0.42, -0.14, 0.1);
        });
        stool(p, 0.35, -0.05);
        stool(p, -0.45, 0.4);
      } else brazier(p, 0.1, 0.3, 0.9);
      break;
    case 2:
      rug(p, 1.1, 0.8, GUARD_BLUE, 0xa8a49a, 0, 0.1, 0);
      if (interior) {
        barrel(p, -0.66, -0.66, 0.8, true);
        for (let i = 0; i < 3; i++) p.at(-0.66 + p.r(-0.06, 0.06), 0.05, -0.66 + p.r(-0.06, 0.06), p.r(TAU), () => spear(p, 1.3), 1, p.r(-0.12, 0.12), p.r(-0.12, 0.12));
      }
      break;
    default:
      if (interior) bannerStand(p, -0.62, -0.62, 0.6, GUARD_BLUE, diamondEmblem, 1.7);
      rug(p, 0.8, 0.8, GUARD_BLUE, 0xa8a49a, 0.15, 0.15, PI / 4);
      break;
  }
};

// ── Workshop ────────────────────────────────────────────────────────────────
function hammer(p: PB, x: number, y: number, z: number, ry: number): void {
  p.at(x, y, z, ry, () => {
    p.cyl(0.013, 0.015, 0.3, 0, 0.015, 0, C.woodL, { rz: PI / 2, seg: 5 });
    p.box(0.06, 0.06, 0.13, 0.14, 0.03, 0, C.iron, { b: METAL, bev: 0.01 });
  });
}
function gear(p: PB, R: number, teeth: number, hex: number, thick = 0.05): void {
  const pts: number[] = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * TAU, da = TAU / teeth;
    const ri = R * 0.8;
    pts.push(Math.cos(a) * ri, Math.sin(a) * ri);
    pts.push(Math.cos(a + da * 0.15) * R, Math.sin(a + da * 0.15) * R);
    pts.push(Math.cos(a + da * 0.4) * R, Math.sin(a + da * 0.4) * R);
    pts.push(Math.cos(a + da * 0.55) * ri, Math.sin(a + da * 0.55) * ri);
  }
  p.extrude(pts, thick, 0, 0, 0, hex, { b: METAL });
  p.cyl(R * 0.3, R * 0.3, thick * 1.5, 0, 0, 0, C.ironD, { b: METAL, rx: PI / 2, seg: 8 });
  p.cyl(R * 0.1, R * 0.1, thick * 1.9, 0, 0, 0, C.dark, { rx: PI / 2, seg: 6, ao: false });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    p.cyl(R * 0.12, R * 0.12, thick * 1.08, Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55, 0, C.dark, { rx: PI / 2, seg: 5, ao: false });
  }
}
function anvil(p: PB, x: number, z: number, ry: number): void {
  p.at(x, 0, z, ry, () => {
    p.cyl(0.24, 0.27, 0.36, 0, 0.18, 0, C.wood, { seg: 10 });
    p.cyl(0.245, 0.275, 0.3, 0, 0.15, 0, C.bark, { seg: 10, open: true });
    p.disc(0.17, 0, 0.362, 0, C.woodL, { seg: 8 });
    p.torus(0.255, 0.012, 0, 0.3, 0, C.iron, { b: METAL, rx: PI / 2, seg: 10, tseg: 3 });
    p.extrude([-0.17, 0, 0.17, 0, 0.17, 0.05, 0.08, 0.09, 0.08, 0.17, 0.2, 0.2, 0.2, 0.29, -0.14, 0.29, -0.38, 0.265, -0.14, 0.2, -0.08, 0.17, -0.08, 0.09, -0.17, 0.05], 0.17, 0, 0.36, 0, 0x5c616c, { b: METAL });
    p.box(0.32, 0.012, 0.15, 0.03, 0.655, 0, 0x8a9099, { b: METAL, bev: 0.004 });
    hammer(p, 0.0, 0.662, 0.0, 0.6);
  });
}
function plankStack(p: PB, x: number, z: number, ry: number, layers = 4, L = 1.0): void {
  p.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) p.box(0.07, 0.05, 0.5, sx * L * 0.3, 0.025, 0, C.woodD);
    for (let l = 0; l < layers; l++)
      for (let i = 0; i < 3; i++) {
        if (l === layers - 1 && i === 2) continue;
        p.box(L + p.r(-0.1, 0.1), 0.04, 0.14, p.r(-0.04, 0.04), 0.07 + l * 0.043, (i - 1) * 0.15, p.pick([C.woodL, 0x9c7a48, 0x86663a] as const), { ry: p.r(-0.04, 0.04), j: 0.1, bev: 0.006 });
      }
  });
}
const workshop: RoomFn = (p, v, mask) => {
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    if ((v + k) % 2 === 0) {
      // forge
      const fw = Math.min(1.2, w - 0.3);
      p.at(cx - (w > 1.6 ? 0.2 : 0), 0, -0.7, 0, () => {
        for (let row = 0; row < 2; row++) {
          const n = 3 + (row % 2);
          for (let i = 0; i < n; i++) p.slab(fw / n - 0.01, 0.26, 0.5, -fw / 2 + ((i + 0.5) * fw) / n, row * 0.265, 0, p.pick([C.stone, C.stoneD, 0x5c5a62] as const), { bev: 0.03, j: 0.1 });
        }
        p.slab(fw + 0.06, 0.07, 0.56, 0, 0.53, 0, C.stoneD, { bev: 0.02 });
        // fire bed
        p.slab(fw - 0.24, 0.02, 0.36, 0, 0.6, 0, 0xff5a14, { b: GLOW, g: 1.5, bev: 0 });
        for (let i = 0; i < 16; i++) {
          const hot = p.rnd() < 0.55;
          p.sph(p.r(0.035, 0.06), p.r(-fw / 2 + 0.16, fw / 2 - 0.16), 0.63, p.r(-0.14, 0.14), hot ? (p.rnd() < 0.5 ? C.ember : 0xffa028) : 0x1a1512, { b: hot ? GLOW : MATTE, seg: 5, tseg: 3, g: 2.6, ao: false });
        }
        for (const sx of [-1, 1]) p.slab(0.1, 0.5, 0.5, sx * (fw / 2 - 0.03), 0.6, 0, C.stone, { bev: 0.025, j: 0.1 });
        p.slab(fw, 0.5, 0.08, 0, 0.6, -0.21, C.stoneD, { bev: 0.02 });
        // hood + chimney
        p.lathe([fw * 0.74, 1.08, 0.2, 1.62, 0.2, 2.3, 0.14, 2.3, 0.14, 1.6], 0, 0, 0, 0x4c4f58, { b: METAL, seg: 4, a0: PI / 4, sz: 0.6, j: 0.05 });
        p.box(fw + 0.04, 0.05, 0.56, 0, 1.09, 0.02, C.ironD, { b: METAL });
        // Square collars encase the flue. A flywheel runs on each hood face.
        for (const y of [1.66,1.99,2.24]) {
          p.box(0.393,0.068,0.296,0,y,0,C.bronze,{b:METAL,bev:0.012});
          p.box(0.321,0.036,0.215,0,y-0.064,0,0xff701a,{b:GLOW,g:1.45});
        }
        for (const side of [-1,1]) {
          p.tube([[side*fw*0.43,1.09,0.25],[side*0.175,1.61,0.116],[side*0.17,2.21,0.116]],
            0.027,C.goldD,{b:METAL,seg:5});
          p.at(0,1.33,side*0.23,side>0?0:PI,()=>{
            gear(p,0.223,11,0xd18537);
            p.torus(0.107,0.018,0,0,0.032,0xff7b16,{b:GLOW,g:1.55,seg:12,tseg:4});
          });
        }
        p.cyl(0.127,0.117,0.022,0,2.308,0,0xff9531,{b:GLOW,g:1.52,seg:4,a0:PI/4,sz:0.6});
        // iron bar heating in the coals
        p.tube([[0.1, 0.64, 0.0], [0.3, 0.68, 0.42]], 0.012, C.ironD, { b: METAL, seg: 4 });
        p.tube([[0.04, 0.63, -0.12], [0.1, 0.64, 0.0]], 0.014, 0xff8a28, { b: GLOW, seg: 4, g: 2.6 });
      });
      if (w > 1.6) {
        // bellows + quench bucket
        p.at(cx + 0.72, 0.36, -0.68, -0.5, () => {
          p.extrude([-0.2, 0, 0.14, -0.1, 0.14, 0.1], 0.2, 0, 0, 0, C.leather, { rx: PI / 2 });
          p.box(0.36, 0.02, 0.24, -0.02, 0.11, 0, C.wood, { rz: 0.28 });
          p.box(0.36, 0.02, 0.24, -0.02, -0.11, 0, C.wood, { rz: -0.28 });
          p.cyl(0.012, 0.025, 0.16, -0.27, 0, 0, C.iron, { b: METAL, rz: PI / 2, seg: 5 });
        });
        p.slab(0.26, 0.26, 0.3, cx + 0.72, 0, -0.68, C.woodD, { ry: -0.5 });
        bucket(p, cx + 0.62, -0.32, 1.0);
      }
    } else {
      // workbench + pegboard
      const bw = Math.min(1.5, w - 0.3);
      p.at(cx, 0, -0.7, 0, () => {
        table(p, bw, 0.48, 0.62, C.wood);
        p.slab(bw, 0.7, 0.03, 0, 0.95, -0.24, C.woodD, { bev: 0.006 });
        p.box(bw + 0.04, 0.05, 0.06, 0, 1.66, -0.23, C.wood);
        // hanging tools
        const n = Math.round(bw / 0.24);
        for (let i = 0; i < n; i++) {
          const tx = -bw / 2 + ((i + 0.5) * bw) / n;
          p.sph(0.012, tx, 1.52, -0.215, C.iron, { b: METAL, seg: 4, tseg: 3 });
          const kind = (i + v) % 4;
          if (kind === 0) {
            p.box(0.022, 0.28, 0.022, tx, 1.36, -0.2, C.woodL);
            p.box(0.13, 0.06, 0.05, tx, 1.2, -0.2, C.iron, { b: METAL, bev: 0.01 });
          } else if (kind === 1) {
            p.extrude([0, 0, 0.09, 0, 0.07, -0.34, 0.02, -0.34], 0.006, tx - 0.04, 1.42, -0.205, C.steel, { b: METAL });
            p.box(0.1, 0.1, 0.022, tx + 0.0, 1.47, -0.2, C.woodL, { bev: 0.02 });
          } else if (kind === 2) {
            for (const sg of [-1, 1]) p.box(0.014, 0.4, 0.012, tx + sg * 0.018, 1.32, -0.205, C.ironD, { b: METAL, rz: sg * 0.06 });
          } else {
            p.torus(0.07, 0.014, tx, 1.42, -0.2, C.rope, { seg: 9, tseg: 4 });
            p.torus(0.066, 0.014, tx + 0.01, 1.41, -0.18, C.rope, { seg: 9, tseg: 4 });
          }
        }
        // vise
        p.at(-bw / 2 + 0.2, 0.62, 0.12, 0, () => {
          p.box(0.14, 0.04, 0.16, 0, 0.02, 0, C.ironD, { b: METAL });
          p.box(0.12, 0.12, 0.03, 0, 0.1, -0.04, C.iron, { b: METAL });
          p.box(0.12, 0.12, 0.03, 0, 0.1, 0.04, C.iron, { b: METAL });
          p.cyl(0.012, 0.012, 0.22, 0, 0.08, 0.08, C.steel, { b: METAL, rx: PI / 2, seg: 5 });
          p.cyl(0.007, 0.007, 0.14, 0, 0.08, 0.19, C.steel, { b: METAL, seg: 4, rz: 0.4 });
        });
        hammer(p, 0.1, 0.62, 0.05, 2.4);
        p.at(bw / 2 - 0.25, 0.65, 0.0, 0.5, () => gear(p, 0.13, 9, C.bronze, 0.04), 1, PI / 2);
        p.box(0.3, 0.02, 0.2, 0.3, 0.63, 0.1, C.page, { ry: 0.2, bev: 0.002, ao: false });
        for (let i = 0; i < 3; i++) p.box(0.14, 0.003, 0.006, 0.3, 0.642, 0.06 + i * 0.04, 0x3a4a6a, { ry: 0.2, bev: 0, ao: false });
        crate(p, bw / 2 - 0.32, 0.02, 0.3, 0.1);
      });
    }
  });
  const interior = mask === 15;
  switch (v) {
    case 0:
      anvil(p, interior ? 0.15 : 0.1, interior ? -0.1 : 0.3, 0.5);
      p.disc(0.5, 0.15, 0.011, -0.1, 0x221c18, { irr: 0.2, seg: 10 });
      break;
    case 1:
      if (interior) {
        // sawhorses with a plank
        p.at(0, 0, -0.25, 0.15, () => {
          for (const sx of [-1, 1]) {
            p.box(0.06, 0.06, 0.5, sx * 0.4, 0.42, 0, C.woodD);
            for (const sz of [-1, 1]) p.box(0.045, 0.5, 0.045, sx * 0.4, 0.2, sz * 0.2, C.woodD, { rx: sz * 0.35 });
          }
          p.box(1.4, 0.04, 0.2, 0.05, 0.47, 0, C.woodL, { j: 0.1 });
          p.extrude([0, 0, 0.1, 0, 0.08, -0.36, 0.02, -0.36], 0.006, 0.3, 0.6, 0, C.steel, { b: METAL, ry: PI / 2, rz: 0.5 });
          p.box(0.022, 0.1, 0.1, 0.3, 0.63, 0.02, C.woodL, { bev: 0.02 });
        });
        p.disc(0.3, 0.3, 0.012, 0.25, 0xb89a5a, { irr: 0.3, seg: 9 });
        plankStack(p, -0.2, 0.55, 0.05, 3, 1.1);
      } else plankStack(p, 0, 0.3, p.r(-0.2, 0.2), 4, 1.0);
      break;
    case 2:
      p.at(-0.3, 0.03, -0.25, 0, () => gear(p, 0.3, 12, C.ironD, 0.06), 1, PI / 2);
      p.at(-0.2, 0.09, -0.15, 0.6, () => gear(p, 0.2, 10, C.bronze, 0.05), 1, PI / 2);
      if (interior) {
        p.at(0.45, 0.24, -0.55, 0.4, () => gear(p, 0.24, 10, C.iron, 0.05), 1, -0.25);
        barrel(p, 0.55, 0.45, 0.85);
        crate(p, -0.5, 0.5, 0.36, 0.3);
      }
      break;
    default:
      // grindstone
      p.at(0, 0, interior ? -0.3 : 0.2, 0.3, () => {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) p.box(0.05, 0.6, 0.05, sx * 0.16, 0.28, sz * 0.2, C.woodD, { rx: sz * 0.3 });
          p.box(0.06, 0.06, 0.6, sx * 0.16, 0.06, 0, C.woodD);
          p.box(0.06, 0.08, 0.14, sx * 0.16, 0.56, 0, C.wood);
        }
        p.cyl(0.3, 0.3, 0.1, 0, 0.56, 0, 0x8a8880, { rz: PI / 2, seg: 14, j: 0.03 });
        p.cyl(0.02, 0.02, 0.5, 0, 0.56, 0, C.iron, { b: METAL, rz: PI / 2, seg: 5 });
        p.box(0.02, 0.16, 0.02, 0.25, 0.49, 0, C.iron, { b: METAL });
        p.cyl(0.015, 0.015, 0.1, 0.3, 0.42, 0, C.woodL, { rz: PI / 2, seg: 5 });
        p.slab(0.2, 0.1, 0.5, 0, 0.0, 0, C.wood, { bev: 0.02 });
        p.slab(0.14, 0.012, 0.44, 0, 0.1, 0, 0x1a2a34, { bev: 0, ao: false });
      });
      if (interior) plankStack(p, 0.2, 0.6, -0.1, 2, 0.9);
      break;
  }
};

// ── Prison ──────────────────────────────────────────────────────────────────
function shackle(p: PB, x: number, y: number, z: number, ry: number): void {
  p.torus(0.045, 0.012, x, y, z, C.ironD, { b: METAL, rx: PI / 2, ry, seg: 7, tseg: 3, arc: PI * 1.6 });
}
function rat(p: PB, x: number, z: number, ry: number): void {
  p.at(x, 0, z, ry, () => {
    p.sph(0.05, 0, 0.045, 0, 0x4a4038, { sz: 1.9, seg: 7, tseg: 5 });
    p.sph(0.032, 0, 0.05, 0.1, 0x4a4038, { sz: 1.4, seg: 6, tseg: 4 });
    p.cyl(0, 0.014, 0.04, 0, 0.045, 0.15, 0xc08a80, { rx: PI / 2, seg: 4 });
    for (const sx of [-1, 1]) p.sph(0.016, sx * 0.025, 0.08, 0.085, 0x8a6a60, { seg: 5, tseg: 3, sz: 0.4 });
    p.tube([[0, 0.03, -0.09], [0.04, 0.012, -0.17], [0.0, 0.01, -0.25], [-0.05, 0.012, -0.3]], (t) => 0.01 * (1 - t * 0.7), 0xc08a80, { seg: 4 });
  });
}
const prison: RoomFn = (p, v, mask) => {
  onEdges(p, mask, (x0, x1, k) => {
    const w = x1 - x0, cx = (x0 + x1) / 2, z = -0.9;
    p.box(w, 0.07, 0.08, cx, 0.035, z, C.ironD, { b: METAL, bev: 0.012 });
    p.box(w, 0.06, 0.07, cx, 1.78, z, C.ironD, { b: METAL, bev: 0.012 });
    p.box(w, 0.035, 0.05, cx, 0.95, z, C.iron, { b: METAL, bev: 0.008 });
    const n = Math.round(w / 0.155);
    for (let i = 0; i <= n; i++) {
      const x = x0 + 0.03 + ((w - 0.06) * i) / n;
      p.cyl(0.02, 0.02, 1.72, x, 0.92, z, i % 2 ? C.iron : 0x5c606a, { b: METAL, seg: 5, open: true, j: 0.1 });
      p.cyl(0, 0.024, 0.12, x, 1.87, z, C.iron, { b: METAL, seg: 4 });
    }
    if ((v + k) % 2 === 0 && w > 1.6) {
      // cell door frame + lock
      for (const sx of [-1, 1]) p.box(0.06, 1.74, 0.09, cx + sx * 0.4, 0.92, z, C.ironD, { b: METAL, bev: 0.012 });
      p.box(0.14, 0.2, 0.11, cx + 0.33, 0.95, z + 0.01, C.iron, { b: METAL, bev: 0.015 });
      p.box(0.025, 0.05, 0.03, cx + 0.33, 0.94, z + 0.07, C.dark, { ao: false });
      for (const yy of [0.4, 1.45]) p.cyl(0.03, 0.03, 0.14, cx - 0.4, yy, z + 0.05, C.iron, { b: METAL, seg: 6 });
    } else {
      // wall manacles
      for (const sx of [-0.3, 0.3]) {
        chain(p, [cx + sx, 1.74, z + 0.07], [cx + sx, 1.2, z + 0.07]);
        shackle(p, cx + sx, 1.16, z + 0.07, 0);
      }
    }
  });
  const interior = mask === 15;
  p.disc(0.3, p.r(-0.4, 0.4), 0.01, p.r(-0.4, 0.4), 0x1c1a18, { irr: 0.3, seg: 9 });
  switch (v) {
    case 0:
      strawPile(p, -0.2, -0.15, 0.52, 44, 0.09);
      bucket(p, 0.6, 0.5, 0.95);
      p.lathe([0, 0, 0.05, 0, 0.09, 0.04, 0.08, 0.04, 0.045, 0.012, 0, 0.012], 0.45, 0, -0.5, C.woodR, { seg: 7 });
      break;
    case 1:
      // floor ring with chains and shackles
      p.cyl(0.09, 0.1, 0.03, 0, 0.015, 0, C.ironD, { b: METAL, seg: 8 });
      p.torus(0.05, 0.014, 0, 0.06, 0, C.iron, { b: METAL, seg: 7, tseg: 3 });
      chain(p, [0, 0.05, 0], [0.55, 0.025, 0.3], 0.0);
      chain(p, [0, 0.05, 0], [-0.45, 0.025, 0.42], 0.0);
      shackle(p, 0.6, 0.02, 0.33, 0);
      shackle(p, -0.5, 0.02, 0.46, 1);
      skull(p, -0.5, 0, -0.45, 0.8, 1.15);
      bone(p, -0.3, 0.02, -0.55, 0.3, 0.4);
      bone(p, -0.42, 0.02, -0.25, 0.26, 1.6);
      bone(p, -0.62, 0.03, -0.3, 0.22, 2.4);
      break;
    case 2:
      // plank cot
      p.at(interior ? -0.25 : 0, 0, interior ? -0.5 : 0.2, 0, () => {
        for (const sx of [-0.45, 0.45]) p.slab(0.08, 0.2, 0.5, sx, 0, 0, C.stoneD, { bev: 0.02 });
        for (let i = 0; i < 3; i++) p.box(1.25, 0.04, 0.165, p.r(-0.03, 0.03), 0.22, (i - 1) * 0.17, C.woodD, { j: 0.15, ry: p.r(-0.02, 0.02) });
        p.box(0.6, 0.03, 0.46, 0.25, 0.255, 0, 0x4a4438, { bev: 0.012, ry: 0.06 });
        p.box(0.6, 0.16, 0.015, 0.25, 0.18, 0.245, 0x4a4438, { bev: 0.005, j: 0.03 });
      });
      bucket(p, 0.62, 0.4, 0.95);
      strawPile(p, 0.3, 0.3, 0.25, 14, 0.04);
      break;
    default:
      // ball and chain + rat
      p.sph(0.13, 0.3, 0.13, -0.2, C.ironD, { b: METAL, seg: 9, tseg: 7 });
      p.torus(0.03, 0.01, 0.3, 0.27, -0.2, C.iron, { b: METAL, seg: 6, tseg: 3 });
      chain(p, [0.28, 0.25, -0.17], [-0.25, 0.025, 0.25], 0.12);
      shackle(p, -0.3, 0.02, 0.28, 0.5);
      strawPile(p, -0.45, -0.45, 0.36, 22, 0.06);
      rat(p, 0.5, 0.5, 2.2);
      break;
  }
};

// ── Torture ─────────────────────────────────────────────────────────────────
function stain(p: PB, x: number, z: number, r: number): void {
  p.disc(r, x, 0.011, z, C.blood, { irr: 0.3, seg: 10, sx: p.r(0.8, 1.4), ry: p.r(PI) });
  for (let i = 0; i < 3; i++) p.disc(r * p.r(0.12, 0.25), x + p.r(-1.4, 1.4) * r, 0.011, z + p.r(-1.4, 1.4) * r, C.blood, { irr: 0.2, seg: 6 });
}
function ironMaiden(p: PB, x: number, z: number): void {
  p.at(x, 0, z, 0, () => {
    p.slab(0.6, 0.08, 0.5, 0, 0, 0, C.stoneD, { bev: 0.02 });
    const prof = [0, 0.08, 0.26, 0.08, 0.29, 0.2, 0.31, 1.05, 0.27, 1.4, 0.19, 1.62, 0.1, 1.74, 0, 1.76];
    p.lathe(prof, 0, 0, -0.02, 0x4a4d56, { b: METAL, seg: 8, sz: 0.72, smooth: true, a0: PI / 8 });
    for (const yy of [0.3, 0.75, 1.2]) p.torus(0.315, 0.018, 0, yy, -0.02, C.ironD, { b: METAL, rx: PI / 2, sy: 0.72, seg: 8, tseg: 3 });
    // dark open interior
    p.box(0.36, 1.25, 0.02, 0, 0.78, 0.2, 0x0c0a0a, { bev: 0, ao: false, j: 0 });
    // face plate
    p.sph(0.13, 0, 1.5, 0.12, 0x5c606a, { b: METAL, seg: 6, tseg: 4, sz: 0.6, sy: 1.25 });
    for (const sx of [-1, 1]) p.box(0.05, 0.016, 0.02, sx * 0.05, 1.53, 0.2, 0xff3018, { b: GLOW, g: 1.3, bev: 0, rz: sx * -0.25 });
    // door leaf swung open, spikes on the inside
    p.at(0.2, 0, 0.2, 0, () => {
      p.at(0, 0, 0, 1.15, () => {
        p.box(0.4, 1.25, 0.04, -0.2, 0.78, 0, 0x4a4d56, { b: METAL, bev: 0.012 });
        for (const yy of [0.35, 0.8, 1.25]) p.box(0.42, 0.05, 0.05, -0.2, yy, 0, C.ironD, { b: METAL });
        for (let r = 0; r < 5; r++)
          for (let c = 0; c < 3; c++) p.cyl(0, 0.016, 0.13, -0.08 - c * 0.12, 0.3 + r * 0.23, -0.08, C.steel, { b: METAL, seg: 4, rx: -PI / 2 });
      });
    });
  });
}
function spikedChair(p: PB, x: number, z: number, ry: number): void {
  p.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) {
      p.slab(0.07, 1.35, 0.07, sx * 0.25, 0, -0.2, C.woodD, { bev: 0.012 });
      p.slab(0.07, 0.72, 0.07, sx * 0.25, 0, 0.22, C.woodD, { bev: 0.012 });
      p.box(0.07, 0.05, 0.5, sx * 0.25, 0.72, 0.02, C.wood);
      p.box(0.085, 0.03, 0.09, sx * 0.25, 0.75, 0.12, C.leather, { bev: 0.008 });
      p.box(0.085, 0.03, 0.09, sx * 0.25, 0.75, 0.0, C.ironD, { b: METAL, bev: 0.008 });
    }
    p.box(0.5, 0.05, 0.46, 0, 0.45, 0.02, C.wood, { j: 0.1 });
    p.box(0.5, 0.75, 0.04, 0, 0.92, -0.2, C.wood, { j: 0.1 });
    p.box(0.56, 0.08, 0.07, 0, 1.33, -0.2, C.woodD);
    p.box(0.5, 0.04, 0.2, 0, 0.1, 0.3, C.ironD, { b: METAL });
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 5; c++) {
        p.cyl(0, 0.014, 0.07, -0.18 + c * 0.09, 0.51, -0.12 + r * 0.09, C.steel, { b: METAL, seg: 4 });
        p.cyl(0, 0.014, 0.07, -0.18 + c * 0.09, 0.62 + r * 0.16, -0.145, C.steel, { b: METAL, seg: 4, rx: PI / 2 });
      }
    p.box(0.52, 0.05, 0.02, 0, 1.0, -0.17, C.leather, { bev: 0.006 });
  });
}
function rackTable(p: PB, x: number, z: number, ry: number): void {
  p.at(x, 0, z, ry, () => {
    const L = 1.5, W = 0.6, H = 0.5;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.slab(0.09, H + 0.12, 0.09, sx * (L / 2 - 0.05), 0, sz * (W / 2 - 0.04), C.woodD, { bev: 0.015 });
    for (const sz of [-1, 1]) p.box(L, 0.09, 0.05, 0, H - 0.04, sz * (W / 2 - 0.04), C.wood);
    for (let i = 0; i < 7; i++) p.box(0.15, 0.03, W - 0.1, -L / 2 + 0.27 + i * 0.16, H, 0, C.woodL, { j: 0.16, ry: p.r(-0.03, 0.03), bev: 0.005 });
    for (const sx of [-1, 1]) {
      // rollers with handle spokes
      p.cyl(0.055, 0.055, W + 0.06, sx * (L / 2 - 0.05), H + 0.1, 0, C.wood, { rx: PI / 2, seg: 8 });
      for (let k = 0; k < 4; k++) p.cyl(0.012, 0.012, 0.3, sx * (L / 2 - 0.05), H + 0.1, W / 2 + 0.06, C.woodD, { rz: k * (PI / 4) + 0.3, seg: 4 });
      for (const sz of [-0.12, 0.12]) {
        p.tube([[sx * (L / 2 - 0.06), H + 0.15, sz], [sx * 0.42, H + 0.04, sz]], 0.012, C.rope, { seg: 4 });
        p.box(0.07, 0.022, 0.1, sx * 0.38, H + 0.03, sz, C.leather, { bev: 0.008 });
      }
    }
    p.box(0.07, 0.022, W - 0.14, 0, H + 0.03, 0, C.leather, { bev: 0.008 });
  });
}
const torture: RoomFn = (p, v, mask) => {
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    if ((v + k) % 2 === 0) {
      ironMaiden(p, cx - (w > 1.6 ? 0.3 : 0), -0.68);
      if (w > 1.6) {
        // small tool table
        p.at(cx + 0.55, 0, -0.74, 0, () => {
          table(p, 0.5, 0.36, 0.5, C.woodD);
          for (let i = 0; i < 3; i++) p.box(0.02, 0.012, 0.24, -0.14 + i * 0.12, 0.51, 0, C.steel, { b: METAL, ry: p.r(-0.2, 0.2) });
          p.box(0.34, 0.006, 0.26, 0, 0.502, 0, 0x5a1c1c, { bev: 0, ao: false });
        });
      }
    } else {
      spikedChair(p, cx - (w > 1.6 ? 0.4 : 0), -0.66, p.r(-0.15, 0.15));
      if (w > 1.6) {
        // wall manacles on a beam
        p.box(0.8, 0.08, 0.08, cx + 0.5, 1.8, -0.9, C.woodD);
        for (const sx of [0.3, 0.7]) {
          p.box(0.08, 1.8, 0.06, cx + sx - (sx < 0.5 ? 0.18 : -0.18), 0.9, -0.92, C.woodD);
          chain(p, [cx + sx, 1.76, -0.88], [cx + sx, 1.15, -0.88]);
          shackle(p, cx + sx, 1.11, -0.88, 0);
        }
      }
    }
    stain(p, cx + p.r(-0.3, 0.3), -0.35, 0.16);
  });
  const interior = mask === 15;
  switch (v) {
    case 0:
      rackTable(p, 0, interior ? -0.1 : 0.25, interior ? 0.1 : 0);
      stain(p, 0.3, 0.55, 0.14);
      break;
    case 1: {
      // gibbet with hanging cage
      const gx = interior ? -0.72 : -0.3, gz = interior ? -0.72 : 0.3;
      p.at(gx, 0, gz, -PI / 4, () => {
        p.slab(0.3, 0.1, 0.3, 0, 0, 0, C.stoneD, { bev: 0.03 });
        p.slab(0.11, 2.1, 0.11, 0, 0, 0, C.woodD, { bev: 0.02 });
        p.box(0.09, 0.09, 0.75, 0, 2.02, 0.32, C.woodD, { bev: 0.015 });
        p.box(0.06, 0.06, 0.55, 0, 1.78, 0.18, C.woodD, { rx: -0.8 });
        chain(p, [0, 1.98, 0.6], [0, 1.72, 0.6]);
        p.at(0, 0, 0.6, 0, () => {
          p.cyl(0, 0.17, 0.14, 0, 1.68, 0, C.ironD, { b: METAL, seg: 8, open: true });
          p.torus(0.17, 0.014, 0, 1.6, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
          p.torus(0.18, 0.012, 0, 1.3, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
          p.torus(0.17, 0.014, 0, 1.0, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
          p.cyl(0.17, 0.17, 0.02, 0, 0.99, 0, C.ironD, { b: METAL, seg: 8 });
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * TAU;
            p.cyl(0.009, 0.009, 0.6, Math.cos(a) * 0.17, 1.3, Math.sin(a) * 0.17, C.iron, { b: METAL, seg: 4, open: true });
          }
          skull(p, 0.02, 1.0, 0.0, 0.5, 1.2);
          bone(p, -0.03, 1.02, 0.06, 0.2, 1.0);
        });
      });
      stain(p, 0.2, 0.2, 0.18);
      break;
    }
    case 2:
      brazier(p, interior ? 0.1 : 0, interior ? -0.1 : 0.3, 1.05, true);
      stain(p, -0.5, 0.45, 0.13);
      if (interior) bucket(p, -0.6, -0.55);
      break;
    default:
      // pillory
      p.at(interior ? -0.2 : 0, 0, interior ? -0.4 : 0.25, 0.2, () => {
        for (const sx of [-1, 1]) {
          p.slab(0.09, 1.25, 0.09, sx * 0.5, 0, 0, C.woodD, { bev: 0.015 });
          p.slab(0.11, 0.07, 0.5, sx * 0.5, 0, 0, C.woodD);
        }
        p.box(1.1, 0.17, 0.07, 0, 0.98, 0, C.wood, { j: 0.1 });
        p.box(1.1, 0.17, 0.07, 0, 1.16, 0, C.wood, { j: 0.1 });
        p.cyl(0.1, 0.1, 0.08, 0, 1.07, 0, C.dark, { rx: PI / 2, seg: 8, ao: false });
        for (const sx of [-1, 1]) p.cyl(0.05, 0.05, 0.08, sx * 0.3, 1.07, 0, C.dark, { rx: PI / 2, seg: 7, ao: false });
        p.box(0.1, 0.14, 0.03, 0.44, 1.07, 0.045, C.iron, { b: METAL, bev: 0.01 });
        p.box(0.06, 0.2, 0.02, -0.42, 1.07, 0.04, C.iron, { b: METAL });
      });
      stain(p, 0.1, 0.3, 0.2);
      if (interior) bucket(p, 0.6, 0.5);
      break;
  }
};

// ── Graveyard ───────────────────────────────────────────────────────────────
const GRAVE_STONES = [0x70726a, 0x62645e, 0x7c7c76, 0x585c5a] as const;
const GHOST = 0x58ff9a;
function headstone(p: PB, x: number, z: number, kind: number, ry: number, s = 1): void {
  const hex = p.pick(GRAVE_STONES);
  p.at(x, 0, z, ry, () => {
    const lean = p.r(-0.1, 0.1), back = p.r(-0.12, 0.04);
    p.at(0, 0, 0, 0, () => {
      switch (kind % 5) {
        case 0: {
          // round-topped slab
          const pts: number[] = [-0.2, 0, 0.2, 0, 0.2, 0.42];
          for (let i = 1; i < 6; i++) pts.push(Math.cos((i / 6) * PI) * 0.2, 0.42 + Math.sin((i / 6) * PI) * 0.2);
          pts.push(-0.2, 0.42);
          p.extrude(pts, 0.1, 0, 0, 0, hex, { j: 0.08 });
          for (let i = 0; i < 3; i++) p.box(0.22 - i * 0.04, 0.014, 0.01, 0, 0.42 - i * 0.07, 0.052, 0x3a3c38, { bev: 0, ao: false });
          break;
        }
        case 1:
          // obelisk
          p.slab(0.36, 0.1, 0.36, 0, 0, 0, hex, { bev: 0.02 });
          p.slab(0.28, 0.08, 0.28, 0, 0.1, 0, hex, { bev: 0.02 });
          p.lathe([0.15, 0.18, 0.1, 0.98, 0, 1.14], 0, 0, 0, hex, { seg: 4, a0: PI / 4 });
          p.box(0.1, 0.14, 0.01, 0, 0.5, 0.092, 0x3a3c38, { bev: 0, ao: false });
          break;
        case 2:
          // horseshoe arch
          for (const sx of [-1, 1]) p.slab(0.09, 0.3, 0.1, sx * 0.17, 0, 0, hex, { bev: 0.015 });
          p.torus(0.17, 0.05, 0, 0.3, 0, hex, { arc: PI, seg: 8, tseg: 5, sz: 1.0 });
          p.slab(0.26, 0.3, 0.05, 0, 0, -0.01, 0x4a4c48, { bev: 0.008 });
          p.sph(0.04, 0, 0.36, 0.03, 0x3a3c38, { seg: 5, sz: 0.4 });
          break;
        case 3:
          // broken slab
          p.extrude([-0.19, 0, 0.19, 0, 0.19, 0.3, 0.08, 0.38, 0.02, 0.28, -0.08, 0.44, -0.19, 0.5], 0.09, 0, 0, 0, hex, { j: 0.08 });
          p.box(0.2, 0.1, 0.09, 0.2, 0.05, 0.22, hex, { ry: 0.7, rz: 0.2 });
          break;
        default:
          // pointed slab on a plinth
          p.slab(0.5, 0.08, 0.2, 0, 0, 0, hex, { bev: 0.02 });
          p.extrude([-0.18, 0.08, 0.18, 0.08, 0.2, 0.55, 0, 0.78, -0.2, 0.55], 0.1, 0, 0, 0, hex, { j: 0.08 });
          p.torus(0.07, 0.012, 0, 0.5, 0.052, 0x3a3c38, { seg: 8, tseg: 3 });
          break;
      }
    }, s, back, lean);
    if (p.rnd() < 0.6) p.sph(0.12, p.r(-0.12, 0.12), 0.0, 0.08, 0x3c5230, { sy: 0.3, seg: 6, tseg: 4, j: 0.15 });
  });
}
function ghostCandle(p: PB, x: number, z: number, h = 0.12): void {
  p.disc(0.06, x, 0.008, z, C.wax, { irr: 0.25, seg: 7 });
  candle(p, x, 0, z, h, GHOST, 0.024);
  p.sph(0.012, x, h + 0.17, z, GHOST, { b: GLOW, seg: 4, tseg: 2, g: 1.6 });
}
function sapling(p: PB, x: number, z: number, s = 1): void {
  const branch = (a: V, dir: V, len: number, r: number, depth: number): void => {
    const pts: V[] = [a];
    let c: V = a;
    const d: V = [dir[0], dir[1], dir[2]];
    for (let i = 0; i < 3; i++) {
      d[0] += p.r(-0.35, 0.35); d[2] += p.r(-0.35, 0.35); d[1] += p.r(-0.1, 0.2);
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      c = [c[0] + (d[0] / l) * len / 3, c[1] + (d[1] / l) * len / 3, c[2] + (d[2] / l) * len / 3];
      pts.push(c);
    }
    p.tube(pts, (t) => r * (1 - t * 0.5), depth === 0 ? 0x2e2620 : 0x38302a, { seg: depth === 0 ? 6 : 4, j: 0.1 });
    if (depth < 2) {
      const n = depth === 0 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const an = p.r(TAU);
        branch(pts[2 + (i % 2)], [Math.cos(an) * 0.8, 0.6, Math.sin(an) * 0.8], len * 0.62, r * 0.5, depth + 1);
      }
    }
  };
  p.at(x, 0, z, p.r(TAU), () => {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + p.r(0.5);
      p.tube([[0, 0.08, 0], [Math.cos(a) * 0.14, 0.02, Math.sin(a) * 0.14], [Math.cos(a) * 0.28, -0.01, Math.sin(a) * 0.28]], (t) => 0.045 * (1 - t * 0.8), 0x2e2620, { seg: 4 });
    }
    branch([0, 0, 0], [0.1, 1, 0.05], 0.95, 0.075, 0);
  }, s);
}
const graveyard: RoomFn = (p, v, mask) => {
  p.disc(0.85, 0, 0.008, 0, 0x2c241c, { irr: 0.15, seg: 12 });
  for (let i = 0; i < 4; i++) p.disc(p.r(0.1, 0.22), p.r(-0.8, 0.8), 0.011, p.r(-0.8, 0.8), 0x2e4026, { irr: 0.3, seg: 7 });
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    switch ((v + k) % 3) {
      case 0:
        headstone(p, cx - (w > 1.6 ? 0.45 : 0), -0.72, 1, p.r(-0.2, 0.2), 1.25);
        if (w > 1.6) headstone(p, cx + 0.45, -0.72, 2, p.r(-0.2, 0.2), 1.3);
        break;
      case 1: {
        // sarcophagus
        const L = Math.min(1.3, w - 0.3);
        p.at(cx, 0, -0.68, p.r(-0.05, 0.05), () => {
          p.slab(L, 0.1, 0.56, 0, 0, 0, 0x585c5a, { bev: 0.025 });
          p.slab(L - 0.1, 0.3, 0.46, 0, 0.1, 0, 0x70726a, { bev: 0.02 });
          p.slab(L, 0.09, 0.56, 0.05, 0.4, 0.03, 0x7c7c76, { bev: 0.03, ry: 0.07 });
          p.slab(L - 0.3, 0.03, 0.3, 0.05, 0.49, 0.03, 0x62645e, { bev: 0.012, ry: 0.07 });
          for (let i = 0; i < 4; i++) p.box(0.02, 0.2, 0.01, -L / 2 + 0.2 + (i * (L - 0.4)) / 3, 0.25, 0.232, 0x3a3c38, { bev: 0, ao: false });
          skull(p, 0.05, 0.52, 0.03, 0.2, 1.1);
        });
        ghostCandle(p, cx - L / 2 - 0.1, -0.5);
        break;
      }
      default:
        sapling(p, cx - (w > 1.6 ? 0.4 : 0), -0.7, 1.0);
        if (w > 1.6) headstone(p, cx + 0.5, -0.74, 3, p.r(-0.3, 0.3), 1.1);
        break;
    }
  });
  const interior = mask === 15;
  // Each memorial has a spectral marker. The innermost one forms an arch.
  const z = interior ? -0.61 : -0.31;
  for (const sign of [-1,1]) {
    const x=sign*0.38;
    p.lathe([0.109,0,0.108,0.1,0.067,0.16,0.064,0.78,0.12,0.86,0,0.945],x,0,z,0x424658,{seg:6});
    for (const y of [0.18,0.72,0.858]) p.cyl(0.096,0.092,0.046,x,y,z,C.bronze,{seg:6,b:METAL});
    p.lathe([0,0.88,0.091,1.01,0,1.29],x,0,z,0x4bf2b0,{b:GLOW,g:1.45,seg:5});
    if (interior) {
      p.tube([[x,0.72,z],[x,1.33,z],[sign*0.26,1.62,z],[0,1.77,z]],
        0.08,0x34344a,{seg:6});
      p.tube([[x*0.82,0.84,z+0.04],[x*0.82,1.3,z+0.04],[sign*0.21,1.57,z+0.04],[0,1.7,z+0.04]],
        0.019,GHOST,{b:GLOW,g:1.25,seg:5});
    }
  }
  if (interior) {
    p.torus(0.215,0.03,0,1.43,z+0.035,C.goldD,{b:METAL,seg:16});
    skull(p,0,1.409,z+0.046,0,1.61);
  }
  p.ring(0.61,0.632,0,0.028,0,0x36bf96,{b:GLOW,g:0.89,seg:20});
  const oz = interior ? 0 : 0.2;
  switch (v) {
    case 0:
      headstone(p, 0, -0.62 + oz, 0, p.r(-0.1, 0.1), 1.15);
      p.sph(0.36, 0, 0, 0.0 + oz, C.dirt, { sy: 0.36, sz: 1.5, seg: 9, tseg: 5 });
      for (let i = 0; i < 8; i++) p.sph(p.r(0.03, 0.06), p.r(-0.3, 0.3), 0.08, oz + p.r(-0.4, 0.4), 0x4a3a2c, { seg: 5, tseg: 3, sy: 0.7 });
      ghostCandle(p, 0.4, -0.5 + oz);
      break;
    case 1:
      // open grave
      p.slab(0.5, 0.004, 1.0, 0, 0.012, 0.05 + oz * 0.5, 0x060505, { bev: 0, ao: false, j: 0 });
      p.box(0.56, 0.05, 0.06, 0, 0.02, -0.47 + oz * 0.5, C.dirt, { bev: 0.02 });
      p.box(0.56, 0.05, 0.06, 0, 0.02, 0.57 + oz * 0.5, C.dirt, { bev: 0.02 });
      for (const sx of [-1, 1]) {
        p.sph(0.26, sx * 0.48, 0, 0.05 + oz * 0.5, C.dirt, { sy: sx < 0 ? 0.75 : 0.4, sz: 2.0, sx: 0.8, seg: 8, tseg: 5 });
        for (let i = 0; i < 6; i++) p.sph(p.r(0.03, 0.06), sx * 0.48 + p.r(-0.14, 0.14), sx < 0 ? 0.14 : 0.07, oz * 0.5 + p.r(-0.4, 0.5), 0x4a3a2c, { seg: 5, tseg: 3, sy: 0.7 });
      }
      // shovel stuck in the dirt
      p.at(-0.5, 0.12, 0.2 + oz * 0.5, 0.4, () => {
        p.cyl(0.014, 0.014, 0.8, 0, 0.45, 0, C.woodL, { seg: 5 });
        p.box(0.14, 0.2, 0.012, 0, 0.0, 0, C.iron, { b: METAL, bev: 0.005 });
        p.box(0.1, 0.022, 0.022, 0, 0.85, 0, C.woodD);
      }, 1, 0.3, 0.12);
      bone(p, 0.55, 0.14, -0.1 + oz * 0.5, 0.26, 0.4, 0.2);
      if (interior) headstone(p, 0, -0.72, 4, 0, 1.0);
      break;
    case 2:
      headstone(p, -0.35, -0.45 + oz, 3, p.r(-0.25, 0.25), 1.1);
      headstone(p, 0.35, -0.5 + oz, 0, p.r(-0.25, 0.25), 0.95);
      skull(p, 0.1, 0, 0.3, p.r(TAU), 1.1);
      bone(p, -0.2, 0.02, 0.4, 0.28, 0.6);
      bone(p, 0.35, 0.02, 0.5, 0.24, 2.1);
      ghostCandle(p, -0.55, 0.15);
      ghostCandle(p, 0.02, -0.3 + oz, 0.08);
      break;
    default:
      // ledger slab with a ghost-lit rune
      p.at(0, 0, oz, p.r(-0.15, 0.15), () => {
        p.slab(0.7, 0.07, 1.2, 0, 0, 0, 0x585c5a, { bev: 0.025 });
        p.slab(0.6, 0.06, 1.1, 0, 0.07, 0, 0x70726a, { bev: 0.02 });
        p.ring(0.12, 0.15, 0, 0.133, -0.2, GHOST, { b: GLOW, g: 1.3, seg: 10 });
        p.box(0.03, 0.004, 0.5, 0, 0.133, 0.05, GHOST, { b: GLOW, g: 1.3, bev: 0 });
        p.box(0.2, 0.004, 0.03, 0, 0.133, 0.18, GHOST, { b: GLOW, g: 1.3, bev: 0 });
      });
      p.lathe([0, 0, 0.07, 0, 0.08, 0.02, 0.05, 0.05, 0.1, 0.16, 0.09, 0.26, 0.05, 0.3, 0.065, 0.33, 0, 0.33], 0.6, 0, -0.55 + oz, 0x62645e, { seg: 8 });
      ghostCandle(p, -0.55, -0.5 + oz);
      break;
  }
};

// ── Temple ──────────────────────────────────────────────────────────────────
const TEAL = 0x48d8ff;
const CRIMSON = 0x741a22;
function candelabra(p: PB, x: number, z: number, h = 1.35): void {
  p.at(x, 0, z, p.r(TAU), () => {
    p.lathe([0.15, 0, 0.15, 0.025, 0.06, 0.06, 0.025, 0.12, 0.025, h * 0.4, 0.045, h * 0.44, 0.022, h * 0.48, 0.022, h - 0.1, 0.05, h - 0.06, 0, h - 0.05], 0, 0, 0, C.gold, { b: METAL, seg: 8 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU, cx = Math.cos(a), cz = Math.sin(a);
      p.tube([[0, h - 0.3, 0], [cx * 0.12, h - 0.34, cz * 0.12], [cx * 0.2, h - 0.26, cz * 0.2], [cx * 0.2, h - 0.14, cz * 0.2]], 0.013, C.gold, { b: METAL, seg: 4 });
      p.lathe([0, h - 0.14, 0.045, h - 0.13, 0.05, h - 0.1, 0, h - 0.1], cx * 0.2, 0, cz * 0.2, C.goldD, { b: METAL, seg: 6 });
      candle(p, cx * 0.2, h - 0.1, cz * 0.2, 0.13);
    }
    p.lathe([0, h - 0.05, 0.05, h - 0.04, 0.055, h - 0.01, 0, h - 0.01], 0, 0, 0, C.goldD, { b: METAL, seg: 6 });
    candle(p, 0, h - 0.01, 0, 0.17);
  });
}
function idol(p: PB, x: number, z: number): void {
  p.at(x, 0, z, 0, () => {
    const st = 0x4e4a56;
    p.slab(0.74, 0.16, 0.5, 0, 0, 0, C.stoneD, { bev: 0.03 });
    p.slab(0.6, 0.14, 0.4, 0, 0.16, 0, C.stone, { bev: 0.025 });
    // robed, abstract horned figure
    p.lathe([0.24, 0.3, 0.23, 0.42, 0.15, 0.85, 0.13, 1.08, 0.2, 1.22, 0.17, 1.3, 0.08, 1.36, 0.07, 1.42], 0, 0, 0, st, { seg: 6, sz: 0.72, smooth: false });
    p.sph(0.13, 0, 1.52, 0.01, st, { seg: 4, tseg: 3, sy: 1.25, sz: 0.85, ry: PI / 4, j: 0.04 });
    p.box(0.1, 0.2, 0.06, 0, 1.47, 0.085, 0x5c5866, { bev: 0.02, rx: -0.12 });
    for (const sx of [-1, 1]) {
      p.tube([[sx * 0.08, 1.6, 0], [sx * 0.24, 1.66, 0], [sx * 0.33, 1.82, 0.02], [sx * 0.27, 2.0, 0.05], [sx * 0.17, 2.08, 0.07]], (t) => 0.05 * (1 - t * 0.85), 0x2c2832, { seg: 5 });
      p.box(0.035, 0.014, 0.02, sx * 0.04, 1.54, 0.118, TEAL, { b: GLOW, g: 2.4, bev: 0, rz: sx * -0.3 });
      // arms holding the bowl
      p.tube([[sx * 0.19, 1.2, 0.02], [sx * 0.22, 0.98, 0.14], [sx * 0.1, 0.9, 0.26]], 0.045, st, { seg: 5 });
    }
    p.lathe([0, 0.86, 0.06, 0.865, 0.13, 0.93, 0.14, 0.97, 0.12, 0.97, 0.06, 0.9, 0, 0.895], 0, 0, 0.27, C.bronze, { b: METAL, seg: 8 });
    p.disc(0.1, 0, 0.945, 0.27, TEAL, { b: GLOW, g: 1.6, seg: 8 });
    p.sph(0.045, 0, 1.0, 0.27, TEAL, { b: GLOW, g: 2.6, seg: 6, sy: 2.0 });
    glyph(p, 0, 0.23, 0.205, 3, 0.6, TEAL, 1.6);
  });
}
function altar(p: PB, x: number, z: number, w: number): void {
  p.at(x, 0, z, 0, () => {
    p.slab(w, 0.1, 0.56, 0, 0, 0, C.stoneD, { bev: 0.025 });
    for (const sx of [-1, 1]) p.slab(0.2, 0.46, 0.42, sx * (w / 2 - 0.16), 0.1, 0, C.stone, { bev: 0.03 });
    p.slab(w - 0.5, 0.42, 0.3, 0, 0.1, -0.04, 0x4e4a56, { bev: 0.02 });
    p.slab(w + 0.06, 0.1, 0.62, 0, 0.56, 0, C.stoneL, { bev: 0.03 });
    // cloth runner
    p.slab(0.5, 0.012, 0.64, 0, 0.66, 0, CRIMSON, { bev: 0.004 });
    p.box(0.5, 0.34, 0.014, 0, 0.5, 0.318, CRIMSON, { bev: 0.004 });
    p.box(0.5, 0.03, 0.018, 0, 0.345, 0.32, C.gold, { bev: 0.004, j: 0.05 });
    p.box(0.1, 0.1, 0.018, 0, 0.5, 0.32, C.gold, { rz: PI / 4, bev: 0.004 });
    // offering bowl
    p.lathe([0, 0.672, 0.05, 0.675, 0.06, 0.7, 0.03, 0.72, 0.13, 0.8, 0.14, 0.83, 0.12, 0.83, 0.03, 0.76, 0, 0.755], 0, 0, 0, C.gold, { b: METAL, seg: 9 });
    p.disc(0.11, 0, 0.81, 0, TEAL, { b: GLOW, g: 1.6, seg: 9 });
    p.sph(0.05, 0, 0.87, 0, TEAL, { b: GLOW, g: 2.8, seg: 6, sy: 2.2 });
    for (const sx of [-1, 1]) {
      p.lathe([0.05, 0.66, 0.05, 0.675, 0.015, 0.7, 0.015, 0.82, 0.035, 0.84, 0, 0.84], sx * (w / 2 - 0.16), 0, 0.05, C.gold, { b: METAL, seg: 6 });
      candle(p, sx * (w / 2 - 0.16), 0.84, 0.05, 0.14);
    }
    skull(p, -0.36, 0.66, 0.12, 0.4, 0.9);
    p.at(0.36, 0.67, 0.14, 0.9, () => sword(p, 0.22), 0.7, PI / 2);
  });
}
const temple: RoomFn = (p, v, mask) => {
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    if ((v + k) % 2 === 0) {
      idol(p, cx, -0.7);
      if (w > 1.6) for (const sx of [-1, 1]) candelabra(p, cx + sx * 0.68, -0.72, 1.2);
    } else {
      altar(p, cx, -0.66, Math.min(1.3, w - 0.2));
      if (w > 1.6) for (const sx of [-1, 1]) candelabra(p, cx + sx * 0.82, -0.82, 1.5);
    }
  });
  const interior = mask === 15;
  switch (v) {
    case 0:
      rug(p, 1.0, 1.5, CRIMSON, 0xb08a2c, 0, interior ? 0 : 0.15, 0);
      break;
    case 1:
      rug(p, 1.5, 0.7, CRIMSON, 0xb08a2c, 0, 0.45, 0);
      if (interior) {
        // kneeling pew
        p.at(0, 0, -0.35, 0, () => {
          for (const sx of [-1, 1]) {
            p.extrude([-0.2, 0, 0.2, 0, 0.2, 0.3, 0.05, 0.36, 0.0, 0.62, -0.08, 0.62, -0.2, 0.3], 0.05, sx * 0.62, 0, 0, C.woodR, { ry: PI / 2 });
          }
          p.box(1.24, 0.045, 0.34, 0, 0.3, 0.03, C.wood, { j: 0.1 });
          p.box(1.24, 0.26, 0.035, 0, 0.47, -0.06, C.wood, { j: 0.1, rx: -0.12 });
          p.box(1.1, 0.04, 0.26, 0, 0.34, 0.04, CRIMSON, { bev: 0.015 });
        });
      }
      break;
    case 2: {
      p.disc(0.7, 0, 0.012, 0, 0xb08a2c, { seg: 16 });
      p.disc(0.63, 0, 0.016, 0, CRIMSON, { seg: 16, j: 0.03 });
      // incense burner on a stand
      const bx = interior ? 0 : 0.1, bz = interior ? 0 : 0.3;
      p.lathe([0.16, 0, 0.16, 0.03, 0.05, 0.07, 0.03, 0.16, 0.05, 0.2, 0.03, 0.26, 0.11, 0.36, 0.14, 0.45, 0.1, 0.52, 0.04, 0.6, 0.02, 0.66, 0, 0.68], bx, 0, bz, C.bronze, { b: METAL, seg: 9 });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        p.sph(0.018, bx + Math.cos(a) * 0.125, 0.46, bz + Math.sin(a) * 0.125, 0xff7a28, { b: GLOW, g: 2.2, seg: 4, tseg: 2 });
      }
      p.torus(0.145, 0.012, bx, 0.45, bz, C.gold, { b: METAL, rx: PI / 2, seg: 9, tseg: 3 });
      break;
    }
    default: {
      // gold floor inlay sigil with votive candles
      p.ring(0.6, 0.66, 0, 0.012, 0, C.gold, { b: METAL, seg: 24 });
      p.ring(0.3, 0.33, 0, 0.012, 0, C.gold, { b: METAL, seg: 16 });
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU - PI / 2, b = ((i + 1) / 3) * TAU - PI / 2;
        const ax = Math.cos(a) * 0.6, az = Math.sin(a) * 0.6, bx = Math.cos(b) * 0.6, bz = Math.sin(b) * 0.6;
        p.box(Math.hypot(bx - ax, bz - az), 0.008, 0.03, (ax + bx) / 2, 0.012, (az + bz) / 2, C.gold, { b: METAL, ry: -Math.atan2(bz - az, bx - ax), bev: 0, ao: false });
        candle(p, Math.cos(a) * 0.78, 0, Math.sin(a) * 0.78, 0.1 + p.r(0.06));
      }
      p.disc(0.08, 0, 0.013, 0, TEAL, { b: GLOW, g: 1.4, seg: 8 });
      break;
    }
  }
};

// ── Combat pit ──────────────────────────────────────────────────────────────
const combatPit: RoomFn = (p, v, mask) => {
  // sand + scuffs
  p.disc(0.95, 0, 0.009, 0, C.sand, { irr: 0.07, seg: 14, j: 0.04 });
  p.disc(0.6, p.r(-0.2, 0.2), 0.012, p.r(-0.2, 0.2), 0xb49c66, { irr: 0.25, seg: 10 });
  for (let i = 0; i < 6; i++) {
    const a = p.r(TAU), rr = p.r(0.1, 0.7);
    p.box(p.r(0.2, 0.45), 0.004, p.r(0.03, 0.06), Math.cos(a) * rr, 0.015, Math.sin(a) * rr, 0x846e44, { ry: p.r(PI), bev: 0, ao: false, j: 0.1 });
  }
  if (v % 2) p.disc(0.14, p.r(-0.5, 0.5), 0.016, p.r(-0.5, 0.5), 0x4a1410, { irr: 0.35, seg: 8, sx: 1.4 });
  onEdges(p, mask, (x0, x1, k) => {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    // kerb stones with inward spikes
    const n = Math.max(2, Math.round(w / 0.42));
    for (let i = 0; i < n; i++) {
      const bw = w / n;
      const hh = p.r(0.24, 0.34);
      p.slab(bw - 0.015, hh, 0.3 + p.r(0.05), x0 + (i + 0.5) * bw, 0, -0.83, p.pick([C.stone, C.stoneD, 0x5e5c64] as const), { bev: 0.035, j: 0.1, ry: p.r(-0.03, 0.03) });
      for (const dx of [-0.25, 0.25]) {
        const sx = x0 + (i + 0.5 + dx) * bw;
        p.cyl(0.04, 0.045, 0.03, sx, hh - 0.06, -0.675, C.ironD, { b: METAL, seg: 5, rx: 0.9 });
        p.cyl(0, 0.032, 0.3, sx, hh + 0.03, -0.585, C.iron, { b: METAL, seg: 5, rx: 0.9 });
      }
    }
    switch ((v + k) % 3) {
      case 0: {
        if (w <= 1.6) break;
        // weapon stand
        p.at(cx, 0, -0.5, 0, () => {
          for (const sx of [-1, 1]) {
            p.box(0.05, 0.9, 0.05, sx * 0.4, 0.43, 0.06, C.woodD, { rx: 0.22 });
            p.box(0.05, 0.9, 0.05, sx * 0.4, 0.43, -0.1, C.woodD, { rx: -0.22 });
          }
          p.box(0.9, 0.05, 0.05, 0, 0.82, -0.02, C.wood);
          p.box(0.9, 0.04, 0.04, 0, 0.3, 0.1, C.wood);
          p.at(-0.25, 0.02, 0.16, 0.2, () => sword(p, 0.72), 1, -0.17);
          p.at(0.0, 0.02, 0.16, 0, () => axe(p, 0.95, true), 1, -0.15);
          p.at(0.25, 0.02, 0.16, -0.3, () => spear(p, 1.25), 1, -0.12);
        });
        break;
      }
      case 1: {
        if (w <= 1.6) break;
        // gong
        p.at(cx, 0, -0.52, 0, () => {
          for (const sx of [-1, 1]) {
            p.slab(0.08, 1.55, 0.08, sx * 0.55, 0, 0, C.woodR, { bev: 0.015 });
            p.slab(0.12, 0.07, 0.44, sx * 0.55, 0, 0, C.woodD);
          }
          p.box(1.36, 0.1, 0.1, 0, 1.52, 0, C.woodR, { bev: 0.02 });
          for (const sx of [-1, 1]) p.box(0.08, 0.14, 0.12, sx * 0.72, 1.56, 0, C.woodR, { rz: sx * -0.5 });
          p.cyl(0.4, 0.4, 0.03, 0, 0.9, 0, C.bronze, { b: METAL, rx: PI / 2, seg: 18 });
          p.torus(0.4, 0.022, 0, 0.9, 0, C.goldD, { b: METAL, seg: 18, tseg: 4 });
          p.torus(0.24, 0.012, 0, 0.9, 0.016, C.goldD, { b: METAL, seg: 14, tseg: 3 });
          p.sph(0.1, 0, 0.9, 0.012, C.gold, { b: METAL, seg: 8, sz: 0.4 });
          for (const sx of [-1, 1]) p.tube([[sx * 0.2, 1.47, 0], [sx * 0.2, 1.25, 0]], 0.012, C.rope, { seg: 4 });
          // mallet
          p.at(0.42, 0, 0.14, 0, () => {
            p.cyl(0.014, 0.014, 0.7, 0, 0.35, 0, C.woodL, { seg: 5 });
            p.cyl(0.06, 0.06, 0.13, 0, 0.72, 0, C.leather, { seg: 7, rz: PI / 2 });
          }, 1, -0.2, 0.25);
        });
        break;
      }
      default:
        // skull pile + pennant spear
        for (let i = 0; i < 4; i++) skull(p, cx - 0.3 + p.r(-0.16, 0.16), i === 3 ? 0.11 : 0, -0.52 + p.r(-0.08, 0.08), p.r(-0.8, 0.8), p.r(0.95, 1.2));
        if (w > 1.6) {
          p.at(cx + 0.45, 0, -0.56, 0.3, () => {
            spear(p, 1.6);
            p.cloth(0.3, 0.34, 4, 4, 0.16, 1.5, 0, 0x8a1c1c, { dag: 0.8, teeth: 1, wave: (u, vv) => Math.sin(u * 5) * 0.03 * u, rz: -PI / 2 + 0.0 });
          }, 1, -0.12, 0.05);
        }
        break;
    }
  });
  const interior = mask === 15;
  switch (v) {
    case 0:
      p.at(0.2, 0.03, 0.2, 0.9, () => sword(p, 0.7), 1, PI / 2);
      for (let i = 0; i < 3; i++) p.cyl(0, 0.012, 0.035, p.r(-0.5, 0.5), 0.02, p.r(-0.5, 0.5), C.bone, { seg: 4, rz: 1.3, ry: p.r(TAU) });
      break;
    case 1: {
      // chained post
      const px = interior ? -0.45 : 0, pz = interior ? -0.4 : 0.2;
      p.post(0.09, 1.25, px, 0, pz, C.woodD, { seg: 8, j: 0.1 });
      p.cyl(0.11, 0.13, 0.08, px, 0.04, pz, C.stoneD, { seg: 8 });
      p.torus(0.1, 0.018, px, 1.05, pz, C.iron, { b: METAL, rx: PI / 2, seg: 9, tseg: 3 });
      p.torus(0.1, 0.018, px, 0.45, pz, C.iron, { b: METAL, rx: PI / 2, seg: 9, tseg: 3 });
      p.cyl(0.1, 0.07, 0.04, px, 1.27, pz, C.iron, { b: METAL, seg: 8 });
      p.torus(0.045, 0.012, px + 0.1, 1.0, pz + 0.04, C.iron, { b: METAL, seg: 7, tseg: 3, ry: 0.5 });
      chain(p, [px + 0.12, 0.96, pz + 0.05], [px + 0.62, 0.03, pz + 0.5], 0.14);
      shackle(p, px + 0.68, 0.022, pz + 0.54, 0.6);
      for (let c = 0; c < 5; c++) p.box(0.12, 0.012, 0.02, px + p.r(-0.02, 0.02), p.r(0.55, 0.95), pz + 0.088, 0x2a1c12, { rz: p.r(-0.7, 0.7), bev: 0 });
      break;
    }
    case 2:
      // broken shield + helm
      p.at(-0.2, 0.05, 0.1, p.r(TAU), () => shield(p, 0x8a1c1c, 0.24), 1, -PI / 2 + 0.15);
      helmet(p, 0.4, 0.0, -0.3, 2.0);
      p.at(0.3, 0.03, 0.45, -0.4, () => axe(p, 0.7), 1, PI / 2);
      break;
    default:
      // chalk duel ring + trident
      p.ring(0.66, 0.7, 0, 0.016, 0, 0xd8d2c0, { seg: 24 });
      p.at(-0.5, 0.03, 0.15, 0.25, () => {
        p.cyl(0.014, 0.014, 1.1, 0, 0.55, 0, C.wood, { seg: 5 });
        p.box(0.2, 0.02, 0.02, 0, 1.1, 0, C.iron, { b: METAL });
        for (const sx of [-0.09, 0, 0.09]) p.cyl(0, 0.014, sx === 0 ? 0.26 : 0.2, sx, 1.1 + (sx === 0 ? 0.13 : 0.1), 0, C.steel, { b: METAL, seg: 4 });
      }, 1, PI / 2);
      break;
  }
};

const ROOM_FNS: Partial<Record<RoomType, RoomFn>> = {
  [RoomType.Treasury]: treasury,
  [RoomType.Lair]: lair,
  [RoomType.Hatchery]: hatchery,
  [RoomType.Training]: training,
  [RoomType.Library]: library,
  [RoomType.Portal]: portal,
  [RoomType.Guard]: guard,
  [RoomType.Workshop]: workshop,
  [RoomType.Prison]: prison,
  [RoomType.Torture]: torture,
  [RoomType.Graveyard]: graveyard,
  [RoomType.Temple]: temple,
  [RoomType.CombatPit]: combatPit,
  [RoomType.Casino]: casino,
};

/** Wagerden: felt tables, stools, cards, dice and stacked stakes. */
function casino(p: PB, v: number, mask: number): void {
  const felt = [0x1f6a3a, 0x6a1f34, 0x1f4a6a, 0x1f6a3a][v & 3];
  const stool = (x: number, z: number) => {
    p.cyl(0.14, 0.14, 0.07, x, 0.3, z, C.woodR, { seg: 10 });
    p.cyl(0.07, 0.1, 0.28, x, 0.14, z, C.woodD, { seg: 7 });
  };
  const chips = (x: number, y: number, z: number, n: number, col: number) => {
    for (let i = 0; i < n; i++) p.cyl(0.045, 0.045, 0.018, x + p.r(-0.004, 0.004), y + i * 0.02, z + p.r(-0.004, 0.004), col, { seg: 9 });
  };
  if (v % 2 === 0) {
    // round card table
    p.cyl(0.52, 0.52, 0.07, 0, 0.56, 0, C.woodD, { seg: 18 });
    p.cyl(0.45, 0.45, 0.012, 0, 0.6, 0, felt, { seg: 18 });
    p.torus(0.49, 0.03, 0, 0.6, 0, C.woodL, { rx: PI / 2, seg: 22, tseg: 5 });
    p.cyl(0.09, 0.14, 0.5, 0, 0.27, 0, C.woodD, { seg: 8 });
    p.cyl(0.3, 0.34, 0.06, 0, 0.03, 0, C.woodD, { seg: 10 });
    for (let i = 0; i < 5; i++) p.box(0.09, 0.006, 0.13, p.r(-0.26, 0.26), 0.612 + i * 0.002, p.r(-0.26, 0.26), 0xe8e0c8, { ry: p.r(PI), bev: 0 });
    chips(0.22, 0.615, 0.18, 4, 0xd8a830);
    chips(-0.24, 0.615, -0.14, 3, 0xa02830);
    chips(-0.12, 0.615, 0.26, 2, 0x2850a0);
    stool(0.74, 0.1);
    stool(-0.72, -0.18);
    stool(0.08, -0.76);
  } else {
    // dice table with a raised lip
    p.box(1.15, 0.08, 0.72, 0, 0.55, 0, C.woodD, { bev: 0.02 });
    p.box(1.02, 0.012, 0.6, 0, 0.596, 0, felt, { bev: 0 });
    for (const sz of [-1, 1]) p.box(1.15, 0.09, 0.05, 0, 0.62, sz * 0.335, C.woodL, { bev: 0.012 });
    for (const sx of [-1, 1]) p.box(0.05, 0.09, 0.72, sx * 0.55, 0.62, 0, C.woodL, { bev: 0.012 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.box(0.09, 0.52, 0.09, sx * 0.48, 0.26, sz * 0.27, C.woodD, { bev: 0.015 });
    for (let i = 0; i < 2; i++) p.box(0.08, 0.08, 0.08, -0.14 + i * 0.2, 0.645, p.r(-0.1, 0.1), 0xf0e8d0, { ry: p.r(PI), bev: 0.012 });
    chips(0.34, 0.61, -0.12, 5, 0xd8a830);
    chips(0.36, 0.61, 0.08, 3, 0xa02830);
    stool(0.1, 0.72);
  }
  // open edges get a low velvet rope
  const sides: Array<[number, number, number]> = [[1, 0, -0.93], [2, 0.93, 0], [4, 0, 0.93], [8, -0.93, 0]];
  for (const [bit, x, z] of sides) {
    if (mask & bit || p.r() > 0.45) continue;
    const ax = z !== 0 ? 1 : 0;
    const az = x !== 0 ? 1 : 0;
    for (const s of [-0.5, 0.5]) {
      p.cyl(0.028, 0.04, 0.5, x + ax * s, 0.25, z + az * s, 0xb08838, { b: METAL, seg: 8 });
      p.sph(0.05, x + ax * s, 0.53, z + az * s, 0xb08838, { b: METAL, seg: 8, tseg: 5 });
    }
    p.tube([[x - ax * 0.5, 0.48, z - az * 0.5], [x, 0.36, z], [x + ax * 0.5, 0.48, z + az * 0.5]], 0.026, 0x8a1428, { seg: 10 });
  }
}

/** One landmark near the northwest of a room's interior. Keep the front open for occupants. */
const landmarks: Partial<Record<RoomType,(p: PB) => void>> = {
  [RoomType.Portal]: p => {
    portal(p,0,15);
    // A tall crescent of nested basalt blades behind the small summoning ring.
    p.at(0,1.32,-.29,.34,()=>{
      for (const side of [-1,1]) {
        for (let i=0;i<3;i++) {
          const x = side*(.94+i*.115), z = -.06*i;
          const blade = [-.27,-1.28,.13,-.6,.2,.28,.07,.86,-.46,1.55,-.19,.67,-.15,.09,-.36,-.65];
          p.extrude(blade,.19,x,0,z,i===0?0x262244:0x64558d,{ry:side<0?PI:0,sy:1-i*.14});
        }
        p.tube([[side*.7,-1.23,.11],[side*1.02,-.21,.11],[side*1.02,.53,.11],
          [side*.57,1.4,.11]],.034,0xc66fff,{b:GLOW,g:1.8,seg:5});
        for (let i=0;i<4;i++) glyph(p,side*1.11,-.48+i*.345,.13,i,1,0x80d8ff);
      }
      p.torus(.37,.052,0,1.12,0,0x7c52ca,{b:METAL,seg:8});
      gem(p,0,1.12,0,0xff68ff,.225);
    });
  },
  [RoomType.Treasury]: p => {
    // Ruby crown above the dial. Alternating prongs cradle a pavilion-cut stone.
    p.at(0,1.7,-.27,.34,()=>{
      p.cyl(.66,.52,.16,0,.07,0,0x192248,{seg:10});
      p.cyl(.17,.38,.44,0,.36,0,C.goldD,{b:METAL,seg:10});
      for (const h of [.02,.17]) p.torus(.52+h*.74,.043,0,h,0,C.gold,{b:METAL,rx:PI/2,seg:10});
      for (let i=0;i<10;i++) p.at(0,0,0,i*TAU/10,()=>{
        const h = i%2 ? .48 : .78;
        p.extrude([-.2,0,.2,0,.09,h*.7,0,h,-.09,h*.7],.07,0,.15,.61,C.gold,{b:METAL,rx:.31});
        gem(p,0,.15+h*.96,.61+h*.31,i%2 ? 0xff3355 : 0x5dffc3,.083);
      });
      p.cyl(.46,0,.51,0,.76,0,0xa30735,{seg:7});
      p.cyl(.22,.46,.34,0,1.185,0,0xf61543,{b:METAL,seg:7});
      for (let i=0;i<7;i++) {
        const a=i*TAU/7;
        p.tube([[.463*Math.sin(a),1.014,.463*Math.cos(a)],
          [.22*Math.sin(a),1.354,.22*Math.cos(a)]],.013,0xff7666,{b:GLOW,g:1.06,seg:4});
      }
      p.torus(.46,.028,0,1.013,0,C.gold,{b:METAL,seg:7,rx:PI/2});
      gem(p,0,1.38,0,0xffdf9b,.09);
    });
    // Cut-steel strongbox with a brass combination dial and six locking spokes.
    p.at(0,0,-.27,.34,()=>{
      p.box(1.69,1.68,.76,0,.86,0,0x1a3044,{bev:.1});
      for (const x of [-.75,.75]) {
        p.box(.13,1.72,.78,x,.86,0,C.bronze,{b:METAL});
        for (const y of [.14,1.57]) p.sph(.085,x,y,.41,C.gold,{b:METAL,seg:6});
      }
      for (const [r,z,c] of [[.81,.4,C.gold],[.735,.47,0x30475c],[.52,.54,C.bronze],[.39,.59,0x152331]])
        p.cyl(r,r,.115,0,.88,z,c,{b:METAL,rx:PI/2,seg:24});
      p.torus(.44,.026,0,.88,.69,0xffbe42,{b:GLOW,seg:20});
      for(let i=0;i<24;i++){
        const a=i*TAU/24;
        p.box(.039,i%3===0?.15:.079,.04,.64*Math.sin(a),.88+.64*Math.cos(a),.544,0xffecab,{rz:-a});
        if(i%4===0) p.box(.075,.46,.07,.23*Math.sin(a),.88+.23*Math.cos(a),.72,C.gold,{b:METAL,rz:-a});
      }
      p.cyl(.185,.19,.18,0,.88,.76,C.gold,{b:METAL,rx:PI/2});
      gem(p,0,.88,.86,0x55ffcb,.108);
    },1,-.12);
    for(const x of [-.69,.63]) coinHeap(p,x,.53,.34,.15,12,2);
  },
  [RoomType.Library]: p => {
    // A brass orrery, inclined behind the spine so the spread stays readable.
    p.at(0,2.29,-.28,.43,()=>{
      p.sph(.32,0,0,0,0x213383,{seg:12,tseg:8});
      for(const pitch of [-.6,.45]) {
        p.torus(.335,.021,0,0,0,0x73eaff,{b:GLOW,seg:20,rx:pitch});
        p.torus(.86,.042,0,0,0,C.gold,{b:METAL,seg:36,rx:pitch,rz:.36});
      }
      for(let i=0;i<8;i++){
        const a=i*PI/4;
        p.sph(i%2?.087:.145,.86*Math.sin(a),.86*Math.cos(a)*Math.cos(.45),.86*Math.cos(a)*Math.sin(.45),
          [0xffb33e,0xb78ff6,0x50deff,0x99fcda][i%4],{b:GLOW,g:1.12,seg:8,tseg:5});
      }
      p.torus(.52,.017,0,0,0,0x3dcfff,{b:GLOW,seg:24,rx:PI/2});
      p.post(.023,.72,0,-.97,0,C.gold,{b:METAL});
    });
    // A splayed folio. Both page blocks share the same tilted spine.
    p.cyl(.61,.82,.18,0,.1,0,0x41366e,{seg:8});
    p.cyl(.26,.44,.63,0,.49,0,0x302259,{seg:8});
    for (const y of [.22,.69,.84]) p.torus(y===.22?.58:.35,.044,0,y,0,C.gold,{b:METAL,rx:PI/2,seg:12});
    p.torus(.84,.019,0,1,0,0x74dfff,{b:GLOW,rx:PI/2,seg:32});
    p.at(0,1.22,0,.43,()=>{
      for(const s of [-1,1])p.at(0,0,0,0,()=>{
        p.box(.86,.105,1.16,.43*s,0,0,0x6536aa,{bev:.025});
        p.box(.8,.035,1.1,.42*s,.061,0,C.gold,{b:METAL});
        p.box(.756,.09,1.06,.418*s,.124,0,0xe3b870);
        p.box(.74,.022,1.03,.409*s,.181,0,0xffedbe);
        for(let i=0;i<6;i++)
          p.box(i%3===0?.37:.57,.01,.029,.41*s,.199,-.1+i*.092,0x653951,{bev:0});
        p.box(.16,.018,.16,.4*s,.2,-.316,0x752288,{ry:PI/4});
        p.box(.085,.024,.085,.4*s,.205,-.316,0x72edff,{b:GLOW,ry:PI/4});
      },1,0,s*.24);
      p.box(.065,.025,.72,0,.21,.345,0xbb1959);
    },1,.37);
    for (let i=0;i<7;i++) {
      const a=i*TAU/7;
      p.sph(.057,.86*Math.cos(a),1.05+(i%3)*.09,.86*Math.sin(a),0x8ae3ff,{b:GLOW,sy:1.85,seg:4,tseg:2});
    }
  },
  [RoomType.Workshop]: p => {
    // Riveted press, twin drive wheels, piston and a hot workpiece.
    p.at(0,0,-.12,.23,()=>{
      p.slab(1.86,.16,1.26,0,0,0,0x352e35,{bev:.045});
      for(const x of [-.72,.72]){
        p.slab(.21,1.56,.26,x,.15,-.24,0x465564,{bev:.036});
        for(const h of [.19,1.44])p.slab(.33,.16,.42,x,h,-.24,C.bronze,{b:METAL});
        p.at(x,.91,-.07,0,()=>gear(p,.37,12,0xdf8033,.105));
        p.post(.035,1.23,x,.31,-.02,C.gold,{b:METAL});
      }
      p.box(1.92,.23,.57,0,1.71,-.22,0x273444,{bev:.046});
      for(const x of [-.7,-.36,.36,.7])p.sph(.053,x,1.73,.074,0xfab54d,{b:METAL,seg:6});
      p.post(.16,.49,0,1.17,-.09,0x8d9eac,{b:METAL});
      p.box(.71,.38,.53,0,1.1,-.07,0x2e3543,{bev:.044});
      p.box(.76,.105,.57,0,.941,-.07,0xe99d50,{b:METAL});
      p.cyl(.4,.52,.4,0,.35,.04,0x4a383a,{seg:8});
      p.box(.97,.115,.64,0,.58,.05,0x687988,{b:METAL});
      p.box(.32,.107,.94,0,.693,.26,0xff6713,{b:GLOW,g:1.55,bev:.025});
      for(const s of [-1,1])p.box(.04,.038,.85,.11*s,.75,.27,0xffcf52,{b:GLOW});
    });
  },
  [RoomType.Graveyard]: p => {
    p.at(0,0,-.18,.34,()=>{
      p.slab(1.75,.15,1.29,0,0,0,0x374556);
      p.slab(1.48,.16,1,0,.14,0,0x657386);
      const arch=[-.69,0,-.69,1.27,-.41,1.65,0,1.93,.41,1.65,.69,1.27,.69,0];
      p.extrude(arch,.4,0,.28,-.17,0x4d5d7a);
      p.extrude(arch,.06,0,.31,.052,0x87a8aa,{sx:.82,sy:.9});
      p.extrude(arch,.075,0,.31,.085,0x151c31,{sx:.7,sy:.83});
      for(const s of [-1,1]){
        p.post(.106,1.37,s*.69,.29,-.02,0x778697,{seg:6});
        p.cyl(0,.155,.4,s*.69,1.85,-.02,0xb3c0c1,{seg:5});
        candle(p,s*.61,.31,.36,.39,0x45ffcc,.065);
      }
      p.torus(.365,.036,0,1.12,.2,0x4dffd2,{b:GLOW,seg:18});
      skull(p,0,.82,.24,0,3.45);
      for(const s of [-1,1])p.sph(.042,.104*s,1.118,.565,0x64ffbf,{b:GLOW,seg:5});
      p.sph(.118,0,1.713,.164,0x73f7ed,{b:GLOW,sy:1.6,seg:4,tseg:2});
    });
  },
  [RoomType.Casino]: p => {
    p.cyl(.46,.66,.44,0,.23,0,0x543123,{seg:12});
    p.cyl(.96,.68,.29,0,.58,0,0x703326,{seg:24});
    p.disc(.93,0,.73,0,0x0b654c,{seg:32});
    for(let i=0;i<24;i++){
      const a=i*TAU/24;
      p.ring(.43,.83,0,.748,0,!i?0x19cd89:i%2?0xba2439:0x16182b,{seg:48},a+.012,a+TAU/24-.012);
      p.box(.034,.057,.395,.63*Math.sin(a),.766,.63*Math.cos(a),0xeabc5d,{b:METAL,ry:a});
    }
    for (const r of [.41,.84,.942]) p.torus(r,.037,0,.765,0,C.gold,{rx:PI/2,b:METAL,seg:32});
    p.cyl(.103,.368,.236,0,.86,0,C.bronze,{b:METAL,seg:16});
    p.post(.068,.37,0,.94,0,C.gold,{b:METAL});
    for (const a of [.18,PI/2+.18]) p.box(.66,.063,.072,0,1.16,0,C.gold,{b:METAL,ry:a});
    p.sph(.107,0,1.318,0,C.gold,{b:METAL});
    p.sph(.088,.56,.856,.44,0xfff9e2);
  },
  [RoomType.Lair]: p => {
    rug(p,1.89,1.75,0x402059,0xf2bb67,0,.06,0);
    p.box(1.68,.21,1.18,0,.19,-.12,0x4e2538,{bev:.06});
    p.box(1.58,.18,1.1,0,.36,-.12,0xffdfb0,{bev:.06});
    p.box(1.08,.11,1.16,.23,.44,-.12,0x773db5,{bev:.05});
    p.box(.07,.025,1.15,-.20,.502,-.12,0xffbf51);
    p.sph(.33,-.53,.48,-.12,0xffedd2,{sx:.6,sy:.39,sz:1.3});
    for (const side of [-1,1]) {
      const x=side*.82;
      for (const z of [-.75,.51]) {
        p.post(.055,1.52,x,0,z,0x492339);
        for (const y of [.3,1.36]) p.post(.083,.09,x,y,z,0xffc570,{b:METAL});
        p.sph(.088,x,1.56,z,0xe9a0ff,{b:GLOW,seg:5,tseg:2,sy:1.6});
      }
      p.cloth(.34,1.07,6,4,side*.66,1.39,.49,0x9e4dd8,{wave:u=>.047*Math.sin(u*4*PI),dag:.1,teeth:2});
      p.box(.39,.062,.135,side*.66,.73,.49,0xffb550,{b:METAL});
      p.box(.07,.07,1.35,x,1.4,-.12,C.gold,{b:METAL});
    }
    for (const z of [-.75,.51]) p.box(1.71,.08,.072,0,1.41,z,C.gold,{b:METAL});
    p.cloth(1.56,.24,16,3,0,1.4,.51,0x562382,{dag:.55,teeth:6,wave:u=>.03*Math.cos(12*PI*u)});
    p.cloth(1.61,1.2,16,4,0,1.4,-.74,0x582178,{wave:u=>.05*Math.sin(12*PI*u)});
    p.torus(.22,.045,0,1.42,.6,0xffce5b,{b:METAL,seg:16,arc:1.54*PI,rz:.72});
    p.sph(.08,.08,1.42,.6,0xffe9a7,{b:GLOW,seg:4,tseg:2,sy:1.55});
  },
  [RoomType.Hatchery]: p => {
    // Copper brooder with a suspended heat lamp and a clutch of speckled eggs.
    // A living incubator, with a whorl of leaves surrounding its warm eggs.
    for (let i=0;i<12;i++) p.at(0,0,0,i*PI/6,()=>{
      const front = i<3 || i>9;
      const h = front ? .56 : 1.12 + .18*(i%2);
      p.extrude([0,0,.22,.31,.19,.65,0,1,-.19,.65,-.22,.31],.067,0,.12,.61,
        i%2 ? 0x126453 : 0x279657,{rx:front?.7:.38,sy:h});
      p.tube([[0,.19,.68],[0,.12+h*.72,.65+h*(front?.62:.29)]],.021,0xbee568,{seg:4});
      if (!front && i%2) {
        const y = h+.27;
        p.post(.029,y-.25,0,.22,.92,0x347045,{seg:5});
        for(let j=0;j<6;j++){
          const a=j*PI/3;
          p.sph(.105,.165*Math.sin(a),y+.165*Math.cos(a),.92,0xff7e2d,{seg:5,tseg:3,sy:1.55,rz:-a});
        }
        p.sph(.134,0,y,.92,0xffdc4d,{b:GLOW,seg:7,tseg:4});
      }
    });
    p.cyl(.72,.85,.2,0,.11,0,0x7b3a22,{seg:14});
    p.cyl(.79,.63,.31,0,.34,0,0xc47538,{b:METAL,seg:14});
    for (const r of [.58,.74]) p.torus(r,.085,0,.5,0,0xf6bb50,{rx:PI/2,seg:16});
    for (let i=0;i<5;i++) {
      const a=i*TAU/5;
      p.sph(.208,Math.cos(a)*.38,.69,Math.sin(a)*.38,i%2 ? 0xffdb80 : 0xfff0bc,{sy:1.44,rz:.21});
      p.sph(.048,Math.cos(a)*.38,.89,Math.sin(a)*.38+.13,0xb97851,{seg:5,tseg:3});
    }
    p.sph(.2,0,.84,0,0xff9431,{b:GLOW,sy:1.43});
    p.torus(.87,.052,0,.62,0,0xce8246,{b:METAL,arc:PI,seg:16});
    for (const x of [-.87,.87]) {
      p.post(.06,.66,x,0,0,0x704028);
      p.sph(.095,x,.63,0,C.gold,{b:METAL});
    }
    p.cyl(.12,.39,.23,0,1.38,0,0x229992,{b:METAL,seg:10});
    p.torus(.39,.033,0,1.265,0,C.gold,{b:METAL,rx:PI/2});
    p.sph(.17,0,1.235,0,0xffad3e,{b:GLOW,g:1.65,sy:.66});
  },
  [RoomType.Training]: p => {
    p.at(0,0,-.52,.38,()=>{
      for (const s of [-1,1]) {
        p.box(.12,1.45,.14,s*.42,.67,0,C.wood,{rz:s*.31});
        p.box(.27,.12,.6,s*.61,.065,0,C.woodD);
      }
      p.box(1.28,.11,.12,0,.46,0,C.woodD);
      p.at(0,1.19,.06,0,()=>{
        for (const [i,color] of [0x65301d,0xf6b649,0x8e2032,0xffebbf,0x972532,0xffebbf,0xeb3822].entries()) {
          const r=[.84,.79,.71,.575,.44,.29,.15][i];
          p.cyl(r,r,i ? .023 : .15,0,0,i ? .07+i*.022 : 0,color,{seg:24,rx:PI/2});
        }
        for (const [x,y] of [[.06,0],[-.33,.18],[.2,-.28]]) {
          p.at(x,y,.19,x*.85,()=>{
            p.cyl(.024,.024,.8,0,0,.39,C.woodD,{seg:5,rx:PI/2});
            p.box(.145,.034,.18,0,0,.72,0x319fbd,{rz:PI/4});
            p.box(.145,.034,.18,0,0,.72,0xffdd93,{rz:-PI/4});
          },1,-.17);
        }
      },1,-.23);
    });
  },
  [RoomType.Guard]: p => {
    for (const side of [-1,1]) {
      const x=side*.74;
      p.slab(.46,.26,.5,x,0,-.56,0x343c55);
      p.slab(.29,1.55,.28,x,.24,-.56,0x536588);
      for (const h of [.31,1.27,1.66]) p.slab(.37,.078,.39,x,h,-.56,0xe8b253,{b:METAL});
      for (const i of [-1,1]) p.slab(.14,.26,.33,x+i*.126,1.73,-.56,0x34405b);
      p.sph(.11,x,1.88,-.56,0x66e9ff,{b:GLOW,sy:1.8,seg:5,tseg:2});
      p.cloth(.38,.82,6,5,x,1.28,-.35,0x214fb0,{dag:.24,teeth:1,wave:u=>.028*Math.sin(2*PI*u)});
    }
    p.box(1.52,.19,.23,0,1.55,-.56,0x23365a);
    p.box(1.52,.055,.26,0,1.65,-.56,C.gold,{b:METAL});
    for(let i=-2;i<=2;i++)p.cyl(.059,0,.53,i*.23,1.27,-.56,0xa1bbd3,{b:METAL,seg:5});
    const crest=[-.51,.41,0,.57,.51,.41,.44,-.12,0,-.62,-.44,-.12];
    p.extrude(crest,.12,0,1.43,-.32,C.gold,{b:METAL});
    p.extrude(crest,.1,0,1.43,-.24,0x163b82,{sx:.82,sy:.82});
    p.box(.09,.6,.045,0,1.47,-.164,0x98efff,{b:GLOW});
    p.box(.48,.08,.051,0,1.56,-.16,0x98efff,{b:GLOW});
  },
  [RoomType.Temple]: p => {
    p.cyl(.79,.93,.16,0,.09,0,0x536287,{seg:8});
    p.cyl(.67,.74,.13,0,.22,0,0x211e45,{seg:8});
    for (const r of [.49,.69]) p.torus(r,.03,0,.29,0,C.gold,{b:METAL,rx:PI/2,seg:24});
    p.disc(.46,0,.29,0,0x28dbcb,{b:GLOW,seg:18});
    // Paired fans of pearl feathers with individually gilded leading edges.
    p.at(0,1.24,-.24,.38,()=>{
      for(const side of [-1,1]) {
        for(let i=0;i<6;i++){
          const angle = side*(-1.48 + i*.205), len= .67+i*.224;
          const x=side*(.51+.047*i), y=-.47+.137*i, z=-.21-i*.028;
          p.extrude([-.12,0,.17,0,.18,.56,0,1,-.13,.68],.085,x,y,z,
            i%2 ? 0xffefcd : 0xb1dcfb,{rz:angle,sy:len});
          p.box(.034,len*.86,.04,x-Math.sin(angle)*len*.43,y+Math.cos(angle)*len*.43,z+.051,
            C.gold,{b:METAL,rz:angle});
        }
      }
      p.torus(.43,.039,0,1.12,0,0xffdb77,{b:GLOW,rx:PI/2,seg:24});
      for (const s of [-1,1]) {
        p.torus(.87,.046,0,0,0,C.gold,{b:METAL,seg:28,ry:s*.55,rx:.28*s});
        p.torus(.79,.016,0,0,0,0x4ef5ee,{b:GLOW,seg:28,ry:s*.55,rx:.28*s});
        p.cyl(s>0?0:.32,s>0?.32:0,.58,0,s*.29,0,s>0?0x8affff:0x22bcdd,{b:GLOW,seg:5});
      }
      p.torus(.35,.043,0,0,0,C.gold,{b:METAL,rx:PI/2});
      for(let i=0;i<8;i++){
        const a=i*PI/4;
        p.sph(.086,.86*Math.sin(a),.86*Math.cos(a),0,0xffd474,{b:METAL,seg:5,tseg:2,sy:1.75,rz:-a});
      }
    });
  },
  [RoomType.Prison]: p => {
    // Hanging iron cage. The captive itself is still drawn by the simulation.
    p.cyl(.8,.91,.15,0,.08,0,C.stoneD,{seg:8});
    for (const side of [-1,1]) {
      p.box(.15,2.16,.19,side*.72,1.1,0,C.woodD);
      p.box(.24,.16,.26,side*.72,1.98,0,C.iron,{b:METAL});
    }
    p.box(1.83,.14,.19,0,2.13,0,C.wood);
    p.torus(.13,.026,0,1.99,0,C.steel,{b:METAL});
    for (let i=0;i<10;i++) {
      const a=i*TAU/10,x=.45*Math.cos(a),z=.45*Math.sin(a);
      p.tube([[x,.42,z],[x,1.49,z],[x*.72,1.72,z*.72],[0,1.9,0]],.027,C.iron,{b:METAL,seg:5});
    }
    for (const y of [.44,.65,1.5]) p.torus(.45,.044,0,y,0,C.steel,{b:METAL,rx:PI/2,seg:16});
    p.cyl(.47,.42,.089,0,.423,0,C.ironD,{seg:10});
    p.disc(.36,0,.472,0,0x42baff,{b:GLOW,g:1.2});
    p.box(.22,.26,.077,0,1,.46,C.goldD,{b:METAL});
    p.box(.047,.105,.013,0,1,.51,C.ironD);
  },
  [RoomType.Torture]: p => {
    // Counterweighted breaking wheel, leaning back against an oak trestle.
    for (const s of [-1,1]) {
      p.box(.19,1.37,.21,.53*s,.68,-.26,C.woodD,{rx:-.38});
      p.box(.31,.18,1.47,.53*s,.12,0,C.ironD);
    }
    p.at(0,1,0,.32,()=>{
      p.torus(.82,.093,0,0,0,C.wood,{seg:18,tseg:6});
      p.torus(.8,.025,0,0,.096,0xe22924,{b:GLOW,g:1.24,seg:18});
      for (let i=0;i<12;i++){
        const a=i*PI/6;
        p.box(.07,.72,.078,.42*Math.sin(a),.42*Math.cos(a),0,C.iron,{rz:-a,b:METAL});
        p.cyl(0,.07,.21,.939*Math.sin(a),.939*Math.cos(a),0,C.steel,{rz:-a,b:METAL,seg:5});
      }
      p.cyl(.21,.244,.19,0,0,.094,C.bronze,{b:METAL,rx:PI/2});
      skull(p,0,-.055,.247,0,1.42);
    },1,-.38);
  },
  [RoomType.CombatPit]: p => {
    p.cyl(.88,.96,.17,0,.089,0,C.stoneD,{seg:10});
    for(const s of [-1,1]) {
      p.box(.128,1.73,.14,s*.71,.91,-.12,C.woodD);
      p.cyl(0,.136,.36,s*.71,1.93,-.12,C.bronze,{b:METAL,seg:6});
      p.box(.27,1.02,.046,s*.731,1.1,-.22,0xa21e15);
    }
    p.box(1.88,.093,.125,0,1.782,-.11,C.bronze,{b:METAL});
    p.cyl(.593,.62,.11,0,1,-.084,C.bronze,{b:METAL,seg:20,rx:PI/2});
    p.torus(.58,.047,0,1,0,C.gold,{b:METAL,seg:20});
    p.torus(.4,.016,0,1,.006,0xff591d,{b:GLOW,seg:16});
    p.sph(.26,0,1,-.043,C.goldD,{b:METAL,sz:.73});
    for (const s of [-1,1]) {
      p.box(.056,.284,.046,s*.308,1.65,-.08,C.ironD);
      p.tube([[s*.67,.24,.58],[-s*.46,1.31,.28]],.032,C.wood,{seg:6});
      p.sph(.123,-s*.46,1.31,.28,C.iron,{b:METAL});
    }
  },
};

const INTERIOR_VARIANTS = 4;
const PERIMETER_VARIANTS = 4;
const roomCache = new Map<number, PropGeo>();

/** Bits of `mask`: 1 = north (y-1) neighbour tile is the same room, 2 = east (x+1), 4 = south (y+1), 8 = west (x-1). */
export function roomPropGeo(room: RoomType, tileX: number, tileY: number, mask: number, landmark = false): PropGeo | null {
  const fn = ROOM_FNS[room];
  if (!fn) return null;
  mask &= 15;
  const feature = landmark && landmarks[room];
  const v = feature ? INTERIOR_VARIANTS : hash2(tileX, tileY) % (mask === 15 ? INTERIOR_VARIANTS : PERIMETER_VARIANTS);
  const key = (room << 8) | (v << 4) | mask;
  let g = roomCache.get(key);
  if (!g) {
    const p = new PB(0x9e3779b1 ^ Math.imul(key + 1, 2654435761));
    if (feature) feature(p);
    else fn(p, v, mask);
    ritualTrim(p,room,mask,v);
    threshold(p, room, mask);
    gallery(p, room, mask);
    g = p.build();
    roomCache.set(key, g);
  }
  return g;
}

// ─────────────────────────────────────────────────────────────────────────────
// Stand-alone props
// ─────────────────────────────────────────────────────────────────────────────

const single = new Map<string, PropGeo>();
function once(key: string, seed: number, fn: (p: PB) => void): PropGeo {
  let g = single.get(key);
  if (!g) {
    const p = new PB(seed);
    fn(p);
    g = p.build();
    single.set(key, g);
  }
  return g;
}

/** half the door opening width (hinge x = ±DOOR_HALF_WIDTH) */
export const DOOR_HALF_WIDTH = 0.7;
/** height of the door opening / leaves */
export const DOOR_HEIGHT = 1.9;

/** stone/timber door frame spanning the tile along X (passage runs along Z) */
export function doorFrameGeo(): PropGeo {
  return once('doorFrame', 101, (p) => {
    const hw = DOOR_HALF_WIDTH, H = DOOR_HEIGHT, D = 0.56;
    const jw = 1 - hw;
    for (const sx of [-1, 1]) {
      // stone pier built of quoin blocks
      const rows = 6;
      for (let r = 0; r < rows; r++) {
        const hh = H / rows;
        const wide = r % 2 === 0;
        p.slab(jw + (wide ? 0.0 : -0.04), hh - 0.012, D + (wide ? 0.04 : -0.02), sx * (hw + jw / 2 + (wide ? 0 : 0.02)), r * hh, 0, p.pick([C.stone, C.stoneD, 0x5e5c64] as const), { bev: 0.025, j: 0.1 });
      }
      // timber jamb lining
      p.slab(0.07, H, 0.2, sx * (hw + 0.035), 0, 0, C.woodD, { bev: 0.012 });
      // hinge pintles
      for (const yy of [0.32, 0.95, 1.58]) {
        p.cyl(0.028, 0.028, 0.12, sx * (hw - 0.0), yy, 0, C.ironD, { b: METAL, seg: 6 });
        p.box(0.1, 0.05, 0.03, sx * (hw + 0.05), yy, 0.105, C.iron, { b: METAL, bev: 0.008 });
        p.box(0.1, 0.05, 0.03, sx * (hw + 0.05), yy, -0.105, C.iron, { b: METAL, bev: 0.008 });
      }
    }
    // lintel beam + voussoir stones above
    p.slab(2.0, 0.2, D + 0.06, 0, H, 0, C.woodD, { bev: 0.03 });
    for (const sx of [-0.6, -0.2, 0.2, 0.6]) for (const sz of [-1, 1]) p.sph(0.022, sx, H + 0.1, sz * (D / 2 + 0.03), C.iron, { b: METAL, seg: 5, tseg: 3 });
    const n = 5;
    for (let i = 0; i < n; i++) {
      const key = i === 2;
      p.slab(2.0 / n - 0.012, 0.3 + (key ? 0.0 : -0.02), D + (key ? 0.08 : 0), -1 + (i + 0.5) * (2.0 / n), H + 0.2, 0, key ? C.stoneL : p.pick([C.stone, C.stoneD] as const), { bev: 0.03, j: 0.08 });
    }
    // Copper jambs with paired watch lights. All trim stays on the stationary frame.
    for (const face of [-1, 1]) p.at(0, 0, face * 0.32, face > 0 ? 0 : PI, () => {
      for (const side of [-1, 1]) {
        const x = side * (hw + jw / 2);
        p.box(0.19, H, 0.08, x, H/2, 0, 0x263446, { b: METAL, bev: 0.014 });
        for (const edge of [-1, 1]) p.box(0.022, H, 0.035, x+edge*0.084, H/2, 0.048, C.goldD, { b: METAL });
        for (const y of [0.13, 0.53, 1.37, 1.77]) {
          p.box(0.28, 0.12, 0.14, x, y, 0.01, C.bronze, { b: METAL, bev: 0.025 });
          p.box(0.064, 0.064, 0.035, x, y, 0.084, C.gold, { b: METAL, rz: PI/4 });
        }
        p.lathe([0,0.59,0.114,0.78,0.085,0.84,0.085,1.12,0.13,1.17,0,1.29],
          x, 0, 0.085, C.goldD, { b: METAL, seg: 6 });
        p.cyl(0.072, 0.072, 0.29, x, 0.976, 0.12, 0x2be7d2, { b: GLOW, g: 1.65, seg: 6 });
        for (const y of [0.9, 1.04]) p.cyl(0.083, 0.083, 0.023, x, y, 0.12, C.ironD, { b: METAL, seg: 6 });
        // Stepped crest frames the central keystone.
        for (let i=0; i<3; i++) {
          const len=0.74-i*0.14;
          p.box(len,0.065,0.076,side*(0.19+len/2),H+0.26+i*0.084,0.014,
            i===1 ? C.ironD : C.goldD, { b:METAL, bev:0.012 });
        }
      }
    });
    // keystone sigil (both faces)
    for (const sz of [-1, 1]) p.at(0, H + 0.35, sz * (D / 2 + 0.045), sz > 0 ? 0 : PI, () => glyph(p, 0, 0, 0, 1, 0.8, 0xff5a20, 1.3));
    // threshold
    p.slab(hw * 2, 0.03, D - 0.1, 0, 0, 0, C.stoneD, { bev: 0.012 });
    for (const z of [-1, 1]) for (const side of [-1, 1]) {
      p.box(0.65, 0.022, 0.012, side * 0.55, H + 0.11, z * (D / 2 + 0.034), C.goldD, { b: METAL, bev: 0 });
      p.box(0.062, 0.062, 0.018, side * 0.19, H + 0.11, z * (D / 2 + 0.038), C.iron, { b: METAL, rz: PI / 4 });
    }
    // A double-sided ward crown stays on the lintel when either leaf swings.
    for (const face of [0,PI]) p.at(0,H+0.41,0,face,() => {
      for (const side of [-1,1]) {
        p.extrude([0,0,side*0.68,0,side*0.88,0.38,side*0.45,0.19,side*0.22,0.2,0,0.42],
          0.09,0,0,0.35,0x173042,{b:METAL});
        p.tube([[0,0.4,0.42],[side*0.24,0.2,0.42],[side*0.45,0.2,0.42],[side*0.88,0.39,0.42]],
          0.026,C.gold,{b:METAL,seg:5});
        for (let i=0;i<3;i++) p.box(0.045,0.105,0.03,side*(0.39+i*0.1),0.093,0.45,
          0x45efdf,{b:GLOW,g:1.5,rz:-side*0.38});
      }
      p.box(0.46,0.46,0.115,0,0.055,0.405,C.gold,{b:METAL,rz:PI/4,bev:0.025});
      p.box(0.375,0.375,0.09,0,0.055,0.46,0x122439,{b:METAL,rz:PI/4});
      p.lathe([0,-0.207,0.118,0,0,0.207],0,0.055,0.513,0x3affdc,{b:GLOW,g:1.8,seg:5});
    });
  });
}

/** one iron-banded door leaf: hinge edge at x=0, extends to +x = DOOR_HALF_WIDTH, bottom at y=0, centred on z */
export function doorLeafGeo(): PropGeo {
  return once('doorLeaf', 102, (p) => {
    const W = DOOR_HALF_WIDTH, H = DOOR_HEIGHT, T = 0.07;
    const n = 4;
    for (let i = 0; i < n; i++) {
      const pw = W / n;
      p.box(pw - 0.004, H - 0.03 - (i === 0 ? 0 : p.r(0.012)), T, (i + 0.5) * pw, (H - 0.03) / 2 + 0.03, 0, p.pick([C.wood, C.woodR, 0x64422a] as const), { bev: 0.008, j: 0.1 });
    }
    // exact extents filler strips at the bottom and edges keep the opening sealed
    p.box(W, 0.05, T - 0.01, W / 2, 0.025, 0, C.woodD, { bev: 0.004 });
    for (const yy of [0.32, 0.95, 1.58]) {
      for (const sz of [-1, 1]) {
        // strap hinge tapering toward the free edge
        p.extrude([0, -0.045, W - 0.1, -0.022, W - 0.05, 0, W - 0.1, 0.022, 0, 0.045], 0.014, 0, yy, sz * (T / 2 + 0.005), C.iron, { b: METAL });
        for (let k = 0; k < 4; k++) p.sph(0.014, 0.07 + k * 0.15, yy, sz * (T / 2 + 0.014), C.steel, { b: METAL, seg: 5, tseg: 3 });
      }
      p.cyl(0.03, 0.03, 0.14, 0.0, yy, 0, C.iron, { b: METAL, seg: 6 });
    }
    // diagonal brace on the inside face, edge banding
    p.box(0.035, H - 0.06, T + 0.012, W - 0.018, H / 2 + 0.015, 0, C.iron, { b: METAL, bev: 0.006 });
    p.box(W - 0.04, 0.035, T + 0.012, W / 2, H - 0.02, 0, C.iron, { b: METAL, bev: 0.006 });
    p.box(W - 0.04, 0.035, T + 0.012, W / 2, 0.05, 0, C.iron, { b: METAL, bev: 0.006 });
    // ring pull + plate
    for (const sz of [-1, 1]) {
      p.box(0.09, 0.12, 0.012, W - 0.13, 1.02, sz * (T / 2 + 0.006), C.ironD, { b: METAL, bev: 0.004 });
      p.torus(0.045, 0.01, W - 0.13, 0.97, sz * (T / 2 + 0.02), C.steel, { b: METAL, seg: 8, tseg: 3 });
      p.sph(0.016, W - 0.13, 1.03, sz * (T / 2 + 0.016), C.steel, { b: METAL, seg: 5, tseg: 3 });
    }
    // The two Gothic lancets move with each leaf, including on the corridor face.
    for (const face of [-1, 1]) {
      for (const y of [0.63, 1.27]) {
        const z = face * 0.054;
        p.extrude([-0.21,-0.14,0,-0.25,0.21,-0.14,0.21,0.1,0,0.27,-0.21,0.1],
          0.025, 0.335, y, z, 0x242735, { b: METAL });
        for (const side of [-1, 1]) {
          const x = 0.335 + side * 0.19;
          p.tube([[0.335,y-0.224,z*1.29],[x,y-0.128,z*1.29],[x,y+0.09,z*1.29],[0.335,y+0.24,z*1.29]],
            0.014, 0xe7ad58, { b: METAL, seg: 5 });
          p.box(0.045,0.045,0.022,0.335+side*0.128,y,z*1.32,C.goldD,{ b:METAL,rz:PI/4 });
        }
        p.extrude([0,-0.17,0.088,0,0,0.18,-0.088,0],0.024,0.335,y,face*0.076,C.bronze,{ b: METAL });
        p.sph(0.053,0.335,y,face*0.094,0x36decb,{ sy:2.1,sz:0.5,b:GLOW,g:1.32,seg:5,tseg:3 });
      }
      for (const y of [0.17,1.74]) {
        p.box(0.6,0.045,0.027,0.35,y,0.046*face,C.goldD,{b:METAL,bev:0.007});
        for (const x of [0.09,0.35,0.61]) p.box(0.084,0.084,0.026,x,y,0.065*face,C.ironD,{b:METAL,rz:PI/4});
      }
    }
    // Notched iron strapping and bronze escutcheon around the ring pull.
    for (const side of [-1, 1]) {
      for (const y of [0.32, 0.95, 1.58]) {
        p.box(0.065, 0.065, 0.012, 0.072, y, side * (T / 2 + 0.011), C.goldD, { b: METAL, rz: PI / 4 });
        p.box(0.36, 0.008, 0.006, 0.31, y + 0.017, side * (T / 2 + 0.013), C.steel, { b: METAL, bev: 0 });
      }
      p.torus(0.032, 0.006, W - 0.13, 1.033, side * (T / 2 + 0.015), C.goldD, { b: METAL, seg: 12, tseg: 4 });
    }
  });
}

/** y of the sentry head pivot */
export const SENTRY_HEAD_Y = 1.0;

/** stone/iron turret pedestal, centred on tile */
export function sentryBaseGeo(): PropGeo {
  return once('sentryBase', 103, (p) => {
    p.lathe([0.62, 0, 0.62, 0.1, 0.52, 0.14, 0.52, 0.26, 0.44, 0.3], 0, 0, 0, C.stoneD, { seg: 8, a0: PI / 8 });
    p.lathe([0.44, 0.3, 0.36, 0.34, 0.3, 0.62, 0.34, 0.68, 0.34, 0.74, 0, 0.74], 0, 0, 0, C.stone, { seg: 8, a0: PI / 8 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + PI / 8;
      p.box(0.16, 0.1, 0.1, Math.cos(a) * 0.5, 0.2, Math.sin(a) * 0.5, C.stone, { ry: -a + PI / 2, bev: 0.02, j: 0.12 });
      p.sph(0.022, Math.cos(a) * 0.335, 0.71, Math.sin(a) * 0.335, C.steel, { b: METAL, seg: 5, tseg: 3 });
    }
    p.torus(0.345, 0.022, 0, 0.71, 0, C.ironD, { b: METAL, rx: PI / 2, seg: 16, tseg: 4 });
    p.torus(0.335, 0.02, 0, 0.46, 0, C.ironD, { b: METAL, rx: PI / 2, seg: 16, tseg: 4 });
    // Copper heat sinks break up the old stone drum.
    for (let i = 0; i < 8; i++) p.at(0, 0, 0, i * PI / 4, () => {
      p.box(0.17,0.36,0.064,0,0.51,0.31,0x30303b,{b:METAL,rx:-0.14,bev:0.018});
      p.box(0.115,0.21,0.025,0,0.51,0.35,0xff751d,{b:GLOW,g:1.25,rx:-0.14});
      for (let j = 0; j < 3; j++) p.box(0.15,0.018,0.03,0,0.45+j*0.057,0.368-j*0.008,C.bronze,{b:METAL,bev:0});
    });
    // traverse ring gear + pivot column
    p.at(0, 0.78, 0, 0, () => gear(p, 0.3, 16, C.iron, 0.06), 1, PI / 2);
    p.cyl(0.1, 0.13, 0.2, 0, 0.86, 0, C.ironD, { b: METAL, seg: 8 });
    // ammo: bolts in a quiver box + crank
    p.slab(0.16, 0.34, 0.16, 0.43, 0.26, 0.2, C.wood, { ry: 0.4 });
    for (let i = 0; i < 4; i++) p.cyl(0.01, 0.01, 0.34, 0.43 + p.r(-0.04, 0.04), 0.6, 0.2 + p.r(-0.04, 0.04), C.woodL, { seg: 4, rx: p.r(-0.1, 0.1) });
    for (let i = 0; i < 4; i++) p.box(0.04, 0.06, 0.004, 0.43 + p.r(-0.04, 0.04), 0.76, 0.2 + p.r(-0.04, 0.04), 0xa02828, { ry: p.r(PI), bev: 0 });
    for (let i = 0; i < 16; i++) {
      const a = i * PI / 8;
      p.box(0.036, i % 4 ? 0.045 : 0.088, 0.025, Math.cos(a) * 0.336, 0.69, Math.sin(a) * 0.336,
        C.goldD, { b: METAL, ry: PI / 2 - a, bev: 0 });
    }
  });
}

/** rotating ballista head; pivot at origin, aims +Z */
export function sentryHeadGeo(): PropGeo {
  return once('sentryHead', 104, (p) => {
    p.aoOn = false;
    // yoke
    p.cyl(0.11, 0.09, 0.08, 0, 0.0, 0, C.iron, { b: METAL, seg: 8 });
    for (const sx of [-1, 1]) p.box(0.04, 0.2, 0.14, sx * 0.1, 0.12, 0, C.ironD, { b: METAL, bev: 0.01 });
    // stock / rail
    p.box(0.13, 0.1, 1.15, 0, 0.2, 0.0, C.woodR, { bev: 0.02 });
    p.box(0.06, 0.03, 1.05, 0, 0.262, 0.03, C.woodD, { bev: 0.006 });
    p.box(0.15, 0.03, 0.16, 0, 0.2, 0.5, C.iron, { b: METAL, bev: 0.008, sy: 4 });
    p.box(0.15, 0.03, 0.1, 0, 0.2, -0.2, C.iron, { b: METAL, bev: 0.008, sy: 4 });
    // bow limbs (recurved) + string
    for (const sx of [-1, 1]) {
      p.tube([[sx * 0.05, 0.22, 0.46], [sx * 0.28, 0.22, 0.42], [sx * 0.5, 0.22, 0.3], [sx * 0.66, 0.22, 0.14], [sx * 0.72, 0.22, 0.02]], (t) => 0.036 * (1 - t * 0.55), C.wood, { seg: 6 });
      p.torus(0.04, 0.012, sx * 0.3, 0.22, 0.415, C.iron, { b: METAL, seg: 6, tseg: 3, ry: PI / 2 - sx * 0.25 });
      p.sph(0.03, sx * 0.72, 0.22, 0.02, C.bronze, { b: METAL, seg: 6 });
      p.tube([[sx * 0.72, 0.22, 0.02], [0, 0.275, -0.3]], 0.007, C.linen, { seg: 3 });
      // side shields
      p.box(0.02, 0.26, 0.4, sx * 0.19, 0.3, 0.32, C.ironD, { b: METAL, bev: 0.006, ry: sx * -0.3 });
      p.box(0.024, 0.04, 0.42, sx * 0.19, 0.42, 0.32, C.iron, { b: METAL, bev: 0.006, ry: sx * -0.3 });
    }
    // Laminated bow limbs, brass cam wheels and paired sight rails.
    for (const side of [-1,1]) {
      for (const y of [0.17,0.28]) {
        p.tube([[side*0.07,y,0.49],[side*0.32,y,0.44],[side*0.59,y,0.29],[side*0.72,y,0.02]],
          t => 0.046-0.025*t, y < 0.2 ? C.ironD : C.goldD, {b:METAL,seg:6});
      }
      p.torus(0.091,0.023,side*0.72,0.246,0.02,C.bronze,{b:METAL,rx:PI/2,seg:14});
      p.cyl(0.042,0.05,0.18,side*0.72,0.235,0.02,C.steel,{b:METAL,seg:6});
      p.sph(0.032,side*0.72,0.32,0.02,0xff8929,{b:GLOW,g:1.9});
      p.tube([[side*0.055,0.27,-0.47],[side*0.055,0.27,0.52]],0.013,C.gold,{b:METAL});
      p.at(side*0.19,0.3,0.32,-side*0.3,() => {
        p.box(0.041,0.045,0.43,0,0.12,0,C.goldD,{b:METAL,bev:0.007});
        for (const z of [-0.11,0,0.11]) p.box(0.027,0.11,0.041,side*0.018,0,z,0xff8729,{b:GLOW,rx:-0.4,g:1.8});
      });
    }
    // A pair of tension drums, steel cheek plates and an elevated ring sight turn with the stock.
    for (const side of [-1, 1]) {
      const x = side * 0.305;
      p.box(0.26,0.086,0.38,side*0.21,0.14,-0.058,C.ironD,{b:METAL,bev:0.018});
      p.cyl(0.117,0.126,0.24,x,0.29,-0.09,0x223044,{b:METAL,seg:10});
      for (const y of [0.205,0.287,0.37]) p.cyl(0.128,0.128,0.032,x,y,-0.09,C.bronze,{b:METAL,seg:10});
      p.cyl(0.085,0.09,0.044,x,0.414,-0.09,0xff7730,{b:GLOW,g:1.5,seg:8});
      p.box(0.087,0.026,0.087,x,0.445,-0.09,C.ironD,{b:METAL,ry:PI/4});
      p.tube([[x,0.146,-0.05],[side*0.37,0.145,0.2],[side*0.56,0.218,0.32]],
        0.029,C.bronze,{b:METAL,seg:5});
      p.tube([[side*0.11,0.18,-0.25],[side*0.12,0.36,-0.25],[side*0.074,0.44,-0.25]],
        0.023,C.steel,{b:METAL,seg:5});
    }
    p.torus(0.095,0.022,0,0.503,-0.25,C.gold,{b:METAL,seg:16,tseg:4});
    p.torus(0.071,0.009,0,0.503,-0.25,0xff7924,{b:GLOW,g:1.7,seg:14,tseg:3});
    // loaded bolt
    p.cyl(0.014, 0.014, 0.8, 0, 0.29, 0.1, C.woodL, { rx: PI / 2, seg: 5 });
    p.cyl(0, 0.072, 0.27, 0, 0.29, 0.635, C.steel, { b: METAL, rx: PI / 2, seg: 4, sx: 1.4 });
    p.cyl(0.028,0.05,0.065,0,0.29,0.49,0xff6a18,{b:GLOW,g:1.8,rx:PI/2});
    for (const rz of [0, PI / 2]) p.box(0.07, 0.004, 0.12, 0, 0.29, -0.25, 0xa02828, { rz, bev: 0 });
    // winch + trigger block
    p.cyl(0.045, 0.045, 0.26, 0, 0.2, -0.5, C.ironD, { b: METAL, rz: PI / 2, seg: 7 });
    for (const sx of [-1, 1]) {
      p.box(0.02, 0.18, 0.02, sx * 0.15, 0.2, -0.5, C.steel, { b: METAL, rx: 0.5 });
      p.box(0.02, 0.18, 0.02, sx * 0.15, 0.2, -0.5, C.steel, { b: METAL, rx: 0.5 + PI / 2 });
    }
    p.box(0.08, 0.07, 0.1, 0, 0.285, -0.32, C.iron, { b: METAL, bev: 0.012 });
    // sighting gem
    p.sph(0.025, 0, 0.34, -0.32, 0xff3a20, { b: GLOW, seg: 4, tseg: 2, g: 2.0 });
    // Auxiliary quarrels turn with the yoke. Leave the center sight unobstructed.
    for (const side of [-1,1]) p.at(side*0.335,0.47,-0.018,side*0.16,() => {
      p.box(0.134,0.074,0.79,0,0.014,0,C.ironD,{b:METAL,bev:0.015});
      for (const edge of [-1,1]) {
        p.box(0.02,0.055,0.78,edge*0.059,0.065,0,C.gold,{b:METAL});
        p.box(0.05,0.1,0.22,edge*0.057,0.114,-0.37,0x299bc0,{b:METAL,rz:-edge*0.58});
      }
      p.cyl(0.022,0.022,0.99,0,0.087,-0.01,C.steel,{b:METAL,rx:PI/2,seg:6});
      p.cyl(0,0.106,0.26,0,0.087,0.589,0x71faff,{b:GLOW,g:1.3,rx:PI/2,seg:4});
      p.cyl(0.076,0.048,0.077,0,0.087,0.429,C.gold,{b:METAL,rx:PI/2,seg:6});
    });
  });
}

/** tall war banner on a pole with skull finial, centred */
export function rallyFlagGeo(): PropGeo {
  return once('rallyFlag', 105, (p) => {
    // rubble cairn base
    p.lathe([0.3, 0, 0.3, 0.06, 0.2, 0.16, 0.1, 0.22, 0, 0.22], 0, 0, 0, C.stoneD, { seg: 7 });
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      p.box(p.r(0.12, 0.2), p.r(0.08, 0.14), p.r(0.12, 0.18), Math.cos(a) * 0.24, 0.06, Math.sin(a) * 0.24, p.pick([C.stone, C.stoneD, C.stoneL] as const), { ry: p.r(TAU), rz: p.r(-0.3, 0.3), bev: 0.025 });
    }
    const H = 2.55;
    p.cyl(0.026, 0.034, H, 0, H / 2, 0, C.woodD, { seg: 7 });
    for (const yy of [0.5, 1.2, 2.0]) p.torus(0.034, 0.01, 0, yy, 0, C.iron, { b: METAL, rx: PI / 2, seg: 7, tseg: 3 });
    // skull finial on a spearhead with horns
    p.cyl(0, 0.04, 0.26, 0, H + 0.3, 0, C.steel, { b: METAL, seg: 4, sz: 0.35 });
    skull(p, 0, H - 0.02, 0.0, 0, 1.5);
    for (const sx of [-1, 1]) p.tube([[sx * 0.09, H + 0.1, 0], [sx * 0.2, H + 0.14, 0], [sx * 0.24, H + 0.28, 0.02]], (t) => 0.028 * (1 - t * 0.9), C.bone, { seg: 5 });
    // The standard carries a gilded winged crest and two hanging signal lamps.
    for (const side of [-1, 1]) {
      for (let i=0; i<4; i++) {
        p.extrude([0,0,side*0.084,-0.04,side*(0.44-0.05*i),0.095,side*(0.54-0.06*i),0.22,
          side*0.19,0.09],0.032,side*0.097,H-0.036-i*0.061,-0.041,
          i%2 ? C.bronze : C.gold,{b:METAL});
      }
      const x=side*0.734;
      p.tube([[side*0.58,H-0.27,-0.064],[x,H-0.27,-0.064],[x,H-0.5,-0.064]],0.018,C.gold,{b:METAL,seg:5});
      p.lathe([0,-0.22,0.095,-0.09,0.08,0.087,0,0.17],x,H-0.65,-0.064,0xff5725,{b:GLOW,g:1.6,seg:5});
      for (const y of [H-0.75,H-0.56]) p.cyl(0.105,0.097,0.043,x,y,-0.064,C.bronze,{b:METAL,seg:6});
      for (const dx of [-0.05,0.05]) p.box(0.018,0.18,0.02,x+dx,H-0.65,0.008,C.ironD,{b:METAL});
    }
    // Secondary swallowtails hang behind the main standard, clear of the pole.
    p.cyl(0.025,0.025,1.36,0,H-0.27,-0.065,C.bronze,{b:METAL,rz:PI/2});
    for (const side of [-1,1]) {
      const x = 0.522*side;
      p.cloth(0.242,1.73,12,22,x,H-0.28,-0.064,0x213451,{
        dag:0.14,teeth:1,wave:(u,v)=>0.042*Math.sin(5*v+3*u+side)*v,
        colFn:(u,v)=>u<0.1||u>0.9||v<0.04||v>0.93 ? 0xf4bf58 :
          Math.abs(u-0.5)+Math.abs(v-0.31)*4<0.34 ? 0xe9b662 : undefined,
      });
      chain(p,[0,H-0.04,0],[side*0.656,H-0.27,-0.06],0.19,C.goldD,0.058);
      p.sph(0.052,side*0.66,H-0.27,-0.065,C.gold,{b:METAL,seg:7});
      p.cyl(0,0.06,0.23,side*0.66,H-0.15,-0.065,C.steel,{b:METAL,seg:4});
    }
    p.lathe([0.27,0.11,0.25,0.17,0.14,0.23,0.1,0.4,0.05,0.44],0,0,0,C.bronze,{b:METAL,seg:8});
    for (const y of [0.27,0.38,0.49,0.6]) p.torus(y>0.4 ? 0.04 : 0.105,0.015,0,y,0,C.gold,{rx:PI/2,b:METAL});
    // banner
    p.at(0, 0, 0.045, 0, () => {
      p.cyl(0.018, 0.018, 0.84, 0, H - 0.22, 0, C.woodD, { rz: PI / 2, seg: 6 });
      for (const sx of [-1, 1]) p.cyl(0, 0.03, 0.09, sx * 0.46, H - 0.22, 0, C.gold, { b: METAL, seg: 5, rz: sx * -PI / 2 });
      p.cloth(0.74, 1.35, 30, 40, 0, H - 0.23, 0.02, 0x8a1418, {
        wave: (u, v) => Math.sin(u * 6.5 + v * 3) * 0.045 * v + Math.sin(v * 7 + 1) * 0.015,
        dag: 0.22, teeth: 3, j: 0.03,
        colFn: (u, v) => {
          if (Math.abs(u - 0.5) > 0.45 && Math.floor(v * 36) % 2) return 0xffd474;
          if (Math.abs(Math.abs(u - 0.5) - 0.37) < 0.018) return 0xb07e38;
          if (u < 0.09 || u > 0.91 || v < 0.05) return 0xc89a2c;
          if (v > 0.74 && v < 0.79) return 0xc89a2c;
          // original sigil: horned eye over a claw
          const du = (u - 0.5) / 0.24, dv = (v - 0.3) / 0.1;
          const d = du * du + dv * dv;
          if (d < 1 && d > 0.3) return 0xe6c050;
          if (d < 0.1) return 0xe6c050;
          if (clawEmblem(u, v - 0.2) && v > 0.44) return 0x1c0c0e;
          return undefined;
        },
      });
      for (const sx of [-1, 1]) {
        p.tube([[sx * 0.4, H - 0.22, 0], [sx * 0.41, H - 0.6, 0.01]], 0.008, C.gold, { seg: 3 });
        p.cyl(0.02, 0.006, 0.1, sx * 0.41, H - 0.65, 0.01, C.gold, { seg: 5 });
      }
    });
    // Two rope-tension marching drums and crossed sticks below the pennants.
    for (const side of [-1,1]) p.at(side*0.382,0,0.308,side*0.28,() => {
      p.cyl(0.244,0.215,0.398,0,0.222,0,0x8b2331,{seg:12});
      for (const h of [0.052,0.408]) p.cyl(0.256,0.255,0.047,0,h,0,C.gold,{b:METAL,seg:12});
      p.cyl(0.226,0.226,0.021,0,0.44,0,C.linen,{seg:12});
      for (let i=0;i<8;i++) {
        const a=i*PI/4;
        p.tube([[Math.cos(a)*0.25,0.407,Math.sin(a)*0.25],
          [Math.cos(a+PI/8)*0.238,0.066,Math.sin(a+PI/8)*0.238],
          [Math.cos(a+PI/4)*0.25,0.407,Math.sin(a+PI/4)*0.25]],0.012,C.linen,{seg:4});
      }
      for (const j of [-1,1]) {
        p.tube([[-0.16*j,0.485+j*0.017,-0.156],[0.153*j,0.485+j*0.017,0.15]],0.017,C.woodD,{seg:6});
        p.sph(0.033,0.154*j,0.485+j*0.017,0.153,C.bronze,{b:METAL,seg:6,tseg:4});
      }
    });
  });
}

/** bridge deck filling the tile, top at y = 0.12, low posts on the ±X edges */
export function bridgeGeo(stone: boolean): PropGeo {
  return once(stone ? 'bridgeStone' : 'bridgeWood', stone ? 107 : 106, (p) => {
    p.aoOn = false;
    const TOP = 0.12;
    if (!stone) {
      // stringers + cross planks
      for (const sx of [-0.8, 0, 0.8]) p.box(0.16, 0.16, 2.0, sx, -0.06, 0, C.woodD, { bev: 0.02 });
      const n = 10;
      for (let i = 0; i < n; i++) {
        const d = 2.0 / n;
        const th = 0.07;
        p.box(2.0 - p.r(0.0, 0.05), th, d - 0.012, p.r(-0.015, 0.015), TOP - th / 2, -1 + (i + 0.5) * d, p.pick([C.wood, C.woodL, 0x7a5632, C.woodR] as const), { bev: 0.012, j: 0.12, ry: p.r(-0.012, 0.012) });
        for (const sx of [-0.8, 0.8]) p.sph(0.014, sx + p.r(-0.01, 0.01), TOP, -1 + (i + 0.5) * d, C.ironD, { b: METAL, seg: 5, tseg: 3, sy: 0.6 });
      }
      for (const sx of [-1, 1]) {
        // Tie both rails to the same catenary so they meet the post lashings.
        const x = sx * 0.93;
        const sag = (z: number) => TOP + 0.19 + 0.2 * z * z;
        for (const dy of [0, 0.125]) {
          const rope: V[] = [];
          for (let i = -4; i <= 4; i++) {
            const z = i * 0.225;
            rope.push([x, sag(z) + dy, z]);
          }
          p.tube(rope, dy ? 0.023 : 0.014, dy ? C.rope : C.woodL, { seg: 5 });
        }
        for (const z of [-0.45, 0, 0.45]) {
          p.cyl(0.012, 0.016, 0.16, x, sag(z) + 0.06, z, C.rope, { seg: 5 });
          p.sph(0.03, x, sag(z) + 0.125, z, C.woodD, { seg: 5, tseg: 3 });
        }
        // Stagger lights on opposite sides at the ends of each span.
        p.lathe([0.055,0, 0.093,0.045, 0.07,0.065, 0.07,0.175, 0.1,0.185, 0,0.265],
          x, TOP + 0.5, sx * 0.9, C.ironD, { seg: 6, b: METAL });
        p.cyl(0.076,0.076,0.105,x,TOP + 0.62,sx * 0.9,0xffa23a,{ seg: 6, b: GLOW, g: 1.9 });
        // kerb beam and corner posts with rope lashings
        p.box(0.09, 0.07, 1.7, sx * 0.94, TOP + 0.03, 0, C.woodD, { bev: 0.015 });
        for (const sz of [-1, 1]) {
          p.cyl(0.055, 0.065, 0.62, sx * 0.93, TOP + 0.2, sz * 0.9, C.wood, { seg: 7, j: 0.1 });
          p.cyl(0, 0.055, 0.07, sx * 0.93, TOP + 0.545, sz * 0.9, C.woodD, { seg: 7 });
          for (let r = 0; r < 3; r++) p.torus(0.062, 0.012, sx * 0.93, TOP + 0.3 + r * 0.025, sz * 0.9, C.rope, { rx: PI / 2, seg: 7, tseg: 3 });
        }
      }
    } else {
      p.box(2.0, 0.2, 2.0, 0, -0.07, 0, C.stoneD, { bev: 0.02 });
      const n = 4;
      for (let i = 0; i < n; i++)
        for (let k = 0; k < n; k++) {
          const off = k % 2 ? 0.12 : -0.08;
          const x0 = Math.max(-0.86, -0.86 + (i * 1.72) / n + (i ? off : 0)), x1 = Math.min(0.86, -0.86 + ((i + 1) * 1.72) / n + (i < n - 1 ? off : 0));
          p.box(x1 - x0 - 0.014, 0.08, 2.0 / n - 0.014, (x0 + x1) / 2, TOP - 0.04 - p.r(0.008), -1 + (k + 0.5) * (2.0 / n), p.pick([C.stone, 0x5e5c64, C.stoneL, C.stoneD] as const), { bev: 0.016, j: 0.08 });
        }
      for (const sx of [-1, 1]) {
        const x = sx * 0.91;
        p.box(0.13,0.085,1.68,x,TOP + 0.365,0,0x364055,{ bev: 0.014 });
        p.box(0.05,0.012,1.65,x,TOP + 0.41,0,C.goldD,{ b: METAL });
        for (const z of [-0.52,0,0.52]) {
          p.lathe([0.106,0,0.106,0.12,0.062,0.18,0.066,0.28,0.103,0.34],
            x,TOP,z,C.stoneL,{ seg: 4, a0: PI / 4 });
          p.cyl(0.076,0.078,0.045,x,TOP + 0.22,z,0x2abca9,{ seg: 4, b: GLOW, g: 1.1 });
        }
        p.box(0.033,0.01,2,sx * 0.67,TOP,0,C.gold,{ b: METAL });
        // kerb stones and capped bollards
        for (let k = 0; k < 3; k++) p.box(0.13, 0.12, 0.5, sx * 0.93, TOP + 0.02, (k - 1) * 0.52, p.pick([C.stone, C.stoneD] as const), { bev: 0.025, j: 0.08 });
        for (const sz of [-1, 1]) {
          p.lathe([0.1, -0.02, 0.1, 0.4, 0.125, 0.42, 0.125, 0.47, 0.07, 0.55, 0, 0.57], sx * 0.9, TOP, sz * 0.9, C.stoneL, { seg: 4, a0: PI / 4, j: 0.05 });
          p.torus(0.1, 0.012, sx * 0.9, TOP + 0.3, sz * 0.9, C.ironD, { b: METAL, rx: PI / 2, seg: 4, tseg: 3, rz: PI / 4 });
        }
      }
    }
    if (stone) {
      p.cyl(0.39,0.415,0.032,0,TOP,0,0x152c3e,{ seg: 8 });
      p.torus(0.35,0.018,0,TOP + 0.02,0,C.gold,{ b: METAL, rx: PI / 2, seg: 8, tseg: 4 });
      for (let i = 0; i < 4; i++) p.at(0, TOP + 0.021, 0, i * PI / 2, () => {
        p.cyl(0.001,0.067,0.22,0,0,0.16,C.gold,{ b: METAL, seg: 4, rx: PI / 2 });
      });
      p.cyl(0.082,0.136,0.045,0,TOP + 0.052,0,0x36cab5,{ b: GLOW, g: 1.25, seg: 4 });
    }
    for (const side of [-1, 1]) for (const z of [-0.9, 0.9]) {
      if (stone) {
        p.torus(0.123, 0.009, 0.9 * side, TOP + 0.448, z, C.goldD,
          { b: METAL, seg: 4, tseg: 4, rx: PI / 2, rz: PI / 4 });
      } else {
        for (const y of [0.09, 0.44]) p.cyl(0.061, 0.063, 0.028, side * 0.93, TOP + y, z,
          C.ironD, { b: METAL, seg: 8 });
      }
    }
  });
}

/** flame socket position of the wall sconce (local) */
export const TORCH_FLAME_Y = 0.4;
export const TORCH_FLAME_Z = 0.34;

/** wall torch mounted on a wall face at local z = 0 (origin = centre of the wall plate), pointing toward +Z */
export function torchSconceGeo(): PropGeo {
  return once('sconce', 108, (p) => {
    p.aoOn = false;
    // wall plate with rivets
    p.extrude([-0.07, -0.2, 0.07, -0.2, 0.09, 0.1, 0, 0.2, -0.09, 0.1], 0.02, 0, 0, 0.01, C.ironD, { b: METAL });
    for (const [x, y] of [[0, 0.13], [-0.045, -0.15], [0.045, -0.15]]) p.sph(0.014, x, y, 0.024, C.steel, { b: METAL, seg: 5, tseg: 3 });
    // Twin copper wings and a pendant set into the wall plate.
    for (const side of [-1,1]) {
      const x = 0.125 * side;
      p.tube([[0,-0.19,0.04],[x,-0.08,0.04],[x * 1.22,0.1,0.04],[0,0.245,0.04]],
        0.019,C.goldD,{ b: METAL, seg: 5 });
      for (let k = 0; k < 3; k++) p.cyl(0.002,0.038,0.22,x * (1 + k * 0.33),0.17 - k * 0.05,0.045,
        k % 2 ? C.gold : 0x9f5124,{ b: METAL, seg: 4, rz: -side * 0.42 });
    }
    p.lathe([0,-0.36,0.046,-0.25,0,-0.18],0,0,0.045,0xeb4719,{ b: GLOW, g: 1.35, seg: 5 });
    // scrolled bracket arm
    p.tube([[0, -0.12, 0.02], [0, -0.16, 0.14], [0, -0.1, 0.24], [0, 0.0, 0.265]], 0.016, C.iron, { b: METAL, seg: 5 });
    p.tube([[0, 0.06, 0.02], [0, 0.05, 0.14], [0, 0.03, 0.22]], 0.013, C.iron, { b: METAL, seg: 5 });
    // shaft leans out to the socket
    const fy = TORCH_FLAME_Y, fz = TORCH_FLAME_Z;
    for (let i = 0; i < 6; i++) p.at(0,fy,fz,i * PI / 3,() => {
      p.tube([[0,-0.15,0.02],[0,-0.055,0.09],[0,0.02,0.095],[0,0.09,0.12]],
        t => 0.017 * (1 - t * t),C.gold,{ b: METAL, seg: 4 });
    });
    p.torus(0.094,0.011,0,fy - 0.044,fz,C.goldD,{ b: METAL, rx: PI / 2, seg: 8, tseg: 4 });
    // A steady flame core remains visible between sparks on lower settings.
    p.tube([[0, fy - 0.01, fz], [0.014, fy + 0.09, fz], [-0.019, fy + 0.19, fz], [0.01, fy + 0.31, fz]],
      t => 0.077 * Math.pow(1 - t, 0.74), 0xff8d26, { b: GLOW, g: 3.1, seg: 7 });
    p.tube([[0, fy, fz + 0.04], [0, fy + 0.076, fz + 0.047], [0.037, fy + 0.17, fz + 0.026]],
      t => 0.048 * (1 - t), 0xffdf71, { b: GLOW, g: 3.6, seg: 5 });
    const base: V = [0, -0.14, 0.2], top: V = [0, fy - 0.1, fz - 0.03];
    p.tube([base, top], (t) => 0.022 + t * 0.012, C.wood, { seg: 6 });
    p.sph(0.026, base[0], base[1], base[2], C.woodD, { seg: 5 });
    p.torus(0.04, 0.012, 0, 0.02, 0.262, C.iron, { b: METAL, rx: PI / 2 - 0.3, seg: 7, tseg: 3 });
    // wrapped head + iron basket
    p.at(0, fy - 0.11, fz - 0.035, 0, () => {
      p.cyl(0.046, 0.036, 0.1, 0, 0.04, 0, 0x2a1e14, { seg: 7 });
      p.torus(0.058, 0.01, 0, 0.0, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
      p.torus(0.078, 0.01, 0, 0.1, 0, C.iron, { b: METAL, rx: PI / 2, seg: 8, tseg: 3 });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        const cx = Math.cos(a), cz = Math.sin(a);
        p.tube([[cx * 0.058, 0, cz * 0.058], [cx * 0.078, 0.1, cz * 0.078], [cx * 0.085, 0.15, cz * 0.085]], 0.007, C.ironD, { b: METAL, seg: 3 });
      }
      p.cyl(0.05, 0.045, 0.02, 0, 0.09, 0, 0x140e0a, { seg: 7 });
    }, 1, 0.3);
    for (const side of [-1, 1]) {
      p.tube([[side * 0.016, fy + 0.006, fz], [side * 0.069, fy + 0.073, fz - 0.008],
        [side * 0.052, fy + 0.154, fz]], t => 0.034 * (1 - t), 0xff5318, { b: GLOW, seg: 5, g: 1.75 });
    }
  });
}

/** ornate dais for the Dungeon Heart; leaves a clear sphere r=0.55 at (0,1.15,0) */
export function heartPedestalGeo(): PropGeo {
  return once('heart', 109, (p) => {
    const RED = 0xff2414;
    const obs = C.obsid;
    // stepped rings
    p.lathe([0.97, 0, 0.97, 0.1, 0.93, 0.13, 0.82, 0.13], 0, 0, 0, 0x3a3640, { seg: 16 });
    p.lathe([0.82, 0.13, 0.82, 0.22, 0.78, 0.26, 0.64, 0.26], 0, 0, 0, 0x2c2832, { seg: 16 });
    p.lathe([0.64, 0.26, 0.64, 0.36, 0.6, 0.4, 0.46, 0.4, 0.4, 0.36, 0.3, 0.3, 0, 0.27], 0, 0, 0, obs, { seg: 16, j: 0.03 });
    // rim blocks on the lowest step
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU + TAU / 32;
      p.box(0.2, 0.07, 0.12, Math.cos(a) * 0.895, 0.155, Math.sin(a) * 0.895, i % 2 ? 0x45414c : 0x34303a, { ry: -a + PI / 2, bev: 0.02, j: 0.08 });
    }
    // rune channels: concentric rings + radial spokes, glowing red
    p.ring(0.7, 0.725, 0, 0.264, 0, RED, { b: GLOW, g: 2.2, seg: 32 });
    p.ring(0.5, 0.53, 0, 0.404, 0, RED, { b: GLOW, g: 2.6, seg: 32 });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      p.box(0.11, 0.006, 0.02, Math.cos(a) * 0.76, 0.265, Math.sin(a) * 0.76, RED, { b: GLOW, g: 2.0, ry: -a, bev: 0 });
      p.at(Math.cos(a + TAU / 20) * 0.9, 0.2, Math.sin(a + TAU / 20) * 0.9, 0, () => 0);
    }
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU;
      p.at(Math.cos(a) * 0.975, 0.062, Math.sin(a) * 0.975, -a + PI / 2, () => glyph(p, 0, 0, 0, i * 3 + 1, 0.36, RED, 2.0));
    }
    // inner well glow
    p.disc(0.3, 0, 0.31, 0, RED, { b: GLOW, g: 1.2, seg: 16 });
    // claw spires
    const N = 5;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU + 0.3;
      const ca = Math.cos(a), sa = Math.sin(a);
      // knuckle base
      p.box(0.3, 0.2, 0.3, ca * 0.74, 0.3, sa * 0.74, 0x2c2832, { ry: -a, bev: 0.06, rz: 0.0 });
      p.box(0.22, 0.14, 0.22, ca * 0.76, 0.44, sa * 0.76, obs, { ry: -a + 0.4, bev: 0.05 });
      const pts: V[] = [];
      const M = 11;
      for (let k = 0; k <= M; k++) {
        const t = k / M;
        const rr = 0.76 + 0.2 * Math.sin(t * PI * 0.85) - 0.56 * Math.pow(t, 2.6);
        const yy = 0.42 + 1.62 * Math.pow(t, 0.92);
        // slight spiral twist
        const aa = a + t * 0.35;
        pts.push([Math.cos(aa) * rr, yy, Math.sin(aa) * rr]);
      }
      p.tube(pts, (t) => 0.115 * Math.pow(1 - t, 0.75) + 0.004, obs, { seg: 6, j: 0.04 });
      // ridge plates along the outer edge
      for (let k = 1; k < M - 2; k += 2) {
        const q = pts[k], t = k / M;
        const aa = a + t * 0.35;
        p.cyl(0, 0.05 * (1 - t) + 0.015, 0.14 * (1 - t) + 0.05, q[0] + Math.cos(aa) * (0.11 * (1 - t) + 0.02), q[1], q[2] + Math.sin(aa) * (0.11 * (1 - t) + 0.02), 0x34303a, { seg: 4, ry: -aa, rz: -PI / 2 + 0.5 });
      }
      // glowing vein on the inner face
      const vein: V[] = [];
      for (let k = 0; k <= M - 3; k++) {
        const q = pts[k], t = k / M;
        const aa = a + t * 0.35;
        const off = 0.115 * Math.pow(1 - t, 0.75) + 0.004;
        vein.push([q[0] - Math.cos(aa) * off, q[1] + 0.01, q[2] - Math.sin(aa) * off]);
      }
      p.tube(vein, (t) => 0.014 * (1 - t * 0.6), RED, { b: GLOW, g: 2.4, seg: 3 });
      // channel from the claw to the inner ring
      p.box(0.24, 0.006, 0.026, ca * 0.6, 0.405, sa * 0.6, RED, { b: GLOW, g: 2.4, ry: -a, bev: 0 });
    }
    // small fangs between claws
    for (let i = 0; i < N; i++) {
      const a = ((i + 0.5) / N) * TAU + 0.3;
      p.cyl(0, 0.06, 0.3, Math.cos(a) * 0.56, 0.53, Math.sin(a) * 0.56, obs, { seg: 5, ry: -a, rz: 0.35 });
      p.sph(0.03, Math.cos(a) * 0.72, 0.3, Math.sin(a) * 0.72, RED, { b: GLOW, g: 2.0, seg: 4, tseg: 2, sy: 1.6 });
    }
    // Brass chase around each obsidian step and tiny glowing slots in its blocks.
    for (const [r, y] of [[0.927, 0.129], [0.784, 0.256], [0.59, 0.403]]) {
      p.ring(r - 0.017, r, 0, y + 0.005, 0, C.goldD, { b: METAL, seg: 32 });
    }
    for (let i = 0; i < 16; i++) {
      const a = (i + 0.5) * TAU / 16;
      p.box(0.058, 0.008, 0.058, Math.cos(a) * 0.895, 0.192, Math.sin(a) * 0.895,
        C.gold, { b: METAL, ry: PI / 4 - a, bev: 0 });
      p.box(0.033, 0.01, 0.033, Math.cos(a) * 0.895, 0.196, Math.sin(a) * 0.895,
        RED, { b: GLOW, g: 1.9, ry: PI / 4 - a, bev: 0 });
    }
    // Paired meridian bands cradle the pulsing crystal inside the claws.
    for (const side of [-1,1]) {
      p.torus(0.75,0.032,0,1.4,0,C.gold,{b:METAL,rx:PI/2+side*0.46,seg:40,tseg:5});
      p.torus(0.707,0.013,0,1.4,0,0xff7529,{b:GLOW,g:2,rx:PI/2+side*0.46,seg:36,tseg:3});
    }
    for (let i=0;i<10;i++) p.at(0,0,0,i*TAU/10,() => {
      p.lathe([0,-0.19,0.092,0,0,0.19],0,0.508,0.855,C.goldD,{b:METAL,seg:4});
      p.box(0.067,0.067,0.06,0,0.51,0.924,0xff5830,{b:GLOW,g:2,rz:PI/4});
    });
    // Garnet lancets rise behind the ruby. Leave the front claws open.
    for (let i=-3;i<=3;i++) {
      const a=i*.368, h=2.48-.21*Math.abs(i);
      p.at(0,0,0,a,()=>{
        p.cyl(.061,.122,h-.58,0,(h-.58)/2+.21,-.795,0x372338,{seg:6});
        p.cyl(.112,.127,.106,0,h-.354,-.795,C.gold,{b:METAL,seg:6});
        p.lathe([0,0,.122,.21,0,.651],0,h-.31,-.795,0xa6082e,{b:METAL,seg:5});
        p.lathe([0,0,.039,.096,0,.298],0,h-.219,-.684,0xff4318,{b:GLOW,g:1.7,seg:4});
        p.box(.021,h-.922,.043,0,h*.5,-.71,0xff4414,{b:GLOW,g:1.2});
      });
    }
  });
}

/** Reusable floor spikes: slotted iron plate with a ring of blades. */
export function spikeTrapGeo(): PropGeo {
  return once('spikeTrap', 106, (p) => {
    p.lathe([0.66, 0, 0.66, 0.035, 0.58, 0.07, 0, 0.07], 0, 0, 0, C.ironD, { b: METAL, seg: 8, a0: PI / 8 });
    p.torus(0.52, 0.022, 0, 0.072, 0, C.iron, { b: METAL, rx: PI / 2, seg: 24, tseg: 4 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + PI / 8;
      p.sph(0.028, Math.cos(a) * 0.59, 0.07, Math.sin(a) * 0.59, C.steel, { b: METAL, seg: 6, tseg: 3 });
    }
    p.ring(0.472, 0.49, 0, 0.074, 0, 0xff4627, { b: GLOW, g: 1.45, seg: 32 });
    // Split armour shoes leave the red channels visible between the teeth.
    for (let i = 0; i < 8; i++) {
      const a = i * PI / 4;
      p.ring(0.615,0.77,0,0.045,0,0xff4b19,{b:GLOW,g:1.8,seg:48},a-0.32,a+0.32);
      p.at(0,0,0,a,() => {
        p.box(0.4,0.072,0.15,0,0.055,0.681,0x603c28,{b:METAL,bev:0.023});
        p.box(0.31,0.043,0.122,0,0.102,0.681,0xba7a35,{b:METAL,bev:0.012});
        p.box(0.085,0.029,0.085,0,0.133,0.681,C.ironD,{b:METAL,ry:PI/4});
        for (const x of [-0.112,0.112]) p.cyl(0.021,0.024,0.023,x,0.125,0.681,C.steel,{b:METAL,seg:6});
      });
    }
    const spike = (x: number, z: number, h: number) => {
      p.torus(0.065, 0.011, x, 0.1, z, 0xbd7c42, { b: METAL, seg: 8, tseg: 3, rx: PI / 2 });
      p.cyl(0.062, 0.07, 0.03, x, 0.085, z, 0x14100e, { seg: 8 });
      p.lathe([0.053,0,0.039,h*0.54,0.061,h*0.51,0,h],x,0.096,z,0xc7d6e8,{b:METAL,seg:5});
      p.cyl(0.043,0.056,0.044,x,0.155,z,0xff5c21,{b:GLOW,g:1.7,seg:7});
    };
    // Four hooked spring jaws on transverse axles, clear of the central spike array.
    for (let i=0; i<4; i++) p.at(0,0,0,i*PI/2,() => {
      p.cyl(0.076,0.076,0.41,0,0.172,0.686,C.ironD,{b:METAL,rz:PI/2,seg:8});
      for (const side of [-1,1]) {
        p.cyl(0.073,0.073,0.034,0.202*side,0.172,0.686,C.gold,{b:METAL,rz:PI/2,seg:8});
        p.cyl(0.039,0.039,0.038,0.212*side,0.172,0.686,0xff5924,{b:GLOW,g:1.45,rz:PI/2,seg:6});
        p.tube([[side*0.106,0.18,0.69],[side*0.106,0.3,0.745],[side*0.088,0.46,0.69],[side*0.08,0.52,0.55]],
          t=>0.078*(1-t)+0.004,C.steel,{b:METAL,seg:4});
      }
      p.box(0.106,0.073,0.094,0,0.263,0.704,0xff7526,{b:GLOW,g:1.6,rx:-0.28});
    });
    spike(0, 0, 0.63);
    for (let i = 0; i < 5; i++) spike(Math.cos((i / 5) * TAU) * 0.22, Math.sin((i / 5) * TAU) * 0.22, p.r(0.32, 0.4));
    for (let i = 0; i < 9; i++) spike(Math.cos((i / 9) * TAU + 0.3) * 0.4, Math.sin((i / 9) * TAU + 0.3) * 0.4, p.r(0.24, 0.32));
    p.ring(0.305, 0.318, 0, 0.073, 0, C.goldD, { b: METAL, seg: 32 });
    for (let i = 0; i < 8; i++) {
      const a = i * PI / 4;
      p.box(0.046, 0.009, 0.046, 0.558 * Math.cos(a), 0.075, 0.558 * Math.sin(a),
        0xff672d, { b: GLOW, g: 1.05, ry: PI / 4 - a, bev: 0 });
    }
    // Four ice reservoirs occupy the gaps between the moving spring jaws.
    for (let i=0;i<4;i++) p.at(0,0,0,PI/4+i*PI/2,() => {
      p.cyl(0.145,0.165,0.1,0,0.146,0.685,C.ironD,{b:METAL,seg:8});
      p.torus(0.129,0.021,0,0.204,0.685,C.gold,{b:METAL,rx:PI/2,seg:8,tseg:4});
      for (const j of [-1,0,1]) {
        p.lathe([0.053,0,0.065,0.16,0, j ? 0.254 : 0.408],0.07*j,0.192,j ? 0.717 : 0.634,
          j ? 0x2594ce : 0x85fcff,{b:GLOW,g:1.3,seg:5,rz:-j*0.35});
      }
      p.ring(0.82,0.858,0,0.055,0,0x61fafa,{b:GLOW,g:1.65,seg:24},PI/2-0.32,PI/2+0.32);
    });
  });
}

/** The arch heroes march through: fluted pillars, voussoir arch and a cold veil. */
export function heroGateGeo(): PropGeo {
  return once('heroGate', 107, (p) => {
    p.aoOn = false;
    p.lathe([0.95, 0, 0.95, 0.05, 0.86, 0.09, 0, 0.09], 0, 0, 0, C.stoneD, { seg: 8, a0: PI / 8 });
    for (const sx of [-1, 1]) {
      p.box(0.4, 0.22, 0.46, sx * 0.72, 0.2, 0, C.stoneD, { bev: 0.04 });
      p.cyl(0.14, 0.16, 1.35, sx * 0.72, 0.98, 0, C.stoneL, { seg: 10 });
      for (const y of [0.42, 1.0, 1.56]) p.torus(0.165, 0.028, sx * 0.72, y, 0, 0xb08838, { b: METAL, rx: PI / 2, seg: 14, tseg: 4 });
      p.box(0.36, 0.14, 0.42, sx * 0.72, 1.73, 0, C.stone, { bev: 0.03 });
      p.sph(0.09, sx * 0.72, 1.92, 0, 0xcfe0ff, { b: GLOW, seg: 10, tseg: 7 });
    }
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * PI;
      p.box(0.27, 0.22, i === 4 ? 0.46 : 0.36, Math.cos(a) * 0.72, 1.8 + Math.sin(a) * 0.55, 0, i % 2 ? C.stone : C.stoneL, { rz: a - PI / 2, bev: 0.035 });
    }
    p.sph(0.1, 0, 2.42, 0.2, 0xffd870, { b: GLOW, seg: 10, tseg: 7 });
    // Sapphire inlay behind the arch stones and a sunburst over the keystone.
    for (const side of [-1, 1]) {
      p.box(0.036, 1.25, 0.06, 0.56 * side, 0.984, 0, 0x68cfff, { b: GLOW, g: 1.9 });
      for (let i = 0; i < 5; i++) p.cyl(0, 0.056, 0.34 - i * 0.036, side * (0.12 + 0.062 * i),
        2.51 - 0.022 * i, 0.12, 0xeab667, { b: METAL, seg: 5, rz: -side * (0.29 + 0.22 * i) });
    }
    p.torus(0.155, 0.021, 0, 2.42, 0.203, 0xffd069, { b: METAL, seg: 24, tseg: 5 });
    // Elliptical filaments wind into a suspended crystal. Keep the view through the gate open.
    for (let j = 0; j < 3; j++) {
      const ribbon: V[] = [];
      for (let k = 0; k <= 40; k++) {
        const t = k/40, a = j*TAU/3 + t*TAU*1.16, r = 1-0.91*t;
        ribbon.push([0.52*r*Math.cos(a),1.08+0.94*r*Math.sin(a),0.085*Math.sin(2*a)+0.026*j]);
      }
      p.tube(ribbon,t=>0.004+0.014*Math.sin(PI*t),j===1 ? 0x438eff : 0x56d9ff,{b:GLOW,g:1.52,seg:4});
    }
    p.lathe([0,-0.33,0.143,0,0,0.33],0,1.08,0.02,0x316bd2,{b:METAL,seg:5});
    for (let i=0;i<5;i++) {
      const a = i*TAU/5;
      p.tube([[0,0.75,0.02],[0.143*Math.cos(a),1.08,0.02+0.143*Math.sin(a)],[0,1.41,0.02]],
        0.007,0x59ccff,{b:GLOW,g:1.4,seg:4});
    }
    p.torus(0.239,0.014,0,1.08,0.04,C.gold,{b:METAL,seg:24,sy:1.62});
    for (const side of [-1,1]) {
      for (const face of [-1,1]) {
        const arc: V[] = [];
        for (let j=0;j<=12;j++) {
          const a=j*PI/24;
          arc.push([side*0.855*Math.cos(a),1.8+0.708*Math.sin(a),face*0.16]);
        }
        p.tube(arc,0.03,C.goldD,{b:METAL,seg:6});
      }
      for (const y of [0.694,1.284]) {
        p.box(0.155,0.155,0.062,side*0.72,y,0.158,C.bronze,{b:METAL,rz:PI/4});
        p.box(0.086,0.086,0.04,side*0.72,y,0.197,0x49dcff,{b:GLOW,g:1.8,rz:PI/4});
      }
    }
    // An orrery at the threshold. Broken arcs repeat the blue of the suspended crystal.
    p.ring(0.41,0.57,0,0.095,0,0x1a2a4b,{b:METAL,seg:40});
    for (const r of [0.39,0.59]) p.torus(r,0.017,0,0.103,0,C.gold,{b:METAL,rx:PI/2,seg:32,tseg:4});
    for (let i=0; i<12; i++) {
      const a=i*TAU/12;
      p.ring(0.474,0.515,0,0.101,0,0x4bdaff,{b:GLOW,g:1.7,seg:36},a-0.19,a+0.19);
      p.box(0.07,0.035,0.07,0.493*Math.sin(a),0.108,0.493*Math.cos(a),C.gold,{b:METAL,ry:a+PI/4});
    }
    for (const side of [-1,1]) {
      const x=side*0.72;
      for (const face of [-1,1]) {
        p.cyl(0.09,0.12,0.23,x,0.345,face*0.25,C.goldD,{b:METAL,seg:6});
        p.lathe([0,-0.17,0.087,0,0,0.28],x,0.54,face*0.25,0x68dcff,{b:GLOW,g:1.38,seg:5});
      }
      for (let i=0; i<3; i++) {
        const h=0.55-i*0.129;
        p.cyl(0,0.09,h,side*(0.65+0.126*i),1.84+h/2,0,0x83dfff,{b:GLOW,g:1.33,rz:-side*(0.18+0.21*i),seg:5});
        p.cyl(0.106,0.12,0.12,side*(0.65+0.126*i),1.855,0,C.bronze,{b:METAL,seg:6});
      }
    }
    // shimmering motes standing in for the portal veil
    for (let i = 0; i < 36; i++) {
      p.sph(p.r(0.009, 0.024), p.r(-0.5, 0.5), p.r(0.16, 2.0), p.r(-0.04, 0.04), 0xb8ccff, { b: GLOW, seg: 5, tseg: 3 });
    }
    for (const side of [-1, 1]) {
      for (let j = 0; j < 10; j++) {
        const a = j * TAU / 10;
        p.cyl(0.009, 0.012, 1.105, side * 0.72 + 0.148 * Math.sin(a), 0.985,
          0.148 * Math.cos(a), C.stoneL, { seg: 5 });
      }
      for (const y of [0.49, 0.95, 1.49]) p.torus(0.155, 0.009, side * 0.72, y, 0, C.goldD,
        { b: METAL, seg: 16, tseg: 4, rx: PI / 2 });
    }
    for (let j = 1; j < 8; j++) {
      if (j === 4) continue;
      const a = j * PI / 8;
      const x = Math.cos(a) * 0.72, y = 1.8 + Math.sin(a) * 0.55;
      p.box(0.097, 0.097, 0.016, x, y, 0.18, C.goldD, { b: METAL, rz: a - PI / 4 });
      p.box(0.058, 0.058, 0.012, x, y, 0.19, 0x68cfff, { b: GLOW, rz: a - PI / 4, g: 1.3 });
    }
    // Blue cloisonné spires and hanging pennants frame the invasion arch.
    for (const s of [-1,1]) {
      p.cyl(.133,.167,.624,s*.789,2.186,-.085,0x18335d,{seg:8});
      for (let i=0;i<3;i++) p.cyl(.168,.173,.046,.789*s,1.962+.236*i,-.085,C.goldD,{b:METAL,seg:8});
      p.cyl(0,.205,.549,.789*s,2.761,-.085,0x46a9d1,{b:METAL,seg:6});
      p.sph(.047,.789*s,3.027,-.085,0x70eaff,{b:GLOW,seg:6});
      p.extrude([-.113,0,.113,0,.113,-.663,0,-.887,-.113,-.663],.045,s*.771,2.423,.093,0x2451ac);
      p.box(.128,.128,.037,.771*s,2.159,.135,C.gold,{b:METAL,rz:PI/4});
      p.box(.074,.074,.039,.771*s,2.159,.155,0x9cfbff,{b:GLOW,rz:PI/4});
    }
  });
}

/** Faceted crystals breaking out of a gem seam. */
export function gemClusterGeo(tileX: number, tileY: number): PropGeo {
  const v = hash2(tileX, tileY) % 4;
  return once('gemCluster' + v, 108 + v, (p) => {
    p.aoOn = false;
    // Faceted geode. Keep the saturated shafts distinct from emissive tips.
    for (let i = 0; i < 11; i++) {
      const a = 2.4 * i + v, d = i ? 0.23 + i * 0.044 : 0;
      const x = d * Math.cos(a), z = d * Math.sin(a);
      const r = i ? p.r(0.105,0.175) : 0.225;
      const h = i ? p.r(0.35,0.78) - d * 0.2 : 0.96;
      const violet = i % 3 === 1;
      p.cyl(r,r * 1.58,0.27,x,0.01,z,0x232244,{ seg: 5, j: 0.23, rz: -x * 0.5 });
      const tilt = { seg: 5, rz: -x * 0.82, rx: z * 0.82 };
      p.lathe([r * 0.78,0,r,h * 0.68,r * 0.77,h * 0.8,0,h],
        x,0.025,z,violet ? 0x9341d6 : 0x0ab8c8,{ ...tilt, b: METAL, j: 0.19 });
      p.lathe([r * 0.8,h * 0.79,0,h * 1.01],x,0.025,z,violet ? 0xd88aff : 0x72f5ff,
        { ...tilt, b: GLOW, g: 1.18 });
    }
  });
}

// The enamel strip follows only the outside of a room. Each workshop, etc.
// shares one cached design across all the chunks where that floor appears.
const enamel: Record<Exclude<RoomType, RoomType.None>, number> = {
  [RoomType.Treasury]: 0xffbe38, [RoomType.Lair]: 0xb478db,
  [RoomType.Hatchery]: 0x98ca42, [RoomType.Training]: 0xe36338,
  [RoomType.Library]: 0x569eff, [RoomType.Portal]: 0xc059ff,
  [RoomType.Guard]: 0x77bfff, [RoomType.Workshop]: 0xf48f42,
  [RoomType.Prison]: 0x8396af, [RoomType.Torture]: 0xc52239,
  [RoomType.Graveyard]: 0x46d7bd, [RoomType.Temple]: 0xffea9d,
  [RoomType.CombatPit]: 0xef4e26, [RoomType.Casino]: 0x31d685,
};

// Recess the architecture along the back edge so a minion in the middle
// remains visible. One complete bay per three-tile run in the preview.
function gallery(p: PB, room: RoomType, mask: number): void {
  if (room === RoomType.None || (mask & 1)) return;
  const tint = enamel[room];
  const dark = 0x222136;
  const metal = { b: METAL, seg: 6 } as const;
  const glow = { b: GLOW, g: 1.3, seg: 6 } as const;
  for (const side of [-1,1]) {
    if (mask & (side < 0 ? 8 : 2)) continue;
    const x = side * .848;
    p.cyl(.107,.15,1.35,x,.68,-.831,dark,{seg:6});
    for(const h of [.2,1.28]) p.cyl(.162,.17,.094,x,h,-.83,C.bronze,metal);
    p.lathe([0,0,.126,.155,0,.472],x,1.32,-.83,tint,glow);
    p.cyl(0,.044,.263,x,1.428,-.711,C.gold,metal);
  }
  if ((mask & 10) !== 10 && mask !== 0) return;
  // Bespoke frontages, sharing only the corner posts.
  p.at(0,0,-.82,0,()=>{
    switch(room) {
      case RoomType.Treasury:
        for (let i=-2;i<=2;i++) {
          const h=1.7-.21*Math.abs(i);
          p.box(.31,h,.22,.335*i,h/2,0,0x642731);
          p.box(.278,h-.11,.045,.335*i,h/2,.13,C.goldD,metal);
          p.box(.15,.15,.05,.335*i,h-.206,.16,tint,{...glow,rz:PI/4});
        }
        break;
      case RoomType.Lair:
        for(let i=-3;i<=3;i++){
          const a=i*.177;
          p.box(.282,.104,.76,i*.24,1.521-Math.abs(i)*.092,.224,i%2?0x682460:0x4b214a,{rz:-a});
          p.sph(.047,i*.24,1.424-Math.abs(i)*.092,.596,C.gold,metal);
        }
        for(const s of [-1,1]) p.cyl(.043,.071,1.245,.712*s,.62,.176,C.wood,{seg:6});
        break;
      case RoomType.Hatchery:
        for(const s of [-1,1]){
          p.tube([[.8*s,0,0],[.775*s,1.04,0],[.54*s,1.47,0],[0,1.73,0]],.061,0x5c4824,{seg:5});
          for(let i=0;i<4;i++) p.sph(.126,s*(.68-.17*i),1.257+i*.135,.063,i%2?0x559330:0x9cc75b,
            {sy:1.73,sz:.32,seg:6,tseg:3,rz:-s*(.37+i*.21)});
        }
        p.sph(.138,0,1.539,.089,0xffbe38,{...glow,sy:1.58,tseg:4});
        break;
      case RoomType.Training:
        for(const s of [-1,1]){
          p.tube([[s*.64,.11,0],[-s*.42,1.37,0]],.044,C.wood,{seg:6});
          p.extrude([-.082,0,.082,0,.136,.167,0,.698,-.136,.167],.06,-.4*s,1.33,0,C.steel,{...metal,rz:s*.69});
          p.box(.48,.06,.124,-.4*s,1.33,.035,C.bronze,{...metal,rz:s*.69});
        }
        p.at(0,.865,.096,0,()=>shield(p,0x96251c,.367));
        break;
      case RoomType.Library:
        for(let i=-3;i<=3;i++){
          const h=2.54-Math.abs(i)*.194;
          p.cyl(.072,.105,h,i*.236,h/2,0,i%2?C.bronze:C.goldD,metal);
          p.cyl(.068,.058,.044,i*.236,h,.001,0x49ceff,glow);
        }
        break;
      case RoomType.Portal:
        for(const s of [-1,1]) {
          p.lathe([.152,0,.103,1.67,0,2.44],s*.753,0,0,0x423556,{seg:5});
          p.tube([[s*.75,.188,.11],[s*.75,1.68,.116],[s*.75,2.27,.046]],.018,tint,glow);
          p.lathe([0,-.25,.132,0,0,.34],.425*s,1.96,.054,0xaf71ff,glow);
        }
        break;
      case RoomType.Guard:
        for (const s of [-1,1]) {
          p.cyl(.19,.227,1.6,.655*s,.8,0,0x45547a,{seg:8});
          p.cyl(0,.238,.55,.655*s,1.906,0,0x2468ae,metal);
          p.cyl(.235,.222,.103,.655*s,1.581,0,C.goldD,metal);
          p.box(.047,.357,.05,.655*s,1.21,.203,tint,glow);
        }
        p.box(1.22,.19,.19,0,1.03,0,C.stoneD);
        for(let i=-2;i<=2;i++) p.box(.132,.19,.19,i*.229,1.205,0,C.stone);
        break;
      case RoomType.Workshop:
        for(const s of [-1,1]) {
          p.tube([[s*.815,0,.01],[s*.815,1.851,0],[s*.611,2.051,0],[s*.319,2.051,0],[s*.232,1.146,0]],.088,C.bronze,metal);
          for(let i=0;i<4;i++) p.cyl(.111,.111,.065,.815*s,.692+.289*i,0,0xf76013,glow);
        }
        break;
      case RoomType.Prison:
        for(let i=-3;i<=3;i++){
          p.cyl(.037,.051,1.93,i*.25,.965,0,C.ironD,metal);
          p.cyl(0,.09,.297,i*.25,2.02,0,C.steel,metal);
        }
        p.box(1.796,.112,.155,0,1.737,0,C.steel,metal);
        break;
      case RoomType.Torture:
        for (const s of [-1,1]) {
          p.box(.18,1.89,.175,.746*s,.94,0,C.woodD);
          chain(p,[s*.755,1.821,0],[0,1.31,0],.321);
          p.cyl(0,.111,.396,.746*s,2.043,0,tint,glow);
        }
        break;
      case RoomType.Graveyard:
        for (const s of [-1,1]) {
          p.tube([[.775*s,0,0],[.775*s,1.451,0],[.611*s,1.83,0],[0,2.321,0]],.103,0x42545e,{seg:5});
          p.tube([[.74*s,.11,.105],[.74*s,1.41,.105],[.58*s,1.78,.105],[0,2.28,.105]],.017,tint,glow);
        }
        skull(p,0,1.81,.04,0,1.8);
        break;
      case RoomType.Temple:
        for(let i=-4;i<=4;i++){
          const h=1.66+.78*Math.cos(i*.37);
          p.cyl(.049,.099,h,i*.19,h/2,0,C.gold,metal);
          p.lathe([0,0,.071,.096,0,.366],i*.19,h,0,0xffed9c,glow);
        }
        break;
      case RoomType.CombatPit:
        for (const s of [-1,1]) {
          p.cyl(.032,.057,2.12,.6*s,1.06,0,C.wood,{seg:6});
          p.extrude([-.189,0,.189,0,.189,-.58,0,-.819,-.189,-.58],.029,.6*s,2.039,.043,0x842121);
          p.box(.167,.167,.037,.6*s,1.679,.069,C.gold,{...metal,rz:PI/4});
        }
        break;
      case RoomType.Casino:
        p.box(1.78,1.172,.188,0,.593,0,0x452735);
        for(let i=-1;i<=1;i++) {
          p.box(.452,.479,.417,.511*i,1.335,.032,0xfae4ac,{bev:.063,rz:i*.159});
          for(let j=-1;j<=i;j++) p.sph(.048,.511*i+.102*j,1.335+.099*j,.241,0x71162b,{sz:.23,seg:6,tseg:3});
        }
        break;
    }
  });
}


// Low stone plinths frame the entrance without closing off the path.
// The inset metalwork is part of the existing terrain batches.
function threshold(p: PB, room: RoomType, mask: number): void {
  if (room === RoomType.None) return;
  const color = enamel[room];
  const rim = { b: METAL, bev: 0 } as const;
  if (!(mask & 4)) {
    for (const side of [-1,1]) {
      if (mask & (side === -1 ? 8 : 2)) continue;
      const x = side*.829;
      p.cyl(.203,.246,.143,x,.119,.817,0x262438,{seg:8});
      p.cyl(.215,.211,.042,x,.198,.817,C.goldD,{seg:8,b:METAL});
      p.cyl(.143,.169,.228,x,.322,.817,0x423443,{seg:6});
      p.cyl(.183,.135,.092,x,.464,.817,C.bronze,{seg:6,b:METAL});
      p.lathe([0,0,.123,.113,0,.45],x,.482,.817,color,{seg:5,b:GLOW,g:1.14});
      p.box(.053,.132,.035,x,.329,.964,color,{b:GLOW,g:1.18,bev:0});
    }
  }
  // Inset a central medallion on unbroken floor. Pick up only the exposed
  // edge on boundary tiles. The dressed floor remains below the creatures.
  if (mask === 15) {
    p.ring(.736,.912,0,.017,0,0x242237,{seg:24});
    for (const r of [.75,.893]) p.ring(r,r+.016,0,.021,0,C.goldD,{seg:24,b:METAL});
    for (let i=0;i<8;i++) {
      const a = i*PI/4;
      p.box(.106,.012,.106,.822*Math.sin(a),.022,.822*Math.cos(a),color,
        {b:GLOW,g:.86,ry:a+.785,bev:0});
    }
  }
  onEdges(p,mask,(x0,x1)=>{
    // Reserve the 0.14 unit corners where two borders meet.
    const start = x0 > -1 ? -.86 : -1, end = x1 < 1 ? .86 : 1;
    const mid = (start + end) * .5, w = end - start;
    p.box(w,.052,.154,mid,.026,-.917,0x23192a,{bev:0});
    p.box(w,.016,.023,mid,.054,-.854,C.gold,rim);
    p.box(w,.016,.023,mid,.054,-.978,C.goldD,rim);
    for(const side of [-1,1]) {
      p.box(w*.34,.012,.049,mid+side*w*.255,.054,-.918,color,{b:GLOW,g:.94,bev:0});
    }
    p.box(.139,.027,.139,mid,.068,-.916,C.bronze,{...rim,ry:PI/4});
    p.box(.091,.023,.091,mid,.087,-.916,color,{b:GLOW,g:1.12,ry:PI/4,bev:0});
  });
}


/** Fractured outcrops stand proud of the height field, clustered along a seam. */
export function outcropGeo(x: number, y: number, ore: boolean): PropGeo {
  const v = hash2(x, y) % 12;
  return once((ore ? 'ore' : 'shale') + v, v + 415, (p) => {
    p.aoOn = false;
    // The thin illuminated edges follow the cut faces of the shale.
    if (ore) for (let i = 0; i < 6; i++) {
      const angle = i * 2.4 + v;
      const d = 0.14 + i * 0.11;
      p.at(d * Math.cos(angle),0,d * Math.sin(angle),angle,() => {
        const h = p.r(0.23,0.58), r = p.r(0.16,0.27);
        p.lathe([r * 1.5,-0.12,r,h * 0.65,r * 0.66,h,0,h],0,0,0,0x58423a,
          { seg: 5, j: 0.28 });
        p.tube([[0.05,0,r * 1.4],[0,h * 0.65,r],[-0.03,h,r * 0.67],[0,h + 0.01,-r * 0.54]],
          0.032,0xffb02d,{ b: GLOW, g: 1.08, seg: 4 });
        p.lathe([r,0,r * 0.84,h * 0.29,r * 0.55,h * 0.32,0,h * 0.36],
          r * 0.29,h * 0.71,0,0xffbd39,{ b: METAL, seg: 5, j: 0.23, rz: -0.26 });
      });
    }
    for (let i = 0; i < (ore ? 9 : 5); i++) {
      const dx = p.r(-0.7, 0.7), dz = Math.sin(dx * 4 + v) * 0.29 + p.r(-0.25, 0.25);
      const r = p.r(0.09, ore ? 0.25 : 0.39);
      const h = p.r(0.13, 0.42);
      p.cyl(r * 0.67, r, h + 0.28, dx, h * 0.5 - 0.28, dz,
        ore ? p.pick([0x916022, 0xdf8f25, 0xfdb540]) : p.pick([0x434355, 0x464858, 0x333645]),
        { b: ore ? METAL : MATTE, seg: 5, ry: p.r(PI), rx: p.r(-0.5, 0.5), rz: 0.36, j: 0.14 });
      if (ore && i % 2 === 0) p.cyl(0.018, r * 0.58, 0.23, dx, h - 0.14, dz, 0xffad26,
        { b: GLOW, seg: 4, g: 1.1, rz: 0.45 });
    }
  });
}
