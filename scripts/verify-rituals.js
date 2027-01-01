// Run the same five casts against the previous production snapshot, then exercise the new book.
() => {
  const g=window.__underkeep, grid=g.grid, {x,y}=grid.heartPos;
  const metrics={}, results=[];
  const t=(i,j=0)=>grid.get(x+i,y+j);
  const spawn=(kind,i,j=0)=>g.spawnCreature(kind,x+i,y+j);
  const check=(ok,label)=>{if(!ok) throw Error(label+' '+JSON.stringify(metrics));results.push(label);};
  const click=q=>{const el=document.querySelector(q);if(!el || el.disabled) throw Error(q);el.click();};
  g.hud.hideOverlay();g.hud.closeModal();g.hud.closePanels();g.clearSelection();g.disarmSpells();
  for (const c of g.creatures) c.alive=false;
  for (const tile of grid.tiles) {tile.room=0;tile.rally=false;}
  for(let i=-7;i<=7;i++)for(let j=-7;j<=7;j++)if(i||j)
    Object.assign(t(i,j),{kind:4,door:0,trap:0,mark:0,fortified:false,explored:true});
  Object.assign(g,{mana:120,gold:400,gameOver:false,healUnlocked:true,researchRank:2,possessed:null,held:null,ashreaverCd:10});
  const worker=spawn('scrabbler',-2),tank=spawn('ironhide',-1),scout=spawn('skitterwing',1,1);
  const enemy=spawn('hero_knight',1),second=spawn('hero_knight',3),third=spawn('hero_knight',5);
  g.castSpell('speed');metrics.haste=worker.hasteFor;
  tank.hp=80;t(-1).room=2;
  g.castSpell('heal');metrics.heal=tank.hp-80;
  g.castSpell('lightning');metrics.chain=third.maxHp-third.hp;
  tank.speedBuff=0;g.mana=100;g.musterAt(x-1,y);metrics.muster=tank.speedBuff;
  g.researchRank=4;
  for(let i=-6;i<=6;i++)for(let j=-6;j<=6;j++)t(i,j).explored=false;
  g.castSightAt(x,y);
  let seen=0;
  for(let i=-6;i<=6;i++)for(let j=-6;j<=6;j++)if(t(i,j).explored)seen++;
  metrics.sight=seen;
  // End comparison
  check(metrics.haste===8,'rank two Haste');
  check(metrics.heal===66,'Lair healing boost');
  check(metrics.chain===17 && second.hp===second.maxHp-34 && enemy.hp===enemy.maxHp-69,'three unique lightning hits');
  check(metrics.muster===4 && worker.speedBuff===8,'muster accelerates responding fighter');
  check(metrics.sight===169,'rank four Sight');
  const spend=(id)=>g.castSpell(id);
  g.mana=100;g.researchRank=0;
  worker.goldCarried=85;
  for(const id of ['collect','harvest','rewind','sanctuary','disarm'])spend(id);
  check(g.mana===100 && worker.goldCarried===85,'rituals need matching rooms');
  t(-2,1).room=1;t(-3,1).room=3;t(-4,1).room=5;t(-5,1).room=12;t(-6,1).room=6;
  t(-6,1).kind=3;spend('disarm');
  check(g.mana===100,'neutral portal cannot cast');
  t(-6,1).kind=4;
  const card=id=>document.querySelector('#spells-body [data-spell="'+id+'"]');
  const book=()=>{g.hud.showSheet('spells');};
  const cast=id=>{book();card(id).click();};
  const held=spawn('scrabbler',-4);held.held=true;held.goldCarried=80;
  const carrier=spawn('scrabbler',-3);carrier.goldCarried=50;
  worker.job='haul';worker.jobTarget={x,y};
  g.hatcheryFood=4;
  book();click('#book-rituals');
  check(!card('collect').hidden && card('speed').hidden && document.querySelectorAll('#spell-dock .spell').length===8,'separate book and quick dock');
  check(card('collect').innerText.includes('88 left'),'mana after cast');
  click('#book-read');card('collect').click();
  check(g.mana===100 && g.gold===400 && g.hud.isSpellbookOpen() && document.querySelector('#book-note').innerText.includes('Scrabblers'),'inspect without casting');
  click('#book-read');click('#book-sort');
  check(+card('harvest').style.order===18 && +card('collect').style.order===12,'sort by live cost');
  click('#book-ready');
  check(card('rewind').hidden && !card('collect').hidden,'ready filter');
  card('collect').click();
  check(g.gold===500 && worker.goldCarried===0 && carrier.goldCarried===35 && g.mana===88,'collect only carried gold');
  check(held.goldCarried===80 && worker.job==='idle' && !worker.jobTarget,'skip held worker and cancel empty haul');
  g.gold=g.vaultCap()-7;cast('collect');spend('collect');
  check(carrier.goldCarried===28 && g.gold===g.vaultCap() && g.mana===76,'partial vault and no repeat charge');
  cast('harvest');spend('harvest');
  check(g.hatcheryFood===6 && g.mana===58,'food cap and no second charge');
  const mage=spawn('gravemage',-6,-2);
  Object.assign(mage,{skillCooldown:24});
  scout.skillCooldown=12;tank.skillCooldown=4;carrier.skillCooldown=2;held.skillCooldown=17;
  cast('rewind');
  check(mage.skillCooldown===16 && scout.skillCooldown===4 && !tank.skillCooldown && carrier.skillCooldown===2 &&
    held.skillCooldown===17 && g.mana===32,'three longest available cooldowns');
  scout.bulwarkFor=2;
  cast('sanctuary');spend('sanctuary');
  check(tank.bulwarkFor===6 && !held.bulwarkFor && !mage.bulwarkFor && scout.bulwarkFor===2 &&
    !enemy.bulwarkFor && g.mana===8,'sanctuary radius and shield preservation');
  g.mana=50;g.researchRank=3;
  const far=spawn('hero_archer',6), captive=spawn('hero_knight',2,1);
  captive.isPrisoner=true;
  for(const c of [enemy,second,third,far,captive])c.attackCooldown=0;
  book();
  check(+card('disarm').style.order===26 && card('disarm').innerText.includes('24 left'),'rank discount preview');
  card('disarm').click();
  check([enemy,second,third].every(c=>c.attackCooldown===4) && !far.attackCooldown &&
    !captive.attackCooldown && g.mana===24,'disarm nearest three active raiders');
  spend('disarm');check(!far.attackCooldown && g.mana===24,'mana recheck');
  const save=JSON.parse(localStorage.getItem('underkeep-save-v1'));
  g.applySave(save);
  check(g.mana===24 && g.hatcheryFood===6 && g.creatures.filter(c=>c.alive && c.isHero && c.attackCooldown===4).length===3 &&
    g.creatures.some(c=>c.kind==='gravemage' && c.skillCooldown===16),'rituals persist across reload');
  g.mana=50;g.hatcheryFood=0;book();
  const stale=card('harvest');t(-3,1).room=0;stale.click();
  check(g.mana===50 && !g.hatcheryFood,'sold room rejects stale click');
  book();g.mana=0;g.syncSpellHud();g.syncRituals();
  check(document.querySelector('#book-note').textContent.includes('Nothing ready'),'empty book recovery hint');
  return results;
}
