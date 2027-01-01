// Re-run in a built browser game. 'measure' records the prior version without stopping on differences.
mode => {
  const g=window.__underkeep, results=[], values={};
  function check(label,actual,want=true) {
    values[label]=actual;
    if (mode!=='measure' && actual!==want) throw Error(label+' got '+actual+' expected '+want);
    results.push(label);
  }
  const tile=(i,j=0)=>g.grid.get(20+i,20+j);
  const spawn=(kind,i,j=0)=>g.spawnCreature(kind,20+i,20+j);
  const worker=(i=1,j=0)=>spawn('scrabbler',i,j);
  const down=(kind,i,j=0)=>Object.assign(spawn(kind,i,j),{knockedOut:true,hp:1});
  function reset(layout='basin') {
    g.hud.closePanels();g.hud.hideOverlay();g.hud.closeModal();
    localStorage.setItem('underkeep-layout',layout);
    g.resetRuntimeState();g.startFresh(false);
    for(const c of g.creatures)c.alive=false;
    g.time=500;g.gold=400;g.mana=100;
    for(let i=-6;i<=6;i++)for(let j=-5;j<=5;j++)if(i||j)
      Object.assign(tile(i,j),{kind:4,room:0,door:0,trap:0,mark:0,fortified:false,explored:true});
  }
  const advance=n=>{for(let k=0;k<n;k++){g.time+=.05;g.assignJobs(.05);g.updateCreatures(.05);}};
  const reload=()=>{const save=JSON.parse(JSON.stringify(g.buildSave()));g.resetRuntimeState();g.applySave(save);};
  const seal=i=>{for(const t of g.grid.neighbors4(20+i,20))t.kind=0;};
  reset();
  for(const t of g.grid.tiles) if(t.kind===3)t.explored=false;
  const builder=worker();
  Object.assign(tile(3),{kind:3,mark:2});
  g.assignJobs(.05);
  check('claim assigned',builder.job,'claim');
  const toggleClaim=()=>{
    g.tool='claim';g.paint=true;g.paintStroke=null;g.applyTool(23,20);
    g.paint=false;g.paintStroke=null;
  };
  toggleClaim();
  advance(45);
  check('untagged dirt stays neutral',tile(3).kind,3);
  reload();
  Object.assign(tile(-3),{kind:3,explored:true,mark:0});
  advance(1);
  check('canceled claim survives reload',tile(3).kind,3);
  toggleClaim();
  advance(1);
  check('manual claim ahead of auto expansion',g.creatures[0].jobTarget?.x,23);
  advance(44);
  check('retagging finishes claim',tile(3).kind,4);

  advance(125);
  check('automatic expansion resumes',tile(-3).kind,4);

  for(const kind of ['rattlekin','hero_knight']){
    const ally=kind==='rattlekin', label=ally?'rescue':'capture',room=ally?2:9;
    reset();
    tile(3).room=room;
    const w=worker(),sealed=down(kind,-4),near=down(kind,2);
    seal(-4);
    advance(60);
    check(label+' skips sealed target',near.x===23 && !near.knockedOut);
    check(label+' leaves sealed target alone',sealed.knockedOut && sealed.x===16);
    check(label+' releases hauler',w.job==='idle' || w.job==='wander');
    reset();
    tile(4).room=room;
    const a=worker(-1),b=worker(2);
    const first=down(kind,-1),second=down(kind,1);
    if(ally)tile(4,1).room=room;
    advance(1);
    advance(5);
    check(label+' distinct assignments',a.workTimer===first.id && b.workTimer===second.id);
    advance(85);
    check(label+' both delivered',!first.knockedOut && !second.knockedOut);
    reset();
    tile(-4).room=room;seal(-4);
    const hauler=worker();
    down(kind,2);
    Object.assign(tile(3),{kind:1,mark:1});
    g.assignJobs(.05);
    check(label+' no route leaves worker available',hauler.job,'dig');
    reset();
    tile(4).room=room;
    const carrier=worker(),passenger=down(kind,1);
    advance(1);
    check(label+' transport started',carrier.workTimer===passenger.id);
    g.pickUp(passenger);g.dropHeldAt(16,20);
    g.updateCreatures(.05);
    check(label+' fast pickup overrides transport',passenger.x,16);
    check(label+' carrier released immediately',carrier.job,'idle');
  }
  reset();
  tile(3).room=2;
  const sleeper=spawn('rattlekin',3);g.assignSleep(sleeper);
  const miner=worker();down('ironhide',2);
  Object.assign(tile(4),{kind:1,mark:1});
  g.assignJobs(.05);
  check('no free bed leaves miner available',miner.job,'dig');

  reset();
  const carried=worker(-2);
  g.pickUp(carried);
  const hover=g.grid.tileToWorld(25,24);
  carried.wx=hover.x;carried.wz=hover.z;
  const atHome=c=>{const pos=g.grid.tileToWorld(c.x,c.y);return c.wx===pos.x && c.wz===pos.z;};
  const snap=g.buildSave().creatures[0];
  check('pickup save uses floor position',atHome(snap));
  check('saving leaves Hand alone',g.held===carried && carried.wx===hover.x);
  g.castSpell('possess');
  check('possession grounded',g.possessed===carried && atHome(carried) && !g.held);
  g.exitPossession(true);
  const legacy=JSON.parse(JSON.stringify(g.buildSave()));
  Object.assign(legacy.creatures[0],{wx:hover.x,wz:hover.z});
  g.resetRuntimeState();g.applySave(legacy);
  check('legacy cursor position repaired',atHome(g.creatures[0]));
  const current=g.creatures[0];current.wx+=.2;
  const offset=current.wx;reload();
  check('normal movement offset preserved',g.creatures[0].wx,offset);
  reset();
  const first=spawn('hero_knight',1);
  g.applyDamage(first,999);
  const start=g.gold;
  g.time+=4;reload();
  g.applyDamage(spawn('hero_knight',2),999);
  check('second kill gold after resume',g.gold-start,61);
  const two=g.gold;
  g.time+=3;reload();
  g.applyDamage(spawn('hero_knight',3),999);
  check('third kill gold after resume',g.gold-two,86);
  const three=g.gold;
  g.time+=9;reload();
  g.applyDamage(spawn('hero_knight',4),999);
  check('expired streak pays base bounty',g.gold-three,36);

  for(const layout of ['basin','cleft','stair']){
    reset(layout);
    const p=g.grid.gatePos,v=g.grid.gateForward;
    const x=p.x+v.x,y=p.y+v.y;
    Object.assign(g.grid.get(x,y),{kind:4,room:1});
    const archer=g.spawnCreature('hero_archer',x,y);
    g.heroWaveSpawned=true;
    advance(40);
    check(layout+' thief exits gate treasury',!archer.alive);
    check(layout+' escaped gold',g.goldStolen,36);
    check(layout+' single theft',g.gold,364);
    g.updateHeroWave(.05);
    check(layout+' raid ends after escape',g.wavesCleared,1);
  }

  reset();
  tile(1).kind=0;tile(0,1).kind=1;
  const foe=spawn('hero_knight',1,1);
  g.updateHeroJob(foe,.05);
  check('sealed diagonal protects Heart',g.heartHp,500);
  check('symmetric blocked sight',!g.grid.hasLineOfSight(20,20,21,21) && !g.grid.hasLineOfSight(21,21,20,20));
  tile(1).kind=4;
  check('single exposed corner permits sight',g.grid.hasLineOfSight(20,20,21,21));
  tile(1).door=1;
  check('shut corner door blocks sight',!g.grid.hasLineOfSight(21,21,20,20));
  tile(1).door=2;foe.attackCooldown=0;g.updateHeroJob(foe,.05);
  check('open corner permits attack',g.heartHp<500);

  reset();
  tile(3).room=2;tile(4).room=2;
  const hurt=spawn('rattlekin',1);hurt.hp=5;
  const other=spawn('rattlekin',1,1);other.hp=5;
  const pursuing=spawn('hero_knight',-2);pursuing.stunTimer=10;
  g.assignJobs(.05);
  check('critical fighter seeks shelter',hurt.job,'flee');
  check('wounded reserve different beds',!!hurt.bedKey && !!other.bedKey && hurt.bedKey!==other.bedKey);
  advance(65);
  check('shelter allows recovery',hurt.hp>5 && other.hp>5);
  reset();
  tile(-3).room=2;
  const trapped=spawn('rattlekin',2);trapped.hp=5;
  spawn('hero_knight',1);
  g.assignJobs(.05);
  check('no retreat through enemy',trapped.job,'fight');
  reset();
  tile(3).room=2;
  const ordered=spawn('rattlekin',1);ordered.hp=5;
  ordered.job='attack';ordered.jobTarget={x:18,y:20};spawn('hero_knight',-1);
  g.assignJobs(.05);
  check('explicit attack order respected',ordered.job,'attack');

  reset();
  const at=(i,room,job,kind='rattlekin')=>{
    tile(i).room=room;
    return Object.assign(spawn(kind,i),{job,jobTarget:{x:20+i,y:20}});
  };
  const v1=at(1,13,'train'),v2=at(4,13,'train');
  for (const v of [v1,v2])Object.assign(v,{level:4,trainNeed:80,orderedTraining:true});
  g.updateMinionJob(v1,1,true);
  check('separate pits train solo',v1.trainingProgress,1);
  tile(2).room=tile(3).room=13;
  const progress=v1.trainingProgress;
  g.updateMinionJob(v1,1,true);
  check('connected pit sparring',Number((v1.trainingProgress-progress).toFixed(2)),1.35);
  reset();
  const mage=at(1,5,'research','gravemage');
  tile(4).room=tile(5).room=5;
  g.updateMinionJob(mage,1,true);
  check('isolated library research',g.researchProgress,12);
  tile(2).room=tile(3).room=5;g.researchProgress=0;
  g.updateMinionJob(mage,1,true);
  check('connected library research',Number(g.researchProgress.toFixed(2)),14.88);
  reset();
  const patient=at(1,2,'sleep');patient.hp=10;g.assignSleep(patient);
  tile(4).room=tile(5).room=2;
  g.updateMinionJob(patient,1,true);
  check('isolated bed healing',patient.hp,28);
  return mode==='measure'?values:results;
}
