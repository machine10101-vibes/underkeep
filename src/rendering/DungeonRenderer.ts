import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Grid } from '../game/Grid';
import { CreatureKind, DoorState, MarkType, RoomType, TILE_SIZE, Tile, TileKind, TrapType } from '../game/types';
import { CreatureRig } from './creatureRigs';
import { detailItem, makeHealthFlower, makeKeeperHand } from './meshes';
import { FxSystem } from './fx';
import { configurePbr, surface, surfaceMaterial } from './pbr';
import { DOOR_HALF_WIDTH, PropGeo, SENTRY_HEAD_Y, doorLeafGeo, sentryHeadGeo } from './props';
import {
  ALL_BUCKETS,
  BucketName,
  CHUNK,
  ChunkFeatures,
  DEPTH_REACH,
  LIQUID_Y,
  TerrainMesher,
  WALL_H,
  tileSignature,
  tileTopHeight,
} from './terrain';

export type Quality = 'high' | 'medium' | 'low';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignette: { value: 0.42 },
    uTime: { value: 0 },
    uDanger: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uTime;
    uniform float uDanger;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // gentle filmic S-curve + split toning (cool shadows, warm highlights)
      vec3 col = c.rgb;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, 1.12);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
      col *= mix(vec3(0.94, 1.02, 1.11), vec3(1.05, 1.0, 0.94), smoothstep(0.0, 0.7, luma));
      vec2 q = vUv - 0.5;
      float v = 1.0 - smoothstep(0.25, 0.85, length(q * vec2(1.0, 0.85)));
      col *= mix(1.0, v, uVignette);
      // heart-in-danger pulse at the screen edge
      col += vec3(0.55, 0.02, 0.02) * (1.0 - v) * uDanger * (0.6 + 0.4 * sin(uTime * 6.0));
      // dither to hide banding in the dark gradients
      col += (hash(vUv * 1024.0 + uTime) - 0.5) / 255.0;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

const NOISE_GLSL = /* glsl */ `
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float a = 0.5; float s = 0.0;
    for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
    return s;
  }
`;

interface ChunkRec {
  meshes: THREE.Mesh[];
  features: ChunkFeatures;
}

interface DoorRec {
  group: THREE.Group;
  left: THREE.Group;
  right: THREE.Group;
  wx: number;
  wz: number;
  open: boolean;
  angle: number;
}

interface SentryRec {
  head: THREE.Group;
  wx: number;
  wz: number;
  aim: number;
  aimT: number;
  phase: number;
}

interface LightCand {
  key: string;
  x: number;
  y: number;
  z: number;
  color: number;
  power: number;
}

interface PoolLight {
  light: THREE.PointLight;
  cand: LightCand | null;
  k: number;
  seed: number;
}

const strikeColors: Partial<Record<CreatureKind, number>> = {
  [CreatureKind.Emberling]: 0xff6b18, [CreatureKind.Ashreaver]: 0xff3820,
  [CreatureKind.Ironhide]: 0x95ccff, [CreatureKind.Skitterwing]: 0x40ffd9,
  [CreatureKind.Thornwitch]: 0xf4449b, [CreatureKind.Nightleech]: 0xd32255,
  [CreatureKind.HeroKnight]: 0xc0ebff, [CreatureKind.Forgebrute]: 0xff9924,
  [CreatureKind.Bonewretch]: 0x82ead1, [CreatureKind.Rattlekin]: 0xbbea53,
};

export class DungeonRenderer {
  private selectRing!: THREE.Mesh;
  private keeperHand!: THREE.Group;
  private heartWardRing: THREE.Mesh | null = null;
  private goldHoard = new THREE.Group();
  private shake = 0;
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly fx: FxSystem;
  private composer!: EffectComposer;
  private bloomPass!: UnrealBloomPass;
  private gradePass!: ShaderPass;
  private terrainGroup = new THREE.Group();
  private dynGroup = new THREE.Group();
  private entityGroup = new THREE.Group();
  private clock = 0;
  contextLost = false;
  private useComposer = true;
  private renderFails = 0;
  onContextLost: (() => void) | null = null;
  onContextRestored: (() => void) | null = null;

  quality: Quality;
  private qualityLocked = false;
  private frameAvg = 16;
  private slowTime = 0;
  private pixelRatio = 1;

  private mesher = new TerrainMesher();
  private grid: Grid | null = null;
  private chunks = new Map<number, ChunkRec>();
  private sigs: Int32Array = new Int32Array(0);
  private heights: Float32Array = new Float32Array(0);
  private dirty = new Set<number>();
  private mats: Record<BucketName, THREE.Material>;
  private lavaMat: THREE.ShaderMaterial;
  private fogMat!: THREE.ShaderMaterial;
  private waterNormal: THREE.Texture;
  private waterTime = { value: 0 };
  onQualityChange?: (quality: Quality) => void;

  // aggregated features
  private torches: Array<{ x: number; y: number; z: number }> = [];
  private goldSpots: Array<{ wx: number; wz: number; h: number }> = [];
  private lavaSpots: Array<{ wx: number; wz: number }> = [];
  private portalSpots: Array<{ wx: number; wz: number }> = [];
  private doors = new Map<string, DoorRec>();
  private sentries = new Map<string, SentryRec>();
  private actors: Array<{ x: number; z: number }> = [];
  private lightCands: LightCand[] = [];
  private lightPool: PoolLight[] = [];
  private lightAcc = 1;

  private heart: THREE.Group;
  private heartCore: THREE.Mesh;
  private heartLight: THREE.PointLight;
  private heartHealth = 1;
  private portalMesh: THREE.InstancedMesh;
  private portalMat: THREE.ShaderMaterial;
  private dirLight: THREE.DirectionalLight;
  private handLight: THREE.PointLight;
  private focus = new THREE.Vector3();

  private markMesh: THREE.InstancedMesh;
  private markMat: THREE.MeshBasicMaterial;
  private previewMesh!: THREE.InstancedMesh;
  private previewMat!: THREE.MeshBasicMaterial;
  private rangeRing!: THREE.Mesh;
  private pings: Array<{ mesh: THREE.Mesh; t: number; life: number; size: number }> = [];
  private cursor: THREE.Mesh;
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private raycaster = new THREE.Raycaster();

  constructor(canvas: HTMLCanvasElement) {
    const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
    const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
    const qParam = params.get('q');
    if (qParam === 'high' || qParam === 'medium' || qParam === 'low') {
      this.quality = qParam;
      this.qualityLocked = true;
    } else {
      this.quality = coarse ? 'medium' : 'high';
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07060a);
    this.scene.fog = new THREE.FogExp2(0x101222, 0.0105);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.3, 260);
    this.camera.layers.enable(1); // health flowers, hidden during the briefing
    this.camera.position.set(0, 32, 24);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // MSAA happens on the composer target
      powerPreference: 'high-performance',
      alpha: false,
      failIfMajorPerformanceCaveat: false,
    });
    this.renderer.setClearColor(0x07060a, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    configurePbr(this.quality === 'high' ? 512 : 256, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));

    // Image-based fill so metals (gold, armour, iron) have something to reflect
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.31;
      pmrem.dispose();
    } catch (err) {
      console.warn('[underkeep] environment map unavailable', err);
    }

    // --- lights: cool, dim overhead "keeper sight" + warm practicals (torches, lava, heart)
    this.scene.add(new THREE.AmbientLight(0x8a86a8, 0.22));
    const hemi = new THREE.HemisphereLight(0x9bc6ff, 0x643953, 0.68);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xc4d6ff, 1.55);
    dir.castShadow = true;
    dir.shadow.bias = -0.0004;
    dir.shadow.normalBias = 0.05;
    dir.shadow.radius = 3;
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 140;
    this.scene.add(dir);
    this.scene.add(dir.target);
    this.dirLight = dir;

    this.handLight = new THREE.PointLight(0xffd9a0, 0, 9, 1.8);
    this.scene.add(this.handLight);

    const nLights = this.quality === 'high' ? 8 : this.quality === 'medium' ? 5 : 3;
    for (let i = 0; i < nLights; i++) {
      const light = new THREE.PointLight(0xffb070, 0, 13, 1.7);
      this.scene.add(light);
      this.lightPool.push({ light, cand: null, k: 0, seed: Math.random() * 100 });
    }

    // --- materials
    const gold = surfaceMaterial('gold', { emissive: 0xffb030, emissiveIntensity: 0.5, envMapIntensity: 1.6 });
    // Unexplored ground: slow dark mist instead of a flat black lid
    const fog = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vW;
        ${NOISE_GLSL}
        void main() {
          vec2 p = vW.xz * 0.2;
          float t = uTime * 0.03;
          float swirl = fbm(p * 1.6 - vec2(t * 0.8, t));
          float n = fbm(p + vec2(t, -t * 0.7) + swirl * 0.9);
          float wisp = smoothstep(0.38, 0.78, n);
          vec3 col = mix(vec3(0.008, 0.007, 0.013), vec3(0.034, 0.029, 0.058), wisp);
          col += vec3(0.022, 0.016, 0.04) * smoothstep(0.7, 0.95, n) * (0.6 + 0.4 * sin(uTime * 0.6 + vW.x * 0.3));
          // the lid's sides sink into black
          col *= 0.18 + 0.82 * smoothstep(0.2, 2.4, vW.y);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      toneMapped: false,
    });
    this.fogMat = fog;
    this.lavaMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vW;
        ${NOISE_GLSL}
        void main() {
          vec2 p = vW.xz * 0.42;
          float t = uTime * 0.06;
          vec2 flow = vec2(fbm(p + vec2(t, -t * 0.6)), fbm(p + vec2(-t * 0.7, t) + 5.2));
          float n = fbm(p * 1.7 + flow * 1.6 + vec2(0.0, t * 0.5));
          float crust = smoothstep(0.34, 0.54, n);
          float veins = 1.0 - smoothstep(0.0, 0.075, abs(n - 0.34));
          float fissure = 1.0 - smoothstep(0.0, 0.03, abs(n - 0.53));
          vec3 hot = mix(vec3(1.5, 0.26, 0.02), vec3(2.3, 1.0, 0.16), 1.0 - smoothstep(0.1, 0.36, n));
          vec3 cool = vec3(0.023, 0.009, 0.017) + vec3(0.2, 0.035, 0.035) * fbm(p * 5.0 + t);
          vec3 col = mix(hot, cool, crust) + vec3(1.8, 0.6, 0.08) * veins * 0.5 + vec3(1.0, 0.13, 0.015) * fissure;
          vec2 drift = p * 13.0 + 1.7 * flow;
          float clinker = vn(drift + vec2(t, -t));
          float split = 1.0 - smoothstep(0.0, 0.045, abs(clinker + 0.13 * n - 0.55));
          col *= 0.86 + 0.28 * clinker;
          col += vec3(0.84, 0.115, 0.016) * split * crust * (1.0 - smoothstep(0.55, 0.68, n));
          col *= 0.9 + 0.12 * sin(uTime * 1.7 + vW.x * 0.6 + vW.z * 0.4);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      toneMapped: false,
    });
    this.waterNormal = surface('dirt').normalMap.clone();
    this.waterNormal.repeat.set(1.4, 1.4);
    this.waterNormal.needsUpdate = true;
    const water = new THREE.MeshStandardMaterial({
      color: 0x0f5265,
      roughness: 0.1,
      metalness: 0.2,
      normalMap: this.waterNormal,
      normalScale: new THREE.Vector2(0.21, 0.21),
      envMapIntensity: 3.2,
      emissive: 0x044859,
      emissiveIntensity: 0.6,
      vertexColors: true,
    });
    water.onBeforeCompile = (shader) => {
      shader.uniforms.waterTime = this.waterTime;
      shader.vertexShader = 'varying vec2 vPool;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvPool = position.xz;');
      shader.fragmentShader = 'varying vec2 vPool; uniform float waterTime;\n' + NOISE_GLSL +
        shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          vec2 pool = vPool * 2.3;
          float wave = vn(pool + waterTime * 0.31) + vn(pool * 1.5 - waterTime * 0.23);
          float caustic = 1.0 - smoothstep(0.0, 0.084, abs(wave - 0.95));
          float ripple = sin(5.0 * pool.x + 3.0 * pool.y + wave * 8.0 + waterTime * 1.6);
          float glint = smoothstep(0.91, 1.0, ripple) * smoothstep(0.72, 1.34, wave);
          totalEmissiveRadiance += vec3(0.04, 0.115, 0.13) * glint;
          totalEmissiveRadiance *= 0.53 + 0.38 * wave;
          totalEmissiveRadiance += vec3(0.04, 0.21, 0.26) * caustic * caustic;`);
    };
    this.mats = {
      earth: surfaceMaterial('earth'),
      rock: surfaceMaterial('rock'),
      gold,
      brick: surfaceMaterial('brick'),
      dirt: surfaceMaterial('dirt'),
      flag: surfaceMaterial('flag'),
      planks: surfaceMaterial('planks'),
      straw: surfaceMaterial('straw'),
      marble: surfaceMaterial('marble', { envMapIntensity: 1.2 }),
      fog,
      lava: this.lavaMat,
      water,
      matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }),
      metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.9, envMapIntensity: 2.2 }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    };

    // Baked props share a batch per material. Object-space grain needs no UVs
    // and follows animated doors and sentry heads.
    for (const name of ['matte', 'metal'] as const) {
      const mat = this.mats[name] as THREE.MeshStandardMaterial;
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = 'varying vec3 vPatina;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\nvPatina = position;');
        shader.fragmentShader = 'varying vec3 vPatina;\n' + NOISE_GLSL + shader.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec2 p = vec2(vPatina.x + vPatina.z * 0.71, vPatina.y + vPatina.z * 0.56);
            float grainFade = 1.0 - smoothstep(0.009, 0.048, length(fwidth(p)));
            float grit = mix(0.5, vn(p * 68.0), grainFade);
            float stain = vn(p * 7.3);
            float grain = mix(stain, grit, 0.52);
            float band = sin((p.x + p.y * 0.09) * 137.0 + stain * 22.0);
            float brushing = sin((p.y - p.x * 0.26) * 295.0 + grit * 2.5);
            float woodTone = smoothstep(0.01, 0.15, diffuseColor.r - diffuseColor.b) * (1.0 - metalness);
            float pores = smoothstep(0.78, 0.96, grit);
            float relief = (grain - 0.5) * 0.58 + grainFade *
              (0.135 * woodTone * band + 0.088 * metalness * brushing - 0.23 * pores);
            diffuseColor.rgb *= 1.0 + relief;`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            roughnessFactor = clamp(roughnessFactor + (grain - 0.5) * 0.46 - relief * 0.35, 0.14, 1.0);`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
            vec3 tx = cross(dpy, normal), ty = cross(normal, dpx);
            float det = dot(dpx, tx);
            vec3 slope = dFdx(relief) * tx + dFdy(relief) * ty;
            normal = normalize(normal - sign(det) * slope * 0.0016 / max(abs(det), 0.00000001));`);
      };
      mat.customProgramCacheKey = () => 'propPatina42';
    }

    // void floor far below so nothing ever shows the clear colour through a seam
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600),
      new THREE.MeshBasicMaterial({ color: 0x050407 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.2;
    this.scene.add(ground);

    this.scene.add(this.terrainGroup, this.dynGroup, this.entityGroup);

    // --- Dungeon Heart core
    this.heart = new THREE.Group();
    // Two interlocked ruby cuts with luminous veins visible even without bloom.
    const hg = new THREE.OctahedronGeometry(0.55, 0);
    hg.scale(0.85, 1.29, 0.85);
    this.heartCore = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({
      color: 0x840317, roughness: 0.14, metalness: 0.46,
      emissive: 0xf20928, emissiveIntensity: 1, envMapIntensity: 2.4, flatShading: true,
    }));
    const ruby = this.heartCore.material as THREE.MeshStandardMaterial;
    ruby.onBeforeCompile = (shader) => {
      shader.vertexShader = 'varying vec3 vCut;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvCut = position;');
      shader.fragmentShader = 'varying vec3 vCut;\n' + NOISE_GLSL + shader.fragmentShader.replace(
        '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Barycentric distances on the eight faces avoid collapsed projections.
        vec3 tri = abs(vCut / vec3(0.4675, 0.7095, 0.4675));
        vec2 facet = vec2(vCut.x - 0.36 * vCut.z, vCut.y + 0.42 * vCut.z);
        float plane = saturate(dot(normalize(vViewPosition), normal));
        float fleck = fbm(facet * 7.5 + plane * 0.28);
        float edge = min(tri.x, min(tri.y, tri.z));
        float inset = min(abs(edge - 0.055), abs(edge - 0.074));
        float cut = 1.0 - smoothstep(0.0, 0.006 + fwidth(edge), inset);
        float inner = smoothstep(0.025, 0.32, edge);
        float light = 0.5 + 0.5 * sin(10.0 * plane + 6.0 * fleck);
        float band = step(0.51, max(tri.x, max(tri.y, tri.z)));
        float vein = 1.0 - smoothstep(0.002, 0.028, abs(fleck - 0.48));
        totalEmissiveRadiance *= 0.22 + 0.98 * fleck * fleck + 0.3 * band * light;
        totalEmissiveRadiance += vec3(1.25, 0.25, 0.04) * inner * (0.38 + 0.62 * vein);
        totalEmissiveRadiance += vec3(1.0, 0.43, 0.12) * (cut * 0.75 + 0.48 * vein * light);
        totalEmissiveRadiance += vec3(0.9, 0.12, 0.04) * pow(1.0 - plane, 3.0);`);
    };
    const clasp = new THREE.Mesh(new THREE.OctahedronGeometry(0.53, 0),
      new THREE.MeshStandardMaterial({ color: 0xa30b24, roughness: 0.19, metalness: 0.58,
        emissive: 0x9c0012, flatShading: true }));
    clasp.rotation.y = Math.PI / 4;
    clasp.scale.set(0.88, 1.05, 0.88);
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(hg),
      new THREE.LineBasicMaterial({ color: 0xffdec0 }));
    this.heartCore.add(clasp, wire);
    this.heartCore.position.y = 1.15;
    this.heartCore.castShadow = true;
    this.heart.add(this.heartCore);
    this.heartLight = new THREE.PointLight(0xff2440, 16, 11, 1.75);
    this.heartLight.position.y = 1.6;
    this.heart.add(this.heartLight);
    this.heart.visible = false;
    this.dynGroup.add(this.heart);

    // --- portal vortices (instanced flat discs)
    this.portalMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        ${NOISE_GLSL}
        void main() {
          vec2 p = vUv - 0.5;
          float r = length(p) * 2.0;
          float a = atan(p.y, p.x);
          float swirl = a + r * 5.0 - uTime * 1.6;
          float arms = 0.5 + 0.5 * sin(swirl * 3.0 + fbm(p * 6.0 + uTime * 0.2) * 3.0);
          float core = 1.0 - smoothstep(0.0, 0.38, r);
          float rim = (1.0 - smoothstep(0.8, 1.0, r)) * smoothstep(0.45, 0.85, r);
          float fall = 1.0 - smoothstep(0.7, 1.0, r);
          vec3 col = mix(vec3(0.09, 0.008, 0.22), vec3(0.38, 0.12, 1.6), arms) * fall;
          col += vec3(0.35, 2.2, 3.6) * core * core + vec3(1.1, 0.25, 1.8) * rim * pow(arms, 4.0);
          float spiral = pow(max(0.0, cos(swirl * 6.0 + r * 12.0)), 8.0);
          float runes = smoothstep(0.4, 0.72, cos(24.0 * a - uTime * 0.6));
          float edge = 1.0 - smoothstep(0.0, 0.032, abs(r - 0.768));
          col += vec3(0.55, 0.55, 1.1) * (edge * runes + spiral * rim * 0.42);
          float alpha = fall * (0.35 + 0.65 * arms) + core;
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      toneMapped: false,
    });
    const pg = new THREE.PlaneGeometry(1.5, 1.5);
    pg.rotateX(-Math.PI / 2);
    this.portalMesh = new THREE.InstancedMesh(pg, this.portalMat, 64);
    this.portalMesh.count = 0;
    this.portalMesh.frustumCulled = false;
    this.dynGroup.add(this.portalMesh);

    // --- marks (dig / claim / fortify) — one instanced translucent box
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.markMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.markMesh = new THREE.InstancedMesh(boxGeo, this.markMat, 512);
    this.markMesh.count = 0;
    this.markMesh.frustumCulled = false;
    this.markMesh.renderOrder = 3;
    this.scene.add(this.markMesh);

    // --- tile cursor
    const cc = document.createElement('canvas');
    cc.width = cc.height = 128;
    const ctx = cc.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(6, 6, 116, 116);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    const L = 34;
    for (const [x, y, sx, sy] of [[8, 8, 1, 1], [120, 8, -1, 1], [8, 120, 1, -1], [120, 120, -1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(x + sx * L, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + sy * L);
      ctx.stroke();
    }
    const ctex = new THREE.CanvasTexture(cc);
    ctex.colorSpace = THREE.SRGBColorSpace;
    const cgeo = new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE);
    cgeo.rotateX(-Math.PI / 2);
    this.cursor = new THREE.Mesh(
      cgeo,
      new THREE.MeshBasicMaterial({
        map: ctex,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    );
    this.cursor.renderOrder = 4;
    this.cursor.visible = false;
    this.scene.add(this.cursor);

    this.selectRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.85, 0.05, 6, 40),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe060).multiplyScalar(1.6), transparent: true, opacity: 0.95, depthWrite: false })
    );
    this.selectRing.rotation.x = Math.PI / 2;
    this.selectRing.visible = false;
    this.keeperHand = makeKeeperHand();
    this.keeperHand.visible = false;
    this.scene.add(this.selectRing, this.keeperHand, this.goldHoard);

    // --- placement preview (rooms being dragged out)
    const pgeo = new THREE.PlaneGeometry(TILE_SIZE * 0.94, TILE_SIZE * 0.94);
    pgeo.rotateX(-Math.PI / 2);
    this.previewMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.previewMesh = new THREE.InstancedMesh(pgeo, this.previewMat, 400);
    this.previewMesh.count = 0;
    this.previewMesh.frustumCulled = false;
    this.previewMesh.renderOrder = 5;
    this.scene.add(this.previewMesh);

    // --- spell / trap range ring
    const rgeo = new THREE.RingGeometry(0.965, 1, 72);
    rgeo.rotateX(-Math.PI / 2);
    this.rangeRing = new THREE.Mesh(
      rgeo,
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        side: THREE.DoubleSide,
      })
    );
    this.rangeRing.renderOrder = 5;
    this.rangeRing.visible = false;
    this.scene.add(this.rangeRing);

    // --- order pings (expanding rings where the keeper clicked)
    const ringGeo = new THREE.RingGeometry(0.78, 1, 48);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
          depthWrite: false,
          depthTest: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
          side: THREE.DoubleSide,
        })
      );
      mesh.renderOrder = 5;
      mesh.visible = false;
      this.scene.add(mesh);
      this.pings.push({ mesh, t: 0, life: 0, size: 1 });
    }

    this.fx = new FxSystem(this.quality !== 'high');
    this.scene.add(this.fx.group);

    this.buildComposer();
    this.applyQuality();
    window.addEventListener('resize', () => this.onResize());
    this.bindContextRecovery(canvas);
  }

  /* ------------------------------------------------------------ pipeline */

  private buildComposer(): void {
    const size = new THREE.Vector2(window.innerWidth, window.innerHeight);
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: this.quality === 'high' ? 4 : 0,
    });
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      this.composer.dispose();
    }
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.5, 0.55, 0.92);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.gradePass = new ShaderPass(GradeShader);
    this.composer.addPass(this.gradePass);
  }

  private applyQuality(): void {
    const q = this.quality;
    const dpr = window.devicePixelRatio || 1;
    this.pixelRatio = q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.5) : Math.min(dpr, 1);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.shadowMap.enabled = q !== 'low';
    this.dirLight.castShadow = q !== 'low';
    const ms = q === 'high' ? 2048 : 1024;
    if (this.dirLight.shadow.mapSize.x !== ms) {
      this.dirLight.shadow.mapSize.set(ms, ms);
      this.dirLight.shadow.map?.dispose();
      this.dirLight.shadow.map = null;
    }
    this.useComposer = q !== 'low' && !this.contextLost;
    this.bloomPass.strength = q === 'high' ? 0.5 : 0.4;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) m.needsUpdate = true;
    });
    this.onResize();
    this.onQualityChange?.(q);
  }

  /** Drop one quality tier (called automatically when frames run long). */
  private degrade(): void {
    if (this.qualityLocked) return;
    if (this.quality === 'high') this.quality = 'medium';
    else if (this.quality === 'medium') this.quality = 'low';
    else return;
    console.warn('[underkeep] frame time high — graphics quality →', this.quality);
    try {
      this.buildComposer();
    } catch (err) {
      console.warn('[underkeep] composer rebuild failed', err);
      this.quality = 'low';
    }
    this.applyQuality();
  }

  /** The player picked a graphics tier — hold it; no more automatic drops. */
  setQuality(q: Quality): void {
    this.qualityLocked = true;
    if (q === this.quality) return;
    this.quality = q;
    try {
      this.buildComposer();
    } catch (err) {
      console.warn('[underkeep] composer rebuild failed', err);
      this.quality = 'low';
    }
    this.applyQuality();
  }

  private bindContextRecovery(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      console.warn('[underkeep] WebGL context lost');
      this.onContextLost?.();
    }, false);
    canvas.addEventListener('webglcontextrestored', () => {
      console.warn('[underkeep] WebGL context restored — reinit renderer pipeline');
      this.contextLost = false;
      try {
        this.reinitPipeline();
        this.onContextRestored?.();
      } catch (err) {
        console.error('[underkeep] context restore failed', err);
        this.contextLost = true;
        this.onContextLost?.();
      }
    }, false);
  }

  reinitPipeline(): void {
    this.buildComposer();
    this.renderFails = 0;
    this.applyQuality();
  }

  onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
    this.fx.setViewport(h * this.pixelRatio, this.camera.fov);
  }

  /* -------------------------------------------------------------- terrain */

  private chunkKey(cx: number, cy: number): number {
    return cy * 1024 + cx;
  }

  private markTileDirty(x: number, y: number, reach = 1): void {
    if (!this.grid) return;
    const cx0 = Math.floor(Math.max(0, x - reach) / CHUNK);
    const cx1 = Math.floor(Math.min(this.grid.width - 1, x + reach) / CHUNK);
    const cy0 = Math.floor(Math.max(0, y - reach) / CHUNK);
    const cy1 = Math.floor(Math.min(this.grid.height - 1, y + reach) / CHUNK);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) this.dirty.add(this.chunkKey(cx, cy));
    }
  }

  /**
   * Sync terrain with the grid. Cheap to call often: tiles are diffed by signature and only
   * the chunks that actually changed are re-meshed.
   */
  rebuildGrid(grid: Grid): void {
    const n = grid.width * grid.height;
    const fresh = this.grid !== grid || this.sigs.length !== n;
    if (fresh) {
      this.grid = grid;
      this.sigs = new Int32Array(n).fill(-1);
      this.heights = new Float32Array(n);
      for (const rec of this.chunks.values()) this.disposeChunk(rec);
      this.chunks.clear();
      this.dirty.clear();
    }
    for (let i = 0; i < n; i++) {
      const t = grid.tiles[i];
      const s = tileSignature(t);
      const old = this.sigs[i];
      if (s !== old) {
        this.sigs[i] = s;
        // Kind, fortification or fog changed: the depth shading around it shifts too.
        // Dig progress alone only touches the tile and its neighbours.
        const structural = old !== -1 && ((old ^ s) & 0x3ff) !== 0;
        this.markTileDirty(t.x, t.y, structural ? DEPTH_REACH : 1);
      }
    }
    this.flushDirty();
    this.syncMarkOverlay(grid);
  }

  private disposeChunk(rec: ChunkRec): void {
    for (const m of rec.meshes) {
      this.terrainGroup.remove(m);
      m.geometry.dispose();
    }
    rec.meshes.length = 0;
  }

  private flushDirty(): void {
    const grid = this.grid;
    if (!grid || this.dirty.size === 0) return;
    this.mesher.prepare(grid);
    for (let i = 0; i < grid.tiles.length; i++) {
      const t = grid.tiles[i];
      this.heights[i] = tileTopHeight(grid, t.x, t.y);
    }
    for (const key of this.dirty) {
      const cx = key % 1024;
      const cy = Math.floor(key / 1024);
      const old = this.chunks.get(key);
      if (old) this.disposeChunk(old);
      const build = this.mesher.buildChunk(cx, cy);
      const meshes: THREE.Mesh[] = [];
      for (const name of ALL_BUCKETS) {
        const geo = build.geos[name];
        if (!geo) continue;
        const mesh = new THREE.Mesh(geo, this.mats[name]);
        const lit = name !== 'lava' && name !== 'glow';
        mesh.castShadow = lit && name !== 'water' && name !== 'fog';
        mesh.receiveShadow = lit;
        mesh.matrixAutoUpdate = false;
        this.terrainGroup.add(mesh);
        meshes.push(mesh);
      }
      this.chunks.set(key, { meshes, features: build.features });
    }
    this.dirty.clear();
    this.syncFeatures();
  }

  private propGroup(geo: PropGeo): THREE.Group {
    const g = new THREE.Group();
    const parts: Array<['matte' | 'metal' | 'glow', THREE.BufferGeometry | null]> = [
      ['matte', geo.matte],
      ['metal', geo.metal],
      ['glow', geo.glow],
    ];
    for (const [name, bg] of parts) {
      if (!bg) continue;
      const m = new THREE.Mesh(bg, this.mats[name]);
      m.castShadow = name !== 'glow';
      m.receiveShadow = name !== 'glow';
      g.add(m);
    }
    return g;
  }

  private syncFeatures(): void {
    this.torches = [];
    this.goldSpots = [];
    this.lavaSpots = [];
    this.portalSpots = [];
    const doorSeen = new Set<string>();
    const sentrySeen = new Set<string>();
    let heart: { wx: number; wz: number } | null = null;
    for (const rec of this.chunks.values()) {
      const f = rec.features;
      for (const t of f.torches) this.torches.push(t);
      for (const g of f.gold) this.goldSpots.push(g);
      for (const l of f.lava) this.lavaSpots.push(l);
      for (const p of f.portals) this.portalSpots.push(p);
      if (f.heart) heart = f.heart;
      for (const d of f.doors) {
        const key = `${d.tx},${d.ty}`;
        doorSeen.add(key);
        let rec2 = this.doors.get(key);
        if (!rec2) {
          const group = new THREE.Group();
          const left = new THREE.Group();
          left.position.x = -DOOR_HALF_WIDTH;
          left.add(this.propGroup(doorLeafGeo()));
          const right = new THREE.Group();
          right.position.x = DOOR_HALF_WIDTH;
          const rl = this.propGroup(doorLeafGeo());
          rl.scale.x = -1;
          right.add(rl);
          group.add(left, right);
          this.dynGroup.add(group);
          rec2 = { group, left, right, wx: d.wx, wz: d.wz, open: d.open, angle: d.open ? 1.7 : 0 };
          this.doors.set(key, rec2);
        }
        rec2.group.position.set(d.wx, 0, d.wz);
        rec2.group.rotation.y = d.rotY;
        rec2.open = d.open;
      }
      for (const s of f.sentries) {
        const key = `${s.tx},${s.ty}`;
        sentrySeen.add(key);
        if (!this.sentries.has(key)) {
          const head = this.propGroup(sentryHeadGeo());
          head.position.set(s.wx, SENTRY_HEAD_Y, s.wz);
          this.dynGroup.add(head);
          this.sentries.set(key, { head, wx: s.wx, wz: s.wz, aim: 0, aimT: 0, phase: Math.random() * 6 });
        }
      }
    }
    for (const [key, d] of this.doors) {
      if (!doorSeen.has(key)) {
        this.dynGroup.remove(d.group);
        this.doors.delete(key);
      }
    }
    for (const [key, s] of this.sentries) {
      if (!sentrySeen.has(key)) {
        this.dynGroup.remove(s.head);
        this.sentries.delete(key);
      }
    }
    if (heart) {
      this.heart.visible = true;
      this.heart.position.set(heart.wx, 0, heart.wz);
    } else {
      this.heart.visible = false;
    }
    const pc = Math.min(64, this.portalSpots.length);
    for (let i = 0; i < pc; i++) {
      const p = this.portalSpots[i];
      this.dummy.position.set(p.wx, 0.1, p.wz);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.portalMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.portalMesh.count = pc;
    this.portalMesh.instanceMatrix.needsUpdate = true;

    // light candidates
    const c: LightCand[] = [];
    for (const t of this.torches) c.push({ key: `t${t.x.toFixed(1)},${t.z.toFixed(1)}`, x: t.x, y: t.y + 0.25, z: t.z, color: 0xffa456, power: 1.62 });
    this.lavaSpots.forEach((l, i) => {
      if (i % 3 === 0) c.push({ key: `l${l.wx},${l.wz}`, x: l.wx, y: 0.9, z: l.wz, color: 0xff4a12, power: 0.8 });
    });
    this.portalSpots.forEach((p, i) => {
      if (i % 2 === 0) c.push({ key: `p${p.wx},${p.wz}`, x: p.wx, y: 1.2, z: p.wz, color: 0x9a5cff, power: 0.7 });
    });
    this.lightCands = c;
    this.lightAcc = 1;
  }

  /** Dig/claim/fortify tags. */
  syncMarkOverlay(grid: Grid): void {
    let i = 0;
    const cap = this.markMesh.instanceMatrix.count;
    const d = this.dummy;
    d.rotation.set(0, 0, 0);
    for (const tile of grid.tiles) {
      if (!tile.mark || i >= cap - 1) continue;
      const w = grid.tileToWorld(tile.x, tile.y);
      const h = tile.explored ? tileTopHeight(grid, tile.x, tile.y) : WALL_H;
      if (tile.mark === MarkType.Claim) {
        d.position.set(w.x, h + 0.05, w.z);
        d.scale.set(TILE_SIZE * 0.86, 0.06, TILE_SIZE * 0.86);
        this.tmpColor.setRGB(0.25, 0.6, 1.6);
      } else {
        if (tile.mark !== MarkType.Dig) {
          // fortify: a quiet blue tag on the wall top only
          d.position.set(w.x, Math.max(0.3, h) + 0.1, w.z);
          d.scale.set(TILE_SIZE * 0.5, 0.04, TILE_SIZE * 0.5);
          this.tmpColor.setRGB(0.12, 0.22, 0.42);
          d.updateMatrix();
          this.markMesh.setMatrixAt(i, d.matrix);
          this.markMesh.setColorAt(i, this.tmpColor);
          i++;
          continue;
        }
        const hh = Math.max(0.3, h) + 0.08;
        d.position.set(w.x, hh / 2, w.z);
        d.scale.set(TILE_SIZE * 1.01, hh, TILE_SIZE * 1.01);
        this.tmpColor.setRGB(1.7, 0.32, 0.08);
      }
      d.updateMatrix();
      this.markMesh.setMatrixAt(i, d.matrix);
      this.markMesh.setColorAt(i, this.tmpColor);
      i++;
      if (tile.mark !== MarkType.Claim && i < cap) {
        // bright cap so the mark reads from straight above
        const hh = Math.max(0.3, h) + 0.1;
        d.position.set(w.x, hh, w.z);
        d.scale.set(TILE_SIZE * 0.8, 0.04, TILE_SIZE * 0.8);
        d.updateMatrix();
        this.markMesh.setMatrixAt(i, d.matrix);
        this.markMesh.setColorAt(i, this.tmpColor);
        i++;
      }
    }
    this.markMesh.count = i;
    this.markMesh.instanceMatrix.needsUpdate = true;
    if (this.markMesh.instanceColor) this.markMesh.instanceColor.needsUpdate = true;
  }

  /** Fog of war lives in the terrain mesh — just diff the grid. */
  syncFogOverlay(grid: Grid): void {
    this.rebuildGrid(grid);
  }

  /** Dig progress changed on a tile — re-mesh its chunk on the next frame. */
  updateDigVisual(x: number, y: number, _digProgress: number, _kind: TileKind): void {
    if (!this.grid) return;
    const t = this.grid.get(x, y);
    if (!t) return;
    const s = tileSignature(t);
    const i = this.grid.idx(x, y);
    if (s === this.sigs[i]) return;
    this.sigs[i] = s;
    this.markTileDirty(x, y);
  }

  /** Kept for API compatibility — quality now adapts to measured frame time instead. */
  setDigLoad(_active: boolean): void {
    /* no-op */
  }

  /* --------------------------------------------------------------- cursor */

  setHover(wx: number, wz: number, visible: boolean, color = 0xffaa20): void {
    this.cursor.visible = visible;
    if (!visible) {
      this.handLight.intensity = 0;
      return;
    }
    let h = 0;
    if (this.grid) {
      const tp = this.grid.worldToTile(wx, wz);
      if (this.grid.inBounds(tp.x, tp.y)) h = this.heights[this.grid.idx(tp.x, tp.y)];
    }
    this.cursor.position.set(wx, h + 0.08, wz);
    (this.cursor.material as THREE.MeshBasicMaterial).color.setHex(color).multiplyScalar(1.6);
    this.handLight.position.set(wx, Math.max(h, 0) + 1.6, wz);
    this.handLight.intensity = 7;
  }

  /** Ghost tiles for a room being dragged out: green will be built, red will not. */
  setPreview(cells: Array<{ x: number; y: number; ok: boolean }> | null): void {
    const mesh = this.previewMesh;
    if (!cells || !cells.length || !this.grid) {
      if (mesh.count !== 0) mesh.count = 0;
      return;
    }
    const d = this.dummy;
    d.rotation.set(0, 0, 0);
    d.scale.set(1, 1, 1);
    const cap = mesh.instanceMatrix.count;
    let i = 0;
    for (const c of cells) {
      if (i >= cap) break;
      if (!this.grid.inBounds(c.x, c.y)) continue;
      const w = this.grid.tileToWorld(c.x, c.y);
      const h = this.heights[this.grid.idx(c.x, c.y)] || 0;
      d.position.set(w.x, h + 0.1, w.z);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      if (c.ok) this.tmpColor.setRGB(0.35, 1.5, 0.5);
      else this.tmpColor.setRGB(1.6, 0.22, 0.16);
      mesh.setColorAt(i, this.tmpColor);
      i++;
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /** Flat ring on the ground showing how far a spell or trap reaches. */
  setRangeRing(wx: number, wz: number, radius: number, color: number, visible: boolean): void {
    this.rangeRing.visible = visible;
    if (!visible) return;
    this.rangeRing.position.set(wx, 0.16, wz);
    this.rangeRing.scale.set(radius, 1, radius);
    (this.rangeRing.material as THREE.MeshBasicMaterial).color.setHex(color).multiplyScalar(1.5);
  }

  /** Expanding ring where an order landed. */
  spawnPing(wx: number, wz: number, color: number, size = 1.5): void {
    let slot = this.pings.find((p) => !p.mesh.visible);
    if (!slot) slot = this.pings.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b));
    let h = 0;
    if (this.grid) {
      const tp = this.grid.worldToTile(wx, wz);
      if (this.grid.inBounds(tp.x, tp.y)) h = Math.max(0, this.heights[this.grid.idx(tp.x, tp.y)] || 0);
    }
    slot.t = 0;
    slot.life = 0.6;
    slot.size = size;
    slot.mesh.visible = true;
    slot.mesh.position.set(wx, h + 0.14, wz);
    slot.mesh.scale.set(0.2, 1, 0.2);
    (slot.mesh.material as THREE.MeshBasicMaterial).color.setHex(color).multiplyScalar(1.6);
  }

  setSelectRing(wx: number, wz: number, visible: boolean): void {
    this.selectRing.visible = visible;
    if (visible) this.selectRing.position.set(wx, 0.09, wz);
  }

  /** The keeper's claw follows the pointer in Hand mode. */
  setKeeperHand(wx: number, wz: number, visible: boolean, grabbing = false, hoverY = 4.6): void {
    this.keeperHand.visible = visible;
    if (!visible) return;
    const y = grabbing ? hoverY + 0.55 : hoverY;
    const dx = this.camera.position.x - wx;
    const dz = this.camera.position.z - wz;
    const len = Math.hypot(dx, dz) || 1;
    this.keeperHand.position.set(wx + (dx / len) * 1.35, y, wz + (dz / len) * 1.35);
    this.keeperHand.rotation.set(grabbing ? 0.42 : 0.12, grabbing ? 0.35 : 0.15, grabbing ? -0.25 : Math.sin(this.clock * 3) * 0.06);
  }

  /** Gold ring around the Heart while a minion stands praying in the Temple. */
  setHeartWard(active: boolean): void {
    if (!this.heartWardRing) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1.2, 0.04, 8, 48),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd860).multiplyScalar(1.8), transparent: true, opacity: 0.8, depthWrite: false })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.55;
      this.heart.add(ring);
      this.heartWardRing = ring;
    }
    this.heartWardRing.visible = active;
  }

  /** Coin heaps around the Heart grow with stored gold — no terrain rebuild. */
  setHeartGold(amount: number, hx: number, hz: number): void {
    if (this.goldHoard.children.length === 0) this.buildHoard();
    const total = this.goldHoard.children.length;
    const shown = amount < 80 ? 0 : Math.min(total, 1 + Math.floor((amount / 2800) * total));
    this.goldHoard.visible = shown > 0;
    this.goldHoard.position.set(hx, 0, hz);
    for (let i = 0; i < total; i++) this.goldHoard.children[i].visible = i < shown;
  }

  private buildHoard(): void {
    const gold = new THREE.MeshStandardMaterial({ color: 0xffc22e, metalness: 0.9, roughness: 0.3, emissive: 0x4a2c00 });
    detailItem(gold, 'coin');
    const coin = new THREE.CylinderGeometry(0.085, 0.085, 0.022, 16);
    const spots: Array<[number, number]> = [
      [1.25, 0.5], [-1.3, 0.35], [0.45, 1.35], [1.45, -0.45], [-1.05, -0.8], [-0.5, 1.3], [0.9, -1.15], [-0.2, -1.4],
    ];
    const d = new THREE.Object3D();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const [x, z] of spots) {
      const heap = new THREE.InstancedMesh(coin, gold, 70);
      for (let i = 0; i < 70; i++) {
        const r = Math.pow(rnd(), 0.7) * 0.36;
        const a = rnd() * Math.PI * 2;
        d.position.set(x + Math.cos(a) * r, 0.03 + (0.36 - r) * rnd() * 0.75, z + Math.sin(a) * r);
        d.rotation.set((rnd() - 0.5) * 0.7, rnd() * 3, (rnd() - 0.5) * 0.7);
        d.updateMatrix();
        heap.setMatrixAt(i, d.matrix);
        heap.setColorAt(i, new THREE.Color().setScalar(0.62 + (i * 17 % 29) / 58));
      }
      heap.castShadow = true;
      heap.receiveShadow = true;
      heap.visible = false;
      this.goldHoard.add(heap);
    }
  }

  /** Short camera kick. Amount is world units, clamped. */
  addShake(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.shake = Math.min(1.15, this.shake + amount);
  }

  /** Project a world point to viewport pixels (floating combat text). */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    if (v.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
  }

  /** After a long stall, don't let one slow frame trigger a quality drop. */
  softenAfterHiccup(): void {
    this.frameAvg = 16;
    this.slowTime = 0;
  }

  /* ------------------------------------------------------------- entities */

  /** Creature model: a jointed rig wrapped in a group the game is free to scale and move. */
  createEntityVisual(kind: string, _color: number, _scale: number, look?: number): THREE.Group {
    const rig = new CreatureRig(kind as CreatureKind, look);
    const group = new THREE.Group();
    group.add(rig.root);
    const hero = kind === 'hero_knight' || kind === 'hero_archer';
    const flower = makeHealthFlower(hero);
    // sized for the rigs, which are drawn at true scale
    flower.scale.setScalar(0.5);
    flower.traverse(o => o.layers.set(1));
    group.add(flower);
    Object.assign(group, { healthFlower: flower });
    group.userData.rig = rig;
    return group;
  }

  clearEntities(): void {
    while (this.entityGroup.children.length) this.entityGroup.remove(this.entityGroup.children[0]);
  }

  addEntityMesh(mesh: THREE.Object3D): void {
    this.entityGroup.add(mesh);
  }

  removeEntityMesh(mesh: THREE.Object3D): void {
    this.entityGroup.remove(mesh);
    (mesh.userData.rig as CreatureRig | undefined)?.dispose();
  }

  tickPreview(time: number): void {
    this.lavaMat.uniforms.uTime.value = time;
    this.portalMat.uniforms.uTime.value = time;
    this.waterTime.value = time;
    this.waterNormal.offset.set(time * 0.012, time * 0.02);
  }

  /** A 3×3 diorama built with the in-game mesher, centred on the origin (used by the Model Studio). */
  previewPatch(tileAt: (x: number, y: number) => Partial<Tile>): THREE.Group {
    const size = 3;
    const tiles: Tile[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        tiles.push({
          x, y, kind: TileKind.Dirt, room: RoomType.None, mark: MarkType.None, fortified: false, goldAmount: 0,
          claimedProgress: 1, digProgress: 0, torch: false, door: DoorState.None, trap: TrapType.None, rally: false,
          explored: true, ...tileAt(x, y),
        });
      }
    }
    const get = (x: number, y: number) => (x >= 0 && y >= 0 && x < size && y < size ? tiles[y * size + x] : null);
    const grid = {
      width: size,
      height: size,
      tiles,
      get,
      isBridge: (x: number, y: number) => {
        const k = get(x, y)?.kind;
        return k === TileKind.BridgeWood || k === TileKind.BridgeStone;
      },
      tileToWorld: (x: number, y: number) => ({ x: (x - size / 2 + 0.5) * TILE_SIZE, z: (y - size / 2 + 0.5) * TILE_SIZE }),
    } as unknown as Grid;
    const mesher = new TerrainMesher();
    mesher.prepare(grid);
    const build = mesher.buildChunk(0, 0);
    const out = new THREE.Group();
    out.userData.patch = true;
    for (const name of ALL_BUCKETS) {
      const geo = build.geos[name];
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.mats[name]);
      mesh.receiveShadow = name !== 'lava' && name !== 'glow';
      mesh.castShadow = mesh.receiveShadow && name !== 'water';
      mesh.userData.ownsGeometry = true;
      out.add(mesh);
    }
    for (const d of build.features.doors) {
      const door = new THREE.Group();
      for (const side of [-1, 1]) {
        const hinge = new THREE.Group();
        hinge.position.x = side * DOOR_HALF_WIDTH;
        const leaf = this.propGroup(doorLeafGeo());
        leaf.scale.x = -side;
        hinge.add(leaf);
        hinge.rotation.y = d.open ? -side * 1.7 : 0;
        door.add(hinge);
      }
      door.position.set(d.wx, 0, d.wz);
      door.rotation.y = d.rotY;
      out.add(door);
    }
    for (const t of build.features.sentries) {
      const head = this.propGroup(sentryHeadGeo());
      head.position.set(t.wx, SENTRY_HEAD_Y, t.wz);
      out.add(head);
    }
    for (const p of build.features.portals) {
      const disc = new THREE.InstancedMesh(this.portalMesh.geometry, this.portalMat, 1);
      disc.setMatrixAt(0, new THREE.Matrix4().makeTranslation(p.wx, 0.1, p.wz));
      out.add(disc);
    }
    for (const t of build.features.torches) {
      const light = new THREE.PointLight(0xffa64e, 3, 4, 1.6);
      light.position.set(t.x - 0.12, t.y + 0.18, t.z);
      out.add(light);
      out.userData.torchLight = light;
    }
    if (build.features.heart) {
      const core = this.heartCore.clone();
      core.position.set(build.features.heart.wx, 1.15, build.features.heart.wz);
      out.userData.heartCore = core;
      out.add(core);
      const light = this.heartLight.clone();
      light.intensity = 5;
      out.add(light);
    }
    return out;
  }

  /** World positions of friendly creatures — doors swing open for them. */
  setActors(list: Array<{ x: number; z: number }>): void {
    this.actors = list;
  }

  /** Dungeon Heart health 0..1 — drives the beat, glow and screen-edge warning. */
  setHeartHealth(frac: number): void {
    this.heartHealth = Math.max(0, Math.min(1, frac));
  }

  aimSentry(tx: number, ty: number, wx: number, wz: number): void {
    const s = this.sentries.get(`${tx},${ty}`);
    if (!s) return;
    s.aim = Math.atan2(wx - s.wx, wz - s.wz);
    s.aimT = 1.6;
  }

  /* ------------------------------------------------------------------- fx */

  spawnFx(pos: THREE.Vector3, color: number, life = 0.6): void {
    this.fx.emit({
      x: pos.x, y: pos.y + 0.3, z: pos.z, n: 14, color, boost: 2.6,
      speed: 2.2, up: 1.2, life: life * 1.2, size: 0.16, gravity: 3.5, drag: 1.2,
    });
    this.fx.emit({ x: pos.x, y: pos.y + 0.3, z: pos.z, n: 1, color, boost: 1.6, speed: 0, life: life * 0.5, size: 1.3, sizeTo: 1.8 });
  }

  /** Rising motes for Lair healing (green) / Hatchery feasting (warm). */
  spawnCareSparks(wx: number, wz: number, mode: 'heal' | 'feast', burst = false): void {
    const heal = mode === 'heal';
    this.fx.emit({
      x: wx, y: 0.5, z: wz, n: burst ? 16 : 5,
      color: heal ? 0x58ffa8 : 0xffc640, colorTo: heal ? 0x10a050 : 0xff6a10, boost: 2.4,
      speed: 0.5, up: 1.4, spread: 0.45, life: 1.3, size: 0.13, sizeTo: 0.2, gravity: -0.5, drag: 0.8,
    });
    if (burst) {
      this.fx.emit({ x: wx, y: 0.7, z: wz, n: 1, color: heal ? 0x40ff90 : 0xffb030, boost: 1.2, speed: 0, life: 0.6, size: 1.8, sizeTo: 1.6 });
    }
  }

  /** Chips + dust thrown off a dig face. */
  spawnDigDebris(wx: number, wz: number, color = 0xc08040): void {
    this.tmpColor.setHex(color).multiplyScalar(0.55);
    this.fx.emit({
      x: wx, y: 1.1, z: wz, n: 7, color: this.tmpColor.getHex(), solid: true,
      speed: 2.6, up: 2.2, spread: 0.7, life: 0.9, size: 0.2, sizeTo: 0.8, gravity: 11, drag: 0.4,
    });
    this.fx.emit({
      x: wx, y: 0.9, z: wz, n: 3, color: 0x6a5038, boost: 0.5,
      speed: 0.7, up: 0.5, spread: 0.7, life: 1.0, size: 0.7, sizeTo: 2.4, drag: 1.5,
    });
    if (color === 0xe0b040) {
      this.fx.emit({ x: wx, y: 1.1, z: wz, n: 5, color: 0xffd860, boost: 3.5, speed: 2.4, up: 1.6, spread: 0.6, life: 0.6, size: 0.09, gravity: 8 });
    }
  }

  spawnLightning(from: THREE.Vector3, to: THREE.Vector3): void {
    this.fx.lightning(from, to);
  }

  spawnProjectile(from: THREE.Vector3, to: THREE.Vector3, color: number, speed = 16, arc = 0.5): void {
    this.fx.projectile(from, to, color, speed, arc);
  }

  /** The simulation resolves damage immediately. These trails are visual only. */
  strike(kind: CreatureKind, x: number, z: number, tx: number, tz: number): void {
    const from = new THREE.Vector3(x, 1.08, z), to = new THREE.Vector3(tx, 0.84, tz);
    if (kind === CreatureKind.HeroArcher || kind === CreatureKind.Gravemage) {
      const arrow = kind === CreatureKind.HeroArcher;
      this.fx.projectile(from, to, arrow ? 0xffdc82 : 0xbb7aff, arrow ? 36 : 25, arrow ? 0.16 : 0.53);
      return;
    }
    const color = strikeColors[kind] ?? 0xffda98;
    if (kind === CreatureKind.Ironhide || kind === CreatureKind.Emberling) {
      this.spawnPing(tx, tz, color, kind === CreatureKind.Emberling ? 3.7 : 2.5);
    }
    this.fx.slash(from, to, color, kind === CreatureKind.Ashreaver ? 1.5 : 1);
    if (kind === CreatureKind.Nightleech || kind === CreatureKind.Thornwitch) {
      this.fx.projectile(to, from, color, 12, 0.62);
    }
  }

  /** Blood/spark hit burst. */
  spawnHit(wx: number, wy: number, wz: number, color: number): void {
    this.fx.emit({ x: wx, y: wy, z: wz, n: 9, color, boost: 2.4, speed: 2.6, up: 0.8, life: 0.36, size: 0.12, gravity: 7, drag: 1 });
  }

  /** Soft puff (spawn, death, conversion…). */
  spawnPuff(wx: number, wy: number, wz: number, color: number, n = 14): void {
    this.fx.emit({ x: wx, y: wy, z: wz, n, color, boost: 0.9, speed: 1.3, up: 0.9, spread: 0.4, life: 1.0, size: 0.6, sizeTo: 2.4, drag: 1.6 });
  }

  /* -------------------------------------------------------------- picking */

  /** March the pick ray through the tile height field (walls are tall — plane picks would miss). */
  pickTile(nx: number, ny: number): { x: number; z: number; tileX?: number; tileY?: number } | null {
    const grid = this.grid;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    if (grid && d.y < -0.02) {
      // start where the ray enters the slab below the tallest wall
      const top = WALL_H + 0.8;
      let t = o.y > top ? (o.y - top) / -d.y : 0;
      const tEnd = (o.y - LIQUID_Y) / -d.y + 0.2;
      const step = 0.07;
      for (; t <= tEnd; t += step) {
        const px = o.x + d.x * t;
        const py = o.y + d.y * t;
        const pz = o.z + d.z * t;
        const tp = grid.worldToTile(px, pz);
        if (!grid.inBounds(tp.x, tp.y)) continue;
        if (py <= this.heights[grid.idx(tp.x, tp.y)] + 0.02) {
          return { x: px, z: pz, tileX: tp.x, tileY: tp.y };
        }
      }
    }
    const ground = this.raycastGround(nx, ny);
    if (!ground) return null;
    return { x: ground.x, z: ground.z };
  }

  raycastGround(nx: number, ny: number): THREE.Vector3 | null {
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(plane, hit)) return hit;
    return null;
  }

  /* --------------------------------------------------------------- update */

  private updateLights(dt: number): void {
    this.lightAcc += dt;
    if (this.lightAcc > 0.3) {
      this.lightAcc = 0;
      const f = this.focus;
      const sorted = this.lightCands
        .map((c) => ({ c, d: (c.x - f.x) ** 2 + (c.z - f.z) ** 2 }))
        .sort((a, b) => a.d - b.d)
        .slice(0, this.lightPool.length)
        .map((e) => e.c);
      const wanted = new Map(sorted.map((c) => [c.key, c]));
      for (const p of this.lightPool) {
        if (p.cand && wanted.has(p.cand.key)) {
          p.cand = wanted.get(p.cand.key)!;
          wanted.delete(p.cand.key);
        } else if (p.cand) {
          p.cand = { ...p.cand, power: 0 }; // fade out, then free
        }
      }
      for (const p of this.lightPool) {
        if (p.cand && p.cand.power > 0) continue;
        if (p.k > 0.03) continue;
        const next = wanted.values().next();
        if (next.done) {
          p.cand = null;
          continue;
        }
        p.cand = next.value;
        wanted.delete(next.value.key);
        p.light.position.set(p.cand.x, p.cand.y, p.cand.z);
        p.light.color.setHex(p.cand.color);
      }
    }
    for (const p of this.lightPool) {
      const target = p.cand ? p.cand.power : 0;
      p.k += (target - p.k) * Math.min(1, dt * 5);
      const flicker =
        0.86 + 0.09 * Math.sin(this.clock * 11 + p.seed) + 0.07 * Math.sin(this.clock * 23.7 + p.seed * 1.7);
      p.light.intensity = p.k * 15 * flicker;
    }
  }

  private ambientFx(dt: number): void {
    const f = this.focus;
    const R2 = 34 * 34;
    for (const t of this.torches) {
      if ((t.x - f.x) ** 2 + (t.z - f.z) ** 2 > R2) continue;
      this.fx.flame(t.x, t.y, t.z, dt);
    }
    const pick = <T>(arr: T[]): T | null => (arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);
    if (this.lavaSpots.length && Math.random() < dt * Math.min(14, this.lavaSpots.length * 0.6)) {
      const l = pick(this.lavaSpots)!;
      if ((l.wx - f.x) ** 2 + (l.wz - f.z) ** 2 < R2) {
        this.fx.emit({
          x: l.wx + (Math.random() - 0.5) * 1.8, y: LIQUID_Y + 0.05, z: l.wz + (Math.random() - 0.5) * 1.8, n: 1,
          color: 0xff8a20, colorTo: 0xc01800, boost: 3.2, speed: 0.25, up: 1.3, life: 2.2, size: 0.09, gravity: -0.15, drag: 0.3,
        });
      }
    }
    if (this.goldSpots.length && Math.random() < dt * Math.min(18, this.goldSpots.length * 0.5)) {
      const g = pick(this.goldSpots)!;
      if ((g.wx - f.x) ** 2 + (g.wz - f.z) ** 2 < R2) {
        // twinkle on the top or on one of the faces
        const side = Math.random() < 0.5;
        const a = Math.floor(Math.random() * 4) * (Math.PI / 2);
        this.fx.emit({
          x: g.wx + (side ? Math.sin(a) * 1.02 : (Math.random() - 0.5) * 1.7),
          y: side ? 0.3 + Math.random() * (g.h - 0.5) : g.h + 0.04,
          z: g.wz + (side ? Math.cos(a) * 1.02 : (Math.random() - 0.5) * 1.7),
          n: 1, color: 0xfff0b0, boost: 5, speed: 0, life: 0.5, size: 0.2, sizeTo: 0.1,
        });
      }
    }
    for (const p of this.portalSpots) {
      if (Math.random() < dt * 7) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.2 + Math.random() * 0.5;
        this.fx.emit({
          x: p.wx + Math.cos(a) * r, y: 0.15, z: p.wz + Math.sin(a) * r, n: 1,
          color: 0xb070ff, colorTo: 0x4020c0, boost: 3, speed: 0.1, up: 1.5, life: 1.4, size: 0.1, gravity: -0.4,
        });
      }
    }
    if (this.heart.visible && Math.random() < dt * 10) {
      const a = Math.random() * Math.PI * 2;
      const hp = this.heart.position;
      this.fx.emit({
        x: hp.x + Math.cos(a) * 0.75, y: 0.4 + Math.random() * 1.4, z: hp.z + Math.sin(a) * 0.75, n: 1,
        color: 0xff3030, colorTo: 0x600008, boost: 3, speed: 0.2, up: 0.5, life: 1.4, size: 0.09,
      });
    }
    // drifting dust in the keeper's light
    if (Math.random() < dt * 5) {
      this.fx.emit({
        x: f.x + (Math.random() - 0.5) * 26, y: 0.5 + Math.random() * 3, z: f.z + (Math.random() - 0.5) * 22, n: 1,
        color: 0xa8a0c0, boost: 0.35, speed: 0.15, up: 0.05, life: 6, size: 0.07, sizeTo: 1,
      });
    }
  }

  update(dt: number): void {
    this.clock += dt;
    const time = this.clock;
    this.flushDirty();

    // focus = where the camera is looking on the ground
    const g = this.raycastGround(0, 0);
    if (g) this.focus.copy(g);
    else this.focus.set(this.camera.position.x, 0, this.camera.position.z);

    // shadow frustum follows the view
    const ext = Math.max(18, Math.min(46, this.camera.position.distanceTo(this.focus) * 0.95));
    const sc = this.dirLight.shadow.camera;
    if (Math.abs(sc.right - ext) > 1) {
      sc.left = -ext;
      sc.right = ext;
      sc.top = ext;
      sc.bottom = -ext;
      sc.updateProjectionMatrix();
    }
    // snap to texels to stop shadow shimmer while panning
    const texel = (ext * 2) / this.dirLight.shadow.mapSize.x;
    const fx = Math.round(this.focus.x / texel) * texel;
    const fz = Math.round(this.focus.z / texel) * texel;
    this.dirLight.target.position.set(fx, 0, fz);
    this.dirLight.position.set(fx - 33, 46, fz + 24);

    // Dungeon Heart — double "lub-dub" beat that races as it is hurt
    if (this.heart.visible) {
      const rate = 1.1 + (1 - this.heartHealth) * 1.6;
      const ph = (time * rate) % 1;
      const beat =
        Math.exp(-Math.pow((ph - 0.08) / 0.05, 2)) + 0.6 * Math.exp(-Math.pow((ph - 0.3) / 0.06, 2));
      const s = 1 + beat * 0.11;
      this.heartCore.scale.set(s, 1 + beat * 0.07, s);
      this.heartCore.rotation.y = time * 0.25;
      this.heartCore.position.y = 1.15 + Math.sin(time * 1.3) * 0.04;
      const mat = this.heartCore.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = (0.52 + beat * 1.7) * (0.5 + 0.5 * this.heartHealth);
      this.heartLight.intensity = (12 + beat * 17) * (0.45 + 0.55 * this.heartHealth);
    }

    for (const d of this.doors.values()) {
      let want = d.open ? 1.7 : 0;
      if (!d.open) {
        for (const a of this.actors) {
          if ((a.x - d.wx) ** 2 + (a.z - d.wz) ** 2 < 2.6 * 2.6) {
            want = 1.55;
            break;
          }
        }
      }
      d.angle += (want - d.angle) * Math.min(1, dt * 7);
      d.left.rotation.y = d.angle;
      d.right.rotation.y = -d.angle;
    }
    for (const s of this.sentries.values()) {
      if (s.aimT > 0) {
        s.aimT -= dt;
        let dy = s.aim - s.head.rotation.y;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        s.head.rotation.y += dy * Math.min(1, dt * 12);
      } else {
        s.head.rotation.y += Math.sin(time * 0.7 + s.phase) * dt * 0.9;
      }
    }

    if (this.heartWardRing?.visible) {
      (this.heartWardRing.material as THREE.MeshBasicMaterial).opacity = 0.5 + Math.sin(time * 3.2) * 0.3;
    }
    if (this.selectRing.visible) this.selectRing.rotation.z = time * 1.2;
    if (this.previewMesh.count > 0) this.previewMat.opacity = 0.36 + 0.1 * Math.sin(time * 6);
    if (this.rangeRing.visible) {
      (this.rangeRing.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.25 * Math.sin(time * 4);
      this.rangeRing.rotation.y = time * 0.25;
    }
    for (const p of this.pings) {
      if (!p.mesh.visible) continue;
      p.t += dt;
      const k = p.t / p.life;
      if (k >= 1) {
        p.mesh.visible = false;
        continue;
      }
      const e = 1 - (1 - k) * (1 - k);
      const sc = 0.2 + e * p.size;
      p.mesh.scale.set(sc, 1, sc);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.95;
    }

    this.tickPreview(time);
    this.fogMat.uniforms.uTime.value = time;
    this.markMat.opacity = 0.22 + 0.1 * Math.sin(time * 4);
    if (this.cursor.visible) {
      const s = 1 + Math.sin(time * 5) * 0.03;
      this.cursor.scale.set(s, 1, s);
    }
    this.gradePass.uniforms.uTime.value = time;
    this.gradePass.uniforms.uDanger.value = this.heartHealth < 0.5 ? (0.5 - this.heartHealth) * 2 : 0;

    this.updateLights(dt);
    this.ambientFx(dt);
    this.fx.update(dt);

    // adaptive quality
    if (!this.qualityLocked && dt > 0) {
      this.frameAvg += (dt * 1000 - this.frameAvg) * 0.05;
      if (this.clock > 4 && this.frameAvg > 38) {
        this.slowTime += dt;
        if (this.slowTime > 3) {
          this.slowTime = 0;
          this.frameAvg = 20;
          this.degrade();
        }
      } else {
        this.slowTime = Math.max(0, this.slowTime - dt);
      }
    }
  }

  /** Use the live Heart for the title screen, without changing the saved view. */
  renderBriefing(): void {
    const cam = this.camera;
    const pos = cam.position.clone(), rot = cam.quaternion.clone();
    const h = this.heart.position;
    const wide = innerWidth > 800 && innerWidth / innerHeight >= 1.17;
    const arc = 0.46 + (this.still ? 0 : 0.17 * Math.sin(this.clock * 0.19));
    const range = wide ? 3.95 : 5.7;
    try {
      cam.layers.disable(1);
      cam.position.set(h.x + range * Math.sin(arc), 2.58, h.z + range * Math.cos(arc));
      cam.lookAt(h.x, 0.97, h.z);
      cam.setViewOffset(innerWidth, innerHeight, wide ? -innerWidth * 0.205 : 0,
        wide ? 0 : innerHeight * 0.265, innerWidth, innerHeight);
      this.render();
    } finally {
      cam.layers.enable(1);
      cam.clearViewOffset();
      cam.position.copy(pos);
      cam.quaternion.copy(rot);
      cam.updateMatrixWorld();
    }
  }

  render(): void {
    if (this.contextLost) return;
    const home = this.camera.position.clone();
    if (!this.still && this.shake > 0.02) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.55;
      this.camera.position.z += (Math.random() - 0.5) * this.shake;
      this.shake *= 0.84;
    } else {
      this.shake = 0;
    }
    try {
      if (this.useComposer) this.composer.render();
      else this.renderer.render(this.scene, this.camera);
      this.renderFails = 0;
    } catch (err) {
      this.renderFails++;
      console.error('[underkeep] render failed', err);
      this.useComposer = false;
      try {
        this.renderer.render(this.scene, this.camera);
      } catch (err2) {
        console.error('[underkeep] fallback render failed', err2);
        if (this.renderFails >= 3) {
          this.contextLost = true;
          this.onContextLost?.();
        }
      }
    }
    this.camera.position.copy(home);
  }
}
