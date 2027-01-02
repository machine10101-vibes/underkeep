// System interactions on a controlled patch of floor. Run in measure mode on a prior release.
mode => {
  const g=window.__underkeep, results=[], metrics={};
  const check=(key,got,want=true)=>{
    metrics[key]=got;
    if(mode!=='measure' && got!==want) throw Error(key+' expected '+want+', got '+got);
    results.push(key);
  };
  const tile=(i,j=0)=>g.grid.get(20+i,20+j);
  const spawn=(type,i,j=0)=>g.spawnCreature(type,20+i,20+j);
  const reset=()=>{
    g.hud.closePanels();g.hud.hideOverlay();g.hud.closeModal();
    localStorage.setItem('underkeep-layout','basin');g.resetRuntimeState();g.startFresh(false);
    for(const c of g.creatures)c.alive=false;
    for(const t of g.grid.tiles){t.mark=0;t.room=0;if(t.kind===3)t.explored=false;}
    for(let i=-6;i<=6;i++)for(let j=-5;j<=5;j++)if(i||j)
      Object.assign(tile(i,j),{kind:4,door:0,trap:0,explored:true,fortified:false});
    Object.assign(g,{time:500,gold:450,mana:100,saveHold:false});
  };
  const key='underkeep-save-v1';
  const round=n=>+n.toFixed(6);
  const actor=(kind,i,job)=>Object.assign(spawn(kind,i),{job,jobTarget:{x:20+i,y:20}});
  const read=()=>JSON.parse(localStorage.getItem(key));
  const restore=()=>{g.hud.hideOverlay();g.resetRuntimeState();return g.bootFromSaveOrFresh();};
  // Timed effects run on simulation time, even in the Hand or a rescue.
  reset();
  const held=spawn('rattlekin',1);
  g.pickUp(held);
  Object.assign(held,{hunger:48,stunTimer:.6,slowTimer:2,hasteFor:2,speedBuff:2,
    attackCooldown:1.1,prayerBuff:2,bloodedFor:2,sulkFor:2,skillCooldown:2});
  const patient=spawn('emberling',2);
  Object.assign(patient,{hp:1,knockedOut:true,stunTimer:1,hasteFor:2,speedBuff:2,slowTimer:2});
  g.setSimSpeed(0);g.update(.05);
  check('Pause freezes carried buffs',held.hasteFor,2);
  g.setSimSpeed(3);
  for(let i=0;i<8;i++)g.update(.05);
  for(const field of ['slowTimer','speedBuff','hasteFor','bloodedFor','sulkFor','skillCooldown','prayerBuff'])
    check('Hand clock '+field,round(held[field]),.8);
  check('Hand releases stun',held.stunTimer,0);
  check('Hand releases swing cooldown',held.attackCooldown,0);
  check('No held job or hunger ticks',held.held && held.hunger===48 && held.job==='idle');
  check('Casualty debuffs expire',!patient.stunTimer && round(patient.slowTimer)===.8);
  check('Casualty boost expires',round(patient.hasteFor)===.8 && round(patient.speedBuff)===.8);
  check('Casualty remains down',patient.knockedOut && patient.hp===1);
  g.handleEscape();g.saveNow();restore();
  check('Carried status across reload',round(g.creatures.find(c=>c.kind==='rattlekin').speedBuff),.8);

  reset();
  const guard=spawn('rattlekin',1);
  tile(2).room=4;
  g.saveNow();g.pickUp(guard);g.dropHeldAt(22,20);
  check('Immediate training checkpoint',read().creatures.some(c=>c.x===22 && c.orderedTraining));
  g.selectCreature(guard);g.issueAttackMove(24,20);
  check('Immediate squad checkpoint',read().creatures.some(c=>c.job==='attack' && c.jobTarget?.x===24));
  tile(2).room=6;g.pickUp(guard);g.dropHeldAt(22,20);
  check('Portal dismissal persisted',!read().creatures.some(c=>c.kind==='rattlekin'));
  reset();
  const worker=spawn('scrabbler',1);
  g.saveNow();g.pickUp(worker);g.dropHeldAt(20,20);
  check('Heart refund persisted',read().gold===g.gold && !read().creatures.length);
  reset();
  const captive=spawn('hero_knight',1);
  Object.assign(captive,{hp:1,knockedOut:true});
  tile(2).room=9;g.saveNow();g.pickUp(captive);g.dropHeldAt(22,20);
  check('Prison transfer persisted',read().creatures[0].isPrisoner);
  tile(-2).room=10;g.pickUp(captive);g.dropHeldAt(18,20);
  check('Conversion transfer persisted',read().creatures[0].convertProgress,25);
  reset();
  const ko=spawn('rattlekin',1);Object.assign(ko,{knockedOut:true,hp:1,mood:42});
  g.slap(ko);check('Downed units ignore slap',ko.mood===42 && !ko.stunTimer);
  tile(2).room=2;g.saveNow();g.pickUp(ko);g.dropHeldAt(22,20);
  check('Bed rescue persisted',read().creatures[0].job==='sleep' && !read().creatures[0].knockedOut);

  reset();
  tile(1).room=14;
  const guest=actor('rattlekin',1,'gamble');guest.mood=35;guest.workTimer=3.15;
  g.updateMinionJob(guest,.15,true);
  check('Wager retains elapsed fraction',round(guest.workTimer),.1);
  check('Only one stake settled',Math.abs(g.gold-450),8);
  tile(2).room=12;
  const priest=actor('rattlekin',2,'pray');priest.mood=5;priest.workTimer=3.45;
  g.updateMinionJob(priest,.15,true);
  check('Prayer retains elapsed fraction',round(priest.workTimer),.1);

  reset();
  const vessel=spawn('rattlekin',2);
  g.enterPossession(vessel);g.mana=100;
  g.musterMinions();
  check('Muster skips possessed fighter',g.mana===100 && vessel.job==='idle');
  g.exitPossession(true);
  const close=spawn('hero_knight',4);
  for(const n of g.grid.neighbors4(close.x,close.y))n.kind=0;
  const far=spawn('hero_knight',-3);
  g.musterMinions();
  check('Muster chooses reachable raider',vessel.jobTarget?.x===far.x && vessel.path.length>0);
  check('Muster persisted',read().mana===g.mana && read().creatures[0].job==='attack');

  reset();spawn('scrabbler',1);
  const legacy=g.buildSave();
  const gate=g.grid.gatePos;
  delete legacy.layout;
  Object.assign(legacy.tiles[40*gate.y+gate.x],{kind:4,door:1});
  localStorage.setItem('underkeep-layout','stair');
  g.resetRuntimeState();g.applySave(legacy);
  check('Legacy layout defaults to Basin',g.grid.layout,'basin');
  check('Legacy gate preserves door',g.grid.get(gate.x,gate.y).kind,4);

  // Legacy keeps without an arch may have disconnected pockets north of the road.
  reset();
  for(const t of g.grid.tiles)if(t.kind!==5)Object.assign(t,{kind:0,room:0,door:0});
  for(let j=-6;j<0;j++)tile(0,j).kind=4;
  tile(0,-6).room=1;
  tile(0,-17).kind=4;
  g.grid.restorePortalPos();g.grid.restoreHeroGate();
  check('Missing Portal clears minimap',!g.grid.portalPos.x && !g.grid.portalPos.y);
  const exit=g.escapeTile();
  check('Raider exit avoids sealed vault',exit.x===20 && exit.y===15);
  g.wavesCleared=1;g.heroWaveTimer=0;g.updateHeroWave(.05);
  check('Raid reaches Heart from old map',g.activeRaiders().length>0 &&
    g.activeRaiders().every(c=>!!g.grid.findPath(c.x,c.y,20,20)));
  tile(-4,2).room=tile(4,2).room=6;g.grid.restorePortalPos();
  check('Split Portal marks real chamber',g.grid.get(g.grid.portalPos.x,g.grid.portalPos.y).room,6);

  reset();spawn('scrabbler',1);g.gold=330;g.saveNow();
  const good=localStorage.getItem(key);
  for(const [label,damage] of [
    ['duplicate Heart',s=>s.tiles[29].kind=5],
    ['invalid map layout',s=>s.layout='other'],
    ['invalid bed',s=>s.creatures[0].bedKey='20,20,1'],
    ['negative status',s=>s.creatures[0].speedBuff=-1],
    ['broken job',s=>s.creatures[0].job='unrecognized'],
    ['invalid mood',s=>s.creatures[0].mood='unknown'],
    ['invalid corpse',s=>s.corpses=[{x:-1,y:2,timer:0,fromHero:true}]],
  ]){
    const bad=JSON.parse(good);bad.gold=413;damage(bad);
    localStorage.setItem(key+'-previous',good);
    localStorage.setItem(key,JSON.stringify(bad));
    check('Restore backup for '+label,restore() && g.gold===330);
  }
  g.saveNow();
  return mode==='measure'?metrics:results;
}
