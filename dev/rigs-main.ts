/**
 * Dev-only viewer for src/rendering/creatureRigs.ts.
 * URL params: action, kind, close=1, t=<sec> (freeze), speed, sel=1, hp=1, hpf, lvl,
 *             tint=heal|feast, carry=1, atk=<sec before t>, hit=<sec before t>,
 *             yaw=<rad>, view=game|side|front|back, dist, pitch, stats=1,
 *             look=<seed> (one individual), n=<count> (line-up of n individuals of `kind`), gap, champ=1
 */
import * as THREE from 'three';
import { CreatureKind } from '../src/game/types';
import { CreatureRig, rigStats, type RigAction, type RigState } from '../src/rendering/creatureRigs';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const action = (q.get('action') ?? 'idle') as RigAction;
const only = q.get('kind');
const close = q.get('close') === '1';
const freeze = q.has('t') ? Number(q.get('t')) : null;
const speed = num('speed', action === 'walk' ? 2.5 : 0);
const yaw = num('yaw', 0.35);

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x100d12);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(60, 60),
  new THREE.MeshStandardMaterial({ color: 0x3a3438, roughness: 0.95 }),
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(60, 30, 0x4a4448, 0x2c282c);
grid.position.y = 0.002;
scene.add(grid);

scene.add(new THREE.HemisphereLight(0x8890a8, 0x2a2220, 0.75));
const keyLight = new THREE.DirectionalLight(0xffd8a8, 2.6);
keyLight.position.set(5, 9, 7);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -10;
keyLight.shadow.camera.right = 10;
keyLight.shadow.camera.top = 6;
keyLight.shadow.camera.bottom = -6;
keyLight.shadow.bias = -0.0005;
keyLight.shadow.normalBias = 0.02;
scene.add(keyLight);
const rim = new THREE.DirectionalLight(0x7090ff, 1.3);
rim.position.set(-6, 5, -7);
scene.add(rim);

const lineup = Math.max(1, Math.floor(num('n', 1)));
const baseKinds = (Object.values(CreatureKind) as CreatureKind[]).filter((k) => !only || k === only);
const kinds = lineup > 1 && only ? Array.from({ length: lineup }, () => only as CreatureKind) : baseKinds;
const rigs: CreatureRig[] = [];
const spacing = num('gap', 1.9);
kinds.forEach((k, i) => {
  const look = lineup > 1 ? num('look', 1) + i * 7919 : q.has('look') ? num('look', 0) : undefined;
  const r = new CreatureRig(k, look);
  r.setSeed(0);
  r.root.position.x = (i - (kinds.length - 1) / 2) * spacing;
  r.root.rotation.y = yaw;
  scene.add(r.root);
  rigs.push(r);
});

const camera = new THREE.PerspectiveCamera(num('fov', close ? 32 : 30), innerWidth / innerHeight, 0.1, 200);
const view = q.get('view') ?? (close ? 'front' : 'row');
const target = new THREE.Vector3(0, close ? num('ty', 0.75) : 0.7, 0);
if (view === 'game') {
  const d = num('dist', 20);
  const p = (num('pitch', 55) * Math.PI) / 180;
  camera.position.set(0, Math.sin(p) * d, Math.cos(p) * d);
  target.set(0, 0.4, 0);
} else if (view === 'side') {
  camera.position.set(num('dist', 4.6), 1.3, 0.4);
} else if (view === 'back') {
  camera.position.set(0.6, 1.9, -num('dist', 3.2));
} else if (view === 'front') {
  camera.position.set(0.5, 1.5, num('dist', 4.4));
} else {
  camera.position.set(0, 4.2, num('dist', 15.5));
  target.set(0, 0.55, 0);
}
camera.lookAt(target);

const state = (time: number, dt: number): RigState => ({
  action,
  time,
  dt,
  moveSpeed: speed,
  selected: q.get('sel') === '1',
  showHp: q.get('hp') === '1',
  hpFrac: num('hpf', 0.7),
  level: num('lvl', 1),
  tint: (q.get('tint') as 'heal' | 'feast' | null) ?? null,
  carrying: q.get('carry') === '1',
  hostile: false,
});

const info = document.getElementById('info') as HTMLDivElement;
if (q.get('stats') === '1') {
  info.textContent = baseKinds.map((k) => `${k.padEnd(12)} ${JSON.stringify(rigStats(k))}`).join('\n');
}
(window as unknown as { __stats: unknown }).__stats = Object.fromEntries(baseKinds.map((k) => [k, rigStats(k)]));

function stepAll(time: number, dt: number): void {
  rigs.forEach((r, i) => {
    const s = state(time, dt);
    s.hostile = kinds[i].startsWith('hero');
    s.champion = q.get('champ') === '1';
    r.update(s);
  });
}

if (freeze !== null) {
  const atkAt = q.has('atk') ? freeze - Number(q.get('atk')) : -1;
  const hitAt = q.has('hit') ? freeze - Number(q.get('hit')) : -1;
  const h = 1 / 60;
  let t = 0;
  let firedA = false;
  let firedH = false;
  while (t < freeze) {
    if (!firedA && atkAt >= 0 && t >= atkAt) { rigs.forEach((r) => r.triggerAttack()); firedA = true; }
    if (!firedH && hitAt >= 0 && t >= hitAt) { rigs.forEach((r) => r.triggerHit()); firedH = true; }
    stepAll(t, h);
    t += h;
  }
  stepAll(freeze, 0);
  renderer.render(scene, camera);
  requestAnimationFrame(() => {
    renderer.render(scene, camera);
    (window as unknown as { __done: boolean }).__done = true;
  });
} else {
  const clock = new THREE.Clock();
  let time = 0;
  addEventListener('keydown', (e) => {
    if (e.key === 'a') rigs.forEach((r) => r.triggerAttack());
    if (e.key === 'h') rigs.forEach((r) => r.triggerHit());
  });
  const loop = (): void => {
    const dt = Math.min(0.05, clock.getDelta());
    time += dt;
    stepAll(time, dt);
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  };
  loop();
}

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
