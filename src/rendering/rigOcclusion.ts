import * as THREE from 'three';

/**
 * Bake soft contact shade where pieces of a joint meet. A joint has a fixed
 * local frame, so armour can move without leaving a shadow on another limb.
 * Only the resulting one-byte attribute survives in each shared blueprint.
 */
export function bakeRigOcclusion(parts: { joint: number; geo: THREE.BufferGeometry; shadow: boolean }[]): void {
  const groups = new Map<number, THREE.BufferGeometry[]>();
  for (const part of parts) {
    if (!part.shadow) {
      // Luminous and transparent pieces do not block the bake, but the
      // shared shader still expects a fully lit shade attribute on them.
      const light = new Uint8Array(part.geo.getAttribute('position').count).fill(255);
      part.geo.setAttribute('rigShade', new THREE.BufferAttribute(light, 1, true));
      continue;
    }
    const group = groups.get(part.joint) ?? [];
    group.push(part.geo);
    groups.set(part.joint, group);
  }
  const n = 56, layer = n * n;
  const occupied = new Uint8Array(layer * n);
  const bounds = new THREE.Box3();
  for (const group of groups.values()) {
    bounds.makeEmpty();
    for (const geo of group) bounds.union(geo.boundingBox!);
    const size = bounds.getSize(new THREE.Vector3());
    // Four empty cells on all sides keep the neighbourhood taps in bounds.
    const scale = (n - 9) / Math.max(size.x, size.y, size.z, 0.44);
    const { x, y, z } = bounds.min;
    const cell = (a: number, b: number, c: number) =>
      Math.round((a - x) * scale) + 4 + n * (Math.round((b - y) * scale) + 4)
      + layer * (Math.round((c - z) * scale) + 4);
    occupied.fill(0);
    for (const geo of group) {
      const pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        occupied[cell(pos.getX(i), pos.getY(i), pos.getZ(i))] = 1;
      }
    }
    // Count nearby surface samples on the outward side of each vertex.
    for (const geo of group) {
      const pos = geo.getAttribute('position'), norm = geo.getAttribute('normal');
      const values = new Uint8Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        const k = cell(pos.getX(i) + norm.getX(i) * 2.15 / scale,
          pos.getY(i) + norm.getY(i) * 2.15 / scale, pos.getZ(i) + norm.getZ(i) * 2.15 / scale);
        let hits = 0;
        for (let a = k - layer; a <= k + layer; a += layer) {
          for (let b = a - n; b <= a + n; b += n) {
            hits += occupied[b - 1] + occupied[b] + occupied[b + 1];
          }
        }
        values[i] = Math.round(255 - 116 * hits / (hits + 4));
      }
      geo.setAttribute('rigShade', new THREE.BufferAttribute(values, 1, true));
    }
  }
}
