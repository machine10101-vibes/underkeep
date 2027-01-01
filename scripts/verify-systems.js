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
  const act=(kind,i,job,extra={})=>Object.assign(spawn(kind,i),{job,jobTarget:{x:20+i,y:20},...extra});
  const reload=()=>{const save=JSON.parse(JSON.stringify(g.buildSave()));g.resetRuntimeState();g.applySave(save);};
  const seal=i=>{for(const t of g.grid.neighbors4(20+i,20))t.kind=0;};
  const round=n=>+n.toFixed(5);
  const reset=()=>{
    g.hud.closePanels();g.hud.hideOverlay();g.hud.closeModal();
    localStorage.setItem('underkeep-layout','basin');g.resetRuntimeState();g.startFresh(false);
    for(const c of g.creatures)c.alive=false;
    for(const t of g.grid.tiles){t.mark=0;t.room=0;if(t.kind===3)t.explored=false;}
    for(let i=-6;i<=6;i++)for(let j=-5;j<=5;j++)if(i||j)
      Object.assign(tile(i,j),{kind:4,door:0,trap:0,explored:true,fortified:false});
    Object.assign(g,{time:500,gold:450,mana:100});
  };
  const tick=dt=>{g.time+=dt;g.assignJobs(dt);g.updateCreatures(dt);};

  for(const [kind,rooms] of [
    ['rattlekin',[2,2,3]],['gravemage',[2,2,5,5]],['emberling',[2,2,2,4,4]],
    ['forgebrute',[2,2,2,8,8,8,8]],['ironhide',[2,2,2,2,3,3,3,3,13]]
  ]){
    reset();
    tile(-1).room=6;
    rooms.forEach((room,i)=>{tile(1+i%4,1+Math.floor(i/4)).room=room;});
    spawn('skitterwing',-1);
    if(kind==='ironhide')spawn('rattlekin',1);
    for(const name of Object.keys(g.attracted))g.attracted[name]=true;
    const rnd=Math.random;
    try{
      Math.random=()=>.99;
      g.updatePortal(30);
      const count=()=>g.creatures.filter(c=>c.alive && c.kind===kind).length;
      check(kind+' returns at listed requirements',count(),1);
      g.updatePortal(.05);
      check(kind+' no instant duplicate',count(),1);
    }finally{Math.random=rnd;}
  }
  reset();tile(-1).room=6;
  for(const i of [1,2,3])tile(i).room=2;
  tile(1,1).room=tile(2,1).room=4;
  g.gold=199;spawn('skitterwing',1);g.attracted.skitterwing=true;g.attracted.emberling=true;
  g.updatePortal(30);
  check('no replacement below gold requirement',g.attractedCount(),1);

  for(const reason of ['knocked out','held','isolated','working']){
    reset();
    const w=spawn('scrabbler',1),smith=spawn('forgebrute',4);
    tile(1).room=8;
    if(reason==='knocked out')smith.knockedOut=true;
    if(reason==='held')g.pickUp(smith);
    if(reason==='isolated')seal(4);
    g.assignJobs(.05);
    check('workshop fallback with smith '+reason,w.job==='craft',reason!=='working');
    if(reason!=='working'){
      for(let k=0;k<140;k++)tick(.05);
      check('basic kit finished with smith '+reason,g.doorKits+g.sentryKits>0);
      check('worker cannot forge spikes '+reason,g.spikeKits,0);
    }
  }
  reset();tile(1).room=8;
  const labor=act('scrabbler',1,'craft',{workTimer:4});
  Object.assign(tile(2),{kind:1,mark:1});
  g.assignJobs(.05);
  check('mine uses fresh timer',labor.workTimer,0);
  tile(2).mark=0;
  reload();g.assignJobs(.05);
  check('interrupted kit after reload',round(g.creatures[0].workTimer),4);

  for(const reason of ['sealed food','full lair','food accessible','bed accessible']){
    reset();tile(1).room=5;
    const mage=act('gravemage',1,'research');
    if(reason.includes('food')){tile(4).room=3;mage.hunger=80;if(reason==='sealed food')seal(4);}
    else{tile(4).room=2;mage.sleepNeed=85;if(reason==='full lair')g.assignSleep(spawn('rattlekin',4));}
    for(let k=0;k<5;k++)tick(.1);
    if(reason.endsWith('accessible'))check('research break '+reason,mage.job,reason.includes('food')?'eat':'sleep');
    else check('research continues '+reason,round(g.researchProgress),6);
  }
  reset();tile(1).room=14;tile(2).room=3;g.hatcheryFood=6;
  const gambler=act('rattlekin',1,'gamble',{hunger:85,mood:45,workTimer:3.19});
  tick(.05);
  check('hungry gambler breaks for meal',gambler.job,'eat');
  check('no last wager on break',g.gold,450);
  reset();tile(1).room=13;tile(2).room=2;
  const unpaid=spawn('rattlekin',1);
  Object.assign(unpaid,{level:4,trainNeed:80});
  g.gold=0;g.payWages(48);g.gold=500;g.assignJobs(.05);
  check('unpaid veteran skips pit',unpaid.job==='train',false);
  g.updateMoods(42);g.assignJobs(.05);
  check('unpaid until payday',unpaid.job==='train',false);
  g.payWages(48);g.assignJobs(.05);
  check('paid veteran resumes',unpaid.job,'train');

  reset();
  const line=spawn('rattlekin',1);
  spawn('hero_knight',-1);g.updateMoods(.05);
  const morale=line.mood;
  reload();g.updateMoods(.05);
  check('rival penalty once across reload',round(g.creatures[0].mood-morale),-.075);
  reset();
  const target=spawn('hero_knight',1);g.imprisonCreature(target,21,20);tile(1).room=10;
  tile(4).room=10;
  const witch=spawn('thornwitch',4);
  g.updatePrisonEconomy(1);
  check('separate chamber conversion',target.convertProgress,9);
  check('separate chamber no confession',target.confessAcc,0);
  tile(2).room=tile(3).room=10;witch.stunTimer=1;
  const prev=target.convertProgress;
  g.updatePrisonEconomy(1);
  check('stunned witch cannot assist',target.convertProgress-prev,9);
  witch.stunTimer=0;target.confessAcc=0;
  const start=g.heroWaveTimer,before=target.convertProgress;
  g.updatePrisonEconomy(4);
  check('connected chamber bonus',target.convertProgress-before,60);
  check('confession delay',g.heroWaveTimer-start,20);
  g.updatePrisonEconomy(.1);check('single confession',g.heroWaveTimer-start,20);
  reset();
  tile(1).room=10;
  const stray=spawn('hero_knight',3);g.imprisonCreature(stray,23,20);
  g.updatePrisonEconomy(1);
  check('no conversion outside either room',stray.convertProgress,0);

  reset();g.spawnCorpse(22,20,false);g.updatePrisonEconomy(35);
  reload();tile(1).room=11;g.updatePrisonEconomy(1);
  check('decay never counts as revival',g.corpses.length,1);
  g.updatePrisonEconomy(7);check('yard completes revival',g.creatures.filter(c=>c.alive && c.kind==='bonewretch').length,1);
  reset();tile(1).room=11;g.spawnCorpse(22,20,false);
  g.updatePrisonEconomy(3);tile(1).room=0;g.updatePrisonEconomy(20);
  reload();tile(1).room=11;g.updatePrisonEconomy(4);
  check('yard construction keeps only work done',g.corpses[0]?.timer??-1,7);
  g.updatePrisonEconomy(1);check('yard resumes once',g.corpses.length,0);
  reset();g.spawnCorpse(21,20,false);g.updatePrisonEconomy(159);
  reload();g.updatePrisonEconomy(1);
  check('unattended remains expire',g.corpses.length,0);

  for(const [state,speed,slow,stun,seconds] of [
    ['haste',.075,0,0,.21],['snare',0,.075,0,.11625],['stun',0,0,.075,.075],['overlap',.1,.05,0,.1895]
  ]){
    const walk=(n)=>{
      reset();const w=spawn('scrabbler',-3),start=w.wx;
      Object.assign(w,{speedBuff:speed,slowTimer:slow,stunTimer:stun,job:'wander',jobTarget:{x:23,y:20}});
      w.setPath(g.grid.findPath(w.x,w.y,23,20));
      for(let k=0;k<n;k++)g.updateCreatures(.15/n);
      return round((w.wx-start)/(2*w.speed));
    };
    check(state+' partial tick',walk(1),seconds);
    check(state+' smaller ticks',walk(6),seconds);
  }
  reset();
  tile(1).room=tile(4).room=10;
  const posted=spawn('thornwitch',1);
  const guest=spawn('hero_knight',4);g.imprisonCreature(guest,24,20);
  g.assignJobs(.05);
  check('staff occupied chamber first',posted.jobTarget?.x,24);
  for(let i=0;i<50;i++)tick(.05);
  check('witch reaches occupied chamber',posted.x,24);
  g.pickUp(guest);g.dropHeldAt(21,20);
  g.assignJobs(.05);
  check('witch follows moved captive',posted.jobTarget?.x,21);
  for(const layout of ['basin','cleft','stair']){
    reset();localStorage.setItem('underkeep-layout',layout);g.resetRuntimeState();g.startFresh(false);
    const p=g.grid.gatePos,f=g.grid.gateForward;
    const entrance=g.grid.get(p.x+f.x,p.y+f.y);
    Object.assign(entrance,{kind:4,door:1,room:0});
    for(const t of g.grid.neighbors4(p.x,p.y))if(t!==entrance)t.kind=0;
    g.time=600;g.heroWaveTimer=0;g.updateHeroWave(.05);
    const party=g.activeRaiders();
    check(layout+' gate admits full party',party.length,2);
    check(layout+' no spawning on a door',party.every(h=>!g.grid.blocksHero(h.x,h.y)));
    check(layout+' closed entrance holds formation',party.every(h=>h.x===p.x && h.y===p.y));
    g.assignJobs(.05);
    check(layout+' gate attackers bash door',g.doorIntegrity(entrance.x,entrance.y)<100);
  }
  reset();
  const legacy=g.buildSave();
  legacy.corpses=[{x:22,y:20,timer:12,fromHero:false}];
  g.resetRuntimeState();g.applySave(legacy);tile(1).room=11;g.updatePrisonEconomy(.1);
  check('old unattended save cannot skip revival',g.corpses.length,1);
  reset();
  g.spawnCorpse(22,20,false);
  Object.assign(g,{raidConfirmUntil:performance.now()+5000,templePrayCount:2,saveAcc:3.9,resumeSpeed:3});
  g.keys.add('w');g.resetRuntimeState();
  check('reset clears remains',g.corpses.length,0);
  check('reset clears raid confirmation',g.raidConfirmUntil,0);
  check('reset clears prayer bonus',g.templePrayCount,0);
  check('reset clears keys',g.keys.size,0);
  check('reset clears autosave timer',g.saveAcc,0);
  check('reset clears previous pace',g.resumeSpeed,1);
  return mode==='measure'?metrics:results;
}
