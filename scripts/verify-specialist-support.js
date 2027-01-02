// Replay the same dungeon on the previous build in measure mode.
mode => {
  const g=window.__underkeep, metrics={}, results=[];
  function check(key, got, expected=true) {
    metrics[key]=got;
    if(mode!=='measure' && got!==expected) throw Error(key+' expected '+expected+', got '+got);
    results.push(key);
  }
  g.hud.closePanels();g.hud.closeModal();g.hud.hideOverlay();
  localStorage.setItem('underkeep-layout','basin');g.resetRuntimeState();g.startFresh(false);
  const {x,y}=g.grid.heartPos, tile=(i,j=1)=>g.grid.get(x+i,y+j);
  const key=(i,j=1)=>g.doorKey(x+i,y+j);
  const spawn=(kind,i,j=1,data={})=>Object.assign(g.spawnCreature(kind,x+i,y+j),data);
  const setup=kind=>{
    g.clearSelection();
    for(const c of g.creatures)c.alive=false;
    for(const t of g.grid.tiles){
      t.room=0;
      if(t.kind===2||t.kind===11)t.explored=true;
    }
    for(let i=-6;i<=6;i++)for(let j=-4;j<=4;j++)if(i||j)
      Object.assign(tile(i,j),{kind:4,room:0,door:0,trap:0,rally:false,mark:0,explored:true,fortified:false});
    Object.assign(g,{gameOver:false,mana:42,gold:104,modalHold:false,studySeconds:0,researchRank:0,corpses:[]});
    g.chargedTraps.clear();g.spikeReady.clear();g.doorHp.clear();
    return spawn(kind,0);
  };
  const el=s=>document.querySelector(s);
  const inspect=c=>{g.clearSelection();g.selectCreature(c);g.refreshInspector()};
  const cast=(c,id='skill')=>{inspect(c);el('[data-insp='+id+']')?.click()};
  const alt=c=>cast(c,'tactic');
  let worker=setup('scrabbler');
  worker.hasteFor=4;
  for(const i of [2,3,5])Object.assign(tile(i),{kind:2,goldAmount:100,explored:false});
  cast(worker);
  check('separate seams',Number(tile(2).explored)+Number(tile(5).explored),2);
  check('reveal includes adjacent ore',tile(3).explored);
  check('survey does not mine',tile(2).goldAmount+tile(5).goldAmount,200);
  let mage=setup('gravemage');
  tile(0).room=5;
  cast(mage);
  check('study seconds',g.studySeconds,5);
  check('library pays eight HP',mage.maxHp-mage.hp,8);
  check('draw keeps yield',g.mana,60);
  let smith=setup('forgebrute');
  for(const [i,n] of [[1,185],[-2,195],[0,200]]) {
    const j=i?1:3;
    tile(i,j).door=1;g.doorHp.set(key(i,j),n);
  }
  cast(smith);
  check('second door',g.doorHp.get(key(-2)),220);
  check('first door caps',g.doorHp.get(key(1)),220);
  check('two door limit',g.doorHp.get(key(0,3)),200);
  check('weld price',g.mana,32);
  let medic=setup('bonewretch');
  const weak=spawn('ironhide',2,1,{hp:60});
  cast(medic);
  check('guard seconds',weak.bulwarkFor,4);
  check('graft healing',weak.hp,92);
  g.applyDamage(weak,20);
  check('hp after hit',weak.hp,80);
  let leech=setup('nightleech');
  leech.hp=leech.maxHp-6;
  const foe=spawn('hero_knight',1),hurt=spawn('rattlekin',-1,1,{hp:30});
  cast(leech);
  check('shared healing',hurt.hp-30,20);
  check('siphon limited to actual damage',foe.maxHp-foe.hp,26);
  check('siphon fills caster first',leech.hp,leech.maxHp);

  worker=setup('scrabbler');
  Object.assign(tile(1),{kind:1,mark:1,digProgress:.35});
  Object.assign(tile(-1),{kind:2,mark:1,goldAmount:140});
  Object.assign(worker,{job:'dig',jobTarget:{x:x+1,y:y+1}});
  const rand=Math.random;
  try {Math.random=()=>.96;alt(worker)} finally {Math.random=rand}
  check('open tiles',Number(tile(1).kind===3),1);
  check('dig order cleared',tile(1).mark,0);
  check('ore preserved',tile(-1).goldAmount,140);
  check('worker released',worker.job,'idle');
  check('cut mana',42-g.mana,6);
  smith=setup('forgebrute');
  for(const i of [1,-2,3]){
    tile(i).trap=2;g.spikeReady.set(key(i),g.time+2);
  }
  alt(smith);
  check('armed snares',g.chargedTraps.size,2);
  check('nearest spikes reset',!g.spikeReady.has(key(1))&&!g.spikeReady.has(key(-2)));
  check('distant spike untouched',!g.chargedTraps.has(key(3))&&g.spikeReady.has(key(3)));
  check('spark mana',42-g.mana,14);
  mage=setup('gravemage');
  const team=[2,20,8,4].map((skillCooldown,i)=>spawn('rattlekin',i-2,2,{skillCooldown}));
  const other=spawn('gravemage',2,1,{skillCooldown:26});
  alt(mage);
  check('longest timer',team[1].skillCooldown,14);
  check('rewind priority and floor',team.map(c=>c.skillCooldown).join(','),'2,14,2,0');
  check('no recursive rewind',other.skillCooldown,26);
  check('rewind mana',42-g.mana,16);
  medic=setup('bonewretch');
  tile(0).room=11;
  g.corpses=[5,1,0].map((timer,i)=>({timer,x:x+i,y:y+1,decay:0,fromHero:false}));
  alt(medic);
  check('resurrections',g.creatures.filter(c=>c.alive&&c.kind==='bonewretch').length-1,1);
  check('other progress',g.corpses.map(c=>c.timer).join(','),'5,0');
  check('grave mana',42-g.mana,15);
  leech=setup('nightleech');
  const rich=spawn('hero_archer',3,1,{goldCarried:38}),poor=spawn('hero_archer',1,1,{goldCarried:12});
  const prisoner=spawn('hero_archer',-1,1,{isPrisoner:true,goldCarried:85});
  alt(leech);
  check('recovered gold',g.gold-104,25);
  check('richest thief loses amount',rich.goldCarried,13);
  check('other purses unchanged',poor.goldCarried===12&&prisoner.goldCarried===85);
  check('cutpurse mana',42-g.mana,11);
  if(mode==='measure')return metrics;

  g.inspectorAction('tactic');g.inspectorAction('skill');
  check('one spend and one cooldown',g.gold===129&&g.mana===31&&leech.skillCooldown===24);
  leech.skillCooldown=0;g.gold=g.vaultCap();
  alt(leech);
  check('full vault blocks recovery',!leech.skillCooldown&&rich.goldCarried===13&&g.mana===31);
  g.gold-=.75;alt(leech);
  check('fraction conserved',g.gold===g.vaultCap()&&rich.goldCarried===12.25);
  leech=setup('nightleech');
  spawn('hero_knight',1,1,{isChampion:true,ward:40});
  const injured=spawn('scrabbler',-1,1,{hp:20});
  cast(leech);
  check('ward prevents overflow healing',injured.hp,20);
  worker=setup('scrabbler');
  Object.assign(tile(1),{kind:1,mark:1});
  inspect(worker);tile(1).mark=0;el('[data-insp=tactic]').click();
  check('erased dig order is free',!worker.skillCooldown&&tile(1).kind===1&&g.mana===42);
  smith=setup('forgebrute');tile(3).trap=2;
  inspect(smith);tile(2).door=1;el('[data-insp=tactic]').click();
  check('closed door blocks stale charge',!smith.skillCooldown&&!g.chargedTraps.size&&g.mana===42);
  tile(2).door=0;alt(smith);
  g.applySave(g.buildSave());
  check('saved snare',g.chargedTraps.has(key(3)));
  check('saved shared timer',g.creatures.some(c=>c.alive&&c.kind==='forgebrute'&&c.skillCooldown===22));
  medic=setup('bonewretch');
  g.corpses=[{timer:6,x,y:y+1,fromHero:false}];
  alt(medic);
  check('no graveyard no charge',g.mana===42&&!medic.skillCooldown&&g.corpses[0].timer===6);
  mage=setup('gravemage');tile(0).room=5;g.studySeconds=19;
  inspect(mage);
  check('HP forecast',el('[data-insp=skill]').innerText.includes('62 HP left'));
  cast(mage);check('study cap',g.studySeconds,20);
  mage.skillCooldown=0;g.mana=30;
  const blocked=spawn('nightleech',1,1,{skillCooldown:10});
  smith=spawn('forgebrute',-1);tile(-2).trap=2;
  inspect(mage);el('[data-insp=next-ready]').click();
  check('cycle skips charging caster',g.selected===smith&&g.mana===30);
  g.clearSelection();g.hud.openRoster();el('[data-tab=roster]').click();el('[data-filter=skills]').click();
  el('#skill-smart').click();
  const card=c=>el('.cast-row[data-id="'+c.id+'"]');
  check('smart chooses only usable tactic',card(smith).innerText.includes('Spark chain'));
  check('smart keeps usable primary',card(mage).innerText.includes('Soul draw'));
  check('caster HP meter',card(smith).querySelector('.cast-hp i').style.width,'100%');
  const role=el('#skill-role');
  role.value='aid';role.dispatchEvent(new Event('change'));
  check('aid shows Rewind only',!card(smith)&&!card(blocked)&&card(mage).innerText.includes('Rewind'));
  role.value='work';role.dispatchEvent(new Event('change'));
  check('work includes traps and study',!!card(mage)&&!!card(smith)&&!card(blocked));
  tile(-2).trap=0;tile(-3).door=1;g.doorHp.set(key(-3),100);g.refreshRosterUi(true);
  check('live primary fallback',card(smith).innerText.includes('Field weld')&&!card(smith).classList.contains('alt'));
  check('roster previews free',g.mana===30&&blocked.skillCooldown===10);
  role.value='all';role.dispatchEvent(new Event('change'));el('#skill-primary').click();g.hud.closePanels();
  return results;
}
