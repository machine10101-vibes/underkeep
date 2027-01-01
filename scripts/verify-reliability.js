// Repeat these scenarios against a built game. "measure" records the old behavior without asserting it.
mode => {
  const g=window.__underkeep, results=[], measurements={};
  function expect(name,value,expected) {
    measurements[name]=value;
    if (mode!=='measure' && value!==expected) throw Error(name+' got '+JSON.stringify(value)+' expected '+expected);
    results.push(name);
  }
  function fresh(layout='basin') {
    g.hud.closePanels();g.hud.hideOverlay();g.hud.closeModal();
    localStorage.setItem('underkeep-layout',layout);
    g.resetRuntimeState();g.startFresh(false);
    for(const c of g.creatures)c.alive=false;
    g.time=999;
    g.saveHold=false;
  }
  const t=(i,j=0)=>g.grid.get(20+i,20+j);
  const spawn=(kind,i,j=0)=>g.spawnCreature(kind,20+i,20+j);
  function step(n){
    for(let i=0;i<n;i++){g.time+=.05;g.assignJobs(.05);g.updateCreatures(.05);}
  }
  function arena(){
    fresh();
    for(let i=-7;i<=7;i++)for(let j=-6;j<=6;j++)if(i||j)
      Object.assign(t(i,j),{kind:4,room:0,door:0,trap:0,mark:0,fortified:false,explored:true});
  }
  for(const layout of ['basin','cleft','stair']){
    fresh(layout);
    const {x,y}=g.grid.gateForward;
    expect(layout+' generated',g.grid.layout,layout);
    g.heroWaveTimer=0;g.updateHeroWave(.05);
    step(230);
    expect(layout+' open attack',g.heartHp<500,true);
    fresh(layout);
    for(const tile of g.grid.tiles)if(tile.kind!==5 && tile.kind!==12)Object.assign(tile,{kind:0,room:0});
    for(let i=1;i<8;i++) Object.assign(t(-i*x,-i*y),{kind:4,fortified:false});
    const door=t(-3*x,-3*y);
    door.door=1;
    const hero=spawn('hero_knight',-7*x,-7*y);
    step(55);
    expect(layout+' door approached',Math.abs(hero.x-20)+Math.abs(hero.y-20),4);
    expect(layout+' first bash',g.doorIntegrity(door.x,door.y)<100,true);
    expect(layout+' no clipping',door.door,1);
    step(225);
    expect(layout+' breach and attack',!door.door && g.heartHp<500,true);
  }
  arena();
  const digger=spawn('scrabbler',-4);
  digger.setPath(g.grid.findPath(16,20,19,20));
  t(-3).kind=0;
  g.stepOrSidestep(digger,.5);
  expect('collapsed path blocked',digger.x,16);
  const thief=spawn('hero_archer',1);
  thief.setPath(g.grid.findPath(21,20,23,20,{forHero:true}));
  t(2).door=1;
  g.stepOrSidestep(thief,.45);
  expect('shut door blocks cached path',thief.x,21);
  arena();
  const scout=spawn('rattlekin',-2);
  spawn('hero_knight',-4);
  for(const p of g.grid.neighbors4(16,20))p.kind=0;
  const reachable=spawn('hero_knight',3);
  expect('ignore isolated combat bait',g.pickFightTarget(scout)===reachable,true);
  const helper=spawn('scrabbler',-2,1);
  g.assignJobs(.05);
  expect('worker ignores isolated threat',helper.job==='fight'||helper.job==='flee',false);
  arena();
  const intruder=spawn('hero_knight',5);
  spawn('ironhide',5,2);
  for(const p of g.grid.neighbors4(25,22))p.kind=0;
  step(100);
  expect('bypass inaccessible defender',g.heartHp<500,true);
  arena();
  t(1).room=9;t(2).room=10;
  const captive=spawn('hero_knight',1);
  g.imprisonCreature(captive,21,20);g.pickUp(captive);
  g.updatePrisonEconomy(1);
  expect('held ransom',captive.ransomPaid,0);
  expect('held conversion',captive.convertProgress,0);
  captive.convertProgress=99;g.updatePrisonEconomy(1);
  expect('held captive survives',captive.alive,true);
  if(captive.alive){
    g.dropHeldAt(22,20);g.updatePrisonEconomy(1);
    expect('conversion on release',!captive.alive && !g.held,true);
  }
  arena();
  const first=spawn('rattlekin',1),second=spawn('ironhide',-1);
  g.pickUp(first);g.pickUp(second);
  expect('one creature in Hand',g.creatures.filter(c=>c.held).length,1);
  arena();
  t(1).room=2;
  const resident=spawn('rattlekin',1);
  for(let i=0;i<3;i++)spawn('scrabbler',-1,i);
  resident.mood=60;g.updateMoods(1);
  expect('workers do not occupy beds',resident.mood,62);
  g.assignSleep(resident);
  resident.job='idle';resident.mood=0;
  const rnd=Math.random;
  try{Math.random=()=>0;g.updateMoods(.1);}finally{Math.random=rnd;}
  expect('departing minion frees bed',g.bedOwners.size,0);
  arena();
  const fighter=spawn('rattlekin',1);
  t(1).room=2;fighter.mood=100;g.gold=0;
  g.payWages(48);
  g.updateMoods(48);
  const saved=g.buildSave();g.applySave(saved);
  g.payWages(48);
  expect('consecutive unpaid walkout across save',g.creatures.filter(c=>c.alive).length,0);
  arena();
  const paid=spawn('rattlekin',1);
  g.gold=0;g.payWages(48);g.gold=500;g.payWages(48);g.gold=0;g.payWages(48);
  expect('paid shift breaks missed pay streak',paid.alive,true);
  arena();
  t(1).room=3;g.hatcheryFood=0.09;
  const eater=spawn('rattlekin',1);
  Object.assign(eater,{job:'eat',jobTarget:{x:21,y:20},hunger:80});
  g.updateMinionJob(eater,.15,true);
  expect('partial meal hunger',Number(eater.hunger.toFixed(2)),75.3);
  arena();
  const leech=spawn('nightleech',1),target=spawn('hero_knight',2);
  Object.assign(target,{ward:120,isChampion:true});
  leech.hp=30;leech.hunger=70;
  g.doCombat(leech,.05);
  expect('ward blocks life drain',leech.hp,30);
  expect('ward blocks feeding',leech.hunger,70);
  const witch=spawn('thornwitch',2,1);
  witch.hp=25;g.doCombat(witch,.05);
  expect('ward blocks thornwitch healing',witch.hp,25);
  target.ward=0;target.hp=1;leech.attackCooldown=0;
  g.doCombat(leech,.05);
  expect('drain capped to lost health',Number(leech.hp.toFixed(2)),30.45);
  arena();
  t(1).room=11;g.researchRank=4;
  const down=spawn('nightleech',1);
  Object.assign(down,{hp:1,knockedOut:true});
  g.updateGraveRite(1);
  expect('no healing while unconscious',down.hp,1);
  arena();
  const guard=spawn('ironhide',1);
  g.possessed=guard;g.walkOut(guard,'Departure');
  expect('departure ends possession',g.possessed===null,true);
  arena();
  g.heartHp=0;g.wavesCleared=2;g.heroWaveSpawned=true;
  g.updateHeroWave(.05);g.checkHeart();
  expect('Heart loss precedes final clear',g.gameOver && !g.won,true);
  arena();
  g.gold=2500;g.checkMissionWin();
  expect('gold victory',g.gameOver && g.won,true);
  arena();
  g.wavesCleared=2;g.heroWaveSpawned=true;g.updateHeroWave(.05);
  expect('third raid victory',g.gameOver && g.won,true);
  arena();
  g.heroWaveSpawned=true;g.wavesCleared=0;
  g.applySave(g.buildSave());
  expect('first clear recovery timer',g.heroWaveTimer,110);
  return mode==='measure' ? measurements : results;
}
