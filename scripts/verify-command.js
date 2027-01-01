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

  const place=(tool,i)=>{g.setTool(tool);g.applyTool(20+i,20);};
  const stroke=(tool,...cells)=>{
    g.setTool(tool);g.paint=true;
    for(const i of cells)g.paintToward({x:20+i,y:20});
    g.paint=false;g.lastPaint=null;g.paintStroke=null;
  };
  const batch=(tool,a,b)=>{
    g.setTool(tool);g.placeStart={x:20+a,y:20};g.placeEnd={x:20+b,y:20};
    const n=g.placementCells().filter(c=>c.ok).length;
    g.commitPlacement();return n;
  };
  const corridor=i=>{tile(i,1).kind=tile(i,-1).kind=1;};
  const countFlags=()=>g.grid.tiles.filter(t=>t.rally).length;
  const event=(type,i,button=0)=>g.canvas.dispatchEvent(new MouseEvent(type,{
    button,clientX:i*60,clientY:120,cancelable:true
  }));
  const touch=(type,i,id=1)=>g.canvas.dispatchEvent(new TouchEvent('touch'+type,{
    changedTouches:[new Touch({identifier:id,clientX:i*60,clientY:120,target:g.canvas})],cancelable:true
  }));
  // Dispatch browser input with fixed tile picks, independent of camera and graphics quality.
  reset();
  const pick=g.pointerToTile,world=g.pointerToWorld,hover=g.hud.setHoverInfo;
  let hint='';
  g.pointerToTile=p=>({x:20+Math.round(p.clientX/60),y:20});
  g.pointerToWorld=p=>g.grid.tileToWorld(20+Math.round(p.clientX/60),20);
  g.hud.setHoverInfo=info=>{hint=info?.hint??'';};
  const point=i=>{g.updatePointerHover({clientX:i*60,clientY:120},g.canvas);return hint;};
  try {
    g.ignoreMouseUntil=0;g.setTool('rally');
    event('mousedown',1);event('mousemove',2);event('mousemove',3);
    check('mouse preview has no charge',g.gold,450);
    event('mouseup',3);
    check('mouse banner cost',450-g.gold,40);
    check('mouse one banner at release',countFlags()===1 && tile(3).rally);
    reload();check('one charge saved',g.gold,410);
    check('release tile saved',tile(3).rally);
    reset();g.ignoreMouseUntil=0;g.setTool('rally');
    event('mousedown',1);event('mousemove',2);g.handleEscape();event('mouseup',2);
    check('escape cancels banner',countFlags(),0);check('escape preserves gold',g.gold,450);
    reset();g.ignoreMouseUntil=0;g.setTool('rally');
    event('mousedown',1);event('mousemove',2);g.hud.toggleMenu();event('mouseup',2);
    check('menu cancels banner',countFlags(),0);g.hud.closeModal();
    reset();g.ignoreMouseUntil=0;g.setTool('rally');
    event('mousedown',1);event('mousemove',2);event('mousedown',2,2);event('mouseup',2,2);event('mouseup',2);
    check('right click cancels banner',countFlags(),0);
    reset();g.setTool('rally');g.gold=40;
    touch('start',1);touch('move',2);touch('move',3);touch('end',4);
    check('one flag budget reaches finger lift',tile(4).rally);
    check('no abandoned flag',!tile(1).rally);
    check('exact one flag budget',g.gold,0);
    reset();g.setTool('rally');
    touch('start',1);touch('move',2);touch('cancel',2);
    check('canceled touch no gold spent',g.gold,450);check('canceled touch no flag',countFlags(),0);
    touch('start',1);touch('move',2);touch('start',3,2);touch('move',4,2);touch('end',4,2);touch('end',2);
    check('pinch cancels pending rally',g.gold,450);
    reset();g.setTool('rally');
    touch('start',1);touch('end',1);
    check('single tap places once',tile(1).rally && g.gold===410);
    touch('start',1);touch('end',1);
    check('tap same flag lowers it',!tile(1).rally && g.gold===410);
    reset();tile(1).room=1;g.gold=1150;g.setTool('sell');
    check('overfull preview warns',point(1).includes('150g'));
    g.sellAt(21,20);
    check('keep occupied treasury',tile(1).room,1);
    check('capacity covers gold',g.vaultCap()>=g.gold);
    check('blocked sale never discards gold',g.gold,1150);
    reset();tile(1).room=1;g.gold=998.75;g.setTool('sell');
    check('refund limited by smaller vault',point(1).includes('1.25g'));
    g.sellAt(21,20);check('partial treasury sale completes',!tile(1).room && g.gold===1000);
    reload();check('partial refund persists',g.gold,1000);
    reset();tile(1).room=6;tile(1).trap=2;g.setTool('sell');
    check('portal plate quote',point(1).includes('45g'));
    g.defenseOrder('snare',tile(1));g.sellAt(21,20);
    check('recover portal plate',tile(1).trap,0);
    check('portal plate refund',g.gold,495);
    check('portal snare cleared',!g.chargedTraps.has('21,20'));
    g.sellAt(21,20);check('portal protected',tile(1).room,6);
    check('no second refund',g.gold,495);
    reset();tile(1).room=6;place('rally',1);place('sell',1);
    check('portal banner refund',g.gold,430);
    check('portal remains after banner sale',tile(1).room===6 && !tile(1).rally);
    reset();corridor(1);place('door',1);g.setTool('lair');
    check('doorway room preview blocked',point(1).toLowerCase().includes('door'));
    g.applyTool(21,20);check('room skips doorway',tile(1).room,0);
    check('no invalid room charge',g.gold,375);
    place('door',1);check('door remains operable',tile(1).door,2);
    reset();corridor(2);place('door',2);
    check('batch preview skips doorway',batch('lair',1,3),2);
    check('batch spends on two legal rooms',g.gold,175);
    check('batch keeps corridor',tile(1).room===2 && !tile(2).room && tile(3).room===2);
    reset();tile(1).room=2;tile(1).door=1;
    place('door',1);check('legacy overlapping door can open',tile(1).door,2);
    spawn('rattlekin',1);place('door',1);check('occupied legacy door stays open',tile(1).door,2);
    reset();tile(1).room=2;tile(1).trap=2;tile(2).room=3;
    stroke('sell',1,2,1);
    check('backtracking leaves room intact',tile(1).room,2);
    check('one sale per tile per gesture',g.gold,570);
    stroke('sell',1);check('fresh stroke can sell room',g.gold,620);
    reset();corridor(1);corridor(2);stroke('door',1,2,1);
    check('backtrack leaves new door closed',tile(1).door,1);
    check('two door charges only',g.gold,300);
    stroke('door',1);check('new stroke toggles door',tile(1).door,2);
  } finally {g.pointerToTile=pick;g.pointerToWorld=world;g.hud.setHoverInfo=hover;}

  reset();
  for(const i of [1,2,3,4])tile(i).kind=1;
  tile(1).mark=1;tile(2).mark=3;tile(3).fortified=true;tile(4).mark=1;
  stroke('dig',1,2,3,4);
  check('erase both requested digs',tile(1).mark===0 && tile(4).mark===0);
  check('dig eraser preserves fortify order',tile(2).mark,3);
  check('dig eraser preserves finished wall',tile(3).fortified);
  tile(1).mark=3;tile(2).mark=1;stroke('fortify',1,2);
  check('fortify eraser preserves dig',tile(2).mark,1);
  tile(3).fortified=true;stroke('fortify',3);
  check('finished wall cannot be queued again',tile(3).mark,0);
  stroke('dig',3);check('deliberate dig removes wall',!tile(3).fortified && tile(3).mark===1);
  reset();tile(1).kind=tile(2).kind=3;tile(1).mark=2;
  stroke('claim',1,2);
  check('erase explicit claim only',tile(1).claimOrder,'canceled');
  check('untagged dirt keeps auto expansion',tile(2).claimOrder!=='canceled');

  for(const [label,level,gold] of [['no gym',1,450],['level cap',10,450],['no funds',1,0],['no pit',5,450]]){
    reset();tile(3).room=7;if(label==='no funds')tile(5).room=4;
    g.gold=gold;
    const sentry=Object.assign(spawn('rattlekin',1),{level,trainNeed:95});
    g.assignJobs(.05);
    check(label+' still assigned guard duty',sentry.job,'guard');
    for(let n=0;n<45;n++)tick(.05);
    check(label+' reaches post',sentry.x,23);
    check(label+' stays on duty',sentry.job,'guard');
  }
  reset();tile(3).room=7;tile(4).room=4;
  const rookie=Object.assign(spawn('rattlekin',1),{trainNeed:95});
  g.assignJobs(.05);check('affordable training before guard duty',rookie.job,'train');
  reset();tile(3).room=7;tile(4).room=3;
  const diner=Object.assign(spawn('rattlekin',1),{hunger:90,trainNeed:95});
  g.assignJobs(.05);check('food before guard duty',diner.job,'eat');
  reset();tile(1).room=4;
  const trainee=spawn('rattlekin',1);g.pickUp(trainee);g.dropHeldAt(21,20);
  tick(.1);place('rally',3);
  check('paid banner respects training order',trainee.job,'train');
  tick(.1);check('training continues at paid flag',+trainee.trainingProgress.toFixed(3),.2);
  g.musterAt(24,20);check('magic banner can interrupt',trainee.job==='guard' && trainee.jobTarget?.x===24);
  reset();const unpaid=spawn('rattlekin',1);unpaid.missedPay=true;
  place('rally',3);g.assignJobs(.05);check('unpaid guard refuses ordinary flag',unpaid.job!=='guard');
  reset();tile(1).room=2;
  const resting=spawn('ironhide',1);resting.sleepNeed=90;g.assignSleep(resting);
  place('rally',3);check('paid banner leaves sleeper resting',resting.job,'sleep');
  check('paid banner keeps bed',g.bedOwners.get('21,20')===resting.id);
  return mode==='measure'?metrics:results;
}
