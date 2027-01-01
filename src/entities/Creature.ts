import * as THREE from 'three';
import type { CreatureRig, RigAction } from '../rendering/creatureRigs';
import { Grid } from '../game/Grid';
import {
  CREATURE_STATS,
  isFlyer,
  isHeatResistant,
  CreatureKind,
  JobType,
  TILE_SIZE,
  Vec2,
} from '../game/types';
import {
  attackDecayRate,
  poseCreatureBody,
  poseCreatureLimbs,
  walkBob,
  walkCadence,
} from '../rendering/creatureMotion';
import { poseScrabblerCombatPick, poseScrabblerPickaxe } from '../rendering/meshes';

let nextId = 1;

export class Creature {
  readonly id: number;
  readonly kind: CreatureKind;
  readonly isHero: boolean;
  readonly isWorker: boolean;

  x: number;
  y: number;
  wx: number;
  wz: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  level = 1;

  private currentJob = JobType.Idle;
  get job(): JobType { return this.currentJob; }
  set job(next: JobType) {
    // The shared work clock is reused by digging, hauling and room jobs.
    // Bank only unfinished kit work before any interruption replaces it.
    if (this.currentJob === JobType.Craft && next !== JobType.Craft) {
      this.kitProgress = this.workTimer;
      this.workTimer = 0;
    }
    this.currentJob = next;
  }
  jobTarget: Vec2 | null = null;
  path: Vec2[] = [];
  pathIndex = 0;
  /** Seconds spent waiting on a creature in the next tile. */
  stall = 0;
  workTimer = 0;
  /** Seconds banked on a kit interrupted by another order. */
  kitProgress = 0;
  /** Stable target during the approach to a casualty. Reassigned on load. */
  rescueId = 0;
  /** Paid training seconds carry over between visits and interruptions. */
  trainingProgress = 0;
  /** A Keeper drop requests one level, even if natural training need runs out. */
  orderedTraining = false;
  stunTimer = 0;
  speedBuff = 0;
  /** Only the Haste spell accelerates production. Other movement buffs stay separate. */
  hasteFor = 0;
  skillCooldown = 0;
  warCryFor = 0;
  bulwarkFor = 0;
  hunger = 0;
  sleepNeed = 0;
  /** 0–100. Affects work efficiency; very low → leave threat. */
  mood = 72;
  leaveWarned = false;
  /** Seconds left on a short-payday sulk. 0 means they are working. */
  sulkFor = 0;
  missedPay = false;
  /** Seconds left on the Combat Pit bloodied bonus. */
  bloodedFor = 0;
  /** Seconds a Thornwitch has worked this captive. */
  confessAcc = 0;
  /** This captive already delayed a raid. */
  confessed = false;
  /** Fired once while workEfficiency is below sluggish threshold. */
  efficiencyWarned = false;
  /** Seconds of slap-driven work haste (workers keep their job). */
  slapWorkBuff = 0;
  selected = false;
  trainNeed = 0;
  held = false;
  /** Knocked out in combat — can be dragged to Prison. */
  knockedOut = false;
  /** Held in Prison / converting in Torture. */
  isPrisoner = false;
  /** 0–100 conversion progress while imprisoned. */
  convertProgress = 0;
  /** Gold already squeezed from this captive in the Prison. */
  ransomPaid = 0;
  /** Seconds toward the next ransom coin. */
  ransomAcc = 0;
  /** Show the carry bag while a Prison purse still has coins. */
  purseVisible = false;
  fleeTimer = 0;
  /** Temple prayer buff timer (seconds) — mood floor / soft combat edge. */
  prayerBuff = 0;
  /** Lightweight Temple talisman unlock (once). */
  hasTalisman = false;
  attackCooldown = 0;
  goldCarried = 0;
  alive = true;

  mesh: THREE.Group;
  /** Jointed model driving this creature; null for a bare placeholder group. */
  private rig: CreatureRig | null = null;
  private rigPulse = 0;
  private rigTint: 'heal' | 'feast' | 'hit' | null = null;
  private lastRigTime = 0;
  private lastWx = 0;
  private lastWz = 0;
  private moveSpeed = 0;
  private sparTimer = 0;
  private bobPhase: number;
  digAnim = 0;
  /** Peck/bob phase while eating at Hatchery. */
  eatAnim = 0;
  /** True once this meal session announced a feast toast. */
  eatAnnounced = false;
  /** Acc for periodic lair heal mentor toasts. */
  restHealAcc = 0;
  /** Smooth facing yaw (radians, Y axis). */
  facing = 0;
  private facingTarget = 0;
  /** Optional pickaxe sub-mesh for dig swing (set by visual). */
  pickaxe: THREE.Object3D | null = null;
  selectRing: THREE.Object3D | null = null;
  healthFlower: THREE.Object3D | null = null;
  goldBag: THREE.Object3D | null = null;
  /** Walk-cycle phase for limb swing. */
  walkCycle = 0;
  moving = false;
  /** Brief melee lunge after a hit. */
  attackPulse = 0;
  /** Assigned Lair bed tile key "x,y" or null. */
  bedKey: string | null = null;
  /** Remaining seconds of heal/feast/hit mesh tint pulse. */
  tintPulse = 0;
  /** 'heal' green / 'feast' warm / 'hit' red / null. */
  tintMode: 'heal' | 'feast' | 'hit' | null = null;
  /** Appearance seed: livery, build and gear of this individual. Saved so it looks the same after a reload. */
  look = 0;
  /** Wave-3 boss flag (Sir Brightbane). */
  isChampion = false;
  /** Hero bounty already paid for this body. */
  bountyPaid = false;
  /** Counterpart hero has already soured this minion's mood. */
  rivalAngered = false;
  /** Fear / snare — movement multiplier while > 0. */
  slowTimer = 0;
  /** Champion ward pool. Hits drain this before hit points. */
  ward = 0;
  wardMax = 0;
  enraged = false;
  private hpRoot: THREE.Group | null = null;
  private hpFill: THREE.Mesh | null = null;
  private tintBase = new Map<THREE.Material, { emissive: THREE.Color; intensity: number }>();

  constructor(kind: CreatureKind, tileX: number, tileY: number, grid: Grid) {
    this.id = nextId++;
    this.kind = kind;
    this.isHero = kind === CreatureKind.HeroKnight || kind === CreatureKind.HeroArcher;
    this.isWorker = kind === CreatureKind.Scrabbler;
    const stats = CREATURE_STATS[kind];
    this.maxHp = stats.hp;
    this.hp = stats.hp;
    this.speed = stats.speed;
    this.damage = stats.damage;
    this.x = tileX;
    this.y = tileY;
    const w = grid.tileToWorld(tileX, tileY);
    this.wx = w.x;
    this.wz = w.z;
    this.bobPhase = Math.random() * Math.PI * 2;
    this.mesh = new THREE.Group(); // filled by renderer
  }

  setMesh(mesh: THREE.Group): void {
    this.mesh = mesh;
    this.rig = (mesh.userData.rig as CreatureRig | undefined) ?? null;
    this.lastWx = this.wx;
    this.lastWz = this.wz;
    this.buildHpBar();
    this.syncMesh(0);
  }

  /** Overhead bar so a fight reads without opening the inspector. */
  private buildHpBar(): void {
    if (!this.mesh || this.hpRoot) return;
    const geo = new THREE.PlaneGeometry(0.92, 0.078);
    const root = new THREE.Group();
    root.position.y = this.rig ? this.rig.height + 0.2 : this.kind === CreatureKind.Skitterwing ? 1.85 : 1.62;
    root.visible = false;
    const bg = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: 0x080e19, transparent: true, opacity: 0.93, depthTest: false, depthWrite: false })
    );
    const fill = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: 0x56e4b4, transparent: true, depthTest: false, depthWrite: false })
    );
    bg.scale.set(1.08, 1.72, 1);
    bg.renderOrder = 120;
    fill.renderOrder = 121;
    bg.layers.set(1);
    fill.layers.set(1);
    root.add(bg);
    root.add(fill);
    this.mesh.add(root);
    this.hpRoot = root;
    this.hpFill = fill;
  }

  private updateHpBar(): void {
    if (!this.hpRoot || !this.hpFill) return;
    const frac = this.maxHp > 0 ? this.hp / this.maxHp : 0;
    const fighting = this.job === JobType.Fight || this.job === JobType.AttackMove;
    const warded = this.wardMax > 0 && this.ward > 0;
    const show =
      this.alive &&
      !this.held &&
      (warded || this.enraged || this.isChampion || this.selected || fighting || frac < 0.98);
    this.hpRoot.visible = show;
    if (!show) return;
    const shown = THREE.MathUtils.clamp(warded ? this.ward / this.wardMax : frac, 0.04, 1);
    this.hpFill.scale.x = shown;
    this.hpFill.position.x = (shown - 1) * 0.46;
    const mat = this.hpFill.material as THREE.MeshBasicMaterial;
    if (warded) mat.color.set(0x9fd4ff);
    else if (this.enraged || frac < 0.35) mat.color.set(0xff4040);
    else if (frac < 0.65) mat.color.set(0xf0c040);
    else mat.color.set(0x56e4b4);
  }

  /** Cancel the parent rotation even when the player orbits while paused. */
  faceHpBar(camera: THREE.Camera): void {
    if (!this.hpRoot?.visible) return;
    this.mesh.getWorldQuaternion(this.hpRoot.quaternion);
    this.hpRoot.quaternion.invert().multiply(camera.quaternion);
  }

  /** Keep vitals in sane finite ranges (prevents NaN bar widths / HUD overflow). */
  clampStats(): void {
    const fin = (n: number, fallback = 0) => (Number.isFinite(n) ? n : fallback);
    this.maxHp = Math.max(1, fin(this.maxHp, 1));
    this.hp = Math.max(0, Math.min(this.maxHp, fin(this.hp, this.maxHp)));
    this.hunger = this.isWorker ? 0 : Math.max(0, Math.min(100, fin(this.hunger)));
    this.sleepNeed = this.isWorker ? 0 : Math.max(0, Math.min(100, fin(this.sleepNeed)));
    this.mood = Math.max(0, Math.min(100, fin(this.mood, 72)));
    this.wx = fin(this.wx);
    this.wz = fin(this.wz);
    if (!Number.isFinite(this.x)) this.x = 0;
    if (!Number.isFinite(this.y)) this.y = 0;
  }

  syncMesh(time: number, dt = 1 / 60): void {
    try {
      this.clampStats();
      if (!this.mesh) return;
      this.mesh.visible = true;
      if (this.rig) {
        this.syncRig(this.rig, time, dt);
        return;
      }
      const wx = Number.isFinite(this.wx) ? this.wx : 0;
      const wz = Number.isFinite(this.wz) ? this.wz : 0;
      if (this.held) {
        // DK2-like: creature dangles with the Hand cursor
        const bob = Math.sin(time * 10 + this.bobPhase) * 0.08;
        this.mesh.position.set(wx, 1.35 + bob, wz);
        this.mesh.rotation.x = 0.15;
        this.mesh.rotation.z = Math.sin(time * 6) * 0.2;
        if (this.selectRing) {
          this.selectRing.visible = true;
          this.selectRing.rotation.z = time * 3;
        }
        if (this.pickaxe) this.pickaxe.visible = false;
        this.updateHealthFlower(time);
        if (this.goldBag) this.goldBag.visible = this.goldCarried > 0 || this.purseVisible;
        this.updateHpBar();
        return;
      }
      if (this.knockedOut || this.isPrisoner) {
        const bob = Math.sin(time * 1.5 + this.bobPhase) * 0.01;
        this.mesh.position.set(wx, 0.08 + bob, wz);
        this.mesh.rotation.x = 0.05;
        this.mesh.rotation.z = this.knockedOut ? 1.35 : 0.55;
        if (this.selectRing) {
          this.selectRing.visible = this.selected || this.knockedOut;
          this.selectRing.rotation.z = time * 1.2;
        }
        if (this.pickaxe) this.pickaxe.visible = false;
        if (this.goldBag) this.goldBag.visible = this.goldCarried > 0 || this.purseVisible;
        this.updateHpBar();
        return;
      }
    const digging = this.job === JobType.Dig || this.job === JobType.Mine || this.job === JobType.Claim || this.job === JobType.Fortify;
    const sleeping = this.job === JobType.Sleep;
    const eating = this.job === JobType.Eat;
    const claiming = this.job === JobType.Claim;
    if (eating) this.eatAnim += dt * 21;
    if (this.moving) this.walkCycle += dt * walkCadence(this.kind);
    if (this.attackPulse > 0) this.attackPulse = Math.max(0, this.attackPulse - dt * attackDecayRate(this.kind));
    const motion = {
      walkCycle: this.walkCycle,
      moving: this.moving && !sleeping && !eating,
      attack: this.attackPulse,
      time,
      lock: sleeping || eating || this.stunTimer > 0,
    };
    const body = poseCreatureBody(this.kind, motion);
    const bob =
      this.kind === CreatureKind.Skitterwing
        ? Math.sin(time * 6 + this.bobPhase) * 0.25 + 0.4
        : digging && !claiming
          ? Math.sin(time * 4.2 + this.bobPhase) * 0.04
          : claiming
            ? Math.abs(Math.sin(time * 11 + this.bobPhase)) * 0.38
            : sleeping
              ? Math.sin(time * 2 + this.bobPhase) * 0.02
              : eating
                ? Math.sin(this.eatAnim * 14 + this.bobPhase) * 0.1
                : this.moving
                  ? walkBob(this.kind, motion)
                  : Math.sin(time * 2.6 + this.bobPhase) * 0.025;
    const yOff = sleeping ? 0.12 : eating ? 0.05 + Math.abs(Math.sin(this.eatAnim * 14)) * 0.08 : claiming ? 0.04 : 0;
    // Smooth Y facing — avoid lookAt snap/jitter
    let face = this.facing;
    let d = this.facingTarget - face;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    face += d * Math.min(1, 12 * dt);
    this.facing = face;
    const lungeX = Math.sin(this.facing) * body.z;
    const lungeZ = Math.cos(this.facing) * body.z;
    this.mesh.position.set(this.wx + lungeX, bob + yOff + body.y, this.wz + lungeZ);
    this.mesh.rotation.y = this.facing + (sleeping || eating || this.stunTimer > 0 ? 0 : body.rotY);
    if (this.stunTimer > 0) {
      this.mesh.rotation.z = Math.sin(time * 20) * 0.3;
    } else if (sleeping) {
      this.mesh.rotation.z = 0.35;
      this.mesh.rotation.x = 0.05;
    } else if (eating) {
      // Brief peck/bob pose while feasting
      this.mesh.rotation.x = Math.sin(this.eatAnim * 14) * 0.35;
      this.mesh.rotation.z = Math.sin(this.eatAnim * 10) * 0.12;
    } else {
      this.mesh.rotation.x = body.rotX;
      this.mesh.rotation.z = body.rotZ;
    }
    if (this.pickaxe) {
      const swinging = this.job === JobType.Dig || this.job === JobType.Mine;
      if (this.attackPulse > 0.02 && !swinging) {
        poseScrabblerCombatPick(this.pickaxe, this.attackPulse);
      } else if (swinging) {
        this.digAnim += dt;
        poseScrabblerPickaxe(this.pickaxe, this.digAnim, true);
      } else if (digging) {
        this.digAnim += dt * 0.35;
        poseScrabblerPickaxe(this.pickaxe, this.digAnim, true);
      } else {
        poseScrabblerPickaxe(this.pickaxe, 0, false);
        this.pickaxe.visible = this.isWorker;
      }
    }
    poseCreatureLimbs(this.mesh, this.kind, motion);
    if (this.selectRing) {
      this.selectRing.visible = digging || this.held || this.selected;
      this.selectRing.rotation.z = time * 1.5;
    }
    if (this.goldBag) this.goldBag.visible = this.goldCarried > 0 || this.purseVisible;
    this.updateHealthFlower(time);
    if (this.tintPulse > 0) {
      this.tintPulse = Math.max(0, this.tintPulse - dt);
      if (this.tintPulse <= 0) this.tintMode = null;
    }
    this.applyTintVisual();
    this.updateHpBar();
    } catch (err) {
      console.warn('[underkeep] syncMesh failed', err);
    }
  }

  /** Which animation the rig should play for the creature's current state. */
  private rigAction(moving: boolean): RigAction {
    if (this.held) return 'held';
    if (this.isPrisoner) return 'prisoner';
    if (this.knockedOut) return 'ko';
    if (this.stunTimer > 0) return 'stunned';
    if (moving) return 'walk';
    switch (this.job) {
      case JobType.Dig:
      case JobType.Mine:
        return 'dig';
      case JobType.Claim:
      case JobType.Fortify:
      case JobType.Craft:
      case JobType.Research:
      case JobType.Train:
      case JobType.Gamble:
        return 'work';
      case JobType.Sleep:
        return 'sleep';
      case JobType.Eat:
        return 'eat';
      case JobType.Pray:
        return 'pray';
      default:
        return 'idle';
    }
  }

  private syncRig(rig: CreatureRig, time: number, frameDt: number): void {
    // The game also syncs out of band (placement, loading), so time the rig off the game clock.
    let dt = time - this.lastRigTime;
    if (!(dt > 0)) dt = 0;
    else if (dt > 0.1) dt = frameDt;
    this.lastRigTime = time;
    if (dt > 0) {
      const inst = this.held ? 0 : Math.hypot(this.wx - this.lastWx, this.wz - this.lastWz) / dt;
      this.moveSpeed += (inst - this.moveSpeed) * Math.min(1, dt * 14);
      this.lastWx = this.wx;
      this.lastWz = this.wz;
      let d = this.facingTarget - this.facing;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.facing += d * Math.min(1, 12 * dt);
    }
    const moving = (this.moveSpeed > 0.35 || this.moving) && !this.held;
    // a fresh strike raises attackPulse — turn that edge into one swing
    if (this.attackPulse > this.rigPulse + 0.2) rig.triggerAttack();
    if (this.attackPulse > 0) this.attackPulse = Math.max(0, this.attackPulse - dt * attackDecayRate(this.kind));
    this.rigPulse = this.attackPulse;
    if (this.tintMode === 'hit' && this.rigTint !== 'hit') rig.triggerHit();
    this.rigTint = this.tintMode;
    if (this.tintPulse > 0) {
      this.tintPulse = Math.max(0, this.tintPulse - dt);
      if (this.tintPulse <= 0) this.tintMode = null;
    }
    // sparring in the Training Room / Combat Pit
    if (this.job === JobType.Train && !moving) {
      this.sparTimer += dt;
      if (this.sparTimer > 0.9) {
        this.sparTimer = 0;
        rig.triggerAttack();
      }
    }
    const wx = Number.isFinite(this.wx) ? this.wx : 0;
    const wz = Number.isFinite(this.wz) ? this.wz : 0;
    this.mesh.position.set(wx, 0, wz);
    this.mesh.rotation.set(0, this.facing, 0);
    rig.update({
      action: this.rigAction(moving),
      time,
      dt,
      moveSpeed: this.moveSpeed,
      selected: this.selected || this.held,
      showHp: false,
      hpFrac: this.hp / this.maxHp,
      level: this.level,
      tint: this.tintPulse > 0 && this.tintMode !== 'hit' ? this.tintMode : null,
      carrying: this.goldCarried > 0 || this.purseVisible,
      hostile: this.isHero && !this.isPrisoner,
      champion: this.isChampion,
    });
    this.updateHealthFlower(time);
    this.updateHpBar();
  }

  private updateHealthFlower(time: number): void {
    if (!this.healthFlower) return;
    const ratio = this.maxHp > 0 ? Math.max(0, Math.min(1, this.hp / this.maxHp)) : 1;
    const petals = (this.healthFlower as THREE.Object3D & { petals?: THREE.Mesh[] }).petals;
    if (petals) {
      const shown = Math.max(0, Math.ceil(ratio * 5));
      for (let i = 0; i < petals.length; i++) petals[i].visible = i < shown;
    }
    this.healthFlower.position.y = (this.rig ? this.rig.height + 0.45 : 2.05 / Math.max(0.35, this.mesh.scale.x || 1)) + Math.sin(time * 2.4 + this.bobPhase) * 0.04;
    this.healthFlower.rotation.y = time * 0.6;
    this.healthFlower.visible = this.alive && !this.held;
  }


  /** Brief screen-friendly mesh tint while healing (green) or eating (warm). */
  /** Dig/work multiplier from mood (≈0.5–1.2). */
  workEfficiency(): number {
    const mood = Number.isFinite(this.mood) ? Math.max(0, Math.min(100, this.mood)) : 50;
    let eff = 0.5 + (mood / 100) * 0.7;
    if (this.prayerBuff > 0) eff += 0.05;
    if (this.hasTalisman) eff += 0.03;
    if (this.slapWorkBuff > 0) eff += 0.12;
    return Number.isFinite(eff) ? Math.max(0.5, Math.min(1.35, eff)) : 0.85;
  }

  pulseTint(mode: 'heal' | 'feast' | 'hit', seconds = 0.85): void {
    this.tintMode = mode;
    this.tintPulse = Math.max(this.tintPulse, seconds);
  }

  private applyTintVisual(): void {
    if (!this.mesh) return;
    try {
    const mats: THREE.MeshStandardMaterial[] = [];
    this.mesh.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      if (Array.isArray(m)) {
        for (const mm of m) if (mm instanceof THREE.MeshStandardMaterial) mats.push(mm);
      } else if (m instanceof THREE.MeshStandardMaterial) {
        mats.push(m);
      }
    });
    for (const mat of mats) {
      if (!this.tintBase.has(mat)) {
        this.tintBase.set(mat, {
          emissive: mat.emissive.clone(),
          intensity: mat.emissiveIntensity,
        });
      }
      const base = this.tintBase.get(mat)!;
      if (this.tintPulse > 0 && this.tintMode) {
        const pulse = 0.55 + 0.45 * Math.sin(this.tintPulse * 14);
        if (this.tintMode === 'heal') {
          mat.emissive.setRGB(0.15 * pulse, 0.95 * pulse, 0.45 * pulse);
          mat.emissiveIntensity = Math.max(base.intensity, 0.85 + pulse * 0.7);
        } else if (this.tintMode === 'hit') {
          mat.emissive.setRGB(1.0 * pulse, 0.18 * pulse, 0.08 * pulse);
          mat.emissiveIntensity = Math.max(base.intensity, 1.15);
        } else {
          mat.emissive.setRGB(1.0 * pulse, 0.55 * pulse, 0.12 * pulse);
          mat.emissiveIntensity = Math.max(base.intensity, 0.9 + pulse * 0.75);
        }
      } else {
        mat.emissive.copy(base.emissive);
        mat.emissiveIntensity = base.intensity;
      }
    }
    } catch (err) {
      console.warn('[underkeep] tint failed', err);
    }
  }

  tilePos(): Vec2 {
    return { x: this.x, y: this.y };
  }

  setPath(path: Vec2[] | null): void {
    this.path = path ?? [];
    this.pathIndex = 0;
  }

  faceToward(wx: number, wz: number): void {
    const dx = wx - this.wx;
    const dz = wz - this.wz;
    if (dx * dx + dz * dz < 1e-6) return;
    this.facingTarget = Math.atan2(dx, dz);
  }

  /**
   * A rebuilt path starts on the tile we already occupy. Skip that node, and
   * any waypoint we are already closer to passing, so we never walk backward
   * to a tile center we have left.
   */
  skipPassedWaypoints(grid: Grid): void {
    if (this.pathIndex === 0 && this.path.length > 1) {
      const here = this.path[0]!;
      const w = grid.tileToWorld(here.x, here.y);
      const dh = Math.hypot(w.x - this.wx, w.z - this.wz);
      if (Math.round(this.x) === here.x && Math.round(this.y) === here.y && dh > 0.2) {
        this.pathIndex = 1;
      }
    }
    while (this.pathIndex < this.path.length - 1) {
      const here = this.path[this.pathIndex]!;
      const nxt = this.path[this.pathIndex + 1]!;
      const w = grid.tileToWorld(here.x, here.y);
      const n = grid.tileToWorld(nxt.x, nxt.y);
      const dh = Math.hypot(w.x - this.wx, w.z - this.wz);
      const dn = Math.hypot(n.x - this.wx, n.z - this.wz);
      if (dh < 0.12 || dn < dh) this.pathIndex++;
      else break;
    }
  }

  /** Time spent travelling before reaching the final waypoint this tick. */
  travelSeconds = 0;

  moveAlongPath(dt: number, grid: Grid): boolean {
    this.travelSeconds = 0;
    if (this.stunTimer > 0 || this.held || this.knockedOut || this.isPrisoner) {
      this.moving = false;
      return false;
    }
    if (this.pathIndex >= this.path.length) {
      this.moving = false;
      return true;
    }
    this.skipPassedWaypoints(grid);
    if (this.pathIndex >= this.path.length) {
      this.moving = false;
      return true;
    }
    // A fresh path starts on the tile we already occupy. Skip those nodes in
    // this same step so a job that rebuilds the path cannot pin us in place.
    // A modifier may expire partway through this frame. Integrate both
    // durations and their overlap so one 3× step covers the same distance.
    const fast = Math.min(dt, Math.max(0, this.speedBuff));
    const slow = Math.min(dt, Math.max(0, this.slowTimer));
    const travel = dt + 0.8 * fast - 0.45 * slow - 0.8 * 0.45 * Math.min(fast, slow);
    const pace = this.speed * TILE_SIZE;
    let remaining = pace * travel;
    let guard = 0;
    while (this.pathIndex < this.path.length && guard++ < 6) {
      const target = this.path[this.pathIndex]!;
      // Revalidate every waypoint, even when a fast step traverses multiple tiles.
      if ((target.x !== this.x || target.y !== this.y) &&
          ((this.isHero && grid.blocksHero(target.x,target.y)) ||
           !grid.isWalkable(target.x,target.y,{allowHazard:this.isHero || isFlyer(this.kind) || isHeatResistant(this.kind)}))) {
        this.setPath(null);
        this.moving = false;
        return false;
      }
      const w = grid.tileToWorld(target.x, target.y);
      const dx = w.x - this.wx;
      const dz = w.z - this.wz;
      const dist = Math.hypot(dx, dz);
      if (dist > 0) {
        this.faceToward(w.x, w.z);
        if (dist > remaining) {
          this.wx += (dx / dist) * remaining;
          this.wz += (dz / dist) * remaining;
          this.moving = true;
          break;
        }
        remaining -= dist;
      }
      this.wx = w.x;
      this.wz = w.z;
      this.x = target.x;
      this.y = target.y;
      this.pathIndex++;
    }
    if (this.pathIndex >= this.path.length) {
      // Invert the same piecewise speed curve used above. A boost that
      // expired on the walk cannot also speed up work at the destination.
      const overlap = Math.min(fast, slow);
      const middle = Math.abs(fast - slow);
      const multiplier = fast > slow ? 1.8 : 0.55;
      let distance = pace > 0 ? Math.max(0, travel - remaining / pace) : 0;
      const both = Math.min(overlap, distance / (1.8 * 0.55));
      distance = Math.max(0, distance - both * 1.8 * 0.55);
      const single = Math.min(middle, distance / multiplier);
      this.travelSeconds = Math.min(dt, both + single + Math.max(0, distance - single * multiplier));
      this.moving = false;
      return true;
    }
    // Smooth facing in sync with dt
    let d = this.facingTarget - this.facing;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.facing += d * Math.min(1, 14 * dt);
    // update tile occupancy approx
    const tp = grid.worldToTile(this.wx, this.wz);
    if (grid.inBounds(tp.x, tp.y)) {
      this.x = tp.x;
      this.y = tp.y;
    }
    return false;
  }

  takeDamage(amount: number): void {
    if (!this.alive) return;
    this.hp -= amount;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
    }
  }
}
