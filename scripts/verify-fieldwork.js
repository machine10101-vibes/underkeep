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
  const down=(kind,i)=>Object.assign(spawn(kind,i),{knockedOut:true,hp:1});
  const round=n=>+n.toFixed(6);
  const worker=()=>g.creatures.find(c=>c.alive && c.isWorker);
  const advance=n=>{for(let i=0;i<n;i++)tick(.05);};

  for(const [kind,room,job] of [['rattlekin',2,'dragwounded'],['hero_knight',9,'drag']]){
    for(const hauling of [false,true]){
      reset();
      tile(5).room=room;
      const w=spawn('scrabbler',hauling?1:-4),patient=down(kind,1);
      const label=job+(hauling?' carrying':' seeking');
      advance(4);
      check(label+' assigned',w.job,job);
      check(label+' correct stage',(w.workTimer===patient.id)===hauling);
      // A newly arrived invader must not cancel an existing transport on Continue.
      const foe=spawn('hero_archer',-1);foe.stunTimer=20;
      check(label+' saves',g.saveNow());
      g.resetRuntimeState();
      check(label+' reopens',g.bootFromSaveOrFresh());
      const restored=g.creatures.find(c=>c.kind===kind);
      check(label+' rebinds',worker().rescueId===restored.id);
      check(label+' restores stage',worker().job===job && worker().workTimer===(hauling?restored.id:0));
      check(label+' restores route',worker().path.at(-1)?.x=== (hauling?25:21));
      advance(120);
      check(label+' delivers during raid',!restored.knockedOut && (room===2 || restored.isPrisoner));
    }
    reset();
    tile(5).room=room;tile(1).room=8;
    const smith=order(spawn('scrabbler',1),'craft',1,2.25);
    down(kind,2);g.assignJobs(.05);
    check(job+' interrupts kit work',smith.job,job);
    check(job+' banks unfinished kit',smith.kitProgress,2.25);
    check(job+' fresh pickup clock',smith.workTimer,0);
    reset();
    tile(5).room=room;tile(1).room=8;
    const busy=order(spawn('scrabbler',1),'craft',1,2.25);
    const free=spawn('scrabbler',3);
    down(kind,2);g.assignJobs(.05);
    check(job+' spare hands first',free.job===job && busy.job==='craft');
    reset();tile(5).room=room;
    const courier=spawn('scrabbler',1);down(kind,1);advance(2);
    g.sellAt(25,20);
    check(job+' sold destination releases worker',courier.job==='idle' && !courier.path.length);
    tile(-2).room=room;advance(1);
    check(job+' chooses replacement',courier.jobTarget?.x,18);
  }
  reset();tile(5).room=2;
  spawn('scrabbler',-4);spawn('scrabbler',-3);down('ironhide',3);down('rattlekin',4);
  Object.assign(tile(-5),{kind:1,mark:1});g.assignJobs(.05);
  check('one vacant bed dispatches one worker',g.creatures.filter(c=>c.alive && c.job==='dragwounded').length,1);
  check('other worker still digs',g.creatures.some(c=>c.alive && c.job==='dig'));
  reset();tile(5).room=2;
  const hauler=spawn('scrabbler',1),patient=down('rattlekin',1);
  advance(2);
  const saved=g.buildSave();
  for(const sc of saved.creatures){delete sc.rescueIndex;delete sc.carrying;}
  g.resetRuntimeState();g.applySave(saved);advance(90);
  check('legacy rescue reassigned safely',!g.creatures.find(c=>c.kind==='rattlekin').knockedOut);
  reset();tile(1).room=2;
  const resident=spawn('ironhide',1),guest=down('rattlekin',2);
  g.assignSleep(resident);g.pickUp(guest);g.dropHeldAt(21,20);
  check('occupied bed protects owner',g.held===guest && g.bedOwners.get('21,20')===resident.id);

  reset();
  const lost=spawn('scrabbler',2);
  lost.goldCarried=12.75;g.applyDamage(lost,1000);
  check('fallen worker returns exact load',g.gold,462.75);
  g.applyDamage(lost,1000);check('no double recovery',g.gold,462.75);
  reset();g.gold=g.vaultCap()-.5;
  const partial=spawn('scrabbler',2);partial.goldCarried=.75;g.applyDamage(partial,1000);
  check('recovered cargo respects vault cap',g.gold,g.vaultCap());
  reset();tile(2).room=8;
  const loaded=spawn('scrabbler',2);loaded.goldCarried=.25;
  g.assignJobs(.05);check('last coins before workshop',loaded.job,'haul');
  advance(35);check('last coins deposited',g.gold,450.25);

  // Travel consumes the beginning of a tick. Only time at the destination earns work.
  function arriving(kind,job,room,seconds,fast=0,slow=0){
    tile(2).room=room;
    const c=order(spawn(kind,1),job,2);
    c.speed=2;c.speedBuff=fast;c.slowTimer=slow;
    c.wx=g.grid.tileToWorld(22,20).x-2*c.speed*seconds;
    c.setPath([{x:22,y:20}]);
    return c;
  }
  for(const step of [.15,.05]){
    reset();
    const trainee=arriving('rattlekin','train',4,.1);trainee.orderedTraining=true;
    for(let i=0;i<Math.round(.15/step);i++)g.updateCreatures(step);
    check('training after travel '+step,round(trainee.trainingProgress),.05);
    check('training bill '+step,round(g.gold),449.8);
    reset();
    const scholar=arriving('gravemage','research',5,.13,.05);
    scholar.hasteFor=.11;g.studySeconds=5;
    for(let i=0;i<Math.round(.15/step);i++)g.updateCreatures(step);
    check('study after travel '+step,round(g.studySeconds),4.94);
    check('haste left for research '+step,round(g.researchProgress),1.26);
  }
  reset();
  const builder=arriving('scrabbler','claim',0,.1);
  Object.assign(tile(2),{kind:3,mark:2});
  g.updateCreatures(.15);check('claim after walking',round(builder.workTimer),.05);
  reset();
  const worshipper=order(spawn('rattlekin',1),'pray',1);tile(1).room=12;
  const gain=()=>{g.mana=0;g.regenMana(.1);return g.mana;};
  const idle=2+g.grid.countClaimed()*.08+.12;
  check('mana uses present worshippers',round(gain()-.1*idle),.055);
  reload();check('mana resumes immediately',round(gain()-.1*idle),.055);
  g.update(0);g.pickUp(g.creatures.find(c=>c.kind==='rattlekin'));
  check('no mana from absent worshipper',round(gain()-.1*idle),0);

  // Start both runs immediately after a strike. Count hits against a
  // stationary opponent, including a save in the middle of the exchange.
  for(const [kind,interval] of [['skitterwing',.46],['rattlekin',.78],['hero_archer',1.05],['hero_knight',.85]]){
    for(const step of [.05,.15]){
      reset();
      const enemy=kind.startsWith('hero_');
      const attacker=order(spawn(kind,4),'fight',5);
      const victim=spawn(enemy?'ironhide':'hero_knight',5);
      Object.assign(victim,{hp:10000,maxHp:10000,stunTimer:30});
      attacker.attackCooldown=interval;
      let strikes=0;
      for(let i=0;i<Math.round(9/step);i++){
        if(i===Math.round(4.5/step))reload();
        const target=g.creatures.find(c=>c.alive && c.kind===victim.kind);
        const hp=target.hp;g.updateCreatures(step);
        if(target.hp<hp)strikes++;
      }
      check(kind+' strikes over 9 seconds '+step,strikes,Math.floor(9/interval));
    }
  }
  reset();
  const delayed=order(spawn('skitterwing',4),'fight',5);
  delayed.attackCooldown=.02;delayed.stunTimer=.14;
  spawn('hero_knight',5).stunTimer=5;
  g.updateCreatures(.15);
  check('stun time cannot advance next swing',round(delayed.attackCooldown),.45);
  reset();
  const resting=order(spawn('skitterwing',4),'fight',5);
  resting.attackCooldown=.01;
  advance(20);
  const opponent=spawn('hero_knight',resting.x-19,resting.y-20);opponent.stunTimer=10;
  tick(.05);check('idle time cannot bank swings',round(resting.attackCooldown),.46);
  reset();tile(4).room=2;
  const healer=spawn('scrabbler',-4),hurt=down('rattlekin',2);
  advance(1);g.healUnlocked=true;g.castSpell('heal');
  check('healed before pickup',!hurt.knockedOut && !hurt.bedKey);
  check('heal cancels rescue route immediately',healer.job==='idle' && !healer.path.length);
  Object.assign(tile(-5),{kind:1,mark:1});g.assignJobs(.05);
  check('released rescuer available next tick',healer.job,'dig');
  reset();
  const hovering=spawn('ironhide',1),grounded=spawn('rattlekin',3);
  const damage=grounded.damage;
  g.pickUp(hovering);g.grantDigFind(21,20,false,'blade');
  check('dug blade goes to nearest deployed fighter',grounded.damage-damage,3);
  reset();
  tile(1).door=1;tile(2).trap=1;
  const raider=spawn('hero_knight',2);
  raider.hp=1;g.wards.add('21,20');
  g.bashAdjacentDoor(raider);g.updateCreatures(.05);
  check('lethal plate resolves before door bash',!raider.alive);
  check('dead raider cannot waste ward',g.wards.has('21,20'));
  reset();tile(1).door=1;tile(2).trap=2;
  const burglar=spawn('hero_archer',2);burglar.hp=1;
  const door=g.doorIntegrity(21,20);
  g.bashAdjacentDoor(burglar);g.updateCreatures(.05);
  check('lethal spikes prevent door damage',g.doorIntegrity(21,20),door);
  check('spikes rearm after stopping bash',g.spikeReady.get('22,20')>g.time);
  return mode==='measure'?metrics:results;
}
