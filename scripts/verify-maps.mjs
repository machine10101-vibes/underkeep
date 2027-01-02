// Test every layout with repeatable rock, ore and hazard rolls.
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles} = await build({
  stdin: {
    contents: "export {Grid} from './src/game/Grid'; export {TileKind} from './src/game/types';",
    resolveDir: process.cwd()
  },
  bundle: true, write: false, platform: 'node', format: 'esm'
});
const {Grid,TileKind: K} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

function flood(grid, kinds) {
  const {x,y}=grid.heartPos;
  const tiles=new Set([grid.get(x,y)]);
  for (const t of tiles) {
    for (const n of grid.neighbors4(t.x,t.y)) if (kinds.includes(n.kind)) tiles.add(n);
  }
  return tiles;
}

for (const layout of ['basin','cleft','stair']) {
  globalThis.localStorage = {
    getItem: key => key==='underkeep-layout' ? layout : null,
    removeItem() {}
  };
  for (let seed=1; seed<=400; seed++) {
    let state=seed;
    Math.random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
    const grid=new Grid(40,40);
    const {heartPos:h,gatePos:gate,portalPos:portal}=grid;
    const label=layout+' seed '+seed;
    assert.equal(grid.layout,layout);
    assert.deepEqual([gate.x-h.x,gate.y-h.y],{basin:[0,-16],cleft:[16,0],stair:[0,16]}[layout],label);
    assert.equal(grid.countClaimed(),40,label+' initial territory');
    const road=grid.get(gate.x+Math.sign(h.x-gate.x),gate.y+Math.sign(h.y-gate.y));
    assert.deepEqual([road.kind,road.claimOrder],[K.Dirt,'canceled'],label+' optional approach claim');
    assert.equal(grid.tiles.filter(t=>t.kind===K.HeroGate).length,1,label+' single arch');
    assert.equal(grid.findPath(gate.x,gate.y,h.x,h.y,{forHero:true})?.length,17,label+' 16 steps including both endpoints');
    assert.ok(!grid.get(portal.x,portal.y).explored,label+' buried portal');
    assert.ok(grid.findPath(h.x,h.y,gate.x,gate.y),label+' gate road');
    const starter=flood(grid,[K.Gold,K.Claimed,K.Heart]);
    const veins=[...starter].filter(t=>t.kind===K.Gold && t.goldAmount>0 &&
      Math.max(Math.abs(t.x-h.x),Math.abs(t.y-h.y))<=4);
    assert.ok(veins.length>=16,label+' starter veins');
    assert.ok(grid.tiles.every(t=>!t.goldAmount || t.kind===K.Gold || t.kind===K.Gem),label+' buried ore');
    assert.equal(grid.tiles.filter(t=>t.kind===K.Gem).length,5,label+' gem seam');
    const reach=flood(grid,[K.Earth,K.Gold,K.Dirt,K.Claimed,K.Heart]);
    assert.ok(reach.has(grid.get(portal.x,portal.y)),label+' portal');
    assert.ok([...reach].some(t=>grid.neighbors4(t.x,t.y).some(n=>n.kind===K.Gem)),label+' reachable gems');
  }
  console.log(layout, 'passed 400 seeds');
}
