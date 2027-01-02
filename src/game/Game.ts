import * as THREE from 'three';
import { KeeperAudio } from '../audio/KeeperAudio';
import { Creature } from '../entities/Creature';
import { DungeonRenderer } from '../rendering/DungeonRenderer';
import { combatHitColor } from '../rendering/creatureMotion';
import { HUD, MENTOR_LINES } from '../ui/HUD';
import type { CameraAction, HoverInfo, InspectorAction, WatchRow, RoomRow, MinimapDot, SpellState } from '../ui/HUD';
import { BUILD_TOOLS, toolDef } from '../ui/catalog';
import { ModelStudio } from '../ui/ModelStudio';
import { Grid } from './Grid';
import { SKILLS, TACTICS } from './skills';
import {
  BRIDGE_STONE_COST,
  BRIDGE_WOOD_COST,
  CALL_TO_ARMS_COST,
  CREATURE_STATS,
  CreatureKind,
  DOOR_COST,
  DoorState,
  GOLD_WIN_THRESHOLD,
  GRAVE_RITE_HEAL,
  GRAVEYARD_LEECH_TILES,
  RESEARCH_CAP,
  RITUALS,
  RitualId,
  HEART_MAX_HP,
  HERO_WAVES,
  FLANK_CLAIMED,
  FLANK_SLOT,
  heroPatternForWave,
  JobType,
  KIT_CAP,
  MarkType,
  NIGHTLEECH_CAP,
  PAYDAY_INTERVAL,
  PAYDAY_SULK_SEC,
  WAGER_SPIN_SEC,
  WAGER_STAKE,
  PIT_BLOOD_MULT,
  PIT_BLOOD_SEC,
  PIT_SPAR_MULT,
  PRISON_RANSOM_CAP,
  PRISON_RANSOM_CHAMPION,
  CONFESS_DELAY,
  CONFESS_SEC,
  PRISON_RANSOM_PER_SEC,
  POSSESS_COST,
  RALLY_COST,
  ROOM_COST,
  RoomType,
  SENTRY_COST,
  SIGHT_COST,
  SPIKE_COST,
  SpellId,
  TEMPLE_MANA_PER_TILE,
  TEMPLE_WARD_CUT,
  TILE_SIZE,
  TRAINING_GOLD_PER_SEC,
  TORTURE_WITCH_RATE,
  ToolMode,
  TrapType,
  type Tile,
  Vec2,
  TileKind,
  WIN_WAVES,
  FIRST_WAVE_FALLBACK,
  FIRST_WAVE_GRACE,
  FIRST_WAVE_MIN_TIME,
  goldCapacity,
  isDiggableKind,
  isFlyer,
  isHeatResistant,
  portalCapacity,
  roomSizeEfficiencyBonus,
} from './types';
import {
  SaveData,
  clearSave,
  checkpointChanged,
  SAVE_KEY,
  isPreview,
  loadSave,
  packTiles,
  unpackTiles,
  validateSaveReason,
  writeSave,
} from './Save';

const WORKER_BASE_COST = 150;
const MANA_MAX_BASE = 100;
const SPEED_COST = 25;
const HASTE_DURATION = 6;
// Absorb floating-point drift at exact simulation deadlines (e.g. 320 × 0.15s).
const CLOCK_EPSILON = 1e-9;
const GEM_LOAD = 120;
const LIGHTNING_COST = 40;
/** Haul leftover gold when there is no tagged earth waiting. */
const HAUL_WHEN_IDLE = 40;
/** Keep chipping tagged gold until a full claw-load if the vault has room. */
const HAUL_WHEN_DIGGING = 100;
const CAVEIN_COST = 48;
const SUMMON_COST = 85;
const SUMMON_COOLDOWN = 80;
const REVEAL_COST = 22;
const MUSTER_COST = 20;
const CHAMPION_WARD = 120;
const DOOR_HP = 100;
const DOOR_BRACE_COST = 45;
const DOOR_BRACE_HEAL = 90;
const DOOR_HP_CAP = 220;
const WARD_MANA = 25;
const RESET_MANA = 8;
const HORN_MANA = 12;
const CHAMPION_BONUS = 12;
const SNARE_MANA = 15;
const FRAGMENT_DAMAGE = 24;
const KIT_ORDER = ['door', 'sentry', 'spike'] as const;
type Kit = typeof KIT_ORDER[number];

/** Tool hotkeys. Guard is Shift+G and Spikes Shift+K — plain G and K belong to Cave-In and Torture. */
const TOOL_KEYS: Record<string, ToolMode> = {
  '1': 'select',
  '2': 'dig',
  '3': 'claim',
  '4': 'fortify',
  '5': 'treasury',
  '6': 'lair',
  '7': 'hatchery',
  '8': 'training',
  '9': 'library',
  u: 'workshop',
  j: 'prison',
  k: 'torture',
  h: 'graveyard',
  m: 'temple',
  c: 'combatPit',
  o: 'door',
  f: 'sentry',
  y: 'rally',
  x: 'sell',
  b: 'bridgeWood',
  n: 'bridgeStone',
};

/** Tools that lay room floor — these drag out a rectangle. */
const ROOM_BY_TOOL: Partial<Record<ToolMode, RoomType>> = {
  treasury: RoomType.Treasury,
  lair: RoomType.Lair,
  hatchery: RoomType.Hatchery,
  training: RoomType.Training,
  library: RoomType.Library,
  guard: RoomType.Guard,
  workshop: RoomType.Workshop,
  prison: RoomType.Prison,
  torture: RoomType.Torture,
  graveyard: RoomType.Graveyard,
  temple: RoomType.Temple,
  combatPit: RoomType.CombatPit,
  casino: RoomType.Casino,
};

const ROOM_NAMES = ['', 'Treasury', 'Lair', 'Hatchery', 'Training Room', 'Library', 'Portal', 'Guard Room', 'Workshop', 'Prison', 'Torture Chamber', 'Graveyard', 'Temple', 'Combat Pit', 'Wagerden'];
const ROOM_ICONS = ['', 'treasury', 'lair', 'hatchery', 'training', 'library', 'portal', 'guard', 'workshop', 'prison', 'torture', 'graveyard', 'temple', 'combatPit', 'casino'];
const ROOM_TOOL_IDS: Array<ToolMode | null> = [null, 'treasury', 'lair', 'hatchery', 'training', 'library', null, 'guard', 'workshop', 'prison', 'torture', 'graveyard', 'temple', 'combatPit', 'casino'];

const KIND_NAMES: Record<string, string> = {
  scrabbler: 'Scrabbler',
  skitterwing: 'Skitterwing',
  rattlekin: 'Rattlekin',
  emberling: 'Emberling',
  gravemage: 'Gravemage',
  thornwitch: 'Thornwitch',
  bonewretch: 'Bonewretch',
  nightleech: 'Nightleech',
  forgebrute: 'Forgebrute',
  ironhide: 'Ironhide',
  hero_knight: 'Hero Knight',
  hero_archer: 'Hero Archer',
  ashreaver: 'Ashreaver',
};

/** How far from the map centre the camera may look, in world units. */
const CAM_LIMIT_PAD = 2;

function savedSeconds(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

function finiteSaveCount(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export class Game {
  private grid: Grid;
  private renderer: DungeonRenderer;
  private hud: HUD;
  private creatures: Creature[] = [];
  private gold = 600;
  private mana = 50;
  private tool: ToolMode = 'select';
  private held: Creature | null = null;
  private selected: Creature | null = null;
  /** Multi-select set (Pass 6.4). Includes primary `selected`. */
  private selectedGroup: Creature[] = [];
  /** Possession — temporary FP follow of one minion. */
  private possessed: Creature | null = null;
  private possessCamBackup: {
    tx: number;
    tz: number;
    cx: number;
    cy: number;
    cz: number;
  } | null = null;
  private possessArmed = false;
  private sightArmed = false;
  private callArmed = false;
  private lavaDmgAcc = 0;
  private paydayToastCooldown = 0;
  /** Pass 7.2 mission progress */
  private wavesCleared = 0;
  private doorKits = 0;
  private sentryKits = 0;
  private spikeKits = 0;
  private goldEver = 600;
  private minimapAcc = 0;
  private kitPriority: Kit | 'auto' = 'auto';
  private workerTurn = 0;
  private smithTurn = 0;
  // A door and a trap can occupy the same square and discharge independently.
  private wards = new Set<string>();
  private chargedTraps = new Set<string>();
  /** Pass 7.3 — corpses awaiting Graveyard raise. */
  private corpses: Array<{ x: number; y: number; timer: number; decay?: number; fromHero: boolean }> = [];
  /** Pass 7.4 — roster UI refresh accumulator. */
  private rosterAcc = 0;
  /** Pass 8 — Cave-In waits for a tile click. */
  private caveInArmed = false;
  /** Pass 9 — Sight waits for a tile click. */
  private revealArmed = false;
  /** 0 pause, 1 normal, 2–3 fast-forward. Camera always uses real time. */
  private simSpeed: 0 | 1 | 2 | 3 = 1;
  private resumeSpeed: 1 | 2 | 3 = 1;
  /** Seconds until Ashreaver can be called again. */
  private ashreaverCd = 0;
  /** Spike trap re-arm time (seconds, game clock) keyed by "x,y". */
  private spikeReady = new Map<string, number>();
  /** Closed-door integrity. Missing key means a fresh door (DOOR_HP). */
  private doorHp = new Map<string, number>();
  /** Session tallies — heroes downed, dig caches, doors smashed, gold carried out. */
  private heroesDown = 0;
  private digFinds = 0;
  private doorsBroken = 0;
  private goldStolen = 0;
  /** Doors a creature shouldered. Player-latched doors are not in this set. */
  private swungDoors = new Set<string>();
  /** Sim time when a shouldered door may shut, if the tile is empty. */
  private doorShutAt = new Map<string, number>();
  /** Sim-time stamps of recent hero downs, for the slaughter bonus. */
  private heroDownTimes: number[] = [];
  private audio = new KeeperAudio();
  /** Temple prayer contributes to mana (active praying count). */
  private templePrayCount = 0;
  private templeSummonReady = false;
  private boxSelecting = false;
  private boxStartClient: { x: number; y: number } | null = null;
  private boxMoved = false;
  private boxPointerId: number | null = null;
  private pendingPrimary: { tx: number; ty: number; hit: THREE.Vector3; shift: boolean } | null = null;
  private marqueeEl: HTMLElement | null = null;
  private raidConfirmUntil = 0;
  private reserveWages = false;
  private spellRally = false;
  private heroWarn30 = false;
  private heroWarn10 = false;
  private heroEngageAnnounced = false;
  private gridDirty = true;
  private time = 0;
  private workerCostScale = 0;
  private portalCooldown = 0;
  private attracted = {
    skitterwing: false,
    rattlekin: false,
    emberling: false,
    gravemage: false,
    forgebrute: false,
    ironhide: false,
  };
  private heroWaveSpawned = false;
  private heroWaveTimer = FIRST_WAVE_GRACE; // counts down only after the keep is ready
  private gameOver = false;
  private won = false;
  private paint = false;
  private lastPaint: Vec2 | null = null;
  /** First tile of a Dig/Claim/Fortify stroke decides paint vs erase. */
  private paintStroke: 'set' | 'clear' | null = null;
  private paintedTiles = new Set<number>();
  /** A rally drag has just one destination. Commit it on release. */
  private pendingPaintTile: Vec2 | null = null;
  private paintStartClient: { x: number; y: number } | null = null;
  private paintMoved = false;
  private camTarget = new THREE.Vector3(0, 0, 0);
  private camVel = new THREE.Vector3();
  private zoomPending = 0;
  private canvas: HTMLCanvasElement;
  private lastHand: { x: number; z: number } | null = null;
  private keys = new Set<string>();
  private mentored = new Set<string>();
  // touch / mobile
  private touchMode: 'none' | 'tap' | 'pan' | 'paint' | 'pinch' | 'longpress' = 'none';
  private touchStartTime = 0;
  private touchStartClient = { clientX: 0, clientY: 0 };
  private touchMoved = false;
  private longPressTimer: number | null = null;
  private twoFingerTap = false;
  private pinchStartDist = 0;
  private pinchStartCamY = 0;
  private activeTouches = new Map<number, { clientX: number; clientY: number }>();
  private ignoreMouseUntil = 0;
  private panAccum = { x: 0, y: 0 };
  private saveAcc = 0;
  private restoredFromSave = false;
  /** Hatchery food stock (DK2 chickens vibe) — regenerates on Hatchery tiles. */
  private hatcheryFood = 0;
  private foodRegenAcc = 0;
  /** Lair bed occupancy: "x,y" -> creature id */
  private bedOwners = new Map<string, number>();
  private dismissRecovery: (() => void) | null = null;
  private contextRecoveryTimer: number | null = null;
  /** Mark paint without structural rebuild (overlay only). */
  private marksDirty = false;
  /** Fog reveal without structural rebuild. */
  private fogDirty = false;
  /** Coalesce expensive rebuildGrid calls. */
  private rebuildCooldown = 0;
  private pendingStructuralRebuild = false;
  /** Research progress 0–100 per rank; unlocks spell potency. */
  private studySeconds = 0;
  private wagersClosed = false;
  private researchProgress = 0;
  private researchRank = 0;
  private graveRiteAcc = 0;
  private healUnlocked = false;
  private studio: ModelStudio | null = null;
  /** A menu or briefing card is up — hold the clock without touching the chosen speed. */
  private modalHold = false;
  /** QA harnesses step the sim by hand and must not be held by the briefing card. */
  private readonly qaRun = isPreview;
  private lastPointer: { clientX: number; clientY: number } | null = null;
  private hoverAcc = 0;
  private uiAcc = 1;
  private mapTerrainAcc = 1;
  /** Where the camera is gliding to (minimap, alerts, focus keys). */
  private camGoal: THREE.Vector3 | null = null;
  private midPan: { x: number; y: number } | null = null;
  /** Room being dragged out: first corner and the corner under the pointer. */
  private placeStart: Vec2 | null = null;
  private placeEnd: Vec2 | null = null;
  /** Things the keeper clicked to read about: an invader, or a room / fixture tile. */
  private inspectedHero: Creature | null = null;
  private inspectedTile: Vec2 | null = null;
  private cycleIdx = { workers: 0, minions: 0 };
  private heartAlertAt = -99;
  private vaultAlertAt = -99;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    // HUD first so New Game / sheets stay wired even if boot later fails
    this.hud = new HUD();
    this.marqueeEl = document.getElementById('select-marquee');
    this.hud.onToolChange = (t) => this.setTool(t, false);
    this.hud.onSpell = (s) => {
      const accepted = this.castSpell(s);
      this.syncSpellHud();
      return accepted;
    };
    this.hud.onSpellOpen = () => { this.syncSpellHud(); this.syncRituals(); };
    this.hud.onCamera = (a) => this.cameraAction(a);
    this.hud.onInspectorAction = (a) => this.inspectorAction(a);
    this.hud.onAlertClick = (x, y) => this.focusTile(x, y);
    this.hud.onModalChange = (open) => {
      this.modalHold = open && !this.qaRun;
      if (open) {
        this.keys.clear();
        this.hud.pad.reset();
        this.cancelTouch();
        this.paint = false;
        this.pendingPaintTile = null;
        this.midPan = null;
        this.cancelPlacement();
        this.cancelBoxSelect();
      }
    };
    this.hud.onQuality = (q) => {
      try { this.renderer.setQuality(q); } catch (err) { console.warn('[underkeep] quality', err); }
    };
    this.hud.onRaidFocus = () => this.focusRaid();
    this.hud.onReserve = () => {
      if (this.gameOver || this.hud.isModalOpen()) return;
      this.reserveWages = !this.reserveWages;
      this.hud.setWageReserve(this.reserveWages);
      this.hud.sayNow(this.reserveWages
        ? 'Wages reserved. Training and wagers use spare gold. You can still spend directly.'
        : 'Wage reserve off. Training and wagers may use the whole vault.');
      this.saveNow();
    };
    this.hud.onCycle = (which) => this.cycleCreature(which);
    this.hud.onRosterOpen = () => this.refreshRosterUi(true);
    this.hud.onOverlayContinue = () => {
      if (this.gameOver) {
        if (!this.eraseDungeon()) {
          if (!this.saveHold) this.showResult();
          return;
        }
        location.reload();
      }
    };
    this.hud.onSave = () => this.saveNow();
    this.hud.onNewGame = () => this.confirmNewGame();
    this.hud.onInspectorClose = () => this.clearSelection();
    this.hud.onWatchOpen = () => this.syncWatch();
    this.hud.onWatchSelect = (id, focus) => this.watchAction(id, focus);
    this.hud.onRoomSelect = id => {
      if (this.gameOver || this.hud.isModalOpen() || this.possessed || this.held) {
        if (this.held || this.possessed) this.deny('Release the creature to inspect a room.');
        return;
      }
      const tile = this.grid.tiles.find(t => t.room === id && t.explored && t.kind === TileKind.Claimed);
      if (!tile || !tile.room) { this.refreshRosterUi(true); return; }
      this.hud.closePanels();
      this.disarmSpells();
      this.setTool('select');
      this.clearSelection();
      this.focusTile(tile.x,tile.y);
      this.inspectTileAt(tile.x,tile.y);
    };
    this.hud.onRosterSelect = (id) => this.focusCreatureById(id);
    this.hud.setMuted(this.audio.isMuted());
    this.hud.onToggleMute = () => {
      this.hud.setMuted(this.audio.toggleMute());
      this.audio.play('click');
    };
    this.hud.onPause = () => this.setSimSpeed(this.simSpeed ? 0 : this.resumeSpeed);
    this.hud.onCancelAim = () => {
      if (this.possessed) this.exitPossession();
      else this.disarmSpells(true);
      this.syncSpellHud();
    };
    this.hud.pad.onHome = () => this.cameraAction('home');
    this.hud.pad.onNudge = (x, y) => {
      if (this.gameOver || this.hud.isModalOpen() || this.studio?.isOpen()) return;
      this.updateCamera(0, x, y);
    };
    this.hud.onSpeed = (s) => this.setSimSpeed(s);
    this.hud.onMinimap = (x, y) => this.focusMinimap(x, y);
    this.hud.setSpeed(1);

    this.grid = new Grid(40, 40);
    this.renderer = new DungeonRenderer(canvas);
    this.hud.setQuality(this.renderer.quality);
    this.renderer.onQualityChange = (q) => this.hud.setQuality(q);
    this.renderer.onContextLost = () => this.handleContextLost();
    this.renderer.onContextRestored = () => this.handleContextRestored();
    this.studio = new ModelStudio(canvas, this.renderer.renderer, this.renderer);

    let restored = false;
    try {
      restored = this.bootFromSaveOrFresh();
    } catch (err) {
      console.error('[underkeep] boot failed — starting Intro', err);
      this.resetRuntimeState();
      this.startFresh(true);
      restored = false;
    }

    this.bindInput(canvas);
    this.canvas.style.cursor = this.tool === 'select' ? 'none' : 'crosshair';
    canvas.addEventListener('mouseleave', () => this.renderer.setKeeperHand(0, 0, false));
    this.rebuild();
    this.syncAllEntityMeshes();

    // Only persist a validated playable (or game-over) session — never re-save voids
    if (restored && this.isPlayableOrEnded()) {
      this.saveNow();
    }

    // First real HUD numbers before revealing UI (kills zero-on-black flash)
    this.hud.updateStats(
      this.gold,
      this.mana,
      this.maxMana(),
      this.creatures.filter((c) => c.alive && c.isWorker).length,
      this.creatures.filter((c) => c.alive && !c.isWorker && !c.isHero).length
    );
    this.hud.updateKeepVitals({
      goldCap: this.vaultCap(),
      heartHp: this.heartHp,
      heartMax: HEART_MAX_HP,
      paydayIn: Math.max(0, PAYDAY_INTERVAL - this.wageAcc),
      paydayDue: this.paydayDueNow(),
      portalCount: this.attractedCount(),
      portalCap: this.portalCap(),
      paydayEvery: PAYDAY_INTERVAL,
    });
    try {
      this.syncSpellHud();
      this.syncSlowHud();
      this.syncMissionHud();
      this.updateMinimap(true);
    } catch (err) {
      console.warn('[underkeep] first HUD sync failed', err);
    }
    this.markReady();
  }

  /** Dismiss boot splash and reveal HUD once meshes + stats are ready. */
  markReady(): void {
    document.body.classList.remove('booting');
  }

  handleContextLost(): void {
    if (this.contextRecoveryTimer || this.dismissRecovery) return;
    this.hud.sayNow('The cavern flickered. Holding the dungeon together…');
    this.contextRecoveryTimer = window.setTimeout(() => {
      this.contextRecoveryTimer = null;
      if (!this.renderer.contextLost) return;
      const restoreOverlay = this.hud.captureOverlay();
      const prevNew = this.hud.onNewGame;
      const prevCont = this.hud.onOverlayContinue;
      this.hud.showOverlay(
        'Graphics hiccup',
        'The dungeon view stumbled. Your save is kept. Resume to keep playing — reload only if the cavern stays dark.',
        'Resume',
        'Reload Dungeon'
      );
      this.dismissRecovery = () => {
        this.dismissRecovery = null;
        this.hud.onNewGame = prevNew;
        this.hud.onOverlayContinue = prevCont;
        restoreOverlay();
      };
      this.hud.onOverlayContinue = () => {
        this.dismissRecovery?.();
        this.tryResumeGraphics();
      };
      this.hud.onNewGame = () => {
        this.dismissRecovery?.();
        location.reload();
      };
    }, 2200);
  }

  private handleContextRestored(): void {
    if (this.contextRecoveryTimer) {
      window.clearTimeout(this.contextRecoveryTimer);
      this.contextRecoveryTimer = null;
    }
    this.renderer.softenAfterHiccup();
    this.gridDirty = true;
    this.rebuild();
    this.syncAllEntityMeshes();
    this.dismissRecovery?.();
    this.hud.sayNow('The Underkeep holds. Dig on, Keeper.');
  }

  private tryResumeGraphics(): void {
    if (this.renderer.renderer.getContext().isContextLost()) {
      this.handleContextLost();
      return;
    }
    this.renderer.contextLost = false;
    try {
      this.renderer.softenAfterHiccup();
      this.renderer.reinitPipeline();
      this.rebuild();
      this.syncAllEntityMeshes();
      this.hud.sayNow('The Underkeep holds. Dig on, Keeper.');
    } catch (err) {
      console.error('[underkeep] resume graphics failed', err);
      location.reload();
    }
  }

  /** True when dungeon has heart + diggable earth, or match ended. Workers can be re-forged. */
  private isPlayableOrEnded(): boolean {
    if (this.gameOver) return true;
    const heart = this.grid.get(this.grid.heartPos.x, this.grid.heartPos.y);
    if (!heart || heart.kind !== TileKind.Heart) return false;
    return this.grid.tiles.some((t) => isDiggableKind(t.kind));
  }

  private syncAllEntityMeshes(): void {
    for (const c of this.creatures) {
      if (c.alive) c.syncMesh(this.time);
    }
  }

  private resetRuntimeState(): void {
    for (const c of this.creatures) {
      try {
        this.renderer?.removeEntityMesh(c.mesh);
        if (c.mesh?.parent) c.mesh.parent.remove(c.mesh);
      } catch {
        /* ignore */
      }
    }
    this.creatures = [];
    // Also used between a rejected checkpoint and the next restore attempt.
    // No remains, confirmation window or input should survive that boundary.
    this.corpses = [];
    this.graveRiteAcc = 0;
    this.raidConfirmUntil = 0;
    this.templePrayCount = 0;
    this.templeSummonReady = false;
    this.resumeSpeed = 1;
    this.saveAcc = 0;
    this.keys.clear();
    this.hud.pad.reset();
    this.hud.resetFieldControls();
    this.cancelTouch();
    this.pendingPaintTile = null;
    this.paint = this.paintMoved = false;
    this.paintStartClient = this.lastPaint = this.paintStroke = null;
    this.gold = 600;
    this.mana = 50;
    this.tool = 'select';
    this.held = null;
    this.selected = null;
    this.selectedGroup = [];
    this.boxSelecting = false;
    this.boxStartClient = null;
    this.boxMoved = false;
    this.pendingPrimary = null;
    this.hideMarquee();
    this.placeStart = null;
    this.placeEnd = null;
    this.inspectedHero = null;
    this.inspectedTile = null;
    this.camGoal = null;
    this.midPan = null;
    this.heartAlertAt = -99;
    this.vaultAlertAt = -99;
    this.rotPending = 0;
    this.modalHold = false;
    this.heroWarn30 = false;
    this.heroWarn10 = false;
    this.heroEngageAnnounced = false;
    this.hud.hideInspector();
    this.time = 0;
    this.saveFailed = false;
    this.workerCostScale = 0;
    this.portalCooldown = 0;
    this.attracted = {
      skitterwing: false,
      rattlekin: false,
      emberling: false,
      gravemage: false,
      forgebrute: false,
      ironhide: false,
    };
    this.heroWaveSpawned = false;
    this.heroWaveTimer = FIRST_WAVE_GRACE;
    this.wavesCleared = 0;
    this.doorKits = 0;
    this.sentryKits = 0;
    this.spikeKits = 0;
    this.goldEver = 600;
    this.minimapAcc = 0;
    this.workerTurn = this.smithTurn = 0;
    this.kitPriority = 'auto';
    this.wards.clear();
    this.chargedTraps.clear();
    this.gameOver = false;
    this.won = false;
    this.mentored = new Set();
    this.wageAcc = 0;
    this.raidDelay = 0;
    this.heartHp = HEART_MAX_HP;
    this.restoredFromSave = false;
    this.hatcheryFood = 0;
    this.foodRegenAcc = 0;
    this.bedOwners.clear();
    this.dismissRecovery?.();
    if (this.contextRecoveryTimer) {
      window.clearTimeout(this.contextRecoveryTimer);
      this.contextRecoveryTimer = null;
    }
    this.studySeconds = 0;
    this.wagersClosed = false;
    this.researchProgress = 0;
    this.researchRank = 0;
    this.healUnlocked = false;
    this.caveInArmed = false;
    this.revealArmed = false;
    this.simSpeed = 1;
    this.reserveWages = this.spellRally = false;
    this.hud.setWageReserve(false);
    this.hud.setSpeed(1);
    this.hud.setSpellArmed('reveal', false);
    document.body.classList.remove('paused');
    this.ashreaverCd = 0;
    this.spikeReady.clear();
    this.doorHp.clear();
    this.heroesDown = 0;
    this.digFinds = 0;
    this.doorsBroken = 0;
    this.goldStolen = 0;
    this.swungDoors.clear();
    this.doorShutAt.clear();
    this.heroDownTimes = [];
    this.hud.setSpellArmed('caveIn', false);
    this.exitPossession(true);
    this.possessArmed = false;
    this.sightArmed = false;
    this.callArmed = false;
    this.lavaDmgAcc = 0;
    this.paydayToastCooldown = 0;
    this.marksDirty = false;
    this.fogDirty = false;
    this.pendingStructuralRebuild = false;
    this.rebuildCooldown = 0;
    this.grid = new Grid(40, 40);
  }

  private bootFromSaveOrFresh(): boolean {
    const saved = loadSave(this.grid.width, this.grid.height, snapshot => {
      try {
        this.applySave(snapshot);
        if (this.isPlayableOrEnded()) return true;
      } catch (err) {
        console.warn('[underkeep] checkpoint failed to restore', err);
      }
      // Discard only the partially reconstructed world, leaving both slots intact.
      this.resetRuntimeState();
      return false;
    });
    if (!saved) {
      this.startFresh(true);
      return false;
    }

    this.restoredFromSave = true;
    if (this.gameOver) {
      this.showResult();
    } else {
      this.hud.say(MENTOR_LINES.resume);
    }
    return true;
  }

  private startFresh(showIntro: boolean): void {
    // Ensure starting workers on a generated grid
    if (this.creatures.length === 0) {
      this.spawnCreature(CreatureKind.Scrabbler, this.grid.heartPos.x + 1, this.grid.heartPos.y);
      this.spawnCreature(CreatureKind.Scrabbler, this.grid.heartPos.x - 1, this.grid.heartPos.y);
      this.spawnCreature(CreatureKind.Scrabbler, this.grid.heartPos.x, this.grid.heartPos.y + 1);
    }

    const hw = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
    this.camTarget.set(hw.x, 0, hw.z);
    this.renderer.camera.position.set(hw.x + 6, 15.8, hw.z + 12.8);
    this.renderer.camera.lookAt(this.camTarget);

    this.hud.say(MENTOR_LINES.start);
    if (this.grid.layout === 'cleft') this.hud.say(MENTOR_LINES.cleft);
    if (this.grid.layout === 'stair') this.hud.say(MENTOR_LINES.stair);
    if (showIntro) {
      this.hud.showOverlay(
        'Underkeep',
        'Keep the Dungeon Heart alive.',
        'Enter the dungeon',
        undefined,
        {
          tone: 'brief',
          bullets: [
            'Mark earth and gold for your Scrabblers to dig.',
            'Claim the Portal to draw in minions.',
            'Build a Lair and a Hatchery.',
            `Break ${WIN_WAVES} hero raids — or hoard ${GOLD_WIN_THRESHOLD} gold.`,
          ],
        }
      );
      this.hud.say(MENTOR_LINES.missionBrief.replace('%w', String(WIN_WAVES)).replace('%g', String(GOLD_WIN_THRESHOLD)));
    }
  }

  private mentioneOnce(key: string, line: string): void {
    if (this.mentored.has(key)) return;
    this.mentored.add(key);
    this.hud.say(line);
  }

  private confirmNewGame(): void {
    this.hud.showOverlay(
      'New Game?',
      'This clears your saved dungeon and digs a fresh one. The old keep cannot be brought back.',
      'Keep Playing',
      'Erase & Restart',
      { tone: 'warn' }
    );
    const prev = this.hud.onNewGame;
    const prevCont = this.hud.onOverlayContinue;
    this.hud.onOverlayContinue = () => {
      this.hud.onNewGame = prev;
      this.hud.onOverlayContinue = prevCont;
    };
    this.hud.onNewGame = () => {
      this.hud.onNewGame = prev;
      this.hud.onOverlayContinue = prevCont;
      if (!this.eraseDungeon()) return;
      const url = new URL(location.href);
      url.searchParams.delete('shot');
      url.searchParams.delete('pass');
      location.replace(url.pathname + url.search + url.hash);
    };
  }

  private floorPosition(c: Creature): { wx: number; wz: number } {
    if (!c.held) return { wx: c.wx, wz: c.wz };
    const floor = this.grid.tileToWorld(c.x,c.y);
    return { wx: floor.x, wz: floor.z };
  }

  private buildSave(): SaveData {
    // Runtime IDs change on load. Index only the creatures actually written.
    const roster = this.creatures.filter(c => c.alive);
    const slots = new Map(roster.map((c,i) => [c.id,i]));
    return {
      v: 1,
      width: this.grid.width,
      height: this.grid.height,
      heartPos: { ...this.grid.heartPos },
      tiles: packTiles(this.grid.tiles),
      gold: this.gold,
      mana: this.mana,
      hatcheryFood: this.hatcheryFood,
      foodRegenAcc: this.foodRegenAcc,
      defenses: this.grid.tiles
        .filter(t => t.door !== DoorState.None || t.trap !== TrapType.None)
        .map(({ x, y }) => {
          const key = this.doorKey(x, y);
          return {
            x, y, hp: this.doorHp.get(key),
            ward: this.wards.has(key) || undefined,
            charged: this.chargedTraps.has(key) || undefined,
            closeIn: this.swungDoors.has(key) ? Math.max(0, (this.doorShutAt.get(key) ?? 0) - this.time) : undefined,
            spikeIn: Math.max(0, (this.spikeReady.get(key) ?? 0) - this.time) || undefined,
          };
        }),
      creatures: roster
        .map((c) => ({
          kind: c.kind,
          look: c.look,
          x: c.x,
          y: c.y,
          // The Hand moves the mesh to the pointer, not the creature's floor tile.
          ...this.floorPosition(c),
          hp: c.hp,
          maxHp: c.maxHp,
          level: c.level,
          goldCarried: c.goldCarried,
          hunger: c.hunger,
          sleepNeed: c.sleepNeed,
          trainNeed: c.trainNeed,
          trainingProgress: c.trainingProgress,
          orderedTraining: c.job === JobType.Train && c.orderedTraining,
          ...(this.isTransport(c) ? {
            rescueIndex: slots.get(c.rescueId),
            carrying: c.workTimer > 0,
          } : { workTimer: c.workTimer }),
          kitProgress: c.kitProgress || undefined,
          rivalAngered: c.rivalAngered || undefined,
          attackCooldown: c.attackCooldown,
          prayerBuff: c.prayerBuff,
          bloodedFor: c.bloodedFor,
          speedBuff: c.speedBuff,
          hasteFor: c.hasteFor,
          skillCooldown: c.skillCooldown || undefined,
          warCryFor: c.warCryFor || undefined,
          bulwarkFor: c.bulwarkFor || undefined,
          slapWorkBuff: c.slapWorkBuff,
          slowTimer: c.slowTimer,
          stunTimer: c.stunTimer,
          fleeTimer: c.fleeTimer,
          ransomAcc: c.ransomAcc,
          confessAcc: c.confessAcc,
          hasTalisman: c.hasTalisman,
          bountyPaid: c.bountyPaid,
          isHero: c.isHero,
          // Continue returns to the Keeper, just like releasing Possess.
          job: c === this.possessed ? JobType.Idle : c.job,
          jobTarget: c !== this.possessed && c.jobTarget ? { x: c.jobTarget.x, y: c.jobTarget.y } : null,
          bedKey: c.bedKey,
          mood: c.mood,
          knockedOut: c.knockedOut,
          isPrisoner: c.isPrisoner,
          convertProgress: c.convertProgress,
          ransomPaid: c.ransomPaid || undefined,
          confessed: c.confessed || undefined,
          sulkFor: c.sulkFor > 0 ? c.sulkFor : undefined,
          missedPay: c.missedPay || undefined,
          isChampion: c.isChampion || undefined,
          damage: c.damage,
          ward: c.isChampion ? c.ward : undefined,
          enraged: c.enraged || undefined,
        })),
      attracted: { ...this.attracted },
      researchProgress: this.researchProgress,
      studySeconds: this.studySeconds,
      wagersClosed: this.wagersClosed,
      researchRank: this.researchRank,
      healUnlocked: this.healUnlocked,
      heroWaveSpawned: this.heroWaveSpawned,
      heroWaveTimer: this.heroWaveTimer,
      workerCostScale: this.workerCostScale,
      portalCooldown: this.portalCooldown,
      time: this.time,
      wageAcc: this.wageAcc,
      reserveWages: this.reserveWages,
      spellRally: this.spellRally,
      kitPriority: this.kitPriority, workerTurn: this.workerTurn, smithTurn: this.smithTurn,
      raidDelay: this.raidDelay || undefined,
      mentored: [...this.mentored],
      gameOver: this.gameOver,
      won: this.won,
      wavesCleared: this.wavesCleared,
      doorKits: this.doorKits,
      sentryKits: this.sentryKits,
      spikeKits: this.spikeKits,
      goldEver: this.goldEver,
      heartHp: this.heartHp,
      corpses: this.corpses.map((c) => ({ x: c.x, y: c.y, timer: c.timer, decay: c.decay ?? 0, fromHero: c.fromHero })),
      ashreaverCd: this.ashreaverCd,
      heroesDown: this.heroesDown,
      heroDownTimes: this.heroDownTimes.filter(t => this.time - t <= 8),
      digFinds: this.digFinds,
      doorsBroken: this.doorsBroken,
      goldStolen: this.goldStolen,
      layout: this.grid.layout,
      cam: this.possessCamBackup ? { ...this.possessCamBackup } : {
        tx: this.camTarget.x,
        tz: this.camTarget.z,
        cx: this.renderer.camera.position.x,
        cy: this.renderer.camera.position.y,
        cz: this.renderer.camera.position.z,
      },
    };
  }

  private saveFailed = false;

  private warnIfStale(): boolean {
    if (!checkpointChanged()) return false;
    this.saveHold = true;
    this.hud.closeModal();
    this.hud.showOverlay('Dungeon changed',
      'Another tab saved or restarted this dungeon. This copy is paused to protect the latest save.',
      'Load latest dungeon');
    this.hud.onNewGame = this.hud.onOverlayContinue = () => location.reload();
    return true;
  }

  private eraseDungeon(): boolean {
    if (this.warnIfStale()) return false;
    if (!clearSave()) {
      this.hud.sayNow('Could not clear the save. Check device storage and retry.');
      return false;
    }
    this.saveHold = true;
    return true;
  }

  private saveNow(completed = false): boolean {
    // Retry a failed result on suspend, but never rotate a successful
    // result over the last playable checkpoint.
    if ((this.gameOver && !completed && !this.saveFailed) || this.saveHold || !this.isPlayableOrEnded()) return false;
    const saved = writeSave(this.buildSave());
    if (!saved && this.warnIfStale()) return false;
    if (!saved && !this.saveFailed) this.hud.sayNow('Dungeon save failed. Check device storage and retry from the menu.');
    this.saveFailed = !saved;
    return saved;
  }

  private applySave(data: SaveData): void {
    // Validated before call — still refuse size drift
    if (data.width !== this.grid.width || data.height !== this.grid.height) {
      throw new Error('save size mismatch');
    }
    unpackTiles(this.grid.tiles, data.tiles);
    this.grid.heartPos = { x: data.heartPos.x, y: data.heartPos.y };
    this.grid.restorePortalPos();
    this.grid.layout = data.layout ?? 'basin';
    this.grid.restoreHeroGate();
    // Pre-6.5 saves lack explored flags — seed from claimed territory once
    if (!this.grid.tiles.some((tile) => tile.explored)) {
      this.grid.seedExploration();
    } else {
      // Ensure claimed/dirt/heart always lit + wall-face LOS
      this.grid.revealFromTerritory();
    }

    this.gold = data.gold;
    this.mana = data.mana;
    this.hatcheryFood = Math.min(this.foodCapacity(), savedSeconds(data.hatcheryFood));
    this.foodRegenAcc = savedSeconds(data.foodRegenAcc) % 2.5;
    this.attracted = {
      skitterwing: !!data.attracted?.skitterwing,
      rattlekin: !!data.attracted?.rattlekin,
      emberling: !!data.attracted?.emberling,
      gravemage: !!(data.attracted as { gravemage?: boolean } | undefined)?.gravemage,
      forgebrute: !!(data.attracted as { forgebrute?: boolean } | undefined)?.forgebrute,
      ironhide: !!(data.attracted as { ironhide?: boolean } | undefined)?.ironhide,
    };
    this.studySeconds = Math.min(20, savedSeconds(data.studySeconds));
    this.wagersClosed = data.wagersClosed === true;
    this.researchProgress = Math.min(100, savedSeconds(data.researchProgress));
    this.researchRank = Math.min(RESEARCH_CAP, finiteSaveCount(data.researchRank));
    this.healUnlocked = this.researchRank >= 1 || data.healUnlocked === true;
    this.heroWaveSpawned = !!data.heroWaveSpawned;
    this.heroWaveTimer = data.heroWaveTimer ?? FIRST_WAVE_GRACE;
    this.heroWarn30 = this.heroWaveTimer <= 30;
    this.heroWarn10 = this.heroWaveTimer <= 10;
    this.workerCostScale = data.workerCostScale ?? 0;
    this.portalCooldown = savedSeconds(data.portalCooldown);
    this.time = data.time ?? 0;
    this.wageAcc = data.wageAcc ?? 0;
    this.reserveWages = data.reserveWages === true;
    this.spellRally = data.spellRally === true;
    this.hud.setWageReserve(this.reserveWages);
    this.raidDelay = data.raidDelay ?? 0;
    this.mentored = new Set(data.mentored ?? []);
    this.gameOver = !!data.gameOver;
    this.won = !!data.won;
    this.wavesCleared = data.wavesCleared ?? 0;
    this.doorKits = data.doorKits ?? 0;
    this.sentryKits = data.sentryKits ?? 0;
    this.spikeKits = data.spikeKits ?? 0;
    this.goldEver = data.goldEver ?? Math.max(data.gold, 600);
    this.heartHp = Math.max(0, Math.min(HEART_MAX_HP, data.heartHp ?? HEART_MAX_HP));
    this.ashreaverCd = Math.max(0, data.ashreaverCd ?? 0);
    this.heroesDown = finiteSaveCount(data.heroesDown);
    this.digFinds = finiteSaveCount(data.digFinds);
    this.doorsBroken = finiteSaveCount(data.doorsBroken);
    this.goldStolen = savedSeconds(data.goldStolen);
    this.swungDoors.clear();
    this.doorShutAt.clear();
    this.doorHp.clear();
    this.spikeReady.clear();
    this.workerTurn = finiteSaveCount(data.workerTurn) % 2;
    this.smithTurn = finiteSaveCount(data.smithTurn) % 3;
    this.kitPriority = KIT_ORDER.find(k => k === data.kitPriority) ?? 'auto';
    this.wards.clear();
    this.chargedTraps.clear();
    for (const d of Array.isArray(data.defenses) ? data.defenses : []) {
      if (!d || !Number.isInteger(d.x) || !Number.isInteger(d.y)) continue;
      const t = this.grid.get(d.x, d.y);
      if (!t) continue;
      const key = this.doorKey(d.x, d.y);
      if (t.door !== DoorState.None && d.ward === true) this.wards.add(key);
      if (t.trap !== TrapType.None && d.charged === true) this.chargedTraps.add(key);
      const integrity = savedSeconds(d.hp);
      if (t.door !== DoorState.None && integrity) this.doorHp.set(key, Math.min(DOOR_HP_CAP, integrity));
      if (t.door === DoorState.Open && Number.isFinite(d.closeIn)) {
        this.swungDoors.add(key);
        this.doorShutAt.set(key, this.time + Math.min(0.65, savedSeconds(d.closeIn)));
      }
      if (t.trap === TrapType.Spike && savedSeconds(d.spikeIn)) {
        this.spikeReady.set(key, this.time + Math.min(3.4, savedSeconds(d.spikeIn)));
      }
    }
    this.heroDownTimes = this.heroesDown > 0 && Array.isArray(data.heroDownTimes)
      ? data.heroDownTimes.filter(t => Number.isFinite(t) && t >= 0 && t <= this.time && this.time - t <= 8)
        .slice(-this.heroesDown)
      : [];
    // Mid-wave-clear saves from pre-7.2: count a finished first wave
    if (
      this.heroWaveSpawned &&
      this.wavesCleared === 0 &&
      !this.won &&
      !this.gameOver &&
      !(data.creatures ?? []).some((c) => c.isHero)
    ) {
      this.wavesCleared = 1;
      if (this.wavesCleared < WIN_WAVES) {
        this.heroWaveSpawned = false;
        this.heroWaveTimer = this.nextRaidDelay();
        this.heroWarn30 = false;
        this.heroWarn10 = false;
      }
    }

    for (const c of this.creatures) {
      this.renderer.removeEntityMesh(c.mesh);
      if (c.mesh.parent) c.mesh.parent.remove(c.mesh);
    }
    this.creatures = [];
    this.bedOwners.clear();
    for (const sc of data.creatures) {
      const c = this.spawnCreature(sc.kind, sc.x, sc.y, sc.look);
      // Pre-56 saves could contain a cursor position instead of the pickup
      // tile. Keep ordinary sub-tile movement, discard a detached mesh.
      const floor = this.grid.tileToWorld(c.x,c.y);
      if (Number.isFinite(sc.wx) && Number.isFinite(sc.wz) &&
          Math.max(Math.abs(sc.wx-floor.x),Math.abs(sc.wz-floor.z)) <= TILE_SIZE) {
        c.wx = sc.wx;
        c.wz = sc.wz;
      }
      c.hp = sc.hp;
      c.maxHp = sc.maxHp;
      c.level = sc.level ?? 1;
      c.goldCarried = sc.goldCarried ?? 0;
      c.hunger = sc.hunger ?? 0;
      c.sleepNeed = sc.sleepNeed ?? 0;
      c.trainNeed = sc.trainNeed ?? 0;
      for (const key of [
        'trainingProgress', 'workTimer', 'attackCooldown', 'prayerBuff', 'bloodedFor', 'speedBuff', 'hasteFor',
        'slapWorkBuff', 'slowTimer', 'stunTimer', 'fleeTimer', 'ransomAcc', 'confessAcc',
      ] as const) c[key] = savedSeconds(sc[key]);
      c.orderedTraining = !!sc.orderedTraining;
      c.kitProgress = Math.min(6, savedSeconds(sc.kitProgress));
      c.rivalAngered = sc.rivalAngered === true;
      c.hasTalisman = !!sc.hasTalisman;
      c.bountyPaid = !!sc.bountyPaid;
      c.mood = Number.isFinite(sc.mood) ? (sc.mood as number) : 72;
      c.knockedOut = !!sc.knockedOut;
      c.isPrisoner = !!sc.isPrisoner;
      c.convertProgress = sc.convertProgress ?? 0;
      c.skillCooldown = Math.min(SKILLS[c.kind]?.cooldown ?? 0, savedSeconds(sc.skillCooldown));
      c.warCryFor = Math.min(8, savedSeconds(sc.warCryFor));
      c.bulwarkFor = Math.min(8, savedSeconds(sc.bulwarkFor));
      c.ransomPaid = sc.ransomPaid ?? 0;
      c.confessed = !!sc.confessed;
      c.sulkFor = savedSeconds(sc.sulkFor);
      c.missedPay = sc.missedPay === true || c.sulkFor > 0;
      const jobs = Object.values(JobType) as string[];
      if (sc.job && jobs.includes(sc.job)) c.job = sc.job as JobType;
      const jt = sc.jobTarget;
      if (jt && Number.isFinite(jt.x) && Number.isFinite(jt.y)) {
        c.jobTarget = { x: jt.x, y: jt.y };
      }
      if (c.job === JobType.DragWounded || c.job === JobType.DragPrisoner) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.workTimer = 0;
      }
      if (typeof sc.bedKey === 'string' && !this.bedOwners.has(sc.bedKey)) {
        const [bx, by] = sc.bedKey.split(',').map(Number);
        if (this.grid.get(bx, by)?.room === RoomType.Lair) {
          c.bedKey = sc.bedKey;
          this.bedOwners.set(sc.bedKey, c.id);
        }
      }
      // Scrabblers never eat/sleep. Jobs that need a tile without one go Idle so assignJobs can re-queue.
      if (c.isWorker && (c.job === JobType.Eat || c.job === JobType.Sleep)) {
        c.job = JobType.Idle;
        c.jobTarget = null;
      }
      const needsTile =
        c.job !== JobType.Idle &&
        c.job !== JobType.Flee &&
        c.job !== JobType.Wander &&
        c.job !== JobType.Fight;
      if (needsTile && !c.jobTarget) {
        c.job = JobType.Idle;
      }
      if (c.job === JobType.Wander && c.jobTarget) {
        c.setPath(this.grid.findPath(c.x, c.y, c.jobTarget.x, c.jobTarget.y, this.pathOptsFor(c)));
      }
      c.isChampion = !!sc.isChampion;
      if (Number.isFinite(sc.damage) && (sc.damage ?? 0) > 0) c.damage = sc.damage as number;
      if (c.isChampion) {
        c.mesh.scale.multiplyScalar(1.2);
        c.wardMax = CHAMPION_WARD;
        c.ward = Number.isFinite(sc.ward) ? Math.max(0, Math.min(CHAMPION_WARD, sc.ward!)) : CHAMPION_WARD;
      }
      if (sc.enraged) {
        c.enraged = true;
        c.speed *= 1.35;
      }
      c.clampStats();
      c.syncMesh(this.time);
    }
    // Resolve passengers only after all bodies and bed owners exist. Old
    // checkpoints without passenger references fall back to normal dispatch.
    const assigned = new Set<number>();
    data.creatures.forEach((sc,i) => {
      if (sc.job !== JobType.DragWounded && sc.job !== JobType.DragPrisoner) return;
      const w = this.creatures[i], dest = sc.jobTarget;
      const ko = sc.rescueIndex === undefined ? undefined : this.creatures[sc.rescueIndex];
      const captive = sc.job === JobType.DragPrisoner;
      if (!w.isWorker || !ko?.knockedOut || ko.isPrisoner || ko.isWorker || ko.isHero !== captive ||
          assigned.has(ko.id) || !dest || !Number.isInteger(dest.x) || !Number.isInteger(dest.y)) return;
      if (sc.carrying) {
        const room = this.grid.get(dest.x,dest.y)?.room;
        if (ko.x !== w.x || ko.y !== w.y || room !== (captive ? RoomType.Prison : RoomType.Lair)) return;
        if (!captive && this.bedOwners.get(this.doorKey(dest.x,dest.y)) !== ko.id) return;
      } else if (dest.x !== ko.x || dest.y !== ko.y) return;
      const path = this.grid.findPath(w.x,w.y,dest.x,dest.y,this.pathOptsFor(w));
      if (!path) return;
      w.job = sc.job;
      w.jobTarget = { x:dest.x, y:dest.y };
      w.rescueId = ko.id;
      w.workTimer = sc.carrying ? ko.id : 0;
      w.setPath(path);
      assigned.add(ko.id);
    });
    // Earlier saves used the same clock for unattended decay and raising.
    const legacyDecay = !this.grid.countRoom(RoomType.Graveyard);
    this.corpses = (data.corpses ?? [])
      .filter((c) => c && Number.isFinite(c.x) && Number.isFinite(c.y))
      .map((c) => ({
        x: c.x,
        y: c.y,
        timer: legacyDecay && c.decay === undefined ? 0 : savedSeconds(c.timer),
        decay: legacyDecay && c.decay === undefined ? savedSeconds(c.timer) * 4 : savedSeconds(c.decay),
        fromHero: !!c.fromHero,
      }));

    const hw = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
    if (
      data.cam &&
      Number.isFinite(data.cam.tx) &&
      Number.isFinite(data.cam.tz) &&
      Number.isFinite(data.cam.cx) &&
      Number.isFinite(data.cam.cy) &&
      Number.isFinite(data.cam.cz) &&
      data.cam.cy > 5
    ) {
      this.camTarget.set(data.cam.tx, 0, data.cam.tz);
      this.renderer.camera.position.set(data.cam.cx, data.cam.cy, data.cam.cz);
      this.renderer.camera.lookAt(this.camTarget);
    } else {
      this.camTarget.set(hw.x, 0, hw.z);
      this.renderer.camera.position.set(hw.x + 6, 34, hw.z + 22);
      this.renderer.camera.lookAt(this.camTarget);
    }

    this.gridDirty = true;
  }

  private spawnCreature(kind: CreatureKind, x: number, y: number, look?: number): Creature {
    const c = new Creature(kind, x, y, this.grid);
    c.look = Number.isFinite(look) ? Math.floor(look as number) : Math.floor(Math.random() * 0x7fffffff);
    const stats = CREATURE_STATS[kind];
    const mesh = this.renderer.createEntityVisual(
      kind,
      stats.color,
      stats.scale,
      c.look
    );
    c.setMesh(mesh);
    const extras = mesh as THREE.Group & {
      pickaxe?: THREE.Object3D;
      selectRing?: THREE.Object3D;
      healthFlower?: THREE.Object3D;
      goldBag?: THREE.Object3D;
    };
    c.pickaxe = extras.pickaxe ?? null;
    c.selectRing = extras.selectRing ?? null;
    c.healthFlower = extras.healthFlower ?? null;
    c.goldBag = extras.goldBag ?? null;
    this.renderer.addEntityMesh(mesh);
    this.creatures.push(c);
    return c;
  }

  private rebuild(): void {
    this.grid.refreshTorches();
    this.renderer.rebuildGrid(this.grid);
    this.gridDirty = false;
    this.marksDirty = false;
    this.fogDirty = false;
    this.pendingStructuralRebuild = false;
    this.rebuildCooldown = 0.1;
  }

  /** Structural terrain change — coalesced to avoid context-loss during dig/claim storms. */
  private requestStructuralRebuild(): void {
    this.pendingStructuralRebuild = true;
    this.gridDirty = true;
  }

  private flushMarks(): void {
    if (!this.marksDirty) return;
    this.renderer.syncMarkOverlay(this.grid);
    this.marksDirty = false;
  }

  private flushFog(): void {
    if (!this.fogDirty) return;
    this.renderer.syncFogOverlay(this.grid);
    this.fogDirty = false;
  }

  /** Reveal territory LOS / dig neighborhood without a structural rebuild. */
  private noteFogChange(changed: boolean): void {
    if (changed) this.fogDirty = true;
  }

  /** Mood must never become NaN — Math.min/max(NaN) stays NaN and poisons inspector bars. */
  private safeMood(c: Creature, next: number): void {
    const cur = Number.isFinite(c.mood) ? c.mood : 72;
    const n = Number.isFinite(next) ? next : cur;
    c.mood = Math.max(0, Math.min(100, n));
  }

  /** Purge dead/hero entries from multi-select without throwing. */
  private pruneSelection(): void {
    try {
      this.selectedGroup = this.selectedGroup.filter((c) => c && c.alive && !c.isHero);
      if (this.selected && (!this.selected.alive || this.selected.isHero)) {
        this.selected = null;
      }
      if (this.selected && !this.selectedGroup.includes(this.selected)) {
        this.selectedGroup.push(this.selected);
      }
      if (!this.selected && this.selectedGroup.length) {
        this.selected = this.selectedGroup[this.selectedGroup.length - 1];
      }
      if (!this.selectedGroup.length) {
        this.selected = null;
        this.hud.hideInspector();
      }
    } catch (err) {
      console.warn('[underkeep] pruneSelection failed', err);
      this.selected = null;
      this.selectedGroup = [];
      try { this.hud.hideInspector(); } catch { /* ignore */ }
    }
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
      this.keys.delete(`code:${e.code}`);
    });
    const releaseInput = () => {
      this.keys.clear();
      this.hud.pad.reset();
      this.midPan = null;
      this.cancelTouch();
      this.paint = false;
      this.lastPaint = this.pendingPaintTile = null;
      this.paintStroke = null;
      this.cancelPlacement();
      this.cancelBoxSelect();
    };
    window.addEventListener('blur', releaseInput);
    const suspend = () => {
      releaseInput();
      if (!this.qaRun && !this.hud.briefingVisible) this.saveNow();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) suspend();
    });
    window.addEventListener('pagehide', suspend);
    window.addEventListener('storage', e => {
      if (e.key === SAVE_KEY || e.key === null) this.warnIfStale();
    });
    window.addEventListener('pageshow', e => {
      if (e.persisted) this.warnIfStale();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 1) this.midPan = null;
    });
    canvas.addEventListener('auxclick', (e) => e.preventDefault());
    window.addEventListener('pointerdown', () => this.audio.unlock());

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Prevent browser scroll/zoom gestures on the game surface
    const blockGesture = (e: Event) => e.preventDefault();
    canvas.addEventListener('gesturestart', blockGesture as EventListener, { passive: false });
    canvas.addEventListener('gesturechange', blockGesture as EventListener, { passive: false });

    canvas.addEventListener('mousedown', (e) => {
      if (this.studio?.isOpen() || this.hud.isModalOpen()) return;
      if (performance.now() < this.ignoreMouseUntil) return;
      if (e.button === 1) {
        // Middle-drag grabs the map
        e.preventDefault();
        this.midPan = { x: e.clientX, y: e.clientY };
        this.camGoal = null;
        return;
      }
      if (this.gameOver) return;
      const tp = this.pointerToTile(e, canvas);
      if (!tp) return;
      const hit = this.pointerToWorld(e, canvas) ?? new THREE.Vector3();

      if (e.button === 2) {
        if (this.pendingPaintTile) {
          this.pendingPaintTile = null;
          return;
        }
        this.cancelBoxSelect();
        if (this.placeStart) {
          this.cancelPlacement();
          return;
        }
        this.handleSecondaryAt(tp.x, tp.y, hit);
        return;
      }

      if (e.button === 0) {
        if (this.tool === 'select' && !this.held) {
          const onCreature = this.creatureAt(tp.x, tp.y, hit);
          // Start potential drag-box on empty ground (or always track; commit only if dragged)
          if (!onCreature || onCreature.isHero) {
            this.boxSelecting = true;
            this.boxMoved = false;
            this.boxStartClient = { x: e.clientX, y: e.clientY };
            this.pendingPrimary = { tx: tp.x, ty: tp.y, hit: hit.clone(), shift: e.shiftKey };
            return;
          }
          // Creature under cursor — immediate Hand / shift-select
          this.handlePrimaryAt(tp.x, tp.y, hit, e.shiftKey);
          return;
        }
        if (this.tool === 'select') {
          this.handlePrimaryAt(tp.x, tp.y, hit, e.shiftKey);
          return;
        }
        if (ROOM_BY_TOOL[this.tool] !== undefined) {
          // Rooms drag out a rectangle; nothing is spent until the button comes up
          this.placeStart = { ...tp };
          this.placeEnd = { ...tp };
          this.updatePlacement(e);
          return;
        }
        if (this.tool === 'rally') {
          this.pendingPaintTile = tp;
          return;
        }
        // Paint the first tile immediately so a click feels instant; drag continues the stroke
        this.paint = true;
        this.paintStroke = null;
        this.lastPaint = null;
        this.paintToward(tp);
        this.pendingPaintTile = null;
        this.paintStartClient = { x: e.clientX, y: e.clientY };
        this.paintMoved = false;
      }
    });

    canvas.addEventListener('mouseup', (e) => {
      if (performance.now() < this.ignoreMouseUntil) return;
      if (e.button === 1) {
        this.midPan = null;
        return;
      }
      if (this.placeStart && e.button === 0) this.commitPlacement();
      if (this.boxSelecting && this.boxStartClient) {
        const start = this.boxStartClient;
        if (this.boxMoved) {
          this.selectCreaturesInScreenBox(
            canvas,
            start.x,
            start.y,
            e.clientX,
            e.clientY,
            e.shiftKey || !!(this.pendingPrimary?.shift)
          );
        } else if (this.pendingPrimary) {
          const p = this.pendingPrimary;
          this.handlePrimaryAt(p.tx, p.ty, p.hit, p.shift || e.shiftKey);
        }
        this.cancelBoxSelect();
      }
      if (this.pendingPaintTile && e.button === 0 && this.tool === 'rally' &&
          !this.hud.isModalOpen() && !this.gameOver && !this.studio?.isOpen()) {
        const end = this.pointerToTile(e,canvas);
        if (end) this.applyTool(end.x,end.y);
      }
      this.pendingPaintTile = null;
      this.paintStartClient = null;
      this.paintMoved = false;
      this.paint = false;
      this.lastPaint = null;
      this.paintStroke = null;
      this.flushMarks();
    });

    canvas.addEventListener('mouseleave', () => {
      if (this.boxSelecting) this.cancelBoxSelect();
      this.cancelPlacement();
      this.lastPointer = null;
      this.renderer.setHover(0, 0, false);
      this.renderer.setRangeRing(0, 0, 0, 0, false);
      this.hud.setHoverInfo(null);
      this.pendingPaintTile = null;
      this.paintStartClient = null;
      this.paintMoved = false;
      this.paint = false;
      this.lastPaint = null;
      this.paintStroke = null;
    });

    canvas.addEventListener('mousemove', (e) => {
      if (this.studio?.isOpen()) return;
      if (performance.now() < this.ignoreMouseUntil) return;
      this.lastPointer = { clientX: e.clientX, clientY: e.clientY };
      if (this.midPan) {
        this.panCameraByScreen(-(e.clientX - this.midPan.x), -(e.clientY - this.midPan.y));
        this.midPan = { x: e.clientX, y: e.clientY };
        return;
      }
      this.updatePointerHover(e, canvas);
      if (this.placeStart) {
        const ptp = this.pointerToTile(e, canvas);
        if (ptp) this.placeEnd = ptp;
        this.updatePlacement(e);
        return;
      }
      if (this.boxSelecting && this.boxStartClient && this.tool === 'select') {
        const dx = e.clientX - this.boxStartClient.x;
        const dy = e.clientY - this.boxStartClient.y;
        if (Math.hypot(dx, dy) > 8) {
          this.boxMoved = true;
          this.updateMarquee(this.boxStartClient.x, this.boxStartClient.y, e.clientX, e.clientY);
        }
      }
      if (this.paintStartClient && this.tool !== 'select') {
        const pdx = e.clientX - this.paintStartClient.x;
        const pdy = e.clientY - this.paintStartClient.y;
        if (Math.hypot(pdx, pdy) > 7) this.paintMoved = true;
      }
      if (this.paint && this.paintMoved && this.tool !== 'select') {
        const tp = this.pointerToTile(e, canvas);
        if (!tp) return;
        this.paintToward(tp);
      }
      if (this.held) {
        try {
          const hit = this.pointerToWorld(e, canvas);
          if (hit && Number.isFinite(hit.x) && Number.isFinite(hit.z)) {
            this.held.wx += (hit.x - this.held.wx) * 0.62;
            this.held.wz += (hit.z - this.held.wz) * 0.62;
          }
        } catch (err) {
          console.warn('[underkeep] held follow failed', err);
        }
      }
    });

    canvas.addEventListener('wheel', (e) => {
      if (this.studio?.isOpen()) return;
      e.preventDefault();
      if (this.hud.isModalOpen()) return;
      this.zoomPending += -Math.sign(e.deltaY) * 1.8;
    }, { passive: false });

    // --- Touch controls ---
    canvas.addEventListener('touchstart', (e) => {
      if (this.studio?.isOpen() || this.hud.isModalOpen() || this.gameOver) return;
      e.preventDefault();
      this.ignoreMouseUntil = performance.now() + 600;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        this.activeTouches.set(t.identifier, { clientX: t.clientX, clientY: t.clientY });
      }
      const touches = [...this.activeTouches.values()];

      if (touches.length >= 2) {
        this.clearLongPress();
        // Two-finger: pinch zoom, or quick two-finger tap = secondary
        const [a, b] = touches;
        this.pinchStartDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        this.pinchStartCamY = this.renderer.camera.position.y;
        // A second finger can start a pinch. Wait until both fingers
        // lift before treating a short, stationary gesture as a command.
        if (touches.length === 2 && e.changedTouches.length === 2 && this.touchMode === 'none') {
          this.touchStartClient = a;
          this.touchStartTime = performance.now();
          this.touchMoved = false;
          this.twoFingerTap = true;
        } else {
          this.twoFingerTap = touches.length === 2 && this.touchMode === 'tap' && !this.touchMoved;
        }
        this.touchMode = 'pinch';
        this.paint = false;
        this.cancelPlacement();
        return;
      }

      if (touches.length === 1) {
        const p = touches[0];
        this.touchStartClient = { clientX: p.clientX, clientY: p.clientY };
        this.touchStartTime = performance.now();
        this.touchMoved = false;
        this.panAccum = { x: 0, y: 0 };
        this.touchMode = 'tap';

        // Long-press → secondary (slap / cancel / drop)
        this.clearLongPress();
        this.longPressTimer = window.setTimeout(() => {
          if (this.touchMode !== 'tap' || this.touchMoved) return;
          // Laying a room: a held finger is the start of a rectangle, never a secondary action
          if (ROOM_BY_TOOL[this.tool] !== undefined) return;
          this.touchMode = 'longpress';
          const tp = this.pointerToTile(this.touchStartClient, canvas);
          if (tp) {
            this.handleSecondaryAt(tp.x, tp.y, undefined, true);
          }
          // haptic if available
          try { navigator.vibrate?.(15); } catch { /* ignore */ }
        }, 450);
      }
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      if (this.touchMode === 'none' || this.touchMode === 'longpress' || this.studio?.isOpen()) return;
      e.preventDefault();
      this.ignoreMouseUntil = performance.now() + 600;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        this.activeTouches.set(t.identifier, { clientX: t.clientX, clientY: t.clientY });
      }
      const touches = [...this.activeTouches.values()];

      if (this.touchMode === 'pinch' || touches.length >= 2) {
        this.clearLongPress();
        this.touchMode = 'pinch';
        this.twoFingerTap = false;
        if (touches.length >= 2) {
          const [a, b] = touches;
          const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
          if (this.pinchStartDist > 0) {
            const ratio = dist / this.pinchStartDist;
            // pinch out = zoom in (lower cam Y toward ground along look dir)
            this.setCameraHeight(this.pinchStartCamY / ratio);
          }
        }
        return;
      }

      if (touches.length !== 1) return;
      const p = touches[0];
      const dx = p.clientX - this.touchStartClient.clientX;
      const dy = p.clientY - this.touchStartClient.clientY;
      const dist = Math.hypot(dx, dy);

      if (!this.touchMoved && dist > 12) {
        this.touchMoved = true;
        this.clearLongPress();

        if (this.tool === 'rally' && !this.held) {
          this.touchMode = 'paint';
        } else if (this.tool !== 'select' && !this.held) {
          // paint with current tool, starting from the tile the finger first touched
          this.touchMode = 'paint';
          const startTp = this.pointerToTile(this.touchStartClient, canvas);
          if (ROOM_BY_TOOL[this.tool] !== undefined) {
            if (startTp) {
              this.placeStart = { ...startTp };
              this.placeEnd = { ...startTp };
            }
          } else {
            this.paint = true;
            this.paintStroke = null;
            this.lastPaint = null;
            if (startTp) this.paintToward(startTp);
          }
        } else if (this.held) {
          this.touchMode = 'tap'; // drag held creature
        } else {
          // pan camera on empty-space drag
          this.touchMode = 'pan';
        }
      }

      if (this.touchMode === 'paint') {
        const tp = this.pointerToTile(p, canvas);
        if (tp) {
          this.updatePointerHover(p, canvas);
          if (this.placeStart) {
            this.placeEnd = tp;
            this.updatePlacement(p);
          } else if (this.tool !== 'rally') {
            this.paintToward(tp);
          }
        }
      } else if (this.touchMode === 'pan') {
        this.camGoal = null;
        const moveDx = p.clientX - (this.touchStartClient.clientX + this.panAccum.x);
        const moveDy = p.clientY - (this.touchStartClient.clientY + this.panAccum.y);
        this.panAccum.x = dx;
        this.panAccum.y = dy;
        this.panCameraByScreen(-moveDx, -moveDy);
      } else if (this.held) {
        try {
          const hit = this.pointerToWorld(p, canvas);
          if (hit && Number.isFinite(hit.x) && Number.isFinite(hit.z)) {
            this.held.wx += (hit.x - this.held.wx) * 0.62;
            this.held.wz += (hit.z - this.held.wz) * 0.62;
          }
        } catch { /* ignore held follow */ }
        this.updatePointerHover(p, canvas);
      } else {
        this.updatePointerHover(p, canvas);
      }
    }, { passive: false });

    canvas.addEventListener('touchend', (e) => {
      e.preventDefault();
      this.ignoreMouseUntil = performance.now() + 600;
      for (let i = 0; i < e.changedTouches.length; i++) {
        this.activeTouches.delete(e.changedTouches[i].identifier);
      }

      if (this.activeTouches.size > 0) return;

      const mode = this.touchMode;
      const enabled = !this.gameOver && !this.hud.isModalOpen() && !this.studio?.isOpen();
      this.clearLongPress();
      if (enabled && mode === 'pinch' && this.twoFingerTap && performance.now() - this.touchStartTime < 280) {
        const tp = this.pointerToTile(this.touchStartClient, canvas);
        if (tp) this.handleSecondaryAt(tp.x, tp.y, undefined, true);
      }
      this.pinchStartDist = 0;
      this.twoFingerTap = false;
      if (enabled && mode === 'tap') {
        const point = this.touchMoved ? e.changedTouches[0] : this.touchStartClient;
        if (point && (!this.touchMoved || (this.held && this.tool === 'select'))) {
          const tp = this.pointerToTile(point, canvas);
          const hit = this.pointerToWorld(point, canvas);
          if (tp && hit) this.handlePrimaryAt(tp.x, tp.y, hit);
        }
      }
      if (enabled && mode === 'paint' && this.tool === 'rally') {
        const end = e.changedTouches[0] && this.pointerToTile(e.changedTouches[0],canvas);
        if (end) this.applyTool(end.x,end.y);
      }
      if (mode === 'paint' && this.placeStart && enabled) this.commitPlacement();
      else this.cancelPlacement();

      this.touchMode = 'none';
      this.paint = false;
      this.lastPaint = null;
      this.paintStroke = null;
      this.flushMarks();
      // A finger leaves no pointer behind — clear the cursor and the hover line
      this.lastPointer = null;
      this.renderer.setHover(0, 0, false);
      this.renderer.setRangeRing(0, 0, 0, 0, false);
      this.hud.setHoverInfo(null);
    }, { passive: false });

    canvas.addEventListener('touchcancel', () => {
      this.cancelTouch();
      this.cancelPlacement();
      this.paint = false;
      this.lastPaint = null;
      this.paintStroke = null;
    });
  }

  /* ------------------------------------------------------------------ input */

  private onKeyDown(e: KeyboardEvent): void {
    if (this.studio?.isOpen()) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'f1') {
      e.preventDefault();
      if (!e.repeat) this.hud.toggleHelp();
      return;
    }
    if (key === 'escape') {
      e.preventDefault();
      if (!e.repeat) this.handleEscape();
      return;
    }
    if (this.hud.isModalOpen()) {
      // Enter answers a briefing or end card; everything else waits for the panel to close
      if (key === 'enter' && this.hud.isOverlayOpen() && !e.repeat && !(el && el.tagName === 'BUTTON')) {
        e.preventDefault();
        document.getElementById('overlay-btn')?.click();
      }
      return;
    }
    // A HUD button that still has focus would swallow Space and Enter — hand the keys back to the dungeon
    if (el && el.tagName === 'BUTTON') {
      if (key === ' ' || key === 'enter') e.preventDefault();
      el.blur();
    }
    if (key === 'f2') {
      e.preventDefault();
      if (!e.repeat) document.getElementById('btn-focus')?.click();
      return;
    }
    if (key === 'tab') {
      e.preventDefault();
      if (!e.repeat && !this.gameOver) this.hud.toggleBuild();
      return;
    }
    if (this.gameOver) return;
    this.keys.add(key);
    this.keys.add(`code:${e.code}`);
    if (e.repeat) return;

    if (e.shiftKey) {
      switch (key) {
        case 'h':
          e.preventDefault();
          this.focusKeepPoint('heart');
          return;
        case 'f':
          e.preventDefault();
          this.focusKeepPoint('fight');
          return;
        case 'o':
          e.preventDefault();
          this.focusKeepPoint('portal');
          return;
        case 'g':
          this.setTool('guard');
          return;
        case 'k':
          this.setTool('spike');
          return;
        case 'z':
          this.castSpell('summon');
          return;
        default:
          break;
      }
    }
    switch (key) {
      case '0':
        e.preventDefault();
        this.hud.sayNow(MENTOR_LINES.portalCannotBuild);
        this.focusKeepPoint('portal');
        return;
      case 'home':
        e.preventDefault();
        this.focusKeepPoint('heart');
        return;
      case ' ':
        e.preventDefault();
        if (this.held) this.dropHeld();
        else this.setSimSpeed(this.simSpeed === 0 ? this.resumeSpeed : 0);
        return;
      case '\\':
        this.setSimSpeed(this.simSpeed === 0 ? this.resumeSpeed : 0);
        return;
      case '-':
      case '_':
        this.setSimSpeed(Math.max(0, this.simSpeed - 1) as 0 | 1 | 2 | 3);
        return;
      case '=':
      case '+':
        this.setSimSpeed(Math.min(3, this.simSpeed + 1) as 0 | 1 | 2 | 3);
        return;
      case 'l':
        this.hud.toggleRoster();
        return;
      case 'q':
        this.castSpell('createWorker');
        return;
      case 'e':
        this.castSpell('speed');
        return;
      case 'r':
        this.castSpell('lightning');
        return;
      case 't':
        this.castSpell('heal');
        return;
      case 'p':
        this.castSpell('possess');
        return;
      case 'i':
        this.castSpell('sight');
        return;
      case 'z':
        this.castSpell('callToArms');
        return;
      case 'g':
        this.castSpell('caveIn');
        return;
      default:
        break;
    }
    if (e.shiftKey) return;
    const tool = TOOL_KEYS[key];
    if (tool) this.setTool(tool);
  }

  /** Esc backs out one step at a time: panel, drag, spell, tool, selection — then the menu. */
  private handleEscape(): void {
    if (this.pendingPaintTile || this.touchMode === 'paint') {
      this.pendingPaintTile = null;
      this.cancelTouch();
      this.cancelPlacement();
      this.paint = false;
      this.lastPaint = null;
      return;
    }
    if (this.possessed) {
      this.exitPossession();
      return;
    }
    if (this.hud.closePanels()) return;
    if (this.hud.isOverlayOpen()) return;
    if (this.placeStart) {
      this.cancelPlacement();
      return;
    }
    if (this.boxSelecting) {
      this.cancelBoxSelect();
      return;
    }
    if (this.disarmSpells(true)) return;
    if (this.held) {
      // Back/Escape cancels the Hand. The pointer may be over the Portal
      // or Heart, where a deliberate drop would permanently dismiss a unit.
      const c = this.held;
      Object.assign(c, this.floorPosition(c));
      c.held = false;
      this.held = null;
      this.refreshInspector();
      return;
    }
    if (this.tool !== 'select') {
      this.setTool('select');
      return;
    }
    if (this.selected || this.selectedGroup.length || this.inspectedHero || this.inspectedTile) {
      this.clearSelection();
      return;
    }
    if (!this.gameOver) this.hud.toggleMenu();
  }

  /** One place that changes the tool, whether from a hotkey, the toolbar or code. */
  private setTool(t: ToolMode, syncHud = true): void {
    const changed = this.tool !== t;
    if (changed && this.touchMode !== 'none') this.cancelTouch();
    this.cancelPlacement();
    this.tool = t;
    if (syncHud) this.hud.setActiveTool(t);
    this.paint = false;
    this.lastPaint = null;
    this.paintStroke = null;
    this.pendingPaintTile = null;
    if (t !== 'select') {
      this.cancelBoxSelect();
      this.disarmSpells(false);
      this.renderer.setKeeperHand(0, 0, false);
    }
    this.canvas.style.cursor = t === 'select' ? 'none' : 'crosshair';
    if (changed) this.audio.play('click');
    this.refreshHover();
  }

  /** Drop every spell that was waiting for a click. Returns true if one was armed. */
  private disarmSpells(say = false): boolean {
    const any = this.caveInArmed || this.revealArmed || this.sightArmed || this.callArmed || this.possessArmed;
    this.caveInArmed = false;
    this.revealArmed = false;
    this.sightArmed = false;
    this.callArmed = false;
    this.possessArmed = false;
    this.renderer.setRangeRing(0, 0, 0, 0, false);
    if (any && say) this.hud.say('Spell dispelled.');
    return any;
  }

  /** A targeted spell is armed: put the Hand back so the next click belongs to the spell. */
  private armSpell(): void {
    this.disarmSpells();
    if (this.tool !== 'select') this.setTool('select');
  }

  /** A refusal the keeper should hear as well as read. */
  private deny(line: string): void {
    this.audio.play('deny');
    this.hud.sayNow(line);
  }

  /* -------------------------------------------------------------- placement */

  private canLayRoom(t: Tile): boolean {
    return t.kind === TileKind.Claimed && t.room === RoomType.None && t.door === DoorState.None;
  }

  /** Tiles under the dragged rectangle, nearest the first corner first. */
  private placementCells(): Array<{ x: number; y: number; ok: boolean }> {
    const a = this.placeStart;
    const b = this.placeEnd;
    if (!a || !b) return [];
    const LIMIT = 13;
    const ex = a.x + Math.max(-LIMIT, Math.min(LIMIT, b.x - a.x));
    const ey = a.y + Math.max(-LIMIT, Math.min(LIMIT, b.y - a.y));
    const x0 = Math.min(a.x, ex);
    const x1 = Math.max(a.x, ex);
    const y0 = Math.min(a.y, ey);
    const y1 = Math.max(a.y, ey);
    const out: Array<{ x: number; y: number; ok: boolean }> = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = this.grid.get(x, y);
        if (!t) continue;
        out.push({ x, y, ok: this.canLayRoom(t) });
      }
    }
    out.sort(
      (p, q) =>
        Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y)) - Math.max(Math.abs(q.x - a.x), Math.abs(q.y - a.y))
    );
    return out;
  }

  private updatePlacement(e: { clientX: number; clientY: number }): void {
    const room = ROOM_BY_TOOL[this.tool];
    if (room === undefined || !this.placeStart) {
      this.cancelPlacement();
      return;
    }
    const cells = this.placementCells();
    const cost = ROOM_COST[room];
    const valid = cells.filter((c) => c.ok).length;
    const afford = Math.min(valid, Math.floor(this.gold / cost));
    let n = 0;
    this.renderer.setPreview(
      cells.map((c) => {
        const ok = c.ok && n < afford;
        if (ok) n++;
        return { x: c.x, y: c.y, ok };
      })
    );
    const name = ROOM_NAMES[room];
    let text: string;
    if (valid === 0) text = `${name} — needs claimed, empty floor`;
    else if (afford === 0) text = `${name} — ${cost}g a tile, you have ${Math.floor(this.gold)}g`;
    else if (afford < valid) text = `${name} ×${afford} of ${valid} — ${afford * cost}g (all you can pay for)`;
    else text = `${name} ×${afford} — ${afford * cost}g`;
    if (afford > 0) {
      const blocked = cells.length - valid;
      const left = Math.floor(this.gold - afford * cost);
      const shortage = this.paydayDueNow() - left;
      if (blocked) text += ` · ${blocked} blocked`;
      text += shortage > 0 ? ` · payday short ${shortage}g` : ` · ${left}g left`;
    }
    this.hud.showPlaceTag(e.clientX, e.clientY, text, afford > 0 && afford === cells.length);
  }

  private commitPlacement(): void {
    const room = ROOM_BY_TOOL[this.tool];
    const start = this.placeStart;
    const cells = this.placementCells();
    this.cancelPlacement();
    if (room === undefined || !start || !cells.length) return;
    if (cells.length === 1) {
      // A plain click: let the tool explain itself if the tile is wrong
      this.lastPaint = null;
      this.applyTool(cells[0].x, cells[0].y);
      this.lastPaint = null;
      return;
    }
    const valid = cells.filter((c) => c.ok);
    const cost = ROOM_COST[room];
    if (!valid.length) {
      this.deny(MENTOR_LINES.cannotRoom);
      return;
    }
    if (this.gold < cost) {
      this.deny(MENTOR_LINES.needGold.replace('%g', String(cost)));
      return;
    }
    let built = 0;
    this.saveHold = true;
    this.lastPaint = { ...start }; // a batch: the per-tile complaints stay quiet
    try {
      for (const c of valid) {
        if (this.gold < cost) break;
        this.applyTool(c.x, c.y);
        if (this.grid.get(c.x, c.y)?.room === room) built++;
      }
    } finally {
      this.lastPaint = null;
      this.saveHold = false;
    }
    if (built > 0) {
      const w = this.grid.tileToWorld(start.x, start.y);
      this.floatWorld(w.x, w.z, `−${built * cost}g`, '#ffd24a');
      this.saveNow();
    }
    const skipped = cells.length - built;
    const summary = `${ROOM_NAMES[room]} ×${built} · ${built * cost}g spent`;
    this.hud.sayNow(skipped ? `${summary} · ${skipped} skipped` : summary);
  }

  private cancelPlacement(): void {
    if (!this.placeStart && !this.placeEnd) return;
    this.placeStart = null;
    this.placeEnd = null;
    this.renderer.setPreview(null);
    this.hud.hidePlaceTag();
  }

  /** Dust, a thump and a ring where something was just built. */
  private onBuilt(x: number, y: number, color = 0xffd9a0): void {
    try {
      const w = this.grid.tileToWorld(x, y);
      this.renderer.spawnPuff(w.x, 0.25, w.z, color, 8);
      this.audio.play('build');
    } catch {
      /* juice never throws the sim */
    }
  }

  /* ----------------------------------------------------------------- camera */

  private rotateCamera(angle: number): void {
    if (this.possessed || !Number.isFinite(angle) || angle === 0) return;
    const cam = this.renderer.camera;
    const ox = cam.position.x - this.camTarget.x;
    const oz = cam.position.z - this.camTarget.z;
    const c = Math.cos(angle);
    const sn = Math.sin(angle);
    cam.position.x = this.camTarget.x + ox * c - oz * sn;
    cam.position.z = this.camTarget.z + ox * sn + oz * c;
    cam.lookAt(this.camTarget.x, 0, this.camTarget.z);
  }

  private cameraAction(a: CameraAction): void {
    if (this.possessed) return;
    if (a === 'home') this.focusKeepPoint('heart');
    else if (a === 'gate') {
      const { x, y } = this.escapeTile();
      this.focusTile(x, y);
    }
    else if (a === 'portal') this.focusKeepPoint('portal');
    else if (a === 'rotL') this.rotPending += Math.PI / 4;
    else if (a === 'rotR') this.rotPending -= Math.PI / 4;
    else if (a === 'zoomIn') this.zoomPending += 5;
    else if (a === 'zoomOut') this.zoomPending -= 5;
  }

  /** Glide (or jump) the view to a point, keeping the current angle and zoom. */
  private focusWorld(wx: number, wz: number, glide = true): void {
    if (this.possessed || !Number.isFinite(wx) || !Number.isFinite(wz)) return;
    if (glide) {
      this.camGoal = new THREE.Vector3(wx, 0, wz);
      this.camVel.set(0, 0, 0);
      return;
    }
    this.camGoal = null;
    const cam = this.renderer.camera;
    const dx = wx - this.camTarget.x;
    const dz = wz - this.camTarget.z;
    this.camTarget.x += dx;
    this.camTarget.z += dz;
    cam.position.x += dx;
    cam.position.z += dz;
    cam.lookAt(this.camTarget.x, 0, this.camTarget.z);
  }

  private focusTile(x: number, y: number, glide = true): void {
    if (!this.grid.inBounds(x, y)) return;
    const w = this.grid.tileToWorld(x, y);
    this.focusWorld(w.x, w.z, glide);
  }

  /** Keep the view over the map: the keeper cannot wander off into the void. */
  private clampCamera(): void {
    const limX = (this.grid.width * TILE_SIZE) / 2 - CAM_LIMIT_PAD;
    const limZ = (this.grid.height * TILE_SIZE) / 2 - CAM_LIMIT_PAD;
    const cx = THREE.MathUtils.clamp(this.camTarget.x, -limX, limX);
    const cz = THREE.MathUtils.clamp(this.camTarget.z, -limZ, limZ);
    const dx = cx - this.camTarget.x;
    const dz = cz - this.camTarget.z;
    if (dx === 0 && dz === 0) return;
    this.camTarget.x = cx;
    this.camTarget.z = cz;
    this.renderer.camera.position.x += dx;
    this.renderer.camera.position.z += dz;
    this.camVel.set(0, 0, 0);
  }

  /** Top-bar counters: each click jumps to the next Scrabbler or minion. */
  private cycleCreature(which: 'workers' | 'minions'): void {
    const list = this.creatures.filter(
      (c) => c.alive && !c.isHero && !c.isPrisoner && (which === 'workers' ? c.isWorker : !c.isWorker)
    );
    if (!list.length) {
      this.deny(which === 'workers' ? 'No Scrabblers left — forge one (Q).' : 'No minions yet. Claim the Portal and give them beds.');
      return;
    }
    const i = this.cycleIdx[which] % list.length;
    this.cycleIdx[which] = i + 1;
    const c = list[i];
    this.selectCreature(c);
    this.focusWorld(c.wx, c.wz);
    this.audio.play('click');
  }

  /* -------------------------------------------------------------------- HUD */

  /** What a tile is, in words: used by the hover line and by the inspector. */
  private describeTile(x: number, y: number): {
    title: string;
    icon: string;
    facts: Array<[string, string]>;
    note: string;
    sellable: boolean;
  } | null {
    const tile = this.grid.get(x, y);
    if (!tile) return null;
    const facts: Array<[string, string]> = [];
    let note = '';
    let icon = 'dig';
    let sellable = false;
    let title: string;
    if (!tile.explored && tile.kind !== TileKind.Rock && !isDiggableKind(tile.kind)) {
      return { title: 'Unexplored', icon: 'sight', facts, note: 'Dig toward it, or cast Sight of Evil to peel back the dark.', sellable: false };
    }
    switch (tile.kind) {
      case TileKind.Gem:
        title = 'Gem seam';
        note = 'Never runs dry. Dig it for a steady trickle of gold.';
        icon = 'gold';
        break;
      case TileKind.Gold:
        title = 'Gold seam';
        if (tile.goldAmount > 0) facts.push(['Gold', String(Math.floor(tile.goldAmount))]);
        icon = 'gold';
        break;
      case TileKind.Earth:
        title = tile.fortified ? 'Fortified wall' : 'Earth';
        icon = tile.fortified ? 'fortify' : 'dig';
        if (tile.fortified) note = 'Heroes cannot tunnel through. Cave-In or Dig will bring it down.';
        break;
      case TileKind.Wall:
        title = 'Fortified wall';
        icon = 'fortify';
        break;
      case TileKind.Rock:
        title = 'Bedrock';
        note = 'Nothing digs through this.';
        break;
      case TileKind.Lava:
        title = 'Lava';
        note = 'Burns whatever wades in. Bridge it.';
        icon = 'bridgeStone';
        break;
      case TileKind.Water:
        title = 'Water';
        note = 'Too deep to cross without a bridge.';
        icon = 'bridgeWood';
        break;
      case TileKind.BridgeWood:
        title = 'Wood bridge';
        icon = 'bridgeWood';
        break;
      case TileKind.BridgeStone:
        title = 'Stone bridge';
        icon = 'bridgeStone';
        break;
      case TileKind.HeroGate:
        title = 'Hero Gate';
        const distance = Math.abs(x - this.grid.heartPos.x) + Math.abs(y - this.grid.heartPos.y);
        facts.push(['Heart distance', distance + ' tiles']);
        const raid = this.raidPlan();
        const archers = raid.party.filter(k => k === CreatureKind.HeroArcher).length;
        const knights = raid.party.length - archers;
        if (this.heroWaveSpawned) {
          const active = this.activeRaiders();
          facts.push(['Invaders', String(active.length)], ['Gold at risk', Math.floor(active.reduce((n,h) => n+h.goldCarried,0)) + 'g']);
          note = 'Tap the raid bar to cycle through invaders. Gold carriers come first.';
        } else {
          facts.push(['Raid ' + raid.number, raid.pattern.label],
            ['Main party', knights + (knights === 1 ? ' knight' : ' knights') + ' · ' + archers + (archers === 1 ? ' archer' : ' archers')]);
          if (raid.flank) facts.push(['Flank', '1 extra knight']);
          if (raid.number === WIN_WAVES) facts.push(['Leader', 'Sir Brightbane']);
          const opening = this.openingStep();
          if (!opening) facts.push(['Arrival', this.formatWaveClock()]);
          note = opening?.line ?? (this.heroWaveTimer > 10 ? 'Call early to shorten the wait to 10 seconds.' : 'The raiders are approaching.');
        }
        icon = 'hero';
        break;
      case TileKind.Heart:
        title = 'Dungeon Heart';
        facts.push(['Health', `${Math.ceil(this.heartHp)}/${HEART_MAX_HP}`]);
        if (this.templeWardActive()) facts.push(['Ward', 'Temple prayer']);
        facts.push(['Open doors', String(this.openDoors().length)]);
        note = 'Seal vacant doors, or ward up to three nearby closed doors for 25 mana each. Nearest first.';
        icon = 'heart';
        break;
      case TileKind.Dirt:
        title = 'Dug floor';
        note = 'Unclaimed. Tag it with Claim to make it yours.';
        icon = 'claim';
        break;
      case TileKind.Claimed:
        title = tile.room !== RoomType.None ? ROOM_NAMES[tile.room] ?? 'Room' : 'Claimed floor';
        icon = tile.room !== RoomType.None ? ROOM_ICONS[tile.room] ?? 'build' : 'claim';
        break;
      default:
        title = TileKind[tile.kind] ?? 'Tile';
    }
    if (tile.digProgress > 0 && isDiggableKind(tile.kind)) facts.push(['Dug', `${Math.floor(tile.digProgress * 100)}%`]);

    const room = tile.room;
    if (room !== RoomType.None) {
      if (tile.kind !== TileKind.Claimed) {
        title = `${ROOM_NAMES[room]} (unclaimed)`;
        icon = ROOM_ICONS[room] ?? icon;
      }
      const tid = ROOM_TOOL_IDS[room];
      if (tid) note = toolDef(tid)?.desc ?? note;
      sellable = room !== RoomType.Portal;
      const tiles = this.grid.countRoom(room);
      if (room !== RoomType.Portal) facts.push(['Tiles', String(tiles)]);
      if (room === RoomType.Lair || room === RoomType.Hatchery || room === RoomType.Library) {
        const sz = room === RoomType.Hatchery ? this.grid.largestContiguousRoom(room) : this.grid.roomTiles(tile).size;
        const bonus = roomSizeEfficiencyBonus(sz);
        if (bonus > 0) facts.push(['Size bonus', `+${Math.round(bonus * 100)}%`]);
      }
      if (room === RoomType.Treasury) facts.push(['Vault', `${Math.floor(this.gold)}/${this.vaultCap()}`]);
      if (room === RoomType.Lair) facts.push(['Beds taken', `${this.countOccupiedBeds()}/${tiles}`]);
      if (room === RoomType.Hatchery) facts.push(['Food', `${Math.floor(this.hatcheryFood)}/${this.foodCapacity(tiles)}`]);
      if (room === RoomType.Lair) note = 'Sleeping minions heal 18 HP/s below half health, then 12 HP/s. Size bonuses apply.';
      if (room === RoomType.Training || room === RoomType.CombatPit) {
        note = room === RoomType.Training
          ? 'Drop two trainees on adjacent tiles for 20% faster training. Combat interrupts drills.'
          : 'Drop a minion here to train for one level. Combat interrupts training.';
        if (room === RoomType.Training) facts.push(['Per adjacent trainee', '+20% · up to 40%']);
        facts.push(['Training', room === RoomType.Training ? 'Levels 1–4' : 'Levels 4–10'], ['Cost', TRAINING_GOLD_PER_SEC + 'g per second']);
      }
      if (room === RoomType.Workshop) {
        facts.push(['Adjacent crafters', '+25% speed']);
        facts.push(['Kits', `door ${this.doorKits} · sentry ${this.sentryKits} · spike ${this.spikeKits}`],
          ['Priority', this.kitPriority === 'auto' ? 'Rotate' : this.kitPriority],
          ['Next worker kit', this.nextCraft(false) ?? 'Full'],
          ['Next smith kit', this.nextCraft(true) ?? 'Full']);
        note = 'Change priority for all Workshops. Full stock is skipped. Only Forgebrutes can craft spikes.';
      }
      if (room === RoomType.Library) {
        if (this.researchRank < RESEARCH_CAP) {
          facts.push(['Next rank', Math.floor(this.researchProgress) + '%']);
          if (this.studySeconds > 0) facts.push(['Scholarship', '+50% · ' + Math.ceil(this.studySeconds) + 's']);
        }
        facts.push([
          'Research',
          `rank ${this.researchRank}${this.researchRank >= RESEARCH_CAP ? ' · grave rite' : this.researchRank >= 3 ? ' · spells −20%' : ''}`,
        ]);
      }
      if (room === RoomType.Prison) {
        const held = this.creatures.filter((c) => c.alive && c.isPrisoner);
        facts.push(['Prisoners', String(held.length)]);
        const owing = held.reduce((sum, c) => sum + Math.max(0, this.ransomCap(c) - c.ransomPaid), 0);
        if (owing > 0) facts.push(['Ransom left', `${owing}g`]);
      }
      if (room === RoomType.Torture) {
        const breaking = this.creatures.filter(
          (c) => c.alive && c.isPrisoner && !c.confessed && this.grid.get(c.x, c.y)?.room === RoomType.Torture
        ).length;
        if (breaking > 0) facts.push(['Breaking', String(breaking)]);
      }
      if (room === RoomType.Casino) facts.push(['Stake', `${WAGER_STAKE}g`], ['All tables', this.wagersClosed ? 'Closed' : 'Open']);
      if (room === RoomType.Graveyard) {
        facts.push(['Corpses', String(this.corpses.length)]);
        facts.push(['Leeches', tiles >= GRAVEYARD_LEECH_TILES ? 'drinks heroes' : `${GRAVEYARD_LEECH_TILES - tiles} more tiles`]);
      }
      if (room === RoomType.Temple) {
        facts.push(['Heart', Math.ceil(this.heartHp) + '/' + HEART_MAX_HP], ['Praying', String(this.roomStaff(RoomType.Temple, JobType.Pray).length)]);
        facts.push(['Mana vault', `+${tiles * TEMPLE_MANA_PER_TILE}`]);
        if (this.templeWardActive()) facts.push(['Heart ward', 'active']);
      }
      if (room === RoomType.CombatPit) {
        const pitters = this.creatures.filter(
          (c) => c.alive && !c.isHero && c.job === JobType.Train && this.grid.get(c.x, c.y)?.room === RoomType.CombatPit
        ).length;
        facts.push(['Sparring', String(pitters)]);
      }
      if (room === RoomType.Portal) {
        const claimed = tile.kind === TileKind.Claimed;
        facts.push(['Minions', claimed ? `${this.attractedCount()}/${this.portalCap()}` : 'unclaimed']);
        note = claimed
          ? 'Creatures arrive here when the keep offers what they want. See Creatures → Who will come.'
          : 'Claim every Portal tile and creatures will start to arrive.';
      }
    }
    const key = this.doorKey(x, y);
    if (tile.door !== DoorState.None) {
      if (!room) { title = 'Reinforced door'; icon = 'door'; }
      facts.push(['Integrity', this.doorIntegrity(x,y) + ' / ' + DOOR_HP_CAP]);
      if (this.wards.has(key)) facts.push(['Ward', 'Armed · one bash']);
      if (!room) note = 'Above 100 integrity, bashes deal 25% less damage. Wards block one bash, stun for 1.5s, slow for 4s and slow nearby raiders for 2s.';
    }
    if (tile.door === DoorState.Closed) {
      facts.push(['Door', 'Closed']);
      sellable = true;
    }
    if (tile.door === DoorState.Open) {
      facts.push(['Door', this.swungDoors.has(key) ? 'Closing' : 'Latched open']);
      sellable = true;
    }
    if (tile.trap === TrapType.Sentry) {
      if (!room && !tile.door) { title = 'Sentry'; icon = 'sentry'; }
      facts.push(['Sentry', this.boltDamage() + ' damage · one shot']);
      if (this.chargedTraps.has(key)) facts.push(['Shrapnel', 'Armed']);
      note = 'Fire within 3 tiles, prioritizing stolen gold, then distance. Champions take +' + CHAMPION_BONUS +
        ' damage. Shrapnel hits adjacent enemies for ' + FRAGMENT_DAMAGE + ' and stuns for 0.8s.';
      sellable = true;
    }
    if (tile.trap === TrapType.Spike) {
      if (!room && !tile.door) { title = 'Spike plate'; icon = 'spike'; }
      facts.push(['Strike', (18 + this.researchRank * 3) + ' damage'],
        ['Reset', this.spikeDelay().toFixed(1) + 's']);
      if (this.chargedTraps.has(key)) facts.push(['Snare', 'Armed']);
      note = 'Champions take 12 extra damage. Snare slows the target for 4s and adjacent raiders for 2s. Reset skips rearming time.';
      const remaining = (this.spikeReady.get(key) ?? 0) - this.time;
      facts.push(['Spikes', remaining > 0 ? 'Rearming · ' + Math.ceil(remaining) + 's' : 'Ready']);
      sellable = true;
    }
    if (tile.rally) {
      facts.push(['Banner', this.spellRally ? 'Call to Arms' : 'Rally flag']);
      if (!tile.door && !tile.trap && !room) {
        title = 'Rally flag';
        icon = 'rally';
        note = 'The horn clears stun and slow within 3 tiles and gives each cleansed ally 10 morale.';
      }
      facts.push(['Horn', this.hornTargets(tile).length + ' to cleanse']);
      if (!this.spellRally) sellable = true;
    }
    return { title, icon, facts, note, sellable };
  }

  /** Describe a room or fixture tile in the inspector. Plain floor and earth have nothing to say. */
  private showTileInspector(x: number, y: number): boolean {
    const tile = this.grid.get(x, y);
    const d = this.describeTile(x, y);
    if (!tile || !d) return false;
    const interesting =
      tile.room !== RoomType.None ||
      tile.kind === TileKind.Heart ||
      tile.kind === TileKind.HeroGate ||
      tile.kind === TileKind.Gold ||
      tile.kind === TileKind.Gem ||
      tile.door !== DoorState.None ||
      tile.trap !== TrapType.None ||
      tile.rally;
    if (!interesting || !tile.explored) return false;
    const actions: InspectorAction[] = [{ id: 'focus', label: 'Find', icon: 'focus' }];
    if (tile.door !== DoorState.None) {
      const blocked = tile.door === DoorState.Open && this.doorOccupied(tile);
      actions.push({ id: 'door', label: blocked ? 'Occupied' : tile.door === DoorState.Closed ? 'Open' : 'Close',
        icon: 'door', disabled: blocked });
      if (tile.door === DoorState.Closed) {
        actions.push({
          id: 'brace',
          label: this.braceCost(x,y) ? `Brace ${this.braceCost(x,y)}g` : 'Fully braced',
          icon: 'fortify',
          disabled: this.gold < this.braceCost(x,y) || this.doorIntegrity(x, y) >= DOOR_HP_CAP,
        });
      }
    }
    const key = this.doorKey(x,y);
    if (tile.door === DoorState.Closed && !this.wards.has(key)) {
      actions.push({ id: 'ward', label: `Ward ${WARD_MANA} mana`, icon: 'guard', disabled: this.mana < WARD_MANA });
    }
    if (tile.door === DoorState.Closed && this.doorIntegrity(x,y) < DOOR_HP_CAP) {
      actions.push({ id: 'refit', label: 'Refit · 1 kit', icon: 'door', disabled: !this.doorKits });
    }
    if (tile.trap === TrapType.Sentry) {
      const target = this.sentryTarget(tile);
      actions.push({ id: 'fire', label: target ? 'Fire · ' + this.boltDamage(target) + ' dmg' : 'No target',
        icon: 'sentry', disabled: !target, title: 'Fire within 3 tiles. Prioritize stolen gold, then distance.' });
    }
    if (tile.trap === TrapType.Spike && (this.spikeReady.get(key) ?? 0) > this.time) {
      actions.push({ id: 'reset', label: `Reset · ${RESET_MANA} mana`, icon: 'spike', disabled: this.mana < RESET_MANA });
    }
    if (tile.trap === TrapType.Sentry && !this.chargedTraps.has(key)) {
      actions.push({ id: 'shrapnel', label: 'Shrapnel · 1 kit', icon: 'sentry', disabled: !this.sentryKits, title: 'Spend one Sentry kit' });
    }
    if (tile.trap === TrapType.Spike && !this.chargedTraps.has(key)) {
      actions.push({ id: 'snare', label: `Snare ${SNARE_MANA} mana`, icon: 'spike', disabled: this.mana < SNARE_MANA });
    }
    if (tile.kind === TileKind.Heart) {
      const n = this.wardTargets(tile).length;
      actions.push({ id: 'ward-line', label: n ? `Ward ×${n} · ${n*WARD_MANA} mana` : 'Ward line',
        icon: 'guard', disabled: !n });
      actions.push({ id: 'seal', label: 'Seal doors', icon: 'door', disabled: !this.openDoors().length });
    }
    if (tile.room === RoomType.Workshop && tile.kind === TileKind.Claimed) {
      actions.push({ id: 'priority', label: 'Change priority', icon: 'workshop' });
    }
    if (tile.kind === TileKind.HeroGate && !this.gameOver) {
      actions.push({id:'gate-defense',label:'Defenses',icon:'guard'});
      if (this.heroWaveSpawned) actions.push({ id: 'invader', label: 'Find raider', icon: 'hero' });
      else if (this.firstInvasionReady() || this.wavesCleared > 0) {
        actions.push({ id: 'early', label: this.raidConfirmUntil > performance.now() ? 'Confirm 10s' : 'Call early',
          icon: 'wave', disabled: this.heroWaveTimer <= 10 });
      }
    }
    if (tile.rally) {
      actions.push({ id: 'horn', label: `Horn · ${HORN_MANA} mana`, icon: 'rally',
        disabled: this.mana < HORN_MANA || !this.hornTargets(tile).length });
      actions.push({ id: 'lower', label: 'Lower flag', icon: 'rally' });
    }
    const order = this.roomOrder(x, y);
    if (order) {
      const support = this.supportOrder(x,y);
      if (support) {
        actions.unshift({...order.action, preview:order.note}, {...support.action, preview:support.note});
        d.note = '';
      } else {
        actions.push(order.action);
        d.note = order.note;
      }
    }
    if (d.sellable) {
      const sale = this.salePlan(tile);
      actions.push({ id: 'sell', label: sale.allowed ? 'Sell · ' + sale.amount + 'g' : 'Vault full',
        icon: 'sell', disabled: !sale.allowed, title: sale.hint });
      if (!sale.allowed) d.note = sale.hint;
    }
    this.hud.showInspector({
      kind: d.title,
      roomNav: tile.kind === TileKind.Claimed && !!tile.room && !this.gameOver,
      job: tile.kind === TileKind.Heart ? 'The keep itself' : tile.room !== RoomType.None ? 'Room' : 'Fixture',
      hp: 0,
      maxHp: 1,
      hunger: 0,
      tired: 0,
      mood: 0,
      efficiency: 1,
      noBars: true,
      icon: d.icon,
      tone: 'room',
      facts: d.facts,
      note: d.note,
      actions,
    });
    return true;
  }

  private inspectTileAt(x: number, y: number): void {
    this.inspectedHero = null;
    this.inspectedTile = { x, y };
    if (!this.showTileInspector(x, y)) {
      this.inspectedTile = null;
      this.hud.hideInspector();
    } else {
      this.audio.play('click');
    }
  }

  /** All orders use keep-wide staffing, including remote wings of the same room type. */
  private roomStaff(room: RoomType, job: JobType): Creature[] {
    return this.creatures.filter(c => c.alive && !c.isHero && !c.isPrisoner && !c.knockedOut &&
      !c.held && c !== this.possessed && c.stunTimer <= 0 && c.job === job && !this.unpaidDuty(c) &&
      c.jobTarget?.x === c.x && c.jobTarget.y === c.y && this.grid.get(c.x,c.y)?.room === room &&
      this.grid.get(c.x,c.y)?.kind === TileKind.Claimed);
  }

  /** Recompute the quote on click. Room ownership, targets and available funds can change mid-tap. */
  private roomOrder(x: number, y: number): { action: InspectorAction; note: string; run: () => string } | undefined {
    const tile = this.grid.get(x,y);
    if (!tile?.explored || tile.kind !== TileKind.Claimed || this.gameOver) return;
    const icon = ROOM_ICONS[tile.room];
    switch (tile.room) {
      case RoomType.Lair: {
        const patient = this.roomStaff(tile.room, JobType.Sleep)
          .filter(c => c.hp < c.maxHp && this.bedOwners.get(this.doorKey(c.x,c.y)) === c.id)
          .sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp)[0];
        const heal = patient ? Math.min(30, patient.maxHp-patient.hp, 2*Math.floor(this.mana)) : 0;
        const cost = Math.ceil(heal / 2);
        return {
          action: { id:'triage', icon, label: !patient ? 'Triage · No injuries' : !cost ? 'Triage · Need 1 mana' : `Triage · ${cost} mana`,
            disabled: !patient || !cost },
          note: heal ? `+${Math.ceil(heal)} HP for ${KIND_NAMES[patient.kind]} · lowest health first.` :
            'Heal an injured sleeper up to 30 HP at 2 HP per mana.',
          run: () => {
            this.mana -= cost;
            patient.hp += heal;
            this.renderer.spawnCareSparks(patient.wx,patient.wz,'heal',true);
            return 'Triage · +' + Math.ceil(heal) + ' HP';
          }
        };
      }
      case RoomType.Training: {
        const student = this.roomStaff(tile.room, JobType.Train)
          .filter(c => c.level < 4 && c.trainingProgress <= 6)
          .sort((a,b) => a.trainingProgress - b.trainingProgress)[0];
        const points = Math.min(2,Math.floor(this.hatcheryFood));
        return {
          action: { id:'drill', icon, label: !student ? 'Drill · No trainee' : !points ? 'Drill · Need 1 food' : `Drill · ${points} food`,
            disabled: !student || !points },
          note: student && points ? `+${points} progress for ${KIND_NAMES[student.kind]} · currently ${student.trainingProgress.toFixed(1)}/8.` :
            'Train a minion below level 4 with at least 2 points left. One food per point.',
          run: () => {
            this.hatcheryFood -= points;
            student.trainingProgress += points;
            this.floatWorld(student.wx, student.wz, '+' + points + ' DRILL', '#ffd880');
            return 'Drill · +' + points + ' progress';
          }
        };
      }
      case RoomType.Guard: {
        const watch = this.roomStaff(tile.room, JobType.Guard).filter(c => c.bulwarkFor <= 0);
        const cost = this.mana >= 18 ? 18 : 9;
        return {
          action: { id:'shieldwall', icon, label: !watch.length ? 'Shield wall · No eligible guard' :
            this.mana < cost ? 'Shield wall · Need 9 mana' : `Shield wall · ${cost} mana`,
            disabled: !watch.length || this.mana < cost },
          note: watch.length ? `−40% damage taken by ${watch.length} posted guard${watch.length===1?'':'s'} for ${cost/3}s.` :
            'Requires a guard on duty without an active shield.',
          run: () => {
            this.mana -= cost;
            for (const guard of watch) {
              guard.bulwarkFor = cost/3;
              this.renderer.spawnFx(new THREE.Vector3(guard.wx,0.7,guard.wz),0x61d8ff,0.52);
            }
            return 'Shield wall · ' + watch.length + ' protected';
          }
        };
      }
      case RoomType.Workshop: {
        const staff = this.roomStaff(tile.room, JobType.Craft);
        const smith = staff.some(c => c.kind === CreatureKind.Forgebrute);
        const kit = staff.length && this.nextCraft(smith);
        const team = staff.some(c => c.kind === CreatureKind.Forgebrute && staff.some(o =>
          o !== c && Math.abs(c.x-o.x) + Math.abs(c.y-o.y) === 1));
        const cost = team ? 18 : 24;
        return {
          action: { id:'commission', icon, label: !staff.length ? 'No active crafter' :
            kit ? `Forge ${kit} · ${cost} mana` : 'Kit storage full', disabled: !kit || this.mana < cost },
          note: team ? 'Instant kit. An adjacent helper saves the Forgebrute 6 mana.' :
            'Instant kit. Pair a Forgebrute with an adjacent crafter to save 6 mana.',
          run: () => {
            const made = this.finishCraft(smith);
            if (!made) return 'No kit space.';
            this.mana -= cost;
            return 'Commission complete · +1 ' + made + ' kit';
          }
        };
      }
      case RoomType.Graveyard: {
        let corpse: Game['corpses'][number] | undefined;
        let longest = -Infinity;
        for (const remains of this.corpses) {
          const wait = (8 - remains.timer) / this.revivalRate(remains.x,remains.y);
          if (wait > longest) { corpse = remains; longest = wait; }
        }
        const cost = longest <= 4 ? 12 : 22;
        return {
          action: { id:'awaken', icon, label: corpse ? `Awaken · ${cost} mana` : 'Awaken · No remains',
            disabled: !corpse || this.mana < cost },
          note: corpse ? `Skip the longest wait (${Math.ceil(longest)}s). Costs 12 mana at 4s or less.` :
            'Raise one ally immediately when remains are available.',
          run: () => {
            if (!corpse) return 'No remains.';
            this.corpses.splice(this.corpses.indexOf(corpse),1);
            this.mana -= cost;
            this.raiseFromYard(corpse.x,corpse.y,corpse.fromHero);
            return 'Graveyard · one ally raised';
          }
        };
      }
      case RoomType.Hatchery: {
        const hungry = this.creatures.filter(c => c.alive && !c.isWorker && !c.isHero && !c.isPrisoner &&
          !c.knockedOut && !c.held && c.hunger >= 35).sort((a,b) => b.hunger - a.hunger || a.hp/a.maxHp - b.hp/b.maxHp);
        const guests = hungry.slice(0, Math.min(3, Math.floor(this.hatcheryFood / 2)));
        const cost = guests.length * 2;
        return {
          action: { id: 'banquet', icon, label: cost ? 'Feast · ' + cost + ' food' : hungry.length ? 'Feast · Need 2 food' : 'Feast · All fed', disabled: !cost },
          note: guests.length ? `Feed ${guests.length} · −35 hunger, +8 mood and up to 10 HP each.` : 'Feed up to 3 with 35+ hunger. Wounded first on ties.',
          run: () => {
            this.hatcheryFood -= cost;
            for (const guest of guests) {
              guest.hunger -= 35;
              if (guest.job === JobType.Eat && guest.hunger < 5) {
                guest.job = JobType.Idle;
                guest.jobTarget = null;
                guest.eatAnnounced = false;
                guest.setPath(null);
              }
              guest.hp = Math.min(guest.maxHp, guest.hp + 10);
              this.safeMood(guest, guest.mood + 8);
              this.renderer.spawnCareSparks(guest.wx, guest.wz, 'feast', true);
            }
            return 'Meals served · ' + guests.length;
          }
        };
      }
      case RoomType.Casino:
        return {
          action: { id: 'tables', icon, label: this.wagersClosed ? 'Open tables' : 'Close tables' },
          note: this.wagersClosed ? 'Allow bets of ' + WAGER_STAKE + 'g per spin.' : 'Stop all stakes and release gamblers, including those on the way.',
          run: () => {
            this.wagersClosed = !this.wagersClosed;
            if (this.wagersClosed) {
              for (const c of this.creatures) {
                if (!c.alive || c.isHero || c.isPrisoner || c.job !== JobType.Gamble) continue;
                c.workTimer = 0;
                c.job = JobType.Idle;
                c.jobTarget = null;
                c.setPath(null);
              }
            }
            return this.wagersClosed ? 'All betting suspended.' : 'Wagerdens open.';
          }
        };
      case RoomType.Library: {
        const done = this.researchRank >= RESEARCH_CAP;
        const cost = this.mana >= 30 ? 30 : 15;
        const seconds = cost === 30 ? 20 : 10;
        return {
          action: { id: 'study', icon, label: done ? 'Study · Complete' : this.studySeconds > 0 ?
            `Study · ${Math.ceil(this.studySeconds)}s left` : `Study · ${cost} mana`,
            disabled: done || this.studySeconds > 0 || this.mana < cost },
          note: done ? 'All research complete.' : this.studySeconds > 0 ? 'Research +50%. Pauses when no one is studying.' :
            `Research +50% for ${seconds}s of active study. Pauses without a scholar.`,
          run: () => {
            this.mana -= cost;
            this.studySeconds = seconds;
            return `Study boosted for ${seconds} seconds.`;
          }
        };
      }
      case RoomType.Temple: {
        const prayer = this.roomStaff(RoomType.Temple, JobType.Pray).length > 0;
        const rate = prayer ? .8 : 1;
        const repair = Math.min(40, HEART_MAX_HP - this.heartHp, Math.floor(Math.floor(this.mana)/rate));
        const cost = Math.ceil(repair * rate);
        return {
          action: { id: 'mend', icon, label: cost ? 'Mend · ' + cost + ' mana' : this.heartHp >= HEART_MAX_HP ? 'Mend · Full health' : 'Mend · Need 1 mana',
            disabled: !cost || this.heartHp <= 0 || this.mana < cost },
          note: (repair ? `+${Math.ceil(repair)} Heart HP. ` : 'Restore up to 40 Heart HP. ') + (prayer ? 'Prayer saves 20%, rounded up.' : 'Prayer cuts cost by 20%.'),
          run: () => {
            this.heartHp += repair;
            this.mana -= cost;
            this.renderer.setHeartHealth(this.heartHp / HEART_MAX_HP);
            return 'Dungeon Heart restored · +' + Math.ceil(repair) + ' HP';
          }
        };
      }
      case RoomType.Treasury: {
        const available = Math.floor(this.spareGold());
        const space = Math.floor(this.maxMana() - this.mana);
        const amount = Math.min(25,space,Math.floor(available/3));
        const cost = 3 * amount;
        return {
          action: { id: 'exchange', icon, label: amount > 0 ? '+' + amount + ' mana · ' + cost + 'g' : space < 1 ? 'Mana full' : 'Exchange · Need 3g',
            disabled: amount <= 0 },
          note: 'Buy up to 25 mana at 3 gold each. ' + available + 'g available' + (this.reserveWages ? ' after wages.' : '.'),
          run: () => {
            this.gold -= cost;
            this.mana += amount;
            return 'Treasury exchange · +' + amount + ' mana';
          }
        };
      }
    }
  }

  private finishResearchRank(c: Creature): void {
    if (this.researchProgress >= 100) {
      this.researchRank = Math.min(RESEARCH_CAP, this.researchRank + 1);
      this.researchProgress = this.researchRank === RESEARCH_CAP ? 0 : this.researchProgress - 100;
      if (this.researchRank === RESEARCH_CAP) this.studySeconds = 0;
      if (this.researchRank >= 1 && !this.healUnlocked) {
        this.healUnlocked = true;
        this.hud.sayNow(MENTOR_LINES.researchHeal);
      } else if (this.researchRank === 2) {
        this.hud.sayNow(MENTOR_LINES.tempered);
      } else if (this.researchRank === 3) {
        this.hud.sayNow(MENTOR_LINES.scholarship);
      } else if (this.researchRank >= RESEARCH_CAP) {
        this.hud.sayNow(MENTOR_LINES.graveRite);
        this.audio.play('spell');
      } else {
        this.hud.sayNow(
          MENTOR_LINES.researchDone.replace('%r', String(this.researchRank))
        );
      }
      this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.2, c.wz), 0xaa88ff, 0.8);
    }
  }

  /** An alternative use for the same room. Quotes are side-effect free. */
  private supportOrder(x: number, y: number): ReturnType<Game['roomOrder']> {
    const tile = this.grid.get(x,y);
    if (!tile?.explored || tile.kind !== TileKind.Claimed || this.gameOver) return;
    const icon = ROOM_ICONS[tile.room];
    const quote = (id: string, name: string, cost: string, blocked: string, note: string, run: () => string) => ({
      action: { id, icon, label: name + ' · ' + (blocked || cost), disabled: !!blocked }, note, run
    });
    switch (tile.room) {
      case RoomType.Treasury: {
        const available = Math.floor(this.spareGold());
        const owed = this.creatures.filter(c => c.alive && !c.isHero && !c.isWorker && !c.isPrisoner &&
          c.missedPay && CREATURE_STATS[c.kind].goldWage > 0).sort((a,b) => a.mood-b.mood);
        const payee = owed.find(c => CREATURE_STATS[c.kind].goldWage <= available);
        const cost = payee ? CREATURE_STATS[payee.kind].goldWage : 0;
        return quote('arrears','Back pay',cost + 'g', !owed.length ? 'All paid' : !payee ? 'Short on gold' : '',
          payee ? `Pay ${KIND_NAMES[payee.kind]} now to end sulking. Next payday stays on schedule.` :
            'Settle one missed wage from free gold. Prioritize low morale.', () => {
            if (!payee) return 'No wage due.';
            this.gold -= cost;
            payee.missedPay = false;
            payee.sulkFor = 0;
            this.safeMood(payee,payee.mood + 4);
            this.floatWorld(payee.wx,payee.wz,'PAID','#ffdd79');
            return 'Back pay · ' + KIND_NAMES[payee.kind] + ' paid';
          });
      }
      case RoomType.Library: {
        const scholar = this.roomStaff(tile.room,JobType.Research)[0];
        const points = Math.min(10,Math.floor(this.spareGold()/2),Math.ceil(100-this.researchProgress));
        return quote('scribe','Transcribe',points*2 + 'g',this.researchRank >= RESEARCH_CAP ? 'Complete' :
          !scholar ? 'Need a scholar' : points < 1 ? 'Need 2g' : '',
          scholar && this.researchRank < RESEARCH_CAP && points > 0 ?
            `Add up to ${points} research at 2g per point. Stops at the next rank.` :
            'An active scholar can buy up to 10 research at 2g per point.', () => {
            this.gold -= points*2;
            this.researchProgress = Math.min(100,this.researchProgress+points);
            this.finishResearchRank(scholar);
            return this.researchRank >= RESEARCH_CAP ? 'Research complete.' : 'Transcribed · rank ' + this.researchRank + ' · ' + Math.floor(this.researchProgress) + '%';
          });
      }
      case RoomType.Workshop: {
        const active = this.roomStaff(tile.room,JobType.Craft);
        return quote('retool','Retool','2 door kits',!active.length ? 'Need a crafter' :
          this.sentryKits >= KIT_CAP ? 'Sentries full' : this.doorKits < 2 ? 'Need 2 door kits' : '',
          'Turn two door kits into one sentry kit. Keeps current work and priority.', () => {
            this.doorKits -= 2;
            this.sentryKits++;
            this.floatWorld(active[0].wx,active[0].wz,'+1 SENTRY','#ffcc7e');
            return 'Retooled · +1 sentry kit';
          });
      }
      case RoomType.Graveyard: {
        const outside = this.corpses.filter(c => this.grid.get(c.x,c.y)?.room !== RoomType.Graveyard)
          .sort((a,b) => a.timer-b.timer);
        const group = outside.slice(0,Math.min(3,Math.floor(this.spareGold()/6)));
        return quote('procession','Procession',group.length*6 + 'g',!outside.length ? 'None outside' :
          !group.length ? 'Need 6g' : '',
          `Bring ${group.length || 'up to 3'} remains into this yard for 60% faster revival. Each costs 6g.`, () => {
            this.gold -= group.length*6;
            for (const c of group) { c.x = x; c.y = y; }
            const w = this.grid.tileToWorld(x,y);
            this.renderer.spawnFx(new THREE.Vector3(w.x,.75,w.z),0x40ffda,.95);
            return 'Procession · ' + group.length + ' brought to the yard';
          });
      }
      case RoomType.Casino: {
        const low = this.creatures.filter(c => c.alive && !c.isHero && !c.isWorker && !c.isPrisoner &&
          !c.knockedOut && !c.held && c.job !== JobType.Sleep && c.mood < 60).sort((a,b) => a.mood-b.mood);
        const guests = low.slice(0,Math.min(3,Math.floor(this.hatcheryFood)));
        return quote('social','House night',guests.length + ' food',!this.wagersClosed ? 'Close tables' :
          !low.length ? 'No low spirits' : !guests.length ? 'Need food' : '',
          'Give up to 3 awake minions below 60 mood +15 mood each for one food apiece. No stakes.', () => {
            this.hatcheryFood -= guests.length;
            for (const guest of guests) {
              this.safeMood(guest,guest.mood+15);
              this.floatWorld(guest.wx,guest.wz,'+15 MOOD','#7ceabb');
            }
            return 'House night · ' + guests.length + ' cheered';
          });
      }
      case RoomType.Lair: {
        const resting = this.roomStaff(tile.room, JobType.Sleep)
          .filter(c => c.hp >= c.maxHp * .95 && c.sleepNeed >= 40 && this.bedOwners.get(this.doorKey(c.x,c.y)) === c.id)
          .sort((a,b) => b.sleepNeed - a.sleepNeed);
        const group = resting.slice(0, Math.min(3,Math.floor(this.hatcheryFood)));
        return quote('reveille','Reveille',group.length + ' food',
          !resting.length ? 'No fit sleepers' : !group.length ? 'Need 1 food' : '',
          group.length ? 'Fully rest and wake ' + group.length + ' with 6s of speed. Beds stay assigned.' :
            'Wake up to 3 sleepers at 95% HP or better and 40+ fatigue. One food each.', () => {
            this.hatcheryFood -= group.length;
            for (const c of group) {
              c.sleepNeed = 0;
              c.job = JobType.Idle;
              c.jobTarget = null;
              c.setPath(null);
              c.speedBuff = Math.max(6,c.speedBuff);
              this.floatWorld(c.wx,c.wz,'RISE','#ffe493');
            }
            return 'Reveille · ' + group.length + ' rested';
          });
      }
      case RoomType.Hatchery: {
        const space = Math.floor(this.foodCapacity() - this.hatcheryFood);
        const amount = Math.min(4,space,Math.floor(this.spareGold()/8));
        return quote('provisions','Provisions',amount*8 + 'g',
          space < 1 ? 'Storage full' : amount < 1 ? 'Need 8g' : '',
          (amount > 0 ? '+' + amount + ' food' : 'Buy up to 4 food') + ' at 8g each. Reserved wages stay safe.', () => {
            this.gold -= amount*8;
            this.hatcheryFood += amount;
            return 'Provisions · +' + amount + ' food';
          });
      }
      case RoomType.Training: {
        const group = this.roomStaff(tile.room, JobType.Train).filter(c => c.bloodedFor <= 0)
          .sort((a,b) => b.trainingProgress - a.trainingProgress).slice(0,3);
        return quote('warpaint','War paint','12 mana',
          !group.length ? 'No eligible trainee' : this.mana < 12 ? 'Need 12 mana' : '',
          '+20% damage for 15s on ' + (group.length === 1 ? '1 trainee.' : (group.length || 'up to 3') + ' trainees.') + ' Training continues.', () => {
            this.mana -= 12;
            for (const c of group) {
              c.bloodedFor = 15;
              this.floatWorld(c.wx,c.wz,'+20% ATK','#ff916d');
            }
            return 'War paint · ' + group.length + ' empowered';
          });
      }
      case RoomType.Guard: {
        const guards = this.roomStaff(tile.room, JobType.Guard);
        const shots: { h: Creature; d: number }[] = [];
        for (const h of this.activeRaiders()) {
          if (h.stunTimer > 0 || !this.grid.get(h.x,h.y)?.explored) continue;
          for (const c of guards) {
            if (this.withinSight(c,h,5)) shots.push({ h, d:Math.hypot(c.x-h.x,c.y-h.y) });
          }
        }
        const target = shots.sort((a,b) => b.h.goldCarried-a.h.goldCarried || a.d-b.d)[0]?.h;
        return quote('pin','Pin','1 sentry kit',!guards.length ? 'Post a guard' :
          !target ? 'No target' : this.sentryKits < 1 ? 'Need a sentry kit' : '',
          'Stun ' + (target ? KIND_NAMES[target.kind] || 'a raider' : 'a raider') + ' for 3s within 5 clear tiles. Gold carriers first.', () => {
            this.sentryKits--;
            target.stunTimer = 3;
            this.renderer.spawnFx(new THREE.Vector3(target.wx,.7,target.wz),0x68e9ff,.9);
            return 'Raider pinned · 3s';
          });
      }
      case RoomType.Temple: {
        const prayer = this.roomStaff(tile.room, JobType.Pray).length;
        const low = this.creatures.filter(c => c.alive && !c.isWorker && !c.isHero && !c.isPrisoner &&
          !c.knockedOut && !c.held && c.job !== JobType.Sleep && c.mood < 70 && c.prayerBuff <= 0)
          .sort((a,b) => a.mood-b.mood);
        const group = low.slice(0,Math.min(3,Math.floor(this.mana/5)));
        return quote('vigil','Vigil',group.length*5 + ' mana',
          !prayer ? 'Need prayer' : !low.length ? 'No low spirits' : !group.length ? 'Need 5 mana' : '',
          (group.length && prayer ? 'Bless ' + group.length + ' below 70 mood' : 'Bless up to 3 below 70 mood') +
            ' for 16s. +4 mood/s and +8% damage.', () => {
            this.mana -= group.length*5;
            for (const c of group) {
              c.prayerBuff = 16;
              this.floatWorld(c.wx,c.wz,'VIGIL','#86ffe1');
            }
            return 'Vigil · ' + group.length + ' blessed';
          });
      }
    }
  }

  private withinSight(a: Creature, b: Creature, range: number): boolean {
    return b.alive && !b.held && !b.knockedOut && !b.isPrisoner &&
      Math.hypot(a.x - b.x, a.y - b.y) <= range && this.grid.hasLineOfSight(a.x,a.y,b.x,b.y);
  }

  private finishEarthCut(t: Tile): void {
    t.kind = TileKind.Dirt;
    t.mark = MarkType.None;
    t.digProgress = 0;
    t.door = DoorState.None;
    this.dropDoor(t.x, t.y);
    t.trap = TrapType.None;
    this.clearTrap(t.x,t.y);
    t.rally = false;
    t.room = RoomType.None;
    this.noteFogChange(this.grid.revealAround(t.x, t.y, 1));
    this.grantDigFind(t.x, t.y, false);
    this.noteFogChange(this.grid.revealFromTerritory());
    this.requestStructuralRebuild();
  }

  private visibleFixtures(c: Creature, eligible: (t: Tile) => boolean): Tile[] {
    const found: Tile[] = [];
    for (let dx=-4;dx<=4;dx++) for (let dy=-4;dy<=4;dy++) {
      if (dx*dx+dy*dy > 16) continue;
      const t = this.grid.get(c.x+dx,c.y+dy);
      if (t?.explored && t.kind === TileKind.Claimed && eligible(t) &&
          this.grid.hasLineOfSight(c.x,c.y,t.x,t.y)) found.push(t);
    }
    const distance = (t: Tile) => (t.x-c.x)**2 + (t.y-c.y)**2;
    return found.sort((a,b) => distance(a)-distance(b));
  }

  /** A preview is read-only. Recompute it on cast so a stale selection never spends resources. */
  private skillPlan(c: Creature, alternate = false): { cost: string; hpLeft?: number; hint: string; run?: () => string } {
    const skill = alternate ? TACTICS[c.kind] : SKILLS[c.kind];
    if (!skill) return {cost:'', hint:'No skill'};
    const here = this.grid.get(c.x,c.y);
    const library = here?.room === RoomType.Library && here.kind === TileKind.Claimed;
    const hp = c.kind === CreatureKind.Bonewretch ? 10 : library ? 8 : 12;
    const cost = skill.mana ? skill.mana + ' mana' : hp + ' HP';
    if (!c.alive || c.isHero || c.isPrisoner || this.gameOver) return {cost,hint:'Unavailable'};
    if (c.knockedOut || c.held || c.stunTimer > 0) return {cost,hint:'Unable to act'};
    if (c.skillCooldown > 0) return {cost,hint:Math.ceil(c.skillCooldown) + 's left'};
    if (this.mana < skill.mana) return {cost,hint:'Need ' + Math.ceil(skill.mana-this.mana) + ' more mana'};
    if (!skill.mana && c.hp < hp+1) return {cost,hint:'Need ' + (hp+1) + ' HP'};
    const count = (n:number, noun:string) => n + ' ' + noun + (n === 1 ? '' : 's');
    if (alternate) {
      const allies = (range: number) => this.creatures.filter(o => !o.isHero && this.withinSight(c,o,range));
      switch (c.kind) {
        case CreatureKind.Scrabbler: {
          const face = this.grid.neighbors4(c.x,c.y).find(t => t.kind === TileKind.Earth &&
            t.mark === MarkType.Dig && t.explored && !t.fortified);
          if (!face) return {cost,hint:'Mark adjacent earth'};
          const hint = 'Earth at ' + face.x + ', ' + face.y;
          return {cost,hint,run:() => {
            const w = this.grid.tileToWorld(face.x,face.y);
            this.renderer.spawnDigDebris(w.x,w.z,0xc08040);
            this.finishEarthCut(face);
            for (const worker of this.creatures) {
              if (worker.job === JobType.Dig && worker.jobTarget?.x === face.x && worker.jobTarget.y === face.y) {
                worker.job = JobType.Idle;
                worker.jobTarget = null;
                worker.workTimer = 0;
                worker.setPath(null);
              }
            }
            return 'Quick cut · ' + hint;
          }};
        }
        case CreatureKind.Gravemage: {
          const targets = allies(4).filter(o => o.kind !== CreatureKind.Gravemage && o.skillCooldown > 0)
            .sort((a,b) => b.skillCooldown-a.skillCooldown).slice(0,3);
          if (!targets.length) return {cost,hint:'No timers to shorten'};
          const hint = count(targets.length,'timer');
          return {cost,hint,run:() => {
            for (const o of targets) {
              const gain = Math.min(6,o.skillCooldown);
              o.skillCooldown -= gain;
              this.floatWorld(o.wx,o.wz,'−' + Math.ceil(gain) + 's','#92edff');
            }
            return 'Rewind · ' + hint;
          }};
        }
        case CreatureKind.Forgebrute: {
          const traps = this.visibleFixtures(c,t => t.trap === TrapType.Spike &&
            !this.chargedTraps.has(this.doorKey(t.x,t.y))).slice(0,2);
          if (!traps.length) return {cost,hint:'No uncharged spikes'};
          const hint = count(traps.length,'trap');
          return {cost,hint,run:() => {
            for (const t of traps) {
              const key = this.doorKey(t.x,t.y);
              this.chargedTraps.add(key);
              this.spikeReady.delete(key);
              const w = this.grid.tileToWorld(t.x,t.y);
              this.renderer.spawnFx(new THREE.Vector3(w.x,.45,w.z),0xffb05d,.72);
            }
            return 'Spark chain · ' + hint;
          }};
        }
        case CreatureKind.Bonewretch: {
          if (!this.grid.countRoom(RoomType.Graveyard)) return {cost,hint:'Build a Graveyard'};
          const nearby = this.corpses.filter(o => Math.hypot(c.x-o.x,c.y-o.y) <= 4 &&
            this.grid.hasLineOfSight(c.x,c.y,o.x,o.y)).sort((a,b) => b.timer-a.timer).slice(0,2);
          if (!nearby.length) return {cost,hint:'No remains nearby'};
          const hint = count(nearby.length,'corpse');
          return {cost,hint,run:() => {
            for (const remains of nearby) {
              remains.timer += 4;
              if (remains.timer >= 8) {
                this.corpses.splice(this.corpses.indexOf(remains),1);
                this.raiseFromYard(remains.x,remains.y,remains.fromHero);
              } else {
                const w = this.grid.tileToWorld(remains.x,remains.y);
                this.renderer.spawnFx(new THREE.Vector3(w.x,.55,w.z),0x84ffd2,.7);
              }
            }
            return 'Grave call · ' + hint;
          }};
        }
        case CreatureKind.Nightleech: {
          const target = this.creatures.filter(o => o.isHero && o.goldCarried > 0 && this.withinSight(c,o,4))
            .sort((a,b) => b.goldCarried-a.goldCarried)[0];
          if (!target) return {cost,hint:'No thief nearby'};
          const gold = Math.min(25,target.goldCarried,this.vaultRoom());
          if (!gold) return {cost,hint:'Vault full'};
          return {cost,hint:'Recover ' + Number(gold.toFixed(2)) + 'g',run:() => {
            const banked = this.addGold(gold);
            target.goldCarried -= banked;
            const amount = Number(banked.toFixed(2)) + 'g';
            this.floatWorld(target.wx,target.wz,'−' + amount,'#ffd872');
            return 'Cutpurse · recovered ' + amount;
          }};
        }
        case CreatureKind.Rattlekin: {
          const tired = allies(3).filter(o => !o.isWorker && o.sleepNeed >= 40 && o.job !== JobType.Sleep)
            .sort((a,b) => b.sleepNeed - a.sleepNeed).slice(0,3);
          if (!tired.length) return {cost,hint:'No tired minions'};
          const hint = count(tired.length,'minion');
          return {cost,hint,run:() => {
            for (const o of tired) {
              o.sleepNeed -= 40;
              this.safeMood(o,o.mood+10);
              this.floatWorld(o.wx,o.wz,'−40 fatigue','#ffd678');
            }
            return skill.name + ' · ' + hint;
          }};
        }
        case CreatureKind.Ironhide:
        case CreatureKind.Emberling: {
          const bash = c.kind === CreatureKind.Ironhide;
          const distance = (o: Creature) => Math.hypot(c.x-o.x,c.y-o.y);
          const target = this.creatures.filter(o => o.isHero && this.withinSight(c,o,bash ? 1.75 : 4.5))
            .sort((a,b) => (bash ? 0 : b.goldCarried-a.goldCarried) || distance(a)-distance(b))[0];
          if (!target) return {cost,hint:'No raider in range'};
          const hint = (KIND_NAMES[target.kind] ?? target.kind) +
            (target.goldCarried > 0 ? ' · ' + Math.ceil(target.goldCarried) + 'g' : '');
          return {cost,hint,run:() => {
            if (bash) target.stunTimer = Math.max(2.5,target.stunTimer);
            this.renderer.spawnFx(new THREE.Vector3(target.wx,.85,target.wz),bash ? 0x82dfff : 0xff9426,1);
            const dealt = this.applyDamage(target,bash ? 16 : 42);
            return skill.name + ' · ' + hint + ' · ' + Math.ceil(dealt) + ' damage';
          }};
        }
        case CreatureKind.Thornwitch: {
          const target = allies(4).filter(o => o.hp < o.maxHp)
            .sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp)[0];
          if (!target) return {cost,hint:'No wounded ally'};
          const gain = Math.min(22,target.maxHp-target.hp);
          const hint = (KIND_NAMES[target.kind] ?? target.kind) + ' +' + Math.ceil(gain) + ' HP';
          return {cost,hint,run:() => {
            target.hp += gain;
            target.slowTimer = 0;
            this.renderer.spawnCareSparks(target.wx,target.wz,'heal',true);
            this.floatWorld(target.wx,target.wz,'+' + Math.ceil(gain),'#83ffb5');
            return skill.name + ' · ' + hint;
          }};
        }
        case CreatureKind.Skitterwing: {
          const targets = allies(3).filter(o => o.hasteFor < 5 || o.speedBuff < 5);
          if (!targets.length) return {cost,hint:'Already hastened'};
          const hint = count(targets.length,'defender');
          return {cost,hint,run:() => {
            for (const o of targets) {
              o.hasteFor = Math.max(5,o.hasteFor);
              o.speedBuff = Math.max(5,o.speedBuff);
              this.renderer.spawnFx(new THREE.Vector3(o.wx,.7,o.wz),0x62ffdb,.58);
            }
            return skill.name + ' · ' + hint;
          }};
        }
        default: return {cost,hint:'Unavailable'};
      }
    }
    switch (c.kind) {
      case CreatureKind.Scrabbler: {
        const haste = c.hasteFor > 0;
        const range = haste ? 10 : 7;
        const ores: Tile[] = [];
        for (let dx = -range; dx <= range; dx++) for (let dy = -range; dy <= range; dy++) {
          if (dx*dx + dy*dy > range*range) continue;
          const t = this.grid.get(c.x+dx,c.y+dy);
          if (t && !t.explored && !t.fortified && (t.kind === TileKind.Gold || t.kind === TileKind.Gem)) ores.push(t);
        }
        const distance = (t: Tile) => (t.x-c.x)**2 + (t.y-c.y)**2;
        ores.sort((a,b) => distance(a)-distance(b));
        const first = ores[0];
        if (!first) return {cost,hint:'No seam within ' + range};
        // The first reveal already includes every adjacent tile.
        const extra = haste && ores.find(t => Math.abs(t.x-first.x)>1 || Math.abs(t.y-first.y)>1);
        const seams = extra ? [first,extra] : [first];
        return {cost,hint:count(seams.length,'seam'),run:() => {
          for (const t of seams) {
            this.grid.revealAround(t.x,t.y,1);
            const w = this.grid.tileToWorld(t.x,t.y);
            this.renderer.spawnFx(new THREE.Vector3(w.x,2,w.z),0xffce59,1.2);
          }
          this.fogDirty = true;
          this.focusTile(first.x,first.y);
          return 'Prospect · ' + seams.map(t => t.x + ', ' + t.y).join(' and ');
        }};
      }
      case CreatureKind.Gravemage: {
        if (this.maxMana()-this.mana < 18) return {cost,hint:'Need 18 free mana'};
        const study = library && this.researchRank < RESEARCH_CAP ? Math.min(5,20-this.studySeconds) : 0;
        const hint = '+18 mana' + (study ? ' · +' + Math.ceil(study) + 's study' : '');
        return {cost,hint,hpLeft:c.hp-hp,run:() => {
          c.hp -= hp;
          this.mana += 18;
          this.studySeconds += study;
          this.floatWorld(c.wx,c.wz,'+18 mana','#a7d8ff');
          return 'Soul draw · ' + hint;
        }};
      }
      case CreatureKind.Forgebrute: {
        const doors = this.visibleFixtures(c,t => t.door === DoorState.Closed)
          .map(t => ({t,hp:this.doorIntegrity(t.x,t.y)})).filter(d => d.hp < DOOR_HP_CAP)
          .sort((a,b) => a.hp-b.hp).slice(0,2);
        if (!doors.length) return {cost,hint:'No door to weld'};
        let budget = 70;
        const repairs = doors.map(({t,hp}) => {
          const gain = Math.min(budget,DOOR_HP_CAP-hp);
          budget -= gain;
          return {t,hp,gain};
        }).filter(d => d.gain > 0);
        const hint = '+' + (70-budget) + ' · ' + count(repairs.length,'door');
        return {cost,hint,run:() => {
          for (const {t,hp,gain} of repairs) {
            this.doorHp.set(this.doorKey(t.x,t.y),hp+gain);
            const w = this.grid.tileToWorld(t.x,t.y);
            this.renderer.spawnFx(new THREE.Vector3(w.x,.8,w.z),0xff9a28,.7);
            this.floatWorld(w.x,w.z,'+' + gain,'#ffd572');
          }
          return 'Field weld · ' + hint;
        }};
      }
      case CreatureKind.Bonewretch: {
        const target = this.creatures.filter(o => o !== c && !o.isHero && o.hp < o.maxHp &&
          this.withinSight(c,o,3)).sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp)[0];
        if (!target) return {cost,hint:'No wounded ally'};
        const gain = Math.min(32,target.maxHp-target.hp);
        const brace = target.hp <= target.maxHp*.25 && target.bulwarkFor < 4;
        const hint = KIND_NAMES[target.kind] + ' +' + Math.ceil(gain) + (brace ? ' · Guard' : '');
        return {cost,hint,hpLeft:c.hp-hp,run:() => {
          c.hp -= hp;
          target.hp += gain;
          if (brace) target.bulwarkFor = 4;
          this.renderer.spawnCareSparks(target.wx,target.wz,'heal',true);
          this.floatWorld(target.wx,target.wz,'+' + Math.ceil(gain),'#76ffcd');
          return 'Bone graft · ' + hint;
        }};
      }
      case CreatureKind.Nightleech: {
        const distance = (o: Creature) => Math.hypot(c.x-o.x,c.y-o.y);
        const target = this.creatures.filter(o => o.isHero && this.withinSight(c,o,3))
          .sort((a,b) => distance(a)-distance(b))[0];
        if (!target) return {cost,hint:'No raider nearby'};
        const drain = Math.min(target.hp,Math.max(0,26-(target.isChampion ? target.ward : 0)));
        const recipient = drain > c.maxHp-c.hp && this.creatures.filter(o => !o.isHero && o !== c &&
          o.hp < o.maxHp && this.withinSight(c,o,3)).sort((a,b) => distance(a)-distance(b))[0];
        const share = recipient ? Math.min(recipient.maxHp-recipient.hp,drain-(c.maxHp-c.hp)) : 0;
        return {cost,hint:'Drain ' + Math.ceil(drain) + (share ? ' · Share ' + Math.ceil(share) : ''),run:() => {
          const dealt = this.applyDamage(target,26);
          const gain = Math.min(c.maxHp-c.hp,dealt);
          c.hp += gain;
          this.renderer.spawnFx(new THREE.Vector3(target.wx,.85,target.wz),0xe32a68,.8);
          if (gain) this.renderer.spawnCareSparks(c.wx,c.wz,'heal',true);
          const transfer = Math.min(share,dealt-gain);
          if (recipient && transfer > 0) {
            recipient.hp += transfer;
            this.renderer.spawnCareSparks(recipient.wx,recipient.wz,'heal',true);
          }
          return 'Blood siphon · recovered ' + Math.ceil(gain+transfer) + ' HP';
        }};
      }
      case CreatureKind.Emberling:
      case CreatureKind.Thornwitch:
      case CreatureKind.Skitterwing: {
        const slow = c.kind === CreatureKind.Thornwitch, stun = c.kind === CreatureKind.Skitterwing;
        const range = slow ? 4 : stun ? 3 : 2.5;
        const snareTime = (o: Creature) => o.goldCarried > 0 ? 8 : 5;
        const stunTime = (o: Creature) => o.kind === CreatureKind.HeroArcher ? 2.25 : 1.5;
        const enemies = this.creatures.filter(o => o.isHero && this.withinSight(c,o,range) &&
          (!slow || o.slowTimer < snareTime(o)) && (!stun || o.stunTimer < stunTime(o)));
        if (!enemies.length) return {cost,hint:'No eligible raider'};
        const hint = count(enemies.length,'raider');
        return {cost,hint,run:() => {
          for (const o of enemies) {
            this.renderer.spawnFx(new THREE.Vector3(o.wx,.7,o.wz),slow ? 0x76db4c : stun ? 0x68e9ff : 0xff7134,.75);
            if (slow) o.slowTimer = snareTime(o);
            else if (stun) o.stunTimer = stunTime(o);
            else this.applyDamage(o,o.slowTimer > 0 || o.stunTimer > 0 ? 32 : 24);
          }
          return skill.name + ' · ' + hint;
        }};
      }
      case CreatureKind.Rattlekin:
      case CreatureKind.Ironhide: {
        const guard = c.kind === CreatureKind.Ironhide;
        const allies = this.creatures.filter(o => !o.isHero && this.withinSight(c,o,3));
        const hint = count(allies.length,'defender');
        return {cost,hint,run:() => {
          for (const o of allies) {
            if (guard) {
              o.bulwarkFor = Math.max(o.bulwarkFor,o.stunTimer > 0 ? 8 : 6);
              o.stunTimer = 0;
            } else {
              if (o.slowTimer > 0) o.speedBuff = Math.max(o.speedBuff,4);
              o.warCryFor = Math.max(o.warCryFor,8);
              o.slowTimer = 0;
            }
            this.renderer.spawnFx(new THREE.Vector3(o.wx,.7,o.wz), guard ? 0x61d8ff : 0xffb845,.52);
          }
          return skill.name + ' · ' + hint;
        }};
      }
      default: return {cost,hint:'Unavailable'};
    }
  }

  private useSkill(c: Creature, alternate = false): void {
    const base = SKILLS[c.kind];
    const skill = alternate ? TACTICS[c.kind] : base;
    if (!skill || !base || this.hud.isOverlayOpen()) return;
    const plan = this.skillPlan(c,alternate);
    if (!plan.run) { this.refreshInspector(); return; }
    const message = plan.run();
    this.mana -= skill.mana;
    c.skillCooldown = base.cooldown;
    c.pulseTint('feast',1.2);
    this.audio.play('spell');
    this.hud.sayNow(message);
    this.refreshInspector();
    this.refreshRosterUi();
    this.syncSpellHud();
    this.saveNow();
  }

  private inspectorAction(id: string): void {
    try {
      const c = this.held ?? this.selected ?? this.inspectedHero;
      const t = this.inspectedTile;
      switch (id) {
        case 'next-ready': {
          if (!this.selected || this.held || this.possessed || this.gameOver) break;
          const current = this.creatures.indexOf(this.selected);
          for (let n=1;n<this.creatures.length;n++) {
            const other = this.creatures[(current+n)%this.creatures.length];
            if (other.isHero || !other.alive || other.skillCooldown > 0) continue;
            if (this.skillPlan(other).run || this.skillPlan(other,true).run) {
              this.clearSelection();
              this.focusCreatureById(other.id);
              return;
            }
          }
          this.hud.sayNow('No other ally has a ready ability.');
          break;
        }
        case 'skills-list':
          if (this.selected && !this.held && !this.possessed && !this.gameOver) {
            const id = this.selected.id;
            this.clearSelection();
            this.hud.openSkills(id);
          }
          break;
        case 'tactic':
        case 'skill':
          if (c && c === this.selected) this.useSkill(c,id === 'tactic');
          break;
        case 'directory':
        case 'room-prev':
        case 'room-next': {
          if (!t || this.gameOver || this.held || this.possessed || this.hud.isModalOpen()) break;
          const room = this.grid.get(t.x,t.y)?.room;
          if (!room) break;
          if (id === 'directory') {
            this.clearSelection();
            this.hud.returnToRooms(room);
            break;
          }
          const rooms = this.roomDirectory();
          const i = rooms.findIndex(r => r.id === room);
          if (i >= 0) this.hud.onRoomSelect?.(rooms[(i + (id === 'room-next' ? 1 : -1) + rooms.length) % rooms.length].id);
          break;
        }
        case 'arrears':
        case 'scribe':
        case 'retool':
        case 'procession':
        case 'social':
        case 'reveille':
        case 'provisions':
        case 'warpaint':
        case 'pin':
        case 'vigil':
        case 'triage':
        case 'drill':
        case 'shieldwall':
        case 'commission':
        case 'awaken':
        case 'banquet':
        case 'tables':
        case 'study':
        case 'mend':
        case 'exchange': {
          if (!t) break;
          const primary = this.roomOrder(t.x, t.y);
          const plan = primary?.action.id === id ? primary : this.supportOrder(t.x,t.y);
          if (!plan || plan.action.id !== id || plan.action.disabled) break;
          this.hud.sayNow(plan.run());
          this.audio.play('click');
          this.refreshInspector();
          this.syncSlowHud();
          this.syncMissionHud();
          this.syncSpellHud();
          this.saveNow();
          break;
        }
        case 'refit':
        case 'fire':
        case 'reset':
        case 'horn':
        case 'ward-line':
        case 'priority':
        case 'seal':
        case 'shrapnel':
        case 'snare':
        case 'ward':
          if (t) this.defenseOrder(id, t);
          break;
        case 'lower':
          if (t && this.grid.get(t.x,t.y)?.rally) this.lowerBanner();
          break;
        case 'gate-defense':
          if (t && this.grid.get(t.x,t.y)?.kind === TileKind.HeroGate) {
            this.clearSelection();
            this.hud.openDefenses();
          }
          break;
        case 'early':
          if (t && this.grid.get(t.x, t.y)?.kind === TileKind.HeroGate) this.callRaidEarly();
          break;
        case 'invader':
          this.focusRaid();
          break;
        case 'focus':
          if (c && c.alive) this.focusWorld(c.wx, c.wz);
          else if (t) this.focusTile(t.x, t.y);
          break;
        case 'pick':
          if (c && c.alive && !c.isHero && !this.held) {
            this.setTool('select');
            this.pickUp(c);
          }
          break;
        case 'drop':
          if (this.held) this.dropHeld();
          break;
        case 'slap':
          if (c && c.alive && !c.isHero) this.slap(c);
          break;
        case 'possess':
          this.castSpell('possess');
          break;
        case 'strike':
          this.castSpell('lightning');
          break;
        case 'sell':
          if (t) {
            this.lastPaint = null;
            this.sellAt(t.x, t.y);
            this.refreshInspector();
          }
          break;
        case 'door': {
          const tile = t ? this.grid.get(t.x, t.y) : null;
          if (t && tile && tile.door !== DoorState.None) {
            if (tile.door === DoorState.Open && this.doorOccupied(t)) return;
            tile.door = tile.door === DoorState.Closed ? DoorState.Open : DoorState.Closed;
            this.forgetSwung(t.x, t.y);
            this.requestStructuralRebuild();
            this.hud.say(tile.door === DoorState.Open ? MENTOR_LINES.doorOpen : MENTOR_LINES.doorClosed);
            this.audio.play('click');
            this.saveNow();
            this.refreshInspector();
          }
          break;
        }
        case 'brace':
          if (t) this.braceDoor(t.x, t.y);
          break;
        default:
          break;
      }
    } catch (err) {
      console.warn('[underkeep] inspector action failed', err);
    }
  }

  /** Re-read whatever is under a stationary pointer (the world moves even when the mouse does not). */
  private refreshHover(): void {
    if (!this.lastPointer || this.hud.isModalOpen() || this.midPan) return;
    try {
      this.updatePointerHover(this.lastPointer, this.canvas);
    } catch {
      /* hover is cosmetic */
    }
  }

  /** Price, lock, cooldown and armed glow for every spell button. */
  private syncSpellHud(): void {
    const mana = this.mana;
    this.hud.setManaBudget(Math.floor(mana), this.researchRank >= 3);
    const put = (id: SpellId, base: number, extra?: Partial<SpellState>) => {
      const cost = this.manaPrice(base);
      this.hud.setSpellState(id, { cost, affordable: mana >= cost, missing: Math.max(0, Math.ceil(cost - mana)), ...extra });
    };
    const wc = this.workerCost();
    this.hud.setSpellState('createWorker', { cost: wc, affordable: this.gold >= wc });
    let allies = 0, injured = 0, raiders = 0, reaver = false;
    for (const c of this.creatures) {
      if (!c.alive) continue;
      if (c.kind === CreatureKind.Ashreaver) reaver = true;
      if (c.isPrisoner || c.held) continue;
      if (c.isHero) {
        if (!c.knockedOut) raiders++;
      } else {
        if (!c.knockedOut && (c.hasteFor < this.hasteDuration() - 0.5 || c.slowTimer > 0)) allies++;
        if (this.needsHealing(c)) injured++;
      }
    }
    put('speed', SPEED_COST, { hint: allies ? 'Hasten ' + allies : 'No targets', locked: allies ? null : 'No allies need Haste.' });
    put('lightning', LIGHTNING_COST, { hint: raiders ? raiders + (raiders === 1 ? ' raider' : ' raiders') : 'No raiders', locked: raiders ? null : 'No active raiders.' });
    put('heal', 30, this.healUnlocked ? { hint: injured ? 'Mend ' + injured : 'All healthy', locked: injured ? null : 'All allies are healthy.' } :
      { locked: 'Staff a Library with Gravemages to unlock Heal.', hint: 'Library I' });
    // The next click cancels targeting or releases a vessel, even at zero mana.
    const aim = (id: SpellId, base: number, active: boolean, hint = 'Cancel aim') => {
      if (active) this.hud.setSpellState(id, { cost:0, affordable:true, hint });
      else put(id,base);
    };
    aim('sight', SIGHT_COST, this.sightArmed);
    aim('callToArms', CALL_TO_ARMS_COST, this.callArmed);
    aim('possess', POSSESS_COST, !!this.possessed || this.possessArmed, this.possessed ? 'Release' : 'Cancel aim');
    aim('caveIn', CAVEIN_COST, this.caveInArmed);
    const cd = this.ashreaverCd;
    put('summon', SUMMON_COST, cd > 0
      ? { cooldown: cd / SUMMON_COOLDOWN, cooldownText: Math.ceil(cd) + 's rest' }
      : reaver ? { locked: 'Only one Ashreaver can serve at a time.', hint: 'In service' }
      : this.researchRank < 1 && !this.templeSummonReady
        ? { locked: 'Research rank 1 or build three Temple tiles.', hint: 'Rank I or temple' }
        : { hint: 'Summon' });
    this.hud.setAimAction(this.sightArmed || this.revealArmed ? 'sight' : this.callArmed ? 'callToArms'
      : this.caveInArmed ? 'caveIn' : this.possessArmed ? 'possess' : null, !!this.possessed);
    this.hud.setSpellArmed('sight', this.sightArmed || this.revealArmed);
    this.hud.setSpellArmed('callToArms', this.callArmed);
    this.hud.setSpellArmed('caveIn', this.caveInArmed);
    this.hud.setSpellArmed('possess', this.possessArmed || !!this.possessed);
  }

  /** Mission checklist, build prices and the "who will come" list — a few times a second is plenty. */
  private syncSlowHud(): void {
    if (this.hud.isSpellbookOpen()) this.syncRituals();
    if (this.hud.isWatchOpen()) this.syncWatch();
    const g = this.grid;
    this.templeSummonReady = g.countRoom(RoomType.Temple) >= 3;
    const lair = g.countRoom(RoomType.Lair);
    const hatch = g.countRoom(RoomType.Hatchery);
    const workshop = g.countRoom(RoomType.Workshop);
    const claimed = g.countClaimed();
    const portal = g.hasClaimedPortal();
    const portalSeen = portal || g.tiles.some((t) => t.room === RoomType.Portal && t.explored);

    const steps = [
      { label: 'Dig to the Portal', done: portalSeen },
      { label: 'Claim the Portal', done: portal },
      { label: 'Lay a Lair', done: lair >= 2, note: lair >= 2 ? '' : `${lair}/2` },
      { label: 'Build a Hatchery', done: hatch >= 1 },
      { label: 'Claim 16 tiles', done: claimed >= 16, note: claimed >= 16 ? '' : `${claimed}/16` },
      {
        label: `Break ${WIN_WAVES} raids`,
        done: this.wavesCleared >= WIN_WAVES,
        note: `${this.wavesCleared}/${WIN_WAVES}`,
      },
    ];
    const firstOpen = steps.findIndex((st) => !st.done);
    // Offer a shortcut to a tool or camera location, never buy or place a tile here.
    const shortcuts = [
      { label: 'Dig toward Portal', icon: 'dig', tool: 'dig', portal: true },
      { label: 'Claim Portal', icon: 'claim', tool: 'claim', portal: true },
      { label: 'Choose Lair', icon: 'lair', tool: 'lair' },
      { label: 'Choose Hatchery', icon: 'hatchery', tool: 'hatchery' },
      { label: 'Claim land', icon: 'claim', tool: 'claim' },
      { label: 'Scout Hero Gate', icon: 'gate' },
    ] as const;
    this.hud.setMission({
      shortcut: this.heroWaveSpawned ? { label: 'Find raiders', icon: 'gate' } : shortcuts[firstOpen],
      steps: steps.map((st, i) => ({ ...st, active: i === firstOpen })),
      wavesCleared: this.wavesCleared,
      wavesTotal: WIN_WAVES,
      gold: this.gold,
      goldGoal: GOLD_WIN_THRESHOLD,
    });

    const hasShop = workshop > 0;
    const prices: Partial<Record<ToolMode, number>> = {
      door: hasShop ? Math.floor(DOOR_COST * 0.7) : DOOR_COST,
      sentry: hasShop ? Math.floor(SENTRY_COST * 0.7) : SENTRY_COST,
      spike: SPIKE_COST,
      rally: RALLY_COST,
      bridgeWood: BRIDGE_WOOD_COST,
      bridgeStone: BRIDGE_STONE_COST,
    };
    for (const t of BUILD_TOOLS) {
      const room = ROOM_BY_TOOL[t.id];
      if (room !== undefined) prices[t.id] = ROOM_COST[room];
    }
    this.hud.setBuildState({
      gold: this.gold,
      prices,
      wages: this.paydayDueNow(),
      kits: { door: this.doorKits, sentry: this.sentryKits, spike: this.spikeKits },
    });

    const used = this.attractedCount();
    const hasBed = used < Math.max(1,lair);
    this.hud.setAttraction(this.recruitment(lair,hatch,workshop).map(({key,here,ready}) => ({
      key, here, arrived: here > 0, ready: portal && ready, needsBed: portal && ready && !hasBed,
    })), used, this.portalCap());

    // A full vault wastes every load the Scrabblers bring home
    if (this.gold >= this.vaultCap() - 0.5 && this.time - this.vaultAlertAt > 60 && !this.gameOver && this.time > 5) {
      this.vaultAlertAt = this.time;
      this.hud.pushAlert({ kind: 'warn', icon: 'treasury', text: 'The vault is full. Build more Treasury.' });
    }
  }

  private cancelTouch(): void {
    this.activeTouches.clear();
    this.clearLongPress();
    this.touchMode = 'none';
    this.twoFingerTap = false;
    this.pinchStartDist = 0;
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private handlePrimaryAt(tx: number, ty: number, hit: THREE.Vector3, shift = false): void {
    try {
      if (this.caveInArmed) {
        this.resolveCaveIn(tx, ty);
        return;
      }
      if (this.revealArmed) {
        this.resolveReveal(tx, ty);
        return;
      }
      if (this.tool === 'select') {
        // Resolve the armed target before a tap can drop or steer a creature.
        if (this.sightArmed) {
          this.castSightAt(tx, ty);
          return;
        }
        if (this.callArmed) {
          this.musterAt(tx, ty);
          return;
        }
        if (this.possessed) {
          // While possessing: click ground to move the vessel
          this.possessMoveTo(tx, ty);
          return;
        }
        if (this.held) {
          this.dropHeldAt(tx, ty);
          return;
        }
        const c = this.creatureAt(tx, ty, hit);
        // Armed Possess spell — click a minion to enter them
        if (this.possessArmed && c && this.canPossess(c)) {
          this.possessArmed = false;
          if (this.mana < this.manaPrice(POSSESS_COST)) {
            this.deny('Not enough mana to Possess.');
            return;
          }
          this.mana -= this.manaPrice(POSSESS_COST);
          this.enterPossession(c);
          return;
        }
        if (this.possessArmed) {
          // Missed: keep the spell armed and say what it wants
          this.deny('Choose a conscious minion to possess.');
          return;
        }
        // Shift-click: toggle multi-select without Hand pick-up
        if (c && !c.isHero && shift) {
          this.toggleSelectCreature(c);
          return;
        }
        // Click knocked-out hero → Hand pick for Prison
        if (c && c.isHero && (c.knockedOut || c.isPrisoner)) {
          this.pickUp(c);
          return;
        }
        // Click hero while squad selected → attack-move toward them
        if (c && c.isHero && !c.knockedOut && !c.isPrisoner && this.selectedGroup.some((x) => x.alive && !x.isWorker)) {
          this.issueAttackMove(c.x, c.y, true);
          return;
        }
        if (c && !c.isHero) {
          this.selectCreature(c);
          this.pickUp(c);
          return;
        }
        // An invader with no squad to send — read them instead
        if (c && c.isHero) {
          this.inspectHero(c);
          return;
        }
        // Empty tile with selection → attack-move / rally attack
        if (this.selectedGroup.some((x) => x.alive && !x.held)) {
          const walk =
            this.grid.isWalkable(tx, ty, { allowHazard: true }) || this.grid.get(tx, ty)?.kind === TileKind.Heart;
          if (walk) {
            this.issueAttackMove(tx, ty, false);
            return;
          }
        }
        // Nothing to command — deselect, and describe a room or fixture if one is here
        this.clearSelection();
        this.inspectTileAt(tx, ty);
      } else {
        this.paint = true;
        this.lastPaint = null;
        this.paintStroke = null;
        this.paintToward({ x: tx, y: ty });
      }
    } catch (err) {
      console.warn('[underkeep] primary input failed', err);
    }
  }

  private handleSecondaryAt(tx: number, ty: number, worldHit?: THREE.Vector3, fromTouch = false): void {
    try {
      if (this.disarmSpells(true)) return;
      // A nearby creature inside the generous pickup radius must not steal
      // a cancellation aimed at a marked tile. A direct hit still slaps.
      const tile = this.grid.get(tx, ty);
      if (this.tool === 'select') {
        let c: Creature | null = null;
        if (this.held && !this.held.isHero) {
          c = this.held;
        } else {
          c = this.creatureAt(tx, ty, worldHit);
          if (tile?.mark && (c?.x !== tx || c.y !== ty)) {
            c = null;
          } else if ((!c || c.isHero) && this.selected && this.selected.alive && !this.selected.isHero) {
            c = this.selected;
          }
        }
        if (c && !c.isHero) {
          if (!c.held) this.selectCreature(c);
          this.slap(c);
          return;
        }
      } else if (this.held) {
        // Non-hand tools: secondary still drops held creature
        this.dropHeld();
        return;
      }
      if (this.tool === 'door') {
        const doorTile = this.grid.get(tx, ty);
        if (doorTile && doorTile.door === DoorState.Closed) {
          this.braceDoor(tx, ty);
          return;
        }
      }
      if (tile && tile.mark !== MarkType.None) {
        if (tile.mark === MarkType.Claim) tile.claimOrder = 'canceled';
        tile.mark = MarkType.None;
        this.marksDirty = true;
        this.flushMarks();
        this.audio.play('mark');
        return;
      }
      // Right-click on nothing with a tool in hand puts the tool away.
      // (Not on touch: a finger resting before a drag must not cost you the tool.)
      if (this.tool !== 'select' && !fromTouch) this.setTool('select');
    } catch (err) {
      console.warn('[underkeep] secondary input failed', err);
    }
  }

  private updatePointerHover(e: { clientX: number; clientY: number }, canvas: HTMLCanvasElement): void {
    const tp = this.pointerToTile(e, canvas);
    if (!tp || !this.grid.inBounds(tp.x, tp.y)) {
      this.renderer.setHover(0, 0, false);
      this.renderer.setKeeperHand(0, 0, false);
      this.renderer.setRangeRing(0, 0, 0, 0, false);
      this.hud.setHoverInfo(null);
      return;
    }
    const w = this.grid.tileToWorld(tp.x, tp.y);
    const tile = this.grid.get(tp.x, tp.y);
    const hit = this.pointerToWorld(e, canvas);
    if (this.tool === 'select') {
      const hx = hit?.x ?? w.x;
      const hz = hit?.z ?? w.z;
      this.lastHand = { x: hx, z: hz };
      this.renderer.setKeeperHand(hx, hz, true, !!this.held, this.handHoverY(tile));
    } else {
      this.renderer.setKeeperHand(0, 0, false);
    }
    if (!tile) {
      this.renderer.setHover(w.x, w.z, true, this.toolColor());
      return;
    }
    const d = this.describeTile(tp.x, tp.y);
    const info: HoverInfo = { title: d?.title ?? 'Tile', tags: (d?.facts ?? []).map(([k, v]) => `${k} ${v}`) };
    // ok: the click will do something. bad: it will be refused.
    let verdict: 'ok' | 'bad' | 'spell' | null = null;
    const claimedLand = tile.kind === TileKind.Claimed || tile.kind === TileKind.Heart;
    let ring = false;

    if (this.caveInArmed) {
      const can = this.canCollapse(tile);
      info.hint = can ? 'Cave-In — click to bring it down' : 'Cave-In needs earth, gold or a fortified wall';
      verdict = can ? 'spell' : 'bad';
    } else if (this.sightArmed || this.revealArmed) {
      info.hint = 'Sight of Evil — click to peel back the dark';
      verdict = 'spell';
      ring = true;
      this.renderer.setRangeRing(w.x, w.z, ((this.sightArmed ? this.sightRadius() : 4) + 0.4) * TILE_SIZE, 0x88ddff, true);
    } else if (this.callArmed) {
      info.hint = claimedLand ? 'Call to Arms — click to plant the banner' : 'Call to Arms needs claimed land';
      verdict = claimedLand ? 'spell' : 'bad';
    } else if (this.tool === 'select') {
      const c = this.creatureAt(tp.x, tp.y, hit ?? undefined);
      const squad = this.selectedGroup.some((x) => x.alive && !x.held && !x.isWorker);
      if (this.possessArmed) {
        info.hint = c && !c.isHero ? 'Possess — click to ride this minion' : 'Possess — click one of your minions';
        verdict = c && !c.isHero ? 'spell' : null;
      } else if (this.held) {
        const can = this.grid.isWalkable(tp.x, tp.y);
        info.hint = can ? 'Click to drop here · right-click to slap' : 'Cannot drop here';
        verdict = can ? 'ok' : 'bad';
      } else if (c && !c.isHero) {
        info.title = `${KIND_NAMES[c.kind] ?? c.kind} · Lv${c.level}`;
        info.tags = [
          `HP ${Math.ceil(c.hp)}/${Math.ceil(c.maxHp)}`,
          ...(c.isWorker ? [] : [`mood ${Math.floor(c.mood)}`]),
          `works at ${Math.round(c.workEfficiency() * 100)}%`,
        ];
        if (this.isSulking(c)) info.tags.push('sulking');
        if (c.bloodedFor > 0) info.tags.push('bloodied');
        info.hint = 'Click to pick up · right-click to slap · Shift-click to add to squad';
        verdict = 'ok';
      } else if (c && c.isHero) {
        info.title = c.isChampion ? 'Sir Brightbane' : KIND_NAMES[c.kind] ?? 'Hero';
        info.tags = [`HP ${Math.ceil(c.hp)}/${Math.ceil(c.maxHp)}`];
        if (c.goldCarried > 0) info.tags.push(`carrying ${Number(c.goldCarried.toFixed(2))}g`);
        if (c.knockedOut || c.isPrisoner) {
          info.hint = 'Click to carry to a Prison';
          verdict = 'ok';
        } else {
          info.hint = squad ? 'Click to send your squad at them' : 'Click to inspect';
          verdict = squad ? 'bad' : null;
        }
      } else if (this.selectedGroup.some((x) => x.alive && !x.held)) {
        const can = this.grid.isWalkable(tp.x, tp.y, { allowHazard: true }) || tile.kind === TileKind.Heart;
        info.hint = can ? (squad ? 'Click to attack-move here' : 'Click to send them here') : 'They cannot walk there';
        verdict = can ? 'ok' : 'bad';
      } else if (tile.room !== RoomType.None || tile.door !== DoorState.None || tile.trap !== TrapType.None || tile.kind === TileKind.Heart) {
        info.hint = 'Click for details';
      }
    } else if (this.tool === 'dig') {
      if (isDiggableKind(tile.kind)) {
        info.hint = tile.mark === MarkType.Dig ? 'Click to untag' : 'Click or drag to tag for digging';
        verdict = 'ok';
      } else if (tile.kind === TileKind.Rock) {
        info.hint = 'Bedrock cannot be dug';
        verdict = 'bad';
      } else {
        info.hint = 'Already open';
      }
    } else if (this.tool === 'claim') {
      if (tile.kind === TileKind.Dirt) {
        info.hint = tile.mark === MarkType.Claim ? 'Click to untag' : 'Click or drag to claim';
        verdict = 'ok';
      } else if (claimedLand) {
        info.hint = 'Already yours';
      } else {
        info.hint = 'Dig it out first';
        verdict = 'bad';
      }
    } else if (this.tool === 'fortify') {
      if (tile.kind === TileKind.Earth && !tile.fortified && this.grid.hasAdjacentClaimed(tp.x, tp.y)) {
        info.hint = tile.mark === MarkType.Fortify ? 'Click to untag' : 'Click or drag to fortify';
        verdict = 'ok';
      } else if (tile.fortified) {
        info.hint = 'Already fortified';
      } else {
        info.hint = tile.kind === TileKind.Earth ? 'Only earth beside claimed floor can be fortified' : 'Only earth can be fortified';
        verdict = 'bad';
      }
    } else if (this.tool === 'sell') {
      const sale = this.salePlan(tile);
      info.hint = sale.hint;
      verdict = sale.allowed ? 'ok' : 'bad';
    } else if (this.tool === 'bridgeWood' || this.tool === 'bridgeStone') {
      const can = this.grid.canPlaceBridge(tp.x, tp.y);
      info.hint = can ? 'Click to lay a bridge' : 'Bridges span lava or water, from a bank you can walk on';
      verdict = can ? 'ok' : 'bad';
    } else if (this.tool === 'door') {
      if (tile.door !== DoorState.None) {
        const cost = this.braceCost(tp.x, tp.y);
        info.hint = tile.door === DoorState.Open ? 'Click to close' :
          'Click to open · ' + (cost ? `right-click to brace (${cost}g)` : 'fully braced');
        verdict = 'ok';
      } else {
        const can = this.grid.canPlaceDoor(tp.x, tp.y);
        info.hint = can ? 'Click to hang a door' : 'Doors need a one-tile corridor between two walls';
        verdict = can ? 'ok' : 'bad';
      }
    } else if (this.tool === 'sentry' || this.tool === 'spike') {
      const can = tile.kind === TileKind.Claimed && tile.trap === TrapType.None;
      info.hint = can ? 'Click to set the trap' : tile.trap !== TrapType.None ? 'Already trapped' : 'Traps sit on claimed floor';
      verdict = can ? 'ok' : 'bad';
    } else if (this.tool === 'rally') {
      const can = tile.kind === TileKind.Claimed || tile.rally;
      info.hint = can ? (tile.rally ? 'Click to strike the banner' : 'Click to plant the banner') : 'Banners stand on claimed floor';
      verdict = can ? 'ok' : 'bad';
    } else {
      const room = ROOM_BY_TOOL[this.tool];
      if (room !== undefined) {
        const cost = ROOM_COST[room];
        const can = this.canLayRoom(tile);
        if (!can) {
          info.hint = tile.door ? 'Sell the door first' : tile.room !== RoomType.None ? 'Already a room — sell it first' : 'Rooms need claimed floor';
          verdict = 'bad';
        } else if (this.gold < cost) {
          info.hint = `${ROOM_NAMES[room]} costs ${cost}g a tile`;
          verdict = 'bad';
        } else {
          info.hint = `Click or drag to lay ${ROOM_NAMES[room]} · ${cost}g a tile`;
          verdict = 'ok';
        }
      }
    }
    if (!ring) this.renderer.setRangeRing(0, 0, 0, 0, false);
    info.tone = verdict ?? undefined;
    const color = verdict === 'bad' ? 0xff4433 : verdict === 'spell' ? 0xa090ff : this.toolColor();
    this.renderer.setHover(w.x, w.z, !this.placeStart, color);
    this.hud.setHoverInfo(info);
  }

  private panCameraByScreen(dx: number, dy: number): void {
    if (this.possessed) return;
    this.camGoal = null;
    const cam = this.renderer.camera;
    const forward = new THREE.Vector3();
    cam.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const scale = cam.position.y * 0.0028;
    const move = right.multiplyScalar(dx * scale).add(forward.multiplyScalar(-dy * scale));
    cam.position.add(move);
    this.camTarget.add(move);
    cam.lookAt(this.camTarget.x, 0, this.camTarget.z);
  }

  private zoomBy(amount: number): void {
    this.zoomPending += amount;
  }

  private applyZoom(amount: number): void {
    const cam = this.renderer.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    this.setCameraHeight(cam.position.y + dir.y * amount);
  }

  /** Keep the orbit angle and focus fixed, including at either zoom limit. */
  private setCameraHeight(height: number): void {
    const cam = this.renderer.camera;
    const dy = cam.position.y - this.camTarget.y;
    if (dy < 0.001) return;
    const k = THREE.MathUtils.clamp(height, 6.5, 48) / dy;
    cam.position.sub(this.camTarget).multiplyScalar(k).add(this.camTarget);
    cam.lookAt(this.camTarget);
  }

  private pointerNdc(
    e: MouseEvent | PointerEvent | { clientX: number; clientY: number },
    canvas: HTMLCanvasElement
  ): { nx: number; ny: number } {
    const rect = canvas.getBoundingClientRect();
    return {
      nx: ((e.clientX - rect.left) / rect.width) * 2 - 1,
      ny: -((e.clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  private pointerToWorld(
    e: MouseEvent | PointerEvent | { clientX: number; clientY: number },
    canvas: HTMLCanvasElement
  ): THREE.Vector3 | null {
    const { nx, ny } = this.pointerNdc(e, canvas);
    const hit = this.renderer.pickTile(nx, ny);
    if (!hit) return null;
    return new THREE.Vector3(hit.x, 0, hit.z);
  }

  /** Height-aware tile pick — dig marks land on intended earth tops, not unreachable tiles behind. */
  private pointerToTile(
    e: MouseEvent | PointerEvent | { clientX: number; clientY: number },
    canvas: HTMLCanvasElement
  ): Vec2 | null {
    const { nx, ny } = this.pointerNdc(e, canvas);
    const hit = this.renderer.pickTile(nx, ny);
    if (!hit) return null;
    if (typeof hit.tileX === 'number' && typeof hit.tileY === 'number') {
      return { x: hit.tileX, y: hit.tileY };
    }
    return this.grid.worldToTile(hit.x, hit.z);
  }

  private toolColor(): number {
    switch (this.tool) {
      case 'dig':
        return 0xffcc44;
      case 'claim':
        return 0x4488ff;
      case 'fortify':
        return 0xaaaaaa;
      case 'select':
        return 0xffcc66;
      case 'bridgeWood':
        return 0xc08040;
      case 'bridgeStone':
        return 0x8090a8;
      case 'spike':
        return 0xff4455;
      default:
        return 0x88ff66;
    }
  }

  private creatureAt(x: number, y: number, worldHit?: THREE.Vector3): Creature | null {
    let best: Creature | null = null;
    let bestD = 1.85; // forgiving Hand pick radius (desktop + overview cam)
    for (const c of this.creatures) {
      if (!c.alive || c.held) continue;
      let d = Math.hypot(c.x - x, c.y - y);
      if (worldHit) {
        const wd = Math.hypot(c.wx - worldHit.x, c.wz - worldHit.z) / TILE_SIZE;
        d = Math.min(d, wd);
      }
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  private hideMarquee(): void {
    if (this.marqueeEl) {
      this.marqueeEl.classList.add('hidden');
      this.marqueeEl.style.width = '0';
      this.marqueeEl.style.height = '0';
    }
  }

  private cancelBoxSelect(): void {
    this.boxSelecting = false;
    this.boxStartClient = null;
    this.boxMoved = false;
    this.pendingPrimary = null;
    this.hideMarquee();
  }

  private updateMarquee(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.marqueeEl) return;
    const left = Math.min(x0, x1);
    const top = Math.min(y0, y1);
    const w = Math.abs(x1 - x0);
    const h = Math.abs(y1 - y0);
    this.marqueeEl.classList.remove('hidden');
    this.marqueeEl.style.left = `${left}px`;
    this.marqueeEl.style.top = `${top}px`;
    this.marqueeEl.style.width = `${w}px`;
    this.marqueeEl.style.height = `${h}px`;
  }

  private clearSelection(): void {
    this.raidConfirmUntil = 0;
    for (const c of this.selectedGroup) c.selected = false;
    if (this.selected) this.selected.selected = false;
    this.selected = null;
    this.selectedGroup = [];
    this.inspectedHero = null;
    this.inspectedTile = null;
    this.hud.hideInspector();
  }

  private inspectHero(c: Creature): void {
    for (const o of this.selectedGroup) o.selected = false;
    this.selected = null;
    this.selectedGroup = [];
    this.inspectedTile = null;
    this.inspectedHero = c;
    this.audio.play('click');
    this.refreshInspector();
  }

  private syncSelectionPrimary(): void {
    try {
      this.selectedGroup = this.selectedGroup.filter((c) => c && c.alive && !c.isHero);
      for (const c of this.creatures) {
        if (!this.selectedGroup.includes(c)) c.selected = false;
      }
      for (const c of this.selectedGroup) c.selected = true;
      this.selected = this.selectedGroup.length ? this.selectedGroup[this.selectedGroup.length - 1] : null;
      this.refreshInspector();
    } catch (err) {
      console.warn('[underkeep] syncSelectionPrimary failed', err);
      this.pruneSelection();
    }
  }

  private selectCreature(c: Creature): void {
    if (!c || !c.alive || c.isHero) return;
    for (const o of this.selectedGroup) o.selected = false;
    this.selectedGroup = [c];
    this.selected = c;
    c.selected = true;
    this.inspectedHero = null;
    this.inspectedTile = null;
    this.refreshInspector();
  }

  private toggleSelectCreature(c: Creature): void {
    if (!c || !c.alive || c.isHero) return;
    const idx = this.selectedGroup.indexOf(c);
    if (idx >= 0) {
      c.selected = false;
      this.selectedGroup.splice(idx, 1);
    } else {
      this.selectedGroup.push(c);
      c.selected = true;
      this.mentioneOnce('groupSelect', MENTOR_LINES.groupSelect);
    }
    this.syncSelectionPrimary();
  }

  private selectCreaturesInScreenBox(
    canvas: HTMLCanvasElement,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    additive: boolean
  ): void {
    try {
      const left = Math.min(x0, x1);
      const right = Math.max(x0, x1);
      const top = Math.min(y0, y1);
      const bottom = Math.max(y0, y1);
      if (right - left < 6 && bottom - top < 6) return;
      const cam = this.renderer.camera;
      const rect = canvas.getBoundingClientRect();
      const picked: Creature[] = [];
      const v = new THREE.Vector3();
      for (const c of this.creatures) {
        if (!c.alive || c.isHero || c.held) continue;
        if (!Number.isFinite(c.wx) || !Number.isFinite(c.wz)) continue;
        v.set(c.wx, 0.6, c.wz);
        v.project(cam);
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
        const sx = ((v.x + 1) / 2) * rect.width + rect.left;
        const sy = ((-v.y + 1) / 2) * rect.height + rect.top;
        if (sx >= left && sx <= right && sy >= top && sy <= bottom) picked.push(c);
      }
      if (!additive) {
        for (const o of this.selectedGroup) o.selected = false;
        this.selectedGroup = [];
      }
      for (const c of picked) {
        if (!this.selectedGroup.includes(c)) this.selectedGroup.push(c);
        c.selected = true;
      }
      if (picked.length) this.mentioneOnce('groupSelect', MENTOR_LINES.groupSelect);
      this.syncSelectionPrimary();
    } catch (err) {
      console.warn('[underkeep] box select failed', err);
    }
  }

  /** Attack-move / rally attack for selected fighters (and combat minions). */
  private issueAttackMove(tx: number, ty: number, towardHero = false): void {
    try {
      this.pruneSelection();
      const ready = this.selectedGroup.filter(c =>
        c.alive && !c.isHero && !c.held && !c.knockedOut && !c.isPrisoner && c !== this.possessed
      );
      const fighters = ready.filter(c => !c.isWorker);
      const units = fighters.length ? fighters : ready;
      if (!units.length) return;

      // The first unit gets the pointer tile. Spread the rest along connected
      // floor, without cancelling an existing job when an order is impossible.
      const taken = new Set<number>();
      const radius = Math.ceil(Math.sqrt(units.length));
      for (const c of units) {
        const opts = this.pathOptsFor(c);
        if (!towardHero && !this.grid.isWalkable(tx, ty, opts)) continue;
        for (const { x, y } of this.grid.reachableTiles(tx, ty, opts)) {
          if (Math.abs(x - tx) + Math.abs(y - ty) > radius) continue;
          const key = y * this.grid.width + x;
          if (taken.has(key)) continue;
          const path = this.grid.findPath(c.x, c.y, x, y, opts);
          if (!path) continue;
          this.releaseBed(c);
          c.job = c.isWorker ? JobType.Wander : JobType.AttackMove;
          c.jobTarget = { x, y };
          c.setPath(path);
          taken.add(key);
          break;
        }
      }
      if (!taken.size) {
        this.deny('No route to that tile. Check walls and bridges.');
        return;
      }
      try {
        const w = this.grid.tileToWorld(tx, ty);
        if (Number.isFinite(w.x) && Number.isFinite(w.z)) {
          this.renderer.spawnFx(new THREE.Vector3(w.x, 0.9, w.z), towardHero ? 0xff6040 : 0xffcc44, 0.55);
          this.renderer.spawnPing(w.x, w.z, towardHero ? 0xff6040 : 0xffcc44, 2);
        }
        this.audio.play('order');
      } catch { /* ignore fx */ }
      const order = !fighters.length ? 'Move order issued.' : towardHero ? MENTOR_LINES.attackHero : MENTOR_LINES.attackMove;
      this.hud.sayNow(taken.size === units.length ? order : `Moving ${taken.size} of ${units.length}. No route or room for the rest.`);
      this.saveNow();
      this.refreshInspector();
    } catch (err) {
      console.warn('[underkeep] issueAttackMove failed', err);
    }
  }

  private refreshInspector(): void {
    try {
      if (this.inspectedHero && !this.inspectedHero.alive) this.inspectedHero = null;
      const c = this.held ?? this.selected ?? this.inspectedHero;
      if (!c || !c.alive) {
        if (this.inspectedTile && this.showTileInspector(this.inspectedTile.x, this.inspectedTile.y)) return;
        this.inspectedTile = null;
        this.hud.hideInspector();
        return;
      }
      c.clampStats();
      const jobRaw = this.isSulking(c)
        ? 'sulking'
        : typeof c.job === 'string' && c.job.length > 0
          ? c.job
          : 'idle';
      const jobLabel = c.held
        ? 'Held'
        : c.isPrisoner
          ? c.convertProgress > 0
            ? `Converting ${Math.floor(c.convertProgress)}%`
            : 'Prisoner'
          : c.knockedOut
            ? 'Knocked out'
            : jobRaw === JobType.AttackMove
              ? 'Attack'
              : jobRaw === JobType.Pray
                ? 'Praying'
                : jobRaw === JobType.DragWounded
                  ? 'Dragging wounded'
                  : jobRaw === JobType.Flee
                    ? 'Fleeing'
                    : jobRaw.charAt(0).toUpperCase() + jobRaw.slice(1);
      const groupN = this.selectedGroup.filter((x) => x.alive).length;
      let kindLabel = c.isChampion ? 'Sir Brightbane' : (KIND_NAMES[c.kind] ?? String(c.kind));
      if (c.isChampion && c.ward > 0) kindLabel += ' · Ward';
      if (c.enraged) kindLabel += ' · Enraged';

      const facts: Array<[string, string]> = [['Level', String(c.level)], ['Strike', String(Math.round(c.damage))]];
      if (!c.isHero && !c.isWorker) {
        if (c.level < 10 && (c.trainingProgress || c.job === JobType.Train)) {
          const pct = Math.floor(100 * c.trainingProgress / (c.level < 4 ? 8 : 12));
          facts.push(['Training', Math.min(100, pct) + '% to level ' + (c.level + 1)]);
        }
        const wage = CREATURE_STATS[c.kind]?.goldWage ?? 0;
        facts.push(['Wage', wage > 0 ? `${wage}g a payday` : 'None']);
      }
      if (c.slowTimer > 0) facts.push(['Slowed', Math.ceil(c.slowTimer) + 's']);
      if (c.stunTimer > 0) facts.push(['Stunned', Math.ceil(c.stunTimer) + 's']);
      if (c.hasteFor > 0) facts.push(['Haste', Math.ceil(c.hasteFor) + 's']);
      if (c.warCryFor > 0) facts.push(['War cry', '+25% · ' + Math.ceil(c.warCryFor) + 's']);
      if (c.bulwarkFor > 0) facts.push(['Bulwark', '−40% · ' + Math.ceil(c.bulwarkFor) + 's']);
      if (c.isWorker && c.goldCarried > 0) facts.push(['Hauling', Number(c.goldCarried.toFixed(2)) + 'g']);
      if (c.isHero && c.goldCarried > 0) facts.push(['Carrying', `${Number(c.goldCarried.toFixed(2))}g`]);
      if (c.isChampion && c.ward > 0) facts.push(['Ward', `${Math.ceil(c.ward)}`]);
      if (c.hasTalisman) facts.push(['Talisman', 'Blessed']);
      if (c.isPrisoner) facts.push(['Ransom', `${Number(c.ransomPaid.toFixed(2))}/${this.ransomCap(c)}g`]);

      const actions: InspectorAction[] = [{ id: 'focus', label: 'Find', icon: 'focus' }];
      let note = '';
      if (!c.isHero) {
        const skill = SKILLS[c.kind];
        if (skill && !c.held && !c.knockedOut) {
          const plan = this.skillPlan(c);
          const tactic = TACTICS[c.kind];
          const timer = c.skillCooldown > 0 ? Math.ceil(c.skillCooldown) + 's remaining' : skill.cooldown + 's cooldown';
          if (tactic) {
            facts.push(['Shared timer',timer]);
            const choice = (id: string, spec: typeof tactic, info: typeof plan): InspectorAction => ({
              id, icon:spec.icon, disabled:!info.run, title:spec.description,
              label:spec.name + ' · ' + info.cost,
              preview:info.hint + (info.hpLeft !== undefined ? ' · ' + Math.floor(info.hpLeft) + ' HP left' :
                info.run ? ' · ' + Math.floor(this.mana-spec.mana) + ' mana left' : '') +
                '\n' + spec.description,
            });
            actions.unshift(choice('skill',skill,plan),choice('tactic',tactic,this.skillPlan(c,true)));
            if (!this.possessed) actions.push({id:'skills-list',label:'Skills',icon:'rally'},
              {id:'next-ready',label:'Next ready',icon:'sight',title:'Find another ally with a usable primary or tactic'});
          } else {
            if (plan.run) facts.push(['Cast preview',plan.hint]);
            facts.push(['Skill',timer]);
            note = skill.description;
            actions.push({id:'skill', label: skill.name + ' · ' + (plan.run ? plan.cost : plan.hint),
              icon: skill.icon, disabled: !plan.run, title: skill.description});
          }
        }
        if (c.held) actions.push({ id: 'drop', label: 'Drop', icon: 'hand' });
        else actions.push({ id: 'pick', label: 'Pick up', icon: 'hand' });
        actions.push({ id: 'slap', label: 'Slap', icon: 'slap' });
        const riding = this.possessed === c;
        actions.push({
          id: 'possess',
          label: riding ? 'Release' : 'Possess',
          icon: 'possess',
          disabled: !riding && (this.mana < this.manaPrice(POSSESS_COST) || c.knockedOut),
        });
        if (this.isSulking(c)) note = 'Unpaid and sulking. Cover the next payday or they may walk out.';
        else if (c.knockedOut) note = 'Out cold. A Scrabbler will drag them to a bed — or cast Heal.';
      } else if (c.knockedOut || c.isPrisoner) {
        note = c.isPrisoner
          ? 'Yours to ransom, break in the Torture Chamber, or leave to rot.'
          : 'Down but breathing. Carry them to a Prison before they wake.';
      } else {
        actions.push({
          id: 'strike',
          label: 'Lightning',
          icon: 'lightning',
          disabled: this.mana < this.manaPrice(LIGHTNING_COST),
        });
        note = c.isChampion ? 'The order\'s champion. His ward eats the first blows.' : 'An invader. Lightning will seek this one first while you watch them.';
      }
      this.hud.showInspector({
        kind: groupN > 1 ? `${kindLabel} (+${groupN - 1})` : kindLabel,
        job: groupN > 1 ? `${jobLabel} · squad ${groupN}` : jobLabel,
        hp: c.hp,
        maxHp: c.maxHp,
        hunger: c.hunger,
        tired: c.sleepNeed,
        mood: c.mood,
        efficiency: c.workEfficiency(),
        held: c.held,
        worker: c.isWorker,
        noNeeds: c.isHero,
        icon: c.isHero ? 'hero' : c.isWorker ? 'dig' : 'minions',
        tone: c.isHero ? 'foe' : 'friend',
        facts,
        note,
        actions,
      });
    } catch (err) {
      console.warn('[underkeep] refreshInspector failed', err);
    }
  }

  /**
   * Paint the current tool onto tiles under a drag.
   * Isometric ray picks can jump to a distant cube — ignore those so we
   * never auto-highlight blocks the keeper did not sweep.
   */
  private paintOnce(x: number, y: number): void {
    // Crossing the same square twice must not toggle a newly placed
    // door or sell the floor beneath a trap removed in this gesture.
    const key = y * this.grid.width + x;
    if (this.paintedTiles.has(key)) return;
    this.paintedTiles.add(key);
    this.applyTool(x,y);
  }

  private paintToward(tp: Vec2): void {
    if (!this.lastPaint) this.paintedTiles.clear();
    if (this.lastPaint) {
      const cheb = Math.max(Math.abs(tp.x - this.lastPaint.x), Math.abs(tp.y - this.lastPaint.y));
      if (cheb === 0) return;
      if (cheb > 2) return;
      if (cheb === 2) {
        const mx = this.lastPaint.x + Math.sign(tp.x - this.lastPaint.x);
        const my = this.lastPaint.y + Math.sign(tp.y - this.lastPaint.y);
        if (mx !== this.lastPaint.x || my !== this.lastPaint.y) this.paintOnce(mx, my);
      }
    }
    this.paintOnce(tp.x, tp.y);
    this.lastPaint = { ...tp };
  }

  /** Height of the 3D Hand so it floats above floors and solid cubes. */
  private handHoverY(tile: { kind: TileKind; fortified: boolean } | null | undefined): number {
    if (!tile) return 4.6;
    if (tile.kind === TileKind.Rock) return 7.4;
    if (isDiggableKind(tile.kind) || tile.fortified) return 6.6;
    return 4.6;
  }

  /** Click toggles a mark; a drag keeps the first tile's paint-or-erase choice. */
  private applyMarkStroke(tile: Tile, mark: MarkType): void {
    if (this.paint) {
      if (!this.paintStroke) this.paintStroke = tile.mark === mark ? 'clear' : 'set';
      if (this.paintStroke === 'clear' && tile.mark !== mark) return;
      tile.mark = this.paintStroke === 'clear' ? MarkType.None : mark;
    } else {
      tile.mark = mark;
    }
    if (tile.mark === MarkType.Dig && tile.fortified) {
      tile.fortified = false;
      this.requestStructuralRebuild();
    }
    if (mark === MarkType.Claim) tile.claimOrder = tile.mark === MarkType.None ? 'canceled' : undefined;
    this.marksDirty = true;
    this.flushMarks();
    this.audio.play('mark');
  }

  private applyTool(x: number, y: number): void {
    const tile = this.grid.get(x, y);
    if (!tile) return;

    if (this.tool === 'sell') {
      this.sellAt(x, y);
    } else if (this.tool === 'dig') {
      if (isDiggableKind(tile.kind)) {
        this.applyMarkStroke(tile, MarkType.Dig);
        if (tile.digProgress <= 0) tile.digProgress = 0;
      } else if (!this.lastPaint && tile.kind === TileKind.Rock) {
        this.deny(MENTOR_LINES.cannotDig);
      }
    } else if (this.tool === 'claim') {
      if (tile.kind === TileKind.Dirt) {
        this.applyMarkStroke(tile, MarkType.Claim);
      } else if (!this.lastPaint && tile.kind !== TileKind.Claimed && tile.kind !== TileKind.Heart) {
        this.deny(MENTOR_LINES.cannotClaim);
      }
    } else if (this.tool === 'fortify') {
      if (tile.kind === TileKind.Earth && !tile.fortified && this.grid.hasAdjacentClaimed(x, y)) {
        this.applyMarkStroke(tile, MarkType.Fortify);
      } else if (!this.lastPaint && (tile.kind === TileKind.Gold || tile.kind === TileKind.Gem || tile.kind === TileKind.Rock || tile.fortified)) {
        this.deny(MENTOR_LINES.cannotFortify);
      }
    } else if (this.tool === 'bridgeWood' || this.tool === 'bridgeStone') {
      this.placeBridge(x, y, this.tool === 'bridgeStone');
    } else if (this.tool === 'door') {
      if (this.grid.canPlaceDoor(x, y)) {
        if (tile.door !== DoorState.Closed && this.doorOccupied(tile)) {
          this.deny('Wait for the doorway to clear.');
          return;
        }
        if (tile.door === DoorState.None) {
          if (!this.spendDoorOrSentry('door')) return;
          tile.door = DoorState.Closed;
          this.doorHp.set(`${x},${y}`, DOOR_HP);
          this.requestStructuralRebuild();
          this.onBuilt(x, y);
          this.mentioneOnce('doorBuilt', MENTOR_LINES.doorBuilt);
          this.saveNow();
        } else if (tile.door === DoorState.Closed) {
          tile.door = DoorState.Open;
          this.forgetSwung(x, y);
          this.requestStructuralRebuild();
          this.audio.play('click');
          this.hud.say(MENTOR_LINES.doorOpen);
          this.saveNow();
        } else {
          tile.door = DoorState.Closed;
          this.forgetSwung(x, y);
          this.requestStructuralRebuild();
          this.audio.play('click');
          this.hud.say(MENTOR_LINES.doorClosed);
          this.saveNow();
        }
      } else if (!this.lastPaint) {
        this.deny('A door needs a one-tile corridor of claimed floor between two walls.');
      }
    } else if (this.tool === 'sentry') {
      if (tile.kind === TileKind.Claimed && tile.trap === TrapType.None) {
        if (!this.spendDoorOrSentry('sentry')) return;
        tile.trap = TrapType.Sentry;
        this.requestStructuralRebuild();
        this.onBuilt(x, y, 0xffc060);
        this.mentioneOnce('sentryBuilt', MENTOR_LINES.sentryBuilt);
        this.saveNow();
      } else if (!this.lastPaint) {
        this.deny(tile.trap !== TrapType.None ? 'That tile is already trapped.' : 'Traps sit on claimed floor.');
      }
    } else if (this.tool === 'spike') {
      if (tile.kind === TileKind.Claimed && tile.trap === TrapType.None) {
        if (!this.spendSpike()) return;
        tile.trap = TrapType.Spike;
        this.requestStructuralRebuild();
        this.onBuilt(x, y, 0xff6655);
        this.audio.play('trap');
        this.mentioneOnce('spikeBuilt', MENTOR_LINES.spikeBuilt);
        this.saveNow();
      } else if (!this.lastPaint) {
        this.deny(tile.trap !== TrapType.None ? 'That tile is already trapped.' : 'Traps sit on claimed floor.');
      }
    } else if (this.tool === 'rally') {
      if (tile.rally) {
        this.lowerBanner();
      } else if (tile.kind === TileKind.Claimed) {
        if (this.gold < RALLY_COST) {
          this.deny(`A banner costs ${RALLY_COST} gold.`);
          return;
        }
        this.gold -= RALLY_COST;
        this.plantBanner(x, y, false);
        this.onBuilt(x, y, 0xff8844);
      }
    } else {
      const roomMap: Partial<Record<ToolMode, RoomType>> = {
        treasury: RoomType.Treasury,
        lair: RoomType.Lair,
        hatchery: RoomType.Hatchery,
        training: RoomType.Training,
        library: RoomType.Library,
        guard: RoomType.Guard,
        workshop: RoomType.Workshop,
        prison: RoomType.Prison,
        torture: RoomType.Torture,
        graveyard: RoomType.Graveyard,
        temple: RoomType.Temple,
        combatPit: RoomType.CombatPit,
        casino: RoomType.Casino,
      };
      if (this.tool === 'portal') {
        if (!this.lastPaint) this.hud.sayNow(MENTOR_LINES.portalCannotBuild);
        return;
      }
      const room = roomMap[this.tool];
      if (room) {
        if (!this.canLayRoom(tile)) {
          if (!this.lastPaint) this.deny(tile.door ? 'Sell the door first.' : MENTOR_LINES.cannotRoom);
          return;
        }
        const cost = ROOM_COST[room];
        if (this.gold < cost) {
          if (!this.lastPaint) this.deny(MENTOR_LINES.needGold.replace('%g', String(cost)));
          return;
        }
        if (this.gold >= cost) {
          this.gold -= cost;
          tile.room = room;
          this.requestStructuralRebuild();
          this.onBuilt(x, y);
          this.mentioneOnce('firstRoom', MENTOR_LINES.firstRoom);
          if (room === RoomType.Lair) {
            this.mentioneOnce('lairBuilt', MENTOR_LINES.lairBuilt);
          }
          if (room === RoomType.Hatchery) {
            this.mentioneOnce('hatcheryBuilt', MENTOR_LINES.hatcheryBuilt);
            this.hatcheryFood = Math.max(this.hatcheryFood, 6);
          }
          if (room === RoomType.Guard) {
            this.mentioneOnce('guardBuilt', MENTOR_LINES.guardBuilt);
          }
          if (room === RoomType.Workshop) {
            this.mentioneOnce('workshopBuilt', MENTOR_LINES.workshopBuilt);
          }
          if (room === RoomType.Prison) {
            this.mentioneOnce('prisonBuilt', MENTOR_LINES.prisonBuilt);
          }
          if (room === RoomType.Torture) {
            this.mentioneOnce('tortureBuilt', MENTOR_LINES.tortureBuilt);
          }
          if (room === RoomType.Graveyard) {
            this.mentioneOnce('graveyardBuilt', MENTOR_LINES.graveyardBuilt);
          }
          if (room === RoomType.Temple) {
            this.mentioneOnce('templeBuilt', MENTOR_LINES.templeBuilt);
          }
          if (room === RoomType.CombatPit) {
            this.mentioneOnce('combatPitBuilt', MENTOR_LINES.combatPitBuilt);
          }
          if (room === RoomType.Casino) {
            this.mentioneOnce('casinoBuilt', MENTOR_LINES.casinoBuilt);
          }
          this.saveNow();
        }
      }
    }
  }

  private pickUp(c: Creature): void {
    try {
      if (!c || !c.alive || this.held || c === this.possessed) return;
      // Only heroes allowed in Hand are knocked-out / prisoner captives
      if (c.isHero && !c.knockedOut && !c.isPrisoner) return;
      // A pickup and drop can happen between simulation ticks. Interrupt
      // transport immediately so the old hauler cannot pull the unit back.
      if (c.knockedOut) this.cancelPickup(c);
      // Release bed if carried off
      if (c.bedKey && this.bedOwners.get(c.bedKey) === c.id) {
        this.bedOwners.delete(c.bedKey);
      }
      c.bedKey = null;
      c.clampStats();
      c.held = true;
      c.setPath(null);
      c.job = JobType.Idle;
      c.jobTarget = null;
      c.workTimer = 0;
      this.held = c;
      this.selectCreature(c);
      const wx = Number.isFinite(c.wx) ? c.wx : 0;
      const wz = Number.isFinite(c.wz) ? c.wz : 0;
      this.renderer.spawnFx(new THREE.Vector3(wx, 1.0, wz), 0xffdd88, 0.45);
      this.mentioneOnce('pickUp', MENTOR_LINES.pickUp);
      this.refreshInspector();
    } catch (err) {
      console.warn('[underkeep] pickUp failed', err);
      // Never leave a half-held creature that desyncs the Hand
      try {
        if (c) {
          c.held = false;
          if (this.held === c) this.held = null;
        }
      } catch { /* ignore */ }
    }
  }

  private dropHeld(): void {
    if (!this.held) return;
    const tp = this.grid.worldToTile(this.held.wx, this.held.wz);
    this.dropHeldAt(tp.x, tp.y);
  }

  private dropHeldAt(x: number, y: number): void {
    const c = this.held;
    if (!c) return;
    this.placeHeld(c, x, y);
    // A completed drop can change the roster, gold, bed ownership or a
    // training order. Persist only after all parts of the move are settled.
    if (!this.held) this.saveNow();
  }

  private placeHeld(c: Creature, x: number, y: number): void {
    try {
    if (!this.grid.isWalkable(x, y) && !(this.grid.get(x, y)?.kind === TileKind.Heart)) {
      // find nearby walkable
      let placed = false;
      for (let r = 0; r < 4 && !placed; r++) {
        for (let dy = -r; dy <= r && !placed; dy++) {
          for (let dx = -r; dx <= r && !placed; dx++) {
            // Dismissal and refunds require an explicit drop on the destination.
            const fallback = this.grid.get(x + dx, y + dy);
            if (c.isWorker && fallback?.kind === TileKind.Heart) continue;
            if (!c.isWorker && !c.isHero && fallback?.room === RoomType.Portal) continue;
            if (this.grid.isWalkable(x + dx, y + dy)) {
              x = x + dx;
              y = y + dy;
              placed = true;
            }
          }
        }
      }
      if (!placed) return;
    }
    if (c.knockedOut && !c.isHero && this.grid.get(x, y)?.room === RoomType.Lair && this.bedOwners.has(`${x},${y}`)) {
      this.deny('That bed is taken. Choose a free Lair tile.');
      return;
    }
    c.held = false;
    c.x = x;
    c.y = y;
    const w = this.grid.tileToWorld(x, y);
    c.wx = w.x;
    c.wz = w.z;

    // Sack a minion through a claimed Portal (DK2: throw them away)
    const dropTileEarly = this.grid.get(x, y);
    if (
      dropTileEarly?.room === RoomType.Portal &&
      dropTileEarly.kind === TileKind.Claimed &&
      !c.isWorker &&
      !c.isHero
    ) {
      c.alive = false;
      c.held = false;
      try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
      this.held = null;
      this.hud.sayNow(MENTOR_LINES.portalSack);
      this.renderer.spawnFx(new THREE.Vector3(w.x, 1.2, w.z), 0xaa66ff, 0.75);
      this.refreshInspector();
      return;
    }

    // Drop worker on Heart — reclaim half the Create Worker gold
    const dropKind = this.grid.get(x, y)?.kind;
    if (c.isWorker && dropKind === TileKind.Heart) {
      const refund = this.workerRefundAmount();
      if (c.goldCarried > 0) {
        const banked = this.addGold(c.goldCarried);
        c.goldCarried -= banked;
        if (c.goldCarried > 0) {
          this.held = null;
          this.hud.sayNow('Vault full. Scrabbler kept with the remaining gold.');
          this.refreshInspector();
          return;
        }
      }
      this.workerCostScale = Math.max(0, this.workerCostScale - 1);
      const paid = this.addGold(refund);
      this.hud.sayNow(MENTOR_LINES.workerRefund.replace('%g', String(paid)));
      this.renderer.spawnFx(new THREE.Vector3(w.x, 1.1, w.z), 0xffe080, 0.8);
      c.alive = false;
      try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
      this.held = null;
      this.refreshInspector();
      this.hud.setWorkerCost(this.workerCost());
      return;
    }

    // Dropping captive on Prison → imprison
    const dropTile = this.grid.get(x, y);
    if (c.isHero && (c.knockedOut || c.isPrisoner) && dropTile?.room === RoomType.Prison) {
      this.imprisonCreature(c, x, y);
      this.held = null;
      this.refreshInspector();
      return;
    }
    // Dropping captive on Torture → start conversion faster
    if (c.isHero && (c.knockedOut || c.isPrisoner) && dropTile?.room === RoomType.Torture) {
      this.imprisonCreature(c, x, y);
      c.convertProgress = Math.max(c.convertProgress, 25);
      this.hud.sayNow(MENTOR_LINES.converting);
      this.held = null;
      this.refreshInspector();
      return;
    }
    // Dropping KO ally onto Lair bed → recover toward sleep
    if (!c.isHero && c.knockedOut && dropTile?.room === RoomType.Lair) {
      c.knockedOut = false;
      c.hp = Math.max(c.hp, Math.floor(c.maxHp * 0.25));
      c.job = JobType.Sleep;
      c.jobTarget = { x, y };
      c.bedKey = `${x},${y}`;
      this.bedOwners.set(c.bedKey, c.id);
      c.setPath(null);
      this.hud.sayNow(MENTOR_LINES.lairResting);
      this.held = null;
      this.refreshInspector();
      return;
    }
    // stun if dropped into fight (near enemy) — Combat Pit training exception (DK2-style)
    if (!c.isHero) {
      const onPit = dropTile?.room === RoomType.CombatPit;
      const nearEnemy = this.creatures.some(
        (o) =>
          o.alive &&
          o !== c &&
          o.isHero !== c.isHero &&
          !o.knockedOut &&
          !o.isPrisoner && !o.held &&
          Math.hypot(o.x - x, o.y - y) < 2.5 && this.grid.hasLineOfSight(x,y,o.x,o.y)
      );
      if (nearEnemy && !onPit) {
        c.stunTimer = Math.max(c.stunTimer, 1.5);
      }
      this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) + 4);
    }
    this.held = null;
    c.clampStats();
    if (!c.isHero && !c.isWorker && !c.knockedOut && !this.isSulking(c)) {
      const room = dropTile?.room;
      if (room === RoomType.Training || room === RoomType.CombatPit) {
        if (c.level >= 10) this.hud.sayNow('Already at maximum level.');
        else if (room === RoomType.Training && c.level >= 4) this.hud.sayNow('Veterans need a Combat Pit.');
        else if (room === RoomType.CombatPit && c.level < 4) this.hud.sayNow('Reach level 4 in the Training Room first.');
        else if (this.spareGold() <= 0) this.hud.sayNow(this.reserveWages ? 'Gold reserved for payday.' : MENTOR_LINES.trainGold);
        else {
          c.job = JobType.Train;
          c.orderedTraining = true;
          c.jobTarget = { x, y };
          this.hud.sayNow('Training to level ' + (c.level + 1) + ' · ' + TRAINING_GOLD_PER_SEC + 'g per second');
        }
      } else if (room === RoomType.Hatchery && c.hunger > 5) {
        this.assignEat(c);
      } else if (room === RoomType.Lair && (c.sleepNeed > 5 || c.hp < c.maxHp)) {
        this.assignSleep(c);
      } else if (room === RoomType.Library && c.kind === CreatureKind.Gravemage && this.researchRank < RESEARCH_CAP) {
        c.job = JobType.Research;
        c.jobTarget = { x, y };
      }
    }
    if (c.job === JobType.Idle) this.mentioneOnce('drop', MENTOR_LINES.drop);
    this.refreshInspector();
    } catch (err) {
      console.warn('[underkeep] dropHeldAt failed', err);
      try {
        if (c) {
          c.held = false;
          c.clampStats();
        }
        this.held = null;
      } catch { /* ignore */ }
    }
  }

  private slap(c: Creature): void {
    try {
      if (!c || !c.alive || c.isHero || c.knockedOut || c.isPrisoner) return;
      c.clampStats();
      const wx = Number.isFinite(c.wx) ? c.wx : 0;
      const wz = Number.isFinite(c.wz) ? c.wz : 0;
      this.renderer.spawnFx(new THREE.Vector3(wx, 0.7, wz), 0xffee88, 0.7);
      this.renderer.spawnFx(new THREE.Vector3(wx, 1.15, wz), 0xffaa44, 0.55);
      this.renderer.spawnDigDebris(wx, wz, 0xffdd88);
      this.renderer.addShake(0.16);
      this.audio.play('slap');

      const slapHp = Math.max(1, Math.floor(c.maxHp * 0.04));
      c.hp = Math.max(1, c.hp - slapHp);
      if (c.isWorker) {
        // Guide: workers work harder — do not stun them off the job
        c.slapWorkBuff = Math.max(c.slapWorkBuff, 10);
        c.speedBuff = Math.max(c.speedBuff, 3.2);
        this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) + 4);
        this.hud.sayNow(MENTOR_LINES.slapWork);
        this.refreshInspector();
        return;
      }
      if (c.kind === CreatureKind.Thornwitch) {
        c.speedBuff = Math.max(c.speedBuff, 2.4);
        this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) + 14);
        this.hud.sayNow(MENTOR_LINES.slapWitch);
        this.refreshInspector();
        return;
      }
      // Other minions resent the Hand
      this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) - 10);
      c.stunTimer = Math.max(c.stunTimer, 0.45);
      this.hud.sayNow(MENTOR_LINES.slapAnger);
      this.refreshInspector();
    } catch (err) {
      console.warn('[underkeep] slap failed', err);
      try { this.hud.sayNow(MENTOR_LINES.slap); } catch { /* ignore */ }
    }
  }


  /** Prefer Workshop kits; else gold (discounted if Workshop exists). */
  private spendDoorOrSentry(kind: 'door' | 'sentry'): boolean {
    if (kind === 'door' && this.doorKits > 0) {
      this.doorKits--;
      this.hud.sayNow(`Door kit spent (${this.doorKits} left).`);
      return true;
    }
    if (kind === 'sentry' && this.sentryKits > 0) {
      this.sentryKits--;
      this.hud.sayNow(`Sentry kit spent (${this.sentryKits} left).`);
      return true;
    }
    const hasShop = this.grid.countRoom(RoomType.Workshop) > 0;
    const base = kind === 'door' ? DOOR_COST : SENTRY_COST;
    const cost = hasShop ? Math.floor(base * 0.7) : base;
    if (this.gold < cost) {
      this.hud.sayNow(
        hasShop
          ? `Need ${cost}g (Workshop discount) or a ${kind} kit.`
          : `Need ${cost} gold — or craft kits in a Workshop.`
      );
      return false;
    }
    this.gold -= cost;
    if (hasShop) this.hud.say(`Workshop discount — ${kind} for ${cost}g.`);
    return true;
  }

  /** Forgebrute kits are free. Otherwise spike plates cost gold. */
  private spendSpike(): boolean {
    if (this.spikeKits > 0) {
      this.spikeKits--;
      this.hud.sayNow(`Spike kit spent (${this.spikeKits} left).`);
      return true;
    }
    if (this.gold < SPIKE_COST) {
      this.deny(`Spike plates cost ${SPIKE_COST} gold — or a Forgebrute kit.`);
      return false;
    }
    this.gold -= SPIKE_COST;
    return true;
  }

  /** Library rank 2, or a large Workshop, lets the smith hammer spike plates. */
  private spikesUnlocked(): boolean {
    return this.researchRank >= 2 || this.grid.countRoom(RoomType.Workshop) >= 9;
  }

  private workshopNeedsKits(includeSpikes: boolean): boolean {
    if (this.doorKits < KIT_CAP || this.sentryKits < KIT_CAP) return true;
    return includeSpikes && this.spikesUnlocked() && this.spikeKits < KIT_CAP;
  }

  /** Each trade rotates independently, starting just after its last completed kit. */
  private nextCraft(smith: boolean): Kit | null {
    const n = smith && this.spikesUnlocked() ? 3 : 2;
    const stock = {door: this.doorKits, sentry: this.sentryKits, spike: this.spikeKits};
    const priority = this.kitPriority;
    if (priority !== 'auto' && KIT_ORDER.indexOf(priority) < n && stock[priority] < KIT_CAP) return priority;
    const turn = smith ? this.smithTurn : this.workerTurn;
    for (let i = 0; i < n; i++) {
      const kind = KIT_ORDER[(turn + i) % n];
      if (stock[kind] < KIT_CAP) return kind;
    }
    return null;
  }

  private finishCraft(smith: boolean): Kit | null {
    const kind = this.nextCraft(smith);
    if (!kind) return null;
    if (kind === 'door') this.doorKits++;
    else if (kind === 'sentry') this.sentryKits++;
    else this.spikeKits++;
    if (smith) this.smithTurn = (KIT_ORDER.indexOf(kind) + 1) % 3;
    else this.workerTurn = (KIT_ORDER.indexOf(kind) + 1) % 2;
    return kind;
  }

  /** A planted foot. Heroes in front of the shell lose a step. */
  private ironhideStomp(brute: Creature, target: Creature): void {
    target.stunTimer = Math.max(target.stunTimer, 0.45);
    const dx = target.wx - brute.wx;
    const dz = target.wz - brute.wz;
    const len = Math.hypot(dx, dz) || 1;
    const nx = target.wx + (dx / len) * 0.55;
    const nz = target.wz + (dz / len) * 0.55;
    const tp = this.grid.worldToTile(nx, nz);
    if (this.grid.isWalkable(tp.x, tp.y, { allowHazard: true }) && !this.grid.blocksHero(tp.x,tp.y)) {
      target.wx = nx;
      target.wz = nz;
      target.x = tp.x;
      target.y = tp.y;
      target.setPath(null);
    }
    this.renderer.addShake(0.14);
    this.audio.play('hitHeavy');
    this.mentioneOnce('ironhideStomp', MENTOR_LINES.ironhideStomp);
  }

  private syncMissionHud(): void {
    const step = this.openingStep();
    this.hud.setObjective(
      step
        ? step.short
        : `Wave ${this.wavesCleared}/${WIN_WAVES} · ${Math.floor(this.gold)}/${GOLD_WIN_THRESHOLD}g`
    );
    const mode = this.waveLineMode();
    const raid = !step && !this.heroWaveSpawned ? this.raidPlan() : undefined;
    const report = this.waveLineText(step,raid);
    const wave = Math.min(WIN_WAVES, this.wavesCleared + 1);
    const pace = this.simSpeed === 0 ? 'Paused · ' : this.simSpeed > 1 ? this.simSpeed + '× · ' : '';
    const compact = step ? pace + step.short + ' · Gate closed'
      : this.heroWaveSpawned ? (this.simSpeed === 0 ? 'Paused · Raid ' + wave : report)
      : pace + 'Raid ' + wave + ' in ' + this.formatWaveClock() + (raid?.flank ? ' · Flank' : '');
    this.hud.setWaveLine(report, mode, this.gameOver || this.won ? report : compact);
    this.hud.setKits(this.doorKits, this.sentryKits, this.spikeKits);
    this.hud.setWorkerCost(this.workerCost());
  }

  /** What the keeper still owes before the first raid will leave the Hero Gate. */
  private openingStep(): { short: string; line: string } | null {
    if (this.won || this.gameOver || this.heroWaveSpawned || this.wavesCleared > 0) return null;
    if (this.firstInvasionReady()) return null;
    if (!this.grid.hasClaimedPortal()) {
      return { short: 'Claim Portal', line: 'Dig out the Portal and claim it — the Hero Gate stays shut' };
    }
    if (this.grid.countRoom(RoomType.Lair) < 2) {
      return { short: 'Build Lair', line: 'Build a Lair, two tiles — imps will not cross a bedless Portal' };
    }
    if (this.grid.countClaimed() < 16) {
      return { short: 'Claim land', line: 'Claim more of the dig — the raid waits on a larger keep' };
    }
    return { short: 'Hold', line: 'The Hero Gate waits. Hold the Heart until the first party is due' };
  }

  /** Both the gate report and spawning use the same live party and flank rules. */
  private raidPlan() {
    const number = Math.min(WIN_WAVES, this.wavesCleared + 1);
    return {
      number,
      pattern: heroPatternForWave(number),
      party: HERO_WAVES[number - 1] ?? HERO_WAVES[0],
      flank: number >= 2 && this.grid.countClaimed() >= FLANK_CLAIMED,
    };
  }

  private activeRaiders(): Creature[] {
    return this.creatures.filter(h => h.alive && h.isHero && !h.held && !h.knockedOut && !h.isPrisoner);
  }

  private focusRaid(): void {
    if (this.hud.isModalOpen() || this.gameOver) return;
    if (this.held || this.possessed) {
      this.deny('Release the creature before scouting.');
      return;
    }
    this.hud.closePanels();
    this.disarmSpells();
    this.setTool('select');
    const { x, y } = this.grid.heartPos;
    const distance = (h: Creature) => Math.hypot(h.x - x, h.y - y);
    const heroes = this.activeRaiders().sort((a, b) => b.goldCarried - a.goldCarried || distance(a) - distance(b));
    if (heroes.length) {
      const index = this.inspectedHero ? heroes.indexOf(this.inspectedHero) : -1;
      const target = heroes[(index + 1) % heroes.length];
      this.inspectHero(target);
      this.focusWorld(target.wx, target.wz);
      return;
    }
    this.clearSelection();
    const gate = this.grid.gatePos;
    this.inspectTileAt(gate.x, gate.y);
    this.focusTile(gate.x, gate.y);
  }

  private callRaidEarly(): void {
    if (this.gameOver || this.heroWaveSpawned || this.heroWaveTimer <= 10 ||
        (this.wavesCleared === 0 && !this.firstInvasionReady())) return;
    if (performance.now() >= this.raidConfirmUntil) {
      this.raidConfirmUntil = performance.now() + 5000;
      this.hud.sayNow('Confirm within 5 seconds to bring the raid forward.');
    } else {
      this.raidConfirmUntil = 0;
      this.heroWaveTimer = 10;
      this.heroWarn30 = this.heroWarn10 = true;
      this.hud.sayNow('The gate answers. Raiders arrive in 10 game seconds.');
      this.syncMissionHud();
      this.saveNow();
    }
    this.refreshInspector();
  }

  private waveLineText(step = this.openingStep(), plan?: ReturnType<Game['raidPlan']>): string {
    if (this.won) return 'The Underkeep stands';
    if (this.gameOver) return 'The Heart is silent';
    if (this.simSpeed === 0) {
      const rest = step ? step.line : this.heroWaveSpawned ? 'battle held' : `next wave ${this.formatWaveClock()}`;
      return `PAUSED · ${rest}`;
    }
    if (step) return step.line;
    const pace = this.simSpeed > 1 ? `${this.simSpeed}× · ` : '';
    if (this.heroWaveSpawned) {
      const left = this.creatures.filter(
        (c) => c.alive && c.isHero && !c.knockedOut && !c.isPrisoner
      ).length;
      const n = Math.min(WIN_WAVES, this.wavesCleared + 1);
      return left ? `${pace}Wave ${n} — ${left} hero${left === 1 ? '' : 'es'} in the halls` : `${pace}Wave breaking…`;
    }
    const raid = plan ?? this.raidPlan();
    const who = raid.number === WIN_WAVES ? 'Sir Brightbane' : 'knights & archers';
    return `${pace}Raid ${raid.number} in ${this.formatWaveClock()} · ${who}, ${raid.pattern.label}${raid.flank ? ' + flank' : ''}`;
  }

  private waveLineMode(): 'calm' | 'soon' | 'fight' | 'paused' {
    if (this.simSpeed === 0) return 'paused';
    if (this.heroWaveSpawned) return 'fight';
    if (this.heroWaveTimer <= 15) return 'soon';
    return 'calm';
  }

  private formatWaveClock(): string {
    const secs = Math.max(0, Math.ceil(this.heroWaveTimer));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  private setSimSpeed(speed: 0 | 1 | 2 | 3): void {
    const prev = this.simSpeed;
    if (speed !== 0) this.resumeSpeed = speed;
    this.simSpeed = speed;
    this.hud.setSpeed(speed);
    if (prev !== speed) this.audio.play('click');
    this.syncMissionHud();
    if (speed === 0 && prev !== 0) this.mentioneOnce('paused', MENTOR_LINES.paused);
    else if (speed > 1 && prev <= 1) this.mentioneOnce('speedUp', MENTOR_LINES.speedUp);
  }

  /** Click or drag on the minimap to move the keeper's view. */
  private focusMinimap(tx: number, ty: number): void {
    if (this.possessed) return;
    this.focusTile(tx, ty, false);
  }

  private updateMinimap(terrain = false): void {
    const g = this.grid;
    const dots: MinimapDot[] = [];
    for (const c of this.creatures) {
      if (!c.alive || c.held) continue;
      const tx = Math.round(c.x);
      const ty = Math.round(c.y);
      if (!g.isExplored(tx, ty)) continue;
      dots.push({
        x: c.wx / TILE_SIZE + g.width / 2 - 0.5,
        y: c.wz / TILE_SIZE + g.height / 2 - 0.5,
        type: c.isHero ? (c.knockedOut || c.isPrisoner ? 'prisoner' : 'hero') : c.selected ? 'selected' : c.isWorker ? 'worker' : 'minion',
      });
    }
    // Camera footprint: where the four screen corners land on the floor
    let view: Array<{ x: number; y: number }> | undefined;
    if (!this.possessed) {
      const pts: Array<{ x: number; y: number }> = [];
      for (const [nx, ny] of [[-1, 1], [1, 1], [1, -1], [-1, -1]] as const) {
        const hit = this.renderer.raycastGround(nx, ny);
        if (!hit) break;
        pts.push({ x: hit.x / TILE_SIZE + g.width / 2, y: hit.z / TILE_SIZE + g.height / 2 });
      }
      if (pts.length === 4) view = pts;
    }
    this.hud.drawMinimap({
      width: g.width,
      height: g.height,
      heartX: g.heartPos.x,
      heartY: g.heartPos.y,
      portalX: g.portalPos.x,
      portalY: g.portalPos.y,
      gateX: g.gatePos.x,
      gateY: g.gatePos.y,
      kindAt: (x, y) => g.get(x, y)?.kind ?? 0,
      exploredAt: (x, y) => !!g.get(x, y)?.explored,
      roomAt: (x, y) => g.get(x, y)?.room ?? 0,
      claimedPortalAt: (x, y) => {
        const t = g.get(x, y);
        return !!t && t.room === RoomType.Portal && t.kind === TileKind.Claimed;
      },
      markAt: (x, y) => g.get(x, y)?.mark ?? 0,
      fortifiedAt: (x, y) => !!g.get(x, y)?.fortified,
      dots,
      view,
      terrain,
      heartAlarm: this.time - this.heartAlertAt < 6,
    });
  }

  private checkMissionWin(): void {
    if (this.won || this.gameOver) return;
    if (this.heartHp <= 0) return this.checkHeart();
    if (this.gold >= GOLD_WIN_THRESHOLD || this.wavesCleared >= WIN_WAVES) this.finishMatch(true);
  }

  private finishMatch(won: boolean): void {
    this.gameOver = true;
    this.won = won;
    // Save this transition once, retaining the last playable checkpoint as backup.
    this.saveNow(true);
    this.audio.play(won ? 'win' : 'lose');
    if (!this.saveHold || !checkpointChanged()) this.showResult(true);
  }

  private showResult(announce = false): void {
    const goldWin = this.won && this.gold >= GOLD_WIN_THRESHOLD;
    const title = !this.won ? 'Defeat' : goldWin ? 'Victory — Gold' : 'Victory';
    const line = !this.won ? MENTOR_LINES.lose : goldWin ? MENTOR_LINES.winGold : MENTOR_LINES.winWaves;
    const suffix = !this.won ? '' : goldWin ? ' The Underkeep gleams.' : ' The halls are yours.';
    if (announce) this.hud.sayNow(line);
    this.hud.showOverlay(title, line + suffix, this.won ? 'Reign Again' : 'Try Again', undefined, {
      tone: this.won ? 'win' : 'lose', stats: this.sessionStats(),
    });
  }

  private workerCost(): number {
    return WORKER_BASE_COST + this.workerCostScale * 50;
  }

  private workerRefundAmount(): number {
    if (this.workerCostScale > 0) {
      return Math.floor((WORKER_BASE_COST + (this.workerCostScale - 1) * 50) / 2);
    }
    return Math.floor(WORKER_BASE_COST / 2);
  }

  private vaultCap(): number {
    return goldCapacity(this.grid.countRoom(RoomType.Treasury));
  }

  private vaultRoom(): number {
    return Math.max(0, this.vaultCap() - this.gold);
  }

  /** Deposit gold; leftover stays with the caller. */
  private addGold(amount: number): number {
    // Training spends fractions. A partial deposit can leave less than
    // one gold in a worker's claws or a captive's remaining ransom.
    const n = Number.isFinite(amount) ? Math.max(0, amount) : 0;
    if (n <= 0) return 0;
    const room = Math.max(0, this.vaultCap() - this.gold);
    const added = Math.min(n, room);
    this.gold += added;
    if (this.gold > this.goldEver) this.goldEver = this.gold;
    return added;
  }

  /** Bank a payout. A full vault keeps the rest out and says so once. */
  private depositGold(amount: number, wx: number, wz: number, label: string): number {
    const n = Math.max(0, amount);
    const got = this.addGold(n);
    if (got > 0) {
      this.floatWorld(wx, wz, label.replace('%g', String(Number(got.toFixed(2)))), '#ffd24a');
      this.audio.play('gold');
    }
    if (got < n) this.mentioneOnce('treasuryFull', MENTOR_LINES.treasuryFull);
    return got;
  }

  /** Only automated expenses respect the reserve. Keeper purchases stay explicit. */
  private spareGold(): number {
    return this.reserveWages ? Math.max(0, this.gold - this.paydayDueNow()) : this.gold;
  }

  private paydayDueNow(): number {
    let due = 0;
    for (const c of this.creatures) {
      if (!c.alive || c.isHero || c.isWorker) continue;
      due += CREATURE_STATS[c.kind].goldWage;
    }
    return due;
  }

  private attractedCount(): number {
    return this.creatures.filter((c) => c.alive && !c.isHero && !c.isWorker && !c.isPrisoner).length;
  }

  private portalCap(): number {
    return portalCapacity(this.grid.countClaimedRoom(RoomType.Portal));
  }

  /** Price the top fixture first. Only selling the Treasury floor
   * itself can reduce vault capacity. Never strand already banked gold. */
  private salePlan(tile: Tile) {
    const denied = (hint: string) => ({allowed:false, hint, amount:0, refund:0});
    if (tile.kind === TileKind.Heart) return denied(MENTOR_LINES.cannotSell);
    if (tile.kind === TileKind.HeroGate) return denied(MENTOR_LINES.gateCannotSell);
    let price: number;
    let capacity = this.vaultCap();
    if (tile.door) price = DOOR_COST;
    else if (tile.trap) price = tile.trap === TrapType.Spike ? SPIKE_COST : SENTRY_COST;
    else if (tile.rally) price = this.spellRally ? 0 : RALLY_COST;
    else {
      if (tile.room === RoomType.Portal) return denied(MENTOR_LINES.portalCannotSell);
      if (tile.room === RoomType.None) return denied(MENTOR_LINES.cannotSell);
      if (tile.room === RoomType.Treasury) {
        capacity = goldCapacity(this.grid.countRoom(RoomType.Treasury) - 1);
        if (this.gold > capacity)
          return denied('Build more Treasury or spend ' + Math.ceil(this.gold - capacity) + 'g before selling this tile.');
      }
      price = ROOM_COST[tile.room];
    }
    const refund = Math.floor(price / 2);
    const amount = Number(Math.min(refund, Math.max(0, capacity - this.gold)).toFixed(2));
    const hint = !refund ? 'Lower the spell banner · no refund' :
      'Click to sell for ' + amount + 'g' + (amount < refund ? ' · vault space limited' : '');
    return {allowed:true, hint, amount, refund};
  }

  private sellAt(x: number, y: number): void {
    const tile = this.grid.get(x, y);
    if (!tile) return;
    const sale = this.salePlan(tile);
    if (!sale.allowed) {
      if (!this.lastPaint) this.deny(sale.hint);
      return;
    }
    const settle = () => {
      const got = this.addGold(sale.refund);
      this.requestStructuralRebuild();
      const w = this.grid.tileToWorld(x, y);
      if (got > 0) this.floatWorld(w.x, w.z, `+${sale.amount}g`, '#ffd24a');
      this.renderer.spawnPuff(w.x, 0.25, w.z, 0xc8b090, 8);
      this.audio.play('gold');
      this.hud.sayNow(MENTOR_LINES.sellRoom.replace('%g', String(sale.amount)));
      if (got < sale.refund) this.mentioneOnce('treasuryFull', MENTOR_LINES.treasuryFull);
      this.saveNow();
    };
    if (tile.door !== DoorState.None) {
      tile.door = DoorState.None;
      this.dropDoor(x, y);
      settle();
      return;
    }
    if (tile.trap !== TrapType.None) {
      tile.trap = TrapType.None;
      this.clearTrap(x,y);
      settle();
      return;
    }
    if (tile.rally) {
      this.lowerBanner(sale.refund > 0);
      if (sale.refund) settle();
      return;
    }
    if (tile.room === RoomType.Lair) {
      for (const c of this.creatures) if (c.bedKey === `${x},${y}`) this.releaseBed(c);
    }
    if (tile.room === RoomType.Lair || tile.room === RoomType.Prison) {
      for (const worker of this.creatures) {
        if (this.isTransport(worker) && worker.workTimer > 0 &&
            worker.jobTarget?.x === x && worker.jobTarget.y === y) this.stopTransport(worker);
      }
    }
    const soldHatchery = tile.room === RoomType.Hatchery;
    tile.room = RoomType.None;
    if (soldHatchery) this.regenHatcheryFood(0);
    this.mana = Math.min(this.mana, this.maxMana());
    settle();
  }

  private sightRadius(): number { return this.researchRank >= 4 ? 6 : this.researchRank >= 2 ? 5 : 4; }

  private hasteDuration(): number { return this.researchRank >= 2 ? 8 : HASTE_DURATION; }

  private castSightAt(x: number, y: number): void {
    if (this.mana < this.manaPrice(SIGHT_COST)) {
      this.deny('Not enough mana for Sight of Evil.');
      return;
    }
    if (!this.grid.inBounds(x, y) || !this.grid.revealAround(x, y, this.sightRadius())) {
      this.deny(MENTOR_LINES.revealEmpty);
      return;
    }
    this.renderer.setRangeRing(0, 0, 0, 0, false);
    this.mana -= this.manaPrice(SIGHT_COST);
    this.sightArmed = false;
    this.hud.setSpellArmed('sight', false);
    this.fogDirty = true;
    const w = this.grid.tileToWorld(x, y);
    this.audio.play('spell');
    this.renderer.spawnFx(new THREE.Vector3(w.x, 1.4, w.z), 0x88ddff, 1.1);
    this.renderer.spawnFx(new THREE.Vector3(w.x, 0.4, w.z), 0x4060c0, 0.7);
    this.hud.sayNow(MENTOR_LINES.sightCast);
    this.saveNow();
  }

  private isMusterFighter(c: Creature): boolean {
    return (
      c.kind === CreatureKind.Rattlekin ||
      c.kind === CreatureKind.Emberling ||
      c.kind === CreatureKind.Skitterwing ||
      c.kind === CreatureKind.Thornwitch ||
      c.kind === CreatureKind.Bonewretch ||
      c.kind === CreatureKind.Nightleech ||
      c.kind === CreatureKind.Forgebrute ||
      c.kind === CreatureKind.Ironhide ||
      c.kind === CreatureKind.Ashreaver
    );
  }

  private lowerBanner(quiet = false): void {
    for (const t of this.grid.tiles) {
      if (!t.rally) continue;
      t.rally = false;
      for (const c of this.creatures) {
        if (c.job === JobType.Guard && c.jobTarget?.x === t.x && c.jobTarget.y === t.y) {
          c.job = JobType.Idle;
          c.jobTarget = null;
          c.setPath(null);
        }
      }
    }
    this.spellRally = false;
    this.requestStructuralRebuild();
    if (!quiet) {
      this.hud.sayNow(MENTOR_LINES.rallyCleared);
      this.saveNow();
      this.refreshInspector();
    }
  }

  private guardBanner(c: Creature, banner: Vec2): boolean {
    if (c.x !== banner.x || c.y !== banner.y) {
      if (!this.aimPath(c, banner.x, banner.y)) return false;
    } else c.setPath(null);
    if (c.job === JobType.Sleep) this.releaseBed(c);
    c.job = JobType.Guard;
    c.jobTarget = { x: banner.x, y: banner.y };
    return true;
  }

  private plantBanner(x: number, y: number, bySpell: boolean): void {
    const tile = this.grid.get(x, y);
    if (!tile) return;
    this.lowerBanner(true);
    this.spellRally = bySpell;
    tile.rally = true;
    for (const c of this.creatures) {
      if (!c.alive || c.held || c.knockedOut || c.isPrisoner || c === this.possessed) continue;
      // Only Call to Arms can interrupt a committed job. Ordinary
      // banners recruit off-duty defenders and leave paid orders intact.
      if (!bySpell && (this.isSulking(c) ||
          (c.job !== JobType.Idle && c.job !== JobType.Wander && c.job !== JobType.Guard))) continue;
      if (this.isMusterFighter(c) && this.guardBanner(c, tile) && bySpell)
        c.speedBuff = Math.max(c.speedBuff, 4);
    }
    this.hud.sayNow(bySpell ? MENTOR_LINES.callToArms : MENTOR_LINES.rallyPlanted);
    this.saveNow();
  }

  private musterAt(x: number, y: number): void {
    if (this.mana < this.manaPrice(CALL_TO_ARMS_COST)) {
      this.deny('Not enough mana to Call to Arms.');
      return;
    }
    const tile = this.grid.get(x, y);
    const claimed = tile && (tile.kind === TileKind.Claimed || tile.kind === TileKind.Heart);
    if (!claimed) {
      this.deny('Call to Arms needs claimed land.');
      this.callArmed = true;
      return;
    }
    if (tile.rally) {
      this.deny('The banner is already here. Choose another tile.');
      return;
    }
    this.callArmed = false;
    this.hud.setSpellArmed('callToArms', false);
    this.mana -= this.manaPrice(CALL_TO_ARMS_COST);
    this.plantBanner(x, y, true);
  }

  private focusKeepPoint(kind: 'heart' | 'fight' | 'portal'): void {
    let x = this.grid.heartPos.x;
    let y = this.grid.heartPos.y;
    if (kind === 'portal') {
      const claimed = this.grid.tiles.find((t) => t.room === RoomType.Portal && t.kind === TileKind.Claimed);
      const any = claimed ?? this.grid.tiles.find((t) => t.room === RoomType.Portal);
      if (any) {
        x = any.x;
        y = any.y;
      } else if (this.grid.portalPos.x) {
        x = this.grid.portalPos.x;
        y = this.grid.portalPos.y;
      } else {
        this.hud.sayNow('No Portal on this map.');
        return;
      }
    } else if (kind === 'fight') {
      let best: Creature | null = null;
      let bestD = Infinity;
      for (const c of this.creatures) {
        if (!c.alive) continue;
        const fighting =
          c.job === JobType.Fight ||
          (c.isHero && !c.knockedOut) ||
          c.job === JobType.AttackMove;
        if (!fighting) continue;
        const d = Math.hypot(c.x - this.grid.heartPos.x, c.y - this.grid.heartPos.y);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (!best) {
        this.hud.sayNow('No fight to focus.');
        return;
      }
      x = Math.round(best.x);
      y = Math.round(best.y);
    }
    this.focusTile(x, y);
  }

  private needsHealing(c: Creature): boolean {
    return c.hp < c.maxHp || c.knockedOut || c.stunTimer > 0 || c.slowTimer > 0;
  }

  /** Spellbook previews are discarded after each refresh. Only a fresh plan may be executed. */
  private ritualPlan(id: RitualId, tiles = this.grid.countClaimedRoom(RITUALS[id].room)): {hint:string; run?: () => void} {
    const room = RITUALS[id].room;
    if (!tiles) return {hint: 'Need ' + ROOM_NAMES[room]};
    const heart = this.grid.heartPos;
    const distance = (c: Creature) => Math.hypot(c.x-heart.x,c.y-heart.y);
    const nearest = (a: Creature,b: Creature) => distance(a)-distance(b);
    const allies = this.creatures.filter(c => c.alive && !c.isHero && !c.held && !c.isPrisoner && !c.knockedOut);
    const spark = (c: Creature,color: number) =>
      this.renderer.spawnFx(new THREE.Vector3(c.wx,.9,c.wz),color,.7);
    switch (id) {
      case 'collect': {
        const workers = allies.filter(c => c.isWorker && c.goldCarried > 0);
        const free = this.vaultRoom();
        const amount = Math.min(160, 100 + 20*(tiles-1), free, workers.reduce((n,c) => n+c.goldCarried,0));
        if (amount <= 1e-8) return {hint: free <= 1e-8 ? 'Vault full' : 'No cargo'};
        return {hint:'Bank ' + Number(amount.toFixed(2)) + 'g',run:() => {
          let left = amount;
          for (const worker of workers) {
            const n = this.addGold(Math.min(left,worker.goldCarried));
            worker.goldCarried -= n;
            left -= n;
            if (worker.goldCarried <= 0 && worker.job === JobType.Haul) {
              worker.setPath(null);
              worker.job = JobType.Idle;
              worker.jobTarget = null;
            }
            spark(worker,0xffcc59);
            if (left <= 0) break;
          }
        }};
      }
      case 'harvest': {
        const gain = Math.min(10, 6 + tiles-1, this.foodCapacity()-this.hatcheryFood);
        if (gain <= 0) return {hint:'Food full'};
        return {hint:'+' + gain + ' food',run:() => {
          this.hatcheryFood += gain;
          const nest = this.grid.tiles.find(t => t.kind === TileKind.Claimed && t.room === room)!;
          const p = this.grid.tileToWorld(nest.x,nest.y);
          this.renderer.spawnCareSparks(p.x,p.z,'feast',true);
        }};
      }
      case 'rewind': {
        const targets = allies.filter(c => c.skillCooldown > 0 && SKILLS[c.kind])
          .sort((a,b) => b.skillCooldown-a.skillCooldown).slice(0,tiles >= 3 ? 4 : 3);
        if (!targets.length) return {hint:'No cooldowns'};
        return {hint:targets.length + (targets.length === 1 ? ' skill' : ' skills'),run:() => {
          for (const c of targets) {
            c.skillCooldown = Math.max(0,c.skillCooldown-8);
            spark(c,0x58d7ff);
          }
        }};
      }
      case 'sanctuary': {
        const defenders = allies.filter(c => distance(c) <= 5 && c.bulwarkFor <= 0);
        if (!defenders.length) return {hint:'No defenders'};
        return {hint:'Shield ' + defenders.length,run:() => {
          for (const c of defenders) { c.stunTimer = 0; c.bulwarkFor = 6; spark(c,0xffc753); }
        }};
      }
      case 'disarm': {
        const raiders = this.activeRaiders().filter(c => c.attackCooldown < 1.5).sort(nearest).slice(0,3);
        if (!raiders.length) return {hint:'No threats'};
        return {hint:'Disarm ' + raiders.length,run:() => {
          for (const c of raiders) {
            c.attackCooldown = 4;
            if (c.goldCarried > 0) c.slowTimer = Math.max(4,c.slowTimer);
            spark(c,0xbb80ff);
          }
        }};
      }
      case 'gild': {
        if (this.heartHp <= 0 || this.heartHp >= HEART_MAX_HP) return {hint:'No repairs'};
        const repair = Math.min(60, HEART_MAX_HP-this.heartHp, 2*Math.floor(this.spareGold()));
        if (!repair) return {hint:'No spare gold'};
        const price = Math.ceil(repair/2);
        return {hint:price + 'g → ' + Math.ceil(repair) + ' HP',run:() => {
          this.gold -= price;
          this.heartHp += repair;
          this.renderer.setHeartHealth(this.heartHp / HEART_MAX_HP);
          const p = this.grid.tileToWorld(heart.x,heart.y);
          this.renderer.spawnCareSparks(p.x,p.z,'heal',true);
        }};
      }
      case 'ration': {
        if (this.hatcheryFood < 1) return {hint:'Need food'};
        const patients = allies.filter(c => !c.isWorker && c.hunger >= 40 && c.hp < c.maxHp)
          .sort((a,b) => b.hunger-a.hunger || a.hp/a.maxHp-b.hp/b.maxHp)
          .slice(0,Math.min(3,Math.floor(this.hatcheryFood)));
        if (!patients.length) return {hint:'No patients'};
        return {hint:'Feed ' + patients.length,run:() => {
          for (const c of patients) {
            this.hatcheryFood--;
            c.hunger -= 35;
            c.hp = Math.min(c.maxHp,c.hp+20);
            this.renderer.spawnCareSparks(c.wx,c.wz,'feast',true);
          }
        }};
      }
      case 'fracture': {
        const target = this.activeRaiders().filter(c => c.isChampion && c.ward > 0 &&
          this.grid.get(c.x,c.y)?.explored).sort(nearest)[0];
        if (!target) return {hint:'No ward'};
        const amount = Math.min(45,target.ward);
        return {hint:'−' + amount + ' ward',run:() => {
          this.absorbWard(target,amount);
          spark(target,0x68cbff);
        }};
      }
      case 'purify': {
        const group = allies.filter(c => c.slowTimer > 0).sort((a,b) => b.slowTimer-a.slowTimer).slice(0,4);
        if (!group.length) return {hint:'No slows'};
        return {hint:'Free ' + group.length,run:() => {
          for (const c of group) {
            c.slowTimer = 0;
            c.speedBuff = Math.max(5,c.speedBuff);
            spark(c,0x68ffcc);
          }
        }};
      }
      case 'snare': {
        const group = this.activeRaiders().filter(c => distance(c) <= 4 && c.stunTimer < 2.5)
          .sort(nearest).slice(0,3);
        if (!group.length) return {hint:'None in range'};
        return {hint:'Stun ' + group.length,run:() => {
          for (const c of group) {
            c.stunTimer = 2.5;
            spark(c,0xbb80ff);
          }
        }};
      }
    }
  }

  private syncRituals(): void {
    // One grid walk for the entire book. Casting always rechecks live ownership.
    const sizes = new Map<RoomType,number>();
    for (const t of this.grid.tiles) {
      if (t.kind === TileKind.Claimed && t.room) sizes.set(t.room, (sizes.get(t.room) ?? 0) + 1);
    }
    for (const id of Object.keys(RITUALS) as RitualId[]) {
      const cost = this.manaPrice(RITUALS[id].mana);
      const tiles = sizes.get(RITUALS[id].room) ?? 0;
      const plan = this.ritualPlan(id, tiles);
      this.hud.setSpellState(id,{tiles,cost,affordable:this.mana >= cost,missing:Math.max(0,Math.ceil(cost-this.mana)),
        hint:plan.hint,locked:plan.run ? null : plan.hint});
    }
    this.hud.refreshBook();
  }

  private castRitual(id: RitualId): boolean {
    const cost = this.manaPrice(RITUALS[id].mana);
    const plan = this.ritualPlan(id);
    if (!plan.run || this.mana < cost) {
      this.deny(!plan.run ? plan.hint : 'Need ' + cost + ' mana.');
      this.syncRituals();
      return false;
    }
    this.disarmSpells();
    plan.run();
    this.mana -= cost;
    this.audio.play('spell');
    this.hud.sayNow(ROOM_NAMES[RITUALS[id].room] + ' · ' + plan.hint);
    this.refreshInspector();
    this.syncSpellHud();
    this.syncRituals();
    this.saveNow();
    return true;
  }

  private castSpell(spell: SpellId): boolean | void {
    if (this.gameOver || this.hud.isModalOpen()) return false;
    if (Object.prototype.hasOwnProperty.call(RITUALS,spell)) return this.castRitual(spell as RitualId);
    if (spell === 'createWorker') {
      const cost = this.workerCost();
      if (this.gold < cost) {
        this.deny(`Need ${cost} gold to forge a Scrabbler.`);
        return;
      }
      // Prefer the nearest vacant, safe tile connected to the Heart.
      const heart = this.grid.heartPos;
      const occupied = new Set(this.creatures.filter(c => c.alive && !c.held).map(c => c.y * this.grid.width + c.x));
      let sx = heart.x, sy = heart.y;
      for (const t of this.grid.reachableTiles(heart.x, heart.y, {})) {
        if (t.kind !== TileKind.Claimed || t.door !== DoorState.None || t.trap !== TrapType.None ||
            t.room === RoomType.Portal || occupied.has(t.y * this.grid.width + t.x)) continue;
        if (Math.abs(t.x - heart.x) + Math.abs(t.y - heart.y) > 5) continue;
        sx = t.x;
        sy = t.y;
        break;
      }
      this.gold -= cost;
      this.workerCostScale++;
      const c = this.spawnCreature(CreatureKind.Scrabbler, sx, sy);
      c.pulseTint('heal', 0.9);
      c.speedBuff = Math.max(c.speedBuff, 2.5);
      const w = this.grid.tileToWorld(sx, sy);
      this.renderer.spawnFx(new THREE.Vector3(w.x, 0.6, w.z), 0x88ff60, 0.85);
      this.renderer.spawnFx(new THREE.Vector3(w.x, 1.2, w.z), 0xffe080, 0.7);
      this.renderer.spawnCareSparks(w.x, w.z, 'heal', true);
      const next = this.workerCost();
      this.audio.play('spell');
      this.hud.sayNow(
        MENTOR_LINES.workerSpawn.replace('%g', String(cost)).replace('%n', String(next))
      );
      this.hud.say(MENTOR_LINES.worker);
      this.hud.setWorkerCost(next);
      this.saveNow();
      return;
    }
    if (spell === 'speed') {
      if (this.mana < this.manaPrice(SPEED_COST)) {
        this.deny(`Speed needs ${this.manaPrice(SPEED_COST)} mana.`);
        return;
      }
      const recipients = this.creatures.filter(c => c.alive && !c.held && !c.isHero && !c.knockedOut && !c.isPrisoner);
      if (!recipients.length || recipients.every(c => c.hasteFor >= this.hasteDuration() - 0.5 && c.slowTimer <= 0)) {
        this.deny(recipients.length ? 'Haste is already fresh.' : 'No creatures can use Haste.');
        return;
      }
      this.mana -= this.manaPrice(SPEED_COST);
      for (const c of recipients) {
        c.speedBuff = Math.max(c.speedBuff, this.hasteDuration());
        c.slowTimer = 0;
        c.hasteFor = this.hasteDuration();
      }
      this.audio.play('spell');
      this.hud.say(MENTOR_LINES.speed);
      this.saveNow();
      return;
    }
    if (spell === 'lightning') {
      if (this.mana < this.manaPrice(LIGHTNING_COST)) {
        this.deny(`Lightning needs ${this.manaPrice(LIGHTNING_COST)} mana.`);
        return;
      }
      const heroes = this.creatures.filter(
        (c) => c.alive && c.isHero && !c.held && !c.knockedOut && !c.isPrisoner
      );
      if (!heroes.length) {
        this.deny('No heroes in the halls.');
        return;
      }
      this.mana -= this.manaPrice(LIGHTNING_COST);
      // The hero the keeper is reading takes the bolt; otherwise whoever is nearest the Heart
      const watched = this.inspectedHero && heroes.includes(this.inspectedHero) ? this.inspectedHero : null;
      const target =
        watched ??
        heroes.reduce((a, b) => {
          const da = Math.hypot(a.x - this.grid.heartPos.x, a.y - this.grid.heartPos.y);
          const db = Math.hypot(b.x - this.grid.heartPos.x, b.y - this.grid.heartPos.y);
          return da < db ? a : b;
        });
      const from = new THREE.Vector3(
        this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y).x,
        4,
        this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y).z
      );
      this.renderer.spawnLightning(from, new THREE.Vector3(target.wx, 1, target.wz));
      this.renderer.addShake(0.48);
      this.audio.play('lightning');
      const damage = 45 + this.researchRank * 12;
      const next = heroes.filter(o => o !== target && this.withinSight(target,o,2.5))
        .sort((a,b) => Math.hypot(a.x-target.x,a.y-target.y) - Math.hypot(b.x-target.x,b.y-target.y))[0];
      const third = next && this.researchRank >= 2 ? heroes.filter(o =>
        o !== target && o !== next && this.withinSight(next,o,2.5))
        .sort((a,b) => Math.hypot(a.x-next.x,a.y-next.y) - Math.hypot(b.x-next.x,b.y-next.y))[0] : undefined;
      this.applyDamage(target,damage);
      if (next) {
        this.renderer.spawnLightning(new THREE.Vector3(target.wx,1,target.wz),new THREE.Vector3(next.wx,1,next.wz));
        this.applyDamage(next,Math.floor(damage/2));
      }
      if (next && third) {
        this.renderer.spawnLightning(new THREE.Vector3(next.wx,1,next.wz),new THREE.Vector3(third.wx,1,third.wz));
        this.applyDamage(third,Math.floor(damage/4));
      }
      this.hud.say(third ? 'Lightning struck three raiders.' : next ? 'Lightning arced to a second raider.' : MENTOR_LINES.lightning);
      this.saveNow();
      return;
    }
    if (spell === 'heal') {
      if (!this.healUnlocked) {
        this.deny('Heal is sealed. Staff a Library with Gravemages to research it.');
        return;
      }
      const cost = this.manaPrice(30);
      if (this.mana < cost) {
        this.deny(`Heal needs ${cost} mana.`);
        return;
      }
      const wounded = this.creatures.filter(c => c.alive && !c.isHero && !c.isPrisoner && !c.held && this.needsHealing(c));
      if (!wounded.length) {
        this.hud.say('No wounds to mend — for now.');
        return;
      }
      this.mana -= cost;
      let cleansed = 0;
      for (const c of wounded) {
        if (c.slowTimer > 0 || c.stunTimer > 0) cleansed++;
        c.slowTimer = c.stunTimer = 0;
        const emergency = c.knockedOut || c.hp < c.maxHp * 0.25;
        const floor = this.grid.get(c.x,c.y);
        const lair = floor?.kind === TileKind.Claimed && floor.room === RoomType.Lair;
        c.hp = Math.min(c.maxHp, c.hp + 35 + this.researchRank * 8 + (emergency ? 12 : 0) + (lair ? 15 : 0));
        if (c.knockedOut) {
          this.cancelPickup(c);
          this.releaseBed(c);
          c.knockedOut = false;
          c.job = JobType.Idle;
          c.jobTarget = null;
          c.setPath(null);
        }
        c.pulseTint('heal', 1.1);
        this.renderer.spawnCareSparks(c.wx, c.wz, 'heal', false);
      }
      this.audio.play('spell');
      this.hud.sayNow(cleansed ? `Heal reached ${wounded.length}. Cleared slows and stuns on ${cleansed}.` : MENTOR_LINES.heal);
      this.refreshInspector();
      this.saveNow();
      return;
    }
    if (spell === 'caveIn') {
      if (this.caveInArmed) {
        this.caveInArmed = false;
        this.hud.setSpellArmed('caveIn', false);
        this.hud.say('Cave-In dispelled.');
        return;
      }
      if (this.mana < this.manaPrice(CAVEIN_COST)) {
        this.deny(`Cave-In needs ${this.manaPrice(CAVEIN_COST)} mana.`);
        return;
      }
      this.armSpell();
      this.possessArmed = false;
      this.sightArmed = false;
      this.callArmed = false;
      this.caveInArmed = true;
      this.hud.setSpellArmed('caveIn', true);
      this.audio.play('spell');
      this.hud.sayNow(MENTOR_LINES.caveInArm);
      return;
    }
    if (spell === 'summon') {
      this.summonAshreaver();
      return;
    }
    if (spell === 'reveal') {
      if (this.revealArmed) {
        this.revealArmed = false;
        this.hud.setSpellArmed('reveal', false);
        this.hud.say('Sight dispelled.');
        return;
      }
      if (this.mana < this.manaPrice(REVEAL_COST)) {
        this.deny(`Sight needs ${this.manaPrice(REVEAL_COST)} mana.`);
        return;
      }
      this.armSpell();
      this.caveInArmed = false;
      this.hud.setSpellArmed('caveIn', false);
      this.revealArmed = true;
      this.hud.setSpellArmed('reveal', true);
      this.audio.play('spell');
      this.hud.sayNow(MENTOR_LINES.revealArm);
      return;
    }
    if (spell === 'muster') {
      this.musterMinions();
      return;
    }
    if (spell === 'possess') {
      if (this.possessed) {
        this.exitPossession();
        return;
      }
      if (this.possessArmed) {
        this.disarmSpells(true);
        return;
      }
      if (this.mana < this.manaPrice(POSSESS_COST)) {
        this.deny('Not enough mana to Possess.');
        return;
      }
      if (this.held?.isHero) {
        this.deny('Put down the captive before possessing a minion.');
        return;
      }
      // Prefer currently selected / held minion
      const target =
        (this.held && this.held.alive && !this.held.isHero ? this.held : null) ||
        (this.selected && this.selected.alive && !this.selected.isHero ? this.selected : null);
      if (target) {
        if (!this.canPossess(target)) {
          this.deny('Choose a conscious minion to possess.');
          return;
        }
        this.disarmSpells();
        this.mana -= this.manaPrice(POSSESS_COST);
        if (this.held === target) {
          // Resume control at the pickup tile even if the cursor is over a wall.
          Object.assign(target,this.floorPosition(target));
          target.held = false;
          this.held = null;
        }
        this.enterPossession(target);
        return;
      }
      // Arm click-to-possess
      this.armSpell();
      this.sightArmed = false;
      this.callArmed = false;
      this.possessArmed = true;
      this.hud.say(MENTOR_LINES.possessArm);
      this.hud.sayNow('Possess armed — click a minion to ride their senses. Esc exits.');
      return;
    }
    if (spell === 'sight') {
      if (this.sightArmed) {
        this.sightArmed = false;
        this.hud.setSpellArmed('sight', false);
        this.hud.say('Sight dispelled.');
        return;
      }
      if (this.mana < this.manaPrice(SIGHT_COST)) {
        this.deny('Not enough mana for Sight of Evil.');
        return;
      }
      this.armSpell();
      this.sightArmed = true;
      this.callArmed = false;
      this.hud.setSpellArmed('callToArms', false);
      this.possessArmed = false;
      this.hud.setSpellArmed('sight', true);
      this.hud.sayNow(MENTOR_LINES.sightArm);
      return;
    }
    if (spell === 'callToArms') {
      if (this.callArmed) {
        this.callArmed = false;
        this.hud.setSpellArmed('callToArms', false);
        this.hud.say('Call to Arms dispelled.');
        return;
      }
      if (this.mana < this.manaPrice(CALL_TO_ARMS_COST)) {
        this.deny('Not enough mana to Call to Arms.');
        return;
      }
      this.armSpell();
      this.callArmed = true;
      this.sightArmed = false;
      this.hud.setSpellArmed('sight', false);
      this.possessArmed = false;
      this.hud.setSpellArmed('callToArms', true);
      this.hud.sayNow('Call to Arms armed — click claimed land to plant the banner.');
      return;
    }
  }

  /** Research rank 3 — Dread Scholarship — cuts every mana spell by a fifth. */
  private manaPrice(base: number): number {
    return this.researchRank >= 3 ? Math.max(1, Math.round(base * 0.8)) : base;
  }

  /** A minion standing in the Temple soaks part of the next blow on the Heart. */
  private templeWardActive(): boolean {
    return this.creatures.some(c => c.alive && !c.isHero && !c.isPrisoner && c !== this.possessed &&
      c.job === JobType.Pray && !this.isSulking(c) && this.atWorkRoom(c) &&
      this.grid.get(c.x,c.y)?.kind === TileKind.Claimed);
  }

  private maxMana(): number {
    const temple = this.grid.countRoom(RoomType.Temple);
    return MANA_MAX_BASE + Math.floor(this.grid.countClaimed() * 0.5) + temple * TEMPLE_MANA_PER_TILE;
  }



  /** QA/screenshot: multi-room identity + rock/earth/gold + pickaxe swing. */
  preparePass4Shot(): void {
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;

    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.fortified = false;
      t.room = room;
    };

    // Open plaza south/east of heart for rooms
    for (let x = hx - 1; x <= hx + 5; x++) {
      for (let y = hy - 1; y <= hy + 4; y++) {
        claim(x, y);
      }
    }
    // Distinct rooms
    claim(hx + 2, hy, RoomType.Treasury);
    claim(hx + 3, hy, RoomType.Treasury);
    claim(hx + 2, hy + 1, RoomType.Lair);
    claim(hx + 3, hy + 1, RoomType.Lair);
    claim(hx + 2, hy + 2, RoomType.Training);
    claim(hx + 3, hy + 2, RoomType.Training);
    claim(hx + 4, hy, RoomType.Hatchery);
    claim(hx + 4, hy + 1, RoomType.Library);
    claim(hx + 4, hy + 2, RoomType.Portal);

    // Rock | Earth | Gold strip on dig face — unmistakable at overview
    const faceY = hy - 3;
    for (let i = 0; i < 2; i++) {
      const rock = this.grid.get(hx - 1 + i, faceY);
      if (rock) {
        rock.kind = TileKind.Rock;
        rock.fortified = false;
        rock.mark = MarkType.None;
        rock.room = RoomType.None;
        rock.digProgress = 0;
        rock.goldAmount = 0;
      }
    }
    for (let i = 0; i < 2; i++) {
      const earth = this.grid.get(hx + 1 + i, faceY);
      if (earth) {
        earth.kind = TileKind.Earth;
        earth.fortified = false;
        earth.mark = MarkType.Dig;
        earth.digProgress = i === 0 ? 0.4 : 0.15;
        earth.room = RoomType.None;
        earth.goldAmount = 0;
      }
    }
    for (let i = 0; i < 3; i++) {
      const gold = this.grid.get(hx + 3 + i, faceY);
      if (gold) {
        gold.kind = TileKind.Gold;
        gold.goldAmount = 400;
        gold.fortified = false;
        gold.mark = MarkType.Dig;
        gold.digProgress = 0.08;
        gold.room = RoomType.None;
      }
    }
    // Corridor to dig face
    for (let x = hx - 1; x <= hx + 5; x++) {
      claim(x, hy - 2);
    }

    // Workers swinging at earth — force mid-swing pose for evidence shot
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    const digTarget = { x: hx + 1, y: faceY };
    for (let i = 0; i < workers.length; i++) {
      const w = workers[i];
      const tx = hx + (i % 3);
      const ty = hy - 2;
      const world = this.grid.tileToWorld(tx, ty);
      w.x = tx;
      w.y = ty;
      w.wx = world.x + (i - 1) * 0.15;
      w.wz = world.z;
      w.job = JobType.Dig;
      w.jobTarget = digTarget;
      w.workTimer = 0.25;
      w.digAnim = 0.4 + i * 0.35;
      w.setPath(null);
      // Face the dig block and apply one sync so pickaxe is mid-arc
      const tw = this.grid.tileToWorld(digTarget.x, digTarget.y);
      w.mesh.lookAt(tw.x, w.mesh.position.y, tw.z);
      w.syncMesh(this.time + 0.5);
      if (w.selectRing) w.selectRing.visible = true;
    }

    this.gold = Math.max(this.gold, 800);
    this.grid.refreshTorches();
    this.gridDirty = true;
    this.rebuild();
    this.saveNow();

    const focus = this.grid.tileToWorld(hx + 2, hy);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 3, 24, focus.z + 14);
    this.renderer.camera.lookAt(this.camTarget);
  }

  /** QA/screenshot: Lair beds N/M>0 + Hatchery feast toast/pose. */
  preparePass5bShot(): void {
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.fortified = false;
      t.room = room;
    };
    for (let x = hx - 1; x <= hx + 5; x++) {
      for (let y = hy - 1; y <= hy + 4; y++) {
        claim(x, y);
      }
    }
    claim(hx + 2, hy + 1, RoomType.Lair);
    claim(hx + 3, hy + 1, RoomType.Lair);
    claim(hx + 4, hy, RoomType.Hatchery);
    claim(hx + 4, hy + 1, RoomType.Hatchery);
    this.hatcheryFood = 6;
    this.spikeNeedsForRoom(RoomType.Lair);
    this.spikeNeedsForRoom(RoomType.Hatchery);

    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    // Bed sleeper — occupies Lair, regenerating
    if (workers[0]) {
      const w = workers[0];
      const bx = hx + 2;
      const by = hy + 1;
      const world = this.grid.tileToWorld(bx, by);
      w.x = bx;
      w.y = by;
      w.wx = world.x;
      w.wz = world.z;
      w.hp = w.maxHp * 0.45;
      w.sleepNeed = 80;
      w.hunger = 10;
      const key = `${bx},${by}`;
      this.bedOwners.set(key, w.id);
      w.bedKey = key;
      w.job = JobType.Sleep;
      w.jobTarget = { x: bx, y: by };
      w.restHealAcc = 1.7;
      w.setPath(null);
      w.syncMesh(this.time);
      this.renderer.spawnCareSparks(w.wx, w.wz, 'heal', true);
      w.pulseTint('heal', 2.2);
    }
    // Feaster at Hatchery
    if (workers[1]) {
      const w = workers[1];
      const ex = hx + 4;
      const ey = hy;
      const world = this.grid.tileToWorld(ex, ey);
      w.x = ex;
      w.y = ey;
      w.wx = world.x;
      w.wz = world.z;
      w.hunger = 60;
      w.job = JobType.Eat;
      w.jobTarget = { x: ex, y: ey };
      w.eatAnnounced = true;
      w.eatAnim = 2.5;
      w.setPath(null);
      w.syncMesh(this.time);
      this.renderer.spawnCareSparks(w.wx, w.wz, 'feast', true);
      w.pulseTint('feast', 2.2);
    }
    // Third worker still diggable nearby so dig marks don't starve needs demo
    if (workers[2]) {
      const w = workers[2];
      const world = this.grid.tileToWorld(hx + 1, hy + 2);
      w.x = hx + 1;
      w.y = hy + 2;
      w.wx = world.x;
      w.wz = world.z;
      w.hunger = 5;
      w.sleepNeed = 5;
      w.job = JobType.Idle;
      w.setPath(null);
    }

    this.gold = Math.max(this.gold, 800);
    this.grid.refreshTorches();
    this.gridDirty = true;
    this.rebuild();
    this.hud.setTooltip(`(${hx + 2},${hy + 1}) Claimed · Lair · beds ${this.countOccupiedBeds()}/2`);
    this.hud.say(MENTOR_LINES.feasting);
    this.hud.say(MENTOR_LINES.bedClaim);
    this.hud.say(MENTOR_LINES.lairResting);

    const focus = this.grid.tileToWorld(hx + 3, hy + 1);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 2, 22, focus.z + 12);
    this.renderer.camera.lookAt(this.camTarget);
  }

  /** QA/screenshot: Pass 6.1 inspector + Hand hold + mood. */
  preparePass61Shot(): void {
    this.preparePass5bShot();
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    const target = workers[2] ?? workers[0];
    if (target) {
      target.mood = 38;
      target.hunger = 55;
      target.sleepNeed = 40;
      target.hp = target.maxHp * 0.7;
      this.selectCreature(target);
      // Hold a second creature to show Hand carry
      const carry = workers.find((c) => c !== target && c.job !== JobType.Sleep) ?? workers[1];
      if (carry) {
        this.pickUp(carry);
        const focus = this.grid.tileToWorld(target.x, target.y);
        carry.wx = focus.x + 1.2;
        carry.wz = focus.z + 0.4;
        carry.syncMesh(this.time);
      }
      this.refreshInspector();
      const focusW = this.grid.tileToWorld(target.x, target.y);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 18, focusW.z + 11);
      this.renderer.camera.lookAt(this.camTarget);
      this.hud.say(MENTOR_LINES.pickUp);
    }
  }

  /** QA/screenshot: Pass 6.1b slap toast + efficiency in inspector. */
  preparePass61bShot(focus: 'both' | 'slap' | 'efficiency' = 'both'): void {
    this.preparePass5bShot();
    this.tool = 'select';
    this.hud.setActiveTool('select');
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    const target = workers.find((c) => c.job !== JobType.Sleep && c.job !== JobType.Eat) ?? workers[0];
    if (!target) return;
    // Low mood → ~62% efficiency (workEfficiency ≈ 0.5 + 0.17)
    target.mood = 24;
    target.hunger = 70;
    target.sleepNeed = 55;
    target.hp = target.maxHp * 0.65;
    target.efficiencyWarned = true;
    this.held = null;
    for (const c of this.creatures) c.held = false;
    this.selectCreature(target);
    const focusW = this.grid.tileToWorld(target.x, target.y);
    this.camTarget.set(focusW.x, 0, focusW.z);
    this.renderer.camera.position.set(focusW.x + 2, 17, focusW.z + 10);
    this.renderer.camera.lookAt(this.camTarget);
    this.refreshInspector();
    if (focus === 'efficiency') {
      this.hud.sayNow(MENTOR_LINES.sluggishDig);
    } else {
      // Stun + VFX + conclusive slap toast (do not rely on mood bump for inspector %)
      const moodKeep = target.mood;
      this.slap(target);
      target.mood = moodKeep;
      this.refreshInspector();
      if (focus === 'both') {
        // Keep slap line visible; efficiency still on inspector panel
        this.hud.sayNow(MENTOR_LINES.slap);
      }
    }
  }

  /** QA/screenshot: Pass 6.1c — pick+inspector Efficiency + slap toast, no blackout. */
  preparePass61cShot(focus: 'pick' | 'slap' | 'both' = 'both'): void {
    this.preparePass5bShot();
    this.tool = 'select';
    this.hud.setActiveTool('select');
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    const target = workers.find((c) => c.job !== JobType.Sleep && c.job !== JobType.Eat) ?? workers[0];
    if (!target) return;
    // Prove clamps: briefly force garbage then clamp before UI
    target.mood = 24;
    target.hunger = 70;
    target.sleepNeed = 55;
    target.hp = target.maxHp * 0.65;
    target.efficiencyWarned = true;
    target.clampStats();
    this.mana = Math.max(0, this.mana);
    this.held = null;
    for (const c of this.creatures) c.held = false;
    this.pickUp(target);
    const focusW = this.grid.tileToWorld(target.x, target.y);
    target.wx = focusW.x + 0.8;
    target.wz = focusW.z + 0.3;
    target.syncMesh(this.time);
    this.camTarget.set(focusW.x, 0, focusW.z);
    this.renderer.camera.position.set(focusW.x + 2, 17, focusW.z + 10);
    this.renderer.camera.lookAt(this.camTarget);
    this.refreshInspector();
    if (focus === 'pick') {
      this.hud.sayNow(MENTOR_LINES.sluggishDig);
      this.refreshInspector();
      return;
    }
    const moodKeep = target.mood;
    this.slap(target);
    target.mood = moodKeep;
    target.clampStats();
    this.refreshInspector();
    this.hud.sayNow(MENTOR_LINES.slap);
  }

  /** QA/screenshot: Pass 5c louder heal + feast sparks (also usable as heal-only / feast-only). */
  preparePass5cShot(focus: 'both' | 'heal' | 'feast' = 'both'): void {
    this.preparePass5bShot();
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    const sleeper = workers.find((c) => c.job === JobType.Sleep);
    const eater = workers.find((c) => c.job === JobType.Eat);
    if (sleeper && (focus === 'both' || focus === 'heal')) {
      this.renderer.spawnCareSparks(sleeper.wx, sleeper.wz, 'heal', true);
      sleeper.pulseTint('heal', 2.4);
      // Extra burst so a single frame always catches sparks
      for (let i = 0; i < 2; i++) this.renderer.spawnCareSparks(sleeper.wx, sleeper.wz, 'heal', true);
    }
    if (eater && (focus === 'both' || focus === 'feast')) {
      this.renderer.spawnCareSparks(eater.wx, eater.wz, 'feast', true);
      eater.pulseTint('feast', 2.4);
      for (let i = 0; i < 2; i++) this.renderer.spawnCareSparks(eater.wx, eater.wz, 'feast', true);
    }
    if (focus === 'heal' && sleeper) {
      const focusW = this.grid.tileToWorld(sleeper.x, sleeper.y);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 16, focusW.z + 10);
      this.renderer.camera.lookAt(this.camTarget);
      this.hud.say(MENTOR_LINES.lairResting);
    } else if (focus === 'feast' && eater) {
      const focusW = this.grid.tileToWorld(eater.x, eater.y);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 16, focusW.z + 10);
      this.renderer.camera.lookAt(this.camTarget);
      this.hud.say(MENTOR_LINES.feasting);
    }
  }

  /** QA/screenshot: dig-in-progress + claimed stone + Treasury props in frame. */
  preparePass3Shot(): void {
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;

    // Carve a small wing west of heart and claim it
    const wing: Vec2[] = [];
    for (let x = hx - 6; x <= hx - 3; x++) {
      for (let y = hy - 1; y <= hy + 1; y++) {
        const t = this.grid.get(x, y);
        if (!t || t.kind === TileKind.Rock || t.kind === TileKind.Heart) continue;
        t.kind = TileKind.Claimed;
        t.claimedProgress = 1;
        t.mark = MarkType.None;
        t.digProgress = 0;
        t.fortified = false;
        wing.push({ x, y });
      }
    }
    // Treasury on two tiles
    for (const pos of wing.slice(0, 2)) {
      const t = this.grid.get(pos.x, pos.y)!;
      t.room = RoomType.Treasury;
    }
    // Dirt strip waiting to show contrast next to claimed
    for (let y = hy - 1; y <= hy + 1; y++) {
      const t = this.grid.get(hx - 2, y);
      if (t && t.kind !== TileKind.Heart) {
        t.kind = TileKind.Dirt;
        t.room = RoomType.None;
        t.mark = MarkType.None;
      }
    }
    // Dig-in-progress blocks north of corridor
    const digTargets = [
      { x: hx - 1, y: hy - 4 },
      { x: hx, y: hy - 4 },
      { x: hx + 1, y: hy - 4 },
      { x: hx - 1, y: hy - 5 },
    ];
    for (const [i, pos] of digTargets.entries()) {
      const t = this.grid.get(pos.x, pos.y);
      if (!t) continue;
      t.kind = TileKind.Earth;
      t.fortified = false;
      t.mark = MarkType.Dig;
      t.digProgress = i === 1 ? 0.72 : i === 0 ? 0.45 : i === 2 ? 0.28 : 0.12;
      t.room = RoomType.None;
    }
    // Ensure corridor to dig targets is claimed
    for (let y = hy - 3; y <= hy - 1; y++) {
      for (let x = hx - 1; x <= hx + 1; x++) {
        const t = this.grid.get(x, y);
        if (t && t.kind !== TileKind.Heart && t.kind !== TileKind.Rock) {
          if (t.kind === TileKind.Earth || t.kind === TileKind.Gold) {
            t.kind = TileKind.Claimed;
            t.claimedProgress = 1;
            t.mark = MarkType.None;
            t.digProgress = 0;
          }
        }
      }
    }

    // Park workers at dig face
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    for (let i = 0; i < workers.length; i++) {
      const w = workers[i];
      const tx = hx - 1 + (i % 3);
      const ty = hy - 3;
      const world = this.grid.tileToWorld(tx, ty);
      w.x = tx;
      w.y = ty;
      w.wx = world.x;
      w.wz = world.z;
      w.job = JobType.Idle;
      w.jobTarget = digTargets[Math.min(i, digTargets.length - 1)];
      w.workTimer = 0.15;
      w.setPath(null);
      // Show work pose without completing excavation during the shot
      w.job = JobType.Dig;
      if (w.selectRing) w.selectRing.visible = true;
    }

    this.grid.refreshTorches();
    this.gridDirty = true;
    this.rebuild();

    // Keep dig-in-progress blocks visible for evidence (don't let AI finish them instantly)
    for (const [i, pos] of digTargets.entries()) {
      const tile = this.grid.get(pos.x, pos.y);
      if (!tile) continue;
      tile.kind = TileKind.Earth;
      tile.mark = MarkType.Dig;
      tile.digProgress = i === 1 ? 0.72 : i === 0 ? 0.48 : i === 2 ? 0.3 : 0.15;
      tile.fortified = false;
    }
    this.rebuild();
    // Spawn dust near dig face
    for (const pos of digTargets.slice(0, 2)) {
      const w = this.grid.tileToWorld(pos.x, pos.y);
      this.renderer.spawnDigDebris(w.x, w.z, 0xc08040);
    }

    // Frame the action
    const focus = this.grid.tileToWorld(hx - 2, hy - 2);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 5, 26, focus.z + 16);
    this.renderer.camera.lookAt(this.camTarget);
  }

  /** QA: sustained dig load — many marks + diggers, no context-loss expected. */
  preparePass62aStabShot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    // Claim a work yard
    for (let y = hy - 5; y <= hy + 2; y++) {
      for (let x = hx - 4; x <= hx + 4; x++) {
        const t = this.grid.get(x, y);
        if (!t || t.kind === TileKind.Heart || t.kind === TileKind.Rock) continue;
        if (t.kind === TileKind.Earth || t.kind === TileKind.Gold || t.kind === TileKind.Dirt) {
          t.kind = TileKind.Claimed;
          t.claimedProgress = 1;
          t.mark = MarkType.None;
          t.digProgress = 0;
        }
      }
    }
    // Ring of dig marks
    const digs: Array<{ x: number; y: number }> = [];
    for (let x = hx - 5; x <= hx + 5; x++) {
      digs.push({ x, y: hy - 6 });
      digs.push({ x, y: hy + 4 });
    }
    for (let y = hy - 5; y <= hy + 3; y++) {
      digs.push({ x: hx - 5, y });
      digs.push({ x: hx + 5, y });
    }
    for (const pos of digs) {
      const t = this.grid.get(pos.x, pos.y);
      if (!t || t.kind === TileKind.Heart || t.kind === TileKind.Rock) continue;
      t.kind = TileKind.Earth;
      t.fortified = false;
      t.mark = MarkType.Dig;
      t.digProgress = 0.15 + Math.random() * 0.35;
      t.room = RoomType.None;
    }
    // Extra workers for dig pressure
    while (this.creatures.filter((c) => c.alive && c.isWorker).length < 6) {
      this.spawnCreature(CreatureKind.Scrabbler, hx + 1, hy + 1);
    }
    const workers = this.creatures.filter((c) => c.alive && c.isWorker);
    for (let i = 0; i < workers.length; i++) {
      const w = workers[i];
      const target = digs[i % digs.length];
      const stand = this.grid.findPathAdjacent(hx, hy, target.x, target.y);
      const world = this.grid.tileToWorld(hx + (i % 3) - 1, hy - 1);
      w.wx = world.x;
      w.wz = world.z;
      w.x = hx + (i % 3) - 1;
      w.y = hy - 1;
      w.job = JobType.Dig;
      w.jobTarget = target;
      w.workTimer = 0.1;
      if (stand) w.setPath(stand);
      w.mood = 80;
    }
    this.requestStructuralRebuild();
    this.rebuild();
    this.renderer.setDigLoad(true);
    this.hud.sayNow('Stab dig load — watch for Graphics hiccup. Should stay solid.');
    const focus = this.grid.tileToWorld(hx, hy - 3);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 6, 28, focus.z + 18);
    this.renderer.camera.lookAt(this.camTarget);
  }

  /** QA: portal composition + Gravemage research + fighter training. */
  preparePass62Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
    };
    for (let y = hy - 2; y <= hy + 3; y++) {
      for (let x = hx - 3; x <= hx + 5; x++) claim(x, y);
    }
    claim(hx - 2, hy + 1, RoomType.Lair);
    claim(hx - 1, hy + 1, RoomType.Lair);
    claim(hx, hy + 1, RoomType.Lair);
    claim(hx + 1, hy + 1, RoomType.Lair);
    claim(hx - 2, hy + 2, RoomType.Hatchery);
    claim(hx - 1, hy + 2, RoomType.Hatchery);
    claim(hx + 2, hy + 1, RoomType.Training);
    claim(hx + 3, hy + 1, RoomType.Training);
    claim(hx + 2, hy + 2, RoomType.Training);
    claim(hx + 3, hy + 2, RoomType.Training);
    claim(hx + 4, hy + 1, RoomType.Library);
    claim(hx + 5, hy + 1, RoomType.Library);
    claim(hx + 4, hy + 2, RoomType.Library);
    claim(hx + 5, hy + 2, RoomType.Library);
    claim(hx + 4, hy - 1, RoomType.Portal);
    claim(hx + 5, hy - 1, RoomType.Portal);
    this.hatcheryFood = 12;
    this.gold = 400;
    // Force composition recruits
    const portalSpawn = this.grid.tileToWorld(hx + 4, hy);
    void portalSpawn;
    if (!this.creatures.some((c) => c.kind === CreatureKind.Skitterwing && c.alive)) {
      this.spawnCreature(CreatureKind.Skitterwing, hx + 3, hy);
      this.attracted.skitterwing = true;
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Rattlekin && c.alive)) {
      const r = this.spawnCreature(CreatureKind.Rattlekin, hx + 2, hy + 1);
      r.trainNeed = 60;
      r.job = JobType.Train;
      r.jobTarget = { x: hx + 2, y: hy + 1 };
      r.trainingProgress = 7.2;
      r.level = 1;
      this.attracted.rattlekin = true;
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Emberling && c.alive)) {
      this.spawnCreature(CreatureKind.Emberling, hx + 3, hy + 2);
      this.attracted.emberling = true;
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Gravemage && c.alive)) {
      const g = this.spawnCreature(CreatureKind.Gravemage, hx + 4, hy + 1);
      g.job = JobType.Research;
      g.jobTarget = { x: hx + 4, y: hy + 1 };
      this.attracted.gravemage = true;
    }
    this.researchProgress = 88;
    this.researchRank = 0;
    this.healUnlocked = false;
    this.requestStructuralRebuild();
    this.rebuild();
    this.hud.sayNow('A Gravemage has entered the Underkeep.');
    this.hud.say(MENTOR_LINES.gravemage);
    const focus = this.grid.tileToWorld(hx + 2, hy + 1);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 4, 24, focus.z + 14);
    this.renderer.camera.lookAt(this.camTarget);
    // Select training fighter for inspector
    const fighter = this.creatures.find((c) => c.alive && c.kind === CreatureKind.Rattlekin);
    if (fighter) this.selectCreature(fighter);
  }

  /** QA/screenshot: doors + sentry trap + Guard/rally. */
  preparePass63Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
      t.fortified = false;
    };
    for (let y = hy - 3; y <= hy + 3; y++) {
      for (let x = hx - 3; x <= hx + 5; x++) claim(x, y);
    }
    // Keep Portal/Library/Training intact for non-regression
    claim(hx + 2, hy + 1, RoomType.Training);
    claim(hx + 3, hy + 1, RoomType.Training);
    claim(hx + 4, hy + 1, RoomType.Library);
    claim(hx + 5, hy + 1, RoomType.Library);
    claim(hx + 4, hy - 1, RoomType.Portal);
    claim(hx + 5, hy - 1, RoomType.Portal);
    claim(hx - 2, hy + 1, RoomType.Lair);
    claim(hx - 1, hy + 1, RoomType.Lair);
    claim(hx - 2, hy + 2, RoomType.Hatchery);
    claim(hx + 2, hy + 2, RoomType.Guard);
    claim(hx + 3, hy + 2, RoomType.Guard);

    // Corridor walls so door mouths read clearly
    for (const [x, y] of [
      [hx, hy - 2],
      [hx + 1, hy - 2],
      [hx - 1, hy - 2],
      [hx + 2, hy - 2],
    ] as const) {
      const wall = this.grid.get(x, y);
      if (wall && wall.kind !== TileKind.Heart) {
        wall.kind = TileKind.Earth;
        wall.fortified = true;
        wall.room = RoomType.None;
        wall.door = DoorState.None;
      }
    }
    // Open corridor mouth with closed door
    claim(hx, hy - 1);
    claim(hx + 1, hy - 1);
    const doorTile = this.grid.get(hx, hy - 1)!;
    doorTile.door = DoorState.Closed;
    // Open door variant next to it for visual contrast
    const doorOpen = this.grid.get(hx + 1, hy - 1)!;
    doorOpen.door = DoorState.Open;
    // Sentry on approach tile
    claim(hx, hy - 3);
    claim(hx + 1, hy - 3);
    claim(hx, hy - 4);
    const sentry = this.grid.get(hx, hy - 3)!;
    sentry.trap = TrapType.Sentry;
    // Rally flag in Guard plaza
    const rally = this.grid.get(hx + 2, hy)!;
    claim(hx + 2, hy);
    rally.rally = true;

    this.hatcheryFood = 8;
    this.gold = 900;
    // Hero approaching door (blocked)
    const hero = this.spawnCreature(CreatureKind.HeroKnight, hx, hy - 4);
    hero.job = JobType.Fight;
    hero.jobTarget = { ...this.grid.heartPos };
    // Fighter holding rally / Guard
    if (!this.creatures.some((c) => c.kind === CreatureKind.Rattlekin && c.alive)) {
      this.spawnCreature(CreatureKind.Rattlekin, hx + 2, hy + 2);
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Emberling && c.alive)) {
      this.spawnCreature(CreatureKind.Emberling, hx + 3, hy + 2);
    }
    for (const c of this.creatures) {
      if (!c.alive || c.isHero || c.isWorker) continue;
      if (c.kind === CreatureKind.Rattlekin || c.kind === CreatureKind.Emberling) {
        const world = this.grid.tileToWorld(hx + 2, hy);
        c.x = hx + 2;
        c.y = hy;
        c.wx = world.x + (c.kind === CreatureKind.Emberling ? 0.35 : -0.2);
        c.wz = world.z;
        c.job = JobType.Guard;
        c.jobTarget = { x: hx + 2, y: hy };
        c.setPath(null);
        c.syncMesh(this.time);
      }
    }
    // Keep a Gravemage researching so Library doesn't regress
    if (!this.creatures.some((c) => c.kind === CreatureKind.Gravemage && c.alive)) {
      const g = this.spawnCreature(CreatureKind.Gravemage, hx + 4, hy + 1);
      g.job = JobType.Research;
      g.jobTarget = { x: hx + 4, y: hy + 1 };
    }
    this.requestStructuralRebuild();
    this.rebuild();
    this.hud.sayNow('Doors sealed. Sentry armed. Rally flies — hold the line!');
    this.hud.say(MENTOR_LINES.doorBuilt);
    this.hud.say(MENTOR_LINES.sentryBuilt);
    this.hud.say(MENTOR_LINES.rallyPlanted);
    this.hud.setTooltip(`(${hx},${hy - 1}) Claimed · Door (closed)`);
    const focus = this.grid.tileToWorld(hx + 1, hy - 1);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 2, 22, focus.z + 13);
    this.renderer.camera.lookAt(this.camTarget);
    const guard = this.creatures.find((c) => c.alive && c.kind === CreatureKind.Rattlekin);
    if (guard) this.selectCreature(guard);
  }


  /** QA/screenshot: Pass 6.5 fog of war and/or idle auto-fortify. */

  /** QA/screenshot: lava + bridges + possess + payday (Pass 7.1). */
  preparePass71Shot(focus: 'lava' | 'bridge' | 'possess' | 'payday' | 'both' = 'both'): void {
    this.hud.hideOverlay();
    this.exitPossession(true);
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
      t.fortified = false;
      t.explored = true;
      t.goldAmount = 0;
    };

    // Plaza
    for (let y = hy - 2; y <= hy + 2; y++) {
      for (let x = hx - 2; x <= hx + 3; x++) claim(x, y);
    }
    claim(hx + 2, hy, RoomType.Treasury);
    claim(hx + 3, hy, RoomType.Treasury);
    claim(hx + 2, hy + 1, RoomType.Lair);
    claim(hx + 3, hy + 1, RoomType.Training);
    claim(hx + 2, hy + 2, RoomType.Library);
    claim(hx + 3, hy + 2, RoomType.Portal);
    claim(hx - 2, hy + 1, RoomType.Hatchery);
    claim(hx - 1, hy + 1, RoomType.Guard);

    // Open claimed lip south of plaza (no gold wall blocking the lava view)
    for (let x = hx - 1; x <= hx + 4; x++) {
      claim(x, hy + 3);
    }
    // Lava river south of plaza — unmistakable vs gold
    for (let x = hx - 1; x <= hx + 4; x++) {
      for (let y = hy + 4; y <= hy + 6; y++) {
        const t = this.grid.get(x, y);
        if (!t || t.kind === TileKind.Heart) continue;
        t.kind = TileKind.Lava;
        t.room = RoomType.None;
        t.goldAmount = 0;
        t.fortified = false;
        t.mark = MarkType.None;
        t.explored = true;
        t.digProgress = 0;
      }
    }
    // Far bank claimed so bridges connect
    for (let x = hx; x <= hx + 3; x++) {
      claim(x, hy + 7);
      claim(x, hy + 8);
    }
    // Gold vein nearby to prove lava ≠ gold
    for (const [x, y] of [
      [hx + 5, hy + 1],
      [hx + 5, hy + 2],
      [hx + 6, hy + 1],
    ] as const) {
      const g = this.grid.get(x, y);
      if (!g) continue;
      g.kind = TileKind.Gold;
      g.goldAmount = 400;
      g.explored = true;
      g.fortified = false;
      g.room = RoomType.None;
    }
    // Water pocket west
    for (const [x, y] of [
      [hx - 4, hy],
      [hx - 4, hy + 1],
      [hx - 5, hy],
    ] as const) {
      const w = this.grid.get(x, y);
      if (!w) continue;
      w.kind = TileKind.Water;
      w.explored = true;
      w.room = RoomType.None;
      w.goldAmount = 0;
    }
    claim(hx - 3, hy);
    claim(hx - 3, hy + 1);

    // Pre-build one wood + one stone bridge over lava
    const wood = this.grid.get(hx + 1, hy + 4);
    if (wood) {
      wood.kind = TileKind.BridgeWood;
      wood.explored = true;
    }
    const stone = this.grid.get(hx + 2, hy + 5);
    if (stone) {
      stone.kind = TileKind.BridgeStone;
      stone.explored = true;
    }
    // Leave a gap of open lava at hx+3, hy+4 for Scrabbler block visual

    // Non-regression door/sentry/rally
    claim(hx, hy - 1);
    this.grid.get(hx, hy - 1)!.door = DoorState.Closed;
    claim(hx - 1, hy - 2);
    this.grid.get(hx - 1, hy - 2)!.trap = TrapType.Sentry;
    this.grid.get(hx - 1, hy + 1)!.rally = true;

    this.hatcheryFood = 6;
    this.gold = focus === 'payday' ? 12 : 900;
    this.mana = 80;
    this.healUnlocked = true;
    this.wageAcc = PAYDAY_INTERVAL - 1.2;

    // Units
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    while (workers.length < 3) workers.push(this.spawnCreature(CreatureKind.Scrabbler, hx, hy));
    for (let i = 0; i < workers.length; i++) {
      const w = workers[i];
      const world = this.grid.tileToWorld(hx - 1 + (i % 2), hy);
      w.x = hx - 1 + (i % 2);
      w.y = hy;
      w.wx = world.x;
      w.wz = world.z;
      w.job = JobType.Idle;
      w.setPath(null);
      w.held = false;
      w.mood = 70;
    }

    let ember = this.creatures.find((c) => c.kind === CreatureKind.Emberling && c.alive);
    if (!ember) ember = this.spawnCreature(CreatureKind.Emberling, hx + 1, hy + 3);
    {
      const world = this.grid.tileToWorld(hx + 1, hy + 3);
      ember.x = hx + 1;
      ember.y = hy + 3;
      ember.wx = world.x;
      ember.wz = world.z;
      ember.job = JobType.Idle;
      ember.setPath(null);
      ember.mood = 75;
    }

    let rattler = this.creatures.find((c) => c.kind === CreatureKind.Rattlekin && c.alive);
    if (!rattler) rattler = this.spawnCreature(CreatureKind.Rattlekin, hx, hy + 1);
    rattler.mood = 70;
    rattler.goldCarried = 0;

    if (!this.creatures.some((c) => c.kind === CreatureKind.Gravemage && c.alive)) {
      this.spawnCreature(CreatureKind.Gravemage, hx + 2, hy + 2);
    }

    this.grid.revealFromTerritory();
    this.requestStructuralRebuild();
    this.rebuild();
    this.fogDirty = false;
    this.marksDirty = false;

    if (focus === 'possess') {
      this.mana = Math.max(this.mana, POSSESS_COST + 10);
      this.enterPossession(ember);
      // Re-assert after any portal recruit toasts
      setTimeout(() => {
        try { this.hud.sayNow(MENTOR_LINES.possess); } catch { /* ignore */ }
      }, 0);
    }
    if (focus === 'lava' || focus === 'bridge' || focus === 'both') {
      this.hud.say(MENTOR_LINES.lava);
      this.hud.say(MENTOR_LINES.bridgeWood);
    }
    if (focus === 'payday') {
      this.gold = 8;
      this.wageAcc = PAYDAY_INTERVAL;
      this.payWages(0.01);
      this.hud.setTooltip('Payday — empty Treasury crashes moods');
    } else if (focus === 'lava') {
      const focusW = this.grid.tileToWorld(hx + 2, hy + 5);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 16, focusW.z + 11);
      this.hud.setTooltip('Lava hazards · bridges · gold vein contrast');
    } else if (focus === 'bridge') {
      const focusW = this.grid.tileToWorld(hx + 1, hy + 5);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 1, 14, focusW.z + 10);
      this.hud.setTooltip('Wooden + stone bridges over lava');
    } else if (focus === 'possess') {
      this.hud.setTooltip('Possession — FP follow · WASD move · Esc exits');
    } else {
      const focusW = this.grid.tileToWorld(hx + 1, hy + 4);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 18, focusW.z + 12);
      this.hud.setTooltip('Pass 7.1 — lava · bridges · possess · payday');
      this.hud.sayNow('Pass 7.1 live — lava burns, bridges span, Possess rides, payday bites.');
    }
    this.renderer.camera.lookAt(this.camTarget.x, 0, this.camTarget.z);
  }


  /** QA/screenshot: Pass 7.2 minimap, mission, Workshop craft, Scrabbler polish. */
  preparePass72Shot(focus: 'minimap' | 'mission' | 'workshop' | 'worker' | 'both' = 'both'): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
      t.fortified = false;
      t.explored = true;
    };

    for (let y = hy - 3; y <= hy + 4; y++) {
      for (let x = hx - 3; x <= hx + 5; x++) claim(x, y);
    }
    // Non-regression: lava/bridge strip + FoW contrast
    for (let x = hx - 1; x <= hx + 3; x++) {
      const lava = this.grid.get(x, hy + 5);
      if (lava && lava.kind !== TileKind.Heart) {
        lava.kind = TileKind.Lava;
        lava.room = RoomType.None;
        lava.explored = true;
      }
    }
    const wood = this.grid.get(hx + 1, hy + 5)!;
    wood.kind = TileKind.BridgeWood;
    wood.explored = true;
    const stone = this.grid.get(hx + 2, hy + 5)!;
    stone.kind = TileKind.BridgeStone;
    stone.explored = true;

    claim(hx + 2, hy, RoomType.Treasury);
    claim(hx + 3, hy, RoomType.Treasury);
    claim(hx + 2, hy + 1, RoomType.Lair);
    claim(hx + 3, hy + 1, RoomType.Hatchery);
    claim(hx + 4, hy + 1, RoomType.Training);
    claim(hx + 4, hy, RoomType.Library);
    claim(hx + 5, hy, RoomType.Portal);
    claim(hx - 1, hy + 1, RoomType.Guard);
    claim(hx + 2, hy + 2, RoomType.Workshop);
    claim(hx + 3, hy + 2, RoomType.Workshop);
    claim(hx + 4, hy + 2, RoomType.Workshop);

    // Door + sentry non-regression
    claim(hx, hy - 1);
    this.grid.get(hx, hy - 1)!.door = DoorState.Closed;
    claim(hx, hy - 2);
    this.grid.get(hx, hy - 2)!.trap = TrapType.Sentry;

    // Explored tongue + fog beyond for minimap contrast
    for (let x = hx + 6; x <= hx + 9; x++) {
      const t = this.grid.get(x, hy);
      if (t && t.kind !== TileKind.Heart) {
        t.kind = TileKind.Dirt;
        t.explored = true;
        t.room = RoomType.None;
      }
    }
    for (let x = hx + 10; x <= hx + 14; x++) {
      for (let y = hy - 1; y <= hy + 1; y++) {
        const t = this.grid.get(x, y);
        if (t) t.explored = false;
      }
    }

    this.gold = focus === 'mission' ? 2480 : 900;
    this.goldEver = this.gold;
    this.doorKits = 2;
    this.sentryKits = 1;
    this.wavesCleared = focus === 'mission' ? 2 : 1;
    this.heroWaveSpawned = false;
    this.heroWaveTimer = 40;
    this.mana = 80;
    this.hatcheryFood = 6;
    this.workerCostScale = 1;

    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    while (workers.length < 4) {
      workers.push(this.spawnCreature(CreatureKind.Scrabbler, hx - 1, hy));
    }
    // Crafting Scrabblers at Workshop
    for (let i = 0; i < Math.min(2, workers.length); i++) {
      const w = workers[i];
      const wx = hx + 2 + i;
      const wy = hy + 2;
      const world = this.grid.tileToWorld(wx, wy);
      w.x = wx;
      w.y = wy;
      w.wx = world.x;
      w.wz = world.z;
      w.job = JobType.Craft;
      w.jobTarget = { x: wx, y: wy };
      w.workTimer = 3 + i;
      w.setPath(null);
    }

    if (!this.creatures.some((c) => c.kind === CreatureKind.Rattlekin && c.alive)) {
      this.spawnCreature(CreatureKind.Rattlekin, hx - 1, hy + 1);
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Emberling && c.alive)) {
      const ember = this.spawnCreature(CreatureKind.Emberling, hx + 1, hy + 5);
      ember.job = JobType.Idle;
    }

    this.grid.revealFromTerritory();
    this.requestStructuralRebuild();
    this.rebuild();
    this.updateMinimap();
    this.syncMissionHud();

    if (focus === 'mission') {
      this.hud.showOverlay(
        'Mission Briefing',
        `Survive ${WIN_WAVES} hero waves — OR gather ${GOLD_WIN_THRESHOLD} gold. Heart must stand.`,
        'Begin'
      );
      this.hud.sayNow(MENTOR_LINES.missionBrief.replace('%w', String(WIN_WAVES)).replace('%g', String(GOLD_WIN_THRESHOLD)));
      this.hud.setTooltip(`Mission W${this.wavesCleared}/${WIN_WAVES} · Gold ${this.gold}/${GOLD_WIN_THRESHOLD}`);
    } else if (focus === 'workshop') {
      this.hud.sayNow(MENTOR_LINES.workshopBuilt);
      this.hud.say(MENTOR_LINES.craftBusy);
      this.hud.setTooltip('Workshop — Scrabblers craft Door/Sentry kits');
      const focusW = this.grid.tileToWorld(hx + 3, hy + 2);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 16, focusW.z + 11);
    } else if (focus === 'worker') {
      const cost = this.workerCost();
      this.gold = Math.max(this.gold, cost + 50);
      this.castSpell('createWorker');
      this.hud.setTooltip(`Create Scrabbler — ${cost}g · cost scales`);
    } else if (focus === 'minimap') {
      this.hud.sayNow('Minimap — explored claim glow, Heart marker, fog beyond.');
      this.hud.setTooltip('Minimap · explored / claimed / Heart');
      const focusW = this.grid.tileToWorld(hx + 2, hy + 1);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 3, 22, focusW.z + 14);
    } else {
      this.hud.sayNow('Pass 7.2 — minimap, mission win, Workshop kits, Scrabbler polish.');
      this.hud.say(MENTOR_LINES.workshopBuilt);
      this.hud.setTooltip('Pass 7.2 — minimap · mission · Workshop · Worker');
      const focusW = this.grid.tileToWorld(hx + 2, hy + 2);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 18, focusW.z + 12);
    }
    this.renderer.camera.lookAt(this.camTarget.x, 0, this.camTarget.z);
  }



  private focusCreatureById(id: number): void {
    try {
      const c = this.creatures.find((x) => x.id === id && x.alive && !x.isHero);
      if (!c) return;
      this.selectCreature(c);
      this.focusWorld(c.wx, c.wz);
      this.refreshInspector();
    } catch (err) {
      console.warn('[underkeep] focusCreatureById failed', err);
    }
  }

  private roomDirectory(): RoomRow[] {
    const rooms = new Map<RoomType, { tile: Tile; tiles: number }>();
    for (const tile of this.grid.tiles) {
      if (!tile.explored || tile.kind !== TileKind.Claimed || !tile.room) continue;
      const entry = rooms.get(tile.room);
      if (entry) entry.tiles++;
      else rooms.set(tile.room, {tile,tiles:1});
    }
    return Array.from(rooms, ([id,{tile,tiles}]) => {
      let detail = 'Claimed', fill: number | undefined;
      const meter = (label: string, value: number, cap: number) => {
        detail = `${label} ${Math.floor(value)}/${cap}`;
        fill = value / Math.max(1,cap);
      };
      switch (id) {
        case RoomType.Treasury: {
          meter('Gold', this.gold, this.vaultCap());
          const owed = this.creatures.filter(c => c.alive && c.missedPay && !c.isHero && !c.isPrisoner && !c.isWorker).length;
          if (owed) detail += ` · ${owed} unpaid`;
          break;
        }
        case RoomType.Lair: meter('Beds', this.countOccupiedBeds(), tiles); break;
        case RoomType.Hatchery: meter('Food', this.hatcheryFood, this.foodCapacity(tiles)); break;
        case RoomType.Library:
          meter('Rank ' + this.researchRank, this.researchRank >= RESEARCH_CAP ? 100 : this.researchProgress, 100);
          detail += ' · ' + this.roomStaff(id,JobType.Research).length + ' studying';
          if (this.studySeconds > 0) detail += ' · ' + Math.ceil(this.studySeconds) + 's';
          break;
        case RoomType.Temple: meter('Heart', this.heartHp, HEART_MAX_HP); break;
        case RoomType.Workshop:
          meter('Kits', this.doorKits + this.sentryKits + this.spikeKits, KIT_CAP * 3);
          detail += ' · ' + this.roomStaff(id,JobType.Craft).length + ' crafting';
          break;
        case RoomType.Training:
        case RoomType.CombatPit: meter('Trainees', this.roomStaff(id,JobType.Train).length, tiles); break;
        case RoomType.Guard: meter('On duty', this.roomStaff(id,JobType.Guard).length, tiles); break;
        case RoomType.Graveyard: {
          const next = Math.min(...this.corpses.map(c => (8-c.timer)/this.revivalRate(c.x,c.y)));
          detail = this.corpses.length ? `${this.corpses.length} waiting · next ${Math.ceil(next)}s` : 'Yard empty';
          break;
        }
        case RoomType.Portal: meter('Minions', this.attractedCount(), this.portalCap()); break;
        case RoomType.Casino:
          detail = this.wagersClosed ? 'Closed' : 'Open · ' + this.roomStaff(id,JobType.Gamble).length + ' seated';
          break;
        case RoomType.Prison:
        case RoomType.Torture:
          detail = 'Captives · ' + this.creatures.filter(c => c.alive && c.isPrisoner && this.grid.get(c.x,c.y)?.room === id).length;
          break;
      }
      const group: RoomRow['group'] = [RoomType.Treasury,RoomType.Hatchery,RoomType.Casino,RoomType.Workshop].includes(id)
        ? 'economy' : [RoomType.Guard,RoomType.Lair,RoomType.Training,RoomType.Portal,RoomType.CombatPit].includes(id)
          ? 'forces' : 'arcane';
      return { id, group, name: ROOM_NAMES[id], icon: ROOM_ICONS[id], tiles, detail, fill,
        order: this.roomOrder(tile.x,tile.y)?.action, support: this.supportOrder(tile.x,tile.y)?.action };
    }).sort((a,b) => a.name.localeCompare(b.name));
  }

  private refreshRosterUi(force = false): void {
    try {
      if (!force && !this.hud.isRosterOpen()) return;
      if (this.hud.isRoomDirectoryOpen()) {
        const due = this.paydayDueNow();
        this.hud.updateRooms(this.roomDirectory(), {
          due, reserve:this.reserveWages, short:Math.max(0,Math.ceil(due-this.gold)),
          food:Math.floor(this.hatcheryFood), cap:this.foodCapacity(), mana:Math.floor(this.mana),
          gold:Math.floor(this.spareGold()), kits:this.sentryKits
        });
        return;
      }
      const skillsOpen = this.hud.showingSkills();
      const mode = this.hud.skillMode();
      const role = this.hud.skillRole();
      const rows = this.creatures
        .filter((c) => c.alive && !c.isHero)
        .sort((a, b) => Number(a.isWorker) - Number(b.isWorker) || a.id - b.id)
        .map((c) => {
          const jobRaw = typeof c.job === 'string' ? c.job : 'idle';
          let job =
            c.held
              ? 'Held'
              : c.knockedOut
                ? 'Knocked out'
                : jobRaw === JobType.AttackMove
                  ? 'Attack'
                  : jobRaw === JobType.Pray
                    ? 'Praying'
                    : jobRaw === JobType.DragWounded
                      ? 'Hauling'
                      : jobRaw.charAt(0).toUpperCase() + jobRaw.slice(1);
          if (c.hasTalisman) job += ' ✦';
          const base = SKILLS[c.kind];
          const tactic = TACTICS[c.kind];
          const primary = mode !== 'tactics' && (role === 'all' || role === base?.role);
          const secondary = mode !== 'primary' && (role === 'all' || role === tactic?.role);
          const first = primary && base && skillsOpen ? this.skillPlan(c) : undefined;
          const second = secondary && tactic && skillsOpen && !first?.run ? this.skillPlan(c,true) : undefined;
          const alternate = !!second && (!first || !!second.run);
          const skill = alternate ? tactic : primary ? base : undefined;
          const plan = alternate ? second : first;
          return {
            id: c.id,
            name: `${KIND_NAMES[c.kind] ?? c.kind} Lv${c.level}`,
            level: c.level,
            skill: skill?.name,
            cast: skill && base && plan ? {
              cost:plan.cost, hint:plan.hint, icon:skill.icon, alternate, ready:!!plan.run,
              recovery:100 * (1 - c.skillCooldown/base.cooldown)
            } : undefined,
            skillTime: Math.ceil(c.skillCooldown),
            job,
            hp: c.hp,
            maxHp: c.maxHp,
            mood: c.mood,
            knockedOut: c.knockedOut,
            worker: c.isWorker,
            selected: c.selected,
          };
        });
      this.hud.updateRoster(rows,this.mana);
    } catch (err) {
      console.warn('[underkeep] roster ui failed', err);
    }
  }

  /** QA/screenshot: Pass 7.4 Temple / Combat Pit / roster / flee-drag wounded. */
  preparePass74Shot(
    focus: 'temple' | 'combatPit' | 'roster' | 'flee' | 'both' = 'both'
  ): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
      t.fortified = false;
      t.explored = true;
    };

    for (let y = hy - 3; y <= hy + 5; y++) {
      for (let x = hx - 3; x <= hx + 6; x++) claim(x, y);
    }
    // Keep Pass 7.3 rooms for non-regression
    claim(hx - 2, hy + 3, RoomType.Prison);
    claim(hx - 1, hy + 3, RoomType.Prison);
    claim(hx, hy + 3, RoomType.Torture);
    claim(hx - 2, hy + 5, RoomType.Graveyard);
    claim(hx - 1, hy + 5, RoomType.Graveyard);

    claim(hx + 2, hy, RoomType.Treasury);
    claim(hx + 3, hy, RoomType.Treasury);
    for (let x = hx + 2; x <= hx + 5; x++) {
      for (let y = hy + 1; y <= hy + 2; y++) claim(x, y, RoomType.Lair);
    }
    for (let x = hx - 2; x <= hx; x++) claim(x, hy + 1, RoomType.Hatchery);
    claim(hx + 4, hy, RoomType.Library);
    claim(hx + 5, hy, RoomType.Library);
    claim(hx + 5, hy + 3, RoomType.Portal);
    claim(hx + 2, hy + 3, RoomType.Workshop);
    claim(hx + 3, hy + 1, RoomType.Training);
    claim(hx + 4, hy + 1, RoomType.Training);

    // Temple cluster
    claim(hx + 2, hy + 4, RoomType.Temple);
    claim(hx + 3, hy + 4, RoomType.Temple);
    claim(hx + 4, hy + 4, RoomType.Temple);
    // Combat Pit
    claim(hx + 5, hy + 4, RoomType.CombatPit);
    claim(hx + 5, hy + 5, RoomType.CombatPit);
    claim(hx + 4, hy + 5, RoomType.CombatPit);

    this.gold = 1400;
    this.goldEver = this.gold;
    this.mana = 80;
    this.hatcheryFood = 8;
    this.doorKits = 1;
    this.sentryKits = 1;
    this.wavesCleared = 1;
    this.heroWaveSpawned = true;
    this.heroWaveTimer = 0;

    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    while (workers.length < 3) {
      workers.push(this.spawnCreature(CreatureKind.Scrabbler, hx - 1, hy));
    }

    // Ensure roster variety
    if (!this.creatures.some((c) => c.kind === CreatureKind.Rattlekin && c.alive)) {
      this.spawnCreature(CreatureKind.Rattlekin, hx + 1, hy);
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Emberling && c.alive)) {
      this.spawnCreature(CreatureKind.Emberling, hx + 2, hy);
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Gravemage && c.alive)) {
      this.spawnCreature(CreatureKind.Gravemage, hx + 3, hy);
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Thornwitch && c.alive)) {
      this.spawnCreature(CreatureKind.Thornwitch, hx + 1, hy + 2);
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Bonewretch && c.alive)) {
      this.spawnCreature(CreatureKind.Bonewretch, hx - 1, hy + 5);
    }

    // Prayer demo
    const pray = this.creatures.find((c) => c.kind === CreatureKind.Gravemage && c.alive);
    if (pray) {
      pray.x = hx + 3;
      pray.y = hy + 4;
      const pw = this.grid.tileToWorld(pray.x, pray.y);
      pray.wx = pw.x;
      pray.wz = pw.z;
      pray.mood = 42;
      pray.job = JobType.Pray;
      pray.jobTarget = { x: hx + 3, y: hy + 4 };
      pray.workTimer = 2.8;
      pray.prayerBuff = 12;
      pray.setPath(null);
    }

    // Combat Pit veteran leveling
    const pit = this.creatures.find((c) => c.kind === CreatureKind.Emberling && c.alive);
    if (pit) {
      pit.x = hx + 5;
      pit.y = hy + 4;
      const ww = this.grid.tileToWorld(pit.x, pit.y);
      pit.wx = ww.x;
      pit.wz = ww.z;
      pit.level = 4;
      pit.trainNeed = 80;
      pit.job = JobType.Train;
      pit.jobTarget = { x: hx + 5, y: hy + 4 };
      pit.trainingProgress = 11.2;
      pit.setPath(null);
    }

    // Flee / drag wounded demo
    const wounded = this.creatures.find((c) => c.kind === CreatureKind.Rattlekin && c.alive);
    if (wounded) {
      wounded.x = hx + 1;
      wounded.y = hy + 4;
      const ww = this.grid.tileToWorld(wounded.x, wounded.y);
      wounded.wx = ww.x;
      wounded.wz = ww.z;
      wounded.hp = 1;
      wounded.knockedOut = true;
      wounded.job = JobType.Idle;
      wounded.setPath(null);
    }
    const hauler = workers[0];
    if (hauler && wounded) {
      hauler.x = hx + 1;
      hauler.y = hy + 3;
      const hw = this.grid.tileToWorld(hauler.x, hauler.y);
      hauler.wx = hw.x;
      hauler.wz = hw.z;
      hauler.job = JobType.DragWounded;
      hauler.jobTarget = { x: wounded.x, y: wounded.y };
      hauler.workTimer = 0;
      const path = this.pathFor(hauler, wounded.x, wounded.y);
      if (path) hauler.setPath(path);
    }

    // Fleeing minion toward Lair
    const fleer = this.creatures.find((c) => c.kind === CreatureKind.Thornwitch && c.alive);
    if (fleer) {
      fleer.x = hx;
      fleer.y = hy + 4;
      const fw = this.grid.tileToWorld(fleer.x, fleer.y);
      fleer.wx = fw.x;
      fleer.wz = fw.z;
      fleer.hp = fleer.maxHp * 0.28;
      fleer.job = JobType.Flee;
      fleer.fleeTimer = 3;
      fleer.jobTarget = { x: hx + 3, y: hy + 1 };
      const path = this.pathFor(fleer, hx + 3, hy + 1);
      if (path) fleer.setPath(path);
    }

    this.requestStructuralRebuild();
    this.rebuild();

    const focusW = this.grid.tileToWorld(hx + 3, hy + 4);
    this.camTarget.set(focusW.x, 0, focusW.z);
    this.renderer.camera.position.set(focusW.x + 3, 24, focusW.z + 14);
    this.renderer.camera.lookAt(this.camTarget);

    if (focus === 'temple') {
      const tw = this.grid.tileToWorld(hx + 3, hy + 4);
      this.camTarget.set(tw.x, 0, tw.z);
      this.renderer.camera.position.set(tw.x + 2, 20, tw.z + 12);
      this.renderer.camera.lookAt(this.camTarget);
      if (pray) this.selectCreature(pray);
      this.hud.setTooltip('Temple — prayer mood buff · talisman hook');
      this.hud.sayNow(MENTOR_LINES.praying);
    } else if (focus === 'combatPit') {
      const tw = this.grid.tileToWorld(hx + 5, hy + 4);
      this.camTarget.set(tw.x, 0, tw.z);
      this.renderer.camera.position.set(tw.x + 2, 20, tw.z + 12);
      this.renderer.camera.lookAt(this.camTarget);
      if (pit) this.selectCreature(pit);
      this.hud.setTooltip('Combat Pit — veteran leveling past 4');
      this.hud.sayNow(
        MENTOR_LINES.combatLevelUp.replace('%n', 'Emberling').replace('%l', '5')
      );
    } else if (focus === 'roster') {
      this.refreshRosterUi(true);
      this.hud.openRoster();
      this.hud.sayNow('Creature roster — HP · job · mood. Click to focus.');
    } else if (focus === 'flee') {
      const tw = this.grid.tileToWorld(hx + 1, hy + 3);
      this.camTarget.set(tw.x, 0, tw.z);
      this.renderer.camera.position.set(tw.x + 2, 20, tw.z + 12);
      this.renderer.camera.lookAt(this.camTarget);
      this.hud.setTooltip('Flee / drag wounded → Lair beds');
      this.hud.sayNow(MENTOR_LINES.dragWounded);
    } else {
      this.refreshRosterUi(true);
      this.hud.openRoster();
      this.hud.sayNow('Pass 7.4 — Temple · Combat Pit · Roster · Flee/drag wounded.');
      this.hud.setTooltip('Pass 7.4 — Temple · Combat Pit · Roster · Flee/drag');
    }
  }

  /** QA/screenshot: Pass 7.3 Prison/Torture/Graveyard + room-size efficiency. */
  preparePass73Shot(focus: 'prison' | 'torture' | 'graveyard' | 'efficiency' | 'both' = 'both'): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
      t.fortified = false;
      t.explored = true;
    };

    for (let y = hy - 3; y <= hy + 5; y++) {
      for (let x = hx - 3; x <= hx + 6; x++) claim(x, y);
    }
    // Non-regression: lava/bridge + Workshop
    for (let x = hx - 1; x <= hx + 3; x++) {
      const lava = this.grid.get(x, hy + 6);
      if (lava && lava.kind !== TileKind.Heart) {
        lava.kind = TileKind.Lava;
        lava.room = RoomType.None;
        lava.explored = true;
      }
    }
    const wood = this.grid.get(hx + 1, hy + 6)!;
    wood.kind = TileKind.BridgeWood;
    wood.explored = true;

    claim(hx + 2, hy, RoomType.Treasury);
    claim(hx + 3, hy, RoomType.Treasury);
    // Large contiguous Lair for efficiency tooltip
    for (let x = hx + 2; x <= hx + 5; x++) {
      for (let y = hy + 1; y <= hy + 2; y++) claim(x, y, RoomType.Lair);
    }
    for (let x = hx - 2; x <= hx; x++) claim(x, hy + 1, RoomType.Hatchery);
    for (let x = hx + 4; x <= hx + 6; x++) claim(x, hy, RoomType.Library);
    claim(hx + 5, hy + 3, RoomType.Portal);
    claim(hx - 1, hy + 2, RoomType.Guard);
    claim(hx + 2, hy + 3, RoomType.Workshop);
    claim(hx + 3, hy + 3, RoomType.Workshop);

    // Prison / Torture / Graveyard cluster
    claim(hx - 2, hy + 3, RoomType.Prison);
    claim(hx - 1, hy + 3, RoomType.Prison);
    claim(hx - 2, hy + 4, RoomType.Prison);
    claim(hx, hy + 3, RoomType.Torture);
    claim(hx + 1, hy + 3, RoomType.Torture);
    claim(hx - 2, hy + 5, RoomType.Graveyard);
    claim(hx - 1, hy + 5, RoomType.Graveyard);
    claim(hx, hy + 5, RoomType.Graveyard);

    claim(hx, hy - 1);
    this.grid.get(hx, hy - 1)!.door = DoorState.Closed;
    claim(hx, hy - 2);
    this.grid.get(hx, hy - 2)!.trap = TrapType.Sentry;

    this.gold = 1100;
    this.goldEver = this.gold;
    this.doorKits = 1;
    this.sentryKits = 1;
    this.wavesCleared = 1;
    this.heroWaveSpawned = true;
    this.heroWaveTimer = 0;
    this.mana = 70;
    this.hatcheryFood = 8;
    this.corpses = [
      { x: hx - 1, y: hy + 5, timer: 5, fromHero: true },
      { x: hx, y: hy + 5, timer: 3, fromHero: false },
    ];

    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    while (workers.length < 3) {
      workers.push(this.spawnCreature(CreatureKind.Scrabbler, hx - 1, hy));
    }

    // Clear prior heroes then place KO + prisoner
    for (const c of [...this.creatures]) {
      if (c.isHero) {
        c.alive = false;
        try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
      }
    }
    this.creatures = this.creatures.filter((c) => c.alive);

    const ko = this.spawnCreature(CreatureKind.HeroKnight, hx + 1, hy + 4);
    ko.knockedOut = true;
    ko.hp = 1;
    ko.job = JobType.Idle;
    ko.setPath(null);

    const pris = this.spawnCreature(CreatureKind.HeroArcher, hx - 1, hy + 3);
    this.imprisonCreature(pris, hx - 1, hy + 3);
    pris.convertProgress = focus === 'torture' ? 72 : 35;
    pris.hunger = focus === 'graveyard' ? 92 : 40;

    if (focus === 'torture') {
      // Move prisoner onto Torture for conversion VFX
      this.imprisonCreature(pris, hx, hy + 3);
      pris.convertProgress = 78;
      const tw = this.creatures.find((c) => c.kind === CreatureKind.Thornwitch && c.alive);
      if (!tw) {
        const m = this.spawnCreature(CreatureKind.Thornwitch, hx + 1, hy + 3);
        m.mood = 85;
      }
    }

    if (!this.creatures.some((c) => c.kind === CreatureKind.Bonewretch && c.alive)) {
      if (focus === 'graveyard' || focus === 'both') {
        this.spawnCreature(CreatureKind.Bonewretch, hx - 2, hy + 5);
      }
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Rattlekin && c.alive)) {
      this.spawnCreature(CreatureKind.Rattlekin, hx - 1, hy + 2);
    }

    // Scrabbler dragging KO toward prison
    if (focus === 'prison' || focus === 'both') {
      const w = workers[0];
      const world = this.grid.tileToWorld(hx + 1, hy + 4);
      w.x = hx;
      w.y = hy + 4;
      const ww = this.grid.tileToWorld(w.x, w.y);
      w.wx = ww.x;
      w.wz = ww.z;
      w.job = JobType.DragPrisoner;
      w.jobTarget = { x: ko.x, y: ko.y };
      w.workTimer = 0;
      w.setPath(this.pathFor(w, ko.x, ko.y));
    }

    this.grid.revealFromTerritory();
    this.requestStructuralRebuild();
    this.rebuild();
    this.updateMinimap();
    this.syncMissionHud();

    const lairSz = this.grid.largestContiguousRoom(RoomType.Lair);
    const lairBonus = Math.round(roomSizeEfficiencyBonus(lairSz) * 100);

    if (focus === 'prison') {
      this.hud.sayNow(MENTOR_LINES.prisonBuilt);
      this.hud.say(MENTOR_LINES.heroKnocked);
      this.hud.setTooltip(`Prison — prisoners ${this.creatures.filter((c) => c.isPrisoner).length} · KO ready`);
      const focusW = this.grid.tileToWorld(hx - 1, hy + 3);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 16, focusW.z + 11);
    } else if (focus === 'torture') {
      this.hud.sayNow(MENTOR_LINES.tortureBuilt);
      this.hud.say(MENTOR_LINES.converting);
      this.hud.setTooltip('Torture Chamber — converting captive → Thornwitch');
      const focusW = this.grid.tileToWorld(hx, hy + 3);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 15, focusW.z + 10);
    } else if (focus === 'graveyard') {
      this.hud.sayNow(MENTOR_LINES.graveyardBuilt);
      this.hud.say(MENTOR_LINES.boneRaised);
      this.hud.setTooltip(`Graveyard — corpses ${this.corpses.length} → Bonewretch`);
      const focusW = this.grid.tileToWorld(hx - 1, hy + 5);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 15, focusW.z + 10);
    } else if (focus === 'efficiency') {
      this.hud.sayNow(
        MENTOR_LINES.roomSizeBonus.replace('%n', String(lairSz)).replace('%p', String(lairBonus))
      );
      this.hud.setTooltip(`Lair size ${lairSz} · +${lairBonus}% eff · Hatchery/Library scale too`);
      const focusW = this.grid.tileToWorld(hx + 3, hy + 1);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 18, focusW.z + 12);
    } else {
      this.hud.sayNow('Pass 7.3 — Prison, Torture, Graveyard, room-size efficiency.');
      this.hud.say(MENTOR_LINES.prisonBuilt);
      this.hud.setTooltip(
        `Pass 7.3 — Prison · Torture · Graveyard · Lair size ${lairSz} +${lairBonus}%`
      );
      const focusW = this.grid.tileToWorld(hx - 1, hy + 4);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 2, 18, focusW.z + 12);
    }
    this.renderer.camera.lookAt(this.camTarget.x, 0, this.camTarget.z);
  }

  preparePass65Shot(focus: 'fow' | 'fortify' | 'both' = 'both'): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
      t.fortified = false;
      t.explored = true;
    };

    // Compact heart plaza — leave most of the map fogged
    for (let y = hy - 2; y <= hy + 2; y++) {
      for (let x = hx - 2; x <= hx + 3; x++) claim(x, y);
    }
    // Non-regression rooms (small)
    claim(hx + 2, hy, RoomType.Treasury);
    claim(hx + 3, hy, RoomType.Treasury);
    claim(hx + 2, hy + 1, RoomType.Lair);
    claim(hx + 3, hy + 1, RoomType.Training);
    claim(hx + 2, hy + 2, RoomType.Library);
    claim(hx + 3, hy + 2, RoomType.Portal);
    claim(hx - 2, hy + 1, RoomType.Hatchery);
    claim(hx - 1, hy + 1, RoomType.Guard);

    // Soft earth walls around plaza (fortify candidates) — NOT rock
    for (const [x, y] of [
      [hx - 3, hy],
      [hx - 3, hy + 1],
      [hx - 3, hy - 1],
      [hx + 4, hy],
      [hx + 4, hy + 1],
      [hx + 4, hy - 1],
      [hx, hy + 3],
      [hx + 1, hy + 3],
      [hx + 2, hy + 3],
      [hx, hy - 3],
      [hx + 1, hy - 3],
    ] as const) {
      const wall = this.grid.get(x, y);
      if (!wall || wall.kind === TileKind.Heart) continue;
      wall.kind = TileKind.Earth;
      wall.fortified = false;
      wall.mark = MarkType.None;
      wall.room = RoomType.None;
      wall.goldAmount = 0;
      wall.digProgress = 0;
      wall.explored = true; // wall-face LOS
    }

    // One rock pillar to prove rock stays impassable / not auto-fortified
    const rock = this.grid.get(hx + 5, hy);
    if (rock) {
      rock.kind = TileKind.Rock;
      rock.fortified = false;
      rock.mark = MarkType.None;
      rock.explored = true;
      rock.room = RoomType.None;
    }

    // Dig tongue east into fog so FoW boundary reads clearly
    for (let x = hx + 4; x <= hx + 7; x++) {
      claim(x, hy - 2);
    }
    // Beyond the tongue — force UNEXPLORED dark
    for (let y = 0; y < this.grid.height; y++) {
      for (let x = 0; x < this.grid.width; x++) {
        const t = this.grid.get(x, y)!;
        const near =
          Math.abs(x - hx) <= 4 && Math.abs(y - hy) <= 3
            ? true
            : Math.abs(x - (hx + 5)) <= 2 && Math.abs(y - (hy - 2)) <= 1;
        if (!near && t.kind !== TileKind.Heart) {
          // Keep far tiles fogged even if generator claimed corridor north
          if (t.kind === TileKind.Claimed || t.kind === TileKind.Dirt) {
            t.kind = TileKind.Earth;
            t.claimedProgress = 0;
            t.room = RoomType.None;
          }
          t.explored = false;
          t.mark = MarkType.None;
          t.fortified = false;
        }
      }
    }
    // Re-assert plaza explored + LOS
    this.grid.revealFromTerritory();

    // Door/sentry snippet for non-regression visual
    claim(hx, hy - 1);
    this.grid.get(hx, hy - 1)!.door = DoorState.Closed;
    claim(hx - 1, hy - 2);
    this.grid.get(hx - 1, hy - 2)!.trap = TrapType.Sentry;
    this.grid.get(hx - 1, hy + 1)!.rally = true;

    this.hatcheryFood = 6;
    this.gold = 900;
    this.healUnlocked = true;

    // Workers for auto-fortify
    const workers = this.creatures.filter((c) => c.isWorker && c.alive);
    while (workers.length < 4) {
      workers.push(this.spawnCreature(CreatureKind.Scrabbler, hx, hy));
    }
    for (let i = 0; i < workers.length; i++) {
      const w = workers[i];
      const tx = hx - 1 + (i % 3);
      const ty = hy + (i % 2);
      const world = this.grid.tileToWorld(tx, ty);
      w.x = tx;
      w.y = ty;
      w.wx = world.x;
      w.wz = world.z;
      w.hunger = 5;
      w.sleepNeed = 5;
      w.goldCarried = 0;
      w.job = JobType.Idle;
      w.jobTarget = null;
      w.setPath(null);
      w.held = false;
    }

    // Keep a Gravemage / fighter so Library + combat systems don't vanish
    if (!this.creatures.some((c) => c.kind === CreatureKind.Gravemage && c.alive)) {
      const g = this.spawnCreature(CreatureKind.Gravemage, hx + 2, hy + 2);
      g.job = JobType.Research;
      g.jobTarget = { x: hx + 2, y: hy + 2 };
    }
    if (!this.creatures.some((c) => c.kind === CreatureKind.Rattlekin && c.alive)) {
      this.spawnCreature(CreatureKind.Rattlekin, hx - 1, hy + 1);
    }

    if (focus === 'fortify' || focus === 'both') {
      // Pre-mark a couple walls + force one worker mid-fortify for readable shot
      for (const [x, y] of [
        [hx - 3, hy],
        [hx - 3, hy + 1],
        [hx + 4, hy],
        [hx, hy + 3],
      ] as const) {
        const wt = this.grid.get(x, y);
        if (wt && wt.kind === TileKind.Earth && !wt.fortified) {
          wt.mark = MarkType.Fortify;
          wt.explored = true;
        }
      }
      // One already fortified for contrast
      const done = this.grid.get(hx + 1, hy + 3);
      if (done && done.kind === TileKind.Earth) {
        done.fortified = true;
        done.mark = MarkType.None;
        done.explored = true;
      }
      const w0 = workers[0];
      const target = { x: hx - 3, y: hy };
      const adj = this.grid.tileToWorld(hx - 2, hy);
      w0.x = hx - 2;
      w0.y = hy;
      w0.wx = adj.x;
      w0.wz = adj.z;
      w0.job = JobType.Fortify;
      w0.jobTarget = target;
      w0.workTimer = 0.8;
      w0.setPath(null);
      this.hud.sayNow(MENTOR_LINES.autoFortify);
    }

    if (focus === 'fow' || focus === 'both') {
      this.hud.say(MENTOR_LINES.fog);
      this.hud.sayNow('Fog of war — unexplored earth stays dark until dig/claim.');
    }

    this.requestStructuralRebuild();
    this.rebuild();
    this.fogDirty = false;
    this.marksDirty = false;

    if (focus === 'fortify') {
      const focusW = this.grid.tileToWorld(hx - 2, hy);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 3, 20, focusW.z + 12);
      this.hud.setTooltip(`Idle Scrabblers auto-fortify soft earth · Rock impassable`);
    } else {
      // Pull camera back so fogged periphery is obvious
      const focusW = this.grid.tileToWorld(hx + 2, hy - 1);
      this.camTarget.set(focusW.x, 0, focusW.z);
      this.renderer.camera.position.set(focusW.x + 6, 32, focusW.z + 22);
      this.hud.setTooltip(`Fog of war — explored heart vs dark unexplored`);
    }
    this.renderer.camera.lookAt(this.camTarget);
  }

  /** QA/screenshot: Pass 7 gold-border claimed land, health flowers, gold haul, isometric camera. */
  preparePass7Shot(): void {
    this.hud.hideOverlay();
    this.preparePass4Shot();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    this.gold = 2200;
    // Fresh dirt next to claimed — auto-claim / gold-border contrast
    const dirt = this.grid.get(hx + 1, hy + 3);
    if (dirt && dirt.kind !== TileKind.Heart) {
      dirt.kind = TileKind.Dirt;
      dirt.room = RoomType.None;
      dirt.mark = MarkType.Claim;
      dirt.fortified = false;
    }
    for (const c of this.creatures) {
      if (!c.alive) continue;
      c.clampStats();
      if (c.isWorker) {
        c.goldCarried = 90;
        c.job = JobType.Idle;
        c.hp = c.maxHp * 0.55;
      } else if (!c.isHero) {
        c.hp = c.maxHp * 0.7;
      }
      c.syncMesh(this.time, 0.016);
    }
    const extra = this.spawnCreature(CreatureKind.Rattlekin, hx - 1, hy + 1);
    extra.hp = extra.maxHp * 0.4;
    extra.syncMesh(this.time, 0.016);
    this.rebuild();
    const focus = this.grid.tileToWorld(hx + 1, hy + 1);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 5, 28, focus.z + 18);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Gold-border claimed tiles · health flowers · gold haul');
    this.hud.sayNow('Claimed land wears gold. Flowers measure health. Scrabblers haul the glitter home.');
  }

  /** QA: Pass 10 HUD + sell + slap-work + gem face in view. */
  preparePass10Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const tile = this.grid.get(x, y);
      if (!tile || tile.kind === TileKind.Heart) return;
      tile.kind = TileKind.Claimed;
      tile.room = room;
      tile.mark = MarkType.None;
      tile.digProgress = 0;
      tile.claimedProgress = 1;
      tile.fortified = false;
      tile.explored = true;
    };
    claim(hx + 2, hy, RoomType.Treasury);
    claim(hx + 3, hy, RoomType.Treasury);
    claim(hx + 2, hy + 1, RoomType.Casino);
    claim(hx + 3, hy + 1, RoomType.Casino);
    this.gold = Math.min(this.vaultCap(), Math.max(this.gold, 720));
    this.wageAcc = PAYDAY_INTERVAL - 12;
    const worker = this.creatures.find((c) => c.alive && c.isWorker);
    if (worker) {
      worker.slapWorkBuff = 8;
      worker.goldCarried = 80;
    }
    this.grid.revealAround(hx + 8, hy + 1, 3);
    this.requestStructuralRebuild();
    this.rebuild();
    const focus = this.grid.tileToWorld(hx + 2, hy);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 5, 26, focus.z + 16);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Pass 10 — Heart · payday · vault cap · Wagerden · slap-work');
    this.hud.sayNow('Scrabblers never rest. Sell rooms. Sight peels the fog. The Heart keeps score.');
  }

  /** QA: Dig paint stays on tagged cubes; workers leave a full Heart vault. */
  preparePass101Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    for (const t of this.grid.tiles) {
      if (t.mark === MarkType.Dig) t.mark = MarkType.None;
    }
    this.tool = 'dig';
    this.lastPaint = null;
    for (let i = 0; i < 5; i++) this.applyTool(hx - 1 + i, hy + 3);
    this.gold = this.vaultCap();
    const heartW = this.grid.tileToWorld(hx, hy);
    for (const w of this.creatures) {
      if (!w.alive || !w.isWorker) continue;
      w.goldCarried = 90;
      w.job = JobType.Haul;
      w.jobTarget = { x: hx, y: hy };
      w.setPath(null);
      w.x = hx;
      w.y = hy;
      w.wx = heartW.x;
      w.wz = heartW.z;
    }
    for (let i = 0; i < 48; i++) this.update(0.05);
    const focus = this.grid.tileToWorld(hx + 0.4, hy + 2.1);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 4.2, 21, focus.z + 13.5);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Dig marks stay on the cubes you tagged · full vault, still digging');
    this.hud.sayNow('The vault is full. They keep the gold in their claws and return to the vein.');
  }

  /**
   * Headless guide-loop smoke: mark starting gold, simulate time, sell a room, slap a worker.
   * Used by the QA harness — not player-facing.
   */
  runGuideSmoke(seconds = 16): {
    goldBefore: number;
    goldAfter: number;
    carried: number;
    vaultCap: number;
    soldRefund: number;
    slapBuff: number;
    workerHunger: number;
    workerSleep: number;
    heartHp: number;
    paydayIn: number;
    mined: boolean;
    extraDigMarks: number;
    stuckHaul: number;
    resumedDig: boolean;
  } {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    for (const t of this.grid.tiles) {
      if (t.mark === MarkType.Dig) t.mark = MarkType.None;
    }
    this.tool = 'dig';
    this.lastPaint = null;
    const buried = { x: hx + 4, y: hy };
    this.applyTool(buried.x, buried.y);
    let extraDigMarks = 0;
    for (const t of this.grid.tiles) {
      if (t.mark === MarkType.Dig && (t.x !== buried.x || t.y !== buried.y)) extraDigMarks++;
    }
    const goldBefore = this.gold;
    this.tool = 'dig';
    this.lastPaint = null;
    for (let i = 0; i < 4; i++) this.applyTool(hx + 3, hy - 1 + i);
    for (let i = 0; i < 5; i++) this.applyTool(hx - 1 + i, hy + 3);
    const steps = Math.max(1, Math.ceil(seconds / 0.05));
    for (let i = 0; i < steps; i++) this.update(0.05);
    const carried = this.creatures
      .filter((c) => c.alive && c.isWorker)
      .reduce((sum, c) => sum + c.goldCarried, 0);
    let soldRefund = 0;
    const sx = hx + 1;
    const sy = hy + 1;
    const roomTile = this.grid.get(sx, sy);
    if (roomTile && roomTile.kind === TileKind.Claimed) {
      roomTile.room = RoomType.None;
      this.tool = 'treasury';
      this.lastPaint = null;
      const beforePlace = this.gold;
      this.applyTool(sx, sy);
      this.tool = 'sell';
      this.lastPaint = null;
      const beforeSell = this.gold;
      this.applyTool(sx, sy);
      soldRefund = this.gold - beforeSell;
      void beforePlace;
    }
    const worker = this.creatures.find((c) => c.alive && c.isWorker);
    if (worker) this.slap(worker);
    this.castSightAt(hx + 6, hy - 5);
    const goldAfter = this.gold;
    const mined = goldAfter + carried > goldBefore;

    // Vault-full: workers sitting on the Heart with leftover gold must resume Dig.
    this.gold = this.vaultCap();
    const heartW = this.grid.tileToWorld(hx, hy);
    const retagGold = (x: number, y: number) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart || t.kind === TileKind.Claimed) return;
      t.kind = TileKind.Gold;
      t.goldAmount = 420;
      t.mark = MarkType.Dig;
      t.fortified = false;
      t.digProgress = 0;
      t.room = RoomType.None;
    };
    retagGold(hx + 3, hy);
    retagGold(hx + 3, hy + 1);
    retagGold(hx + 4, hy);
    for (const w of this.creatures) {
      if (!w.alive || !w.isWorker) continue;
      w.goldCarried = Math.max(w.goldCarried, 80);
      w.job = JobType.Haul;
      w.jobTarget = { x: hx, y: hy };
      w.setPath(null);
      w.x = hx;
      w.y = hy;
      w.wx = heartW.x;
      w.wz = heartW.z;
    }
    for (let i = 0; i < 24; i++) this.update(0.05);
    const afterVault = this.creatures.filter((c) => c.alive && c.isWorker);
    const stuckHaul = afterVault.filter((w) => w.job === JobType.Haul).length;
    const resumedDig = afterVault.some((w) => w.job === JobType.Dig || w.job === JobType.Mine);

    return {
      goldBefore,
      goldAfter,
      carried,
      vaultCap: this.vaultCap(),
      soldRefund,
      slapBuff: worker?.slapWorkBuff ?? 0,
      workerHunger: worker?.hunger ?? -1,
      workerSleep: worker?.sleepNeed ?? -1,
      heartHp: this.heartHp,
      paydayIn: Math.max(0, PAYDAY_INTERVAL - this.wageAcc),
      mined,
      extraDigMarks,
      stuckHaul,
      resumedDig,
    };
  }

  /** Headless DK2 Portal rules: found not built, claim to attract, Lair gates the veil. */
  runPortalSmoke(): {
    portalTiles: number;
    dirtUnclaimed: number;
    exploredAtStart: number;
    minionsBeforeClaim: number;
    cannotBuild: boolean;
    cannotSell: boolean;
    claimedTiles: number;
    portalCap: number;
    scoutAfterClaim: number;
    stoppedWithoutLair: number;
    rattlekinAfterRooms: number;
    sacked: boolean;
  } {
    this.hud.hideOverlay();
    const portalTiles = this.grid.tiles.filter((t) => t.room === RoomType.Portal);
    const dirtUnclaimed = portalTiles.filter((t) => t.kind === TileKind.Dirt).length;
    const exploredAtStart = portalTiles.filter((t) => t.explored).length;
    this.portalCooldown = 0;
    for (let i = 0; i < 40; i++) this.update(0.25);
    const minionsBeforeClaim = this.creatures.filter((c) => c.alive && !c.isWorker && !c.isHero).length;

    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const empty = this.grid.get(hx + 1, hy);
    const beforeBuild = empty?.room ?? RoomType.None;
    this.tool = 'portal';
    this.lastPaint = null;
    if (empty) this.applyTool(empty.x, empty.y);
    const cannotBuild = (empty?.room ?? RoomType.None) === beforeBuild;

    const anyPortal = portalTiles[0];
    const beforeSellKind = anyPortal?.kind;
    const beforeSellRoom = anyPortal?.room;
    this.tool = 'sell';
    this.lastPaint = null;
    if (anyPortal) this.applyTool(anyPortal.x, anyPortal.y);
    const cannotSell = !!anyPortal && anyPortal.kind === beforeSellKind && anyPortal.room === beforeSellRoom;

    for (const t of portalTiles) {
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.explored = true;
      t.mark = MarkType.None;
    }
    this.portalCooldown = 0;
    this.attracted = {
      skitterwing: false,
      rattlekin: false,
      emberling: false,
      gravemage: false,
      forgebrute: false,
      ironhide: false,
    };
    this.updatePortal(1);
    const scoutAfterClaim = this.creatures.filter((c) => c.alive && !c.isWorker && !c.isHero).length;
    this.portalCooldown = 0;
    this.updatePortal(1);
    this.updatePortal(1);
    const stoppedWithoutLair = this.creatures.filter((c) => c.alive && !c.isWorker && !c.isHero).length;

    const paintRoom = (x: number, y: number, room: RoomType) => {
      const tile = this.grid.get(x, y);
      if (!tile || tile.kind === TileKind.Heart) return;
      tile.kind = TileKind.Claimed;
      tile.room = room;
      tile.claimedProgress = 1;
      tile.explored = true;
    };
    paintRoom(hx + 1, hy, RoomType.Lair);
    paintRoom(hx + 1, hy + 1, RoomType.Lair);
    paintRoom(hx - 1, hy, RoomType.Hatchery);
    this.hatcheryFood = Math.max(this.hatcheryFood, 6);
    this.portalCooldown = 0;
    this.updatePortal(1);
    const rattlekinAfterRooms = this.creatures.filter((c) => c.alive && c.kind === CreatureKind.Rattlekin).length;

    const fighter = this.creatures.find((c) => c.alive && c.kind === CreatureKind.Rattlekin);
    let sacked = false;
    if (fighter) {
      this.held = fighter;
      fighter.held = true;
      const center = this.grid.get(this.grid.portalPos.x, this.grid.portalPos.y);
      if (center) this.dropHeldAt(center.x, center.y);
      sacked = !fighter.alive;
    }

    return {
      portalTiles: portalTiles.length,
      dirtUnclaimed,
      exploredAtStart,
      minionsBeforeClaim,
      cannotBuild,
      cannotSell,
      claimedTiles: this.grid.countClaimedRoom(RoomType.Portal),
      portalCap: this.portalCap(),
      scoutAfterClaim,
      stoppedWithoutLair,
      rattlekinAfterRooms,
      sacked,
    };
  }

  /** Full loop audit used by the playtest harness. */
  runPlaytestAudit(): {
    unmarkedStaySolid: boolean;
    noTunnelJob: boolean;
    markedGetsDug: boolean;
    workersNoRest: boolean;
    minionNotDigging: boolean;
    minionSeeksBed: boolean;
    noAutoFortify: boolean;
    slapCostsHp: boolean;
    portalStillGated: boolean;
    fortifyCancelStops: boolean;
    flyerPathsHazard: boolean;
    heartHpSaved: boolean;
    jobTargetSaved: boolean;
    zeroWorkerSaveOk: boolean;
  } {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    for (const t of this.grid.tiles) {
      if (t.mark === MarkType.Dig || t.mark === MarkType.Fortify) t.mark = MarkType.None;
    }
    const wall = this.grid.get(hx + 3, hy);
    const buried = this.grid.get(hx + 4, hy);
    if (wall && wall.kind !== TileKind.Heart) {
      wall.kind = TileKind.Earth;
      wall.mark = MarkType.None;
      wall.fortified = false;
      wall.digProgress = 0;
      wall.room = RoomType.None;
    }
    if (buried && buried.kind !== TileKind.Heart) {
      buried.kind = TileKind.Gold;
      buried.goldAmount = 400;
      buried.mark = MarkType.Dig;
      buried.fortified = false;
      buried.digProgress = 0;
      buried.room = RoomType.None;
    }
    for (const w of this.creatures) {
      if (!w.alive || !w.isWorker) continue;
      w.job = JobType.Idle;
      w.jobTarget = null;
      w.setPath(null);
    }
    for (let i = 0; i < 80; i++) this.update(0.05);
    const wallAfter = this.grid.get(hx + 3, hy);
    const unmarkedStaySolid = !!wallAfter && wallAfter.kind === TileKind.Earth && wallAfter.digProgress === 0;
    const noTunnelJob = !this.creatures.some(
      (c) =>
        c.alive &&
        c.isWorker &&
        (c.job === JobType.Dig || c.job === JobType.Mine) &&
        c.jobTarget &&
        c.jobTarget.x === hx + 3 &&
        c.jobTarget.y === hy
    );

    if (wallAfter) wallAfter.mark = MarkType.Dig;
    const stand = this.grid.tileToWorld(hx + 2, hy);
    for (const w of this.creatures) {
      if (!w.alive || !w.isWorker) continue;
      w.job = JobType.Idle;
      w.jobTarget = null;
      w.goldCarried = 0;
      w.setPath(null);
      w.x = hx + 2;
      w.y = hy;
      w.wx = stand.x;
      w.wz = stand.z;
    }
    for (let i = 0; i < 160; i++) this.update(0.05);
    const wallDug = this.grid.get(hx + 3, hy);
    const markedGetsDug =
      !!wallDug &&
      (wallDug.kind === TileKind.Dirt ||
        wallDug.kind === TileKind.Claimed ||
        wallDug.digProgress > 0);

    const workersNoRest = this.creatures
      .filter((c) => c.alive && c.isWorker)
      .every((w) => w.hunger === 0 && w.sleepNeed === 0 && w.job !== JobType.Eat && w.job !== JobType.Sleep);

    const lairTile = this.grid.get(hx + 1, hy);
    if (lairTile && lairTile.kind !== TileKind.Heart) {
      lairTile.kind = TileKind.Claimed;
      lairTile.room = RoomType.Lair;
      lairTile.claimedProgress = 1;
    }
    const spawn = this.grid.tileToWorld(hx, hy);
    void spawn;
    const fighter = this.spawnCreature(CreatureKind.Rattlekin, hx, hy + 1);
    this.seatNewMinion(fighter);
    for (let i = 0; i < 20; i++) this.update(0.05);
    const minionNotDigging = !this.creatures.some(
      (c) => c.alive && !c.isWorker && !c.isHero && (c.job === JobType.Dig || c.job === JobType.Mine)
    );
    const minionSeeksBed =
      fighter.job === JobType.Sleep ||
      fighter.bedKey !== null ||
      (fighter.jobTarget !== null && this.grid.get(fighter.jobTarget.x, fighter.jobTarget.y)?.room === RoomType.Lair);

    const earth = this.grid.get(hx - 3, hy);
    const fortBefore = !!earth?.fortified;
    if (earth && earth.kind === TileKind.Earth) {
      earth.mark = MarkType.None;
      earth.fortified = false;
    }
    for (let i = 0; i < 40; i++) this.update(0.05);
    const noAutoFortify = !!earth && earth.kind === TileKind.Earth && !earth.fortified;
    void fortBefore;

    const worker = this.creatures.find((c) => c.alive && c.isWorker);
    let slapCostsHp = false;
    if (worker) {
      const hp = worker.hp;
      this.slap(worker);
      slapCostsHp = worker.hp < hp && worker.hp >= 1;
    }

    const portalStillGated = this.grid.countRoom(RoomType.Portal) === 9;

    let fortifyCancelStops = false;
    if (earth && earth.kind === TileKind.Earth && worker) {
      earth.mark = MarkType.Fortify;
      earth.fortified = false;
      worker.job = JobType.Fortify;
      worker.jobTarget = { x: earth.x, y: earth.y };
      worker.workTimer = 0.9;
      worker.setPath(null);
      earth.mark = MarkType.None;
      for (let i = 0; i < 20; i++) this.update(0.05);
      fortifyCancelStops = worker.job !== JobType.Fortify && !earth.fortified;
    }

    const lavaA = this.grid.get(hx + 2, hy + 2);
    const lavaB = this.grid.get(hx + 3, hy + 2);
    const far = this.grid.get(hx + 4, hy + 2);
    let flyerPathsHazard = false;
    if (lavaA && lavaB && far) {
      const prevA = { kind: lavaA.kind, room: lavaA.room, fortified: lavaA.fortified };
      const prevB = { kind: lavaB.kind, room: lavaB.room, fortified: lavaB.fortified };
      const prevF = { kind: far.kind, room: far.room, fortified: far.fortified };
      lavaA.kind = TileKind.Lava;
      lavaA.fortified = false;
      lavaA.room = RoomType.None;
      lavaB.kind = TileKind.Lava;
      lavaB.fortified = false;
      lavaB.room = RoomType.None;
      far.kind = TileKind.Claimed;
      far.fortified = false;
      const flyer = this.spawnCreature(CreatureKind.Skitterwing, hx + 1, hy + 2);
      const blocked = this.grid.findPath(flyer.x, flyer.y, far.x, far.y);
      const open = this.grid.findPath(flyer.x, flyer.y, far.x, far.y, { allowHazard: true });
      // Walkers must never be routed across lava; a flyer may be. (On some maps the far tile is
      // also reachable the long way round, so "no walker path at all" is not a fair test.)
      const crossesLava = (path: Vec2[] | null) =>
        !!path && path.some((step) => this.grid.get(step.x, step.y)?.kind === TileKind.Lava);
      flyerPathsHazard =
        !crossesLava(blocked) &&
        !!open &&
        open.length > 1 &&
        !this.grid.isWalkable(lavaA.x, lavaA.y) &&
        this.grid.isWalkable(lavaA.x, lavaA.y, { allowHazard: true });
      flyer.alive = false;
      flyer.mesh.visible = false;
      lavaA.kind = prevA.kind;
      lavaA.room = prevA.room;
      lavaA.fortified = prevA.fortified;
      lavaB.kind = prevB.kind;
      lavaB.room = prevB.room;
      lavaB.fortified = prevB.fortified;
      far.kind = prevF.kind;
      far.room = prevF.room;
      far.fortified = prevF.fortified;
    }

    const hpBefore = this.heartHp;
    this.heartHp = 321;
    const packed = this.buildSave();
    const heartHpSaved = packed.heartHp === 321;
    this.heartHp = hpBefore;

    const saver = this.creatures.find((c) => c.alive && c.isWorker);
    let jobTargetSaved = false;
    if (saver) {
      const prevJob = saver.job;
      const prevTarget = saver.jobTarget;
      saver.job = JobType.Dig;
      saver.jobTarget = { x: hx + 3, y: hy };
      const jobPack = this.buildSave();
      jobTargetSaved = jobPack.creatures.some(
        (c) =>
          c.kind === CreatureKind.Scrabbler &&
          c.job === JobType.Dig &&
          c.jobTarget?.x === hx + 3 &&
          c.jobTarget?.y === hy
      );
      saver.job = prevJob;
      saver.jobTarget = prevTarget;
    }
    const noWorkers = {
      ...packed,
      creatures: packed.creatures.filter((c) => c.kind !== CreatureKind.Scrabbler),
    };
    const zeroWorkerSaveOk = validateSaveReason(noWorkers, this.grid.width, this.grid.height) === null;

    return {
      unmarkedStaySolid,
      noTunnelJob,
      markedGetsDug,
      workersNoRest,
      minionNotDigging,
      minionSeeksBed,
      noAutoFortify,
      slapCostsHp,
      portalStillGated,
      fortifyCancelStops,
      flyerPathsHazard,
      heartHpSaved,
      jobTargetSaved,
      zeroWorkerSaveOk,
    };
  }

  /** QA/screenshot: dirt-with-ore gold + marked-only dig. */
  preparePass109Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    for (const t of this.grid.tiles) {
      if (t.kind === TileKind.Claimed || t.kind === TileKind.Heart) t.explored = true;
    }
    for (let i = 0; i < 5; i++) {
      const g = this.grid.get(hx - 1 + i, hy + 3);
      if (!g) continue;
      g.kind = TileKind.Gold;
      g.goldAmount = 380;
      g.fortified = false;
      g.explored = true;
      g.mark = MarkType.None;
      g.room = RoomType.None;
    }
    const earth = this.grid.get(hx + 3, hy);
    if (earth && earth.kind !== TileKind.Heart) {
      earth.kind = TileKind.Earth;
      earth.mark = MarkType.None;
      earth.explored = true;
    }
    this.rebuild();
    this.updateMinimap();
    const gold = this.grid.tileToWorld(hx + 1, hy + 3);
    this.camTarget.set(gold.x, 1.15, gold.z);
    this.renderer.camera.position.set(gold.x - 1.2, 7.2, gold.z - 8.4);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Gold nuggets in the dirt — Scrabblers chip only tagged blocks');
    this.hud.sayNow(MENTOR_LINES.digTaggedOnly);
  }

  /** QA/screenshot: gold ore from the keeper overview (top of the cubes). */
  preparePass1011Shot(): void {
    this.preparePass109Shot();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const gold = this.grid.tileToWorld(hx + 1, hy + 3);
    this.camTarget.set(gold.x, 1.2, gold.z);
    this.renderer.camera.position.set(gold.x + 4, 22, gold.z + 14);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Gold chunks on the cube tops — same ore from the keeper view');
  }

  /** QA/screenshot: unmarked gold (no lid border) + tagged soil (gold edge, no red square). */
  preparePass1012Shot(): void {
    this.preparePass1011Shot();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    for (let i = -1; i <= 3; i++) {
      const soil = this.grid.get(hx - 3, hy + i);
      if (!soil || soil.kind === TileKind.Heart) continue;
      soil.kind = TileKind.Earth;
      soil.goldAmount = 0;
      soil.fortified = false;
      soil.explored = true;
      soil.mark = MarkType.Dig;
      soil.room = RoomType.None;
    }
    this.rebuild();
    this.updateMinimap();
    const focus = this.grid.tileToWorld(hx - 1, hy + 2);
    this.camTarget.set(focus.x, 1.2, focus.z);
    this.renderer.camera.position.set(focus.x + 5, 22, focus.z + 14);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Tagged soil uses the gold edge — ore cubes keep their chunks');
  }

  /** QA/screenshot: brighter wall-torch pools around the Heart plaza. */
  preparePass1013Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    for (const t of this.grid.tiles) {
      if (t.kind === TileKind.Claimed || t.kind === TileKind.Heart) t.explored = true;
    }
    this.rebuild();
    this.updateMinimap();
    const focus = this.grid.tileToWorld(hx, hy);
    this.camTarget.set(focus.x, 1.1, focus.z);
    this.renderer.camera.position.set(focus.x + 3.5, 16, focus.z + 11);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Torchlight pools — warmer and farther along the walls');
  }

  /** QA/screenshot: torch pools after the light-count hiccup fix. */
  preparePass1014Shot(): void {
    this.preparePass1013Shot();
    this.hud.setTooltip('Fewer torch lights, no bloom — cavern stays lit without the hiccup');
  }

  /** QA/screenshot: every species in a keeper-view lineup. */
  preparePass1015Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const lineup: CreatureKind[] = [
      CreatureKind.Scrabbler,
      CreatureKind.Skitterwing,
      CreatureKind.Rattlekin,
      CreatureKind.Emberling,
      CreatureKind.Gravemage,
      CreatureKind.Thornwitch,
      CreatureKind.Bonewretch,
      CreatureKind.HeroKnight,
      CreatureKind.HeroArcher,
    ];
    const spots: Array<[number, number]> = [
      [-2, 1],
      [-1, 1],
      [0, 1],
      [1, 1],
      [2, 1],
      [-2, -1],
      [-1, -1],
      [1, -1],
      [2, -1],
    ];
    for (let i = 0; i < lineup.length; i++) {
      const [dx, dy] = spots[i];
      const x = hx + dx;
      const y = hy + dy;
      const tile = this.grid.get(x, y);
      if (tile && tile.kind !== TileKind.Heart) {
        tile.kind = TileKind.Claimed;
        tile.room = RoomType.None;
        tile.claimedProgress = 1;
        tile.fortified = false;
        tile.explored = true;
        tile.mark = MarkType.None;
      }
      const c = this.spawnCreature(lineup[i], x, y);
      const w = this.grid.tileToWorld(x, y);
      c.wx = w.x;
      c.wz = w.z;
      c.job = JobType.Idle;
      c.jobTarget = null;
      c.setPath([]);
    }
    this.rebuild();
    this.updateMinimap();
    const mid = this.grid.tileToWorld(hx, hy);
    this.camTarget.set(mid.x, 0.7, mid.z);
    this.renderer.camera.position.set(mid.x + 1.8, 8.5, mid.z + 7.2);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Minions and heroes — each silhouette matches the name');
  }

  /** QA/screenshot: species details — beetle, dragonfly, skeleton, salamander, mage, witch, wretch, knight, archer. */
  preparePass1016Shot(): void {
    for (const c of this.creatures) {
      c.alive = false;
      c.mesh.visible = false;
    }
    this.preparePass1015Shot();
    const mid = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
    this.camTarget.set(mid.x, 0.45, mid.z + 0.6);
    this.renderer.camera.position.set(mid.x + 0.4, 4.4, mid.z + 7.6);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Minions and heroes — beetle, dragonfly, skeleton, salamander, mage, witch, wretch, knight, archer');
  }

  /** QA/screenshot: species-true bodies plus gait / strike pose. */
  preparePass1018Shot(): void {
    this.preparePass1016Shot();
    let i = 0;
    for (const c of this.creatures) {
      if (!c.alive) continue;
      c.moving = i % 2 === 0;
      c.walkCycle = i * 0.9;
      c.attackPulse = i % 2 === 1 ? 0.85 : 0.15;
      i += 1;
    }
    const mid = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
    this.camTarget.set(mid.x, 0.55, mid.z);
    this.renderer.camera.position.set(mid.x + 0.2, 7.2, mid.z + 10.4);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Species motion — each gait and strike matches the body');
  }

  /** QA/screenshot: wind-up, hit, and follow-through on each species. */
  preparePass1019Shot(): void {
    this.preparePass1018Shot();
    let i = 0;
    for (const c of this.creatures) {
      if (!c.alive) continue;
      c.moving = i % 3 === 0;
      c.walkCycle = 0.4 + i * 0.7;
      c.attackPulse = i % 3 === 1 ? 0.92 : i % 3 === 2 ? 0.55 : 0.2;
      i += 1;
    }
    this.hud.setTooltip('Strikes — wind-up, hit, and follow-through per species');
  }

  /** QA/screenshot: fists on tools, elbowed arms, archer draw. */
  preparePass1020Shot(): void {
    this.preparePass1019Shot();
    this.hud.setTooltip('Holds — fists on the tools, elbows in the swing, bow in the left hand');
  }

  /** QA/screenshot: species-true bodies — beetle, dragonfly, skull, salamander, mage, witch, wretch, knight, archer. */
  preparePass1021Shot(): void {
    this.preparePass1016Shot();
    this.hud.hideOverlay();
    this.hud.setTooltip('Minions and heroes — beetle, dragonfly, skull, salamander, mage, witch, wretch, knight, archer');
  }

  /** QA/screenshot: archer — one head in a cowl, recurve in the left fist, arrow in the right. */
  preparePass1022Shot(): void {
    this.preparePass1021Shot();
    this.hud.setTooltip('Archer — one head in a cowl, recurve bow, fletched arrow');
  }

  /** QA/screenshot: living idles and species gaits on the plaza lineup. */
  preparePass1023Shot(): void {
    this.preparePass1018Shot();
    this.hud.hideOverlay();
    this.hud.setTooltip('Living motion — each species idles, walks, and strikes as itself');
  }

  /** QA/screenshot: species-true bodies — beetle, dragonfly, skull, salamander, mage, witch, wretch, knight, archer. */
  preparePass1024Shot(): void {
    this.preparePass1021Shot();
    this.hud.hideOverlay();
    const mid = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
    this.camTarget.set(mid.x, 0.42, mid.z + 0.35);
    this.renderer.camera.position.set(mid.x + 0.15, 3.35, mid.z + 6.2);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Minions and heroes — beetle, dragonfly, skull, salamander, mage, witch, wretch, knight, archer');
  }

  /** QA/screenshot: pass 10.25 species-true bodies on the plaza. */
  preparePass1025Shot(): void {
    this.preparePass1024Shot();
    this.hud.setTooltip('Minions and heroes — beetle, dragonfly, skull, salamander, mage, witch, wretch, knight, archer');
  }

  /** QA/screenshot: the map Portal — buried blot, then claimed gateway. */
  preparePass108Shot(focus: 'buried' | 'claimed' | 'both' = 'both'): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const px = this.grid.portalPos.x;
    const py = this.grid.portalPos.y;
    const step = (a: number, b: number) => (a === b ? 0 : a < b ? 1 : -1);
    let cx = hx;
    let cy = hy;
    while (cx !== px || cy !== py) {
      if (cx !== px) cx += step(cx, px);
      else cy += step(cy, py);
      const t = this.grid.get(cx, cy);
      if (!t || t.kind === TileKind.Heart || t.kind === TileKind.Rock) continue;
      if (t.room !== RoomType.Portal) {
        t.kind = TileKind.Claimed;
        t.room = RoomType.None;
        t.claimedProgress = 1;
      }
      t.explored = true;
      t.fortified = false;
    }
    for (const t of this.grid.tiles) {
      if (t.room !== RoomType.Portal) continue;
      t.explored = true;
      if (focus !== 'buried') {
        t.kind = TileKind.Claimed;
        t.claimedProgress = 1;
      }
    }
    if (focus !== 'buried') {
      if (!this.creatures.some((c) => c.alive && c.kind === CreatureKind.Skitterwing)) {
        this.spawnCreature(CreatureKind.Skitterwing, px, py);
        this.attracted.skitterwing = true;
      }
      this.hud.sayNow(MENTOR_LINES.portalClaimed);
      this.hud.setTooltip('Claimed Portal — rooms decide who crosses the veil');
    } else {
      this.hud.sayNow(MENTOR_LINES.start);
      this.hud.setTooltip('A Portal sleeps in the rock — dig to the purple wound');
    }
    this.rebuild();
    this.updateMinimap();
    const focusW = this.grid.tileToWorld(px, py);
    this.camTarget.set(focusW.x, 0, focusW.z);
    this.renderer.camera.position.set(focusW.x + 5, 16, focusW.z + 14);
    this.renderer.camera.lookAt(this.camTarget);
  }

  /** QA/screenshot: Pass 8 layered wall faces, monumental Heart/Portal, cavern atmosphere. */
  preparePass8Shot(): void {
    this.preparePass7Shot();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const tile = this.grid.get(x, y);
      if (!tile || tile.kind === TileKind.Heart) return;
      tile.kind = TileKind.Claimed;
      tile.room = room;
      tile.mark = MarkType.None;
      tile.digProgress = 0;
      tile.claimedProgress = 1;
      tile.fortified = false;
      tile.explored = true;
    };

    // A compact crystal gateway chamber in the south-east of the plaza.
    for (let y = hy + 2; y <= hy + 3; y++) {
      for (let x = hx + 3; x <= hx + 4; x++) claim(x, y, RoomType.Portal);
    }
    // Exposed wall showcase: dressed fortification beside earth and gold strata.
    const fort = this.grid.get(hx - 2, hy + 2);
    if (fort) {
      fort.kind = TileKind.Earth;
      fort.fortified = true;
      fort.room = RoomType.None;
      fort.explored = true;
    }
    const goldFace = this.grid.get(hx - 1, hy + 3);
    if (goldFace) {
      goldFace.kind = TileKind.Gold;
      goldFace.goldAmount = 900;
      goldFace.fortified = false;
      goldFace.explored = true;
    }

    this.rebuild();
    const focus = this.grid.tileToWorld(hx + 1.5, hy + 1.5);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 4.5, 19.5, focus.z + 15.5);
    this.renderer.camera.lookAt(this.camTarget);
    this.hud.setTooltip('Layered cavern walls · ritual Heart · crystal Portal · airborne ash');
    this.hud.sayNow('The Underkeep gains depth: carved strata, ritual iron, crystal fire.');
  }


  /** QA/screenshot: Pass 6.4b Hand pick + shift multi-select + attack-move, no blackout. */
  preparePass64bShot(): void {
    this.hud.hideOverlay();
    // Reuse 6.4 arena then force Hand/group/AttackMove proof state
    this.preparePass64Shot();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    // Ensure moods are finite (Leaving? must not poison bars)
    for (const c of this.creatures) {
      if (!c.alive) continue;
      c.clampStats();
      this.safeMood(c, Number.isFinite(c.mood) ? Math.max(40, c.mood) : 72);
      c.hunger = Math.max(0, Math.min(40, c.hunger));
      c.sleepNeed = Math.max(0, Math.min(40, c.sleepNeed));
    }
    // Pick one Scrabbler into Hand for pick proof
    const worker = this.creatures.find((c) => c.alive && c.isWorker);
    if (worker) {
      this.tool = 'select';
      this.hud.setActiveTool('select');
      this.pickUp(worker);
    }
    // Multi-select fighters (not held)
    const fighters = this.creatures.filter(
      (c) =>
        c.alive &&
        !c.isHero &&
        !c.isWorker &&
        (c.kind === CreatureKind.Rattlekin || c.kind === CreatureKind.Emberling)
    );
    // Drop worker first so Hand is free for screenshot of squad, then re-pick after group order
    if (this.held) {
      this.dropHeldAt(hx, hy);
    }
    this.clearSelection();
    for (const f of fighters.slice(0, 3)) {
      f.selected = true;
      if (!this.selectedGroup.includes(f)) this.selectedGroup.push(f);
    }
    this.syncSelectionPrimary();
    this.issueAttackMove(hx, hy - 3, true);
    // Also demonstrate Hand pick on a fighter without blackout
    const pickTarget = fighters[0];
    if (pickTarget) {
      // Keep squad attack-move on others; pick one for inspector Held
      this.pickUp(pickTarget);
    }
    this.hud.sayNow('Hand pick + squad Attack — no blackout.');
    this.hud.say(MENTOR_LINES.groupSelect);
    this.hud.say(MENTOR_LINES.attackMove);
    this.refreshInspector();
    const focus = this.grid.tileToWorld(hx + 1, hy - 1);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 3, 22, focus.z + 14);
    this.renderer.camera.lookAt(this.camTarget);
  }

  /** QA/screenshot: group select rings + attack-move + hero combat. */
  preparePass64Shot(): void {
    this.hud.hideOverlay();
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const claim = (x: number, y: number, room = RoomType.None) => {
      const t = this.grid.get(x, y);
      if (!t || t.kind === TileKind.Heart) return;
      t.kind = TileKind.Claimed;
      t.claimedProgress = 1;
      t.room = room;
      t.mark = MarkType.None;
      t.digProgress = 0;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
      t.fortified = false;
    };
    for (let y = hy - 4; y <= hy + 3; y++) {
      for (let x = hx - 3; x <= hx + 5; x++) claim(x, y);
    }
    // Keep prior systems visible (non-regression)
    claim(hx + 2, hy + 1, RoomType.Training);
    claim(hx + 3, hy + 1, RoomType.Training);
    claim(hx + 4, hy + 1, RoomType.Library);
    claim(hx + 5, hy + 1, RoomType.Library);
    claim(hx + 4, hy - 1, RoomType.Portal);
    claim(hx + 5, hy - 1, RoomType.Portal);
    claim(hx - 2, hy + 1, RoomType.Lair);
    claim(hx - 1, hy + 1, RoomType.Lair);
    claim(hx - 2, hy + 2, RoomType.Hatchery);
    claim(hx + 2, hy + 2, RoomType.Guard);
    claim(hx + 3, hy + 2, RoomType.Guard);
    // Approach corridor + door + sentry
    for (const [x, y] of [
      [hx - 1, hy - 2],
      [hx + 1, hy - 2],
      [hx + 2, hy - 2],
    ] as const) {
      const wall = this.grid.get(x, y);
      if (wall && wall.kind !== TileKind.Heart) {
        wall.kind = TileKind.Earth;
        wall.fortified = true;
        wall.room = RoomType.None;
      }
    }
    claim(hx, hy - 1);
    claim(hx, hy - 2);
    claim(hx, hy - 3);
    claim(hx, hy - 4);
    this.grid.get(hx, hy - 1)!.door = DoorState.Closed;
    this.grid.get(hx, hy - 3)!.trap = TrapType.Sentry;
    this.grid.get(hx + 2, hy)!.rally = true;

    this.hatcheryFood = 8;
    this.gold = 1000;
    this.heroWaveSpawned = true;
    this.heroWaveTimer = 0;
    this.heroWarn30 = true;
    this.heroWarn10 = true;

    // Clear extras then spawn a readable fight
    for (const c of [...this.creatures]) {
      if (c.isHero) {
        c.alive = false;
        try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
      }
    }
    this.creatures = this.creatures.filter((c) => c.alive);

    const place = (kind: CreatureKind, x: number, y: number) => {
      const c = this.spawnCreature(kind, x, y);
      const w = this.grid.tileToWorld(x, y);
      c.x = x;
      c.y = y;
      c.wx = w.x;
      c.wz = w.z;
      c.held = false;
      c.stunTimer = 0;
      c.hunger = 10;
      c.sleepNeed = 10;
      c.trainNeed = 0;
      return c;
    };
    // Remove prior fighters so the squad reads cleanly
    for (const c of [...this.creatures]) {
      if (
        c.alive &&
        (c.kind === CreatureKind.Rattlekin || c.kind === CreatureKind.Emberling)
      ) {
        c.alive = false;
        try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
      }
    }
    this.creatures = this.creatures.filter((c) => c.alive);
    const r1 = place(CreatureKind.Rattlekin, hx + 1, hy);
    const r2 = place(CreatureKind.Rattlekin, hx + 2, hy);
    const e1 = place(CreatureKind.Emberling, hx + 3, hy);
    if (!this.creatures.some((c) => c.kind === CreatureKind.Gravemage && c.alive)) {
      const g = this.spawnCreature(CreatureKind.Gravemage, hx + 4, hy + 1);
      g.job = JobType.Research;
      g.jobTarget = { x: hx + 4, y: hy + 1 };
    }

    // Heroes in the corridor — fight loop readable
    const h1 = this.spawnCreature(CreatureKind.HeroKnight, hx, hy - 4);
    const h2 = this.spawnCreature(CreatureKind.HeroArcher, hx + 1, hy - 4);
    h1.job = JobType.Fight;
    h2.job = JobType.Fight;
    h1.jobTarget = { x: hx, y: hy };
    h2.jobTarget = { x: hx, y: hy };
    h1.hp = Math.floor(h1.maxHp * 0.7);
    h2.hp = Math.floor(h2.maxHp * 0.75);

    // Group-select fighters + attack-move toward heroes
    this.clearSelection();
    this.selectedGroup = [r1, r2, e1];
    for (const c of this.selectedGroup) c.selected = true;
    this.syncSelectionPrimary();
    this.issueAttackMove(hx, hy - 3, true);

    this.requestStructuralRebuild();
    this.rebuild();
    this.hud.sayNow('Squad selected — attack-move into the heroes!');
    this.hud.say(MENTOR_LINES.groupSelect);
    this.hud.say(MENTOR_LINES.attackHero);
    this.hud.say(MENTOR_LINES.heroEngage);
    this.hud.setTooltip(`(${hx},${hy}) Claimed · squad ${this.selectedGroup.length} attack-move`);
    const focus = this.grid.tileToWorld(hx + 1, hy - 2);
    this.camTarget.set(focus.x, 0, focus.z);
    this.renderer.camera.position.set(focus.x + 1.5, 21, focus.z + 12);
    this.renderer.camera.lookAt(this.camTarget);
  }

  update(dt: number): void {
    dt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    if (this.studio?.isOpen()) {
      this.studio.tick(dt);
      try { this.hud.update(dt); } catch { /* ignore */ }
      return;
    }
    if (this.renderer.contextLost) {
      // Still tick HUD so reload overlay stays usable
      try { this.hud.update(dt); } catch { /* ignore */ }
      return;
    }
    try {
      // Global resource clamps every frame (negative mana was observed in beta inspector)
      if (!Number.isFinite(this.mana)) this.mana = 0;
      this.mana = Math.max(0, Math.min(this.maxMana(), this.mana));
      if (!Number.isFinite(this.gold)) this.gold = 0;
      this.gold = Math.max(0, this.gold);
      if (this.gold > this.goldEver) this.goldEver = this.gold;

      // A menu, the help sheet or the briefing holds the clock; the camera stays live
      const paused = this.gameOver || this.modalHold || (document.hidden && !this.qaRun);
      if (!paused) this.checkMissionWin();
      const sim = paused || this.gameOver ? 0 : dt * this.simSpeed;
      if (!this.gameOver) {
        try { this.updateCamera(dt); } catch (e) { console.warn('[underkeep] camera', e); }
      }
      if (sim > 0) {
        this.time += sim;
        try { this.regenMana(sim); } catch (e) { console.warn('[underkeep] mana', e); }
        try { this.regenHatcheryFood(sim); } catch (e) { console.warn('[underkeep] food', e); }
        try { this.assignJobs(sim); } catch (e) { console.warn('[underkeep] assignJobs', e); }
        try { this.updateMoods(sim); } catch (e) { console.warn('[underkeep] moods', e); }
        try { this.updateCreatures(sim); } catch (e) { console.warn('[underkeep] creatures', e); }
        // Cooldowns and buffs must be from the same tick as the saved jobs.
        for (const c of this.creatures) {
          if (!c.alive) continue;
          if (c.skillCooldown > 0) c.skillCooldown = Math.max(0, c.skillCooldown - sim);
          if (c.warCryFor > 0) c.warCryFor = Math.max(0, c.warCryFor - sim);
          if (c.bulwarkFor > 0) c.bulwarkFor = Math.max(0, c.bulwarkFor - sim);
          if (c.prayerBuff > 0) c.prayerBuff = Math.max(0, c.prayerBuff - sim);
          if (c.slapWorkBuff > 0) c.slapWorkBuff = Math.max(0, c.slapWorkBuff - sim);
        }
        try { this.updateFearAura(); } catch (e) { console.warn('[underkeep] fear', e); }
        if (this.ashreaverCd > 0) this.ashreaverCd = Math.max(0, this.ashreaverCd - sim);
        // A final delivery or fatal strike precedes recruitment and payday.
        this.checkMissionWin();
        if (!this.gameOver) {
          try { this.updatePortal(sim); } catch (e) { console.warn('[underkeep] portal', e); }
          try { this.updateHeroWave(sim); } catch (e) { console.warn('[underkeep] heroes', e); }
        }
        if (!this.gameOver) {
          try { this.payWages(sim); } catch (e) { console.warn('[underkeep] wages', e); }
          try { this.updateHazards(sim); } catch (e) { console.warn('[underkeep] hazards', e); }
          try { this.updatePrisonEconomy(sim); } catch (e) { console.warn('[underkeep] prison', e); }
          try { this.updateGraveRite(sim); } catch (e) { console.warn('[underkeep] grave rite', e); }
          try { this.checkMissionWin(); } catch (e) { console.warn('[underkeep] mission', e); }
          this.saveAcc += sim;
          if (this.saveAcc >= 4) {
            this.saveAcc = 0;
            try { this.saveNow(); } catch (e) { console.warn('[underkeep] save', e); }
          }
        }
      }

      // Dig load shedding: trim FX / DPR only — never the cavern's lighting look
      const digMarks = this.grid.tiles.reduce((n, t) => n + (t.mark === MarkType.Dig ? 1 : 0), 0);
      const activeDiggers = this.creatures.filter(
        (c) => c.alive && (c.job === JobType.Dig || c.job === JobType.Mine)
      ).length;
      this.renderer.setDigLoad(digMarks >= 6 || activeDiggers >= 2);

      if (this.rebuildCooldown > 0) this.rebuildCooldown -= dt;
      if (this.pendingStructuralRebuild || this.gridDirty) {
        if (this.rebuildCooldown <= 0) this.rebuild();
      } else {
        if (this.marksDirty) this.flushMarks();
        if (this.fogDirty) this.flushFog();
      }

      for (const c of this.creatures) {
        try {
          if (c.alive) {
            c.clampStats();
            c.syncMesh(this.time, dt);
            // FoW: hide units on unexplored tiles (explored stays visible). Never throw.
            try {
              if (c.mesh) {
                if (c.held) {
                  c.mesh.visible = true;
                } else {
                  const tx = Number.isFinite(c.x) ? Math.round(c.x) : 0;
                  const ty = Number.isFinite(c.y) ? Math.round(c.y) : 0;
                  c.mesh.visible = this.grid.isExplored(tx, ty);
                }
              }
            } catch {
              if (c.mesh) c.mesh.visible = true;
            }
          } else if (c.mesh) {
            c.mesh.visible = false;
          }
        } catch (err) {
          console.warn('[underkeep] creature sync failed', c?.id, err);
        }
      }

      this.renderer.update(dt);
      const hw = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
      this.renderer.setHeartGold(this.gold, hw.x, hw.z);
      this.renderer.setHeartWard(this.templeWardActive());
      this.renderer.setHeartHealth(this.heartHp / HEART_MAX_HP);
      // doors swing open for the keeper's own creatures
      this.renderer.setActors(
        this.creatures.filter((c) => c.alive && !c.isHero && !c.held).map((c) => ({ x: c.wx, z: c.wz }))
      );
      this.hud.update(dt);
      this.rosterAcc += dt;
      if (this.rosterAcc >= 0.45) {
        this.rosterAcc = 0;
        this.refreshRosterUi(false);
      }
      if (this.selected || this.held || this.inspectedHero || this.inspectedTile) this.refreshInspector();
      this.hoverAcc += dt;
      if (this.hoverAcc >= 0.12) {
        this.hoverAcc = 0;
        this.refreshHover();
        if (this.placeStart && this.lastPointer) this.updatePlacement(this.lastPointer);
      }
      this.hud.updateStats(
        this.gold,
        this.mana,
        this.maxMana(),
        this.creatures.filter((c) => c.alive && c.isWorker).length,
        this.creatures.filter((c) => c.alive && !c.isWorker && !c.isHero).length
      );
      this.hud.updateKeepVitals({
        goldCap: this.vaultCap(),
        heartHp: this.heartHp,
        heartMax: HEART_MAX_HP,
        paydayIn: Math.max(0, PAYDAY_INTERVAL - this.wageAcc),
        paydayDue: this.paydayDueNow(),
        portalCount: this.attractedCount(),
        portalCap: this.portalCap(),
        paydayEvery: PAYDAY_INTERVAL,
      });
      this.syncSpellHud();
      this.syncMissionHud();
      this.uiAcc += dt;
      if (this.uiAcc >= 0.25) {
        this.uiAcc = 0;
        try { this.syncSlowHud(); } catch (e) { console.warn('[underkeep] hud', e); }
      }
      // Minimap: creatures and the view box move smoothly; the terrain layer repaints twice a second
      this.minimapAcc += dt;
      this.mapTerrainAcc += dt;
      if (this.minimapAcc >= 0.08) {
        this.minimapAcc = 0;
        const terrain = this.mapTerrainAcc >= 0.5;
        if (terrain) this.mapTerrainAcc = 0;
        try { this.updateMinimap(terrain); } catch { /* ignore */ }
      }

      // cleanup dead meshes periodically
      this.creatures = this.creatures.filter((c) => {
        if (!c.alive) {
          try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
          return false;
        }
        return true;
      });
      // Drop stale held/selected refs
      if (this.held && !this.held.alive) this.held = null;
      const beforeSel = this.selectedGroup.length;
      this.selectedGroup = this.selectedGroup.filter((c) => c.alive);
      if (this.selected && !this.selected.alive) this.selected = null;
      if (beforeSel !== this.selectedGroup.length) this.syncSelectionPrimary();
      else if (!this.selected && !this.held && this.selectedGroup.length === 0 && !this.inspectedHero && !this.inspectedTile) {
        this.hud.hideInspector();
      }
    } catch (err) {
      console.error('[underkeep] update failed', err);
      throw err; // let main.ts frame guard count toward recovery
    }
  }

  private rotPending = 0;
  /** Batch placement writes one save at the end, not one per tile. */
  private saveHold = false;
  private wageAcc = 0;
  /** Seconds to add to the raid clock once no heroes are in the halls. */
  private raidDelay = 0;
  private payWages(dt: number): void {
    this.wageAcc += dt;
    if (this.paydayToastCooldown > 0) this.paydayToastCooldown -= dt;
    if (this.wageAcc + CLOCK_EPSILON < PAYDAY_INTERVAL) return;
    this.wageAcc = Math.max(0, this.wageAcc - PAYDAY_INTERVAL);
    let due = 0;
    const payees: Creature[] = [];
    for (const c of this.creatures) {
      if (!c.alive || c.isHero || c.isWorker) continue;
      const w = CREATURE_STATS[c.kind].goldWage;
      if (w > 0) {
        due += w;
        payees.push(c);
      }
    }
    if (due <= 0 || payees.length === 0) return;
    if (this.gold >= due) {
      this.gold -= due;
      this.hud.say(MENTOR_LINES.payday.replace('%g', String(due)));
      // Small mood bump for paid wages
      for (const c of payees) {
        c.missedPay = false;
        c.sulkFor = 0;
        this.safeMood(c, c.mood + 4);
      }
    } else {
      const short = Math.ceil(due - this.gold);
      this.gold = 0;
      // A sulk ends after 40s, eight seconds before the next payday.
      const repeat = payees.filter(c => c.missedPay);
      for (const c of payees) {
        this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) - 32);
        c.leaveWarned = true;
        c.sulkFor = PAYDAY_SULK_SEC;
        c.missedPay = true;
      }
      const line = MENTOR_LINES.paydayFail.replace('%g', String(short)).replace('%d', String(due));
      this.hud.sayNow(line);
      this.hud.pushAlert({ kind: 'warn', icon: 'payday', text: `Payday missed — ${short}g short. Minions are sulking.` });
      this.audio.play('alert');
      this.hud.say(MENTOR_LINES.paydaySulk);
      const heart = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
      this.floatWorld(heart.x, heart.z, `SHORT ${short}g`, '#ff8866');
      this.paydayToastCooldown = 8;
      if (repeat.length) {
        const quitter = repeat
          .filter((c) => c.alive && c.kind !== CreatureKind.Ashreaver)
          .sort((a, b) => a.mood - b.mood)[0];
        if (quitter) {
          const name = quitter.kind.charAt(0).toUpperCase() + quitter.kind.slice(1);
          this.walkOut(quitter, MENTOR_LINES.paydayWalkout.replace('%n', name));
        }
      }
    }
  }

  private unpaidDuty(c: Creature): boolean {
    if (!this.isSulking(c)) return false;
    if (c.job === JobType.Guard) {
      const post = c.jobTarget && this.grid.get(c.jobTarget.x,c.jobTarget.y);
      return !(c.kind === CreatureKind.Thornwitch && post?.room === RoomType.Torture);
    }
    return c.job === JobType.Train || c.job === JobType.Research ||
      c.job === JobType.Pray || c.job === JobType.Gamble;
  }

  private isSulking(c: Creature): boolean {
    return c.missedPay || c.sulkFor > 0;
  }

  /** A minion leaves the keep. Mesh cleanup matches the low-mood desertion. */
  private walkOut(c: Creature, line: string): void {
    if (this.possessed === c) this.exitPossession(true);
    this.releaseBed(c);
    c.alive = false;
    c.sulkFor = 0;
    try {
      if (c.mesh) c.mesh.visible = false;
    } catch { /* ignore */ }
    if (this.held === c) this.held = null;
    c.held = false;
    c.selected = false;
    this.selectedGroup = this.selectedGroup.filter((x) => x !== c && x.alive);
    if (this.selected === c) this.selected = null;
    this.pruneSelection();
    this.hud.sayNow(line);
    const heart = this.grid.tileToWorld(this.grid.heartPos.x, this.grid.heartPos.y);
    this.floatWorld(heart.x, heart.z, 'LEFT', '#ff8866');
    if (!this.selected) this.hud.hideInspector();
    else this.refreshInspector();
  }


  private pathOptsFor(c: Creature): { forHero?: boolean; allowHazard?: boolean } {
    return {
      forHero: c.isHero,
      allowHazard: c.isHero || isHeatResistant(c.kind) || isFlyer(c.kind),
    };
  }

  /**
   * Keep a path that already ends on this tile. Rebuilding it every frame
   * pins the creature: the fresh path starts where they stand, and the step
   * is spent arriving there again.
   */
  private aimPath(c: Creature, tx: number, ty: number, forHero = false): boolean {
    const gx = Math.round(tx);
    const gy = Math.round(ty);
    const goal = c.path.length ? c.path[c.path.length - 1] : null;
    if (goal && goal.x === gx && goal.y === gy && c.pathIndex < c.path.length) {
      // A door that shut after the path was built has to be bashed, not walked through.
      const blocked = forHero && c.path.slice(c.pathIndex).some((p) => this.grid.get(p.x, p.y)?.door === DoorState.Closed);
      if (!blocked) return true;
    }
    const path = forHero
      ? this.grid.findPath(c.x, c.y, gx, gy, { forHero: true, allowHazard: true })
      : this.pathFor(c, gx, gy);
    if (!path) {
      if (forHero) {
        // Prefer an open detour. If every route crosses a door, walk only
        // to the near side of the first obstruction and bash that door.
        const route = this.grid.findPath(c.x, c.y, gx, gy, { allowHazard: true });
        const stop = route?.findIndex((p,i) => i > 0 && this.grid.blocksHero(p.x,p.y)) ?? -1;
        if (route && stop > 0) {
          if (stop === 1) return this.bashAdjacentDoor(c,route[stop]);
          c.setPath(route.slice(0,stop));
          return true;
        }
        c.setPath(null);
      }
      return false;
    }
    c.setPath(path);
    return true;
  }

  /** Path that respects flyer / lava-walker / hero rules. */
  private pathFor(c: Creature, tx: number, ty: number): Vec2[] | null {
    const sx = Number.isFinite(c.x) ? c.x : tx;
    const sy = Number.isFinite(c.y) ? c.y : ty;
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;
    return (
      this.grid.findPath(sx, sy, tx, ty, this.pathOptsFor(c)) ??
      this.grid.findPathAdjacent(sx, sy, tx, ty, this.pathOptsFor(c))
    );
  }

  private pathAdjacentFor(c: Creature, tx: number, ty: number): Vec2[] | null {
    const sx = Number.isFinite(c.x) ? c.x : tx;
    const sy = Number.isFinite(c.y) ? c.y : ty;
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;
    return this.grid.findPathAdjacent(sx, sy, tx, ty, this.pathOptsFor(c));
  }

  private placeBridge(x: number, y: number, stone: boolean): void {
    if (!this.grid.canPlaceBridge(x, y)) return;
    const cost = stone ? BRIDGE_STONE_COST : BRIDGE_WOOD_COST;
    if (this.gold < cost) {
      this.hud.say(stone ? 'Need more gold for a stone bridge.' : 'Need more gold for a wooden bridge.');
      return;
    }
    const tile = this.grid.get(x, y);
    if (!tile) return;
    this.gold -= cost;
    tile.kind = stone ? TileKind.BridgeStone : TileKind.BridgeWood;
    tile.goldAmount = 0;
    tile.digProgress = 0;
    tile.fortified = false;
    tile.mark = MarkType.None;
    tile.room = RoomType.None;
    tile.explored = true;
    this.requestStructuralRebuild();
    this.fogDirty = true;
    this.hud.say(stone ? MENTOR_LINES.bridgeStone : MENTOR_LINES.bridgeWood);
    this.mentioneOnce('bridge', MENTOR_LINES.bridgeWood);
    this.saveNow();
  }

  private canPossess(c: Creature): boolean {
    return c.alive && !c.isHero && !c.knockedOut && !c.isPrisoner;
  }

  private enterPossession(c: Creature): void {
    try {
      if (!c || !this.canPossess(c)) return;
      if (this.possessed) this.exitPossession(true);
      this.setTool('select');
      this.disarmSpells();
      this.releaseBed(c);
      c.clampStats();
      c.held = false;
      c.stunTimer = 0;
      c.setPath(null);
      c.job = JobType.Idle;
      c.jobTarget = null;
      this.possessed = c;
      this.selectCreature(c);
      const cam = this.renderer.camera;
      this.possessCamBackup = {
        tx: this.camTarget.x,
        tz: this.camTarget.z,
        cx: cam.position.x,
        cy: cam.position.y,
        cz: cam.position.z,
      };
      this.hud.sayNow(matchMedia('(pointer:coarse)').matches
        ? 'Possession! Steer with the arrows. Tap Release to return.'
        : MENTOR_LINES.possess);
      this.refreshInspector();
      this.saveNow();
    } catch (err) {
      console.warn('[underkeep] enterPossession failed', err);
      this.possessed = null;
    }
  }

  private exitPossession(silent = false): void {
    try {
      const c = this.possessed;
      this.possessed = null;
      this.possessArmed = false;
      if (this.possessCamBackup) {
        const b = this.possessCamBackup;
        this.camTarget.set(b.tx, 0, b.tz);
        this.renderer.camera.position.set(b.cx, b.cy, b.cz);
        this.renderer.camera.lookAt(this.camTarget.x, 0, this.camTarget.z);
        this.possessCamBackup = null;
      }
      if (c && c.alive) {
        c.setPath(null);
        c.job = JobType.Idle;
      }
      if (!silent) this.hud.say(MENTOR_LINES.possessEnd);
      this.refreshInspector();
    } catch (err) {
      console.warn('[underkeep] exitPossession failed', err);
      this.possessed = null;
      this.possessCamBackup = null;
    }
  }

  /** Direct tile step / path while possessing. */
  private possessMoveTo(tx: number, ty: number): void {
    const c = this.possessed;
    if (!c || !c.alive) {
      this.exitPossession(true);
      return;
    }
    const { allowHazard } = this.pathOptsFor(c);
    if (!this.grid.isWalkable(tx, ty, { allowHazard }) && !(this.grid.get(tx, ty)?.kind === TileKind.Heart)) {
      return;
    }
    const path = this.grid.findPath(c.x, c.y, tx, ty, {
      allowHazard,
    });
    if (path) {
      c.setPath(path);
      c.job = JobType.Wander;
      c.jobTarget = { x: tx, y: ty };
    }
  }

  /** Lava damages non-resistant / non-flyer units; water slows everyone lightly via path cost. */
  private updateHazards(dt: number): void {
    this.lavaDmgAcc += dt;
    // Throttle sparks, but charge damage only for time spent on lava.
    const sparks = this.lavaDmgAcc >= 0.45;
    if (sparks) this.lavaDmgAcc %= 0.45;
    for (const c of this.creatures) {
      if (!c.alive || c.held || c.knockedOut || c.isPrisoner) continue;
      const t = this.grid.get(Math.round(c.x), Math.round(c.y));
      if (!t) continue;
      if (t.kind === TileKind.Lava) {
        if (isHeatResistant(c.kind) || isFlyer(c.kind)) continue;
        const dmg = 8 * dt;
        c.takeDamage(dmg);
        if (!c.alive) {
          this.resolveDown(c);
          try {
            this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.6, c.wz), 0xff4400, 0.7);
          } catch { /* ignore */ }
          if (this.possessed === c) this.exitPossession();
        } else if (sparks && Math.random() < 0.08) {
          try {
            this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.4, c.wz), 0xff6622, 0.35);
          } catch { /* ignore */ }
        }
      } else if (t.kind === TileKind.Water) {
        // Water is a bridgeable moat — no damage tick (lava only).
      }
    }
  }

  private updateCamera(dt: number, tapX = 0, tapY = 0): void {
    const pad = this.hud.pad.read();
    const dx = tapX || pad.x;
    const dy = tapY || pad.y;
    const cam = this.renderer.camera;
    if (this.possessed && (!this.canPossess(this.possessed) || this.possessed.held)) this.exitPossession(true);
    // Possession: FP-style follow + WASD steers the vessel
    if (this.possessed && this.possessed.alive) {
      const c = this.possessed;
      const look = new THREE.Vector3(c.wx, 0.35, c.wz);
      this.camTarget.lerp(look, Math.min(1, 8 * dt));
      const want = new THREE.Vector3(
        c.wx - Math.sin(c.facing) * 3.2,
        2.55,
        c.wz - Math.cos(c.facing) * 3.2
      );
      cam.position.lerp(want, Math.min(1, 6 * dt));
      cam.lookAt(c.wx, 0.9, c.wz);
      if (this.simSpeed === 0 || this.modalHold || document.hidden) return;
      // WASD → facing-relative tile steps
      const fx = Math.round(Math.sin(c.facing));
      const fz = Math.round(Math.cos(c.facing));
      let mx = 0;
      let mz = 0;
      if (dy < 0 || this.keys.has('w') || this.keys.has('arrowup')) {
        mx += fx;
        mz += fz;
      }
      if (dy > 0 || this.keys.has('s') || this.keys.has('arrowdown')) {
        mx -= fx;
        mz -= fz;
      }
      if (dx < 0 || this.keys.has('a') || this.keys.has('arrowleft')) {
        mx += fz;
        mz -= fx;
      }
      if (dx > 0 || this.keys.has('d') || this.keys.has('arrowright')) {
        mx -= fz;
        mz += fx;
      }
      if (mx !== 0 || mz !== 0) {
        const tx = Math.round(c.x) + Math.sign(mx);
        const ty = Math.round(c.y) + Math.sign(mz);
        if (c.path.length === 0 || c.pathIndex >= c.path.length) {
          this.possessMoveTo(tx, ty);
        } else {
          const goal = c.path[c.path.length - 1];
          if (goal.x !== tx || goal.y !== ty) this.possessMoveTo(tx, ty);
        }
      }
      return;
    }
    const accel = 48;
    const forward = new THREE.Vector3();
    cam.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const wish = new THREE.Vector3();
    if (this.keys.has('w') || this.keys.has('arrowup')) wish.add(forward);
    if (this.keys.has('s') || this.keys.has('arrowdown')) wish.sub(forward);
    if (this.keys.has('a') || this.keys.has('arrowleft')) wish.sub(right);
    if (this.keys.has('d') || this.keys.has('arrowright')) wish.add(right);
    if (wish.lengthSq() > 0) {
      // Pan speed follows the zoom: close in you creep, pulled back you sweep
      wish.normalize().multiplyScalar(accel * THREE.MathUtils.clamp(cam.position.y / 28, 0.55, 1.5));
      this.camVel.lerp(wish, 1 - Math.exp(-14 * dt));
      this.camGoal = null;
    } else {
      this.camVel.multiplyScalar(Math.exp(-10 * dt));
    }
    if (dx || dy) {
      // Use screen axes even after a map rotation. Touch stops immediately
      // on release, independently of keyboard acceleration and inertia.
      this.camGoal = null;
      const speed = 26 * THREE.MathUtils.clamp(cam.position.y / 28, .55, 1.5);
      const step = right.multiplyScalar(dx).addScaledVector(forward, -dy).normalize()
        .multiplyScalar(speed * (tapX || tapY ? .045 : dt * pad.speed));
      cam.position.add(step);
      this.camTarget.add(step);
    }
    if (this.camVel.lengthSq() > 1e-6) {
      const step = this.camVel.clone().multiplyScalar(dt);
      cam.position.add(step);
      this.camTarget.add(step);
    }
    // Glide toward a requested focus point, keeping angle and zoom
    if (this.camGoal) {
      const gx = this.camGoal.x - this.camTarget.x;
      const gz = this.camGoal.z - this.camTarget.z;
      const k = 1 - Math.exp(-9 * dt);
      const sx = gx * k;
      const sz = gz * k;
      this.camTarget.x += sx;
      this.camTarget.z += sz;
      cam.position.x += sx;
      cam.position.z += sz;
      if (Math.hypot(gx, gz) < 0.05) this.camGoal = null;
    }
    // Rotate: hold , or . — or the minimap buttons, which turn an eighth at a time
    const turn = (this.keys.has('code:Comma') ? 1 : 0) - (this.keys.has('code:Period') ? 1 : 0);
    if (turn !== 0) this.rotateCamera(turn * 1.7 * dt);
    if (Math.abs(this.rotPending) > 0.0005) {
      const r = this.rotPending * (1 - Math.exp(-11 * dt));
      this.rotPending -= r;
      this.rotateCamera(r);
    } else {
      this.rotPending = 0;
    }
    this.clampCamera();
    if (Math.abs(this.zoomPending) > 0.002) {
      const z = this.zoomPending * (1 - Math.exp(-14 * dt));
      this.zoomPending -= z;
      this.applyZoom(z);
    } else {
      this.zoomPending = 0;
    }
    cam.lookAt(this.camTarget.x, 0, this.camTarget.z);
  }

  private regenMana(dt: number): void {
    const claimed = this.grid.countClaimed();
    const templeTiles = this.grid.countRoom(RoomType.Temple);
    this.templePrayCount = this.roomStaff(RoomType.Temple, JobType.Pray).length;
    const prayBonus = this.templePrayCount * 0.55 + templeTiles * 0.12;
    const rate = 2 + claimed * 0.08 + prayBonus;
    const m = Number.isFinite(this.mana) ? this.mana : 0;
    this.mana = Math.max(0, Math.min(this.maxMana(), m + rate * dt));
  }

  private foodCapacity(tiles = this.grid.countRoom(RoomType.Hatchery),
    connected = this.grid.largestContiguousRoom(RoomType.Hatchery)): number {
    return 4 * tiles + 2 * connected;
  }

  private regenHatcheryFood(dt: number): void {
    const hatchTiles = this.grid.countRoom(RoomType.Hatchery);
    if (hatchTiles <= 0) {
      this.foodRegenAcc = 0;
      this.hatcheryFood = 0;
      return;
    }
    const connected = this.grid.largestContiguousRoom(RoomType.Hatchery);
    const sizeBonus = roomSizeEfficiencyBonus(connected);
    const cap = this.foodCapacity(hatchTiles, connected);
    this.hatcheryFood = Math.min(this.hatcheryFood, cap);
    this.foodRegenAcc += dt * (1 + sizeBonus);
    const interval = 2.5;
    while (this.foodRegenAcc + CLOCK_EPSILON >= interval) {
      this.foodRegenAcc = Math.max(0, this.foodRegenAcc - interval);
      if (this.hatcheryFood < cap) {
        this.hatcheryFood = Math.min(cap, this.hatcheryFood + hatchTiles);
      }
    }
  }

  private needsApproach(c: Creature, target: Creature): boolean {
    return Math.hypot(c.x - target.x, c.y - target.y) > this.strikeRange(c) * 0.82 ||
      !this.grid.hasLineOfSight(c.x, c.y, target.x, target.y);
  }

  /** Minions can use doors, raiders can break them. Solid walls still divide fights. */
  private canEngage(c: Creature, target: Creature): boolean {
    if (!this.needsApproach(c,target)) return true;
    const goal = c.path[c.path.length - 1];
    if (c.pathIndex < c.path.length && goal?.x === target.x && goal.y === target.y) return true;
    const { allowHazard } = this.pathOptsFor(c);
    return !!this.grid.findPath(c.x,c.y,target.x,target.y,{allowHazard});
  }

  /** Closest hero in aggro range, with a penalty when other minions already have that tile. */
  private pickFightTarget(attacker: Creature, leash = 22): Creature | null {
    let best: Creature | null = null;
    let bestScore = Infinity;
    for (const h of this.creatures) {
      if (!h.alive || !h.isHero || h.held || h.knockedOut || h.isPrisoner) continue;
      const dist = Math.hypot(h.x - attacker.x, h.y - attacker.y);
      if (dist > leash) continue;
      let crowd = 0;
      for (const m of this.creatures) {
        if (!m.alive || m.isHero || m.isWorker || m === attacker) continue;
        if (m.job !== JobType.Fight || !m.jobTarget) continue;
        if (m.jobTarget.x === h.x && m.jobTarget.y === h.y) crowd++;
      }
      const score = dist + crowd * 4;
      if (score < bestScore && this.canEngage(attacker,h)) {
        bestScore = score;
        best = h;
      }
    }
    return best;
  }

  private seekShelter(c: Creature): boolean {
    if (c.kind === CreatureKind.Ashreaver || c.hp >= c.maxHp * 0.65) return false;
    const retreating = c.job === JobType.Flee || c.job === JobType.Sleep;
    const threshold = c.kind === CreatureKind.Ironhide ? 0.18 : c.kind === CreatureKind.Nightleech ? 0.22 : 0.35;
    if (!retreating && c.hp >= c.maxHp * threshold) return false;
    const enemies = this.activeRaiders();
    const exposed = (p: Vec2) => enemies.some(h =>
      Math.hypot(h.x-p.x,h.y-p.y) < this.strikeRange(h) && this.grid.hasLineOfSight(h.x,h.y,p.x,p.y));
    if (retreating && c.jobTarget && !exposed(c.jobTarget) &&
        this.grid.get(c.jobTarget.x,c.jobTarget.y)?.room === RoomType.Lair &&
        this.bedOwners.get(`${c.jobTarget.x},${c.jobTarget.y}`) === c.id) {
      if (c.x === c.jobTarget.x && c.y === c.jobTarget.y) return true;
      if (c.pathIndex < c.path.length && !exposed(c.path[c.pathIndex])) return true;
    }
    if (!this.grid.countRoom(RoomType.Lair)) return false;
    const opts = this.pathOptsFor(c);
    for (const bed of this.grid.reachableTiles(c.x,c.y,opts)) {
      if (bed.room !== RoomType.Lair) continue;
      const key = `${bed.x},${bed.y}`;
      const owner = this.bedOwners.get(key);
      if ((owner !== undefined && owner !== c.id) || exposed(bed)) continue;
      const path = this.grid.findPath(c.x,c.y,bed.x,bed.y,opts);
      if (!path || path.slice(1).some(exposed)) continue;
      this.releaseBed(c);
      this.bedOwners.set(key,c.id);
      c.bedKey = key;
      c.job = JobType.Flee;
      c.fleeTimer = 4;
      c.jobTarget = {x:bed.x,y:bed.y};
      c.setPath(path);
      this.mentioneOnce('fleeLair', MENTOR_LINES.fleeLair);
      return true;
    }
    return false;
  }

  private isTransport(w: Creature): boolean {
    return w.job === JobType.DragWounded || w.job === JobType.DragPrisoner;
  }

  private cancelPickup(patient: Creature): void {
    for (const w of this.creatures) {
      if (this.isTransport(w) && w.rescueId === patient.id) this.stopTransport(w);
    }
  }

  private stopTransport(w: Creature): void {
    w.job = JobType.Idle;
    w.jobTarget = null;
    w.workTimer = w.rescueId = 0;
    w.setPath(null);
  }

  private assignRescue(w: Creature, captive: boolean): boolean {
    const job = captive ? JobType.DragPrisoner : JobType.DragWounded;
    const candidates = this.creatures.filter(c => c.alive && c.knockedOut && !c.held &&
      !c.isPrisoner && !c.isWorker && c.isHero === captive &&
      !this.creatures.some(o => o.alive && !o.held && o.job === job && (o.rescueId === c.id || o.workTimer === c.id)));
    if (!candidates.length) return false;
    const opts = this.pathOptsFor(w);
    const room = captive ? RoomType.Prison : RoomType.Lair;
    if (!this.grid.countRoom(room)) return false;
    const reachable = new Set(this.grid.reachableTiles(w.x,w.y,opts));
    const seats = [...reachable].filter(t => t.room === room);
    if (!seats.length) return false;
    const distance = (c: Creature) => Math.abs(c.x-w.x)+Math.abs(c.y-w.y);
    for (const ko of candidates.sort((a,b) => distance(a)-distance(b))) {
      if (!reachable.has(this.grid.get(ko.x,ko.y)!)) continue;
      if (!captive && !seats.some(t => {
        const owner = this.bedOwners.get(this.doorKey(t.x,t.y));
        return owner === undefined || owner === ko.id;
      })) continue;
      const path = this.grid.findPath(w.x,w.y,ko.x,ko.y,opts);
      if (!path) continue;
      // Reserve the bed at dispatch, before another worker or sleeper
      // can claim the last slot. The patient keeps it during interruptions.
      if (!captive) {
        const bed = this.findFreeOrOwnedBed(ko,w);
        if (!bed) continue;
        ko.bedKey = this.doorKey(bed.x,bed.y);
        this.bedOwners.set(ko.bedKey,ko.id);
      }
      w.job = job;
      w.rescueId = ko.id;
      w.jobTarget = { x: ko.x, y: ko.y };
      w.workTimer = 0;
      w.setPath(path);
      if (!captive) this.mentioneOnce('dragWounded', MENTOR_LINES.dragWounded);
      return true;
    }
    return false;
  }

  private assignHaul(w: Creature): boolean {
    const treasury = this.grid.countRoom(RoomType.Treasury)
      ? this.findRoomTile(RoomType.Treasury, w.x, w.y, w) : null;
    const { x, y } = treasury ?? this.grid.heartPos;
    const path = this.grid.findPath(w.x, w.y, x, y, this.pathOptsFor(w));
    if (!path) return false;
    w.job = JobType.Haul;
    w.jobTarget = { x, y };
    w.setPath(path);
    return true;
  }

  private assignJobs(dt: number): void {
    const workers = this.creatures.filter(
      (c) => c.alive && c.isWorker && !c.held && !c.knockedOut && c.stunTimer <= 0 && c !== this.possessed
    );
    // heroes force flee — except workers near the Heart, who defend it
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    for (const w of workers) {
      if (w.job === JobType.DragPrisoner || w.job === JobType.DragWounded) continue;
      // A farther invader outside the defense zone must not cause a
      // retreat while a reachable raider is already inside the perimeter.
      const defending = Math.hypot(w.x - hx, w.y - hy) < 8;
      let threat: Creature | null = null;
      let nearHeart = false;
      let closest = 5;
      for (const h of this.creatures) {
        if (!h.alive || !h.isHero || h.held || h.knockedOut || h.isPrisoner) continue;
        const distance = Math.hypot(h.x - w.x, h.y - w.y);
        const inside = defending && Math.hypot(h.x - hx, h.y - hy) < 7;
        if (distance >= 5 || (nearHeart && !inside) || (inside === nearHeart && distance >= closest)) continue;
        if (!this.canEngage(w,h)) continue;
        threat = h;
        nearHeart = inside;
        closest = distance;
      }
      if (threat) {
        const busy =
          w.job === JobType.Dig ||
          w.job === JobType.Mine ||
          w.job === JobType.Haul ||
          w.job === JobType.Claim;
        if (nearHeart) {
          // Don't yank diggers off a vein because a hero is merely near the Heart.
          if (busy && closest > 2.5) continue;
          w.job = JobType.Fight;
          w.jobTarget = { x: threat.x, y: threat.y };
          // Hold a live sentry instead of rushing past it. A raider who
          // breaks through, or the bolt firing, releases the worker.
          const hold = this.grid.get(w.x,w.y)?.trap === TrapType.Sentry &&
            Math.hypot(w.x-hx,w.y-hy) < Math.hypot(threat.x-hx,threat.y-hy);
          if (!hold && closest > 1.2) {
            this.aimPath(w, threat.x, threat.y);
          } else {
            w.setPath(null);
          }
          this.mentioneOnce('heartDefend', MENTOR_LINES.heartDefend);
          continue;
        }
        w.job = JobType.Flee;
        w.fleeTimer = 2;
        const dx = w.x - threat.x;
        const dy = w.y - threat.y;
        const fx = Math.max(0, Math.min(this.grid.width - 1, w.x + Math.sign(dx || 1) * 3));
        const fy = Math.max(0, Math.min(this.grid.height - 1, w.y + Math.sign(dy || 1) * 3));
        // path to nearest walkable near flee point
        let best: Vec2 | null = null;
        for (let r = 0; r < 5 && !best; r++) {
          for (let oy = -r; oy <= r && !best; oy++) {
            for (let ox = -r; ox <= r && !best; ox++) {
              if (this.grid.isWalkable(fx + ox, fy + oy)) best = { x: fx + ox, y: fy + oy };
            }
          }
        }
        if (best) this.aimPath(w, best.x, best.y);
        continue;
      }
      // The same threat check starts and ends Heart defense. A retreating
      // raider five or six tiles away used to strand workers in Fight.
      if (w.job === JobType.Fight) {
        w.job = JobType.Idle;
        w.jobTarget = null;
        w.setPath(null);
      }
    }

    const digMarks: Vec2[] = [];
    const claimMarks: Vec2[] = [];
    const fortMarks: Vec2[] = [];
    for (const t of this.grid.tiles) {
      if (t.mark === MarkType.Dig && this.grid.isDiggable(t.x, t.y)) digMarks.push({ x: t.x, y: t.y });
      if (t.mark === MarkType.Claim && t.kind === TileKind.Dirt && t.claimOrder !== 'auto') claimMarks.push({ x: t.x, y: t.y });
      if (t.mark === MarkType.Fortify && !t.fortified && t.kind === TileKind.Earth) fortMarks.push({ x: t.x, y: t.y });
    }
    if (
      digMarks.length > 0 &&
      !digMarks.some((m) => this.grid.findDiggableFace(m.x, m.y))
    ) {
      this.mentioneOnce('digTaggedOnly', MENTOR_LINES.digTaggedOnly);
    }

    const claimedTargets = new Set<string>();
    const activeDig = this.grid.activeDigWorkKeys();
    for (const w of workers) {
      if (w.jobTarget && (w.job === JobType.Dig || w.job === JobType.Mine || w.job === JobType.Claim || w.job === JobType.Fortify)) {
        claimedTargets.add(`${w.jobTarget.x},${w.jobTarget.y}`);
      }
      // Unstick when the face is gone or no remaining Dig mark uses that face
      if ((w.job === JobType.Dig || w.job === JobType.Mine) && w.jobTarget) {
        const key = `${w.jobTarget.x},${w.jobTarget.y}`;
        if (!activeDig.has(key) || !this.grid.isDiggable(w.jobTarget.x, w.jobTarget.y)) {
          w.job = JobType.Idle;
          w.jobTarget = null;
          w.setPath(null);
        }
      }
      if (w.job === JobType.Fortify && w.jobTarget) {
        const ft = this.grid.get(w.jobTarget.x, w.jobTarget.y);
        if (!ft || ft.mark !== MarkType.Fortify || ft.kind !== TileKind.Earth || ft.fortified) {
          w.job = JobType.Idle;
          w.jobTarget = null;
          w.setPath(null);
        }
      }
      if (w.job === JobType.Claim && w.jobTarget) {
        const ct = this.grid.get(w.jobTarget.x, w.jobTarget.y);
        if (!ct || ct.kind !== TileKind.Dirt || ct.mark !== MarkType.Claim) {
          w.job = JobType.Idle;
          w.jobTarget = null;
          w.setPath(null);
        }
      }
    }

    const idle = workers.filter(
      (w) => w.job === JobType.Idle || (w.job === JobType.Flee && w.fleeTimer <= 0)
    );
    // Spare hands first. Preempt automatic expansion or crafting only if
    // the player has outstanding work that this worker can actually reach.
    if (digMarks.length || claimMarks.length || fortMarks.length) {
      idle.push(...workers.filter(w => w.job === JobType.Claim && w.jobTarget &&
        this.grid.get(w.jobTarget.x,w.jobTarget.y)?.claimOrder === 'auto'));
      if (digMarks.length || claimMarks.length)
        idle.push(...workers.filter(w => w.job === JobType.Fortify));
    }
    const casualties = this.creatures.some(c => c.alive && c.knockedOut && !c.held && !c.isPrisoner);
    if (casualties || digMarks.length || claimMarks.length || fortMarks.length)
      idle.push(...workers.filter(w => w.job === JobType.Craft));
    for (const w of idle) {
      const background = w.job === JobType.Craft || w.job === JobType.Claim || w.job === JobType.Fortify;
      if (!background) {
        w.job = JobType.Idle;
        w.jobTarget = null;
      }
      let assigned = false;

      // Haul gold to Treasury when the vault has room. If tagged earth is
      // waiting, keep digging until a full claw-load — don't camp the Heart.
      const haulNeed = digMarks.length + claimMarks.length > 0 ? HAUL_WHEN_DIGGING : HAUL_WHEN_IDLE;
      if (!background && w.goldCarried >= haulNeed && this.vaultRoom() > 0 && this.assignHaul(w)) continue;

      // Do not tie up every idle worker with the same unreachable casualty.
      if (casualties && (!background || w.job === JobType.Craft) &&
          (this.assignRescue(w,true) || this.assignRescue(w,false))) continue;

      // Prefer nearest reachable dig marks (edge of cavern first)
      // Infinite seams are background work. A new tunnel must get a turn.
      const digSorted = digMarks
        .map(m => ({ m, d: Math.abs(m.x - w.x) + Math.abs(m.y - w.y),
          seam: Number(this.grid.get(m.x, m.y)?.kind === TileKind.Gem) }))
        .sort((a, b) => a.seam - b.seam || a.d - b.d);
      let seam: { face: Vec2; path: Vec2[] } | undefined;
      for (const { m } of digSorted) {
        const face = this.grid.findDiggableFace(m.x, m.y);
        if (!face) continue;
        const faceTile = this.grid.get(face.x, face.y);
        if (!faceTile || faceTile.mark !== MarkType.Dig) continue;
        const key = `${face.x},${face.y}`;
        if (claimedTargets.has(key)) continue;
        const tile = faceTile;
        if (tile.kind === TileKind.Gem && w.goldCarried >= GEM_LOAD) continue;
        const path = this.pathAdjacentFor(w, face.x, face.y);
        if (!path) continue;
        if (tile.kind === TileKind.Gem) {
          seam ??= { face, path };
          continue;
        }
        w.job = tile.kind === TileKind.Gold ? JobType.Mine : JobType.Dig;
        w.jobTarget = face;
        w.setPath(path);
        w.workTimer = 0;
        claimedTargets.add(key);
        assigned = true;
        break;
      }
      if (assigned) continue;

      const claimSorted = claimMarks
        .map((m) => ({ m, d: Math.abs(m.x - w.x) + Math.abs(m.y - w.y) }))
        .sort((a, b) => a.d - b.d);
      for (const { m } of claimSorted) {
        const key = `${m.x},${m.y}`;
        if (claimedTargets.has(key)) continue;
        const path = this.pathFor(w, m.x, m.y);
        if (!path) continue;
        w.job = JobType.Claim;
        w.jobTarget = m;
        w.setPath(path);
        w.workTimer = 0;
        claimedTargets.add(key);
        assigned = true;
        break;
      }
      if (assigned) continue;

      // Keep the current wall and its clock if no higher priority order is reachable.
      if (w.job === JobType.Fortify) continue;
      for (const m of fortMarks) {
        const key = `${m.x},${m.y}`;
        if (claimedTargets.has(key)) continue;
        if (!this.grid.isReachableSolid(m.x, m.y)) continue;
        const path = this.pathAdjacentFor(w, m.x, m.y);
        if (!path) continue;
        w.job = JobType.Fortify;
        w.jobTarget = m;
        w.setPath(path);
        w.workTimer = 0;
        claimedTargets.add(key);
        assigned = true;
        break;
      }
      if (assigned) continue;

      if (seam) {
        w.job = JobType.Mine;
        w.jobTarget = seam.face;
        w.setPath(seam.path);
        w.workTimer = 0;
        claimedTargets.add(`${seam.face.x},${seam.face.y}`);
        continue;
      }
      // When no marked work is available, finish even a partial deposit
      // before starting a long workshop shift or automatic expansion.
      if (w.goldCarried > 0 && this.vaultRoom() > 0 && this.assignHaul(w)) continue;
      if (background) continue;
      // Unreachable and already assigned marks leave spare hands for kits.
      if (
        this.grid.countRoom(RoomType.Workshop) > 0 &&
        this.workshopNeedsKits(false) &&
        !this.creatures.some(c => c.alive && c.kind === CreatureKind.Forgebrute &&
          !c.held && !c.knockedOut && c.stunTimer <= 0 && c !== this.possessed &&
          this.findRoomTile(RoomType.Workshop,c.x,c.y,c))
      ) {
        const shop = this.findRoomTile(RoomType.Workshop, w.x, w.y, w);
        if (shop) {
          const crafters = workers.filter((c) => c.job === JobType.Craft).length;
          if (crafters < Math.max(1, Math.min(3, this.grid.countRoom(RoomType.Workshop)))) {
            const path = this.pathFor(w, shop.x, shop.y);
            if (path) {
              w.job = JobType.Craft;
              w.jobTarget = shop;
              w.setPath(path);
              w.workTimer = w.kitProgress;
              w.kitProgress = 0;
              assigned = true;
              this.mentioneOnce('craftBusy', MENTOR_LINES.craftBusy);
            }
          }
        }
      }
      if (assigned) continue;

      // Auto-claim unmarked dirt next to owned land (DK2 imps claim without a tag)
      if (!assigned) {
        let best: Vec2 | null = null;
        let bestD = 999;
        for (const tile of this.grid.tiles) {
          if (tile.kind !== TileKind.Dirt || tile.claimOrder === 'canceled') continue;
          if (!tile.explored) continue;
          if (!this.grid.hasAdjacentClaimed(tile.x, tile.y)) continue;
          const key = `${tile.x},${tile.y}`;
          if (claimedTargets.has(key)) continue;
          const d = Math.abs(tile.x - w.x) + Math.abs(tile.y - w.y);
          if (d < bestD && d <= 18) {
            bestD = d;
            best = { x: tile.x, y: tile.y };
          }
        }
        if (best) {
          let path = this.pathFor(w, best.x, best.y);
          if (!path) {
            // A disconnected pocket must not hide all other expansion jobs.
            for (const t of this.grid.reachableTiles(w.x,w.y,this.pathOptsFor(w))) {
              if (t.kind !== TileKind.Dirt || !t.explored || t.claimOrder === 'canceled' ||
                  !this.grid.hasAdjacentClaimed(t.x,t.y) || claimedTargets.has(`${t.x},${t.y}`) ||
                  Math.abs(t.x-w.x) + Math.abs(t.y-w.y) > 18) continue;
              best = {x:t.x,y:t.y};
              path = this.pathFor(w,t.x,t.y);
              break;
            }
          }
          if (path) {
            const ct = this.grid.get(best.x, best.y)!;
            if (ct.mark !== MarkType.Claim) {
              ct.mark = MarkType.Claim;
              ct.claimOrder = 'auto';
              this.marksDirty = true;
            }
            w.job = JobType.Claim;
            w.jobTarget = best;
            w.setPath(path);
            w.workTimer = 0;
            claimedTargets.add(`${best.x},${best.y}`);
            assigned = true;
            this.mentioneOnce('autoClaim', MENTOR_LINES.autoClaim);
          }
        }
      }
    }

    // Scrabblers never eat or sleep — they are forged, not born.
    for (const w of workers) {
      w.hunger = 0;
      w.sleepNeed = 0;
    }

    const canTrain = this.spareGold() > 1e-8;
    const rallyTile = this.grid.tiles.find(t => t.rally);
    // non-worker jobs: eat / sleep / train / fight / pray
    for (const c of this.creatures) {
      if (!c.alive || c.isWorker || c.isHero || c.held || c.knockedOut || c === this.possessed) continue;
      if (this.unpaidDuty(c)) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.setPath(null);
      }
      if (c.stunTimer > 0) continue;
      if (
        c.job === JobType.Dig ||
        c.job === JobType.Mine ||
        c.job === JobType.Claim ||
        c.job === JobType.Fortify
      ) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.setPath(null);
      }

      // Sticky attack-move orders (Pass 6.4) — engage heroes en route, keep destination
      if (c.job === JobType.AttackMove && c.jobTarget) {
        const enemy = this.pickFightTarget(c, 9);
        if (enemy && !this.needsApproach(c, enemy)) {
          c.setPath(null);
        } else if (!enemy || !this.aimPath(c, enemy.x, enemy.y)) {
          const { x, y } = c.jobTarget;
          if (c.x === x && c.y === y) {
            // Finish the last half tile if rounding already moved occupancy.
            const goal = c.path[c.path.length - 1];
            if (goal?.x !== x || goal.y !== y) c.setPath(null);
          } else if (!this.grid.isWalkable(x, y, this.pathOptsFor(c)) || !this.aimPath(c, x, y)) {
            c.job = JobType.Idle;
            c.jobTarget = null;
            c.setPath(null);
          }
        }
        continue;
      }

      // Orders above take priority. Automatic defense must leave a window
      // for a critical unit to reach cover and recover outside striking range.
      if (this.seekShelter(c)) continue;
      // A priest already on duty finishes the prayer unless directly threatened.
      // Distant raiders used to cancel the Heart ward before it could absorb a hit.
      const praying = c.job === JobType.Pray && this.atWorkRoom(c);
      const enemy = praying
        ? this.activeRaiders().find(h => this.withinSight(c,h,Math.max(this.strikeRange(c),this.strikeRange(h))))
        : this.pickFightTarget(c);
      if (enemy) {
        if (c.bedKey) this.releaseBed(c);
        c.job = JobType.Fight;
        c.jobTarget = { x: enemy.x, y: enemy.y };
        if (this.needsApproach(c, enemy)) {
          this.aimPath(c, enemy.x, enemy.y);
        } else {
          c.setPath(null);
        }
        continue;
      }

      // Needs accumulate over a real session, not a screenshot window
      const hasHatch = this.grid.countRoom(RoomType.Hatchery) > 0;
      const hasLair = this.grid.countRoom(RoomType.Lair) > 0;
      const glut = c.kind === CreatureKind.Ironhide ? 1.75 : c.kind === CreatureKind.Nightleech ? 0.4 : 1;
      c.hunger = Math.min(100, c.hunger + (hasHatch ? 1.15 : 0.7) * dt * glut);
      c.sleepNeed = Math.min(100, c.sleepNeed + (hasLair ? 0.95 : 0.55) * dt);
      c.trainNeed = Math.min(100, c.trainNeed + 1.1 * dt);

      // Take a break only if the destination can actually be used. This
      // prevents researchers cycling in and out of work for a sealed room.
      if (c.job === JobType.Research || c.job === JobType.Gamble || c.job === JobType.Pray) {
        if (hasHatch && c.hunger > 75 && this.assignEat(c)) continue;
        if (hasLair && c.sleepNeed > 78 && this.assignSleep(c)) continue;
      }
      // Already committed to eat/sleep/train/research — keep path
      // (Guard is re-asserted below so hunger/sleep can interrupt)
      if (
        c.job === JobType.Eat ||
        c.job === JobType.Sleep ||
        c.job === JobType.Train ||
        c.job === JobType.Research ||
        c.job === JobType.Pray ||
        c.job === JobType.Flee ||
        c.job === JobType.Gamble
      ) {
        if (c.job === JobType.Sleep && c.jobTarget) {
          const key = `${c.jobTarget.x},${c.jobTarget.y}`;
          if (c.bedKey !== key) c.bedKey = key;
          if (!this.bedOwners.has(key)) this.bedOwners.set(key, c.id);
        }
        if (c.path.length === 0 && c.jobTarget && (c.x !== c.jobTarget.x || c.y !== c.jobTarget.y)) {
          const path = this.grid.findPath(c.x, c.y, c.jobTarget.x, c.jobTarget.y, this.pathOptsFor(c));
          if (path) c.setPath(path);
        }
        continue;
      }

      if (c.job === JobType.Fight) {
        const foe = this.pickFightTarget(c, 36);
        if (foe) {
          c.jobTarget = { x: foe.x, y: foe.y };
          if (this.needsApproach(c, foe)) {
            this.aimPath(c, foe.x, foe.y);
          } else {
            c.setPath(null);
          }
          continue;
        }
        c.job = JobType.Idle;
      }
      // Drop Guard only when re-evaluating. A Thornwitch holding the Torture chamber stays.
      if (c.job === JobType.Guard) {
        const post = c.jobTarget ? this.grid.get(c.jobTarget.x, c.jobTarget.y) : null;
        const torment =
          c.kind === CreatureKind.Thornwitch &&
          post?.room === RoomType.Torture &&
          this.chamberOccupied(post);
        if (!torment) c.job = JobType.Idle;
      }
      // Never idle-wipe AttackMove here — handled as sticky above

      const hurt = c.hp < c.maxHp * 0.65;
      if (c.hunger > (hasHatch ? 55 : 70) && hasHatch) {
        if (this.assignEat(c)) continue;
      }
      if ((c.sleepNeed > (hasLair ? 58 : 75) || hurt) && hasLair) {
        if (this.assignSleep(c)) continue;
      }

      if (c.job === JobType.Guard && c.kind === CreatureKind.Thornwitch && c.jobTarget) {
        const post = this.grid.get(c.jobTarget.x, c.jobTarget.y);
        if (post?.room === RoomType.Torture && this.prisonerNeedsTorment()) {
          const onTile = Math.round(c.x) === c.jobTarget.x && Math.round(c.y) === c.jobTarget.y;
          if (!onTile && c.path.length === 0) {
            const path = this.pathFor(c, c.jobTarget.x, c.jobTarget.y);
            if (path) c.setPath(path);
          }
          continue;
        }
      }

      // A spell is a standing defense order. Food, rest and nearby threats
      // still take precedence, then defenders return to the banner.
      if (this.spellRally && rallyTile && this.isMusterFighter(c) && this.guardBanner(c, rallyTile)) continue;

      const isResearcher = c.kind === CreatureKind.Gravemage;
      const isSmith = c.kind === CreatureKind.Forgebrute;
      const isFighter =
        c.kind === CreatureKind.Rattlekin ||
        c.kind === CreatureKind.Emberling ||
        c.kind === CreatureKind.Thornwitch ||
        c.kind === CreatureKind.Bonewretch ||
        c.kind === CreatureKind.Nightleech ||
        c.kind === CreatureKind.Ashreaver ||
        c.kind === CreatureKind.Forgebrute ||
        c.kind === CreatureKind.Ironhide;

      const invasion = this.creatures.some(
        (h) => h.alive && h.isHero && !h.knockedOut && !h.isPrisoner
      );
      if (
        c.kind === CreatureKind.Thornwitch &&
        !invasion &&
        this.prisonerNeedsTorment() &&
        this.grid.countRoom(RoomType.Torture) > 0
      ) {
        const chamber = this.occupiedChamberFor(c);
        if (chamber) {
          c.job = JobType.Guard;
          c.jobTarget = chamber;
          c.setPath(this.pathFor(c, chamber.x, chamber.y));
          this.mentioneOnce('witchTorment', MENTOR_LINES.witchTorment);
          continue;
        }
      }
      if (!this.isSulking(c) && c.mood < 58 && this.grid.countRoom(RoomType.Temple) > 0) {
        const t = this.findRoomTile(RoomType.Temple, c.x, c.y, c);
        if (t) {
          c.job = JobType.Pray;
          c.workTimer = 0;
          c.jobTarget = t;
          c.setPath(this.pathFor(c, t.x, t.y));
          continue;
        }
      }

      // Researchers → Library (spell research over time)
      if (isSmith && !invasion && this.workshopNeedsKits(true) && this.grid.countRoom(RoomType.Workshop) > 0) {
        const current = c.job === JobType.Craft && c.jobTarget ? this.grid.get(c.jobTarget.x, c.jobTarget.y) : null;
        if (current?.room === RoomType.Workshop && c.jobTarget) {
          if (c.path.length === 0 && (Math.round(c.x) !== c.jobTarget.x || Math.round(c.y) !== c.jobTarget.y)) {
            const path = this.pathFor(c, c.jobTarget.x, c.jobTarget.y);
            if (path) c.setPath(path);
          }
          continue;
        }
        const shop = this.findRoomTile(RoomType.Workshop, c.x, c.y, c);
        if (shop) {
          c.job = JobType.Craft;
          c.jobTarget = shop;
          c.workTimer = c.kitProgress;
          c.kitProgress = 0;
          c.setPath(this.pathFor(c, shop.x, shop.y));
          this.mentioneOnce('forgeWork', MENTOR_LINES.forgeWork);
          continue;
        }
      }
      if (c.job === JobType.Craft) {
        c.job = JobType.Idle;
        c.jobTarget = null;
      }
      if (!this.isSulking(c) && isResearcher && this.researchRank < RESEARCH_CAP && this.grid.countRoom(RoomType.Library) > 0 && !invasion) {
        const t = this.findRoomTile(RoomType.Library, c.x, c.y, c);
        if (t) {
          c.job = JobType.Research;
          c.jobTarget = t;
          c.setPath(this.pathFor(c, t.x, t.y));
          continue;
        }
      }

      // Fighters → Combat Pit for levels 4+ (Pass 7.4)
      if (
        isFighter &&
        !this.isSulking(c) &&
        canTrain && c.trainNeed > 22 &&
        c.level >= 4 &&
        c.level < 10 &&
        this.grid.countRoom(RoomType.CombatPit) > 0
      ) {
        const t = this.findRoomTile(RoomType.CombatPit, c.x, c.y, c);
        if (t) {
          c.job = JobType.Train;
          c.orderedTraining = false;
          c.jobTarget = t;
          c.setPath(this.pathFor(c, t.x, t.y));
          continue;
        }
      }

      // Fighters → Training Room levels (timer + level-up) up to 4
      if (
        isFighter &&
        !this.isSulking(c) &&
        canTrain && c.trainNeed > 28 &&
        this.grid.countRoom(RoomType.Training) > 0 &&
        c.level < 4
      ) {
        const t = this.findRoomTile(RoomType.Training, c.x, c.y, c);
        if (t) {
          c.job = JobType.Train;
          c.orderedTraining = false;
          c.jobTarget = t;
          c.setPath(this.pathFor(c, t.x, t.y));
          continue;
        }
      }

      // A purchased flag attracts off-duty fighters after their regular work.
      if (rallyTile && !this.spellRally && !this.isSulking(c) &&
          (isFighter || c.kind === CreatureKind.Skitterwing || c.kind === CreatureKind.Gravemage) &&
          this.guardBanner(c, rallyTile)) continue;

      // Eligible training already took precedence above. An unmet need
      // alone must not pull a guard off duty when they cannot train.
      if (isFighter && !this.isSulking(c) && this.grid.countRoom(RoomType.Guard) > 0) {
        const t = this.findRoomTile(RoomType.Guard, c.x, c.y, c);
        if (t) {
          c.job = JobType.Guard;
          c.jobTarget = t;
          if (c.x !== t.x || c.y !== t.y) {
            this.aimPath(c, t.x, t.y);
          } else {
            c.setPath(null);
          }
          continue;
        }
      }

      // Soft train need for non-fighters too (Skitterwing scouts)
      if (
        !isResearcher &&
        !this.isSulking(c) &&
        canTrain && c.trainNeed > 45 &&
        c.level < 4 &&
        this.grid.countRoom(RoomType.Training) > 0
      ) {
        const t = this.findRoomTile(RoomType.Training, c.x, c.y, c);
        if (t) {
          c.job = JobType.Train;
          c.orderedTraining = false;
          c.jobTarget = t;
          c.setPath(this.pathFor(c, t.x, t.y));
          continue;
        }
      }
      if (
        !isResearcher &&
        !this.isSulking(c) &&
        canTrain && c.trainNeed > 40 &&
        c.level >= 4 &&
        c.level < 10 &&
        this.grid.countRoom(RoomType.CombatPit) > 0
      ) {
        const t = this.findRoomTile(RoomType.CombatPit, c.x, c.y, c);
        if (t) {
          c.job = JobType.Train;
          c.orderedTraining = false;
          c.jobTarget = t;
          c.setPath(this.pathFor(c, t.x, t.y));
          continue;
        }
      }
      if (c.job === JobType.Idle || (c.job === JobType.Wander && c.path.length === 0)) {
        if (!this.wagersClosed && !this.isSulking(c) && this.spareGold() >= WAGER_STAKE && this.vaultRoom() >= WAGER_STAKE && this.grid.countRoom(RoomType.Casino) > 0 && c.mood < 82 && Math.random() < 0.35) {
          const den = this.findRoomTile(RoomType.Casino, c.x, c.y, c);
          if (den) {
            c.job = JobType.Gamble;
            c.workTimer = 0;
            c.jobTarget = den;
            c.setPath(this.pathFor(c, den.x, den.y));
            this.mentioneOnce('gambling', MENTOR_LINES.gambling);
            continue;
          }
        }
        // Prefer idling near own bed / Lair when available
        if (Math.random() < 0.008) {
          const lair = this.findFreeOrOwnedBed(c);
          if (lair) {
            c.job = JobType.Wander;
            c.setPath(this.pathFor(c, lair.x, lair.y));
          } else {
            const claimed = this.grid.tiles.filter((t) => t.kind === TileKind.Claimed);
            if (claimed.length) {
              const t = claimed[Math.floor(Math.random() * claimed.length)];
              c.job = JobType.Wander;
              c.setPath(this.pathFor(c, t.x, t.y));
            }
          }
        }
      }
    }

    // Heroes: a loaded archer runs for the breach. Others fight, or an archer peels off to rob the Treasury.
    for (const h of this.creatures) {
      if (!h.alive || !h.isHero || h.stunTimer > 0 || h.knockedOut || h.isPrisoner) continue;
      if (h.goldCarried > 0) {
        const esc = this.escapeTile();
        h.job = JobType.Flee;
        h.jobTarget = esc;
        // An archer cannot escape until it steps off the Treasury.
        if (Math.hypot(h.x - esc.x, h.y - esc.y) > 1.05 || this.grid.get(h.x,h.y)?.room === RoomType.Treasury) {
          if (!this.aimPath(h, esc.x, esc.y, true)) this.bashAdjacentDoor(h, esc);
        } else h.setPath(null);
        continue;
      }
      const looting = this.heroWantsLoot(h);
      let minion: Creature | null = null;
      let best = looting ? Math.max(2.4, this.strikeRange(h)) : 8.5;
      for (const c of this.creatures) {
        if (!c.alive || c.isHero || c.isWorker || c.held || c.knockedOut) continue;
        const d = Math.hypot(c.x - h.x, c.y - h.y);
        if (d < best && this.canEngage(h,c)) {
          best = d;
          minion = c;
        }
      }
      // Ironhide is the wall. Heroes in earshot hit it before a softer body.
      if (h.goldCarried <= 0) {
        let wall: Creature | null = null;
        let wallD = 6.2;
        for (const c of this.creatures) {
          if (!c.alive || c.kind !== CreatureKind.Ironhide || c.held || c.knockedOut) continue;
          const d = Math.hypot(c.x - h.x, c.y - h.y);
          if (d < wallD && this.canEngage(h,c)) {
            wallD = d;
            wall = c;
          }
        }
        if (wall && (!minion || wallD <= best + 1.6)) minion = wall;
      }
      if (!minion && looting) {
        const treas = this.nearestTreasury(h.x, h.y);
        if (treas) {
          h.job = JobType.Fight;
          h.jobTarget = treas;
          if (Math.hypot(h.x - treas.x, h.y - treas.y) > 0.8) {
            if (!this.aimPath(h, treas.x, treas.y, true)) this.bashAdjacentDoor(h, treas);
          } else h.setPath(null);
          continue;
        }
      }
      if (minion) {
        h.job = JobType.Fight;
        h.jobTarget = { x: minion.x, y: minion.y };
        if (this.needsApproach(h, minion)) {
          if (!this.aimPath(h, minion.x, minion.y, true)) this.bashAdjacentDoor(h, { x: minion.x, y: minion.y });
        } else h.setPath(null);
      } else {
        h.job = JobType.Fight;
        h.jobTarget = null;
        const hx = this.grid.heartPos.x;
        const hy = this.grid.heartPos.y;
        if (Math.hypot(h.x - hx, h.y - hy) > 1.2) {
          if (!this.aimPath(h, hx, hy, true) && !this.bashAdjacentDoor(h)) {
            let bestTile: Vec2 | null = null;
            let bestD = Infinity;
            for (const t of this.grid.tiles) {
              if (!this.grid.isWalkable(t.x, t.y) && t.kind !== TileKind.Heart) continue;
              const d = Math.hypot(t.x - hx, t.y - hy);
              const from = Math.hypot(t.x - h.x, t.y - h.y);
              if (d < bestD && from < 20) {
                bestD = d;
                bestTile = { x: t.x, y: t.y };
              }
            }
            if (bestTile) this.aimPath(h, bestTile.x, bestTile.y, true);
          }
        } else h.setPath(null);
      }
    }
  }

  /**
   * A tile of this room. With a position, the nearest seat nobody is already
   * walking to. Without one, a random tile (legacy callers).
   */
  private findRoomTile(room: RoomType, nearX?: number, nearY?: number, self?: Creature): Vec2 | null {
    if (nearX === undefined || nearY === undefined) {
      const tiles = this.grid.tiles.filter((t) => t.room === room);
      if (!tiles.length) return null;
      const t = tiles[Math.floor(Math.random() * tiles.length)];
      return { x: t.x, y: t.y };
    }
    if (self) {
      let busy: Vec2 | null = null;
      for (const t of this.grid.reachableTiles(nearX, nearY, this.pathOptsFor(self))) {
        if (t.room !== room) continue;
        const seat = { x: t.x, y: t.y };
        if (room === RoomType.Lair) {
          const owner = this.bedOwners.get(`${t.x},${t.y}`);
          if (owner !== undefined && owner !== self.id) continue;
          return seat;
        }
        if (!this.roomSeatTaken(t.x, t.y, self)) return seat;
        busy ??= seat;
      }
      return busy;
    }
    let best: Vec2 | null = null;
    let bestD = Infinity;
    let fallback: Vec2 | null = null;
    let fallD = Infinity;
    for (const t of this.grid.tiles) {
      if (t.room !== room) continue;
      const d = Math.abs(t.x - nearX) + Math.abs(t.y - nearY);
      if (d < fallD) {
        fallD = d;
        fallback = { x: t.x, y: t.y };
      }
      if (this.roomSeatTaken(t.x, t.y, self)) continue;
      if (d < bestD) {
        bestD = d;
        best = { x: t.x, y: t.y };
      }
    }
    return best ?? fallback;
  }

  /** Another creature already claimed this tile for a room job. */
  private roomSeatTaken(x: number, y: number, self?: Creature): boolean {
    for (const o of this.creatures) {
      if (o === self || !o.alive || !o.jobTarget) continue;
      if (
        o.job !== JobType.Train &&
        o.job !== JobType.Research &&
        o.job !== JobType.Pray &&
        o.job !== JobType.Gamble &&
        o.job !== JobType.Craft &&
        o.job !== JobType.Guard &&
        o.job !== JobType.Eat &&
        o.job !== JobType.Haul &&
        o.job !== JobType.Sleep &&
        o.job !== JobType.DragWounded &&
        o.job !== JobType.DragPrisoner
      ) {
        continue;
      }
      if (o.jobTarget.x === x && o.jobTarget.y === y) return true;
    }
    return false;
  }

  private releaseBed(c: Creature): void {
    if (!c.bedKey) return;
    if (this.bedOwners.get(c.bedKey) === c.id) this.bedOwners.delete(c.bedKey);
    c.bedKey = null;
  }

  private findFreeOrOwnedBed(c: Creature, carrier?: Creature): Vec2 | null {
    if (c.bedKey) {
      const [x, y] = c.bedKey.split(',').map(Number);
      const t = this.grid.get(x, y);
      if (t?.room === RoomType.Lair && this.bedOwners.get(c.bedKey) === c.id &&
          this.grid.findPath(c.x, c.y, x, y, this.pathOptsFor(carrier ?? c))) return { x, y };
      this.releaseBed(c);
    }
    return this.findRoomTile(RoomType.Lair, c.x, c.y, carrier ?? c);
  }

  private assignSleep(c: Creature): boolean {
    const bed = this.findFreeOrOwnedBed(c);
    if (!bed) {
      if (this.grid.countRoom(RoomType.Lair)) this.mentioneOnce('lairFull', MENTOR_LINES.lairFull);
      return false;
    }
    const key = `${bed.x},${bed.y}`;
    this.bedOwners.set(key, c.id);
    c.bedKey = key;
    c.job = JobType.Sleep;
    c.jobTarget = bed;
    c.restHealAcc = 0;
    c.setPath(this.pathFor(c, bed.x, bed.y));
    this.mentioneOnce('lairUse', MENTOR_LINES.lairUse);
    this.hud.say(MENTOR_LINES.bedClaim);
    return true;
  }

  private assignEat(c: Creature): boolean {
    if (this.hatcheryFood <= 0 && this.grid.countRoom(RoomType.Hatchery) > 0) {
      // Still walk there — food regenerates; low stock mentor once
      this.mentioneOnce('hatcheryHungry', MENTOR_LINES.hatcheryHungry);
    }
    const t = this.findRoomTile(RoomType.Hatchery, c.x, c.y, c);
    if (!t) return false;
    c.job = JobType.Eat;
    c.jobTarget = t;
    c.eatAnnounced = false;
    c.eatAnim = 0;
    c.setPath(this.pathFor(c, t.x, t.y));
    this.mentioneOnce('hatcheryUse', MENTOR_LINES.hatcheryUse);
    return true;
  }

  private countOccupiedBeds(): number {
    let n = 0;
    for (const c of this.creatures) {
      if (!c.alive || !c.bedKey || this.bedOwners.get(c.bedKey) !== c.id) continue;
      n++;
    }
    return n;
  }

  /** Light tutorial nudge — one idle body visits a new room, the rest keep working. */
  private spikeNeedsForRoom(room: RoomType): void {
    const idle = this.creatures.find((c) => c.alive && !c.isHero && !c.held && c.job === JobType.Idle);
    if (!idle) return;
    if (room === RoomType.Hatchery) idle.hunger = Math.max(idle.hunger, 55);
    if (room === RoomType.Lair) idle.sleepNeed = Math.max(idle.sleepNeed, 55);
  }


  private updateMoods(dt: number): void {
    try {
      const hasLair = this.grid.countRoom(RoomType.Lair) > 0;
      const lairBeds = Math.max(1, this.grid.countRoom(RoomType.Lair));
      const minionCount = this.attractedCount();
      const overcrowded = hasLair && minionCount > lairBeds + 1;
      for (const c of this.creatures) {
        try {
          if (!c.alive || c.isHero) continue;
          if (c.sulkFor > 0) c.sulkFor = Math.max(0, c.sulkFor - dt);
          if (c.bloodedFor > 0) c.bloodedFor = Math.max(0, c.bloodedFor - dt);
          if (c.held || c.knockedOut || c.isPrisoner) continue;
          c.clampStats();
          let delta = 2.0 * dt; // gentle recover
          if (c.hunger > 45) delta -= 10 * dt * ((c.hunger - 45) / 55);
          if (c.sleepNeed > 40) delta -= 8 * dt * ((c.sleepNeed - 40) / 60);
          if (!hasLair) delta -= 3.5 * dt;
          if (overcrowded) delta -= 4.5 * dt;
          if ((c.job === JobType.Sleep || c.job === JobType.Eat) && this.atWorkRoom(c)) delta += 12 * dt;
          if (c.job === JobType.Pray && this.atWorkRoom(c)) delta += 16 * dt;
          if (c.prayerBuff > 0) delta += 4 * dt;
          if (c.hasTalisman) delta += 1.5 * dt;
          if (this.grid.countRoom(RoomType.Temple) > 0 && c.mood < 50) delta += 1.2 * dt;
          if (c.hp < c.maxHp * 0.4) delta -= 3 * dt;
          const rival = this.rivalKind(c.kind);
          if (
            rival &&
            !c.rivalAngered &&
            this.creatures.some(
              (h) => h.alive && h.isHero && !h.knockedOut && !h.isPrisoner && h.kind === rival
            )
          ) {
            c.rivalAngered = true;
            delta -= 12;
            this.mentioneOnce('rivalAnger', MENTOR_LINES.rivalAnger);
          }
          if (!Number.isFinite(delta)) delta = 0;
          if (this.isSulking(c) && delta > 0) delta *= 0.5;
          this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) + delta);
          if (c.mood < 14 && !c.leaveWarned) {
            c.leaveWarned = true;
            this.hud.say(MENTOR_LINES.leaveThreat);
            this.mentioneOnce('moodLow', MENTOR_LINES.moodLow);
          } else if (c.mood > 35) {
            c.leaveWarned = false;
          }
          // Mood → dig speed: toast once when efficiency drops below ~75%
          const eff = c.workEfficiency();
          if (c.isWorker && eff < 0.75 && !c.efficiencyWarned) {
            c.efficiencyWarned = true;
            this.hud.say(MENTOR_LINES.sluggishDig);
          } else if (eff >= 0.82) {
            c.efficiencyWarned = false;
          }
          // Soft leave: very low mood idle creatures may despawn slowly (non-workers less sticky)
          // Pass 6.4b: never throw on mesh / selection — Leaving? must not black-screen the canvas
          if (c.mood < 6 && !c.knockedOut && !c.isWorker && c.kind !== CreatureKind.Ashreaver && c.job === JobType.Idle && Math.random() < dt * 0.015) {
            this.walkOut(c,'A minion has left the Underkeep.');
          }
        } catch (err) {
          console.warn('[underkeep] mood tick failed', c?.id, err);
        }
      }
    } catch (err) {
      console.warn('[underkeep] updateMoods failed', err);
    }
  }

  /** Per-creature detour bookkeeping: where it last gave way, how often, and until when it may push through. */
  private sidestepMemo = new WeakMap<Creature, { x: number; y: number; n: number; push: number }>();

  /**
   * Wait on a body in the next tile, then path around every body standing nearby.
   * If the detours keep running into bodies (or there is no way round), shoulder through:
   * a creature flanked by two idlers must never be left re-planning on the spot forever.
   */
  private stepOrSidestep(c: Creature, dt: number): boolean {
    c.skipPassedWaypoints(this.grid);
    const next = c.pathIndex < c.path.length ? c.path[c.pathIndex] : null;
    const goal = c.path.length ? c.path[c.path.length - 1] : null;
    const nextIsGoal = !!next && !!goal && next.x === goal.x && next.y === goal.y;
    const memo = this.sidestepMemo.get(c);
    if (memo && this.time < memo.push) {
      c.stall = 0;
      return c.moveAlongPath(dt, this.grid);
    }
    if (!next || nextIsGoal || !this.tileBlockedBy(next.x, next.y, c)) {
      c.stall = 0;
      return c.moveAlongPath(dt, this.grid);
    }
    c.stall += dt;
    c.moving = false;
    if (c.stall < 0.55) return false;
    c.stall = 0;
    const cx = Math.round(c.x);
    const cy = Math.round(c.y);
    const tries = memo && memo.x === cx && memo.y === cy ? memo.n + 1 : 1;
    if (goal && tries <= 2) {
      const w = this.grid.width;
      const blocked = new Set<number>([next.y * w + next.x]);
      for (const o of this.creatures) {
        if (o === c || !o.alive || o.held || o.knockedOut || o.isPrisoner) continue;
        const ox = Math.round(o.x);
        const oy = Math.round(o.y);
        if (Math.abs(ox - cx) > 3 || Math.abs(oy - cy) > 3) continue;
        if (ox === goal.x && oy === goal.y) continue;
        if (this.tileBlockedBy(ox, oy, c)) blocked.add(oy * w + ox);
      }
      const alt = this.grid.findPath(c.x, c.y, goal.x, goal.y, { ...this.pathOptsFor(c), blocked });
      if (alt && alt.length > 1) {
        this.sidestepMemo.set(c, { x: cx, y: cy, n: tries, push: 0 });
        c.setPath(alt);
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.35, c.wz), 0xc8c0b0, 0.35);
        return false;
      }
    }
    // Boxed in: squeeze past for a moment rather than wait on bodies that are not going anywhere
    this.sidestepMemo.set(c, { x: cx, y: cy, n: 0, push: this.time + 1.1 });
    return c.moveAlongPath(dt, this.grid);
  }

  private tileBlockedBy(x: number, y: number, self: Creature): boolean {
    const center = this.grid.tileToWorld(x, y);
    for (const o of this.creatures) {
      if (o === self || !o.alive || o.held || o.knockedOut || o.isPrisoner) continue;
      if (Math.round(o.x) !== x || Math.round(o.y) !== y) continue;
      // A body that has only crossed the edge, or is already walking off, is not a wall.
      const dist = Math.hypot(center.x - o.wx, center.z - o.wz);
      if (dist > TILE_SIZE * 0.42) continue;
      const step = o.pathIndex < o.path.length ? o.path[o.pathIndex] : null;
      if (step && (step.x !== x || step.y !== y) && o.moving) continue;
      return true;
    }
    return false;
  }

  private updateCreatures(frame: number): void {
    const scholars: { c: Creature; active: number; haste: number }[] = [];
    let studyUsed = 0;
    for (const c of this.creatures) {
      if (!c.alive) continue;
      // Carrying a unit stops movement and jobs, not elapsed spell time.
      if (c.held || c.knockedOut || c.isPrisoner) {
        c.moving = false;
        c.stunTimer = Math.max(0, c.stunTimer - frame);
        c.attackCooldown = Math.max(0, c.attackCooldown - frame);
        c.slowTimer = Math.max(0, c.slowTimer - frame);
        c.speedBuff = Math.max(0, c.speedBuff - frame);
        c.hasteFor = Math.max(0, c.hasteFor - frame);
        continue;
      }
      // Let timers run during a stun. Only the free part of a frame can
      // advance a path or a job, including the last fraction of Haste.
      const stunned = Math.min(frame, Math.max(0,c.stunTimer));
      const dt = frame - stunned;
      c.stunTimer = Math.max(0,c.stunTimer - stunned);
      // Recover the part of this tick after a swing became ready, only
      // if another strike actually lands. Idle ticks never store credit.
      const previousCooldown = c.attackCooldown;
      c.attackCooldown = previousCooldown > frame + 1e-9 ? previousCooldown - frame : 0;
      const swingCredit = previousCooldown > 0 && c.attackCooldown === 0
        ? Math.max(0, Math.min(dt, frame - previousCooldown)) : 0;
      if (stunned > 0) {
        c.moving = false;
        c.slowTimer = Math.max(0,c.slowTimer - stunned);
        c.speedBuff = Math.max(0,c.speedBuff - stunned);
        c.hasteFor = Math.max(0,c.hasteFor - stunned);
      }
      if (dt <= 1e-9) continue;
      const hasteSeconds = Math.min(c.hasteFor, dt);
      c.hasteFor = Math.max(0, c.hasteFor - dt);
      if (c.fleeTimer > 0) c.fleeTimer = Math.max(0, c.fleeTimer - dt);
      const arrived = this.stepOrSidestep(c, dt);
      const active = arrived ? Math.max(0, dt - c.travelSeconds) : 0;
      const haste = Math.min(active, Math.max(0, hasteSeconds - c.travelSeconds));
      const workDt = active + 0.5 * haste;
      c.slowTimer = Math.max(0,c.slowTimer - dt);
      c.speedBuff = Math.max(0,c.speedBuff - dt);

      // Friendlies shoulder a closed door. It shuts once they leave. A latched-open door stays open.
      if (!c.isHero) {
        const doorTile = this.grid.get(Math.round(c.x), Math.round(c.y));
        if (doorTile && doorTile.door === DoorState.Closed) {
          doorTile.door = DoorState.Open;
          const key = this.doorKey(doorTile.x, doorTile.y);
          this.swungDoors.add(key);
          this.doorShutAt.set(key, this.time + 0.65);
          this.requestStructuralRebuild();
          this.mentioneOnce('doorSwing', MENTOR_LINES.doorSwing);
        } else if (doorTile && doorTile.door === DoorState.Open && this.swungDoors.has(this.doorKey(doorTile.x, doorTile.y))) {
          this.doorShutAt.set(this.doorKey(doorTile.x, doorTile.y), this.time + 0.65);
        }
      } else {
        this.triggerTrapsForHero(c);
        if (!c.alive || c.knockedOut || c.isPrisoner) continue;
      }

      if (c === this.possessed) {
        this.doCombat(c, dt);
      } else if (c.isWorker) {
        this.updateWorkerJob(c, workDt, arrived);
      } else if (!c.isHero) {
        if (c.job === JobType.Research && arrived && this.atWorkRoom(c)) {
          scholars.push({ c, active, haste });
          studyUsed = Math.max(studyUsed, active);
        } else {
          this.updateMinionJob(c, c.job === JobType.Craft ? workDt : active, arrived);
        }
      } else {
        this.updateHeroJob(c, dt);
      }
      if (swingCredit && c.attackCooldown > 0) c.attackCooldown = Math.max(0, c.attackCooldown - swingCredit);
      if (this.heartHp <= 0 || this.gold >= GOLD_WIN_THRESHOLD) break;
    }
    // Stuns end partway through a frame. Study starts when the first
    // scholar wakes, so a late arrival can miss the end of the boost.
    for (const { c, active, haste } of scholars) {
      if (!c.alive || c.job !== JobType.Research) continue;
      const available = Math.max(0, this.studySeconds - (studyUsed - active));
      const boosted = Math.min(active, available);
      const studyWork = boosted + 0.5 * Math.min(boosted, haste);
      this.updateMinionJob(c, active + 0.5 * haste, true, studyWork);
    }
    this.studySeconds = Math.max(0, this.studySeconds - studyUsed);
    this.settleDoors();
  }

  /** Shoulder-opened doors shut once no friendly is standing on them. */
  private settleDoors(): void {
    let changed = false;
    for (const key of [...this.swungDoors]) {
      const shutAt = this.doorShutAt.get(key) ?? 0;
      if (this.time < shutAt) continue;
      const [x, y] = key.split(',').map(Number);
      const tile = this.grid.get(x, y);
      if (!tile || tile.door !== DoorState.Open) {
        this.forgetSwung(x, y);
        continue;
      }
      if (this.doorOccupied(tile)) {
        this.doorShutAt.set(key, this.time + 0.35);
        continue;
      }
      tile.door = DoorState.Closed;
      this.forgetSwung(x, y);
      changed = true;
    }
    if (changed) this.requestStructuralRebuild();
  }

  private openDoors() {
    return this.grid.tiles.filter(t => t.explored && t.door === DoorState.Open);
  }

  private braceCost(x: number, y: number): number {
    const missing = DOOR_HP_CAP - this.doorIntegrity(x, y);
    return Math.ceil(DOOR_BRACE_COST * Math.min(1, missing / DOOR_BRACE_HEAL));
  }

  private clearTrap(x: number, y: number): void {
    const key = this.doorKey(x, y);
    this.chargedTraps.delete(key);
    this.spikeReady.delete(key);
  }

  private doorOccupied(tile: Vec2): boolean {
    return this.creatures.some(c => c.alive && !c.held &&
      Math.round(c.x) === tile.x && Math.round(c.y) === tile.y);
  }

  private wardTargets(heart: Vec2) {
    const distance = (t: Vec2) => Math.hypot(t.x-heart.x,t.y-heart.y);
    return this.grid.tiles.filter(t => t.explored && t.door === DoorState.Closed &&
      !this.wards.has(this.doorKey(t.x,t.y)))
      .sort((a,b) => distance(a)-distance(b))
      .slice(0, Math.min(3, Math.floor(this.mana / WARD_MANA)));
  }

  private inReach(tile: Vec2, c: Creature): boolean {
    return Math.hypot(tile.x-c.x,tile.y-c.y) <= 3 &&
      this.grid.hasLineOfSight(tile.x,tile.y,c.x,c.y);
  }

  private hornTargets(tile: Vec2): Creature[] {
    return this.creatures.filter(c => c.alive && !c.held && !c.isHero && !c.knockedOut && !c.isPrisoner &&
      (c.stunTimer > 0 || c.slowTimer > 0) && this.inReach(tile,c));
  }

  private sentryTargets(tile: Vec2, raiders: Creature[]): Creature[] {
    const distance = (c: Creature) => Math.hypot(tile.x-c.x,tile.y-c.y);
    return raiders.filter(c => this.inReach(tile,c))
      .sort((a,b) => b.goldCarried-a.goldCarried || distance(a)-distance(b));
  }

  private sentryTarget(tile: Vec2): Creature | undefined {
    return this.sentryTargets(tile,this.activeRaiders())[0];
  }

  /** Plans are short-lived. Never execute a target list retained by the HUD. */
  private watchPlans() {
    const plans = new Map<string, { row: WatchRow; tile: Tile; run: () => void }>();
    const enemies = this.activeRaiders();
    for (const tile of this.grid.tiles) {
      const heart = tile.kind === TileKind.Heart;
      if (!tile.explored || !(heart || tile.door || tile.trap || tile.rally)) continue;
      const {x,y} = tile;
      const key = this.doorKey(x,y);
      const near = this.sentryTargets(tile,enemies);
      const add = (icon: string, name: string, status: string, action: string, effect: string,
                   cost: number, reason: string, execute: () => void) => {
        const id = icon + '-' + key;
        const price = cost ? cost + ' mana' : '1 ward';
        const blocked = reason || (this.mana < cost ? 'Need ' + Math.ceil(cost-this.mana) + ' more' : '');
        const row = {id,icon,name,location:key,status,threats:near.length,action,effect,price,blocked};
        plans.set(id, {row, tile, run: () => {
          if (blocked) return;
          this.mana -= cost;
          execute();
          const w = this.grid.tileToWorld(x,y);
          this.renderer.spawnFx(new THREE.Vector3(w.x,0.7,w.z),0x6ce9e5,0.8);
        }});
      };
      if (heart) {
        const targets = near.filter(c => c.stunTimer <= 0);
        add('heart','Heart',Math.ceil(this.heartHp) + ' / ' + HEART_MAX_HP + ' HP','Pulse',
          'Stun active raiders within 3 tiles for 2s.',30,targets.length ? '' : 'No targets',() => {
            for (const c of targets) c.stunTimer = 2;
          });
      }
      if (tile.door) {
        const closed = tile.door === DoorState.Closed;
        const ward = this.wards.has(key);
        const status = this.doorIntegrity(x,y) + ' HP • ' + (!closed ? 'Open' : ward ? 'Warded' : 'Closed');
        const targets = near.filter(c => Math.hypot(c.x-x,c.y-y) <= 2);
        add('door','Door',status,'Ward burst','Spend the ward to hit raiders within 2 tiles for 34 damage.',
          0,!closed ? 'Close door' : !ward ? 'Need ward' : !targets.length ? 'No targets' : '',() => {
            this.wards.delete(key);
            for (const c of targets) this.applyDamage(c,34);
          });
      }
      if (tile.trap === TrapType.Sentry) {
        add('sentry','Sentry',this.chargedTraps.has(key) ? 'Shrapnel' : 'Loaded','Split shot',
          'Spend one bolt to hit two raiders within 3 tiles.',16,near.length < 2 ? 'Need 2 foes' : '',() => {
            // Both bolts leave together. Resolve the second after the original shrapnel.
            const other = near[1];
            this.fireSentry(tile,near[0]);
            if (!other.alive || other.knockedOut) return;
            const w = this.grid.tileToWorld(x,y);
            this.renderer.spawnProjectile(new THREE.Vector3(w.x,1.6,w.z),
              new THREE.Vector3(other.wx,0.9,other.wz),0x6ce9e5,22,0.2);
            this.applyDamage(other,this.boltDamage(other));
          });
      }
      if (tile.trap === TrapType.Spike) {
        const wait = Math.ceil((this.spikeReady.get(key) ?? 0) - this.time);
        const status = wait > 0 ? 'Reset in ' + wait + 's' : this.chargedTraps.has(key) ? 'Snare ready' : 'Armed';
        const targets = near.filter(c => Math.hypot(c.x-x,c.y-y) <= 2 && c.slowTimer < 1);
        add('spike','Spikes',status,'Frost ring','Slow raiders within 2 tiles for 5s. Starts reset.',14,
          wait > 0 ? 'Resetting' : !targets.length ? 'No targets' : '',() => {
            this.spikeReady.set(key,this.time + this.spikeDelay());
            for (const c of targets) c.slowTimer = 5;
          });
      }
      if (tile.rally) {
        const targets = this.creatures.filter(c => c.alive && !c.isHero && !c.held && !c.isPrisoner &&
          !c.knockedOut && c.speedBuff < 1 && this.inReach(tile,c));
        add('rally','Banner',targets.length + ' ready','March','Speed up allies within 3 tiles for 6s.',12,
          targets.length ? '' : 'None ready',() => {
            for (const c of targets) c.speedBuff = 6;
          });
      }
    }
    return plans;
  }

  private syncWatch(): void {
    this.hud.setWatch(Array.from(this.watchPlans().values(), p => p.row),this.mana);
  }

  private watchAction(id: string, focus: boolean): void {
    if (!this.hud.isWatchOpen() || this.gameOver || this.hud.isModalOpen()) return;
    const plan = this.watchPlans().get(id);
    if (!plan || (!focus && plan.row.blocked)) return this.syncWatch();
    if (focus) {
      if (this.held || this.possessed) return this.deny('Release the creature before scouting.');
      this.hud.closePanels();
      this.disarmSpells();
      this.setTool('select');
      this.clearSelection();
      this.focusTile(plan.tile.x,plan.tile.y);
      this.inspectTileAt(plan.tile.x,plan.tile.y);
      return;
    }
    plan.run();
    this.hud.sayNow(plan.row.name + ' • ' + plan.row.action);
    this.audio.play('spell');
    this.refreshInspector();
    this.syncMissionHud();
    this.syncSpellHud();
    this.syncWatch();
    this.saveNow();
  }

  private boltDamage(c?: Creature): number {
    return 38 + 3 * this.researchRank + (c?.isChampion ? CHAMPION_BONUS : 0);
  }
  private spikeDelay(): number { return 3.4 - 0.2 * this.researchRank; }

  /** Check the live tile and resources again in case they changed since pointerdown. */
  private defenseOrder(id: string, {x, y}: Vec2): void {
    const tile = this.grid.get(x, y);
    if (!tile?.explored || this.gameOver) return;
    const key = this.doorKey(x, y);
    let result: string;
    switch (id) {
      case 'priority': {
        if (tile.room !== RoomType.Workshop || tile.kind !== TileKind.Claimed) return;
        const choices: Array<Kit | 'auto'> = ['auto', 'door', 'sentry'];
        if (this.spikesUnlocked()) choices.push('spike');
        this.kitPriority = choices[(choices.indexOf(this.kitPriority) + 1) % choices.length];
        result = this.kitPriority === 'auto' ? 'Workshops rotate kits.' : 'Workshops favor ' + this.kitPriority + ' kits.';
        break;
      }
      case 'refit':
        if (tile.door !== DoorState.Closed || this.doorIntegrity(x,y) >= DOOR_HP_CAP || this.doorKits < 1) return;
        this.doorKits--;
        this.doorHp.set(key, DOOR_HP_CAP);
        result = 'Door refitted. Full integrity.';
        break;
      case 'ward-line': {
        if (tile.kind !== TileKind.Heart) return;
        const doors = this.wardTargets(tile);
        if (!doors.length) return;
        for (const d of doors) this.wards.add(this.doorKey(d.x,d.y));
        this.mana -= doors.length * WARD_MANA;
        result = 'Doors warded · ' + doors.length;
        break;
      }
      case 'fire': {
        if (tile.trap !== TrapType.Sentry) return;
        const target = this.sentryTarget(tile);
        if (!target) return;
        this.fireSentry(tile, target);
        result = 'Bolt fired · ' + this.boltDamage(target) + ' damage';
        break;
      }
      case 'reset':
        if (tile.trap !== TrapType.Spike || this.mana < RESET_MANA || (this.spikeReady.get(key) ?? 0) <= this.time) return;
        this.mana -= RESET_MANA;
        this.spikeReady.delete(key);
        result = 'Spike plate ready.';
        break;
      case 'horn': {
        if (!tile.rally || this.mana < HORN_MANA) return;
        const targets = this.hornTargets(tile);
        if (!targets.length) return;
        for (const ally of targets) {
          ally.stunTimer = ally.slowTimer = 0;
          this.safeMood(ally, ally.mood + 10);
          this.floatWorld(ally.wx, ally.wz, 'RALLIED', '#99ffda');
        }
        this.mana -= HORN_MANA;
        this.audio.play('horn');
        result = 'Allies rallied · ' + targets.length;
        break;
      }
      case 'seal': {
        if (tile.kind !== TileKind.Heart) return;
        const doors = this.openDoors();
        let sealed = 0;
        for (const door of doors) {
          if (this.doorOccupied(door)) continue;
          door.door = DoorState.Closed;
          this.forgetSwung(door.x, door.y);
          sealed++;
        }
        if (sealed) this.requestStructuralRebuild();
        result = `Sealed ${sealed} of ${doors.length} doors.` + (sealed < doors.length ? ' Occupied doors left open.' : '');
        break;
      }
      case 'ward':
        if (tile.door !== DoorState.Closed || this.wards.has(key) || this.mana < WARD_MANA) return;
        this.mana -= WARD_MANA;
        this.wards.add(key);
        result = 'Ward armed. The next bash will stun and slow the attacker.';
        break;
      case 'shrapnel':
        if (tile.trap !== TrapType.Sentry || this.chargedTraps.has(key) || this.sentryKits < 1) return;
        this.sentryKits--;
        this.chargedTraps.add(key);
        result = 'Shrapnel loaded. Nearby raiders will take ' + FRAGMENT_DAMAGE + ' damage.';
        break;
      case 'snare':
        if (tile.trap !== TrapType.Spike || this.chargedTraps.has(key) || this.mana < SNARE_MANA) return;
        this.mana -= SNARE_MANA;
        this.chargedTraps.add(key);
        result = 'Snare armed. The next raider will slow for 4 seconds.';
        break;
      default: return;
    }
    this.audio.play('click');
    this.hud.sayNow(result);
    this.refreshInspector();
    this.syncMissionHud();
    this.syncSpellHud();
    this.saveNow();
  }

  /** Manual fire and contact fire consume the same bolt. Fragments spread from impact. */
  private fireSentry(t: Tile, c: Creature): void {
    this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.1, c.wz), 0xffaa44, 0.55);
    this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.4, c.wz), 0xff6622, 0.4);
    const at = this.grid.tileToWorld(t.x, t.y);
    this.renderer.spawnProjectile(
      new THREE.Vector3(at.x, 1.6, at.z), new THREE.Vector3(c.wx, 0.9, c.wz), 0xffc060, 22, 0.2
    );
    this.renderer.addShake(0.28);
    this.audio.play('trap');
    const loaded = this.chargedTraps.has(this.doorKey(t.x, t.y));
    t.trap = TrapType.None;
    this.clearTrap(t.x, t.y);
    this.requestStructuralRebuild();
    this.hud.say(MENTOR_LINES.sentryFire);
    this.applyDamage(c, this.boltDamage(c));
    if (loaded) {
      for (const other of this.activeRaiders()) {
        if (other === c || Math.abs(other.x - c.x) + Math.abs(other.y - c.y) > 1) continue;
        this.renderer.spawnFx(new THREE.Vector3(other.wx, 0.8, other.wz), 0xff9036, 0.35);
        other.stunTimer = Math.max(other.stunTimer, 0.8);
        this.applyDamage(other, FRAGMENT_DAMAGE);
      }
    }
  }

  /** Sentry fires once. Spikes re-arm after a short cooldown. */
  private triggerTrapsForHero(c: Creature): void {
    const t = this.grid.get(c.x, c.y);
    if (!t || t.trap === TrapType.None) return;
    if (t.trap === TrapType.Sentry) {
      this.fireSentry(t,c);
      return;
    }
    if (t.trap === TrapType.Spike) {
      const key = `${t.x},${t.y}`;
      if ((this.spikeReady.get(key) ?? 0) > this.time) return;
      this.spikeReady.set(key, this.time + this.spikeDelay());
      if (this.chargedTraps.delete(key)) {
        c.slowTimer = Math.max(c.slowTimer, 4);
        for (const other of this.activeRaiders()) {
          if (other !== c && Math.abs(other.x-t.x) + Math.abs(other.y-t.y) <= 1)
            other.slowTimer = Math.max(other.slowTimer, 2);
        }
        this.floatWorld(c.wx, c.wz, 'SNARED', '#afeaff');
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.35, c.wz), 0x62e1ff, 0.65);
      }
      this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.45, c.wz), 0xffd0d0, 0.4);
      this.renderer.addShake(0.18);
      this.audio.play('trap');
      this.mentioneOnce('spikeFire', MENTOR_LINES.spikeFire);
      this.applyDamage(c, 18 + this.researchRank * 3 + (c.isChampion ? CHAMPION_BONUS : 0));
    }
  }

  private updateWorkerJob(c: Creature, dt: number, arrived: boolean): void {
    if (c.job === JobType.Wander) {
      if (arrived) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.setPath(null);
      }
      return;
    }
    if (c.job === JobType.Fight) {
      const foe = this.creatures.find(
        (h) => h.alive && h.isHero && !h.held && !h.knockedOut && !h.isPrisoner && Math.hypot(h.x - c.x, h.y - c.y) < 7 &&
          this.canEngage(c,h)
      );
      if (!foe) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        return;
      }
      this.doCombat(c, dt);
      return;
    }
    if (c.job === JobType.Flee) {
      if (arrived || c.fleeTimer <= 0) {
        c.job = JobType.Idle;
        c.setPath(null);
      }
      return;
    }
    if (c.job === JobType.DragPrisoner) {
      if (!c.jobTarget) {
        c.job = JobType.Idle;
        c.workTimer = 0;
        return;
      }
      // workTimer == 0 → seek KO; workTimer == ko.id → haul to Prison
      if (c.workTimer <= 0) {
        const ko = this.creatures.find(
          (h) =>
            h.alive &&
            h.isHero &&
            h.knockedOut &&
            !h.isPrisoner &&
            !h.held &&
            h.id === c.rescueId &&
            h.x === c.jobTarget!.x && h.y === c.jobTarget!.y
        );
        if (!arrived && c.pathIndex < c.path.length) return;
        if (!ko) {
          c.job = JobType.Idle;
          c.jobTarget = null;
          return;
        }
        if (Math.hypot(c.x - ko.x, c.y - ko.y) > 1.6) {
          const path = this.pathFor(c, ko.x, ko.y);
          if (path) {
            c.setPath(path);
            c.jobTarget = { x: ko.x, y: ko.y };
          } else {
            c.job = JobType.Idle;
            c.jobTarget = null;
          }
          return;
        }
        const prison = this.findRoomTile(RoomType.Prison, c.x, c.y, c);
        if (!prison) {
          c.job = JobType.Idle;
          c.jobTarget = null;
          return;
        }
        c.workTimer = ko.id;
        c.jobTarget = prison;
        const path = this.pathFor(c, prison.x, prison.y);
        if (path) c.setPath(path);
        else {
          c.job = JobType.Idle;
          c.workTimer = 0;
          c.jobTarget = null;
        }
        return;
      }
      const ko = this.creatures.find(h => h.id === c.workTimer && h.alive && h.knockedOut && !h.held && !h.isPrisoner);
      if (ko) {
        ko.wx = c.wx;
        ko.wz = c.wz;
        ko.x = c.x;
        ko.y = c.y;
      } else {
        c.setPath(null);
        c.job = JobType.Idle;
        c.workTimer = 0;
        c.jobTarget = null;
        return;
      }
      if (!arrived && c.pathIndex < c.path.length) return;
      const dest = c.jobTarget;
      if (dest && c.x === dest.x && c.y === dest.y && this.grid.get(dest.x, dest.y)?.room === RoomType.Prison) {
        this.imprisonCreature(ko, dest.x, dest.y);
      }
      c.workTimer = 0;
      c.job = JobType.Idle;
      c.jobTarget = null;
      c.setPath(null);
      return;
    }
    if (c.job === JobType.DragWounded) {
      if (!c.jobTarget) {
        c.job = JobType.Idle;
        c.workTimer = 0;
        return;
      }
      // workTimer == 0 → seek KO ally; workTimer == id → haul to Lair bed
      if (c.workTimer <= 0) {
        const ko = this.creatures.find(
          (h) =>
            h.alive &&
            !h.isHero &&
            !h.isWorker &&
            h.knockedOut &&
            !h.held &&
            h.id === c.rescueId &&
            h.x === c.jobTarget!.x && h.y === c.jobTarget!.y
        );
        if (!arrived && c.pathIndex < c.path.length) return;
        if (!ko) {
          c.job = JobType.Idle;
          c.jobTarget = null;
          return;
        }
        if (Math.hypot(c.x - ko.x, c.y - ko.y) > 1.6) {
          const path = this.pathFor(c, ko.x, ko.y);
          if (path) {
            c.setPath(path);
            c.jobTarget = { x: ko.x, y: ko.y };
          } else {
            c.job = JobType.Idle;
            c.jobTarget = null;
          }
          return;
        }
        // A flying casualty may have access to a bed across lava that
        // its rescuer cannot reach. Choose from the worker's routes.
        const bed = this.findFreeOrOwnedBed(ko,c);
        if (!bed) {
          c.job = JobType.Idle;
          c.jobTarget = null;
          return;
        }
        ko.bedKey = `${bed.x},${bed.y}`;
        this.bedOwners.set(ko.bedKey, ko.id);
        c.workTimer = ko.id;
        c.jobTarget = bed;
        const path = this.grid.findPath(c.x, c.y, bed.x, bed.y, this.pathOptsFor(c));
        if (path) c.setPath(path);
        else {
          this.releaseBed(ko);
          c.job = JobType.Idle;
          c.workTimer = 0;
          c.jobTarget = null;
        }
        return;
      }
      const ko = this.creatures.find(h => h.id === c.workTimer && h.alive && h.knockedOut && !h.held && !h.isPrisoner);
      if (ko) {
        ko.wx = c.wx;
        ko.wz = c.wz;
        ko.x = c.x;
        ko.y = c.y;
      } else {
        c.setPath(null);
        c.job = JobType.Idle;
        c.workTimer = 0;
        c.jobTarget = null;
        return;
      }
      if (!arrived && c.pathIndex < c.path.length) return;
      const dest = c.jobTarget;
      if (dest && c.x === dest.x && c.y === dest.y && this.grid.get(dest.x, dest.y)?.room === RoomType.Lair &&
          this.bedOwners.get(`${dest.x},${dest.y}`) === ko.id) {
        ko.knockedOut = false;
        ko.hp = Math.max(ko.hp, Math.floor(ko.maxHp * 0.3));
        ko.x = dest.x;
        ko.y = dest.y;
        const ww = this.grid.tileToWorld(dest.x, dest.y);
        ko.wx = ww.x;
        ko.wz = ww.z;
        ko.job = JobType.Sleep;
        ko.jobTarget = { x: dest.x, y: dest.y };
        ko.bedKey = `${dest.x},${dest.y}`;
        this.bedOwners.set(ko.bedKey, ko.id);
        ko.setPath(null);
        this.hud.sayNow(MENTOR_LINES.lairResting);
        this.renderer.spawnFx(new THREE.Vector3(ko.wx, 0.9, ko.wz), 0x60e090, 0.55);
      }
      c.workTimer = 0;
      c.job = JobType.Idle;
      c.jobTarget = null;
      c.setPath(null);
      return;
    }
    // Scrabblers never eat/sleep. Craft shares the workshop loop with minions.
    if (c.job === JobType.Eat || c.job === JobType.Sleep) {
      c.job = JobType.Idle;
      c.jobTarget = null;
      c.setPath(null);
      return;
    }
    if (c.job === JobType.Craft) {
      this.updateMinionJob(c, dt, arrived);
      return;
    }
    if (!c.jobTarget) return;
    const t = this.grid.get(c.jobTarget.x, c.jobTarget.y);
    if (!t) {
      c.job = JobType.Idle;
      return;
    }

    if (c.job === JobType.Dig || c.job === JobType.Mine) {
      if (t.mark !== MarkType.Dig) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.setPath(null);
        return;
      }
      if (!arrived && c.pathIndex < c.path.length) return;
      // Must stand on an orthogonal neighbor (planted at dig face)
      const manhattan = Math.abs(c.x - t.x) + Math.abs(c.y - t.y);
      if (manhattan !== 1) {
        const path = this.pathAdjacentFor(c, t.x, t.y);
        if (path) c.setPath(path);
        else {
          c.job = JobType.Idle;
          c.jobTarget = null;
        }
        return;
      }
      // Face the block — pickaxe swing synced via digAnim in Creature.syncMesh
      const tw = this.grid.tileToWorld(t.x, t.y);
      c.faceToward(tw.x, tw.z);
      const stand = this.grid.tileToWorld(c.x, c.y);
      const hug = 0.36;
      const txw = stand.x + (tw.x - stand.x) * hug;
      const tzw = stand.z + (tw.z - stand.z) * hug;
      c.wx += (txw - c.wx) * Math.min(1, 10 * dt);
      c.wz += (tzw - c.wz) * Math.min(1, 10 * dt);
      c.moving = false;
      c.workTimer += dt;
      // Chip cadence ~0.32s at full efficiency; low mood digs visibly slower
      const digCadence = 0.32 / Math.max(0.5, Math.min(1.25, c.workEfficiency()));
      if (c.workTimer >= digCadence) {
        c.workTimer -= digCadence;
        const wpos = this.grid.tileToWorld(t.x, t.y);
        this.renderer.spawnDigDebris(
          wpos.x,
          wpos.z,
          t.kind === TileKind.Gem ? 0x40e0c0 : t.kind === TileKind.Gold ? 0xe0b040 : 0xc08040
        );
        this.audio.play(t.kind === TileKind.Gem || t.kind === TileKind.Gold ? 'gold' : 'dig');
        // Skip extra spark under dig load (debris alone is enough)

        if (t.kind === TileKind.Gold || t.kind === TileKind.Gem) {
          const mined = t.kind === TileKind.Gem
            ? Math.min(40, Math.max(0, GEM_LOAD - c.goldCarried)) : Math.min(40, t.goldAmount);
          if (t.kind === TileKind.Gold) t.goldAmount -= mined;
          c.goldCarried += mined;
          t.digProgress = Math.min(t.kind === TileKind.Gem ? 0.35 : 1, t.digProgress + 0.2 * c.workEfficiency());
          this.renderer.updateDigVisual(t.x, t.y, t.digProgress, t.kind);
          this.mentioneOnce('firstGold', MENTOR_LINES.firstGold);
          if (t.kind === TileKind.Gem) this.mentioneOnce('gemSeam', MENTOR_LINES.gemSeam);
          if (t.kind === TileKind.Gold && t.goldAmount <= 0) {
            t.kind = TileKind.Dirt;
            t.mark = MarkType.None;
            t.goldAmount = 0;
            t.digProgress = 0;
            this.noteFogChange(this.grid.revealAround(t.x, t.y, 1));
            this.noteFogChange(this.grid.revealFromTerritory());
            this.grantDigFind(t.x, t.y, true);
            this.requestStructuralRebuild();
            c.job = JobType.Idle;
            c.jobTarget = null;
          } else if (c.goldCarried >= GEM_LOAD) {
            c.job = JobType.Idle;
            c.jobTarget = null;
            c.setPath(null);
          }
        } else if (t.kind === TileKind.Earth) {
          t.digProgress = Math.min(1, t.digProgress + 0.34 * c.workEfficiency());
          this.renderer.updateDigVisual(t.x, t.y, t.digProgress, t.kind);
          if (t.digProgress >= 1) {
            this.finishEarthCut(t);
            c.job = JobType.Idle;
            c.jobTarget = null;
            this.saveNow();
          }
        } else {
          t.mark = MarkType.None;
          t.digProgress = 0;
          c.job = JobType.Idle;
          c.jobTarget = null;
          this.marksDirty = true;
        }
      }
    } else if (c.job === JobType.Claim) {
      if (t.mark !== MarkType.Claim) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.setPath(null);
        return;
      }
      if (!arrived && c.pathIndex < c.path.length) return;
      if (Math.hypot(c.x - t.x, c.y - t.y) > 1.2) {
        const path = this.pathFor(c, t.x, t.y);
        if (path) c.setPath(path);
        else {
          c.job = JobType.Idle;
          c.jobTarget = null;
        }
        return;
      }
      if (t.kind !== TileKind.Dirt) {
        t.mark = MarkType.None;
        c.job = JobType.Idle;
        c.jobTarget = null;
        this.marksDirty = true;
        return;
      }
      c.workTimer += dt;
      // Fast claim — stone floor appears almost instantly (imps hop on the tile)
      if (c.workTimer >= 0.28) {
        t.kind = TileKind.Claimed;
        t.claimedProgress = 1;
        t.claimOrder = undefined;
        t.mark = MarkType.None;
        if (t.room === RoomType.Portal) {
          this.mentioneOnce('portalClaimed', MENTOR_LINES.portalClaimed);
          this.mentioneOnce('portal', MENTOR_LINES.portal);
        }
        this.noteFogChange(this.grid.revealFromTerritory());
        this.requestStructuralRebuild();
        c.job = JobType.Idle;
        c.jobTarget = null;
        const wpos = this.grid.tileToWorld(t.x, t.y);
        this.renderer.spawnFx(new THREE.Vector3(wpos.x, 0.3, wpos.z), 0xc8bca8, 0.4);
        this.mentioneOnce('claim', MENTOR_LINES.claim);
        this.mentioneOnce('fog', MENTOR_LINES.fog);
        this.saveNow();
      }
    } else if (c.job === JobType.Fortify) {
      if (t.mark !== MarkType.Fortify || t.kind !== TileKind.Earth || t.fortified) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.setPath(null);
        return;
      }
      if (!arrived && c.pathIndex < c.path.length) return;
      if (Math.abs(c.x - t.x) + Math.abs(c.y - t.y) !== 1) {
        const path = this.pathAdjacentFor(c, t.x, t.y);
        if (path) c.setPath(path);
        else {
          c.job = JobType.Idle;
          c.jobTarget = null;
        }
        return;
      }
      c.workTimer += dt;
      if (c.workTimer >= 1.15) {
        if (t.kind === TileKind.Earth && t.mark === MarkType.Fortify) {
          t.fortified = true;
        }
        t.mark = MarkType.None;
        this.requestStructuralRebuild();
        c.job = JobType.Idle;
        c.jobTarget = null;
      }
    } else if (c.job === JobType.Haul) {
      if (t.room !== RoomType.Treasury && t.kind !== TileKind.Heart) {
        c.setPath(null);
        c.jobTarget = null;
        c.job = JobType.Idle;
        return;
      }
      if (!arrived) return;
      if (c.x !== t.x || c.y !== t.y) {
        const path = this.grid.findPath(c.x, c.y, t.x, t.y, this.pathOptsFor(c));
        c.setPath(path);
        if (!path) {
          c.jobTarget = null;
          c.job = JobType.Idle;
        }
        return;
      }
      if (c.goldCarried > 0) {
        const deposited = this.addGold(c.goldCarried);
        c.goldCarried -= deposited;
        if (deposited > 0) {
          this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.6, c.wz), 0xffd040, 0.55);
          this.floatWorld(c.wx, c.wz, `+${Number(deposited.toFixed(2))}g`, '#ffd24a');
          this.audio.play('gold');
          this.mentioneOnce('firstGold', MENTOR_LINES.firstGold);
        }
        if (c.goldCarried > 0) {
          this.mentioneOnce('treasuryFull', MENTOR_LINES.treasuryFull);
        }
      }
      // Always leave Haul after a deposit attempt — leftover gold stays in claws.
      // Sitting on the Heart with a full vault used to freeze the worker.
      if (c.goldCarried <= 0) c.goldCarried = 0;
      c.job = JobType.Idle;
      c.jobTarget = null;
    }
  }

  /** One Wagerden spin. The stake leaves the purse before the dice land. */
  private spinWager(c: Creature): void {
    const mood = Number.isFinite(c.mood) ? c.mood : 72;
    if (this.wagersClosed || (this.reserveWages && this.spareGold() < WAGER_STAKE)) {
      c.job = JobType.Idle;
      c.jobTarget = null;
      return;
    }
    if (this.gold < WAGER_STAKE) {
      this.safeMood(c, mood - 4);
      c.job = JobType.Idle;
      c.jobTarget = null;
      this.mentioneOnce('wagerDry', MENTOR_LINES.wagerDry);
      return;
    }
    if (this.vaultCap() - this.gold < WAGER_STAKE) {
      c.job = JobType.Idle;
      c.jobTarget = null;
      this.mentioneOnce('wagerFull', MENTOR_LINES.wagerFull);
      return;
    }
    this.gold -= WAGER_STAKE;
    if (Math.random() < 0.5) {
      const got = this.addGold(WAGER_STAKE * 2);
      this.safeMood(c, mood + 8);
      this.floatWorld(c.wx, c.wz, `+${got - WAGER_STAKE}g`, '#ffd24a');
      this.audio.play('gold');
    } else {
      this.safeMood(c, mood - 6);
      this.floatWorld(c.wx, c.wz, `-${WAGER_STAKE}g`, '#ff8866');
    }
  }

  private atWorkRoom(c: Creature): boolean {
    return !c.held && !c.knockedOut && c.stunTimer <= 0 &&
      c.jobTarget?.x === c.x && c.jobTarget.y === c.y &&
      this.grid.get(c.x, c.y)?.room === this.workRoom(c);
  }

  private workRoom(c: Creature): RoomType | undefined {
    switch (c.job) {
      case JobType.Train: return c.level < 4 ? RoomType.Training : RoomType.CombatPit;
      case JobType.Research: return RoomType.Library;
      case JobType.Sleep: return RoomType.Lair;
      case JobType.Eat: return RoomType.Hatchery;
      case JobType.Pray: return RoomType.Temple;
      case JobType.Gamble: return RoomType.Casino;
      case JobType.Craft: return RoomType.Workshop;
    }
  }

  private updateMinionJob(c: Creature, dt: number, arrived: boolean, studyWork = Math.min(dt, this.studySeconds)): void {
    const room = this.workRoom(c);
    if (room !== undefined) {
      const target = c.jobTarget;
      const valid = target && this.grid.get(target.x, target.y)?.room === room &&
        (c.job !== JobType.Gamble || !this.wagersClosed) &&
        (c.job !== JobType.Train || c.level < 10) &&
        (c.job !== JobType.Research || this.researchRank < RESEARCH_CAP) &&
        (c.job !== JobType.Sleep || this.bedOwners.get(`${target.x},${target.y}`) === c.id);
      if (valid && !arrived) return;
      if (!valid || c.x !== target.x || c.y !== target.y) {
        if (valid) {
          const path = this.grid.findPath(c.x, c.y, target.x, target.y, this.pathOptsFor(c));
          if (path) {
            c.setPath(path);
            return;
          }
        }
        if (c.job === JobType.Sleep) this.releaseBed(c);
        c.eatAnnounced = false;
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.setPath(null);
        return;
      }
    }
    if (c.job === JobType.Eat) {
      // Arrived — feast toast every meal (not once-per-game)
      if (!c.eatAnnounced) {
        c.eatAnnounced = true;
        this.hud.say(MENTOR_LINES.feasting);
        this.renderer.spawnCareSparks(c.wx, c.wz, 'feast', true);
        c.pulseTint('feast', 1.4);
      }
      // Consume hatchery food while eating
      if (this.hatcheryFood > 0) {
        const fed = Math.min(dt, this.hatcheryFood / 1.8, c.hunger / 70);
        this.hatcheryFood = Math.max(0, this.hatcheryFood - 1.8 * fed);
        c.hunger = Math.max(0, c.hunger - 70 * fed - 12 * (dt-fed));
        // Loud food-spark VFX while pecking (screenshot-readable)
        if (Math.random() < dt * 5) {
          this.renderer.spawnCareSparks(c.wx, c.wz, 'feast', false);
          c.pulseTint('feast', 0.7);
        }
      } else {
        c.hunger = Math.max(0, c.hunger - 12 * dt); // meager scraps
      }
      if (c.hunger < 5) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        c.eatAnnounced = false;
      }
    } else if (c.job === JobType.Sleep) {
      const lairBonus = roomSizeEfficiencyBonus(this.grid.roomTiles(this.grid.get(c.x,c.y)!).size);
      c.sleepNeed = Math.max(0, c.sleepNeed - 40 * dt * (1 + lairBonus * 0.5));
      // Rest heals + visible regen cue (room-size efficiency)
      const before = c.hp;
      // Critical care runs at 18 HP/s only for the portion below half health.
      const recovery = dt * (1 + lairBonus);
      const urgent = Math.min(recovery, Math.max(0, c.maxHp / 2 - c.hp) / 18);
      if (c.hp < c.maxHp) c.hp = Math.min(c.maxHp, c.hp + 12 * recovery + 6 * urgent);
      if (c.hp > before) {
        c.restHealAcc += dt;
        if (Math.random() < dt * 4.5) {
          this.renderer.spawnCareSparks(c.wx, c.wz, 'heal', false);
          c.pulseTint('heal', 0.75);
        }
        if (c.restHealAcc >= 1.6) {
          c.restHealAcc = 0;
          this.hud.say(MENTOR_LINES.lairResting);
          this.renderer.spawnCareSparks(c.wx, c.wz, 'heal', true);
          c.pulseTint('heal', 1.5);
        }
      }
      if (c.sleepNeed < 5 && c.hp >= c.maxHp * 0.95) {
        c.job = JobType.Idle;
        c.jobTarget = null;
        // Keep bed reservation for attraction/capacity; release only if leaving dungeon
      }
    } else if (c.job === JobType.Craft) {
      c.setPath(null);
      const team = this.atWorkRoom(c) && this.creatures.some(o => o !== c && o.alive && !o.isHero &&
        !o.isPrisoner && o !== this.possessed && o.job === JobType.Craft && this.atWorkRoom(o) &&
        Math.abs(c.x-o.x) + Math.abs(c.y-o.y) === 1);
      c.workTimer += dt * c.workEfficiency() * (c.kind === CreatureKind.Forgebrute ? 1.7 : 1) * (team ? 1.25 : 1);
      if (Math.random() < dt * 0.5) {
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.7, c.wz), 0xffaa44, 0.3);
      }
      const craftTime = c.kind === CreatureKind.Forgebrute ? 3.6 : 6;
      if (c.workTimer >= craftTime) {
        c.workTimer -= craftTime;
        const made = this.finishCraft(c.kind === CreatureKind.Forgebrute);
        if (made) {
          const label = made === 'door' ? 'Door' : made === 'sentry' ? 'Sentry' : 'Spike';
          this.hud.sayNow(MENTOR_LINES.craftKit.replace('%k', label));
          this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.1, c.wz), made === 'spike' ? 0xff6630 : 0xffd070, 0.75);
          this.audio.play('trap');
        }
        if (!this.workshopNeedsKits(c.kind === CreatureKind.Forgebrute)) {
          c.job = JobType.Idle;
          c.jobTarget = null;
        }
      }
    } else if (c.job === JobType.Research && arrived) {
      // Gravemage (and library researchers) unlock/improve spells over time
      const libBonus = roomSizeEfficiencyBonus(this.grid.roomTiles(this.grid.get(c.x,c.y)!).size);
      this.researchProgress += 12 * (dt + 0.5 * studyWork) * (1 + libBonus);
      if (Math.random() < dt * 0.35) {
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.9, c.wz), 0x8866ff, 0.35);
      }
      this.finishResearchRank(c);
    } else if (c.job === JobType.Guard) {
      if (!c.jobTarget) {
        c.job = JobType.Idle;
        return;
      }
      if (!arrived && c.path.length > 0) return;
      if (c.x !== c.jobTarget.x || c.y !== c.jobTarget.y) {
        const path = this.pathFor(c, c.jobTarget.x, c.jobTarget.y);
        if (path) c.setPath(path);
        return;
      }
      // Hold post — idle stance at rally / Guard Room
      c.setPath(null);
      return;
    } else if (c.job === JobType.Train && arrived) {
      const onPit = room === RoomType.CombatPit;
      const pit = onPit ? this.grid.roomTiles(this.grid.get(c.x,c.y)!) : null;
      const sparring =
        pit &&
        this.creatures.some(
          (o) =>
            o !== c &&
            o.alive &&
            !o.isHero && o.level >= 4 && o.level < 10 &&
            o.job === JobType.Train && this.atWorkRoom(o) && pit.has(this.grid.get(o.x,o.y)!)
        );
      const partners = !onPit && this.atWorkRoom(c) ? this.creatures.filter(o =>
        o !== c && o.alive && !o.isHero && !o.isPrisoner && o !== this.possessed && o.level < 4 &&
        o.job === JobType.Train && this.atWorkRoom(o) && Math.abs(c.x-o.x) + Math.abs(c.y-o.y) === 1).length : 0;
      const rate = sparring ? PIT_SPAR_MULT : 1 + 0.2 * Math.min(2,partners);
      const threshold = onPit ? 12 : 8;
      const spare = this.spareGold();
      const requested = Math.min(dt, Math.max(0, threshold - c.trainingProgress) / rate);
      const paidTime = Math.min(requested, spare / TRAINING_GOLD_PER_SEC);
      const trainCost = Math.min(spare, TRAINING_GOLD_PER_SEC * paidTime);
      if (paidTime <= 1e-9 && requested > 1e-9) {
        if (this.reserveWages) this.mentioneOnce('trainReserve', 'Training paused to cover wages.');
        else this.mentioneOnce('trainGold', MENTOR_LINES.trainGold);
        c.job = JobType.Idle;
        c.jobTarget = null;
        return;
      }
      this.gold = Math.max(0, this.gold - trainCost);
      c.trainNeed = Math.max(0, c.trainNeed - 30 * paidTime);
      c.trainingProgress += paidTime * rate;
      if (sparring) this.mentioneOnce('pitSpar', MENTOR_LINES.pitSpar);
      const name = KIND_NAMES[c.kind] ?? 'Minion';
      const promoted = c.trainingProgress + 1e-8 >= threshold;
      // Training Room — ~8s per level up to 4
      if (!onPit && promoted) {
        c.level++;
        c.maxHp += 15;
        c.hp = c.maxHp;
        c.damage += 3;
        c.trainingProgress = 0;
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 1, c.wz), 0xffaa44, 0.6);
        this.hud.sayNow(`${name} reaches training level ${c.level}!`);
      }
      // Combat Pit — ~12s per level from 4 → 10 (DK2-style extension)
      if (onPit && promoted) {
        c.level++;
        c.maxHp += 18;
        c.hp = c.maxHp;
        c.damage += 4;
        c.bloodedFor = PIT_BLOOD_SEC;
        c.trainingProgress = 0;
        this.floatWorld(c.wx, c.wz, 'BLOODIED', '#ff6040');
        this.mentioneOnce('pitBlood', MENTOR_LINES.pitBlood);
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.15, c.wz), 0xff6040, 0.75);
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.7, c.wz), 0xffaa66, 0.45);
        this.hud.sayNow(
          MENTOR_LINES.combatLevelUp.replace('%n', name).replace('%l', String(c.level))
        );
      }
      if (promoted || (!c.orderedTraining && c.trainNeed < 5)) {
        c.orderedTraining = false;
        c.job = JobType.Idle;
        c.jobTarget = null;
      }
    } else if (c.job === JobType.Pray) {
      c.setPath(null);
      c.workTimer += dt;
      this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) + 18 * dt);
      if (Math.random() < dt * 0.4) {
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.0, c.wz), 0xffe080, 0.35);
      }
      // After ~3.5s praying → prayer buff
      if (c.workTimer + CLOCK_EPSILON >= 3.5) {
        c.prayerBuff = Math.max(c.prayerBuff, 28);
        c.workTimer = Math.max(0, c.workTimer - 3.5);
        this.mentioneOnce('prayerBuff', MENTOR_LINES.prayerBuff);
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.3, c.wz), 0xffd060, 0.7);
        // Lightweight talisman hook — first long prayer
        if (!c.hasTalisman && c.mood > 70 && Math.random() < 0.35) {
          c.hasTalisman = true;
          this.safeMood(c, Math.min(100, c.mood + 8));
          this.hud.sayNow(MENTOR_LINES.talismanGift);
          this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.5, c.wz), 0xfff0a0, 0.9);
        } else {
          this.mentioneOnce('praying', MENTOR_LINES.praying);
        }
      }
      if (c.mood >= 88 && c.prayerBuff > 10) {
        c.job = JobType.Idle;
        c.jobTarget = null;
      }
    } else if (c.job === JobType.Flee) {
      if (arrived || c.fleeTimer <= 0) {
        // Convert flee into sleep at Lair if possible
        if (c.jobTarget && this.grid.get(c.jobTarget.x, c.jobTarget.y)?.room === RoomType.Lair) {
          if (!this.assignSleep(c)) {
            c.job = JobType.Idle;
            c.jobTarget = null;
            c.setPath(null);
          }
        } else {
          c.job = JobType.Idle;
          c.setPath(null);
        }
      }
    } else if (c.job === JobType.AttackMove) {
      this.doCombat(c, dt);
      if (arrived && c.jobTarget && c.x === c.jobTarget.x && c.y === c.jobTarget.y) {
        // Hold the ordered tile; keep AttackMove so assignJobs stays sticky until heroes gone
        const nearHero = this.creatures.some(
          (h) => h.alive && h.isHero && !h.knockedOut && !h.isPrisoner && Math.hypot(h.x - c.x, h.y - c.y) < 12
        );
        if (!nearHero) {
          // Convert to Guard hold at ordered tile (rally-attack destination)
          c.job = JobType.Guard;
        }
      }
    } else if (c.job === JobType.Gamble) {
      c.setPath(null);
      c.workTimer += dt;
      if (Math.random() < dt * 0.8) {
        this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.7, c.wz), 0xf0c040, 0.25);
      }
      if (c.workTimer + CLOCK_EPSILON >= WAGER_SPIN_SEC) {
        c.workTimer = Math.max(0, c.workTimer - WAGER_SPIN_SEC);
        this.spinWager(c);
      }
      if (c.mood >= 88) {
        c.job = JobType.Idle;
        c.jobTarget = null;
      }
    } else if (c.job === JobType.Fight) {
      this.doCombat(c, dt);
    } else if (c.job === JobType.Wander && arrived) {
      c.job = JobType.Idle;
    }
  }

  private updateHeroJob(c: Creature, dt: number): void {
    if (!c.alive || c.held || c.knockedOut || c.isPrisoner || c.stunTimer > 0) return;
    if (c.goldCarried <= 0) this.tryStealTreasury(c);
    if (c.goldCarried > 0) {
      if (this.tryHeroEscape(c)) return;
      this.doCombat(c, dt);
      return;
    }
    // Honor the defender selected during pursuit, including an Ironhide intercept.
    // If the defender left or is out of reach the Heart is still a valid target.
    const goal = c.job === JobType.Fight && c.jobTarget;
    if (goal && this.creatures.some(o => !o.isHero && !o.isWorker &&
        o.x === goal.x && o.y === goal.y && this.withinSight(c, o, this.strikeRange(c)))) {
      this.doCombat(c, dt);
      return;
    }
    // Damage Heart if adjacent
    const hx = this.grid.heartPos.x;
    const hy = this.grid.heartPos.y;
    const heartReach = c.kind === CreatureKind.HeroArcher ? 3.15 : 1.5;
    if (Math.hypot(c.x - hx, c.y - hy) <= heartReach && this.grid.hasLineOfSight(c.x, c.y, hx, hy)) {
      if (c.attackCooldown <= 0) {
        c.attackCooldown = c.kind === CreatureKind.HeroArcher ? 1.15 : 1.2;
        const raw = c.damage;
        const soaked = this.templeWardActive() ? Math.max(1, Math.round(raw * TEMPLE_WARD_CUT)) : 0;
        const dealt = Math.max(1, raw - soaked);
        this.heartHp = Math.max(0, this.heartHp - dealt);
        if (this.time - this.heartAlertAt > 12) {
          this.hud.pushAlert({
            kind: 'danger',
            icon: 'heart',
            text: 'The Dungeon Heart is under attack!',
            x: this.grid.heartPos.x,
            y: this.grid.heartPos.y,
            ttl: 10,
          });
          this.audio.play('alert');
        }
        this.heartAlertAt = this.time;
        this.audio.play(soaked > 0 ? 'ward' : 'heart');
        if (soaked > 0) {
          const hw = this.grid.tileToWorld(hx, hy);
          this.floatWorld(hw.x, hw.z, `WARD ${soaked}`, '#ffe080');
          this.mentioneOnce('templeWard', MENTOR_LINES.templeWard);
        }
        this.renderer.addShake(c.kind === CreatureKind.HeroArcher ? 0.12 : 0.22);
        this.renderer.spawnFx(
          new THREE.Vector3(
            this.grid.tileToWorld(hx, hy).x,
            1,
            this.grid.tileToWorld(hx, hy).z
          ),
          0xff2040,
          0.4
        );
        this.mentioneOnce('heartHurt', MENTOR_LINES.heartHurt);
      }
    }
    this.doCombat(c, dt);
  }

  private heartHp = 500;

  /** How far this creature can land a blow. Archers and Gravemages hang back. */
  private strikeRange(c: Creature): number {
    if (c.kind === CreatureKind.Gravemage) return 2.75;
    if (c.kind === CreatureKind.HeroArcher) return 3.15;
    if (c.kind === CreatureKind.Nightleech) return 1.7;
    if (c.kind === CreatureKind.Skitterwing) return 1.75;
    if (c.kind === CreatureKind.Ashreaver) return 1.75;
    return c.isHero ? 1.65 : 1.55;
  }

  /** Hero species that sour a minion's mood and sharpen their blows. */
  private rivalKind(kind: CreatureKind): CreatureKind | null {
    if (kind === CreatureKind.Rattlekin) return CreatureKind.HeroKnight;
    if (kind === CreatureKind.Nightleech) return CreatureKind.HeroKnight;
    if (kind === CreatureKind.Skitterwing) return CreatureKind.HeroArcher;
    return null;
  }

  private doorKey(x: number, y: number): string {
    return `${Math.round(x)},${Math.round(y)}`;
  }

  private doorIntegrity(x: number, y: number): number {
    return this.doorHp.get(this.doorKey(x, y)) ?? DOOR_HP;
  }

  private dropDoor(x: number, y: number): void {
    this.wards.delete(this.doorKey(x, y));
    this.doorHp.delete(this.doorKey(x, y));
    this.forgetSwung(x, y);
  }

  private forgetSwung(x: number, y: number): void {
    const key = this.doorKey(x, y);
    this.swungDoors.delete(key);
    this.doorShutAt.delete(key);
  }

  /** Archers peel off to rob a Treasury once the hoard is worth the trip. */
  private heroWantsLoot(h: Creature): boolean {
    if (h.isChampion || h.kind !== CreatureKind.HeroArcher || h.goldCarried > 0) return false;
    if (this.gold < 60) return false;
    return this.grid.countRoom(RoomType.Treasury) > 0;
  }

  private nearestTreasury(x: number, y: number): Vec2 | null {
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (const t of this.grid.tiles) {
      if (t.room !== RoomType.Treasury) continue;
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < bestD && this.grid.findPath(x,y,t.x,t.y,{allowHazard:true})) {
        bestD = d;
        best = { x: t.x, y: t.y };
      }
    }
    return best;
  }

  /** Northernmost walkable tile — the breach a looter runs for. */
  private escapeTile(): Vec2 {
    const hx = this.grid.heartPos.x;
    const gate = this.grid.gatePos;
    if (this.grid.get(gate.x, gate.y)?.kind === TileKind.HeroGate) return { x: gate.x, y: gate.y };
    // On a legacy map both arrivals and fleeing archers need the same
    // connected breach. A sealed pocket or Treasury can strand a whole raid.
    let best: Vec2 | null = null;
    for (const t of this.grid.reachableTiles(hx, this.grid.heartPos.y, {allowHazard:true})) {
      if (!this.grid.isWalkable(t.x,t.y) || t.door !== DoorState.None ||
          t.room === RoomType.Treasury || t.kind === TileKind.Heart) continue;
      if (
        !best ||
        t.y < best.y ||
        (t.y === best.y && Math.abs(t.x - hx) < Math.abs(best.x - hx))
      ) {
        best = { x: t.x, y: t.y };
      }
    }
    return best ?? { x: hx, y: this.grid.heartPos.y };
  }

  private tryStealTreasury(h: Creature): void {
    if (h.isChampion || h.kind !== CreatureKind.HeroArcher || h.goldCarried > 0) return;
    if (this.gold < 36) return;
    const tile = this.grid.get(Math.round(h.x), Math.round(h.y));
    if (!tile || tile.room !== RoomType.Treasury) return;
    const purse = Math.min(120, this.gold, Math.max(36, Math.round(this.gold * 0.08)));
    if (purse <= 0) return;
    this.gold -= purse;
    h.goldCarried = purse;
    h.setPath(null);
    this.floatWorld(h.wx, h.wz, `-${purse}g`, '#ffd24a');
    this.audio.play('gold');
    this.hud.sayNow(MENTOR_LINES.lootStart);
  }

  /** True when the looter has left the dungeon with the purse. */
  private tryHeroEscape(h: Creature): boolean {
    const here = this.grid.get(Math.round(h.x), Math.round(h.y));
    if (here?.room === RoomType.Treasury) return false;
    const esc = this.escapeTile();
    if (Math.hypot(h.x - esc.x, h.y - esc.y) > 1.05) return false;
    const sack = h.goldCarried;
    const shown = Number(sack.toFixed(2));
    h.goldCarried = 0;
    this.goldStolen += sack;
    h.alive = false;
    h.setPath(null);
    try {
      this.renderer.removeEntityMesh(h.mesh);
    } catch {
      /* ignore */
    }
    this.floatWorld(h.wx, h.wz, `ESCAPED ${shown}g`, '#ffb060');
    this.audio.play('horn');
    this.hud.sayNow(`${MENTOR_LINES.lootEscape} (${shown} gold)`);
    return true;
  }

  /** Smash the closed door nearest the goal. True while a door is in reach (even between blows). */
  private bashAdjacentDoor(h: Creature, goal?: Vec2): boolean {
    const aim = goal ?? this.grid.heartPos;
    let door: { x: number; y: number } | null = null;
    let best = Infinity;
    for (const n of this.grid.neighbors4(Math.round(h.x), Math.round(h.y))) {
      if (n.door !== DoorState.Closed) continue;
      const d = Math.hypot(n.x - aim.x, n.y - aim.y);
      if (d < best) {
        best = d;
        door = n;
      }
    }
    if (!door) return false;
    if (h.attackCooldown > 0 || !h.alive || h.knockedOut || h.stunTimer > 0 || h.held || h.isPrisoner) {
      h.setPath(null);
      return true;
    }
    // Door attacks happen during path selection, before the movement
    // tick. A plate under the attacker must resolve before the blow.
    this.triggerTrapsForHero(h);
    if (!h.alive || h.knockedOut || h.isPrisoner) return true;
    const key = this.doorKey(door.x, door.y);
    if (this.wards.delete(key)) {
      h.setPath(null);
      h.stunTimer = Math.max(h.stunTimer, 1.5);
      h.slowTimer = Math.max(h.slowTimer, 4);
      for (const raider of this.activeRaiders()) {
        if (Math.hypot(raider.x-door.x,raider.y-door.y) <= 2 && this.inReach(door,raider))
          raider.slowTimer = Math.max(raider.slowTimer, 2);
      }
      const w = this.grid.tileToWorld(door.x,door.y);
      this.floatWorld(w.x, w.z, 'BLOCK', '#80ebff');
      this.renderer.spawnFx(new THREE.Vector3(w.x,1,w.z), 0x80ebff, 0.6);
      this.audio.play('spell');
      return true;
    }
    const hp = this.doorHp.get(key) ?? DOOR_HP;
    const base = Math.max(6, Math.round(h.damage * (h.kind === CreatureKind.HeroArcher ? 0.4 : 0.7)));
    const chip = hp > DOOR_HP ? Math.round(base * 0.75) : base;
    const next = hp - chip;
    h.attackCooldown = h.isChampion ? 0.85 : 1.15;
    h.setPath(null);
    const w = this.grid.tileToWorld(door.x, door.y);
    h.faceToward(w.x, w.z);
    this.floatWorld(w.x, w.z, `-${chip}`, '#e8c8a0');
    this.audio.play('hit');
    try {
      this.renderer.spawnFx(new THREE.Vector3(w.x, 1.15, w.z), 0xc4a060, 0.28);
    } catch {
      /* juice never throws the sim */
    }
    this.mentioneOnce('doorBash', MENTOR_LINES.doorBash);
    if (hp > 50 && next <= 50) this.mentioneOnce('doorSplinter', MENTOR_LINES.doorSplinter);
    if (next <= 0) {
      const tile = this.grid.get(door.x, door.y);
      if (tile) tile.door = DoorState.None;
      this.dropDoor(door.x, door.y);
      this.doorsBroken++;
      this.requestStructuralRebuild();
      this.hud.sayNow(MENTOR_LINES.doorBroken);
      this.renderer.addShake(0.38);
      this.audio.play('hitHeavy');
    } else {
      this.doorHp.set(key, next);
    }
    return true;
  }

  private braceDoor(x: number, y: number): void {
    const tile = this.grid.get(x, y);
    if (!tile || tile.door !== DoorState.Closed) return;
    const key = this.doorKey(x, y);
    const hp = this.doorHp.get(key) ?? DOOR_HP;
    if (hp >= DOOR_HP_CAP) {
      this.hud.sayNow(MENTOR_LINES.braceMax);
      return;
    }
    const price = this.braceCost(x,y);
    if (this.gold < price) {
      this.deny(`Bracing this door costs ${price} gold.`);
      return;
    }
    this.gold -= price;
    const next = Math.min(DOOR_HP_CAP, hp + DOOR_BRACE_HEAL);
    this.doorHp.set(key, next);
    const w = this.grid.tileToWorld(x, y);
    this.floatWorld(w.x, w.z, `BRACE ${next}`, '#9fd4ff');
    this.audio.play('spell');
    this.mentioneOnce('doorBrace', MENTOR_LINES.doorBrace);
    this.hud.sayNow(`Door braced for ${price}g. Integrity ${next}.`);
    this.refreshInspector();
    this.saveNow();
  }

  /** Surprise cache when earth opens or a gold vein empties. `force` skips the roll. */
  private grantDigFind(x: number, y: number, rich: boolean, force?: 'gold' | 'mana' | 'blade'): void {
    if (!force && Math.random() > (rich ? 0.22 : 0.14)) return;
    let kind: 'gold' | 'mana' | 'blade';
    if (force) kind = force;
    else {
      const r = Math.random();
      kind = r < 0.46 ? 'gold' : r < 0.78 ? 'mana' : 'blade';
    }
    this.digFinds++;
    const w = this.grid.tileToWorld(x, y);
    if (kind === 'mana') {
      const mana = 8 + Math.floor(Math.random() * 10);
      this.mana = Math.min(this.maxMana(), this.mana + mana);
      this.floatWorld(w.x, w.z, `+${mana} mana`, '#88c8ff');
      this.audio.play('spell');
      this.mentioneOnce('findMana', MENTOR_LINES.findMana);
      return;
    }
    if (kind === 'blade') {
      const bearer = this.nearestBladeBearer(x, y);
      if (bearer) {
        bearer.damage += 3;
        bearer.pulseTint('feast', 1.2);
        this.floatWorld(bearer.wx, bearer.wz, 'BLADE +3', '#ffb060');
        this.audio.play('horn');
        this.mentioneOnce('findBlade', MENTOR_LINES.findBlade);
        return;
      }
    }
    const gold = kind === 'blade' ? 24 : 18 + Math.floor(Math.random() * 28);
    if (this.depositGold(gold, w.x, w.z, '+%gg') > 0) this.mentioneOnce('findGold', MENTOR_LINES.findGold);
  }

  private nearestBladeBearer(x: number, y: number): Creature | null {
    let best: Creature | null = null;
    let bestD = Infinity;
    for (const c of this.creatures) {
      if (!c.alive || c.isHero || c.isWorker || c.held || c.knockedOut || c.isPrisoner) continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  /** Hero down inside an 8s window pays a rising purse. Once per down. */
  private noteHeroDown(target: Creature): void {
    this.heroesDown++;
    const now = this.time;
    this.heroDownTimes = this.heroDownTimes.filter((t) => now - t <= 8);
    this.heroDownTimes.push(now);
    const n = this.heroDownTimes.length;
    if (n < 2) return;
    const bonus = 25 * (n - 1);
    this.depositGold(bonus, target.wx, target.wz, 'STREAK +%gg');
    if (n === 2) this.hud.sayNow(MENTOR_LINES.streak2);
    else if (n === 3) this.hud.sayNow(MENTOR_LINES.streak3);
  }

  private sessionLine(): string {
    const t = Math.max(0, Math.floor(this.time));
    const m = Math.floor(t / 60);
    const s = t % 60;
    const ss = s < 10 ? `0${s}` : String(s);
    return `Heroes fallen ${this.heroesDown} · Finds ${this.digFinds} · Doors lost ${this.doorsBroken} · Slipped ${Number(this.goldStolen.toFixed(2))}g · Time ${m}:${ss}`;
  }

  /** The same tallies as tiles for the end card. */
  private sessionStats(): Array<[string, string]> {
    const t = Math.max(0, Math.floor(this.time));
    const m = Math.floor(t / 60);
    const s = t % 60;
    return [
      ['Raids broken', `${this.wavesCleared}/${WIN_WAVES}`],
      ['Heroes fallen', String(this.heroesDown)],
      ['Richest hoard', `${Math.floor(this.goldEver)}g`],
      ['Minions', String(this.attractedCount())],
      ['Land claimed', String(this.grid.countClaimed())],
      ['Time', `${m}:${s < 10 ? '0' : ''}${s}`],
    ];
  }

  private floatWorld(wx: number, wz: number, text: string, color: string): void {
    try {
      const p = this.renderer.project(wx, 1.4, wz);
      if (!p) return;
      this.hud.spawnFloater(p.x, p.y, text, color);
    } catch {
      /* juice never throws the sim */
    }
  }

  private absorbWard(target: Creature, dmg: number): number {
    if (target.isChampion && target.ward > 0) {
      const absorbed = Math.min(target.ward, dmg);
      target.ward = Math.max(0, target.ward - absorbed);
      dmg -= absorbed;
      if (target.ward <= 0) {
        this.hud.sayNow(MENTOR_LINES.wardShatter);
        this.renderer.addShake(0.42);
        this.audio.play('hitHeavy');
        try {
          this.renderer.spawnFx(new THREE.Vector3(target.wx, 1.45, target.wz), 0xd0e8ff, 0.85);
        } catch { /* ignore */ }
      }
      if (dmg <= 0) {
        this.floatWorld(target.wx, target.wz, 'WARD', '#b8dcff');
        this.audio.play('spell');
        return 0;
      }
    }
    return dmg;
  }

  /** Return HP actually removed, excluding wards, overkill and any later knockout recovery. */
  private applyDamage(target: Creature, raw: number): number {
    if (!target.alive || target.hp <= 0 || target.held || target.knockedOut || target.isPrisoner) return 0;
    const reduction = !target.isHero && target.bulwarkFor > 0 ? 0.6 : 1;
    let dmg = Math.max(1, Math.round(raw * reduction));
    dmg = this.absorbWard(target,dmg);
    if (!dmg) return 0;
    const lost = Math.min(target.hp, dmg);
    target.takeDamage(dmg);
    let justEnraged = false;
    if (
      target.isChampion &&
      target.alive &&
      target.hp > 0 &&
      !target.enraged &&
      target.hp <= target.maxHp * 0.45
    ) {
      justEnraged = true;
      target.enraged = true;
      target.speed *= 1.35;
      target.damage = Math.max(1, Math.round(target.damage * 1.3));
      target.pulseTint('feast', 1.5);
      this.renderer.addShake(0.5);
      this.audio.play('horn');
      this.hud.sayNow(MENTOR_LINES.enrage);
    }
    try {
      if (!justEnraged) target.pulseTint('hit', 0.32);
      this.floatWorld(target.wx, target.wz, `-${dmg}`, target.isHero ? '#ffd8a8' : '#ff7070');
      this.audio.play(dmg >= 28 ? 'hitHeavy' : 'hit');
      if (dmg >= 26) this.renderer.addShake(Math.min(0.5, dmg / 100));
      this.renderer.spawnFx(
        new THREE.Vector3(target.wx, 0.9, target.wz),
        target.isHero ? 0xffcc88 : 0xff4040,
        0.28
      );
    } catch {
      /* ignore */
    }
    if (!target.alive) this.resolveDown(target);
    return lost;
  }

  private resolveDown(target: Creature): void {
    if (this.possessed === target) this.exitPossession(true);
    this.releaseBed(target);
    if (target.goldCarried > 0) {
      const sack = target.goldCarried;
      target.goldCarried = 0;
      const got = this.depositGold(sack, target.wx, target.wz, target.isHero ? 'RECOVERED +%gg' : '+%gg');
      if (target.isHero && got > 0) this.hud.sayNow(MENTOR_LINES.lootRecover);
    }
    if (target.isHero && !target.bountyPaid) {
      target.bountyPaid = true;
      const bounty = target.isChampion ? 90 : target.kind === CreatureKind.HeroArcher ? 24 : 36;
      this.depositGold(bounty, target.wx, target.wz, '+%gg');
      if (target.isChampion) this.hud.sayNow(MENTOR_LINES.championDown);
    }
    if (target.isHero && !target.knockedOut) this.noteHeroDown(target);
    if (target.isHero && this.grid.countRoom(RoomType.Prison) > 0) {
      target.alive = true;
      target.hp = 1;
      target.knockedOut = true;
      target.isPrisoner = false;
      target.convertProgress = 0;
      target.job = JobType.Idle;
      target.jobTarget = null;
      target.setPath(null);
      target.attackCooldown = 0;
      this.hud.sayNow(MENTOR_LINES.heroKnocked);
      this.renderer.spawnFx(new THREE.Vector3(target.wx, 1.2, target.wz), 0xa0c0ff, 0.7);
      return;
    }
    if (!target.isHero && !target.isWorker && this.grid.countRoom(RoomType.Lair) > 0) {
      target.alive = true;
      target.hp = 1;
      target.knockedOut = true;
      target.job = JobType.Idle;
      target.jobTarget = null;
      target.setPath(null);
      target.attackCooldown = 0;
      this.hud.sayNow(MENTOR_LINES.allyKnocked);
      this.renderer.spawnFx(new THREE.Vector3(target.wx, 1.1, target.wz), 0xff8860, 0.65);
      return;
    }
    this.spawnCorpse(target.x, target.y, target.isHero);
    if (target.isHero && !target.isChampion) {
      this.hud.sayNow(MENTOR_LINES.heroDown);
      this.renderer.spawnFx(new THREE.Vector3(target.wx, 1.2, target.wz), 0xffee88, 0.7);
    }
  }

  private resolveReveal(tx: number, ty: number): void {
    if (!this.grid.inBounds(tx, ty)) return;
    if (this.mana < this.manaPrice(REVEAL_COST)) {
      this.revealArmed = false;
      this.hud.setSpellArmed('reveal', false);
      this.deny(`Sight needs ${this.manaPrice(REVEAL_COST)} mana.`);
      return;
    }
    if (!this.grid.revealArea(tx, ty, 5.2)) {
      this.hud.say(MENTOR_LINES.revealEmpty);
      return;
    }
    this.mana -= this.manaPrice(REVEAL_COST);
    this.revealArmed = false;
    this.hud.setSpellArmed('reveal', false);
    this.fogDirty = true;
    const w = this.grid.tileToWorld(tx, ty);
    this.renderer.spawnFx(new THREE.Vector3(w.x, 0.6, w.z), 0x88c8ff, 0.7);
    this.renderer.spawnFx(new THREE.Vector3(w.x, 1.4, w.z), 0xe8f4ff, 0.45);
    this.audio.play('spell');
    this.hud.sayNow(MENTOR_LINES.reveal);
    this.saveNow();
  }

  private musterMinions(): void {
    if (this.mana < this.manaPrice(MUSTER_COST)) {
      this.deny(`Muster needs ${this.manaPrice(MUSTER_COST)} mana.`);
      return;
    }
    const heroes = this.activeRaiders();
    let ordered = 0;
    for (const c of this.creatures) {
      if (!c.alive || c.isHero || c.isWorker || c.held || c.knockedOut || c.isPrisoner || c === this.possessed) continue;
      const distance = (t: Vec2) => Math.hypot(t.x-c.x,t.y-c.y);
      const goals: Vec2[] = heroes.slice().sort((a,b) => distance(a)-distance(b));
      goals.push(this.grid.heartPos);
      for (const {x,y} of goals) {
        const path = this.pathFor(c,x,y);
        if (!path) continue;
        this.releaseBed(c);
        c.job = JobType.AttackMove;
        c.jobTarget = { x,y };
        c.stunTimer = 0;
        c.speedBuff = Math.max(c.speedBuff, 4);
        c.setPath(path);
        ordered++;
        break;
      }
    }
    if (!ordered) {
      this.hud.sayNow(MENTOR_LINES.musterNone);
      return;
    }
    this.mana -= this.manaPrice(MUSTER_COST);
    this.saveNow();
    this.audio.play('horn');
    this.renderer.addShake(0.22);
    this.hud.sayNow(MENTOR_LINES.muster);
  }

  private canCollapse(tile: { kind: TileKind; fortified: boolean }): boolean {
    return tile.kind === TileKind.Earth || tile.kind === TileKind.Gold || tile.kind === TileKind.Wall ||
      (tile.fortified && tile.kind !== TileKind.Rock && tile.kind !== TileKind.Heart);
  }

  private resolveCaveIn(tx: number, ty: number): void {
    const tile = this.grid.get(tx, ty);
    if (!tile || !this.canCollapse(tile)) {
      this.deny('Cave-In needs earth, a gold seam, or a fortified wall — not open floor.');
      return;
    }
    if (this.mana < this.manaPrice(CAVEIN_COST)) {
      this.caveInArmed = false;
      this.hud.setSpellArmed('caveIn', false);
      this.deny(`Cave-In needs ${this.manaPrice(CAVEIN_COST)} mana.`);
      return;
    }
    this.mana -= this.manaPrice(CAVEIN_COST);
    this.caveInArmed = false;
    this.hud.setSpellArmed('caveIn', false);
    const wasGold = tile.kind === TileKind.Gold;
    const nugget = wasGold ? 12 + Math.floor(Math.random() * 18) : 0;
    tile.kind = TileKind.Dirt;
    tile.fortified = false;
    tile.goldAmount = 0;
    tile.digProgress = 0;
    tile.mark = MarkType.None;
    tile.room = RoomType.None;
    tile.door = DoorState.None;
    this.dropDoor(tx, ty);
    tile.trap = TrapType.None;
    this.clearTrap(tile.x,tile.y);
    tile.explored = true;
    for (const n of this.grid.neighbors4(tx, ty)) n.explored = true;
    this.noteFogChange(this.grid.revealFromTerritory());
    if (nugget) {
      const w = this.grid.tileToWorld(tx, ty);
      this.depositGold(nugget, w.x, w.z, '+%gg');
    }
    this.requestStructuralRebuild();
    this.fogDirty = true;
    const w = this.grid.tileToWorld(tx, ty);
    this.renderer.spawnDigDebris(w.x, w.z, 0x8a6848);
    this.renderer.spawnDigDebris(w.x, w.z, 0x5a4030);
    this.renderer.spawnFx(new THREE.Vector3(w.x, 0.8, w.z), 0x6a5038, 0.8);
    this.renderer.addShake(0.72);
    this.audio.play('cavein');
    const dmg = 42 + this.researchRank * 12;
    let crushed = 0;
    let friendly = 0;
    for (const c of [...this.creatures]) {
      if (!c.alive || c.held || c.knockedOut || c.isPrisoner) continue;
      if (Math.hypot(c.x - tx, c.y - ty) > 1.45) continue;
      const scaled = c.isWorker ? dmg * 0.65 : c.isChampion ? dmg * 0.85 : dmg;
      if (!c.isHero) friendly++;
      this.applyDamage(c, scaled);
      crushed++;
    }
    this.hud.sayNow(
      wasGold
        ? MENTOR_LINES.caveInGold
        : crushed
          ? friendly
            ? MENTOR_LINES.caveInFriendly
            : MENTOR_LINES.caveIn
          : MENTOR_LINES.caveInEmpty
    );
    this.saveNow();
  }

  private summonAshreaver(): void {
    if (this.ashreaverCd > 0) {
      this.hud.sayNow(`${MENTOR_LINES.summonWaiting} (${Math.ceil(this.ashreaverCd)}s)`);
      return;
    }
    if (this.creatures.some((c) => c.alive && c.kind === CreatureKind.Ashreaver)) {
      this.hud.sayNow(MENTOR_LINES.summonBusy);
      return;
    }
    const gated = this.researchRank >= 1 || this.grid.countRoom(RoomType.Temple) >= 3;
    if (!gated) {
      this.hud.sayNow(MENTOR_LINES.summonLocked);
      return;
    }
    if (this.mana < this.manaPrice(SUMMON_COST)) {
      this.deny(`Calling the Ashreaver costs ${this.manaPrice(SUMMON_COST)} mana.`);
      return;
    }
    // Breadth-first search keeps the spawn on safe, connected territory.
    const heart = this.grid.heartPos;
    const occupied = new Set(this.creatures.filter(c => c.alive && !c.held).map(c => c.y * this.grid.width + c.x));
    let floor: Vec2 | undefined;
    for (const t of this.grid.reachableTiles(heart.x, heart.y, {})) {
      if (t.kind !== TileKind.Claimed || t.room === RoomType.Portal || t.door !== DoorState.None ||
          t.trap !== TrapType.None || occupied.has(t.y * this.grid.width + t.x)) continue;
      floor = t;
      break;
    }
    if (!floor) return this.deny('Clear a connected claimed tile for the Ashreaver.');
    const {x: sx, y: sy} = floor;
    this.mana -= this.manaPrice(SUMMON_COST);
    this.ashreaverCd = SUMMON_COOLDOWN;
    const c = this.spawnCreature(CreatureKind.Ashreaver, sx, sy);
    c.mood = 92;
    c.pulseTint('feast', 1.4);
    this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.2, c.wz), 0xff4020, 0.9);
    this.renderer.spawnFx(new THREE.Vector3(c.wx, 0.4, c.wz), 0xffd060, 0.6);
    this.renderer.addShake(0.5);
    this.audio.play('summon');
    this.hud.sayNow(MENTOR_LINES.summon);
    this.saveNow();
  }

  /** Ashreaver aura slows heroes who share a room with its horns. */
  private updateFearAura(): void {
    const reavers = this.creatures.filter(
      (c) => c.alive && c.kind === CreatureKind.Ashreaver && !c.held && !c.knockedOut
    );
    if (!reavers.length) return;
    for (const h of this.creatures) {
      if (!h.alive || !h.isHero || h.knockedOut || h.isPrisoner) continue;
      for (const r of reavers) {
        if (Math.hypot(h.x - r.x, h.y - r.y) < 3.4 && this.grid.hasLineOfSight(r.x,r.y,h.x,h.y)) {
          h.slowTimer = Math.max(h.slowTimer, 0.35);
          this.mentioneOnce('fearAura', MENTOR_LINES.fearAura);
          break;
        }
      }
    }
  }

  /** Hit the body this creature is chasing. Otherwise the nearest one in reach. */
  private pickStrike(c: Creature, targets: Creature[]): Creature {
    if (c.jobTarget) {
      let aimed: Creature | null = null;
      let best = 1.25;
      for (const t of targets) {
        const d = Math.hypot(t.x - c.jobTarget.x, t.y - c.jobTarget.y);
        if (d < best) {
          best = d;
          aimed = t;
        }
      }
      if (aimed) return aimed;
    }
    let nearest = targets[0]!;
    let bestD = Infinity;
    for (const t of targets) {
      const d = Math.hypot(t.x - c.x, t.y - c.y);
      if (d < bestD) {
        bestD = d;
        nearest = t;
      }
    }
    return nearest;
  }

  private doCombat(c: Creature, _dt: number): void {
    try {
    const reach = this.strikeRange(c);
    const foes = this.creatures.filter(
      (o) =>
        o.alive &&
        o !== c &&
        o.isHero !== c.isHero &&
        !o.held &&
        !o.isWorker &&
        !o.knockedOut &&
        !o.isPrisoner &&
        Math.hypot(o.x - c.x, o.y - c.y) < reach &&
        this.grid.hasLineOfSight(c.x, c.y, o.x, o.y)
    );
    // workers also get hit if heroes adjacent
    const extra =
      c.isHero
        ? this.creatures.filter(
            (o) => o.alive && o.isWorker && !o.held && !o.knockedOut && !o.isPrisoner &&
              Math.hypot(o.x - c.x, o.y - c.y) < 1.35 && this.grid.hasLineOfSight(c.x, c.y, o.x, o.y)
          )
        : [];
    const targets = foes.length ? foes : extra;
    if (!targets.length) return;
    const target = this.pickStrike(c, targets);
    if (!this.heroEngageAnnounced && (c.isHero || targets.some((t) => t.isHero))) {
      this.heroEngageAnnounced = true;
      this.hud.say(MENTOR_LINES.heroEngage);
    }
    if (c.attackCooldown > 0) return;
    const levelBonus = c.isHero ? 1 : 1 + (c.level - 1) * 0.12;
    const prayerMul = !c.isHero && c.prayerBuff > 0 ? 1.08 : 1;
    const taliMul = !c.isHero && c.hasTalisman ? 1.05 : 1;
    let cd = c.isHero ? 0.85 : 0.78;
    if (c.kind === CreatureKind.Skitterwing) cd = 0.46;
    else if (c.kind === CreatureKind.Gravemage || c.kind === CreatureKind.HeroArcher) cd = 1.05;
    else if (c.kind === CreatureKind.Ashreaver) cd = 0.95;
    c.attackCooldown = cd;
    c.attackPulse = 1;
    c.faceToward(target.wx, target.wz);
    const bloodMul = !c.isHero && c.bloodedFor > 0 ? PIT_BLOOD_MULT : 1;
    let dmg = c.damage * (0.95 + Math.random() * 0.25) * levelBonus * prayerMul * taliMul * bloodMul;
    if (!c.isHero && c.warCryFor > 0) dmg *= 1.25;
    if (c.kind === CreatureKind.Skitterwing) dmg *= 0.72;
    if (c.kind === CreatureKind.Ashreaver) dmg *= 1.05;
    const rival = this.rivalKind(c.kind);
    if (rival && target.kind === rival) dmg *= 1.22;
    const dealt = this.applyDamage(target, dmg);
    this.renderer.strike(c.kind, c.wx, c.wz, target.wx, target.wz);
    if (c.kind === CreatureKind.Ironhide && target.alive && !target.knockedOut) {
      this.ironhideStomp(c, target);
    }
    if (c.kind === CreatureKind.Emberling) {
      for (const o of targets) {
        if (o === target || !o.alive || o.knockedOut) continue;
        if (Math.hypot(o.x - target.x, o.y - target.y) < 1.85) this.applyDamage(o, dmg * 0.38);
      }
    }
    if (dealt > 0 && c.kind === CreatureKind.Thornwitch && c.alive && c.hp < c.maxHp) {
      c.hp = Math.min(c.maxHp, c.hp + dealt * 0.32);
      c.pulseTint('heal', 0.28);
    }
    if (dealt > 0 && c.kind === CreatureKind.Nightleech && c.alive) {
      c.hp = Math.min(c.maxHp, c.hp + dealt * 0.45);
      c.hunger = Math.max(0, c.hunger - 22);
      c.pulseTint('heal', 0.28);
    }
    } catch (err) {
      console.warn('[underkeep] doCombat failed', err);
    }
  }

  private seatNewMinion(c: Creature): void {
    if (this.grid.countRoom(RoomType.Lair) > 0) this.assignSleep(c);
  }

  private admitThroughPortal(kind: CreatureKind, sx: number, sy: number, line: string): Creature {
    const c = this.spawnCreature(kind, sx, sy);
    this.announceSpecies(kind, line);
    this.seatNewMinion(c);
    return c;
  }

  private announceSpecies(kind: CreatureKind, mentorLine: string): void {
    const names: Record<string, string> = {
      skitterwing: 'Skitterwing',
      rattlekin: 'Rattlekin',
      emberling: 'Emberling',
      gravemage: 'Gravemage',
      thornwitch: 'Thornwitch',
      bonewretch: 'Bonewretch',
      nightleech: 'Nightleech',
      forgebrute: 'Forgebrute',
      ironhide: 'Ironhide',
      ashreaver: 'Ashreaver',
    };
    const label = names[kind] ?? 'minion';
    this.hud.sayNow(`A ${label} has entered the Underkeep.`);
    this.hud.pushAlert({ kind: 'good', icon: 'minions', text: `A ${label} has joined you.`, ttl: 6 });
    this.hud.say(mentorLine);
  }

  /** The roster, first arrivals and replacements use the same requirements. */
  private recruitment(lair: number, hatch: number, workshop: number) {
    const training = this.grid.countRoom(RoomType.Training);
    const library = this.grid.countRoom(RoomType.Library);
    const pit = this.grid.countRoom(RoomType.CombatPit);
    const entry = (key: keyof Game['attracted'], kind: CreatureKind, ready: boolean, cooldown: number) =>
      ({key, kind, ready, cooldown, here: this.creatures.filter(c => c.alive && c.kind === kind).length});
    return [
      entry('skitterwing',CreatureKind.Skitterwing,true,8),
      entry('rattlekin',CreatureKind.Rattlekin,lair >= 2 && hatch >= 1,10),
      entry('emberling',CreatureKind.Emberling,training >= 2 && lair >= 3 && this.gold >= 200,12),
      entry('gravemage',CreatureKind.Gravemage,library >= 2 && lair >= 2,12),
      entry('forgebrute',CreatureKind.Forgebrute,workshop >= 4 && lair >= 3,14),
      entry('ironhide',CreatureKind.Ironhide,lair >= 4 && hatch >= 4 && (training >= 2 || pit >= 1),16),
    ];
  }

  private updatePortal(dt: number): void {
    if (dt <= 0) return;
    this.portalCooldown = Math.max(0, this.portalCooldown - dt);
    if (this.portalCooldown > 0) return;
    const portals = this.grid.countClaimedRoom(RoomType.Portal);
    if (portals <= 0) return;
    if (this.attractedCount() >= this.portalCap()) {
      this.mentioneOnce('portalFull', MENTOR_LINES.portalFull);
      this.portalCooldown = 6;
      return;
    }

    // Recruitment driven by dungeon composition (room tiles)
    const lair = this.grid.countRoom(RoomType.Lair);
    const hatch = this.grid.countRoom(RoomType.Hatchery);
    const train = this.grid.countRoom(RoomType.Training);
    const library = this.grid.countRoom(RoomType.Library);
    const treasury = this.grid.countRoom(RoomType.Treasury);

    // DK2: no Lair space → portal stops (one scout may sneak through with no beds)
    const minions = this.creatures.filter((c) => c.alive && !c.isWorker && !c.isHero && !c.isPrisoner).length;
    if (lair === 0 && minions >= 1) {
      this.mentioneOnce('needLair', MENTOR_LINES.needLair);
      this.portalCooldown = 8;
      return;
    }
    if (lair > 0 && minions >= lair) {
      this.mentioneOnce('biggerLair', MENTOR_LINES.biggerLair);
      this.portalCooldown = 8;
      return;
    }

    const portalTile = this.grid.tiles.find((t) => t.room === RoomType.Portal && t.kind === TileKind.Claimed);
    if (!portalTile) return;
    let sx = portalTile.x;
    let sy = portalTile.y;
    for (const n of this.grid.neighbors4(portalTile.x, portalTile.y)) {
      if (this.grid.isWalkable(n.x, n.y)) {
        sx = n.x;
        sy = n.y;
        break;
      }
    }

    // A lost last member should not require the larger rooms for *extra*
    // recruits. Give eligible first arrivals priority before replacing anyone.
    const workshop = this.grid.countRoom(RoomType.Workshop);
    const roster = this.recruitment(lair,hatch,workshop);
    const missing = roster.filter(r => r.ready && !r.here);
    const arrival = missing.find(r => !this.attracted[r.key]) ?? missing[0];
    if (arrival) {
      this.admitThroughPortal(arrival.kind,sx,sy,MENTOR_LINES[arrival.key]);
      this.attracted[arrival.key] = true;
      this.portalCooldown = arrival.cooldown;
      return;
    }

    // Extras need the original prerequisites as well as the larger rooms.
    const eligible = (key: keyof Game['attracted']) =>
      this.attracted[key] && roster.some(r => r.key === key && r.ready && r.here > 0);
    if (eligible('rattlekin') && lair >= 2 && hatch >= 1 && Math.random() < 0.12) {
      const count = this.creatures.filter((c) => c.alive && c.kind === CreatureKind.Rattlekin).length;
      if (count < 4) {
        this.seatNewMinion(this.spawnCreature(CreatureKind.Rattlekin, sx, sy));
        this.portalCooldown = 22;
        this.hud.sayNow('A Rattlekin has entered the Underkeep.');
        return;
      }
    }
    if (eligible('gravemage') && library >= 4 && Math.random() < 0.1) {
      const count = this.creatures.filter((c) => c.alive && c.kind === CreatureKind.Gravemage).length;
      if (count < 2) {
        this.seatNewMinion(this.spawnCreature(CreatureKind.Gravemage, sx, sy));
        this.portalCooldown = 28;
        this.hud.sayNow('A Gravemage has entered the Underkeep.');
        return;
      }
    }
    if (eligible('emberling') && train >= 4 && treasury >= 2 && Math.random() < 0.08) {
      const count = this.creatures.filter((c) => c.alive && c.kind === CreatureKind.Emberling).length;
      if (count < 2) {
        this.seatNewMinion(this.spawnCreature(CreatureKind.Emberling, sx, sy));
        this.portalCooldown = 30;
        this.hud.sayNow('An Emberling has entered the Underkeep.');
        return;
      }
    }
    if (eligible('forgebrute') && workshop >= 8 && Math.random() < 0.1) {
      const count = this.creatures.filter((c) => c.alive && c.kind === CreatureKind.Forgebrute).length;
      if (count < 2) {
        this.seatNewMinion(this.spawnCreature(CreatureKind.Forgebrute, sx, sy));
        this.portalCooldown = 32;
        this.hud.sayNow('A Forgebrute has entered the Underkeep.');
        return;
      }
    }
    if (eligible('ironhide') && hatch >= 6 && lair >= 5 && Math.random() < 0.08) {
      const count = this.creatures.filter((c) => c.alive && c.kind === CreatureKind.Ironhide).length;
      if (count < 2) {
        this.seatNewMinion(this.spawnCreature(CreatureKind.Ironhide, sx, sy));
        this.portalCooldown = 36;
        this.hud.sayNow('An Ironhide has entered the Underkeep.');
      }
    }
  }


  private revivalRate(x: number, y: number): number {
    return this.grid.get(x,y)?.room === RoomType.Graveyard ? 1.6 : 1;
  }

  private spawnCorpse(x: number, y: number, fromHero: boolean): void {
    this.corpses.push({ x, y, timer: 0, fromHero });
    // Cap corpse pile
    if (this.corpses.length > 24) this.corpses.shift();
  }

  private imprisonCreature(c: Creature, x: number, y: number): void {
    c.knockedOut = false;
    c.isPrisoner = true;
    c.convertProgress = Math.max(0, c.convertProgress);
    c.hp = Math.max(1, Math.min(c.maxHp, c.hp));
    c.alive = true;
    c.held = false;
    c.job = JobType.Idle;
    c.jobTarget = null;
    c.setPath(null);
    c.x = x;
    c.y = y;
    const w = this.grid.tileToWorld(x, y);
    c.wx = w.x;
    c.wz = w.z;
    c.hunger = Math.max(c.hunger, 20);
    this.hud.sayNow(MENTOR_LINES.prisonerHeld);
    this.renderer.spawnFx(new THREE.Vector3(c.wx, 1.0, c.wz), 0x8090a8, 0.55);
  }

  private convertPrisoner(c: Creature): void {
    const x = c.x;
    const y = c.y;
    c.alive = false;
    try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
    // Prefer Thornwitch; occasionally Rattlekin
    const kind =
      Math.random() < 0.7 ? CreatureKind.Thornwitch : CreatureKind.Rattlekin;
    const m = this.spawnCreature(kind, x, y);
    m.mood = 80;
    m.hunger = 15;
    this.renderer.spawnFx(new THREE.Vector3(m.wx, 1.2, m.wz), 0xff4060, 0.8);
    this.announceSpecies(
      kind,
      kind === CreatureKind.Thornwitch ? MENTOR_LINES.converted : 'Broken, and remade. A Rattlekin takes the oath.'
    );
  }

  private raiseBonewretch(x: number, y: number, mentor: string): void {
    const gy = this.findRoomTile(RoomType.Graveyard, x, y);
    const sx = gy?.x ?? x;
    const sy = gy?.y ?? y;
    const b = this.spawnCreature(CreatureKind.Bonewretch, sx, sy);
    b.mood = 90;
    b.hunger = 0;
    b.sleepNeed = 0;
    this.hud.sayNow(mentor);
    this.renderer.spawnFx(new THREE.Vector3(b.wx, 1.1, b.wz), 0x80ff60, 0.75);
  }

  /** A mature yard drinks a hero corpse. Everyone else still comes back as bones. */
  private raiseFromYard(x: number, y: number, fromHero: boolean): void {
    const yard = this.grid.countRoom(RoomType.Graveyard);
    const leeches = this.creatures.filter((c) => c.alive && c.kind === CreatureKind.Nightleech).length;
    const cap = Math.min(NIGHTLEECH_CAP, Math.floor(yard / GRAVEYARD_LEECH_TILES));
    if (fromHero && yard >= GRAVEYARD_LEECH_TILES && leeches < cap) {
      const gy = this.findRoomTile(RoomType.Graveyard, x, y);
      const sx = gy?.x ?? x;
      const sy = gy?.y ?? y;
      const n = this.spawnCreature(CreatureKind.Nightleech, sx, sy);
      n.mood = 70;
      n.hunger = 30;
      n.sleepNeed = 10;
      this.hud.sayNow(MENTOR_LINES.nightleech);
      this.renderer.spawnFx(new THREE.Vector3(n.wx, 1.3, n.wz), 0xff2040, 0.85);
      return;
    }
    this.raiseBonewretch(x, y, MENTOR_LINES.boneRaised);
  }

  private prisonerNeedsTorment(): boolean {
    return this.creatures.some(c => c.alive && !c.held && c.isPrisoner && c.convertProgress < 100);
  }

  private chamberOccupied(tile: Tile): boolean {
    const room = this.grid.roomTiles(tile);
    return this.creatures.some(c => c.alive && !c.held && c.isPrisoner && room.has(this.grid.get(c.x,c.y)!));
  }

  private occupiedChamberFor(c: Creature): Vec2 | null {
    const occupied = this.creatures.filter(p => p.alive && !p.held && p.isPrisoner &&
      this.grid.get(p.x,p.y)?.room === RoomType.Torture);
    if (!occupied.length) return null;
    const seats = new Set<Tile>();
    for (const p of occupied) {
      const tile = this.grid.get(p.x,p.y)!;
      if (!seats.has(tile)) this.grid.roomTiles(tile,seats);
    }
    for (const t of this.grid.reachableTiles(c.x,c.y,this.pathOptsFor(c))) {
      if (seats.has(t)) return {x:t.x,y:t.y};
    }
    return null;
  }

  private chamberStaffed(x: number,y: number): boolean {
    const t = this.grid.get(x,y);
    if (!t || t.room !== RoomType.Torture) return false;
    const room = this.grid.roomTiles(t);
    return this.creatures.some(c => c.alive && c.kind === CreatureKind.Thornwitch &&
      !c.held && !c.knockedOut && c.stunTimer <= 0 && room.has(this.grid.get(c.x,c.y)!));
  }

  private ransomCap(c: Creature): number {
    if (c.isChampion) return PRISON_RANSOM_CHAMPION;
    return PRISON_RANSOM_CAP[c.kind] ?? 40;
  }

  /** A captive in a Prison cell pays gold until the purse is empty. Torture stops the drip. */
  private dripRansom(c: Creature, dt: number): void {
    const cap = this.ransomCap(c);
    if (c.ransomPaid >= cap) return;
    c.ransomAcc += dt;
    const ticks = Math.floor(c.ransomAcc + CLOCK_EPSILON);
    if (!ticks) return;
    c.ransomAcc = Math.max(0, c.ransomAcc - ticks);
    const want = Math.min(ticks * PRISON_RANSOM_PER_SEC, cap - c.ransomPaid);
    const got = this.addGold(want);
    if (got <= 0) {
      this.mentioneOnce('ransomFull', MENTOR_LINES.ransomFull);
      return;
    }
    c.ransomPaid += got;
    this.floatWorld(c.wx, c.wz, `+${Number(got.toFixed(2))}g`, '#ffd24a');
    if (c.ransomPaid >= cap) {
      this.hud.sayNow(MENTOR_LINES.ransomPaid.replace('%g', String(cap)));
      this.audio.play('gold');
    }
  }

  /** A broken captive pushes the next raid back. The clock takes it between waves. */
  private grantConfession(c: Creature): void {
    if (c.confessed) return;
    c.confessed = true;
    this.raidDelay += CONFESS_DELAY;
    this.floatWorld(c.wx, c.wz, `+${CONFESS_DELAY}s`, '#c080ff');
    this.hud.sayNow(MENTOR_LINES.confess.replace('%s', String(CONFESS_DELAY)));
    this.audio.play('spell');
  }

  private applyRaidDelay(): void {
    if (this.heroWaveSpawned || this.raidDelay <= 0) return;
    this.heroWaveTimer += this.raidDelay;
    if (this.heroWaveTimer > 30) this.heroWarn30 = false;
    if (this.heroWaveTimer > 10) this.heroWarn10 = false;
    this.raidConfirmUntil = 0;
    this.raidDelay = 0;
  }

  /** Rank 4 — a Nightleech on Graveyard tiles closes their own wounds. */
  private updateGraveRite(dt: number): void {
    if (this.researchRank < RESEARCH_CAP || dt <= 0) return;
    this.graveRiteAcc += dt;
    const ping = this.graveRiteAcc >= 1;
    if (ping) this.graveRiteAcc -= 1;
    for (const c of this.creatures) {
      if (!c.alive || c.held || c.knockedOut || c.kind !== CreatureKind.Nightleech) continue;
      if (this.grid.get(c.x, c.y)?.room !== RoomType.Graveyard) continue;
      const wounded = c.hp < c.maxHp;
      c.hp = Math.min(c.maxHp, c.hp + GRAVE_RITE_HEAL * dt);
      this.safeMood(c, (Number.isFinite(c.mood) ? c.mood : 72) + 4 * dt);
      if (ping && wounded) {
        c.pulseTint('heal', 0.6);
        this.floatWorld(c.wx, c.wz, `+${GRAVE_RITE_HEAL}`, '#ff4060');
      }
    }
  }

  /** Prison hold, Torture conversion, Graveyard corpse → Bonewretch, starve path. */
  private updatePrisonEconomy(dt: number): void {
    const hasPrison = this.grid.countRoom(RoomType.Prison) > 0;
    const hasTorture = this.grid.countRoom(RoomType.Torture) > 0;
    const hasGrave = this.grid.countRoom(RoomType.Graveyard) > 0;
    for (const c of this.creatures) c.purseVisible = false;

    // Auto-snap nearby KO heroes onto Prison if standing on a Prison tile
    for (const c of this.creatures) {
      if (!c.alive || !c.isHero || c.held) continue;
      if (c.knockedOut && !c.isPrisoner) {
        const t = this.grid.get(c.x, c.y);
        if (t?.room === RoomType.Prison) {
          this.imprisonCreature(c, c.x, c.y);
        }
      }
    }

    for (const c of this.creatures) {
      if (!c.alive || !c.isPrisoner || c.held) continue;
      const onTorture = this.grid.get(c.x, c.y)?.room === RoomType.Torture;
      let onPrison = this.grid.get(c.x, c.y)?.room === RoomType.Prison;
      if (!onPrison && !onTorture && hasPrison) {
        // Wandered? snap back
        const p = this.findRoomTile(RoomType.Prison, c.x, c.y, c);
        if (p) {
          c.x = p.x;
          c.y = p.y;
          const w = this.grid.tileToWorld(p.x, p.y);
          c.wx = w.x;
          c.wz = w.z;
          onPrison = true;
        }
      }
      // Stop the clock at the first of conversion or starvation. A confession
      // cannot be earned by a captive who has already died or joined the keep.
      const witch = onTorture && this.chamberStaffed(c.x,c.y);
      const rate = !hasTorture ? 0 : witch ? TORTURE_WITCH_RATE : onTorture ? 9 : onPrison ? 4.5 : 0;
      const convertsIn = rate ? Math.max(0,100 - c.convertProgress) / rate : Infinity;
      let protectedFor = 0;
      if (onPrison && c.ransomPaid < this.ransomCap(c)) {
        const ticksLeft = Math.ceil((this.ransomCap(c) - c.ransomPaid) / PRISON_RANSOM_PER_SEC);
        const lastPayment = Math.max(0, ticksLeft - c.ransomAcc);
        const elapsed = Math.min(dt, convertsIn);
        this.dripRansom(c, elapsed);
        protectedFor = c.ransomPaid < this.ransomCap(c) ? Infinity : Math.min(elapsed, lastPayment);
      }
      c.purseVisible = onPrison && c.ransomPaid < this.ransomCap(c);
      const starvesIn = protectedFor + Math.max(0,100 - c.hunger) / 6;
      const active = Math.min(dt, starvesIn, convertsIn);
      c.hunger = Math.min(100, c.hunger + 6 * Math.max(0, active - protectedFor));
      if (witch && !c.confessed) {
        c.confessAcc += active;
        if (c.confessAcc >= CONFESS_SEC - CLOCK_EPSILON) this.grantConfession(c);
      }
      if (rate > 0) {
        const before = c.convertProgress;
        c.convertProgress = Math.min(100, c.convertProgress + rate * active);
        if (before < 40 && c.convertProgress >= 40) {
          this.hud.say(MENTOR_LINES.converting);
        }
        if (convertsIn <= active + CLOCK_EPSILON) {
          this.convertPrisoner(c);
          continue;
        }
      }
      // Starved prisoner → Bonewretch via Graveyard (or directly if Graveyard exists)
      if (starvesIn <= active + CLOCK_EPSILON) {
        const x = c.x;
        const y = c.y;
        c.alive = false;
        try { this.renderer.removeEntityMesh(c.mesh); } catch { /* ignore */ }
        if (hasGrave) {
          this.raiseBonewretch(x, y, MENTOR_LINES.starvedBones);
        } else {
          // Starved captives always yield bones, even if the yard is built later.
          this.spawnCorpse(x, y, false);
          this.hud.sayNow(MENTOR_LINES.starvedBones);
        }
      }
    }

    // Graveyard raises corpses over time
    if (hasGrave && this.corpses.length) {
      const remain: typeof this.corpses = [];
      for (const corpse of this.corpses) {
        corpse.timer += dt * this.revivalRate(corpse.x,corpse.y);
        if (corpse.timer + CLOCK_EPSILON >= 8) {
          this.raiseFromYard(corpse.x, corpse.y, corpse.fromHero);
        } else {
          remain.push(corpse);
        }
      }
      this.corpses = remain;
    } else if (!hasGrave) {
      // Corpses slowly despawn without Graveyard
      this.corpses = this.corpses.filter((c) => {
        c.decay = (c.decay ?? 0) + dt;
        return c.decay + CLOCK_EPSILON < 160;
      });
    }
    this.applyRaidDelay();
  }

  /** First raid waits for a real keep (or a long fallback), not the opening excavate. */
  private firstInvasionReady(): boolean {
    if (this.time >= FIRST_WAVE_FALLBACK) return true;
    if (this.time < FIRST_WAVE_MIN_TIME) return false;
    const claimed = this.grid.countClaimed();
    const portal = this.grid.hasClaimedPortal();
    const lair = this.grid.countRoom(RoomType.Lair) >= 2;
    return claimed >= 16 && portal && lair;
  }

  private nextRaidDelay(): number {
    return 90 + this.wavesCleared * 20;
  }

  private updateHeroWave(dt: number): void {
    if (this.heroWaveSpawned) {
      // Wave clear → next wave or mission win
      if (!this.won && !this.gameOver) {
        const heroesLeft = this.creatures.some(
          (c) => c.alive && c.isHero && !c.knockedOut && !c.isPrisoner
        );
        if (!heroesLeft && this.time > 2) {
          this.wavesCleared = Math.min(WIN_WAVES, this.wavesCleared + 1);
          this.heroWaveSpawned = false;
          if (this.wavesCleared >= WIN_WAVES) {
            this.checkMissionWin();
            return;
          }
          // Schedule next wave — a real breather, not another raid in a minute
          this.heroWaveTimer = this.nextRaidDelay();
          this.heroWarn30 = false;
          this.heroWarn10 = false;
          this.heroEngageAnnounced = false;
          const next = this.wavesCleared + 1;
          this.hud.sayNow(
            MENTOR_LINES.waveCleared
              .replace('%n', String(this.wavesCleared))
              .replace('%next', String(next))
              .replace('%w', String(WIN_WAVES))
          );
          this.hud.pushAlert({
            kind: 'good',
            icon: 'wave',
            text: `Raid ${this.wavesCleared} of ${WIN_WAVES} broken. The next comes in ${Math.round(this.heroWaveTimer)}s.`,
          });
        }
      }
      return;
    }
    // First party waits until the keep is a keep — not 90s into the opening excavate.
    if (this.wavesCleared === 0 && !this.firstInvasionReady()) {
      this.raidConfirmUntil = 0;
      if (this.heroWaveTimer < FIRST_WAVE_GRACE) {
        this.heroWaveTimer = FIRST_WAVE_GRACE;
        this.heroWarn30 = this.heroWarn10 = false;
      }
      return;
    }
    this.heroWaveTimer -= dt;
    if (!this.heroWarn30 && this.heroWaveTimer <= 30 && this.heroWaveTimer > 10) {
      this.heroWarn30 = true;
      this.hud.sayNow(MENTOR_LINES.heroesSoon);
    }
    if (!this.heroWarn10 && this.heroWaveTimer <= 10 && this.heroWaveTimer > 0) {
      this.heroWarn10 = true;
      this.hud.sayNow(MENTOR_LINES.heroesImminent);
    }
    if (this.heroWaveTimer > CLOCK_EPSILON) return;
    this.heroWaveTimer = 0;
    this.heroWaveSpawned = true;
    const { number: waveNum, pattern, party, flank } = this.raidPlan();
    this.raidConfirmUntil = 0;
    const shapeLine = MENTOR_LINES.waveShape.replace('%p', pattern.label);
    if (waveNum >= WIN_WAVES) this.hud.sayNow(`${MENTOR_LINES.championWave} ${shapeLine}`);
    else this.hud.sayNow(`${MENTOR_LINES.heroes} (Wave ${waveNum}/${WIN_WAVES}) ${shapeLine}`);
    this.hud.say(MENTOR_LINES.heroes);
    this.audio.play('horn');
    this.renderer.addShake(waveNum >= WIN_WAVES ? 0.5 : 0.26);
    const gateTile = this.grid.get(this.grid.gatePos.x, this.grid.gatePos.y);
    const throughGate = gateTile?.kind === TileKind.HeroGate;
    if (throughGate) this.mentioneOnce('heroGate', MENTOR_LINES.heroGate);
    this.audio.play('alert');

    // Spawn at the Hero Gate when the arch is standing; otherwise the north breach.
    const hy = this.grid.heartPos.y;
    const {x:sx, y:sy} = this.escapeTile();
    this.hud.pushAlert({
      kind: 'danger',
      icon: 'hero',
      text: waveNum >= WIN_WAVES ? 'Sir Brightbane leads the last raid!' : `Raid ${waveNum} of ${WIN_WAVES} — heroes in the halls!`,
      x: sx,
      y: sy,
      ttl: 12,
    });
    if (throughGate) {
      this.carveWaveApproach(sx, sy);
    } else {
      for (let y = sy; y <= Math.min(sy + 4, hy - 2); y++) {
        for (let x = sx - 1; x <= sx + 1; x++) {
          const tile = this.grid.get(x, y);
          if (!tile || tile.kind === TileKind.Heart || tile.kind === TileKind.Rock || tile.kind === TileKind.HeroGate) continue;
          if (tile.fortified) continue;
          if (tile.kind === TileKind.Gold) {
            tile.goldAmount = 0;
            tile.kind = TileKind.Dirt;
            tile.digProgress = 0;
            tile.mark = MarkType.None;
            this.gridDirty = true;
            continue;
          }
          if (tile.kind === TileKind.Earth || tile.kind === TileKind.Wall) {
            tile.kind = TileKind.Dirt;
            tile.digProgress = 0;
            this.gridDirty = true;
          }
        }
      }
    }
    if (!this.grid.isWalkable(sx, sy)) {
      const tile = this.grid.get(sx, sy);
      if (tile && tile.kind !== TileKind.Rock && tile.kind !== TileKind.Heart && tile.kind !== TileKind.HeroGate) {
        tile.kind = TileKind.Dirt;
        this.gridDirty = true;
      }
    }
    this.requestStructuralRebuild();

    const waveScale = 1.05 + this.wavesCleared * 0.12;
    const spawnHero = (kind: CreatureKind, x: number, y: number) => {
      const h = this.spawnCreature(kind, x, y);
      h.job = JobType.Fight;
      h.jobTarget = { ...this.grid.heartPos };
      h.hp = Math.floor(h.maxHp * waveScale);
      h.maxHp = h.hp;
      const w = this.grid.tileToWorld(h.x, h.y);
      this.renderer.spawnFx(new THREE.Vector3(w.x, 1.2, w.z), 0xa0c0ff, 0.65);
      return h;
    };
    const taken = new Set<string>();
    // Every slot must be reachable from the breach without walking through
    // a closed door. Stack at the gate if there is no free entrance square.
    const entrance = {x:sx,y:sy};
    const knightSlots = [...pattern.knight];
    const archerSlots = [...pattern.archer];
    const place = (kind: CreatureKind, ox: number, oy: number) => {
      const at = this.formationTile(sx, sy, ox, oy);
      const spot = this.nearestWaveTile(at.x, at.y, taken, entrance);
      spawnHero(kind, spot.x, spot.y);
    };
    for (const kind of party) {
      const bag = kind === CreatureKind.HeroArcher ? archerSlots : knightSlots;
      const slot = bag.shift() ?? [0, bag.length];
      place(kind, slot[0], slot[1]);
    }
    const partyKnights = this.creatures.filter(
      (h) => h.alive && h.isHero && h.kind === CreatureKind.HeroKnight
    );
    if (flank) {
      const at = this.formationTile(sx, sy, FLANK_SLOT[0], FLANK_SLOT[1]);
      const flankTile = this.grid.get(at.x, at.y);
      if (
        flankTile &&
        !flankTile.fortified &&
        flankTile.kind !== TileKind.Heart &&
        flankTile.kind !== TileKind.Rock &&
        flankTile.kind !== TileKind.HeroGate &&
        (flankTile.kind === TileKind.Earth || flankTile.kind === TileKind.Gold || flankTile.kind === TileKind.Wall)
      ) {
        flankTile.kind = TileKind.Dirt;
        flankTile.goldAmount = 0;
        flankTile.digProgress = 0;
        flankTile.mark = MarkType.None;
        this.gridDirty = true;
      }
      place(CreatureKind.HeroKnight, FLANK_SLOT[0], FLANK_SLOT[1]);
      this.hud.say(MENTOR_LINES.flank);
    }

    if (waveNum >= WIN_WAVES) {
      const champ =
        [...partyKnights].reverse().find((h) => h.alive && h.kind === CreatureKind.HeroKnight) ??
        [...this.creatures].reverse().find((h) => h.alive && h.isHero && h.kind === CreatureKind.HeroKnight);
      if (champ && !champ.isChampion) {
        champ.isChampion = true;
        champ.level = Math.max(champ.level, 4);
        champ.maxHp = Math.floor(CREATURE_STATS[champ.kind].hp * 2.6 * waveScale);
        champ.hp = champ.maxHp;
        champ.damage = Math.floor(champ.damage * 1.55);
        champ.wardMax = CHAMPION_WARD;
        champ.ward = CHAMPION_WARD;
        champ.mesh.scale.multiplyScalar(1.2);
        this.hud.sayNow(MENTOR_LINES.championWave);
      }
    }
  }

  /** Formation offsets: ox is to the party's right, oy is a step toward the Heart. */
  private formationTile(sx: number, sy: number, ox: number, oy: number): { x: number; y: number } {
    const f = this.grid.gateForward;
    const rx = f.y;
    const ry = -f.x;
    return { x: sx + ox * rx + oy * f.x, y: sy + ox * ry + oy * f.y };
  }

  /** Open earth in front of the gate so a walled approach does not trap the raid. */
  private carveWaveApproach(sx: number, sy: number): void {
    const f = this.grid.gateForward;
    const rx = f.y;
    const ry = -f.x;
    for (let step = 0; step <= 4; step++) {
      for (let side = -1; side <= 1; side++) {
        const x = sx + f.x * step + rx * side;
        const y = sy + f.y * step + ry * side;
        const tile = this.grid.get(x, y);
        if (!tile || tile.kind === TileKind.Heart || tile.kind === TileKind.Rock || tile.kind === TileKind.HeroGate) continue;
        if (tile.fortified) continue;
        if (tile.kind === TileKind.Gold) {
          tile.goldAmount = 0;
          tile.kind = TileKind.Dirt;
          tile.digProgress = 0;
          tile.mark = MarkType.None;
          this.gridDirty = true;
          continue;
        }
        if (tile.kind === TileKind.Earth || tile.kind === TileKind.Wall) {
          tile.kind = TileKind.Dirt;
          tile.digProgress = 0;
          this.gridDirty = true;
        }
      }
    }
  }

  /** A formation slot, or the nearest free walkable tile if that square is walled. */
  private nearestWaveTile(x: number, y: number, taken: Set<string>, entrance: Vec2): Vec2 {
    for (let r = 0; r < 4; r++) {
      for (let oy = -r; oy <= r; oy++) {
        for (let ox = -r; ox <= r; ox++) {
          if (r !== 0 && Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
          const tx = x + ox;
          const ty = y + oy;
          const key = `${tx},${ty}`;
          if (taken.has(key)) continue;
          if (!this.grid.isWalkable(tx, ty) || this.grid.blocksHero(tx,ty)) continue;
          if (!this.grid.findPath(entrance.x,entrance.y,tx,ty,{forHero:true})) continue;
          taken.add(key);
          return { x: tx, y: ty };
        }
      }
    }
    return entrance;
  }

  private checkHeart(): void {
    if (this.heartHp <= 0 && !this.gameOver) this.finishMatch(false);
  }

  render(): void {
    if (this.studio?.isOpen()) {
      this.studio.render();
      return;
    }
    if (this.hud.briefingVisible) {
      this.renderer.renderBriefing();
      return;
    }
    for (const c of this.creatures) c.faceHpBar(this.renderer.camera);
    this.renderer.render();
  }

  /** QA: open the model studio overlay. */
  openStudio(): void {
    this.studio?.open();
  }
}
