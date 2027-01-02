import { CreatureKind, DoorState, JobType, MarkType, RoomType, Tile, TileKind, TrapType, Vec2, WIN_WAVES } from './types';

export const SAVE_KEY = 'underkeep-save-v1';

const VALID_JOBS = new Set<string>(Object.values(JobType));
const VALID_KINDS = new Set<string>(Object.values(CreatureKind));
const VALID_TILE_KINDS = new Set<number>([
  TileKind.Rock,
  TileKind.Earth,
  TileKind.Gold,
  TileKind.Dirt,
  TileKind.Claimed,
  TileKind.Heart,
  TileKind.Wall,
  TileKind.Lava,
  TileKind.Water,
  TileKind.BridgeWood,
  TileKind.BridgeStone,
  TileKind.Gem,
  TileKind.HeroGate,
]);

export interface SavedCreature {
  kind: CreatureKind;
  /** Appearance seed (absent in older saves: a fresh look is rolled on load). */
  look?: number;
  x: number;
  y: number;
  wx: number;
  wz: number;
  hp: number;
  maxHp: number;
  level: number;
  goldCarried: number;
  hunger: number;
  sleepNeed: number;
  trainNeed: number;
  trainingProgress?: number;
  orderedTraining?: boolean;
  workTimer?: number;
  /** Passenger slot in the same snapshot, independent of runtime IDs. */
  rescueIndex?: number;
  carrying?: boolean;
  kitProgress?: number;
  rivalAngered?: boolean;
  attackCooldown?: number;
  prayerBuff?: number;
  bloodedFor?: number;
  speedBuff?: number;
  hasteFor?: number;
  skillCooldown?: number;
  warCryFor?: number;
  bulwarkFor?: number;
  slapWorkBuff?: number;
  slowTimer?: number;
  stunTimer?: number;
  fleeTimer?: number;
  ransomAcc?: number;
  confessAcc?: number;
  hasTalisman?: boolean;
  bountyPaid?: boolean;
  isHero: boolean;
  job?: string;
  jobTarget?: { x: number; y: number } | null;
  bedKey?: string | null;
  mood?: number;
  knockedOut?: boolean;
  isPrisoner?: boolean;
  convertProgress?: number;
  /** Gold already paid from a Prison cell. */
  ransomPaid?: number;
  /** Captive already confessed and delayed a raid. */
  confessed?: boolean;
  /** Seconds left on a short-payday sulk. */
  sulkFor?: number;
  missedPay?: boolean;
  /** Pass 8 — champion hero (Sir Brightbane) and scaled damage. */
  isChampion?: boolean;
  damage?: number;
  /** Pass 9 — Brightbane ward remaining, and whether he has enraged. */
  ward?: number;
  enraged?: boolean;
}

export interface SaveData {
  v: 1;
  width: number;
  height: number;
  heartPos: Vec2;
  tiles: Array<{
    kind: TileKind;
    room: RoomType;
    mark: MarkType;
    claimOrder?: 'auto' | 'canceled';
    fortified: boolean;
    goldAmount: number;
    claimedProgress: number;
    digProgress: number;
    torch: boolean;
    door?: DoorState;
    trap?: TrapType;
    rally?: boolean;
    explored?: boolean;
  }>;
  gold: number;
  mana: number;
  hatcheryFood?: number;
  foodRegenAcc?: number;
  defenses?: Array<Vec2 & { hp?: number; closeIn?: number; spikeIn?: number; ward?: boolean; charged?: boolean }>;
  creatures: SavedCreature[];
  attracted: {
    skitterwing: boolean;
    rattlekin: boolean;
    emberling: boolean;
    gravemage?: boolean;
    forgebrute?: boolean;
    ironhide?: boolean;
  };
  researchProgress?: number;
  studySeconds?: number;
  wagersClosed?: boolean;
  researchRank?: number;
  healUnlocked?: boolean;
  heroWaveSpawned: boolean;
  heroWaveTimer: number;
  workerCostScale: number;
  portalCooldown: number;
  time: number;
  wageAcc: number;
  reserveWages?: boolean;
  spellRally?: boolean;
  kitPriority?: 'door' | 'sentry' | 'spike' | 'auto';
  workerTurn?: number;
  smithTurn?: number;
  mentored: string[];
  gameOver: boolean;
  won: boolean;
  cam?: { tx: number; tz: number; cx: number; cy: number; cz: number };
  rallyPos?: Vec2 | null;
  /** Pass 7.2 — hero waves cleared toward WIN_WAVES. */
  wavesCleared?: number;
  doorKits?: number;
  sentryKits?: number;
  /** Spike plates stocked by a Forgebrute. */
  spikeKits?: number;
  goldEver?: number;
  heartHp?: number;
  /** Pass 10.25 — Graveyard corpses waiting to raise. */
  corpses?: Array<{ x: number; y: number; timer: number; decay?: number; fromHero: boolean }>;
  /** Pass 8 — Ashreaver summon cooldown remaining (seconds). */
  ashreaverCd?: number;
  /** Session tallies so a reload does not zero the end card. */
  heroesDown?: number;
  heroDownTimes?: number[];
  digFinds?: number;
  doorsBroken?: number;
  /** Gold heroes carried out of the dungeon. */
  goldStolen?: number;
  /** Basin (north gate), the Cleft (east), or the Stair (south). Old saves are the Basin. */
  layout?: 'basin' | 'cleft' | 'stair';
  /** Seconds of raid delay waiting for the clock, if a wave is in the halls. */
  raidDelay?: number;
}

function finiteNum(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/** Returns null if OK, otherwise a short reason string. */
export function validateSave(
  data: unknown,
  expectW: number,
  expectH: number
): data is SaveData {
  return validateSaveReason(data, expectW, expectH) === null;
}

export function validateSaveReason(
  data: unknown,
  expectW: number,
  expectH: number
): string | null {
  if (!data || typeof data !== 'object') return 'not-object';
  const d = data as Partial<SaveData>;
  if (d.v !== 1) return 'bad-version';
  if (d.width !== expectW || d.height !== expectH) return 'size-mismatch';
  if (!d.heartPos || !Number.isInteger(d.heartPos.x) || !Number.isInteger(d.heartPos.y)) return 'bad-heartPos';
  if (
    d.heartPos.x < 0 ||
    d.heartPos.y < 0 ||
    d.heartPos.x >= expectW ||
    d.heartPos.y >= expectH
  ) {
    return 'heartPos-oob';
  }
  if (!Array.isArray(d.tiles) || d.tiles.length !== expectW * expectH) return 'bad-tiles-length';
  if (!finiteNum(d.gold) || d.gold < 0) return 'bad-gold';
  if (!finiteNum(d.mana) || d.mana < 0) return 'bad-mana';
  for (const flag of ['gameOver','won','heroWaveSpawned','reserveWages','wagersClosed','healUnlocked','spellRally'] as const)
    if (d[flag] !== undefined && typeof d[flag] !== 'boolean') return 'bad-' + flag;
  if (d.layout !== undefined && !['basin','cleft','stair'].includes(d.layout)) return 'bad-layout';
  if (d.won && !d.gameOver) return 'bad-result';
  if (!Array.isArray(d.creatures)) return 'bad-creatures';
  // Older versions omit some fields. A supplied field must still be safe to use
  // before this snapshot can replace the last good backup.
  if (d.mentored !== undefined && (!Array.isArray(d.mentored) || d.mentored.some(v => typeof v !== 'string')))
    return 'bad-mentor-history';
  if (d.corpses !== undefined && (!Array.isArray(d.corpses) || d.corpses.some(c =>
    !c || !Number.isInteger(c.x) || !Number.isInteger(c.y) ||
    c.x < 0 || c.x >= expectW || c.y < 0 || c.y >= expectH ||
    !finiteNum(c.timer) || c.timer < 0 ||
    (c.decay !== undefined && (!finiteNum(c.decay) || c.decay < 0)) ||
    (c.fromHero !== undefined && typeof c.fromHero !== 'boolean')))) return 'bad-remains';
  // Old versions let the Portal clock run below zero before discovery.
  if (d.portalCooldown !== undefined && !finiteNum(d.portalCooldown)) return 'bad-portalCooldown';
  for (const key of ['heartHp','time','heroWaveTimer','wageAcc','raidDelay','ashreaverCd','goldEver',
    'hatcheryFood','foodRegenAcc','studySeconds','researchProgress','goldStolen'] as const) {
    const n = d[key];
    if (n !== undefined && (!finiteNum(n) || n < 0)) return 'bad-' + key;
  }
  for (const key of ['workerCostScale','wavesCleared','doorKits','sentryKits','spikeKits','researchRank'] as const) {
    const n = d[key];
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 0)) return 'bad-' + key;
  }
  if ((d.wavesCleared ?? 0) > WIN_WAVES) return 'bad-raid-count';
  if (d.defenses !== undefined && (!Array.isArray(d.defenses) || d.defenses.some(f =>
    !f || !Number.isInteger(f.x) || !Number.isInteger(f.y) || f.x < 0 || f.y < 0 || f.x >= expectW || f.y >= expectH ||
    [f.hp,f.spikeIn,f.closeIn].some(v => v !== undefined && (!finiteNum(v) || v < 0)) ||
    [f.ward,f.charged].some(v => v !== undefined && typeof v !== 'boolean')))) return 'bad-defenses';

  let hearts = 0;
  let diggable = 0;
  for (let i = 0; i < d.tiles.length; i++) {
    const t = d.tiles[i];
    if (!t || typeof t !== 'object') return 'bad-tile';
    if (!VALID_TILE_KINDS.has(t.kind as number)) return 'bad-tile-kind';
    for (const flag of ['fortified','explored','rally','torch'] as const)
      if (t[flag] !== undefined && typeof t[flag] !== 'boolean') return 'bad-tile-' + flag;
    if (!Number.isInteger(t.room) || RoomType[t.room] === undefined) return 'bad-room';
    if (!Number.isInteger(t.mark) || MarkType[t.mark] === undefined) return 'bad-mark';
    if (t.door !== undefined && (!Number.isInteger(t.door) || DoorState[t.door] === undefined)) return 'bad-door';
    if (t.trap !== undefined && (!Number.isInteger(t.trap) || TrapType[t.trap] === undefined)) return 'bad-trap';
    for (const field of ['goldAmount','digProgress','claimedProgress'] as const)
      if (t[field] !== undefined && (!finiteNum(t[field]) || t[field] < 0)) return 'bad-' + field;
    if (t.kind === TileKind.Heart) hearts++;
    if (t.kind === TileKind.Earth || t.kind === TileKind.Gold || t.kind === TileKind.Gem) diggable++;
  }
  if (hearts < 1) return 'no-heart-tile';
  if (hearts > 1) return 'duplicate-heart';

  const heartIdx = d.heartPos.y * expectW + d.heartPos.x;
  if (d.tiles[heartIdx]?.kind !== TileKind.Heart) return 'heartPos-mismatch';

  // Playable session must have diggable terrain (unless game already over)
  if (!d.gameOver && diggable < 1) return 'no-diggable';

  for (const c of d.creatures) {
    if (!c || typeof c !== 'object') return 'bad-creature';
    if (!VALID_KINDS.has(c.kind as string)) return 'bad-creature-kind';
    if (!Number.isInteger(c.x) || !Number.isInteger(c.y) || c.x < 0 || c.y < 0 || c.x >= expectW || c.y >= expectH) return 'bad-creature-pos';
    // Only living units are serialized, including knocked-out units at 1 HP.
    if (!finiteNum(c.hp) || !finiteNum(c.maxHp) || c.hp <= 0 || c.maxHp <= 0) return 'bad-creature-hp';
    if (c.level !== undefined && (!Number.isInteger(c.level) || c.level < 1 || c.level > 10)) return 'bad-level';
    for (const flag of ['isHero','knockedOut','isPrisoner','isChampion','enraged','orderedTraining','missedPay',
      'confessed','hasTalisman','bountyPaid','rivalAngered'] as const)
      if (c[flag] !== undefined && typeof c[flag] !== 'boolean') return 'bad-creature-' + flag;
    const hero = c.kind === CreatureKind.HeroKnight || c.kind === CreatureKind.HeroArcher;
    if ((c.isHero !== undefined && c.isHero !== hero) || (!hero && (c.isPrisoner || c.isChampion))) return 'bad-faction';
    const target = c.jobTarget;
    if (target != null && (!Number.isInteger(target.x) || !Number.isInteger(target.y) ||
      target.x < 0 || target.y < 0 || target.x >= expectW || target.y >= expectH)) return 'bad-job-target';
    if (c.goldCarried < 0) return 'bad-cargo';
    if (c.rescueIndex !== undefined && (!Number.isInteger(c.rescueIndex) ||
        c.rescueIndex < 0 || c.rescueIndex >= d.creatures.length)) return 'bad-passenger';
    if (c.carrying !== undefined && typeof c.carrying !== 'boolean') return 'bad-transport';
    if (c.job !== undefined && !VALID_JOBS.has(c.job)) return 'bad-job';
    if (c.mood !== undefined && !finiteNum(c.mood)) return 'bad-mood';
    if (c.bedKey != null) {
      if (typeof c.bedKey !== 'string' || !/^\d+,\d+$/.test(c.bedKey)) return 'bad-bed';
      const [x,y] = c.bedKey.split(',').map(Number);
      if (x >= expectW || y >= expectH || c.bedKey !== `${x},${y}`) return 'bad-bed';
    }
    for (const stat of ['goldCarried','hunger','sleepNeed','trainNeed','convertProgress','ransomPaid','ransomAcc',
      'prayerBuff','bloodedFor','speedBuff','hasteFor','warCryFor','bulwarkFor','slapWorkBuff','slowTimer','stunTimer','sulkFor',
      'confessAcc','trainingProgress','workTimer','kitProgress','attackCooldown','skillCooldown','ward','damage'] as const) {
      const n = c[stat];
      if (n !== undefined && (!finiteNum(n) || n < 0)) return 'bad-creature-' + stat;
    }
  }

  if (d.cam) {
    const cam = d.cam;
    if (
      !finiteNum(cam.tx) ||
      !finiteNum(cam.tz) ||
      !finiteNum(cam.cx) ||
      !finiteNum(cam.cy) ||
      !finiteNum(cam.cz)
    ) {
      return 'bad-cam';
    }
  }

  return null;
}

// Demo scenes run real gameplay, including saves and restarts. Keep both
// checkpoint slots in memory for the lifetime of that preview only.
export const isPreview = typeof location !== 'undefined' &&
  ['smoke', 'audit', 'shot', 'pass'].some(key => new URLSearchParams(location.search).has(key));
const scratch = new Map<string, string>();
const previewStorage = {
  getItem: (key: string) => scratch.get(key) ?? null,
  setItem: (key: string, value: string) => scratch.set(key, value),
  removeItem: (key: string) => scratch.delete(key),
};
const store = () => isPreview ? previewStorage : localStorage;

const BACKUP_KEY = SAVE_KEY + '-previous';
// Only rotate a snapshot we successfully read or wrote. A corrupt primary
// must never overwrite the last usable checkpoint during recovery.
let lastGood: string | null = null;
// Compare against the primary we actually observed, including a malformed
// primary when loading the backup. A stale tab must not undo another tab's
// progress or resurrect a dungeon that was deliberately erased.
let observedPrimary: string | null | undefined;
export function checkpointChanged(): boolean {
  try {
    return observedPrimary !== undefined && store().getItem(SAVE_KEY) !== observedPrimary;
  } catch {
    return false; // Storage failure is reported separately by writeSave.
  }
}

export function hasSave(): boolean {
  try {
    return !!(store().getItem(SAVE_KEY) || store().getItem(BACKUP_KEY));
  } catch {
    return false;
  }
}

export function loadSave(
  expectW?: number, expectH?: number, restore?: (snapshot: SaveData) => boolean
): SaveData | null {
  lastGood = null;
  observedPrimary = undefined;
  for (const key of [SAVE_KEY, BACKUP_KEY]) {
    try {
      const raw = store().getItem(key);
      if (key === SAVE_KEY) observedPrimary = raw;
      if (!raw) continue;
      const data = JSON.parse(raw) as SaveData;
      if (!validateSave(data, expectW ?? data?.width, expectH ?? data?.height)) continue;
      if (restore && !restore(data)) continue;
      lastGood = raw;
      return data;
    } catch (e) {
      console.warn('[underkeep] could not read checkpoint', e);
    }
  }
  return null;
}

export function writeSave(data: SaveData): boolean {
  try {
    if (!validateSave(data, data.width, data.height)) return false;
    const raw = JSON.stringify(data);
    // Recheck synchronously. Page eviction can precede the storage event.
    if (store().getItem(SAVE_KEY) !== (observedPrimary ?? null)) return false;
    store().setItem(SAVE_KEY, raw);
    observedPrimary = raw;
    if (lastGood && lastGood !== raw) {
      try {
        store().setItem(BACKUP_KEY, lastGood);
      } catch {
        // The current checkpoint succeeded even if only one slot fits.
      }
    }
    lastGood = raw;
    return true;
  } catch {
    return false;
  }
}

export function clearSave(): boolean {
  try {
    if (checkpointChanged()) return false;
    store().removeItem(BACKUP_KEY);
    store().removeItem(SAVE_KEY);
    observedPrimary = lastGood = null;
    return true;
  } catch {
    return false;
  }
}

export function packTiles(tiles: Tile[]): SaveData['tiles'] {
  return tiles.map((t) => ({
    kind: t.kind,
    room: t.room,
    mark: t.mark,
    claimOrder: t.claimOrder,
    fortified: t.fortified,
    goldAmount: t.goldAmount,
    claimedProgress: t.claimedProgress,
    digProgress: t.digProgress,
    torch: t.torch,
    door: t.door ?? DoorState.None,
    trap: t.trap ?? TrapType.None,
    rally: !!t.rally,
    explored: !!t.explored,
  }));
}

export function unpackTiles(gridTiles: Tile[], packed: SaveData['tiles']): void {
  const n = Math.min(gridTiles.length, packed.length);
  for (let i = 0; i < n; i++) {
    const t = gridTiles[i];
    const p = packed[i];
    t.kind = p.kind;
    t.room = p.room;
    t.mark = p.mark;
    t.claimOrder = p.claimOrder === 'auto' || p.claimOrder === 'canceled' ? p.claimOrder : undefined;
    t.fortified = !!p.fortified;
    t.goldAmount = p.goldAmount ?? 0;
    t.claimedProgress = p.claimedProgress ?? 0;
    t.digProgress = p.digProgress ?? 0;
    t.torch = !!p.torch;
    t.door = (p.door as DoorState) ?? DoorState.None;
    t.trap = (p.trap as TrapType) ?? TrapType.None;
    t.rally = !!p.rally;
    // Missing explored (pre-6.5 saves): leave false; caller reseeds from territory
    t.explored = p.explored === undefined ? false : !!p.explored;
  }
}
