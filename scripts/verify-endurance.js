// Use the regular 3x setting and spend only resources earned in the run.
// Launch with UNDERKEEP_CAMPAIGN=basin (or cleft, stair) via verify-gameplay.py.
layout => {
 const g=window.__underkeep;
 g.hud.hideOverlay();g.hud.closeModal();g.hud.closePanels();localStorage.setItem('underkeep-layout',layout);
 g.resetRuntimeState();g.startFresh(false);g.saveHold=false;g.setSimSpeed(3);
 const order=(tool,t)=>{g.tool=tool;g.lastPaint=null;g.applyTool(t.x,t.y)};
 const cells=()=>g.grid.tiles.filter(t=>Math.abs(t.x-20)<=4 && Math.abs(t.y-20)<=4);
 const vacant=()=>cells().filter(t=>t.kind===4 && !t.room && !t.trap && !t.door);
 for(const t of cells())if(t.kind===2)order('dig',t);
 let casts=0,loads=0,parties=[],traps=0;
 for(let i=0;i<6200 && !g.gameOver;i++){
   if(i%20===0){
    const f=g.grid.gateForward;
    for(let d=1;d<=7;d++){
     const t=g.grid.get(20-d*f.x,20-d*f.y);
     if(t.kind===4 && !t.trap && g.gold>=150){order('sentry',t);traps++;}
    }
    if(g.gold>=275 && vacant().length && g.grid.countRoom(12)<14)order('temple',vacant()[0]);
   }
   g.update(.05);
   if(g.heroWaveSpawned && parties.length===g.wavesCleared){
    parties.push([Math.round(g.time),g.activeRaiders().length,g.heartHp,g.gold,Math.round(g.mana)]);
    if(!g.saveNow())throw Error('checkpoint failed');
    g.resetRuntimeState();if(!g.bootFromSaveOrFresh())throw Error('reopen failed');
    g.hud.hideOverlay();g.setSimSpeed(3);loads++;
   }
   if(g.heroWaveSpawned && g.activeRaiders().length && g.mana>=40 && i%4===0){g.castSpell('lightning');casts++}
 }
 return {layout:g.grid.layout,time:g.time,parties,loads,casts,traps,hp:g.heartHp,clears:g.wavesCleared,won:g.won,over:g.gameOver,raiders:g.activeRaiders().length};
}
