import * as THREE from 'three';
import { surface } from './pbr';

/** A scalable turntable. Its lip stays below the lowest surface of the diorama. */
export function studioStage(scene: THREE.Scene): THREE.Group {
  const sky = document.createElement('canvas');
  sky.width = sky.height = 768;
  const ctx = sky.getContext('2d')!;
  const halo = ctx.createRadialGradient(413, 325, 24, 413, 325, 465);
  halo.addColorStop(0, '#3c536c');
  halo.addColorStop(0.54, '#192435');
  halo.addColorStop(1, '#060910');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 768, 768);
  for (let i = 0; i < 175; i++) {
    const t = i * 173.21;
    ctx.fillStyle = i % 4 ? '#ffe4bd44' : '#ffa65aaa';
    ctx.fillRect(384 + 383 * Math.sin(t), 384 + 383 * Math.cos(t * 5.43), 0.7, 0.7 + i % 3);
  }
  const back = new THREE.CanvasTexture(sky);
  back.colorSpace = THREE.SRGBColorSpace;
  scene.background = back;
  scene.environmentIntensity = 0.27;
  scene.add(new THREE.HemisphereLight(0xb4d3ff, 0x593340, 0.58));
  const key = new THREE.DirectionalLight(0xffecd0, 2.25);
  key.position.set(0, 6, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.00022;
  key.shadow.normalBias = 0.006;
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.1, far: 22 });
  key.shadow.camera.updateProjectionMatrix();
  const rim = new THREE.DirectionalLight(0x6bdcff, 3.4);
  rim.position.set(2, 3, -6);
  const kick = new THREE.DirectionalLight(0xff8040, 1.65);
  kick.position.set(-5, 1, -1);
  scene.add(key, rim, kick);
  const base = new THREE.Group();
  const stone = surface('marble');
  const deck = new THREE.MeshStandardMaterial({
    map: stone.map, normalMap: stone.normalMap, normalScale: new THREE.Vector2(0.26, 0.26),
    color: 0x4b586a, roughness: 0.64, metalness: 0.22,
  });
  const bronze = new THREE.MeshStandardMaterial({ color: 0xdb9755, metalness: 0.8, roughness: 0.31 });
  const black = new THREE.MeshStandardMaterial({ color: 0x182132, metalness: 0.45 });
  const enamel = new THREE.MeshBasicMaterial({ color: 0xffbb6c });
  function step(r: number, y: number, h: number, mat: THREE.Material) {
    const piece = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.009, h, 96), mat);
    piece.position.y = y - h / 2;
    piece.receiveShadow = true;
    base.add(piece);
  }
  step(1, 0, 0.048, deck);
  step(1.01, -0.048, 0.015, bronze);
  step(0.987, -0.063, 0.085, black);
  step(1.028, -0.148, 0.021, bronze);
  step(1.05, -0.169, 0.1, black);
  for (const r of [0.71, 0.737, 0.904, 0.974]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r, r === 0.904 ? 0.01 : 0.004, 6, 128), bronze);
    rim.rotation.x = Math.PI / 2;
    base.add(rim);
  }
  const mark = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1), enamel, 96);
  const stamp = new THREE.Object3D();
  for (let i = 0; i < mark.count; i++) {
    const a = i * Math.PI / 48, major = i % 8 === 0;
    stamp.position.set(Math.sin(a) * 0.82, 0.003, Math.cos(a) * 0.82);
    stamp.rotation.y = a;
    stamp.scale.set(major ? 0.032 : 0.005, 0.006, major ? 0.087 : i % 2 ? 0.016 : 0.035);
    stamp.updateMatrix();
    mark.setMatrixAt(i, stamp.matrix);
  }
  base.add(mark);
  scene.add(base);
  return base;
}
