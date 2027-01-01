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
  const reload=()=>{const save=JSON.parse(JSON.stringify(g.buildSave()));g.resetRuntimeState();g.applySave(save);};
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

  const order=(c,job,i,workTimer=0)=>Object.assign(c,{job,jobTarget:{x:20+i,y:20},workTimer});
  const tap=i=>g.handlePrimaryAt(20+i,20,g.grid.tileToWorld(20+i,20));
  for(const [job,kind,mark,done] of [['fortify',1,3,'fortified'],['claim',3,2,'claimedProgress']]){
    reset();
    const w=spawn('scrabbler',1);
    Object.assign(tile(2),{kind,mark,claimedProgress:0});
    order(w,job,2,.1);
    Object.assign(tile(-4),{kind:1,mark:job==='claim'?3:1});
    for(const t of g.grid.neighbors4(16,20)) t.kind=0;
    tick(.05);
    check(job+' survives inaccessible order',w.job,job);
    for(let i=0;i<35;i++)tick(.05);
    check(job+' completes despite inaccessible order',!!tile(2)[done]);
  }
  reset();
  const miner=spawn('scrabbler',1);
  Object.assign(tile(2),{kind:11,mark:1});
  Object.assign(tile(-2),{kind:1,mark:3});
  g.assignJobs(.05);
  check('finite fortification before infinite seam',miner.job,'fortify');
  for(let i=0;i<120;i++)tick(.05);
  check('wall finished beside active gem seam',tile(-2).fortified);
  check('gem mining resumes',miner.goldCarried>0 || g.gold>450);
  reset();
  const builder=spawn('scrabbler',1);
  Object.assign(tile(2),{kind:1,mark:3});
  order(builder,'fortify',2,.2);
  Object.assign(tile(-2),{kind:1,mark:1});
  g.assignJobs(.05);
  check('reachable tunnel takes priority',builder.job,'dig');
  check('tunnel uses fresh timer',builder.workTimer,0);
  reset();
  const expansion=spawn('scrabbler',1);
  Object.assign(tile(3),{kind:3,explored:true});
  Object.assign(tile(-4),{kind:3,explored:true});
  for(const t of g.grid.neighbors4(23,20)) t.kind=0;
  Object.assign(tile(4),{kind:4});
  for(const t of g.grid.neighbors4(24,20))if(t!==tile(3))t.kind=0;
  g.assignJobs(.05);
  check('expand past disconnected dirt',expansion.jobTarget?.x??-1,16);
  reset();
  const defender=spawn('scrabbler',0);
  const knight=spawn('hero_knight',1);
  g.assignJobs(.05);
  check('scrabbler guards Heart',defender.job,'fight');
  knight.x=26;
  const pos=g.grid.tileToWorld(26,20);knight.wx=pos.x;knight.wz=pos.z;
  Object.assign(tile(-1),{kind:1,mark:1});
  g.assignJobs(.05);g.updateWorkerJob(defender,.05,true);
  check('resume digging when threat retreats',defender.job,'dig');
  for(const outerFirst of [true,false]){
    reset();
    const w=spawn('scrabbler',4);
    tile(7).kind=4;
    for(const x of outerFirst?[7,1,3]:[3,1,7])spawn('hero_knight',x);
    g.assignJobs(.05);
    const label=outerFirst?'outer first':'inner first';
    check(label+' defend inside perimeter',w.job,'fight');
    check(label+' prioritize closest reachable defender target',w.jobTarget?.x??0,23);
    for(const h of g.activeRaiders())if(h.x<27)h.alive=false;
    g.assignJobs(.05);
    check(label+' retreat from outer threat',w.job,'flee');
  }

  reset();
  const sentryGuard=spawn('scrabbler',3), attacker=spawn('hero_knight',6);
  tile(3).trap=1;
  g.assignJobs(.05);
  check('guard the armed sentry',sentryGuard.job,'fight');
  check('hold the line before contact',sentryGuard.path.length,0);
  attacker.x=21;
  g.assignJobs(.05);
  check('chase a breakthrough',sentryGuard.path.at(-1)?.x,21);
  attacker.x=26;tile(3).trap=0;
  g.assignJobs(.05);
  check('pursue after sentry is spent',sentryGuard.path.at(-1)?.x,26);
  for(const kind of ['scrabbler','forgebrute']){
    reset();tile(1).room=8;
    const smith=order(spawn(kind,1),'craft',1,2.5);
    g.pickUp(smith);g.dropHeldAt(21,20);
    reload();g.assignJobs(.05);
    const restored=g.creatures.find(c=>c.kind===kind);
    check(kind+' back at workshop',restored.job,'craft');
    check(kind+' keeps work across Hand and save',restored.workTimer,2.5);
    const foe=spawn('hero_knight',2);
    g.assignJobs(.05);
    check(kind+' defends workshop',restored.job,'fight');
    foe.alive=false;
    for(let i=0;i<3;i++)g.assignJobs(.05);
    check(kind+' keeps work after battle',restored.workTimer,2.5);
    g.updateCreatures(.05);
    check(kind+' accumulates new work once',restored.workTimer>2.5 && restored.workTimer<2.7);
  }

  reset();
  const courier=order(spawn('scrabbler',0),'haul',0);
  courier.goldCarried=40;g.gold=g.vaultCap()-39.75;
  g.updateWorkerJob(courier,.05,true);
  check('partial delivery fills vault',g.gold,g.vaultCap());
  check('carry remainder',courier.goldCarried,.25);
  g.gold-=10;reload();
  const delivery=g.creatures[0];
  order(delivery,'haul',0);g.updateWorkerJob(delivery,.05,true);
  check('deliver final fraction on next trip',delivery.goldCarried,0);
  check('no gold lost on two deliveries',g.gold,g.vaultCap()-9.75);
  g.assignJobs(.05);
  check('empty claws stop hauling',delivery.job!=='haul');
  g.pickUp(delivery);g.dropHeldAt(20,20);
  check('worker can be reclaimed',!delivery.alive);
  reset();tile(1).room=9;
  const captive=spawn('hero_knight',1);
  g.imprisonCreature(captive,21,20);
  const cap=g.ransomCap(captive);
  captive.ransomPaid=cap-4;g.gold=g.vaultCap()-3.75;
  g.updatePrisonEconomy(1);g.gold-=10;g.updatePrisonEconomy(1);
  check('last fractional ransom paid',captive.ransomPaid,cap);
  const paid=g.gold;
  g.updatePrisonEconomy(1);
  check('ransom stops at cap',g.gold,paid);
  check('exhausted purse stops feeding',captive.hunger>20 && !captive.purseVisible);

  for(const spell of ['sight','callToArms']){
    for(const control of ['held','possessed']){
      reset();
      const c=spawn('rattlekin',1);
      if(control==='held')g.pickUp(c);else g.enterPossession(c);
      tile(3).explored=false;
      const mana=g.mana;
      g.castSpell(spell);tap(3);
      const key=spell+' while '+control;
      check(key+' lands',spell==='sight'?tile(3).explored:tile(3).rally);
      check(key+' costs mana',g.mana<mana);
      check(key+' retains control',g[control]===c);
      check(key+' no unwanted move',c.x===21 && !c.path.length);
      check(key+' clears targeting',!g.sightArmed && !g.callArmed);
    }
  }
  reset();g.castSpell('possess');check('arm possession',g.possessArmed);
  g.mana=0;g.castSpell('possess');
  check('cancel possession without mana',!g.possessArmed);
  reset();
  const vessel=spawn('rattlekin',2);
  g.focusWorld(5,3);g.rotateCamera(.4);
  const before=g.buildSave().cam;
  g.enterPossession(vessel);g.updateCamera(.3);g.possessMoveTo(24,20);
  reload();
  check('restore keeper view after possession',JSON.stringify(g.buildSave().cam)===JSON.stringify(before));
  check('no unattended steering after Continue',g.creatures[0].path.length,0);
  reset();
  const pet=spawn('rattlekin',2);
  g.pickUp(pet);tile(1).kind=0;tile(0,-1).room=6;
  g.dropHeldAt(21,20);
  check('nearby portal cannot accidentally dismiss',pet.alive);
  if(!g.held)g.pickUp(pet);
  g.dropHeldAt(20,19);
  check('direct Portal drop dismisses',!pet.alive && !g.held);
  reset();
  const imp=spawn('scrabbler',2);g.pickUp(imp);
  tile(1,1).kind=0;
  g.dropHeldAt(21,21);
  check('fallback cannot accidentally refund worker',imp.alive);
  reset();
  const stunned=spawn('rattlekin',1);spawn('hero_knight',2);
  stunned.stunTimer=3;g.pickUp(stunned);g.dropHeldAt(21,20);
  check('combat drop preserves longer stun',stunned.stunTimer,3);
  reset();
  const adjacent=spawn('scrabbler',1), full=adjacent.hp;
  Object.assign(tile(2),{kind:3,mark:2,claimOrder:'auto'});
  g.handleSecondaryAt(22,20,undefined,true);
  tick(.05);
  check('cancel spares adjacent worker',adjacent.hp,full);
  check('secondary cancel holds through auto claim',tile(2).mark,0);
  reload();tick(.05);
  check('secondary cancel survives reload',tile(2).claimOrder??'missing','canceled');
  g.tool='claim';tap(2);g.paint=false;
  for(let i=0;i<32;i++)tick(.05);
  check('retag after secondary cancel',tile(2).kind,4);

  reset();
  g.setTool('claim');
  Object.assign(tile(3),{kind:3,mark:2});
  g.handleSecondaryAt(23,20);
  check('explicit claim cancellation persists',tile(3).claimOrder??'missing','canceled');

  // Dispatch actual browser TouchEvents. Fix terrain picking so zoom and
  // release targeting can be measured independently of render resolution.
  reset();
  const rider=spawn('rattlekin',1);
  g.pickUp(rider);
  const pick=g.pointerToTile,world=g.pointerToWorld;
  g.pointerToTile=p=>({x:p.clientX<200?21:23,y:20});
  g.pointerToWorld=p=>g.grid.tileToWorld(p.clientX<200?21:23,20);
  const touch=(type,...points)=>{
    const changedTouches=points.map(([identifier,clientX])=>new Touch({
      identifier,clientX,clientY:150,target:g.canvas
    }));
    g.canvas.dispatchEvent(new TouchEvent('touch'+type,{changedTouches,cancelable:true}));
  };
  try {
    const hp=rider.hp, height=g.renderer.camera.position.y;
    touch('start',[1,110]);touch('start',[2,210]);
    check('pinch waits before secondary',rider.hp,hp);
    touch('move',[2,270]);
    touch('end',[2,270]);touch('end',[1,110]);
    check('pinch zoom takes effect',g.renderer.camera.position.y<height);
    check('no slap when pinching',rider.hp,hp);
    check('no dropped creature after pinch',g.held===rider);
    const remaining=rider.hp;
    touch('start',[1,110]);touch('start',[2,210]);
    touch('end',[1,110]);touch('end',[2,210]);
    check('quick two-finger tap still slaps once',remaining-rider.hp,Math.max(1,Math.floor(rider.maxHp*.04)));
    const next=rider.hp;
    touch('start',[1,110],[2,210]);touch('cancel',[1,110],[2,210]);
    check('canceled two-finger tap is harmless',rider.hp,next);
    touch('start',[1,110]);touch('move',[1,250]);touch('cancel',[1,250]);
    check('cancel drag keeps creature held',g.held===rider);
    touch('start',[1,110]);touch('move',[1,250]);touch('end',[1,250]);
    check('drag releases at destination',rider.x,23);
    check('drag clears Hand',!g.held);
    check('no stale touches',g.activeTouches.size,0);
    if (!g.held)g.pickUp(rider);
    touch('start',[1,110]);
    g.hud.toggleMenu();touch('end',[1,110]);
    check('opening menu cancels pending tap',g.held===rider);
    g.hud.closeModal();
    touch('start',[1,110],[2,220]);touch('end',[1,110],[2,220]);
    check('simultaneous two-finger tap',rider.hp,next-Math.max(1,Math.floor(rider.maxHp*.04)));
  } finally {g.pointerToTile=pick;g.pointerToWorld=world;}
  return mode==='measure'?metrics:results;
}
