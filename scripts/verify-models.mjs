// Run with node scripts/verify-models.mjs. No browser, device or GPU required.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const {outputFiles} = await build({
  stdin: {
    contents: `
      export { CreatureRig, rigStats } from './src/rendering/creatureRigs';
      export { roomPropGeo, heartPedestalGeo, heroGateGeo } from './src/rendering/props';
      export { CreatureKind, RoomType } from './src/game/types';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const models = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const { CreatureRig, CreatureKind, RoomType, roomPropGeo } = models;
const units = [...Object.values(CreatureKind), CreatureKind.HeroKnight];
const actions = 'idle walk dig work sleep eat attack pray held ko prisoner stunned cast'.split(' ');
let joints = 0, rendered = 0, variants = 0;
function geometry(g, rig) {
  const count = g.attributes.position.count;
  assert.ok(count > 0 && count % 3 === 0);
  for (const name of rig ? ['position','normal','rigLook','rigShade','rigEdge'] : ['position','normal','color']) {
    const a = g.getAttribute(name);
    assert.equal(a.count, count, name);
    assert.ok(a.array.every(Number.isFinite), name);
  }
}
for (const [index, kind] of units.entries()) {
  const champion = index === units.length - 1;
  const rig = new CreatureRig(kind, 91);
  const stats = models.rigStats(kind);
  joints += stats.joints;
  const seen = new Set();
  for (const part of rig.bp.parts) {
    seen.add(part.joint);
    geometry(part.geo, true);
  }
  // The body root drives the pose. Every other joint has its own geometry.
  assert.equal(seen.size, stats.joints - 1, kind);
  rendered += seen.size;
  assert.ok(stats.triangles < 27000, kind);
  for (const action of actions) {
    if (action === 'attack') rig.triggerAttack();
    for (let i = 0; i < 7; i++) {
      rig.update({action, time: i / 12, dt: 1/12, moveSpeed: action === 'walk' ? 3 : 0,
        selected: false, showHp: false, hpFrac: 1, level: 1, tint: null,
        carrying: true, hostile: kind.startsWith('hero'), champion});
      rig.root.updateMatrixWorld(true);
      rig.root.traverse(o => assert.ok(o.matrixWorld.elements.every(Number.isFinite), kind + '/' + action));
      assert.equal(rig.action, action);
    }
  }
  assert.equal(rig.isChampion, champion);
  rig.dispose();
}
function checkKit(kit) {
  assert.ok(kit && kit.matte);
  for (const g of Object.values(kit)) if (g) geometry(g, false);
}
for (const room of Object.values(RoomType).filter(n => typeof n === 'number' && n !== 0)) {
  for (let mask=0; mask<16; mask++) {
    const designs = new Set();
    for(let x=0;x<40 && designs.size<4;x++) designs.add(roomPropGeo(room,x,0,mask));
    assert.equal(designs.size,4);
    for (const kit of designs) checkKit(kit);
    variants += designs.size;
  }
  const centerpiece = roomPropGeo(room,0,0,15,true);
  checkKit(centerpiece);
  assert.notEqual(centerpiece,roomPropGeo(room,0,0,15));
}
checkKit(models.heartPedestalGeo());
checkKit(models.heroGateGeo());
console.log({models:units.length, joints, rendered, actions:actions.length, variants});
