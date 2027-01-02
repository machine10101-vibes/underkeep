// Verify hit targets, scrollable content, and header widths after each rotation.
()=>{
  const issues=[],el=s=>document.querySelector(s),click=s=>el(s).click();
  const bounds = (s,checkTap=true) => {
    let t=el(s),r=t.getBoundingClientRect();
    if(r.width<1 || r.height<1 ||r.top<-.5||r.bottom>innerHeight+.5||r.x<-.5||r.right>innerWidth+.5)issues.push(s+' outside');
    if(checkTap && !t.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))issues.push(s+' blocked by '+document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,60));
  };
  const done=()=>document.getAnimations().forEach(a=>{if(isFinite(a.effect.getTiming().iterations))a.finish()});
  const overflow=s=>{let t=el(s); if(t.scrollWidth>t.clientWidth+1)issues.push(s+' x+'+(t.scrollWidth-t.clientWidth))};
  const close=()=>g.hud.closePanels();
  const sheet=id=>{click('#btn-'+id);done();bounds('#'+id+'-sheet .sheet-close');overflow('#'+id+'-sheet')};
  for(const s of ['#stat-heart','#stat-creatures','#stat-workers','#btn-menu','#mission-head','#wave-line','#btn-build','#btn-spells','#btn-roster','#btn-create-worker'])bounds(s);
  for(const s of ['#topbar','#tb-stats','#toolbar','#wave-line'])overflow(s);
  const visible = s => !!el(s).getClientRects().length;
  const touch = matchMedia('(pointer:coarse)').matches;
  if (touch) {
    const checkSide = right => {
      const pad = el('#pan-zone').getBoundingClientRect();
      if (pad.width < 120 || (pad.left > innerWidth/2) !== right) issues.push('compass size or side');
      for(const arrow of ['up','right','down','left'])bounds('#pan-zone [aria-label="Move '+arrow+'"]');
      for(const target of ['#minimap','#minimap-tools','#toolbar','#mission','#wave-line']) {
        const rect = el(target).getBoundingClientRect();
        if(rect.x < pad.right && rect.right > pad.x && rect.y < pad.bottom && rect.bottom > pad.y)
          issues.push('compass covers '+target);
      }
      bounds('#minimap');
      for (const key of ['home','gate','expand']) bounds('#mm-'+key);
      const small = el('#minimap').clientWidth;
      click('#mm-expand');
      for (const btn of el('#minimap-tools').children) bounds('#'+btn.id);
      bounds('#minimap');
      if (el('#minimap').clientWidth <= small || el('#mm-expand').getAttribute('aria-expanded')!=='true') issues.push('map expansion');
      const keepTool = g.tool;
      click('#mm-gate');
      const gate = g.grid.gatePos, target = g.grid.tileToWorld(gate.x,gate.y);
      if (g.tool !== keepTool || g.camGoal?.x!==target.x || g.camGoal?.z!==target.z ||
        el('#minimap').clientWidth!==small) issues.push('map gate shortcut');
      click('#mm-expand');click('#field-backdrop');
      if (visible('#field-backdrop') || el('#minimap').clientWidth!==small) issues.push('map dismissal');
      bounds('#btn-pause');
      bounds('#btn-rate');
    };
    for(const right of [true,false]) {
      click('#btn-menu');done();bounds('#menu-pad');click('#menu-pad');click('#menu-resume');
      if (localStorage.getItem('underkeep-pad') !== (right?'right':'left')) issues.push('pad preference');
      checkSide(right);
    }
    g.setSimSpeed(1);
    for(const speed of [2,3,1]) {
      click('#btn-rate');
      if(g.simSpeed !== speed) issues.push('speed cycle');
      click('#btn-pause');
      if(g.simSpeed !== 0)issues.push('pause');
      click('#btn-pause');
      if(g.simSpeed !== speed) issues.push('resume speed');
    }
    g.hud.dismissMentor();
    const mana = g.mana;
    g.castSpell('sight');g.syncSpellHud();bounds('#cancel-aim');click('#cancel-aim');
    if(g.sightArmed || g.mana !== mana || visible('#cancel-aim'))issues.push('cancel aim');
    g.hud.dismissMentor();
  }
  bounds('#btn-focus');
  click('#btn-focus');
  for (const s of ['#minimap-wrap','#mission','#spell-dock','#mentor']) if(visible(s))issues.push(s+' still shown in focus mode');
  for (const s of ['#wave-line','#stat-heart','#btn-focus','#btn-spells']) bounds(s);
  if(localStorage.getItem('underkeep-focus') !== '1')issues.push('focus preference');
  g.hud.sayNow('Immediate order feedback');
  if(!visible('#mentor'))issues.push('hidden feedback');
  g.hud.dismissMentor();
  click('#btn-focus');
  if(el('#menu-focus').getAttribute('aria-pressed')!=='false')issues.push('focus state mismatch');
  if (innerHeight > 540) for (const label of document.querySelectorAll('#toolbar .tbtn-label')) {
    if (!label.offsetWidth || label.offsetWidth > label.parentElement.clientWidth) issues.push('tool label '+label.textContent);
  }
  if(el('#mission').classList.contains('collapsed'))click('#mission-head');
  bounds('#mission-head');bounds('#mission',false);bounds('#mission-action');
  const gold = g.gold;
  click('#mission-action');
  if (!['dig','claim'].includes(g.tool) || !g.camGoal || g.gold!==gold) issues.push('Portal shortcut');
  click('[data-tool=select]');
  bounds('#minimap');
  sheet('build');if(visible('#pan-zone'))issues.push('pad blocks sheet');overflow('#build-planner');overflow('#build-body');
  if(el('#build-body').clientHeight<38)issues.push('build height '+el('#build-body').clientHeight);
  if(innerWidth<=540 && innerHeight>540)bounds('#wave-line');
  bounds('#plan-toggle');click('#plan-toggle');done();
  bounds('#estimate-more');bounds('#estimate-sort');overflow('#build-estimate');
  click('#estimate-more');click('#estimate-sort');
  if(el('#estimate-qty').textContent!=='Price ×2')issues.push('estimate increment');
  click('#plan-toggle');
  if(visible('#price-controls') || el('#estimate-qty').textContent!=='Price ×1' ||
     el('#estimate-sort').getAttribute('aria-pressed')!=='false')issues.push('planner reset');
  click('[data-tool=lair]');done();bounds('#cancel-placement');
  if(visible('#build-sheet') || g.tool!=='lair'|| g.gold!==gold)issues.push('Lair selection');
  click('#cancel-placement');
  if(g.tool!=='select'||visible('#cancel-placement')||g.gold!==gold)issues.push('cancel placement');
  if(touch) {
    bounds('#repeat-build');click('#repeat-build');
    if (g.gold!==gold || g.tool!=='lair' || visible('#repeat-build'))issues.push('reselect without gold');
    click('#cancel-placement');
    sheet('build');click('#field-backdrop');
    if (visible('#build-sheet') || g.tool!=='select') issues.push('sheet dismissal');
    sheet('spells');click('[data-tool=dig]');
    if (visible('#spells-sheet') || g.tool!=='dig')issues.push('switch to dig');
    click('[data-tool=select]');
    click('#wave-line');
    if(!el('#insp-facts').textContent.includes('16 tiles'))issues.push('gate range');
    click('[data-insp=gate-defense]');
    if(!visible('#build-sheet') || el('[data-group-filter=defence]').getAttribute('aria-pressed')!=='true')issues.push('defense shortcut');
    click('[data-group-filter=all]');close();
  }
  sheet('build');
  click('#watch-toggle');bounds('#watch-toggle');close();
  sheet('roster');overflow('#roster-filters');overflow('#roster-sheet .sheet-head');
  click('[data-filter=skills]');done();bounds('#roster-sheet .sheet-close');overflow('#skill-options');
  click('[data-tab=rooms]');done();bounds('#roster-sheet .sheet-close');overflow('#room-groups');
  click('[data-tab=roster]');click('[data-filter=all]');close();
  sheet('spells');click('#book-greater');click('#book-read');click('#spells-body [data-spell=gild]');done();
  bounds('#book-pair');bounds('#book-cast');bounds('#book-stay');overflow('#book-tools');
  if(el('#spells-body').clientHeight<38)issues.push('spell height '+el('#spells-body').clientHeight);
  click('#book-read');click('#book-core');close();
  click('#btn-menu');done();bounds('#menu-save');bounds('#menu-resume');bounds('#menu-focus');g.hud.closeModal();
  const f2=()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'F2',code:'F2'}));
  f2();if (visible('#mission'))issues.push('focus key');f2();
  return issues;
}
