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
  reset();
  const w=spawn('scrabbler',-1), origin=g.grid.tileToWorld(19,20);
  spawn('scrabbler',1);
  const heart=g.grid.tileToWorld(20,20);
  g.pickUp(w);
  Object.assign(w,{wx:heart.x,wz:heart.z});
  g.handleEscape();
  check('Back over Heart keeps worker',w.alive && !w.held && !g.held && w.wx===origin.x && w.wz===origin.z && g.gold===450);
  if(w.alive) {g.pickUp(w);g.dropHeldAt(20,20);}
  check('Explicit Heart sale',!w.alive && g.gold>450);

  reset();
  const hero=spawn('hero_knight',3);
  const worker=spawn('scrabbler',-1);
  tile(1).room=7;
  const {at,flatMap}=Array.prototype;
  let combat=false,pin=false;
  try {
    Array.prototype.at=Array.prototype.flatMap=undefined;
    try {combat=g.canEngage(worker,hero);} catch {}
    try {pin=g.supportOrder(21,20)?.action.id==='pin';} catch {}
  } finally { Object.assign(Array.prototype,{at,flatMap}); }
  check('WebView combat routing',combat);
  check('WebView Guard Pin',pin);
  hero.knockedOut=true;
  g.pickUp(hero);
  g.castSpell('possess');
  check('No possession with captive in Hand',g.held===hero && !g.possessed && !g.possessArmed && g.mana===100);

  reset();
  Object.assign(g,{heroWaveTimer:9,raidDelay:25,heroWarn30:true,heroWarn10:true,raidConfirmUntil:9999999});
  g.applyRaidDelay();
  check('Delayed raid resets warnings',g.heroWaveTimer===34 && !g.heroWarn30 && !g.heroWarn10 && !g.raidConfirmUntil);
  g.updateHeroWave(5);
  check('Delayed raid thirty-second warning',g.heroWarn30 && !g.heroWarn10);
  g.updateHeroWave(20);
  check('Delayed raid ten-second warning',g.heroWarn10);
  g.updatePortal(1);
  check('Dormant Portal clock',g.portalCooldown===0);
  const exit=g.escapeTile(), thief=g.spawnCreature('hero_archer',exit.x,exit.y);
  thief.goldCarried=13.25;
  check('Escaped purse accounted',g.tryHeroEscape(thief) && g.goldStolen===13.25);
  spawn('scrabbler',-1);
  Object.assign(g,{wavesCleared:2,heroWaveTimer:0});
  g.updateHeroWave(.1);
  const size=g.activeRaiders().find(c=>c.isChampion).mesh.scale.x;
  const raid=g.buildSave();
  Object.assign(raid,{portalCooldown:-12,researchRank:1});
  delete raid.healUnlocked;
  raid.creatures.find(c=>c.isChampion).ward=999999;
  localStorage.setItem(key,JSON.stringify(raid));
  g.resetRuntimeState();
  check('Legacy raid slot loads',g.bootFromSaveOrFresh());
  const boss=g.activeRaiders().find(c=>c.isChampion);
  check('Champion ward limit',boss?.ward===boss?.wardMax);
  check('Champion size survives reload',boss?.mesh.scale.x===size);
  check('Restore fractional theft',g.goldStolen===13.25);
  check('Restore Heal research',g.healUnlocked);
  check('Restore dormant Portal',g.portalCooldown===0);

  reset();spawn('scrabbler',1);g.gold=620;
  check('Write healthy recovery point',g.saveNow());
  const good=localStorage.getItem(key);
  for(const [name,mutate] of [
    ['dead unit',s=>s.creatures[0].hp=0],
    ['bad level',s=>s.creatures[0].level=500],
    ['string KO',s=>s.creatures[0].knockedOut='false'],
    ['job outside grid',s=>s.creatures[0].jobTarget={x:-2,y:5}],
    ['invalid faction',s=>s.creatures[0].isHero=true],
    ['fractional sentry',s=>s.sentryKits=.25],
    ['invalid raid',s=>s.wavesCleared=10],
    ['negative payroll clock',s=>s.wageAcc=-5],
    ['damaged defense data',s=>s.defenses=[{x:21,y:20,hp:'oops'}]],
  ]){
    const s=JSON.parse(good);s.gold=811;mutate(s);
    localStorage.setItem(key+'-previous',good);localStorage.setItem(key,JSON.stringify(s));
    g.resetRuntimeState();
    check('Recover from '+name,g.bootFromSaveOrFresh() && g.gold===620);
  }
  reset();
  spawn('scrabbler',1);
  g.saveNow();
  const beforeResult=localStorage.getItem(key);
  const put=Storage.prototype.setItem;
  try {
    Storage.prototype.setItem=function(k,v){
      if(k===key)throw new DOMException('Out of space','QuotaExceededError');
      return put.call(this,k,v);
    };
    g.wavesCleared=3;
    g.finishMatch(true);
  } finally {Storage.prototype.setItem=put;}
  check('Failed result preserves playable slot',g.saveFailed && localStorage.getItem(key)===beforeResult);
  window.dispatchEvent(new Event('pagehide'));
  check('Retry interrupted result on background',!g.saveFailed && JSON.parse(localStorage.getItem(key)).won);
  window.dispatchEvent(new Event('pagehide'));
  check('Repeated background keeps prior checkpoint',localStorage.getItem(key+'-previous')===beforeResult);
  reset();
  const prev=g.hud.onNewGame,cont=g.hud.onOverlayContinue;
  g.confirmNewGame();
  const confirm=g.hud.onNewGame;
  g.handleContextLost();g.handleContextRestored();
  check('Brief graphics interruption keeps confirmation',g.hud.isOverlayOpen() && g.modalHold);
  const original=window.setTimeout;
  let warn;
  try {
    window.setTimeout=(fn,ms,...args)=>{if(ms===2200){warn=fn;return 0;}return original(fn,ms,...args);};
    g.renderer.contextLost=true;
    g.handleContextLost();
  } finally { window.setTimeout=original; }
  warn();
  const title=()=>document.querySelector('#overlay-title').textContent;
  check('Graphics warning shown',title()==='Graphics hiccup');
  g.renderer.contextLost=false;
  g.handleContextRestored();
  check('Recovery restores original actions',g.hud.isOverlayOpen() && title()==='New Game?' && g.hud.onNewGame===confirm);
  if(g.hud.onNewGame===confirm)document.querySelector('#overlay-btn').click();
  check('Keep Playing restores normal menu',g.hud.onNewGame===prev && g.hud.onOverlayContinue===cont && !g.modalHold);
  return mode==='measure'?metrics:results;
}
