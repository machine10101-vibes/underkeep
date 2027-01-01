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
  const bank=()=>{for(let i=-4;i<=4;i++)if(i)tile(i,2).room=1;};
  const actor=(kind,i,job)=>Object.assign(spawn(kind,i),{job,jobTarget:{x:20+i,y:20}});
  const read=()=>JSON.parse(localStorage.getItem(key));
  const restore=()=>{g.hud.hideOverlay();g.resetRuntimeState();return g.bootFromSaveOrFresh();};
  for(const outcome of ['gold','siege','defeat']){
    reset();bank();g.gold=2450;g.wavesCleared=2;
    g.saveNow();
    g.heroesDown=7;g.time=745;
    if(outcome==='gold'){g.addGold(50);g.checkMissionWin();}
    if(outcome==='siege'){g.heroWaveSpawned=true;g.updateHeroWave(.05);}
    if(outcome==='defeat'){g.heartHp=0;g.checkHeart();}
    check(outcome+' freezes match',g.gameOver);
    check(outcome+' checkpoint complete',read().gameOver);
    check(outcome+' has backup',!!localStorage.getItem(key+'-previous'));
    const title=document.querySelector('#overlay-title').textContent;
    check(outcome+' loads',restore());
    check(outcome+' outcome on Continue',g.gameOver && g.won===(outcome!=='defeat'));
    check(outcome+' time',g.time,745);
    check(outcome+' tally',g.heroesDown,7);
    check(outcome+' end card',g.hud.isOverlayOpen() && document.querySelector('#overlay-title').textContent===title);
  }
  for(const [reason,hp,amount,clears] of [['defeat',0,2400,2],['victory',500,2500,1],['raid',500,2400,3]]){
    reset();bank();
    const veteran=spawn('rattlekin',1);
    Object.assign(g,{heartHp:hp,gold:amount,wavesCleared:clears,wageAcc:47.98});
    g.update(.05);
    check(reason+' beats simultaneous payroll',g.gold,amount);
    check(reason+' reached',g.gameOver && g.won===(hp>0));
    check(reason+' no further creature movement',veteran.hunger,0);
    const final=g.buildSave();g.update(.05);
    check(reason+' remains frozen',g.time,final.time);
  }
  reset();bank();g.gold=2499.75;g.wageAcc=47.99;
  spawn('rattlekin',1);
  const last=actor('scrabbler',0,'haul');last.goldCarried=.25;
  tile(3).room=4;
  const rival=actor('rattlekin',3,'train');rival.orderedTraining=true;
  g.update(.05);
  check('final delivery before later training',rival.trainingProgress,0);
  check('last delivery before payday',g.won && g.gold===2500);
  reset();g.time=611;g.wageAcc=47.99;g.heartHp=1;g.heroWaveSpawned=true;
  spawn('rattlekin',-4);spawn('hero_knight',1);g.update(.05);
  check('fatal blow stops wages',g.gold,450);
  check('fatal blow records defeat',g.gameOver && !g.won && !g.heartHp);
  reset();g.gold=700;g.saveHold=true;g.heartHp=0;
  const previous=localStorage.getItem(key);
  g.checkHeart();
  check('temporary worlds cannot overwrite save',localStorage.getItem(key)===previous);

  reset();tile(1).room=1;
  const first=actor('scrabbler',2,'haul'), second=actor('scrabbler',3,'haul');
  first.goldCarried=.25;second.goldCarried=.5;
  g.castSpell('collect');
  check('recall combines partial deliveries',g.gold,450.75);
  check('recall spends once',g.mana,88);
  check('recall releases both haulers',first.job==='idle' && second.job==='idle');
  g.castSpell('collect');check('empty recall free',g.mana,88);
  first.goldCarried=3.75;g.gold=g.vaultCap()-.5;
  g.castSpell('collect');
  check('recall respects fractional capacity',first.goldCarried,3.25);
  check('fractional vault reaches cap',g.gold,g.vaultCap());
  check('recall conserves cargo',g.gold+first.goldCarried,g.vaultCap()+3.25);
  reset();tile(1).room=4;
  const trainee=actor('rattlekin',1,'train');trainee.orderedTraining=true;
  g.gold=15.25;g.reserveWages=true;
  g.updateMinionJob(trainee,.15,true);
  check('training uses final spare quarter',g.gold,15);
  check('training earns paid fraction',trainee.trainingProgress,.0625);
  g.payWages(48);
  check('training never borrows wages',!trainee.missedPay);
  check('exact payroll',g.gold,0);
  reset();tile(1).room=4;
  const novice=actor('rattlekin',1,'train');
  Object.assign(novice,{trainingProgress:7.95,orderedTraining:true});
  g.gold=15.2;g.reserveWages=true;
  g.updateMinionJob(novice,.15,true);g.payWages(48);
  check('last affordable training step promotes',novice.level,2);
  check('paid veteran keeps full wages',!novice.missedPay);
  reset();tile(1).room=12;g.mana=g.maxMana();
  g.sellAt(21,20);
  check('selling temple caps mana immediately',g.mana,g.maxMana());
  check('sold temple checkpoint respects cap',read().mana,g.maxMana());

  reset();tile(1).room=5;
  const mage=actor('gravemage',1,'research');
  mage.hasteFor=3;g.studySeconds=.075;
  g.update(.15);
  check('partial study and Haste overlap',round(g.researchProgress),3.375);
  check('study expires',g.studySeconds,0);
  reset();tile(1).room=5;
  const waking=actor('gravemage',1,'research');
  waking.stunTimer=.1;g.studySeconds=4;g.update(.15);
  check('partial stun pauses active study',round(g.studySeconds),3.95);
  check('only active time researched',round(g.researchProgress),.9);
  reset();tile(1).room=tile(2).room=5;
  actor('gravemage',1,'research').stunTimer=.1;actor('gravemage',2,'research');
  g.studySeconds=3;g.update(.15);
  check('shared study charged once',round(g.studySeconds),2.85);
  check('both researchers contribute',round(g.researchProgress),3.816);
  reset();
  tile(1).room=tile(2).room=5;
  actor('gravemage',1,'research').stunTimer=.1;actor('gravemage',2,'research');
  g.studySeconds=.05;g.update(.15);
  check('late scholar misses expired Study',round(g.researchProgress),2.862);
  reset();
  const clock=spawn('scrabbler',1);
  Object.assign(clock,{skillCooldown:3,warCryFor:3,bulwarkFor:3,prayerBuff:3,slapWorkBuff:3});
  g.saveAcc=3.99;g.update(.15);
  for(const name of ['skillCooldown','warCryFor','bulwarkFor','prayerBuff','slapWorkBuff'])
    check('autosave matches '+name,round(read().creatures[0][name]),round(clock[name]));

  reset();
  const reaver=spawn('ashreaver',1), foe=spawn('hero_knight',3);
  tile(2).door=1;g.updateFearAura();
  check('closed door shields from fear',foe.slowTimer,0);
  foe.slowTimer=0;tile(2).door=0;tile(2).kind=0;g.updateFearAura();
  check('solid wall shields from fear',foe.slowTimer,0);
  tile(2).kind=4;g.updateFearAura();check('open corridor carries fear',foe.slowTimer,.35);
  foe.slowTimer=4;g.updateFearAura();check('fear preserves stronger snare',foe.slowTimer,4);
  reaver.held=true;foe.slowTimer=0;g.updateFearAura();check('carried fear source inactive',foe.slowTimer,0);

  reset();const ground=spawn('rattlekin',1);
  g.updateHazards(.4);tile(1).kind=7;g.updateHazards(.1);
  check('lava charges only exposure',round(ground.maxHp-ground.hp),.8);
  tile(1).kind=4;g.updateHazards(.4);tile(1).kind=7;g.updateHazards(.1);
  check('second crossing no backlog',round(ground.maxHp-ground.hp),1.6);
  for(const kind of ['emberling','skitterwing']){
    const immune=spawn(kind,1);g.updateHazards(.5);
    check(kind+' lava immunity',immune.hp,immune.maxHp);
  }
  reset();tile(1).kind=7;
  const exposed=spawn('hero_archer',1);exposed.hp=.7;
  g.updateHazards(.1);g.updateHazards(.1);
  check('lethal lava on short step',!exposed.alive);
  check('one lava bounty',g.gold,474);
  check('one lava casualty',g.heroesDown,1);

  for(const kind of ['emberling','ironhide']){
    reset();tile(-1).room=6;
    for(let i=1;i<=5;i++)tile(i).room=2;
    spawn('skitterwing',-1);spawn(kind,1);g.attracted[kind]=true;
    if(kind==='emberling'){
      for(let i=1;i<=6;i++)tile(i,1).room=i<=4?4:1;
      g.gold=199;
    }else{
      for(let i=1;i<=6;i++)tile(i,1).room=3;
      spawn('rattlekin',2);
    }
    const count=()=>g.creatures.filter(c=>c.alive && c.kind===kind).length;
    const rnd=Math.random;
    try{
      Math.random=()=>0;
      g.updatePortal(30);
      check(kind+' extras require current eligibility',count(),1);
      if(kind==='emberling')g.gold=200;
      else tile(-2).room=13;
      g.portalCooldown=0;g.updatePortal(0);
      check(kind+' waits for clock',count(),1);
      g.updatePortal(.05);
      check(kind+' extra once eligible',count(),2);
    }finally{Math.random=rnd;}
  }

  reset();spawn('scrabbler',1);g.gold=620;g.saveNow();
  const good=localStorage.getItem(key);
  for(const [name,breakSave] of [
    ['result',s=>s.gameOver='false'],['room',s=>s.tiles[0].room=90],
    ['order',s=>s.tiles[0].mark=-1],['door',s=>s.tiles[0].door=5],
    ['trap',s=>s.tiles[0].trap='1'],['ore',s=>s.tiles[0].goldAmount='20'],
    ['dig progress',s=>s.tiles[0].digProgress=null],['cargo',s=>s.creatures[0].goldCarried=-5],
    ['grid position',s=>s.creatures[0].x=20.5],
  ]){
    const broken=JSON.parse(good);broken.gold=811;breakSave(broken);
    localStorage.setItem(key+'-previous',good);localStorage.setItem(key,JSON.stringify(broken));
    check('backup for invalid '+name,restore() && g.gold===620 && !g.gameOver);
  }
  const legacy=JSON.parse(good);
  delete legacy.tiles[1].trap;delete legacy.tiles[2].door;delete legacy.won;
  legacy.gold=617;localStorage.setItem(key,JSON.stringify(legacy));
  check('older optional fields',restore() && g.gold===617);

  return mode==='measure' ?metrics:results;
}
