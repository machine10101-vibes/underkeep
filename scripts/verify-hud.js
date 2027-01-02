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
  if(el('#mission').classList.contains('collapsed'))click('#mission-head');
  bounds('#mission-head');bounds('#mission',false);click('#mission-head');
  bounds('#minimap');
  sheet('build');overflow('#build-planner');overflow('#build-body');
  if(el('#build-body').clientHeight<38)issues.push('build height '+el('#build-body').clientHeight);
  click('#watch-toggle');bounds('#watch-toggle');close();
  sheet('roster');overflow('#roster-filters');overflow('#roster-sheet .sheet-head');
  click('[data-filter=skills]');done();bounds('#roster-sheet .sheet-close');overflow('#skill-options');
  click('[data-tab=rooms]');done();bounds('#roster-sheet .sheet-close');overflow('#room-groups');
  click('[data-tab=roster]');click('[data-filter=all]');close();
  sheet('spells');click('#book-greater');click('#book-read');click('#spells-body [data-spell=gild]');done();
  bounds('#book-pair');bounds('#book-cast');bounds('#book-stay');overflow('#book-tools');
  if(el('#spells-body').clientHeight<38)issues.push('spell height '+el('#spells-body').clientHeight);
  click('#book-read');click('#book-core');close();
  click('#btn-menu');done();bounds('#menu-save');bounds('#menu-resume');g.hud.closeModal();
  return issues;
}
