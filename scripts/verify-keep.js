// The first section can run on both releases with the same room layout.
() => {
  const g=window.__underkeep, grid=g.grid, {x,y}=grid.heartPos;
  const results=[], measured={};
  const check=(ok,label)=>{ if(!ok) throw Error(label+' '+JSON.stringify(measured)); results.push(label); };
  const tile=(i,j=0)=>grid.get(x+i,y+j);
  const assign=(kind,i,j,job)=>Object.assign(g.spawnCreature(kind,x+i,y+j),{
    job, jobTarget:{x:x+i,y:y+j}, mood:60, hunger:0, sleepNeed:0, trainNeed:85, workTimer:0
  });
  const inspect=(i,j=0)=>{g.clearSelection();g.inspectTileAt(x+i,y+j);};
  const click=selector=>{
    const e=document.querySelector(selector);
    if (!e || e.disabled) throw Error('Unavailable '+selector);
    e.click();
  };
  const order=id=>click('[data-insp="'+id+'"]');
  g.hud.closePanels();g.hud.hideOverlay();g.hud.closeModal();g.clearSelection();
  for(const c of g.creatures) c.alive=false;
  for(const t of grid.tiles) t.room=0;
  for(let i=-6;i<=6;i++) for(let j=-4;j<=4;j++) if(i||j)
    Object.assign(tile(i,j),{kind:4,room:0,door:0,trap:0,fortified:false,explored:true,rally:false,mark:0});
  tile(-4).room=3; tile(-3).room=2; tile(-2).room=12; tile(-1).room=7;
  tile(1).room=tile(2).room=tile(3).room=4;
  tile(-1,2).room=tile(-2,2).room=8;
  tile(1,2).room=5; tile(3,2).room=11;
  Object.assign(g,{gameOver:false,mana:100,gold:400,reserveWages:false,heartHp:460,studySeconds:20,
    researchRank:0, researchProgress:0, doorKits:0, sentryKits:0, spikeKits:0, kitPriority:'auto',
    workerTurn:0,smithTurn:0, corpses:[], modalHold:false});
  g.setSimSpeed(1);
  g.update(.5);
  measured.study=g.studySeconds;
  g.setSimSpeed(0);
  g.mana=100;g.hatcheryFood=6;
  const sleeper=assign('rattlekin',-3,0,'sleep');
  Object.assign(sleeper,{hp:20,maxHp:100,hunger:65,sleepNeed:80});
  sleeper.bedKey=(x-3)+','+y; g.bedOwners.set(sleeper.bedKey,sleeper.id);
  inspect(-4); order('banquet');
  measured.feast=sleeper.hp;
  const priest=assign('gravemage',-2,0,'pray');
  g.heartHp=460;inspect(-2);order('mend');
  measured.mana=100-g.mana;
  const student=assign('emberling',2,0,'train');
  const left=assign('rattlekin',1,0,'train');
  const right=assign('rattlekin',3,0,'train');
  g.updateMinionJob(student,1,true);
  measured.training=student.trainingProgress;
  const smith=assign('scrabbler',-1,2,'craft');
  const partner=assign('scrabbler',-2,2,'craft');
  g.updateWorkerJob(smith,1,true);
  measured.crafting=+(smith.workTimer/smith.workEfficiency()).toFixed(3);
  // Measurements complete
  check(measured.study===20,'no study time lost to idle library');
  check(measured.feast===30 && sleeper.hunger===30,'feast treats wounds and hunger');
  check(measured.mana===32 && g.heartHp===500,'prayer discount');
  check(measured.training===1.4,'two training partners');
  check(measured.crafting===1.25,'adjacent crafters');
  partner.held=true;
  const work=smith.workTimer;
  g.updateWorkerJob(smith,1,true);
  check(Math.abs(smith.workTimer-work-smith.workEfficiency())<1e-6,'held crafter excluded');
  priest.held=true;g.heartHp=460;
  check(g.roomOrder(x-2,y).action.label.includes('40 mana'),'no prayer discount for held');
  g.mana=100; inspect(-3);order('triage');
  check(sleeper.hp===60 && g.mana===85,'lair triage');
  sleeper.hp=97;inspect(-3);order('triage');g.inspectorAction('triage');
  check(sleeper.hp===100 && g.mana===83,'triage charges only missing health');
  left.trainingProgress=right.trainingProgress=7;
  inspect(1);order('drill');
  check(student.trainingProgress===3.4 && g.hatcheryFood===2,'food drill selects active trainee');
  student.trainingProgress=7;g.inspectorAction('drill');
  check(g.hatcheryFood===2,'drill respects remaining credit');
  const guard=assign('ironhide',-1,0,'guard');
  inspect(-1);order('shieldwall');g.inspectorAction('shieldwall');
  check(guard.bulwarkFor===6 && g.mana===65 && !left.bulwarkFor,'posted guards only, no double charge');
  const hp=guard.hp;g.applyDamage(guard,20);check(guard.hp===hp-12,'shield wall damage reduction');
  inspect(-1,2);order('commission');
  check(g.doorKits===1 && g.mana===41 && smith.workTimer>0,'commission preserves crafting progress');
  g.doorKits=g.sentryKits=5;g.researchRank=2;g.inspectorAction('commission');
  check(g.spikeKits===0 && g.mana===41,'no spike kits from workers');
  const forge=assign('forgebrute',-2,2,'craft');
  g.inspectorAction('commission');
  check(g.spikeKits===1 && g.mana===23,'smith unlock and adjacent helper discount');
  g.corpses=[{x:x+3,y:y+2,fromHero:false,timer:6},{x:x+3,y:y+2,fromHero:false,timer:1}];
  g.mana=17;inspect(3,2);g.inspectorAction('awaken');
  check(g.mana===17 && g.corpses.length===2,'awaken requires mana');
  g.mana=50;inspect(3,2);order('awaken');
  check(g.mana===28 && g.corpses.length===1 && g.corpses[0].timer===6 &&
    g.creatures.some(c=>c.alive && c.kind==='bonewretch'),'raise newest remains with normal yard rules');
  // A newer corpse in the yard can have a shorter wait than older remains outside it.
  g.corpses=[{x:x+3,y:y+2,fromHero:false,timer:0},{x:x+4,y:y+2,fromHero:false,timer:2}];
  g.mana=50;inspect(3,2);order('awaken');
  check(g.mana===28 && g.corpses.length===1 && g.corpses[0].timer===0,'awaken compares actual time left');
  tile(3,2).room=0;g.inspectorAction('awaken');
  check(g.mana===28 && g.corpses.length===1,'sold room stops order');
  const save=JSON.parse(localStorage.getItem('underkeep-save-v1'));
  check(save.corpses.length===1 && save.mana===28 && save.spikeKits===1,'orders saved');
  g.clearSelection();g.hud.openRoster();click('[data-tab=rooms]');
  const row=id=>document.querySelector('[data-room-id="'+id+'"]');
  check(row(4).innerText.includes('3 tiles') && !row(11),'directory counts claimed tiles');
  click('#rooms-largest');
  check(document.querySelector('.room-entry').dataset.roomId==='4','largest room first');
  click('#rooms-ready');
  check(row(2)?.querySelector('.available')?.textContent.includes('Reveille') && row(8),'ready includes healthy sleeper with food');
  g.hatcheryFood=0;g.refreshRosterUi(true);
  check(!row(2) && row(8),'ready filter reacts to food');
  g.mana=0;g.refreshRosterUi(true);
  check(!row(8),'ready filter reacts to mana');
  click('#rooms-ready'); click('[data-room-id="8"]');
  check(!g.hud.isRosterOpen() && g.inspectedTile.y===y+2 && g.camGoal && g.mana===0,'focus without spending');
  return results;
}
