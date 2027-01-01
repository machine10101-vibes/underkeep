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
  const round=n=>+n.toFixed(6);
  const actor=(kind,i,job)=>Object.assign(spawn(kind,i),{job,jobTarget:{x:20+i,y:20}});
  const count=kind=>g.creatures.filter(c=>c.alive && c.kind===kind).length;
  const reload=()=>{
    if(!g.saveNow())throw Error('cannot checkpoint');
    g.resetRuntimeState();
    if(!g.bootFromSaveOrFresh())throw Error('cannot reopen');
  };
  const yard=()=>{for(let i=1;i<=6;i++)tile(i,2).room=11;};
  const prisoner=(i,room=9)=>{
    tile(i).room=room;
    const p=spawn('hero_knight',i);g.imprisonCreature(p,20+i,20);return p;
  };

  // Temple duties should last through a raid unless the worshipper must defend itself.
  reset();tile(-4).room=12;
  const priest=actor('gravemage',-4,'pray');
  const attacker=spawn('hero_knight',1);attacker.damage=20;
  g.assignJobs(.05);g.updateCreatures(.05);
  check('prayer survives remote threat',priest.job,'pray');
  check('ward reduces 20 damage to 14',g.heartHp,486);
  check('active ward',g.templeWardActive());
  reload();check('ward survives reload',g.templeWardActive());
  spawn('hero_knight',-3);g.assignJobs(.05);
  check('priest fights nearby attacker',g.creatures[0].job,'fight');
  check('fighting drops ward',!g.templeWardActive());
  reset();tile(1).room=12;
  const singer=actor('rattlekin',1,'pray');
  const rate=2+g.grid.countClaimed()*.08+.12;
  g.regenMana(1);check('immediate prayer mana',round(g.mana-100-rate),.55);
  g.update(.05);g.pickUp(singer);g.mana=20;g.regenMana(1);
  check('no prayer mana from Hand',round(g.mana-20-rate),0);
  check('Hand drops ward',!g.templeWardActive());
  reset();tile(1).room=12;const tired=actor('rattlekin',1,'pray');
  tired.missedPay=true;g.mana=20;g.regenMana(1);
  check('unpaid prayer no mana',round(g.mana-20-rate),0);
  check('unpaid prayer no ward',!g.templeWardActive());
  g.heartHp=400;g.mana=100;
  check('unpaid prayer no mend discount',g.roomOrder(21,20).action.label.includes('40 mana'));

  g.mana=20;g.roomOrder(21,20).run();
  check('unpaid prayer partial repair at full cost',g.heartHp,420);
  check('partial mend spends quoted mana',g.mana,0);

  // Hero orders, control effects, and reloading while locked in combat.
  for(const kind of ['hero_knight','hero_archer']){
    reset();
    const tank=spawn('ironhide',2);
    const raider=spawn(kind,1);raider.damage=20;
    g.assignJobs(.05);
    check(kind+' targets tank',raider.jobTarget?.x,22);
    g.updateHeroJob(raider,.05);
    check(kind+' strikes intended tank',tank.hp<tank.maxHp);
    check(kind+' cannot double-hit Heart',g.heartHp,500);
    raider.attackCooldown=0;tank.held=true;
    g.updateHeroJob(raider,.05);
    check(kind+' hits unguarded Heart',g.heartHp,480);
    raider.attackCooldown=0;raider.stunTimer=1;g.updateHeroJob(raider,.05);
    check(kind+' stunned attack blocked',g.heartHp,480);
  }
  reset();tile(3).room=9;
  const brute=spawn('ironhide',1),weak=spawn('hero_knight',2);weak.hp=1;
  g.doCombat(brute,.05);
  check('Ironhide captures',weak.knockedOut);
  check('no stomp on unconscious hero',weak.stunTimer,0);
  check('one capture bounty',g.gold,486);
  reset();tile(2).door=1;
  const isolated=spawn('hero_knight',3),dropped=spawn('rattlekin',-2);
  g.pickUp(dropped);g.dropHeldAt(21,20);
  check('no drop stun through closed door',dropped.stunTimer,0);
  tile(2).door=0;g.pickUp(dropped);g.dropHeldAt(21,20);
  check('open lane drop still stuns',dropped.stunTimer,1.5);
  isolated.stunTimer=2;tile(2).door=1;g.bashAdjacentDoor(isolated);
  check('stunned raider cannot bash',g.doorIntegrity(22,20),100);

  // Hand interactions, worker loads, injury and rescue.
  reset();
  const held=spawn('rattlekin',1),ready=spawn('rattlekin',3);
  const base=ready.damage;g.pickUp(held);g.grantDigFind(21,20,false,'blade');
  check('held unit cannot take blade',held.damage,base);
  check('nearest field unit gets blade',ready.damage,base+3);
  reload();check('blade survives save',g.creatures[1].damage,base+3);
  reset();const alone=spawn('ironhide',1);g.pickUp(alone);
  g.grantDigFind(21,20,false,'blade');check('no bearer gives fallback gold',g.gold,474);
  reset();
  const porter=spawn('scrabbler',1);porter.goldCarried=32.75;
  g.applyDamage(porter,999);
  check('fallen worker cargo',g.gold,482.75);
  check('dead cargo cleared',porter.goldCarried,0);
  check('dead claw no second payout',g.applyDamage(porter,999),0);
  reset();g.gold=g.vaultCap()-.25;
  const small=spawn('scrabbler',1);small.goldCarried=.5;g.applyDamage(small,999);
  check('fractional recovery stops at cap',g.gold,g.vaultCap());
  reset();tile(4).room=2;
  const injured=Object.assign(spawn('rattlekin',2),{hp:1,knockedOut:true});
  const medic=spawn('scrabbler',2);
  check('rescue starts',g.assignRescue(medic,false));
  g.updateWorkerJob(medic,.05,true);
  check('bed reserved for patient',g.bedOwners.get('24,20')===injured.id);
  g.healUnlocked=true;g.castSpell('heal');
  check('Heal releases carrier immediately',medic.job,'idle');
  check('Heal clears carrier path',medic.path.length,0);
  check('Heal clears rescue reference',medic.rescueId,0);
  check('Heal releases bed',!g.bedOwners.size);
  check('Heal revives once',!injured.knockedOut && injured.hp>1);
  reload();check('no stale transport on load',g.creatures[1].job,'idle');

  // A stunned creature that wakes mid-step must obey the same rules as other workers.
  for(const [room,job,kind] of [[4,'train','rattlekin'],[5,'research','gravemage'],[12,'pray','rattlekin'],[14,'gamble','rattlekin']]){
    reset();tile(1).room=room;
    const minion=actor(kind,1,job);
    Object.assign(minion,{missedPay:true,stunTimer:.05,workTimer:3.49,mood:50});
    g.assignJobs(.1);g.updateCreatures(.1);
    check(job+' interrupted on unpaid wake',minion.job,'idle');
    check(job+' no spending',g.gold,450);
    check(job+' no unpaid work',minion.trainingProgress+g.researchProgress+minion.prayerBuff,0);
  }
  reset();tile(1).room=3;
  const hungry=actor('rattlekin',1,'eat');
  hungry.hunger=5.1;g.hatcheryFood=5;g.updateMinionJob(hungry,.15,true);
  check('last bite charges actual meal',round(5-g.hatcheryFood),round(5.1/70*1.8));
  check('meal ends',hungry.job,'idle');
  reset();tile(1).room=3;
  const full=actor('rattlekin',1,'eat');g.hatcheryFood=5;
  g.updateMinionJob(full,.1,true);check('no food spent when full',g.hatcheryFood,5);

  // Resolve each prison event only up to the first terminal event in the step.
  reset();const funded=prisoner(1);funded.hunger=100;
  g.gold=g.vaultCap();g.updatePrisonEconomy(1);
  check('full vault protects paying captive',funded.alive && funded.isPrisoner);
  check('full vault keeps purse',funded.ransomPaid,0);
  g.gold-=20;g.updatePrisonEconomy(1);check('ransom resumes',funded.ransomPaid,4);
  reset();const last=prisoner(1);
  Object.assign(last,{hunger:80,ransomPaid:76,ransomAcc:.95});g.updatePrisonEconomy(.15);
  check('last ransom paid exactly',last.ransomPaid,80);
  check('empty purse disappears immediately',!last.purseVisible);
  check('hunger only after final coin',round(last.hunger),80.6);
  reset();const race=prisoner(1,10);spawn('thornwitch',1);
  Object.assign(race,{hunger:99.7,convertProgress:98.5,confessAcc:3.92});
  g.updatePrisonEconomy(.15);
  check('starvation precedes later conversion',g.corpses.length,1);
  check('no posthumous confession',!race.confessed);
  check('no late conversion recruit',count('thornwitch')+count('rattlekin'),1);
  reset();const almost=prisoner(1,10);spawn('thornwitch',1);
  Object.assign(almost,{hunger:99.4,convertProgress:99.25,confessAcc:3.92});
  g.updatePrisonEconomy(.15);
  check('early conversion still recruits',count('thornwitch')+count('rattlekin'),2);
  check('no confession after conversion',!almost.confessed);
  check('no corpse on conversion',!g.corpses.length);
  reset();const talk=prisoner(1,10);spawn('thornwitch',1);
  Object.assign(talk,{convertProgress:98.5,confessAcc:3.98});
  const start=g.heroWaveTimer;g.updatePrisonEconomy(.15);
  check('earlier confession counted',g.heroWaveTimer-start,20);
  check('living recruit after confession',count('thornwitch')+count('rattlekin'),2);

  for(const method of ['existing','later','awaken']){
    reset();const starved=prisoner(1);
    if(method==='existing')yard();
    starved.ransomPaid=80;starved.hunger=99.8;g.updatePrisonEconomy(.1);
    if(method!=='existing'){
      reload();yard();
      if(method==='awaken')g.roomOrder(21,22).run();
      else g.updatePrisonEconomy(8);
    }
    check(method+' starved captive becomes Bonewretch',count('bonewretch'),1);
    check(method+' does not consume Nightleech slot',count('nightleech'),0);
    check(method+' remains used once',g.corpses.length,0);
    g.spawnCorpse(22,20,true);g.updatePrisonEconomy(8);
    check(method+' true hero gets slot',count('nightleech'),1);
    check(method+' only one Bonewretch',count('bonewretch'),1);
  }
  // Frame boundaries and resource clocks. Use real durations with different step sizes.
  for(const fps of [10,20,60]){
    reset();
    const paying=prisoner(1);
    for(let i=0;i<fps;i++)g.dripRansom(paying,1/fps);
    check(fps+' Hz first ransom',paying.ransomPaid,4);
    check(fps+' Hz ransom remainder',round(paying.ransomAcc),0);
    const cook=tile(2);cook.room=3;g.hatcheryFood=g.foodRegenAcc=0;
    for(let i=0;i<2.5*fps;i++)g.regenHatcheryFood(1/fps);
    check(fps+' Hz first meal',g.hatcheryFood,1);
    g.spawnCorpse(23,20,true);tile(4).room=11;
    for(let i=0;i<8*fps;i++)g.updatePrisonEconomy(1/fps);
    check(fps+' Hz eight second revival',count('bonewretch'),1);
    g.wavesCleared=1;g.heroWaveTimer=1;
    for(let i=0;i<fps;i++)g.updateHeroWave(1/fps);
    check(fps+' Hz punctual raid',g.heroWaveSpawned);
  }
  reset();spawn('rattlekin',1);g.wageAcc=0;
  for(let i=0;i<320;i++)g.payWages(.15);
  check('payday at exactly 48 seconds',g.gold,435);
  check('payday time carried',round(g.wageAcc),0);
  reset();tile(2).room=3;g.foodRegenAcc=2.45;
  g.sellAt(22,20);tile(3).room=3;g.regenHatcheryFood(.1);
  check('replacement hatchery starts fresh',g.hatcheryFood,0);
  reset();const moved=prisoner(1);moved.hunger=99.99;
  tile(1).room=0;tile(2).room=9;
  g.updatePrisonEconomy(.05);
  check('captive moved to available cell',moved.x,22);
  check('replacement cell protects immediately',moved.alive && moved.purseVisible);
  reset();const onFloor=prisoner(1);onFloor.hunger=99.8;
  tile(1).room=0;g.updatePrisonEconomy(.15);
  check('no protection without a cell',!onFloor.alive);
  reset();const late=prisoner(1);tile(2).room=10;
  late.ransomAcc=.92;late.convertProgress=99.82;
  g.updatePrisonEconomy(.15);
  check('no ransom after conversion',g.gold,450);
  check('prison conversion once',count('rattlekin')+count('thornwitch'),1);
  reset();const awake=spawn('scrabbler',1);
  let carrying=false;
  if(awake.rig){
    const render=awake.rig.update.bind(awake.rig);
    awake.rig.update=state=>{carrying=state.carrying;render(state);};
  }
  awake.goldCarried=.25;awake.syncMesh(g.time);
  check('small purse shown',awake.rig?carrying:awake.goldBag.visible);
  awake.goldCarried=0;awake.syncMesh(g.time+.05);
  check('empty purse hidden',!(awake.rig?carrying:awake.goldBag.visible));
  return mode==='measure'?metrics:results;
}
