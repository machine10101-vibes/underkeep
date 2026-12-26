import * as THREE from 'three';
import { Grid } from '../game/Grid';
import { CreatureRig, RigAction } from '../rendering/creatureRigs';
import {
  CREATURE_STATS,
  CreatureKind,
  JobType,
  TILE_SIZE,
  Vec2,
} from '../game/types';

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

  job: JobType = JobType.Idle;
  jobTarget: Vec2 | null = null;
  path: Vec2[] = [];
  pathIndex = 0;
  workTimer = 0;
  stunTimer = 0;
  speedBuff = 0;
  hunger = 0;
  sleepNeed = 0;
  /** 0–100. Affects work efficiency; very low → leave threat. */
  mood = 72;
  leaveWarned = false;
  /** Fired once while workEfficiency is below sluggish threshold. */
  efficiencyWarned = false;
  selected = false;
  trainNeed = 0;
  held = false;
  /** Knocked out in combat — can be dragged to Prison. */
  knockedOut = false;
  /** Held in Prison / converting in Torture. */
  isPrisoner = false;
  /** 0–100 conversion progress while imprisoned. */
  convertProgress = 0;
  fleeTimer = 0;
  /** Temple prayer buff timer (seconds) — mood floor / soft combat edge. */
  prayerBuff = 0;
  /** Lightweight Temple talisman unlock (once). */
  hasTalisman = false;
  attackCooldown = 0;
  goldCarried = 0;
  alive = true;

  mesh: THREE.Group;
  readonly rig: CreatureRig;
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
  /** Legacy hooks (old meshes exposed these); the rig animates tools itself now. */
  pickaxe: THREE.Object3D | null = null;
  selectRing: THREE.Object3D | null = null;
  /** Assigned Lair bed tile key "x,y" or null. */
  bedKey: string | null = null;
  /** Remaining seconds of heal/feast mesh tint pulse. */
  tintPulse = 0;
  /** 'heal' green / 'feast' warm / null. */
  tintMode: 'heal' | 'feast' | null = null;
  /** Seconds until this creature may re-plan a path (throttles A*). */
  repathTimer = 0;
  /** Hero only: closed door tile currently being battered. */
  doorTarget: Vec2 | null = null;
  /** Seconds of "recently in combat" — keeps the HP bar up. */
  combatTimer = 0;
  private lastSync = -1;
  private lastWx = 0;
  private lastWz = 0;
  private moveSpeed = 0;
  private disposed = false;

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
    this.lastWx = w.x;
    this.lastWz = w.z;
    this.facing = Math.random() * Math.PI * 2;
    this.facingTarget = this.facing;
    this.rig = new CreatureRig(kind);
    this.mesh = this.rig.root;
    this.syncMesh(0);
  }

  /** Kept for callers that used to inject a mesh; the rig owns the visual now. */
  setMesh(_mesh: THREE.Group): void {
    this.syncMesh(0);
  }

  /** Keep vitals in sane finite ranges (prevents NaN bar widths / HUD overflow). */
  clampStats(): void {
    const fin = (n: number, fallback = 0) => (Number.isFinite(n) ? n : fallback);
    this.maxHp = Math.max(1, fin(this.maxHp, 1));
    this.hp = Math.max(0, Math.min(this.maxHp, fin(this.hp, this.maxHp)));
    this.hunger = Math.max(0, Math.min(100, fin(this.hunger)));
    this.sleepNeed = Math.max(0, Math.min(100, fin(this.sleepNeed)));
    this.mood = Math.max(0, Math.min(100, fin(this.mood, 72)));
    this.wx = fin(this.wx);
    this.wz = fin(this.wz);
    if (!Number.isFinite(this.x)) this.x = 0;
    if (!Number.isFinite(this.y)) this.y = 0;
  }

  /** True while standing at the job site (path finished). */
  private atJobSite(): boolean {
    return this.pathIndex >= this.path.length;
  }

  private currentAction(moving: boolean): RigAction {
    if (this.held) return 'held';
    if (this.knockedOut) return 'ko';
    if (this.isPrisoner) return 'prisoner';
    if (this.stunTimer > 0) return 'stunned';
    if (moving) return 'walk';
    const here = this.atJobSite();
    switch (this.job) {
      case JobType.Dig:
      case JobType.Mine:
        return here ? 'dig' : 'idle';
      case JobType.Claim:
      case JobType.Fortify:
      case JobType.Craft:
        return here ? 'work' : 'idle';
      case JobType.Research:
        return here ? 'cast' : 'idle';
      case JobType.Sleep:
        return here ? 'sleep' : 'idle';
      case JobType.Eat:
        return here ? 'eat' : 'idle';
      case JobType.Pray:
        return here ? 'pray' : 'idle';
      default:
        return 'idle';
    }
  }

  syncMesh(time: number): void {
    try {
      this.clampStats();
      let dt = this.lastSync < 0 ? 0 : time - this.lastSync;
      if (!(dt > 0) || dt > 0.25) dt = dt > 0.25 ? 0.05 : 0;
      this.lastSync = time;
      if (dt > 0) {
        const d = Math.hypot(this.wx - this.lastWx, this.wz - this.lastWz);
        const inst = this.held ? 0 : d / dt;
        this.moveSpeed += (inst - this.moveSpeed) * Math.min(1, dt * 14);
        // smooth facing
        let df = this.facingTarget - this.facing;
        while (df > Math.PI) df -= Math.PI * 2;
        while (df < -Math.PI) df += Math.PI * 2;
        this.facing += df * Math.min(1, 11 * dt);
        if (this.tintPulse > 0) {
          this.tintPulse = Math.max(0, this.tintPulse - dt);
          if (this.tintPulse <= 0) this.tintMode = null;
        }
        if (this.combatTimer > 0) this.combatTimer -= dt;
        // sparring in the Training Room / Combat Pit: throw a swing now and then
        if (this.job === JobType.Train && this.atJobSite() && this.moveSpeed < 0.3) {
          this.digAnim += dt;
          if (this.digAnim > 0.9) {
            this.digAnim = 0;
            this.rig.triggerAttack();
          }
        }
      }
      this.lastWx = this.wx;
      this.lastWz = this.wz;
      const root = this.rig.root;
      root.visible = true;
      root.position.x = this.wx;
      root.position.z = this.wz;
      root.rotation.y = this.facing;
      const moving = this.moveSpeed > 0.35 && !this.held;
      this.rig.update({
        action: this.currentAction(moving),
        time,
        dt,
        moveSpeed: this.moveSpeed,
        selected: this.selected || this.held,
        showHp: this.hp < this.maxHp - 0.5 || this.selected || this.held || this.combatTimer > 0 || this.level > 1,
        hpFrac: this.hp / this.maxHp,
        level: this.level,
        tint: this.tintPulse > 0 ? this.tintMode : null,
        carrying: this.goldCarried > 0,
        hostile: this.isHero && !this.isPrisoner,
      });
    } catch (err) {
      console.warn('[underkeep] syncMesh failed', err);
    }
  }

  /** Play a weapon swing / shot. */
  attackAnim(): void {
    this.combatTimer = 4;
    try { this.rig.triggerAttack(); } catch { /* ignore */ }
  }

  /** Flash + recoil when struck. */
  hitAnim(): void {
    this.combatTimer = 4;
    try { this.rig.triggerHit(); } catch { /* ignore */ }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try { this.rig.dispose(); } catch { /* ignore */ }
  }

  /** Dig/work multiplier from mood (≈0.5–1.2). */
  workEfficiency(): number {
    const mood = Number.isFinite(this.mood) ? Math.max(0, Math.min(100, this.mood)) : 50;
    let eff = 0.5 + (mood / 100) * 0.7;
    if (this.prayerBuff > 0) eff += 0.05;
    if (this.hasTalisman) eff += 0.03;
    return Number.isFinite(eff) ? Math.max(0.5, Math.min(1.25, eff)) : 0.85;
  }

  pulseTint(mode: 'heal' | 'feast', seconds = 0.85): void {
    this.tintMode = mode;
    this.tintPulse = Math.max(this.tintPulse, seconds);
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

  moveAlongPath(dt: number, grid: Grid): boolean {
    if (this.stunTimer > 0 || this.held || this.knockedOut || this.isPrisoner) return false;
    if (this.pathIndex >= this.path.length) return true;
    const target = this.path[this.pathIndex];
    const w = grid.tileToWorld(target.x, target.y);
    const spd = this.speed * (this.speedBuff > 0 ? 1.8 : 1) * TILE_SIZE;
    const dx = w.x - this.wx;
    const dz = w.z - this.wz;
    const dist = Math.hypot(dx, dz);
    // Arrive threshold — slightly soft to reduce corner jitter
    if (dist < 0.12) {
      this.wx = w.x;
      this.wz = w.z;
      this.x = target.x;
      this.y = target.y;
      this.pathIndex++;
      return this.pathIndex >= this.path.length;
    }
    const step = Math.min(dist, spd * dt);
    this.wx += (dx / dist) * step;
    this.wz += (dz / dist) * step;
    this.faceToward(w.x, w.z);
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
