"""Run after npm run build, with Python Playwright and Chromium installed.

Uses an isolated browser context and serves only the local dist/ build.
Set CHROMIUM_PATH to use a system Chromium installation.
"""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
URL = "http://localhost/underkeep/game.html?q=low"


def serve(route):
    path = urlsplit(route.request.url).path.removeprefix("/underkeep/")
    file = (DIST / (path or "index.html")).resolve()
    if file.is_relative_to(DIST) and file.is_file():
        route.fulfill(path=file)
    else:
        route.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM_PATH"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    check_hud = os.getenv("UNDERKEEP_HUD") == "1"
    page = browser.new_page(viewport={"width": 1280, "height": 800}, has_touch=check_hud)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Production recovers from individual tick failures and reports them as
    # warnings. Fail the test even when the next frame appears to work.
    def check_console(msg):
        if msg.type == "error" or (msg.type == "warning" and msg.text.startswith("[underkeep]") and
            not msg.text.startswith(("[underkeep] could not read checkpoint", "[underkeep] checkpoint failed to restore"))):
            errors.append(msg.text[:500])
    page.on("console", check_console)
    page.route("**/*", serve)
    # Advance gameplay explicitly, so the assertions are independent of rendering speed.
    page.add_init_script("""let seed = 41;
        Math.random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
        window.requestAnimationFrame = () => 1;""")
    page.goto(URL, timeout=120000)
    # UNDERKEEP_HUD=1 checks mobile hit targets with the simulation clock held.
    if check_hud:
        probe = Path(__file__).with_name("verify-hud.js").read_text()
        page.evaluate("""() => {
            window.g=window.__underkeep;
            g.hud.hideOverlay();g.hud.closePanels();g.syncSlowHud();g.syncSpellHud();
        }""")
        sizes = [(375,812),(844,390),(915,412),(667,375),(568,320),(640,360),
                 (740,360),(320,640),(360,800),(412,915),(768,1024),(1280,720)]
        for w,h in sizes:
            page.set_viewport_size(dict(width=w,height=h))
            page.wait_for_timeout(140)
            issues = page.evaluate(probe)
            assert not issues, (w,h,issues)
            print('HUD passed', w, h)
        # Dispatch real touch pointers. The simulation is stopped so we can
        # distinguish a tap between frames from movement during a hold.
        page.set_viewport_size(dict(width=844, height=390))
        page.wait_for_timeout(160)
        cdp = page.context.new_cdp_session(page)
        rect = page.locator('#pan-zone').bounding_box()
        def touch(kind, *positions):
            points = [dict(id=i, x=rect['x'] + rect['width'] * x, y=rect['y'] + rect['height'] * y)
                      for i, (x, y) in enumerate(positions)]
            # Chromium can coalesce pointer moves until the next display frame.
            if kind == 'Move':
                page.evaluate("window.moved=false; window.addEventListener('pointermove',()=>window.moved=true,{once:true})")
            cdp.send('Input.dispatchTouchEvent', dict(type='touch' + kind, touchPoints=points))
            if kind == 'Move':
                page.wait_for_function('window.moved', polling=15, timeout=3000)
        page.evaluate("""() => {
            g.hud.dismissMentor(); g.camGoal=null; g.camVel.set(0,0,0);
            g.setTool('dig');
            window.travel = () => {
                const from=g.camTarget.clone(), cam=g.renderer.camera;
                const fw=from.clone().sub(cam.position).setY(0).normalize();
                const right=fw.clone().cross(cam.up).normalize();
                g.updateCamera(.03);
                const step=g.camTarget.clone().sub(from);
                return [Math.round(step.dot(right)*100), Math.round(-step.dot(fw)*100)];
            };
        }""")
        touch('Start', (.68,.5))
        careful = page.evaluate('travel()')[0]
        touch('Move', (1.13,.5))
        fast = page.evaluate('travel()')[0]
        touch('Move', (.5,.5))
        touch('End')
        assert 0 < careful < fast and page.evaluate('g.camGoal===null')
        touch('Start', (.5,.5))
        touch('End')
        assert page.evaluate('''() => {
            const h=g.grid.heartPos, w=g.grid.tileToWorld(h.x,h.y);
            return g.camGoal?.x===w.x && g.camGoal?.z===w.z && g.tool==='dig';
        }''')
        for rotation in (0, .78):
            page.evaluate('g.rotateCamera(' + str(rotation) + ')')
            touch('Start', (.5,.18))
            assert page.evaluate('travel()')[1] < 0
            assert page.evaluate('travel()')[1] < 0
            touch('Move', (.81,.19))
            x, y = page.evaluate('travel()')
            assert x > 0 and x == -y and page.locator('#pan-zone .lit').count() == 2
            touch('Move', (.5,.5))
            assert page.evaluate('travel()') == [0,0]
            touch('Move', (1.12,.5))
            assert page.evaluate('travel()')[0] > 0
            touch('End')
            assert page.evaluate('travel()') == [0,0]
        touch('Start', (.18,.5))
        assert page.evaluate('travel()')[0] < 0
        touch('Start', (.18,.5), (.82,.5))
        assert page.evaluate('travel()')[0] < 0
        touch('Cancel')
        assert page.evaluate('travel()') == [0,0]
        page.evaluate('window.originTile=g.camTarget.clone()')
        touch('Start', (.5,.82))
        touch('End')
        assert page.evaluate("originTile.distanceTo(g.camTarget)>0 && g.tool==='dig' && !g.paint && !g.activeTouches.size")
        for interrupt in ["window.dispatchEvent(new Event('blur'))", "g.hud.showSheet('build')", "g.hud.toggleMenu()"]:
            touch('Start', (.5,.82))
            assert page.evaluate('travel()')[1] > 0
            page.evaluate(interrupt)
            assert page.evaluate('travel()') == [0,0]
            touch('End')
            page.evaluate("g.hud.closePanels()")
        page.evaluate("""() => {
            const {x,y}=g.grid.heartPos;
            window.guard=g.spawnCreature('ironhide',x+1,y+1);
            guard.facing=0; g.setSimSpeed(1); g.enterPossession(guard); g.syncSpellHud();
        }""")
        assert page.evaluate('''() => {
            const b=document.querySelector('#insp-details'), facts=document.querySelector('#insp-facts');
            if (facts.offsetHeight) return false;
            b.click();
            if (!facts.offsetHeight) return false;
            b.click();
            return !facts.offsetHeight && !document.querySelector('#cancel-aim').hidden;
        }''')
        touch('Start', (.5,.18))
        page.evaluate("travel()")
        touch('End')
        assert page.evaluate("guard.jobTarget?.y===guard.y+1")
        page.evaluate("document.getElementById('cancel-aim').click()")
        assert page.evaluate("!g.possessed")
        print("Compass touch, camera rotation, interruption and possession passed")
        assert not errors,errors
        browser.close()
        raise SystemExit(0)
    if os.getenv("UNDERKEEP_LONG_SESSION") == "1":
        print(page.evaluate(Path(__file__).with_name("verify-long-session.js").read_text()))
        assert not errors, errors
        browser.close()
        raise SystemExit(0)
    # Opt in to a full, independently seeded three-raid campaign on one map.
    layout = os.getenv("UNDERKEEP_CAMPAIGN")
    if layout:
        assert layout in ("basin", "cleft", "stair")
        result = page.evaluate(Path(__file__).with_name("verify-endurance.js").read_text(), layout)
        assert not errors, errors
        assert result["won"] and result["clears"] == result["loads"] == 3, result
        assert result["layout"] == layout and not result["raiders"], result
        print(result)
        browser.close()
        raise SystemExit(0)
    results = page.evaluate("""() => {
      const g = window.__underkeep, grid = g.grid;
      const passed = [];
      function check(ok, label) {
        if (!ok) throw Error(label);
        passed.push(label);
      }
      g.hud.hideOverlay();
      const {x, y} = grid.heartPos;
      const cell = (i, j=0) => grid.get(x+i, y+j);
      const point = (i, j=0) => ({x:x+i, y:y+j});
      const spawn = (kind,i,j=0) => g.spawnCreature(kind,x+i,y+j);
      const near = (a,b) => Math.abs(a-b) < 1e-6;
      // Build a controlled test hall with a sealed room two tiles north.
      for (const t of grid.tiles) if (t.room !== 6) t.room = 0;
      for (let i=-5;i<=5;i++) for (let j=-4;j<=4;j++) {
        if (i || j) Object.assign(cell(i,j), {
          kind:4, room:0, fortified:false, trap:0, door:0, mark:0, explored:true
        });
      }
      const knight = spawn('hero_archer', 1);
      cell(1).trap = 2;
      const before = knight.hp, clock = g.time;
      g.setSimSpeed(3);
      const pause = () => window.dispatchEvent(new KeyboardEvent('keydown', {key:' ',code:'Space'}));
      pause();
      g.update(.04);
      check(g.time === clock && knight.hp === before && !g.spikeReady.size, 'paused trap');
      pause();
      check(g.simSpeed===3, 'resume prior speed');
      g.setSimSpeed(1);
      g.hud.toggleMenu();
      g.update(.04);
      check(g.time === clock && knight.hp === before, 'menu pause');
      g.hud.closeModal();
      knight.hp = 1;
      cell(1).room = 1;
      const hp = g.heartHp, gold = g.gold;
      g.updateCreatures(.04);
      check((!knight.alive || knight.knockedOut) && !knight.goldCarried && g.heartHp === hp, 'lethal trap before hero action');
      knight.alive = false;
      cell(1).room = 0;
      const r = spawn('rattlekin', -2), b = spawn('emberling', -3);
      g.selectCreature(r);
      const mood = r.mood;
      g.issueAttackMove(x+3,y);
      check(r.job === 'attack' && r.jobTarget.x === x+3 && r.jobTarget.y === y && r.mood === mood, 'precise order');
      g.toggleSelectCreature(b);
      g.issueAttackMove(x+3,y);
      check(b.job === 'attack' && (r.jobTarget.x !== b.jobTarget.x || r.jobTarget.y !== b.jobTarget.y), 'formation');
      for (const t of grid.neighbors4(x,y-2)) t.kind = 0;
      const old = r.jobTarget;
      g.issueAttackMove(x,y-2);
      check(r.jobTarget === old && r.mood === mood, 'blocked order keeps job');
      const worker = g.creatures.find(c=>c.isWorker);
      for (const w of g.creatures) if (w.isWorker && w !== worker) w.held = true;
      worker.goldCarried = 0;
      worker.job = 'idle';
      cell(0,-2).kind=1;
      cell(0,-2).mark=1;
      cell(3).room=8;
      g.doorKits=g.sentryKits=0;
      g.assignJobs(.01);
      check(worker.job==='craft','workshop with sealed dig mark');
      worker.workTimer=2;
      g.assignJobs(.01);
      check(worker.job==='craft' && worker.workTimer===2,'preserve kit progress');
      cell(3,1).kind=1;
      cell(3,1).mark=1;
      g.assignJobs(.01);
      check(worker.job==='dig' && worker.jobTarget.y===y+1,'reachable dig preempts crafting');
      cell(0,-2).kind=cell(3,1).kind=4;
      cell(0,-2).mark=cell(3,1).mark=0;
      cell(3).room=0;
      for (const w of g.creatures) if (w.isWorker) w.held=false;
      g.selectCreature(worker);
      g.issueAttackMove(x+3,y);
      check(worker.job === 'wander', 'worker order');
      for (let i=0; i<200 && worker.job==='wander'; i++)
        g.updateWorkerJob(worker,.05,worker.moveAlongPath(.05,grid));
      check(worker.job === 'idle' && worker.x === x+3, 'worker returns to duty');
      cell(0,-2).room = cell(5,2).room = 2;
      check(g.assignSleep(r) && r.jobTarget.x === x+5 && !g.assignSleep(b), 'reachable exclusive bed');
      g.sellAt(x+5,y+2);
      g.updateMinionJob(r,.1,false);
      check(!r.bedKey && r.job === 'idle', 'sold bed releases owner');
      cell(0,-2).room = 1;
      worker.goldCarried = 40;
      check(g.assignHaul(worker) && worker.jobTarget.x===x && worker.jobTarget.y===y,'sealed treasury fallback');
      worker.job = 'haul';
      worker.jobTarget = point(0);
      worker.setPath(null);
      const purse = g.gold;
      g.updateWorkerJob(worker,.1,true);
      check(g.gold === purse && worker.goldCarried === 40 && worker.path.length > 0, 'no remote deposit');
      for (let i=0; i<200 && worker.job==='haul'; i++)
        g.updateWorkerJob(worker,.05,worker.moveAlongPath(.05,grid));
      check(worker.goldCarried === 0 && g.gold === purse+40, 'delivery at Heart');
      const mage = spawn('gravemage',-2,2);
      cell(3,2).room = 5;
      mage.job = 'research';
      mage.jobTarget = point(3,2);
      const research = g.researchProgress;
      g.updateMinionJob(mage,.5,true);
      check(g.researchProgress === research && mage.path.length > 0, 'no remote research');
      cell(3,2).room = 0;
      g.updateMinionJob(mage,.1,false);
      check(mage.job === 'idle', 'cancel sold library');
      const enemy = spawn('hero_knight',0,2);
      cell(-1,2).kind = 0;
      check(g.needsApproach(mage,enemy), 'reposition behind cover');
      cell(-1,2).kind = 4;
      cell(-1,2).door = 1;
      check(!grid.hasLineOfSight(x-2,y+2,x,y+2),'closed door blocks fire');
      cell(-1,2).door = 2;
      check(grid.hasLineOfSight(x-2,y+2,x,y+2),'open door permits fire');
      cell(-1,2).door = 0;
      enemy.alive = false;
      const walk = dt => {
        const start = grid.tileToWorld(x-3,y);
        Object.assign(b,{x:x-3,y,wx:start.x,wz:start.z});
        b.setPath(grid.findPath(x-3,y,x+4,y));
        for (let i=0;i<Math.round(1.2/dt);i++) b.moveAlongPath(dt,grid);
        return b.wx;
      };
      check(near(walk(.05),walk(.15)),'consistent travel at triple speed');
      cell(-2).room = 4;
      r.trainNeed = 0;
      g.gold = 300;
      const drop = (unit,i) => {g.pickUp(unit);g.dropHeldAt(x+i,y)};
      drop(r,-2);
      check(r.job==='train' && r.orderedTraining, 'direct training');
      for (let i=0;i<60;i++) g.updateMinionJob(r,.05,true);
      check(near(r.trainingProgress,3) && near(g.gold,288), 'paid progress');
      r.workTimer = 35;
      drop(r,-2);
      g.updateMinionJob(r,.1,true);
      check(near(r.trainingProgress,3.1) && r.level===1, 'interruption preserves training');
      Object.assign(r,{bloodedFor:15,prayerBuff:5,speedBuff:4,stunTimer:.5,attackCooldown:.2,hasTalisman:true});
      cell(4).door = 2;
      const door = (x+4)+','+y;
      g.doorHp.set(door,17);
      g.swungDoors.add(door);
      g.doorShutAt.set(door,g.time+.32);
      cell(-4).room = 3;
      g.hatcheryFood = 3;
      g.foodRegenAcc = 1.6;
      g.hud.toggleMenu();
      document.getElementById('menu-save').click();
      check(document.getElementById('menu-save').textContent.includes('Saved'), 'save button');
      const key = 'underkeep-save-v1';
      const first = localStorage.getItem(key);
      g.gold = 123;
      window.dispatchEvent(new Event('pagehide'));
      check(JSON.parse(localStorage.getItem(key)).gold===123 && localStorage.getItem(key+'-previous')===first, 'background checkpoint');
      const realSet = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {throw new Error('quota')};
      document.getElementById('menu-save').click();
      Storage.prototype.setItem = realSet;
      check(document.getElementById('menu-save').textContent.includes('failed') && JSON.parse(localStorage.getItem(key)).gold===123, 'storage failure warning');
      g.saveHold = true;
      localStorage.setItem(key,'{broken');
      return passed;
    }""")
    page.reload(timeout=120000)
    results += page.evaluate("""() => {
      const g = window.__underkeep;
      const passed = [];
      function check(ok,label) { if (!ok) throw Error(label); passed.push(label); }
      const {x,y} = g.grid.heartPos;
      const r = g.creatures.find(c=>c.kind==='rattlekin');
      check(g.restoredFromSave && Math.abs(g.gold-287.6)<1e-5, 'backup recovery');
      check(r.orderedTraining && Math.abs(r.trainingProgress-3.1)<1e-6, 'training survives reload');
      check(r.bloodedFor===15 && r.prayerBuff===5 && r.speedBuff===4 && r.stunTimer===.5 &&
        r.attackCooldown===.2 && r.hasTalisman, 'buffs and cooldowns');
      check(g.hatcheryFood===3 && g.foodRegenAcc===1.6, 'food stock and timer');
      const door = (x+4)+','+y;
      check(g.doorHp.get(door)===17 && g.swungDoors.has(door) && g.doorShutAt.get(door)>g.time &&
        g.spikeReady.get((x+1)+','+y)>g.time, 'defense state');
      r.stunTimer=0;
      for (let i=0;i<100;i++) g.updateMinionJob(r,.05,true);
      check(r.level===2 && r.job==='idle' && Math.abs(g.gold-268)<1e-5, 'one level for 32 gold');
      const tile = g.grid.get(r.x,r.y);
      tile.room=13;
      r.level=9;
      g.pickUp(r);
      g.dropHeldAt(r.x,r.y);
      for (let i=0;i<245;i++) g.updateMinionJob(r,.05,true);
      check(r.level===10 && r.job==='idle' && Math.abs(g.gold-220)<1e-5, 'pit level cap and cost');
      g.pickUp(r);
      g.dropHeldAt(r.x,r.y);
      check(r.job==='idle', 'no training at cap');
      return passed;
    }""")
    page.set_viewport_size({"width": 844, "height": 390})
    page.evaluate("window.__underkeep.hud.toggleMenu()")
    save_rect = page.locator("#menu-save").bounding_box()
    assert save_rect and save_rect["y"] >= 0 and save_rect["y"]+save_rect["height"] <= 390, save_rect
    results.append("landscape save access")
    cases = Path(__file__).with_name("verify-raid-economy.js").read_text()
    results += page.evaluate(cases)
    results += page.evaluate(Path(__file__).with_name("verify-watch.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-rooms.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-skills.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-defense.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-keep.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-specialists.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-rituals.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-bastion.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-reliability.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-campaign.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-continuity.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-systems.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-orders.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-progression.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-fieldwork.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-interactions.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-command.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-quarters.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-economy.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-tactics.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-specialist-support.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-greater.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-keeper-hud.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-checkpoints.js").read_text())
    results += page.evaluate(Path(__file__).with_name("verify-session.js").read_text())
    assert not errors, errors
    # Preview commands must neither load nor replace either player slot.
    slots = "() => ['underkeep-save-v1','underkeep-save-v1-previous'].map(k=>localStorage.getItem(k))"
    page.evaluate("window.__underkeep.saveHold=true")  # Stop the outgoing game saving on pagehide.
    original = page.evaluate(slots)
    assert all(original)
    page.goto(URL + "&shot=1", timeout=120000)
    assert page.evaluate("""() => {
      const g=window.__underkeep;
      g.hud.hideOverlay();
      g.gold=271;
      return !g.restoredFromSave && g.saveNow();
    }""")
    assert page.evaluate(slots) == original
    assert not errors, errors
    results.append("Preview keeps both player slots intact")
    print(f"{len(results)} checks passed: {', '.join(results)}")
    browser.close()
