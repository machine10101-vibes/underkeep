// Isolated campaign transitions. Advance the raid clock and supply mana for spell-driven clears.
mode => {
  const g=window.__underkeep, results=[], metrics={};
  function check(condition,label) {
    metrics[label]=!!condition;
    if (!condition && mode!=='measure') throw Error(label);
    results.push(label);
  }
  const fresh=layout=>{
    g.hud.closePanels();g.hud.hideOverlay();g.hud.closeModal();
    localStorage.setItem('underkeep-layout',layout);
    g.resetRuntimeState();g.startFresh(false);
    g.saveHold=false;
  };
  for (const layout of ['basin','cleft','stair']) {
    fresh(layout);
    const gate={...g.grid.gatePos};
    check(g.creatures.filter(c=>c.isWorker && c.alive).length===3,layout+' starting crew');
    g.time=999;
    for (let wave=1;wave<=3;wave++) {
      g.heroWaveTimer=0;g.updateHeroWave(.05);
      const party=g.activeRaiders();
      check(party.length>0 && party.filter(c=>c.isChampion).length===(wave===3?1:0),layout+' wave '+wave+' party');
      const pack=JSON.parse(JSON.stringify(g.buildSave()));
      g.applySave(pack);
      check(g.grid.layout===layout && g.grid.gatePos.x===gate.x && g.grid.gatePos.y===gate.y &&
        g.activeRaiders().length===party.length && g.heroWaveSpawned,layout+' wave '+wave+' resume');
      let casts=0;
      while(g.activeRaiders().length && ++casts<70){
        g.mana=100;g.castSpell('lightning');
      }
      g.updateHeroWave(.05);
      check(g.wavesCleared===wave && !g.activeRaiders().length && (wave===3 ? g.won && g.gameOver :
        !g.gameOver && g.heroWaveTimer===90+20*wave),layout+' wave '+wave+' cleared');
    }
  }

  fresh('basin');
  const t=(i,j=0)=>g.grid.get(20+i,20+j);
  const spawn=(kind,i,j=0)=>g.spawnCreature(kind,20+i,20+j);
  t(1).room=9;t(2).kind=1;
  const captive=spawn('hero_knight',1);
  g.imprisonCreature(captive,21,20);
  Object.assign(captive,{hp:1,bountyPaid:true,convertProgress:45});
  g.mana=100;
  g.resolveCaveIn(22,20);
  check(captive.isPrisoner && !captive.knockedOut && captive.convertProgress===45 && !g.heroesDown,
    'cave-in cannot defeat a captive twice');
  check(t(2).kind===3 && g.mana<100,'valid cave-in charged');
  const mana=g.mana;
  g.resolveCaveIn(22,20);check(g.mana===mana,'invalid cave-in free');

  fresh('basin');
  t(1).room=6;t(1,1).room=2;t(2,1).room=2;t(-2).room=3;
  g.updatePortal(.05);g.updatePortal(9);
  check(g.attractedCount()===2,'scout and Rattlekin arrive');
  t(-1).room=5;t(-1,1).room=5;g.syncSlowHud();
  check([...document.querySelectorAll('.attract-state')].some(el=>el.textContent==='Need Lair'),'recruitment reports full Lair');
  t(-1).room=0;t(-1,1).room=0;
  const scout=g.creatures.find(c=>c.kind==='skitterwing');
  g.pickUp(scout);g.dropHeldAt(21,20);
  check(!scout.alive && g.attractedCount()===1,'portal dismissal');
  const rnd=Math.random;
  try{
    Math.random=()=>.99;
    g.updatePortal(12);
    check(g.creatures.some(c=>c.alive && c.kind==='skitterwing'),'lost scout can return to vacant bed');
    g.updatePortal(120);
    check(g.attractedCount()<=2,'portal respects bed limit');
  }finally{Math.random=rnd;}

  fresh('cleft');
  const hold=spawn('rattlekin',1);
  g.gold=0;g.payWages(48);g.updateMoods(41);
  const newHire=spawn('ironhide',-1);newHire.mood=2;
  g.payWages(48);
  check(newHire.alive && !hold.alive,'first missed payday does not evict new hire');
  fresh('stair');
  const hero=spawn('hero_knight',1);
  t(2).door=1;
  hero.wx=g.grid.tileToWorld(21,20).x+.91;
  g.ironhideStomp(spawn('ironhide',0),hero);
  check(hero.x===21,'knockback respects closed doors');
  fresh('basin');
  t(1).room=2;
  const bed=spawn('rattlekin',1);
  g.assignSleep(bed);g.pickUp(bed);
  check(!g.bedOwners.size && !bed.bedKey,'Hand frees occupied bed');
  g.dropHeldAt(21,20);
  g.heartHp=1;
  const knight=spawn('hero_knight',-1);
  knight.attackCooldown=0;g.updateHeroJob(knight,.05);g.checkHeart();
  check(!g.heartHp && g.gameOver && !g.won,'fatal raid defeat');

  const key='underkeep-save-v1';
  for(const [field,bad] of [['mentored',{}],['corpses',{}],['heroWaveTimer','broken'],['heartHp','broken'],['creatures',[null]]]){
    fresh('stair');
    const valid={...g.buildSave(),gold:333};
    localStorage.setItem(key+'-previous',JSON.stringify(valid));
    localStorage.setItem(key,JSON.stringify({...valid,gold:777,[field]:bad}));
    g.resetRuntimeState();
    const ok=g.bootFromSaveOrFresh();
    check(ok && g.gold===333 && g.grid.layout==='stair' && !!localStorage.getItem(key+'-previous'),'recover bad '+field);
  }
  return mode==='measure'?metrics:results;
}
