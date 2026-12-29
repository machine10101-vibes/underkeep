/**
 * Pooled GPU particles + transient effects (lightning, projectiles).
 * Fixed-size buffers: no per-particle meshes/materials, nothing to leak, nothing to dispose.
 */
import * as THREE from 'three';

export interface EmitOpts {
  x: number;
  y: number;
  z: number;
  n?: number;
  /** Linear-ish RGB multipliers; values > 1 bloom. */
  color: THREE.ColorRepresentation;
  /** Colour at end of life (defaults to `color`). */
  colorTo?: THREE.ColorRepresentation;
  /** Brightness multiplier applied to colours (HDR). */
  boost?: number;
  speed?: number;
  /** Extra upward velocity. */
  up?: number;
  /** Positional scatter radius. */
  spread?: number;
  life?: number;
  size?: number;
  /** Size multiplier at end of life. */
  sizeTo?: number;
  gravity?: number;
  drag?: number;
  solid?: boolean;
}

const VERT = /* glsl */ `
  attribute float aSize;
  attribute vec4 aColor;
  uniform float uScale;
  varying vec4 vColor;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uScale / max(0.1, -mv.z);
  }
`;

const FRAG_GLOW = /* glsl */ `
  varying vec4 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = 1.0 - smoothstep(0.0, 0.5, d);
    // Hot centre and softer coloured halo. Keep the same particle lifetime and footprint.
    float core = 1.0 - smoothstep(0.0, 0.145, d);
    float halo = a * a * 0.82 + core * 0.18;
    vec3 hot = mix(vColor.rgb, vec3(max(vColor.r, max(vColor.g, vColor.b))), core * 0.28);
    gl_FragColor = vec4(hot * halo * vColor.a, halo * vColor.a);
  }
`;

const FRAG_SOLID = /* glsl */ `
  varying vec4 vColor;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    // chunky rotated-square chips with a lit top edge
    float d = max(abs(p.x + p.y * 0.3), abs(p.y - p.x * 0.3));
    if (d > 0.36) discard;
    float lit = 0.75 + 0.5 * (0.5 - gl_PointCoord.y);
    float edge = smoothstep(0.265, 0.36, d);
    lit *= 0.83 + step(0.0, p.y * 0.6 - p.x) * 0.22;
    lit += edge * (p.y < 0.0 ? 0.39 : -0.18);
    gl_FragColor = vec4(vColor.rgb * lit, vColor.a);
  }
`;

class Pool {
  readonly points: THREE.Points;
  private cap: number;
  private head = 0;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private c0: Float32Array;
  private c1: Float32Array;
  private s0: Float32Array;
  private s1: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private live = 0;
  readonly material: THREE.ShaderMaterial;

  constructor(cap: number, solid: boolean) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 4);
    this.size = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    this.c0 = new Float32Array(cap * 3);
    this.c1 = new Float32Array(cap * 3);
    this.s0 = new Float32Array(cap);
    this.s1 = new Float32Array(cap);
    this.grav = new Float32Array(cap);
    this.drag = new Float32Array(cap);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: VERT,
      fragmentShader: solid ? FRAG_SOLID : FRAG_GLOW,
      transparent: true,
      depthWrite: false,
      blending: solid ? THREE.NormalBlending : THREE.CustomBlending,
      toneMapped: false,
    });
    if (!solid) {
      // premultiplied additive
      this.material.blendSrc = THREE.OneFactor;
      this.material.blendDst = THREE.OneFactor;
      this.material.blendEquation = THREE.AddEquation;
    }
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = solid ? 5 : 6;
  }

  spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    life: number, size0: number, size1: number,
    c0: THREE.Color, c1: THREE.Color, boost: number,
    grav: number, drag: number
  ): void {
    const i = this.head;
    this.head = (this.head + 1) % this.cap;
    const i3 = i * 3;
    this.pos[i3] = x;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.s0[i] = size0;
    this.s1[i] = size1;
    this.c0[i3] = c0.r * boost;
    this.c0[i3 + 1] = c0.g * boost;
    this.c0[i3 + 2] = c0.b * boost;
    this.c1[i3] = c1.r * boost;
    this.c1[i3 + 1] = c1.g * boost;
    this.c1[i3 + 2] = c1.b * boost;
    this.grav[i] = grav;
    this.drag[i] = drag;
  }

  update(dt: number): void {
    let live = 0;
    const { pos, vel, life, maxLife, col, size } = this;
    for (let i = 0; i < this.cap; i++) {
      if (life[i] <= 0) {
        if (size[i] !== 0) size[i] = 0;
        continue;
      }
      life[i] -= dt;
      if (life[i] <= 0) {
        size[i] = 0;
        continue;
      }
      live++;
      const i3 = i * 3;
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      vel[i3] *= dr;
      vel[i3 + 1] = vel[i3 + 1] * dr - this.grav[i] * dt;
      vel[i3 + 2] *= dr;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      if (this.grav[i] > 2 && pos[i3 + 1] < 0.04) {
        // debris settles on the floor
        pos[i3 + 1] = 0.04;
        vel[i3] *= 0.5;
        vel[i3 + 1] *= -0.3;
        vel[i3 + 2] *= 0.5;
      }
      const t = 1 - life[i] / maxLife[i];
      const i4 = i * 4;
      col[i4] = this.c0[i3] + (this.c1[i3] - this.c0[i3]) * t;
      col[i4 + 1] = this.c0[i3 + 1] + (this.c1[i3 + 1] - this.c0[i3 + 1]) * t;
      col[i4 + 2] = this.c0[i3 + 2] + (this.c1[i3 + 2] - this.c0[i3 + 2]) * t;
      // quick fade-in, eased fade-out
      col[i4 + 3] = Math.min(1, t * 12) * (1 - t * t);
      size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
    }
    this.live = live;
    const g = this.points.geometry;
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    this.points.visible = live > 0;
  }

  get liveCount(): number {
    return this.live;
  }
}

interface Bolt {
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  age: number;
  life: number;
  regen: number;
}

interface Shot {
  pos: THREE.Vector3;
  to: THREE.Vector3;
  speed: number;
  color: THREE.Color;
  arc: number;
  total: number;
  done: number;
  from: THREE.Vector3;
}

export class FxSystem {
  readonly group = new THREE.Group();
  private glow: Pool;
  private solid: Pool;
  private c0 = new THREE.Color();
  private c1 = new THREE.Color();
  private bolts: Bolt[] = [];
  private shots: Shot[] = [];
  private boltMat: THREE.MeshBasicMaterial;
  readonly flash: THREE.PointLight;
  private flashLife = 0;

  constructor(lowSpec: boolean) {
    this.glow = new Pool(lowSpec ? 2200 : 5000, false);
    this.solid = new Pool(lowSpec ? 400 : 900, true);
    this.group.add(this.solid.points, this.glow.points);
    this.boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 4.4, 7.0), toneMapped: false });
    this.flash = new THREE.PointLight(0xa8c8ff, 0, 22, 1.6);
    this.flash.castShadow = false;
    this.group.add(this.flash);
  }

  /** Projection scale so particle sizes are in world units. */
  setViewport(heightPx: number, fovDeg: number): void {
    const s = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
    this.glow.material.uniforms.uScale.value = s;
    this.solid.material.uniforms.uScale.value = s;
  }

  emit(o: EmitOpts): void {
    const n = o.n ?? 1;
    const pool = o.solid ? this.solid : this.glow;
    this.c0.set(o.color);
    this.c1.set(o.colorTo ?? o.color);
    const speed = o.speed ?? 1;
    const spread = o.spread ?? 0;
    const life = o.life ?? 0.6;
    const size = o.size ?? 0.2;
    const sizeTo = size * (o.sizeTo ?? 0.3);
    for (let i = 0; i < n; i++) {
      // random direction on a sphere
      const u = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      const sp = speed * (0.35 + Math.random() * 0.65);
      const sr = spread * Math.sqrt(Math.random());
      const sa = Math.random() * Math.PI * 2;
      pool.spawn(
        o.x + Math.cos(sa) * sr,
        o.y + (Math.random() - 0.5) * spread * 0.5,
        o.z + Math.sin(sa) * sr,
        r * Math.cos(a) * sp,
        u * sp + (o.up ?? 0) * (0.6 + Math.random() * 0.4),
        r * Math.sin(a) * sp,
        life * (0.6 + Math.random() * 0.4),
        size * (0.7 + Math.random() * 0.6),
        sizeTo,
        this.c0,
        this.c1,
        o.boost ?? 1,
        o.gravity ?? 0,
        o.drag ?? 0
      );
    }
  }

  /** One frame of torch flame at a point (call every frame; rate-scaled by dt). */
  flame(x: number, y: number, z: number, dt: number, scale = 1): void {
    const n = dt * 46;
    let count = Math.floor(n);
    if (Math.random() < n - count) count++;
    for (let i = 0; i < count; i++) {
      this.c0.setRGB(3.4, 1.7, 0.42);
      this.c1.setRGB(1.2, 0.12, 0.02);
      this.glow.spawn(
        x + (Math.random() - 0.5) * 0.07 * scale,
        y + Math.random() * 0.05,
        z + (Math.random() - 0.5) * 0.07 * scale,
        (Math.random() - 0.5) * 0.18,
        (0.75 + Math.random() * 0.65) * scale,
        (Math.random() - 0.5) * 0.18,
        0.34 + Math.random() * 0.26,
        0.34 * scale,
        0.05 * scale,
        this.c0,
        this.c1,
        1,
        -0.4,
        0.6
      );
    }
    if (Math.random() < dt * 1.6) {
      // stray ember
      this.c0.setRGB(4, 1.6, 0.3);
      this.c1.setRGB(1.5, 0.2, 0.02);
      this.glow.spawn(
        x, y + 0.2, z,
        (Math.random() - 0.5) * 0.5, 0.9 + Math.random() * 0.8, (Math.random() - 0.5) * 0.5,
        1.2 + Math.random() * 0.8, 0.06, 0.02, this.c0, this.c1, 1, -0.2, 0.4
      );
    }
  }

  private makeBoltGeo(from: THREE.Vector3, to: THREE.Vector3): THREE.BufferGeometry {
    const pts: THREE.Vector3[] = [];
    const segs = 9;
    const len = from.distanceTo(to);
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = from.clone().lerp(to, t);
      if (i > 0 && i < segs) {
        const j = len * 0.07;
        p.x += (Math.random() - 0.5) * j * 2;
        p.y += (Math.random() - 0.5) * j;
        p.z += (Math.random() - 0.5) * j * 2;
      }
      pts.push(p);
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.1);
    return new THREE.TubeGeometry(curve, 36, 0.055, 5, false);
  }

  lightning(from: THREE.Vector3, to: THREE.Vector3): void {
    const mesh = new THREE.Mesh(this.makeBoltGeo(from, to), this.boltMat);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.bolts.push({ mesh, from: from.clone(), to: to.clone(), age: 0, life: 0.38, regen: 0 });
    this.flash.position.copy(to).setY(to.y + 1.2);
    this.flash.intensity = 260;
    this.flashLife = 0.38;
    this.emit({ x: to.x, y: to.y, z: to.z, n: 46, color: 0x9ccaff, colorTo: 0x3050ff, boost: 4, speed: 5.5, up: 2, life: 0.55, size: 0.16, gravity: 7, drag: 1.5 });
    this.emit({ x: to.x, y: to.y + 0.2, z: to.z, n: 5, color: 0xcfe4ff, boost: 3, speed: 0.4, life: 0.3, size: 2.2, sizeTo: 1.6 });
    this.emit({ x: to.x, y: to.y, z: to.z, n: 10, color: 0x40404a, speed: 1.2, up: 1.4, life: 1.1, size: 0.5, sizeTo: 2.2, solid: false, boost: 0.25, drag: 1 });
  }

  /** A tapered ribbon of pooled sparks across the target, normal to the swing. */
  slash(from: THREE.Vector3, to: THREE.Vector3, color: number, power: number): void {
    const yaw = Math.atan2(to.x - from.x, to.z - from.z);
    this.c0.setHex(color).multiplyScalar(2.5);
    this.c1.setHex(color).multiplyScalar(0.3);
    for (let i = 0; i < 22; i++) {
      const t = i / 21, a = yaw + (t - 0.5) * 2.2;
      const r = 0.71 * power, k = Math.sin(t * Math.PI);
      const x = to.x + Math.sin(a) * r - Math.sin(yaw) * (r + 0.14);
      const z = to.z + Math.cos(a) * r - Math.cos(yaw) * (r + 0.14);
      this.glow.spawn(x, to.y + (0.5 - t) * 0.86, z, 0, -0.5, 0,
        0.11 + t * 0.12, (0.06 + k * 0.18) * power, 0.04, this.c0, this.c1, 1.65, 1, 1);
      if (i % 4 === 2) {
        this.glow.spawn(x, to.y + (0.5 - t) * 0.86, z, Math.cos(a) * 1.2, 0.6 + k, -Math.sin(a) * 1.2,
          0.21 + k * 0.12, 0.074 * power, 0.01, this.c0, this.c1, 1.4, 6, 1);
      }
    }
  }

  /** Glowing bolt/arrow that flies from → to, leaving a short trail. */
  projectile(from: THREE.Vector3, to: THREE.Vector3, color: THREE.ColorRepresentation, speed = 16, arc = 0.6): void {
    if (this.shots.length > 40) return;
    const total = Math.max(0.05, from.distanceTo(to) / speed);
    this.shots.push({
      pos: from.clone(),
      from: from.clone(),
      to: to.clone(),
      speed,
      color: new THREE.Color(color),
      arc,
      total,
      done: 0,
    });
  }

  update(dt: number): void {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      const lastT = s.done / s.total;
      s.done += dt;
      const t = Math.min(1, s.done / s.total);
      s.pos.copy(s.from).lerp(s.to, t);
      s.pos.y += Math.sin(t * Math.PI) * s.arc;
      this.c0.copy(s.color);
      this.c1.copy(s.color).multiplyScalar(0.3);
      // Fill the swept segment even on a low frame rate display.
      const count = Math.min(24, Math.ceil((t - lastT) * s.from.distanceTo(s.to) * 9));
      for (let j = 1; j <= count; j++) {
        const u = lastT + (t - lastT) * j / count;
        this.glow.spawn(THREE.MathUtils.lerp(s.from.x, s.to.x, u),
          THREE.MathUtils.lerp(s.from.y, s.to.y, u) + Math.sin(u * Math.PI) * s.arc,
          THREE.MathUtils.lerp(s.from.z, s.to.z, u), 0, 0, 0,
          0.11, 0.17, 0.025, this.c0, this.c1, 2.4, 0, 0);
      }
      this.glow.spawn(s.pos.x, s.pos.y, s.pos.z, 0, 0, 0, 0.05, 0.34, 0.2, this.c0, this.c0, 4.5, 0, 0);
      if (t >= 1) {
        this.emit({ x: s.to.x, y: s.to.y, z: s.to.z, n: 10, color: s.color, boost: 3, speed: 2.4, life: 0.3, size: 0.12, gravity: 5 });
        this.shots.splice(i, 1);
      }
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.age += dt;
      b.regen += dt;
      if (b.age >= b.life) {
        b.mesh.geometry.dispose();
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
        continue;
      }
      if (b.regen > 0.06) {
        b.regen = 0;
        b.mesh.geometry.dispose();
        b.mesh.geometry = this.makeBoltGeo(b.from, b.to);
      }
      b.mesh.visible = Math.random() > 0.12;
    }
    if (this.flashLife > 0) {
      this.flashLife -= dt;
      this.flash.intensity = Math.max(0, this.flashLife / 0.38) * 260 * (0.6 + Math.random() * 0.4);
    } else if (this.flash.intensity !== 0) {
      this.flash.intensity = 0;
    }
    this.glow.update(dt);
    this.solid.update(dt);
  }
}
