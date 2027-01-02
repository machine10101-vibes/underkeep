// A developed dungeon with all room types. Exercise the ordinary simulation
// through several paydays, raids and repeated save/load boundaries.
() => {
  const g=window.__underkeep;
  g.hud.hideOverlay();
  localStorage.setItem('underkeep-layout','basin');
  g.resetRuntimeState();g.startFresh(false);
  Object.assign(g,{time:490,heroWaveTimer:20,gold:1720,mana:120,saveHold:false,reserveWages:true});
  const tile=(i,j)=>g.grid.get(20+i,20+j);
  const rows=[
    [1,1,1,1,1,1,3,3,3,3,3],
    [2,2,2,2,2,2,2,2,2,2,2],
    [2,2,2,2,2,0,2,2,2,2,2],
    [7,7,7,7,7,0,7,7,7,7,7],
    [4,4,4,4,0,0,0,13,13,13,13],
    [5,5,5,0,0,0,0,0,8,8,8],
    [5,5,5,0,0,0,0,0,8,8,8],
    [6,6,6,9,9,9,10,10,14,14,14],
    [6,6,6,9,9,9,10,10,14,14,14],
    [6,6,6,11,11,11,11,12,12,12,12],
    [12,12,12,11,11,11,11,12,12,12,12]
  ];
  rows.forEach((row,y)=>row.forEach((room,x)=>{
    if(x!==5||y!==5) Object.assign(tile(x-5,y-5),{
      room,kind:4,explored:true,mark:0,fortified:false,door:0,trap:0,goldAmount:0
    });
  }));
  g.grid.restorePortalPos();
  const kinds=['rattlekin','skitterwing','emberling','gravemage','forgebrute',
    'nightleech','ironhide','ashreaver','thornwitch','bonewretch'];
  kinds.forEach((kind,i)=>{
    const c=g.spawnCreature(kind,16+i%5,20+Math.floor(i/5));
    Object.assign(c,{mood:62+i*2,trainNeed:40+i,hunger:i*8,sleepNeed:i*6});
  });
  const prisoner=g.spawnCreature('hero_archer',19,22);
  g.imprisonCreature(prisoner,19,22);
  g.spawnCorpse(21,23,true);
  let reloads=0,maxUnits=0,raids=0;
  const signature=()=> {
    const s=g.buildSave();
    return JSON.stringify([s.gold,s.mana,s.time,s.wageAcc,s.heroWaveTimer,s.wavesCleared,s.heartHp,s.researchRank,
      s.researchProgress,s.hatcheryFood,s.doorKits,s.sentryKits,s.spikeKits,s.raidDelay,
      s.creatures.map(c=>[c.kind,c.x,c.y,c.hp,c.maxHp,c.damage,c.level,c.goldCarried,c.hunger,c.mood,
        c.knockedOut,c.isPrisoner,c.convertProgress,c.trainingProgress,c.speedBuff,c.stunTimer,c.attackCooldown])]);
  };
  for (let i=0;i<1600 && !g.gameOver;i++) {
    if(i%100===0)g.setSimSpeed(1+(i/100)%3);
    if(i%182===0)g.castSpell('speed');
    if(i%103===0 && g.activeRaiders().length)g.castSpell('lightning');
    if(i%257===0 && g.healUnlocked)g.castSpell('heal');
    const was=g.heroWaveSpawned;
    g.update(.05);
    if(!was && g.heroWaveSpawned)raids++;
    maxUnits=Math.max(maxUnits,g.creatures.length);
    if(g.saveFailed || g.gold<0 || g.mana<0)throw Error('Economy or save at tick '+i);
    if(i%125===50 && !g.gameOver){
      const before=signature(),speed=g.simSpeed;
      if(!g.saveNow())throw Error('Checkpoint write at tick '+i);
      g.resetRuntimeState();
      if(!g.bootFromSaveOrFresh())throw Error('Checkpoint load at tick '+i);
      const after=signature();
      if(before!==after){
        const n=[...before].findIndex((v,k)=>v!==after[k]);
        throw Error('Reload '+i+' at '+n+' '+before.slice(n-42,n+55)+' to '+after.slice(n-42,n+55));
      }
      g.hud.hideOverlay();g.setSimSpeed(speed);reloads++;
    }
  }
  if(reloads<10 || raids<1 || g.time<625)throw Error(JSON.stringify({reloads,raids,time:g.time}));
  return {reloads,raids,maxUnits,cleared:g.wavesCleared,time:Math.round(g.time),hp:g.heartHp};
}
