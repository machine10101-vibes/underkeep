// Cross-system regressions. Measure mode runs unchanged against the preceding pack.
mode => {
  const g = window.__underkeep, out = {}, results = [];
  const check = (name,value,expected=true) => {
    out[name] = value;
    if (mode !== 'measure' && value !== expected) throw Error(name+' expected '+expected+', got '+value);
    results.push(name);
  };
  const el = selector => document.querySelector(selector);
  const card = id => el('#spells-body [data-spell="'+id+'"]');
  const fresh = () => {
    g.hud.hideOverlay();g.hud.closeModal();g.hud.closePanels();g.clearSelection();
    g.resetRuntimeState();g.startFresh(false);g.disarmSpells();
    Object.assign(g,{saveHold:false,mana:100,gold:600,gameOver:false,modalHold:false});
    g.setSimSpeed(0);g.syncSlowHud();g.syncSpellHud();
  };
  fresh();
  g.gold=609;g.syncSlowHud();
  check('Mission counts single gold',el('.goal-num').textContent,'609 / 2500');
  g.gold=609.9;g.syncSlowHud();
  check('Mission floors fractional gold',el('.goal-num').textContent,'609 / 2500');
  g.hud.showSheet('spells');
  for(const id of ['ready','read','sort','stay']) {
    const btn=el('#book-'+id);
    if(btn.getAttribute('aria-pressed')==='true')btn.click();
  }
  el('#book-core').click();
  for (const [id,flag] of [['sight','sightArmed'],['callToArms','callArmed'],['possess','possessArmed'],['caveIn','caveInArmed']]) {
    g.mana=100;g.castSpell(id);g.mana=0;g.syncSpellHud();g.syncRituals();
    check(id+' free cancel hint',card(id).querySelector('.spell-hint').textContent,'Cancel aim');
    check(id+' never previews negative mana',card(id).querySelector('.book-balance').textContent,'0 left');
    g.castSpell(id);check(id+' cancel after mana drain',!g[flag] && g.mana===0);
  }
  g.mana=30;g.castSpell('sight');g.castSpell('caveIn');
  check('Failed Cave-In preserves Sight',g.sightArmed && !g.caveInArmed && g.mana===30);
  g.mana=50;g.castSpell('caveIn');
  check('Valid switch keeps only Cave-In',g.caveInArmed && !g.sightArmed);
  g.castSpell('lightning');
  check('Empty lightning preserves Cave-In',g.caveInArmed && g.mana===50);
  g.disarmSpells();g.mana=100;g.castSpell('callToArms');
  const {x,y}=g.grid.heartPos;
  const tile=g.grid.get(x+1,y+1);
  tile.rally=true;g.handlePrimaryAt(tile.x,tile.y,{x:0,z:0});
  check('Duplicate banner retains aim',g.callArmed && g.mana===100);
  tile.rally=false;g.handlePrimaryAt(tile.x,tile.y,{x:0,z:0});
  check('Retarget banner charges once',tile.rally && !g.callArmed && g.mana===72);
  fresh();
  const guard=g.spawnCreature('ironhide',x+1,y+1);
  g.selectCreature(guard);g.saveNow();g.castSpell('possess');
  const saved=()=>JSON.parse(localStorage.getItem('underkeep-save-v1'));
  check('Possess entered',g.possessed===guard && g.mana===65);
  check('Possess cost checkpointed',saved().mana,65);
  g.mana=1;g.hud.showSheet('spells');
  check('Exit preview',card('possess').querySelector('.spell-hint').textContent,'Release');
  check('Exit is free',card('possess').querySelector('.book-balance').textContent,'1 left');
  g.castSpell('possess');check('No charge to leave',!g.possessed && g.mana===1);
  fresh();
  const room=g.grid.get(x+1,y+1);
  room.room=1;g.heartHp=405;
  g.hud.showSheet('spells');el('#book-greater').click();
  room.room=0;card('gild').click();
  check('Lost room spends nothing',g.gold===600 && g.mana===100 && g.heartHp===405);
  check('Lost room leaves book open',g.hud.isSpellbookOpen());
  check('Lost room reason',card('gild').querySelector('.spell-hint').textContent,'Need Treasury');
  g.hud.showSheet('spells');room.room=1;g.syncRituals();card('gild').click();
  check('Rebuilt room casts and closes',!g.hud.isSpellbookOpen() && g.mana===84 && g.gold===570 && g.heartHp===465);
  fresh();
  // Selling the second Lair floor before the first raid closes the gate again.
  g.time=300;
  g.grid.get(x+2,y).room=6;
  g.grid.get(x-2,y).room=2;
  g.grid.get(x-2,y+1).room=2;
  g.heroWaveTimer=22;g.updateHeroWave(.05);
  check('First warning fired',g.heroWarn30);
  g.grid.get(x-2,y+1).room=0;g.updateHeroWave(.05);
  check('Gate resealed resets grace',g.heroWaveTimer,90);
  check('Grace restores warning',!g.heroWarn30 && !g.heroWarn10);
  g.heroWaveTimer=9;g.heroWarn10=true;g.raidConfirmUntil=performance.now()+10000;
  g.updateHeroWave(.05);
  check('Gate invalidates stale raid confirmation',!g.raidConfirmUntil);
  check('Gate resets imminent warning',!g.heroWarn10);
  return mode==='measure'?out:results;
}
