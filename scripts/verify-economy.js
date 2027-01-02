// Replay the same decisions on a prior build in measure mode.
mode => {
  const g=window.__underkeep, metrics={}, results=[];
  function check(key, got, expected=true) {
    metrics[key]=got;
    if(mode!=='measure' && got!==expected)throw Error(key+' expected '+expected+', got '+got);
    results.push(key);
  }
  g.hud.closePanels();g.hud.closeModal();g.hud.hideOverlay();
  localStorage.setItem('underkeep-layout','basin');g.resetRuntimeState();g.startFresh(false);
  const {x,y}=g.grid.heartPos, tile=(i,j=0)=>g.grid.get(x+i,y+j);
  for(const c of g.creatures)c.alive=false;
  for(const t of g.grid.tiles)t.room=0;
  for(let i=-6;i<=6;i++)for(let j=-4;j<=4;j++)if(i||j)
    Object.assign(tile(i,j),{kind:4,door:0,trap:0,rally:false,mark:0,explored:true,fortified:false});
  [1,5,8,11,14,3].forEach((room,i)=>{for(let j=1;j<=3;j++)tile(i-2,j).room=room});
  const post=(kind,i,job,j=1)=>Object.assign(g.spawnCreature(kind,x+i,y+j),{
    job,jobTarget:{x:x+i,y:y+j},hunger:15,mood:80,sleepNeed:20});
  const scholar=post('gravemage',-1,'research'), smith=post('forgebrute',0,'craft'),
    helper=post('scrabbler',0,'craft',2),guest=post('rattlekin',2,'gamble'),debtor=post('emberling',-2,'idle');
  Object.assign(g,{time:500,mana:19,gold:134,reserveWages:true,hatcheryFood:4,gameOver:false,
    researchRank:0,researchProgress:96,healUnlocked:false,studySeconds:0,wagersClosed:false,
    doorKits:3,sentryKits:0,spikeKits:1,kitPriority:'door',smithTurn:0,workerTurn:0});
  const el=s=>document.querySelector(s);
  const inspect=i=>{g.clearSelection();g.inspectTileAt(x+i,y+1)};
  const click=id=>{
    const btn=el('[data-insp="'+id+'"]');
    if(mode!=='measure' && (!btn || btn.disabled))throw Error('Unavailable '+id);
    btn?.click();
  };
  const act=(i,id)=>{inspect(i);click(id)};
  const reserve=g.paydayDueNow();
  check('payroll',reserve,92);
  act(-2,'exchange');
  check('mana after exchange',g.mana,33);
  check('exchange leaves payroll',g.gold,92);
  g.gold=reserve+25;debtor.mood=30;debtor.missedPay=true;debtor.sulkFor=20;
  const payday=g.wageAcc;
  act(-2,'arrears');
  check('sulk seconds',debtor.sulkFor,0);
  check('missed pay cleared',!debtor.missedPay);
  check('back pay preserves next payday',g.wageAcc,payday);
  check('back pay leaves payroll',g.gold,reserve);
  g.mana=19;act(-1,'study');
  check('study duration',g.studySeconds,10);
  check('short study cost',19-g.mana,15);
  g.gold=reserve+40;act(-1,'scribe');
  check('research rank',g.researchRank,1);
  check('research unlock',g.healUnlocked);
  check('scribe cost',reserve+40-g.gold,8);
  g.mana=19;smith.workTimer=2;act(0,'commission');
  check('door stock',g.doorKits,4);
  check('team commission cost',19-g.mana,18);
  check('normal crafting progress kept',smith.workTimer,2);
  g.doorKits=3;act(0,'retool');
  check('sentry output',g.sentryKits,1);
  check('door kits spent',3-g.doorKits,2);
  check('priority retained',g.kitPriority,'door');
  g.mana=12;g.corpses=[{x:x+4,y,timer:5,fromHero:false}];act(1,'awaken');
  check('allies raised',g.creatures.filter(c=>c.alive && c.kind==='bonewretch').length,1);
  check('short awaken cost',12-g.mana,12);
  g.gold=reserve+20;g.corpses=[{x:x+4,y,timer:0,fromHero:true}];act(1,'procession');
  const remains=g.corpses[0];
  check('revival wait',8/g.revivalRate(remains.x,remains.y),5);
  check('hero origin retained',remains.fromHero);
  check('procession cost',reserve+20-g.gold,6);
  guest.workTimer=1;guest.mood=28;debtor.mood=80;
  act(2,'tables');
  check('gambling job on close',guest.job,'idle');
  check('gamble timer cleared',guest.workTimer,0);
  const gold=g.gold;
  act(2,'social');
  check('guest mood',guest.mood,43);
  check('food spent',4-g.hatcheryFood,1);
  check('no stakes charged',g.gold,gold);
  if(mode==='measure')return metrics;

  const saved=JSON.parse(localStorage.getItem('underkeep-save-v1'));
  check('kit conversion saved',saved.sentryKits===1 && saved.doorKits===1);
  check('procession saved',saved.corpses[0].x===x+1 && saved.corpses[0].fromHero);
  check('new research and policy saved',saved.researchRank===1 && saved.wagersClosed);
  g.updatePrisonEconomy(5);
  check('arrival uses natural revival clock',g.corpses.length,0);
  g.inspectorAction('tables');g.inspectorAction('social');
  check('no social when open',g.hatcheryFood,3);
  g.gold=g.paydayDueNow()+2;debtor.missedPay=true;
  inspect(-2);g.inspectorAction('exchange');g.inspectorAction('arrears');
  check('reserved wages protected for both orders',g.spareGold(),2);
  check('unaffordable debt remains',debtor.missedPay);
  g.mana=40;g.gold=g.paydayDueNow()+40;
  inspect(-1);g.inspectorAction('study');
  check('cannot stack study',g.mana,40);
  scholar.held=true;g.inspectorAction('scribe');scholar.held=false;
  check('scribe checks active scholar',g.spareGold(),40);
  g.researchRank=3;g.researchProgress=98;
  click('scribe');g.inspectorAction('scribe');
  check('transcription stops at cap',g.researchRank===4 && g.studySeconds===0 && g.spareGold()===36);
  g.doorKits=3;g.sentryKits=5;inspect(0);g.inspectorAction('retool');
  check('no conversion when full',g.doorKits,3);
  g.mana=18;helper.held=true;g.inspectorAction('commission');
  check('no team discount when held',g.mana,18);
  helper.held=false;g.sentryKits=0;tile(0,1).room=0;g.inspectorAction('retool');
  check('sold workshop rejects stale conversion',g.sentryKits,0);
  tile(0,1).room=8;
  g.hud.closePanels();g.clearSelection();g.hud.openRoster();el('[data-tab=rooms]').click();
  for(const b of document.querySelectorAll('#room-options button,#room-groups [data-group]'))b.setAttribute('aria-pressed','false');
  g.refreshRosterUi(true);
  const row=id=>el('[data-room-id="'+id+'"]');
  el('#rooms-economy').click();
  check('economy group',!!row(1) && !!row(8) && !!row(3) && !!row(14) && !row(5) && !row(11));
  check('filtered order total',el('#room-count').textContent.includes('/8 orders ready'));
  check('live staffing detail',row(8).innerText.includes('2 crafting'));
  el('#rooms-wages').click();check('payroll control',!g.reserveWages);
  el('#rooms-wages').click();check('payroll restored',g.reserveWages);
  const cash=g.gold;
  row(1).click();click('room-prev');
  check('previous room',g.grid.get(g.inspectedTile.x,g.inspectedTile.y).room,5);
  click('room-next');click('directory');
  check('room list restores group',g.hud.isRoomDirectoryOpen() && !!row(1) && !row(5));
  check('navigation spends nothing',g.gold,cash);
  el('#rooms-economy').click();
  check('clear group',!!row(5) && !!row(11));
  row(5).click();
  const box=el('#inspector').getBoundingClientRect(),actions=el('#insp-actions').getBoundingClientRect();
  check('landscape actions on screen',actions.right<=innerWidth && actions.bottom<=innerHeight && actions.bottom<=box.bottom+1);
  return results;
}
