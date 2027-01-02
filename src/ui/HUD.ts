import { DirectionPad } from './DirectionPad';
import { RITUALS, RitualId, ROOM_NAMES, SpellId, ToolMode } from '../game/types';
import {
  ATTRACTION,
  BUILD_GROUPS,
  BUILD_TOOLS,
  CONTROLS,
  PRIMARY_TOOLS,
  SPELLS,
  RITUAL_SPELLS,
  GREATER_RITUALS,
  WORKER_SPELL,
  spellDef,
  toolDef,
} from './catalog';
import { icon } from './icons';

export { MENTOR_LINES } from './mentorLines';

export type Speed = 0 | 1 | 2 | 3;
export type SheetId = 'build' | 'spells' | 'roster';
export type CameraAction = 'gate' | 'portal' | 'home' | 'rotL' | 'rotR' | 'zoomIn' | 'zoomOut';
export type QualityId = 'low' | 'medium' | 'high';

export interface WatchRow {
  location: string;
  id: string;
  name: string;
  icon: string;
  status: string;
  threats: number;
  action: string;
  effect: string;
  price: string;
  blocked: string;
}

export interface HoverInfo {
  title: string;
  tags?: string[];
  hint?: string;
  tone?: 'ok' | 'bad' | 'warn' | 'spell';
}

export interface MissionStep {
  label: string;
  done: boolean;
  active?: boolean;
  note?: string;
}

export interface MissionState {
  steps: MissionStep[];
  shortcut?: { label: string; icon: string; tool?: ToolMode; portal?: boolean };
  wavesCleared: number;
  wavesTotal: number;
  gold: number;
  goldGoal: number;
}

export interface AlertOpts {
  kind: 'danger' | 'warn' | 'good' | 'info';
  text: string;
  icon?: string;
  /** Tile to jump to when the card is clicked. */
  x?: number;
  y?: number;
  ttl?: number;
}

export interface InspectorAction {
  preview?: string;
  id: string;
  label: string;
  icon: string;
  disabled?: boolean;
  title?: string;
}

export interface InspectorData {
  roomNav?: boolean;
  kind: string;
  job: string;
  hp: number;
  maxHp: number;
  hunger: number;
  tired: number;
  mood: number;
  efficiency: number;
  held?: boolean;
  worker?: boolean;
  /** Hide the need bars (heroes). */
  noNeeds?: boolean;
  /** Hide every bar — the panel is describing a room or tile, not a creature. */
  noBars?: boolean;
  icon?: string;
  tone?: 'friend' | 'foe' | 'room';
  facts?: Array<[string, string]>;
  note?: string;
  actions?: InspectorAction[];
}

export interface RoomRow {
  group: 'economy' | 'forces' | 'arcane';
  id: number;
  name: string;
  icon: string;
  tiles: number;
  detail: string;
  fill?: number;
  order?: InspectorAction;
  support?: InspectorAction;
}

export interface RosterRow {
  level: number;
  skill?: string;
  skillTime: number;
  cast?: { alternate: boolean; icon: string; cost: string; hint: string; ready: boolean; recovery: number };
  id: number;
  name: string;
  job: string;
  hp: number;
  maxHp: number;
  mood: number;
  knockedOut?: boolean;
  worker?: boolean;
  selected?: boolean;
}

export interface SpellState {
  tiles?: number;
  missing?: number;
  hint?: string;
  cost: number;
  affordable: boolean;
  /** Why the spell cannot be cast at all right now (shown in the tooltip). */
  locked?: string | null;
  /** 0..1 of the cooldown still to run. */
  cooldown?: number;
  cooldownText?: string;
}

export interface BuildState {
  wages: number;
  gold: number;
  prices: Partial<Record<ToolMode, number>>;
  kits: { door: number; sentry: number; spike: number };
}

export interface AttractRow {
  needsBed?: boolean;
  key: string;
  here: number;
  arrived: boolean;
  ready: boolean;
}

export interface MinimapDot {
  x: number;
  y: number;
  type: 'worker' | 'minion' | 'hero' | 'prisoner' | 'selected';
}

export interface MinimapOpts {
  width: number;
  height: number;
  heartX: number;
  heartY: number;
  portalX: number;
  portalY: number;
  gateX?: number;
  gateY?: number;
  kindAt: (x: number, y: number) => number;
  exploredAt: (x: number, y: number) => boolean;
  roomAt?: (x: number, y: number) => number;
  claimedPortalAt?: (x: number, y: number) => boolean;
  markAt?: (x: number, y: number) => number;
  fortifiedAt?: (x: number, y: number) => boolean;
  dots?: MinimapDot[];
  /** Camera footprint on the ground, in (fractional) tile coordinates. */
  view?: Array<{ x: number; y: number }>;
  /** Redraw the terrain layer too (otherwise only dots and the view box move). */
  terrain?: boolean;
  heartAlarm?: boolean;
}

export interface OverlayExtra {
  tone?: 'brief' | 'win' | 'lose' | 'warn';
  stats?: Array<[string, string]>;
  bullets?: string[];
}

interface TipContent {
  title: string;
  key?: string;
  body?: string;
  tip?: string;
  cost?: string;
  warn?: string;
}

const ROOM_TOOL_IDS = new Set<ToolMode>(BUILD_TOOLS.map((t) => t.id));

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function setText(el: HTMLElement | null, text: string): void {
  if (el && el.textContent !== text) el.textContent = text;
}

function setWidth(el: HTMLElement | null, pct: number): void {
  if (!el) return;
  const v = `${Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0)).toFixed(1)}%`;
  if (el.style.width !== v) el.style.width = v;
}

const MINIMAP_ROOM_COLORS: Record<number, string> = {
  1: '#d8a838', // Treasury
  2: '#7c5aa0', // Lair
  3: '#c8b050', // Hatchery
  4: '#b86a3c', // Training
  5: '#6a5ad0', // Library
  6: '#a050ff', // Portal
  7: '#5a80c8', // Guard
  8: '#8a8a96', // Workshop
  9: '#58687a', // Prison
  10: '#b04848', // Torture
  11: '#5a9a6a', // Graveyard
  12: '#d8dcf0', // Temple
  13: '#c89048', // Combat Pit
  14: '#3f9a5c', // Wagerden
};

export class HUD {
  onToolChange: ((tool: ToolMode) => void) | null = null;
  onSpellOpen: (() => void) | null = null;
  onSpell: ((spell: SpellId) => boolean | void) | null = null;
  onOverlayContinue: (() => void) | null = null;
  onSave: (() => boolean) | null = null;
  onNewGame: (() => void) | null = null;
  onInspectorClose: (() => void) | null = null;
  onRoomSelect: ((id: number) => void) | null = null;
  onRosterSelect: ((creatureId: number) => void) | null = null;
  onToggleMute: (() => void) | null = null;
  onSpeed: ((speed: Speed) => void) | null = null;
  onMinimap: ((tileX: number, tileY: number) => void) | null = null;
  onCamera: ((action: CameraAction) => void) | null = null;
  onInspectorAction: ((action: string) => void) | null = null;
  onAlertClick: ((tileX: number, tileY: number) => void) | null = null;
  /** A menu, help sheet, log or briefing card opened or closed — the game holds the clock while one is up. */
  onModalChange: ((open: boolean) => void) | null = null;
  onQuality: ((q: QualityId) => void) | null = null;
  onRaidFocus: (() => void) | null = null;
  onReserve: (() => void) | null = null;
  onCycle: ((which: 'workers' | 'minions') => void) | null = null;
  onRosterOpen: (() => void) | null = null;

  private goldEl = byId('gold-value');
  private goldCapEl = byId('gold-cap');
  private goldBar = byId('gold-bar');
  private manaEl = byId('mana-value');
  private manaCapEl = byId('mana-cap');
  private manaBar = byId('mana-bar');
  private heartEl = byId('heart-value');
  private heartBar = byId('heart-bar');
  private heartChip = byId('stat-heart');
  private goldChip = byId('stat-gold');
  private paydayEl = byId('payday-value');
  private paydayDueEl = byId('payday-due');
  private paydayBar = byId('payday-bar');
  private paydayChip = byId('stat-payday');
  private workersEl = byId('workers-value');
  private creaturesEl = byId('creatures-value');
  private mentorEl = byId('mentor')!;
  private mentorText = byId('mentor-text')!;
  private tooltipEl = byId('tooltip')!;
  private hoverEl = byId('hover-info')!;
  briefingVisible = false;
  private overlay = byId('overlay')!;
  private overlayTitle = byId('overlay-title')!;
  private overlayMsg = byId('overlay-msg')!;
  private overlayExtra = byId('overlay-extra');
  private waveEl = byId('wave-line');
  private waveText = byId('wave-text');
  private waveShort = byId('wave-short');
  private objectiveEl = byId('objective-value');
  private missionBody = byId('mission-body');
  private alertsEl = byId('alerts');
  private inspectorEl = byId('inspector')!;
  private rosterList = byId('roster-list');
  private attractList = byId('attract-list');
  private tipEl = byId('hud-tip');
  private placeTag = byId('place-tag');
  private minimap = byId<HTMLCanvasElement>('minimap');
  private minimapCtx: CanvasRenderingContext2D | null = null;
  private mapBase: HTMLCanvasElement | null = null;
  private mapLayout: { gw: number; gh: number; cell: number; ox: number; oy: number } | null = null;
  private mapPointer: number | null = null;
  private lastBuild: ToolMode | null = null;
  private readonly touchScreen = matchMedia('(pointer:coarse)');

  private mentorTimer = 0;
  private mentorQueue: string[] = [];
  private log: string[] = [];
  private activeTool: ToolMode = 'select';
  private speed: Speed = 1;
  readonly pad = new DirectionPad(byId('pan-zone')!);
  onPause?: () => void;
  onCancelAim?: () => void;
  private openSheet: SheetId | null = null;
  private openModal: 'menu' | 'help' | 'log' | null = null;
  private tipTarget: HTMLElement | null = null;
  private tipAcc = 0;
  private alertSeen = new Map<string, number>();
  private clock = 0;
  private missionKey = '';
  private hoverKey = '';
  private inspKey = '';
  private actionKey = '';
  private rosterKey = '';
  private attractKey = '';
  private buildKey = '';
  private estimateCount = 1;
  private cheapestFirst = false;
  private spellStates = new Map<SpellId, SpellState>();
  private spellEls = new Map<SpellId, HTMLButtonElement[]>();
  private toolEls: HTMLButtonElement[] = [];
  private buildState: BuildState = { wages: 0, gold: 0, prices: {}, kits: { door: 0, sentry: 0, spike: 0 } };
  private stats = {
    gold: 0, goldCap: 1000, mana: 0, maxMana: 100, heartHp: 500, heartMax: 500,
    paydayIn: 0, paydayDue: 0, workers: 0, minions: 0, portalCap: 0, workerCost: 150,
  };
  private muted = false;
  private waveMode = '';

  constructor() {
    this.minimapCtx = this.minimap?.getContext('2d') ?? null;
    this.decorate();
    this.buildToolbar();
    this.buildBuildPanel();
    this.buildSpells();
    this.buildHelp();
    this.bindChrome();
    this.bindMinimap();
    this.bindTips();
    this.setActiveTool('select');
    this.setSpeed(1);
    // Small screens start with the checklist folded away — the map needs the room
    const compact = matchMedia('(max-width: 900px), (pointer: coarse), (max-height: 540px)');
    const fold = () => {
      if (!compact.matches) return;
      byId('mission')?.classList.add('collapsed');
      byId('mission-head')?.setAttribute('aria-expanded', 'false');
    };
    fold();
    compact.addEventListener('change',fold);
  }

  /* ------------------------------------------------------------ building */

  /** Drop icons into the static chrome. */
  private decorate(): void {
    document.querySelectorAll<HTMLElement>('[data-ic]').forEach((el) => {
      el.innerHTML = icon(el.dataset.ic || '');
    });
    this.bindFocusMode();
    document.querySelectorAll<HTMLElement>('#speed-bar button').forEach((b) => {
      b.innerHTML = b.dataset.speed === '0' ? icon('pause') : b.dataset.speed + '×';
    });
    const put = (id: string, name: string) => {
      const el = byId(id);
      if (el) el.innerHTML = icon(name);
    };
    put('btn-log', 'log');
    put('btn-help', 'help');
    put('btn-mute', 'soundOn');
    put('btn-menu', 'menu');
    put('mm-home', this.touchScreen.matches ? 'heart' : 'home');
    put('mm-rot-l', 'rotL');
    put('mm-rot-r', 'rotR');
    put('mm-zoom-in', 'plus');
    put('mm-zoom-out', 'minus');
    put('insp-close', 'close');
    put('mentor-dismiss', 'close');
    put('help-close', 'close');
    put('log-close', 'close');
    document.querySelectorAll<HTMLElement>('.sheet-close').forEach((b) => (b.innerHTML = icon('close')));
  }

  /** Visual preference only. Never store a camera or tool change in a game save. */
  private bindFocusMode(): void {
    const toggle = byId('btn-focus')!;
    const menu = byId('menu-focus')!;
    const apply = (enabled: boolean) => {
      this.expandMap(false);
      document.body.classList.toggle('focus-mode', enabled);
      for (const b of [toggle, menu]) b.setAttribute('aria-pressed', String(enabled));
      toggle.innerHTML = icon(enabled ? 'restore' : 'quiet');
      toggle.title = enabled ? 'Restore map and tips' : 'Focus mode';
      menu.textContent = enabled ? 'Restore HUD' : 'Focus mode';
    };
    let initial = false;
    try { initial = localStorage.getItem('underkeep-focus') === '1'; } catch { /* storage optional */ }
    apply(initial);
    toggle.onclick = menu.onclick = () => {
      const enabled = toggle.getAttribute('aria-pressed') !== 'true';
      apply(enabled);
      try { localStorage.setItem('underkeep-focus', enabled ? '1' : '0'); } catch { /* session only */ }
    };
  }

  private toolButton(id: ToolMode): string {
    const d = toolDef(id);
    if (!d) return '';
    return (
      `<button type="button" class="tbtn tool" data-tool="${d.id}" data-tip="tool:${d.id}" aria-label="${esc(d.name)}">` +
      `<span class="tbtn-ic">${icon(d.icon)}</span>` +
      `<span class="tbtn-label">${esc(d.name)}</span>` +
      (d.key ? `<kbd>${esc(d.key)}</kbd>` : '') +
      `</button>`
    );
  }

  private buildToolbar(): void {
    const bar = byId('toolbar');
    if (!bar) return;
    let html = '<div class="tb-seg">';
    for (const t of PRIMARY_TOOLS) html += this.toolButton(t.id);
    html += '</div><div class="tb-seg">';
    html +=
      `<button type="button" class="tbtn spell worker-btn" id="btn-create-worker" data-spell="createWorker" data-tip="spell:createWorker" aria-label="Create Scrabbler">` +
      `<span class="tbtn-ic">${icon(WORKER_SPELL.icon)}</span><span class="tbtn-label">Worker</span>` +
      `<span class="price gold" id="worker-cost">150</span><kbd>Q</kbd></button>`;
    html += '</div><div class="tb-seg">';
    html +=
      `<button type="button" class="tbtn sheet-toggle" id="btn-build" data-sheet="build" data-tip="sheet:build" aria-expanded="false">` +
      `<span class="tbtn-ic">${icon('build')}</span><span class="tbtn-label">Build</span><kbd>Tab</kbd></button>` +
      `<button type="button" class="tbtn sheet-toggle" id="btn-spells" data-sheet="spells" data-tip="sheet:spells" aria-expanded="false">` +
      `<span class="tbtn-ic">${icon('spells')}</span><span class="tbtn-label">Spells</span></button>` +
      `<button type="button" class="tbtn sheet-toggle" id="btn-roster" data-sheet="roster" data-tip="sheet:roster" aria-expanded="false">` +
      `<span class="tbtn-ic">${icon('roster')}</span><span class="tbtn-label">Roster</span><kbd>L</kbd></button>`;
    html += '</div>';
    bar.innerHTML = html;
  }

  onWatchOpen?: () => void;
  onWatchSelect?: (id: string, focus: boolean) => void;

  isWatchOpen(): boolean {
    return this.openSheet === 'build' && !byId('watch-panel')!.hidden;
  }

  private toggleWatch(open: boolean): void {
    byId('watch-toggle')!.textContent = open ? 'Back to build' : 'Defense watch';
    byId('build-title')!.textContent = open ? 'Defense watch' : 'Build';
    byId('watch-toggle')!.setAttribute('aria-pressed', String(open));
    byId('build-sheet')!.classList.toggle('watching', open);
    byId('watch-panel')!.hidden = !open;
    if (open) this.onWatchOpen?.();
  }

  setWatch(rows: WatchRow[], mana: number): void {
    const list = byId('watch-list')!;
    const danger = byId('watch-danger')!.getAttribute('aria-pressed') === 'true';
    const ready = byId('watch-ready')!.getAttribute('aria-pressed') === 'true';
    const visible = rows.filter(r => (!danger || r.threats) && (!ready || !r.blocked));
    byId('watch-summary')!.textContent = visible.length + '/' + rows.length + ' • ' + Math.floor(mana) + ' mana';
    byId('watch-empty')!.hidden = !!visible.length;
    // Keep buttons attached during live updates so a pressed order cannot jump to another tile.
    const previous = new Map(Array.from(list.children, el => [(el as HTMLElement).dataset.watch, el as HTMLElement]));
    for (const r of visible) {
      let row = previous.get(r.id);
      if (!row) {
        row = document.createElement('div');
        row.dataset.watch = r.id;
        row.innerHTML = '<button type="button" class="watch-find">' + icon(r.icon) +
          '<b>' + esc(r.name) + '</b><span>Find ' + esc(r.location) + '</span></button>' +
          '<div class="watch-detail"><b></b><span></span></div>' +
          '<button type="button" class="watch-act"><b></b><span></span></button>';
        list.append(row);
      }
      previous.delete(r.id);
      row.classList.toggle('danger', r.threats > 0);
      const detail = row.querySelector('.watch-detail')!;
      const order = row.querySelector<HTMLButtonElement>('.watch-act')!;
      const set = (el: Element, label: string) => { if (el.textContent !== label) el.textContent = label; };
      set(detail.firstElementChild!, r.status + (r.threats ? ' • ' + r.threats + ' nearby' : ''));
      set(detail.lastElementChild!, r.effect);
      set(order.firstElementChild!, r.action);
      set(order.lastElementChild!, r.blocked || r.price);
      order.disabled = !!r.blocked;
      order.setAttribute('aria-label', r.action + ' at ' + r.location + ', ' + r.price + (r.blocked ? ', ' + r.blocked : ''));
      order.title = r.action + ' • ' + r.price + ' • ' + r.effect;
    }
    previous.forEach(el => el.remove());
  }

  private buildBuildPanel(): void {
    byId('watch-toggle')!.onclick = () => this.toggleWatch(!this.isWatchOpen());
    for (const id of ['watch-danger', 'watch-ready']) {
      const button = byId(id)!;
      button.onclick = () => {
        button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
        this.onWatchOpen?.();
        byId('watch-list')!.scrollTop = 0;
      };
    }
    byId('watch-list')!.onclick = e => {
      const b = (e.target as Element).closest('button');
      const id = b?.closest<HTMLElement>('[data-watch]')?.dataset.watch;
      if (id && b && !b.disabled) this.onWatchSelect?.(id, b.classList.contains('watch-find'));
    };
    const body = byId('build-body');
    if (!body) return;
    let html = '';
    for (const g of BUILD_GROUPS) {
      html += `<div class="build-group" data-build-group="${g.id}"><h3>${esc(g.name)}</h3><div class="build-cards">`;
      for (const t of BUILD_TOOLS.filter((x) => x.group === g.id)) {
        html +=
          `<button type="button" class="card tool room-tool" data-tool="${t.id}" data-tip="tool:${t.id}">` +
          `<span class="card-ic">${icon(t.icon)}</span>` +
          `<span class="card-name">${esc(t.name)}</span>` +
          `<span class="price gold" data-price="${t.id}">${t.cost ?? ''}</span>` +
          '<span class="estimate-line"></span>' +
          (t.key ? `<kbd>${esc(t.key)}</kbd>` : '') +
          `</button>`;
      }
      html += '</div></div>';
    }
    body.innerHTML = html;
    const filters = byId('build-groups')!;
    const safe = byId('safe-build')!;
    filters.innerHTML = [{ id: 'all', name: 'All' }, ...BUILD_GROUPS].map(g =>
      `<button type="button" data-group-filter="${g.id}" aria-pressed="${g.id === 'all'}">${esc(g.name)}</button>`
    ).join('');
    filters.querySelectorAll('button').forEach(button => {
      button.onclick = () => {
        filters.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
        this.filterBuild();
        body.scrollTop = 0;
      };
    });
    const plan = byId('plan-toggle')!;
    const controls = byId('price-controls')!;
    plan.onclick = () => {
      controls.hidden = !controls.hidden;
      plan.setAttribute('aria-expanded', String(!controls.hidden));
      plan.textContent = controls.hidden ? 'Plan costs' : 'Done';
      if (controls.hidden) {
        // A closed planner must always quote the cost of one placement.
        this.estimateCount = 1;
        this.cheapestFirst = false;
        this.setBuildState(this.buildState);
      }
    };
    const estimate = (delta: number) => {
      this.estimateCount = Math.min(9, Math.max(1, this.estimateCount + delta));
      this.setBuildState(this.buildState);
    };
    byId('estimate-less')!.onclick = () => estimate(-1);
    byId('estimate-more')!.onclick = () => estimate(1);
    byId('estimate-sort')!.onclick = () => {
      this.cheapestFirst = !this.cheapestFirst;
      this.setBuildState(this.buildState);
      body.scrollTop = 0;
    };
    safe.onclick = () => {
      safe.setAttribute('aria-pressed', String(safe.getAttribute('aria-pressed') !== 'true'));
      this.filterBuild();
      body.scrollTop = 0;
    };
  }

  private filterBuild(): void {
    const body = byId('build-body')!;
    const group = document.querySelector<HTMLElement>('[data-group-filter][aria-pressed=true]')?.dataset.groupFilter ?? 'all';
    const safe = byId('safe-build')?.getAttribute('aria-pressed') === 'true';
    body.classList.toggle('focused', group !== 'all');
    let visible = 0;
    body.querySelectorAll<HTMLElement>('[data-build-group]').forEach(section => {
      const matched = group === 'all' || section.dataset.buildGroup === group;
      section.querySelectorAll<HTMLElement>('.card').forEach(card => {
        card.hidden = safe && card.dataset.safe !== 'true';
      });
      section.hidden = !matched || !section.querySelector('.card:not([hidden])');
      if (!section.hidden) visible++;
    });
    byId('build-empty')!.hidden = visible > 0;
  }

  private spellButton(id: SpellId): string {
    const d = spellDef(id);
    if (!d) return '';
    return (
      `<button type="button" class="sbtn spell" data-spell="${d.id}" data-tip="spell:${d.id}" aria-label="${esc(d.name)}">` +
      `<span class="sbtn-ic">${icon(d.icon)}</span>` +
      `<span class="sbtn-cd"></span>` +
      `<span class="sbtn-lock">${icon('lock')}</span>` +
      `<span class="price mana" data-spell-cost="${d.id}"></span>` +
      `<kbd>${esc(d.key)}</kbd>` +
      `<span class="sbtn-name">${esc(d.name)}</span><span class="spell-hint"></span>` +
      (d.id in RITUALS ? '<span class="book-room"></span>' : '') +
      '<span class="book-balance"></span></button>'
    );
  }

  private bookMana = 0;
  private inspectedSpell?: SpellId;
  private bookButtons: HTMLButtonElement[] = [];

  isSpellbookOpen(): boolean { return this.openSheet === 'spells'; }

  private bookOption(id: string): boolean {
    return byId('book-'+id)?.getAttribute('aria-pressed') === 'true';
  }

  refreshBook(): void {
    if (!this.isSpellbookOpen()) return;
    const greater = this.bookOption('greater'), read = this.bookOption('read');
    const rituals = greater || this.bookOption('rituals');
    byId('book-stay')!.hidden = !rituals;
    let pair: SpellId | undefined;
    const only = this.bookOption('ready'), sort = this.bookOption('sort');
    let shown = 0, ready = 0, note = '';
    for (const b of this.bookButtons) {
      const id = b.dataset.spell as SpellId;
      const st = this.spellStates.get(id);
      const eligible = !!st && !st.locked && !st.cooldown && st.affordable;
      const here = rituals ? (greater ? GREATER_RITUALS : RITUAL_SPELLS).some(s => s.id === id)
        : !(id in RITUALS);
      const hidden = !here || (only && !eligible);
      if (b.hidden !== hidden) b.hidden = hidden;
      if (!here || !st) {
        b.classList.remove('reading');
        continue;
      }
      if (rituals) {
        const room = RITUALS[id as RitualId].room;
        setText(b.querySelector('.book-room'), ROOM_NAMES[room] + ' ×' + st.tiles);
      }
      if (eligible) ready++;
      if (!hidden) shown++;
      const order = sort ? String(st.cost) : '';
      if (b.style.order !== order) b.style.order = order;
      const balance = this.bookMana - st.cost;
      setText(b.querySelector('.book-balance'), eligible ? balance + ' left' : '');
      const selected = read && this.inspectedSpell === id && !hidden;
      b.classList.toggle('reading',selected);
      if (selected) {
        const d = spellDef(id)!;
        if (rituals) {
          const other = (greater ? RITUAL_SPELLS : GREATER_RITUALS).find(
            s => RITUALS[s.id as RitualId].room === RITUALS[id as RitualId].room);
          if (other) {
            pair = other.id;
            setText(byId('book-pair'),'View ' + other.name);
            const cast = byId('book-cast') as HTMLButtonElement;
            cast.disabled = !eligible;
            setText(cast,'Cast · ' + st.cost + ' mana');
          }
        }
        note = d.name + ' · ' + d.desc + (st.locked ? ' ' + st.locked : '');
      }
    }
    byId('book-actions')!.hidden = !pair;
    this.pairedSpell = pair;
    if (!shown) note = 'Nothing ready. Turn off Ready only to see what is missing.';
    else if (!note) note = read ? 'Inspect mode · Tap a card to read its effect without casting.' :
      ready + ' ready · ' + (rituals ? 'Room counts show claimed tiles. Inspect to compare paired rituals.' : 'Tap a spell to cast or aim. Use Inspect to see its effect.');
    setText(byId('book-note'),note);
  }

  private pairedSpell?: SpellId;

  private castFromBook(id: SpellId): void {
    const st = this.spellStates.get(id);
    const blocked = st && (!st.affordable || st.locked || st.cooldown);
    const accepted = this.onSpell?.(id);
    if (accepted === false) return;
    if (id !== 'createWorker' && !blocked && !(id in RITUALS && this.bookOption('stay'))) {
      this.closeSheet('spells');
    }
  }

  private buildSpells(): void {
    const html = SPELLS.map((s) => this.spellButton(s.id)).join('');
    const dock = byId('spell-dock');
    const sheet = byId('spells-body');
    if (dock) dock.innerHTML = html;
    if (sheet) {
      sheet.innerHTML = html + [...RITUAL_SPELLS,...GREATER_RITUALS].map(s => this.spellButton(s.id)).join('');
      this.bookButtons = Array.from(sheet.querySelectorAll<HTMLButtonElement>('button'));
    }
    byId('book-cast')!.onclick = () => {
      if (this.isSpellbookOpen() && this.inspectedSpell && this.pairedSpell) this.castFromBook(this.inspectedSpell);
    };
    byId('book-pair')!.onclick = () => {
      const pair = this.pairedSpell;
      if (!pair) return;
      // A paired spell can be locked. Keep its reason visible in Inspect.
      byId('book-ready')!.setAttribute('aria-pressed','false');
      byId(this.bookOption('greater') ? 'book-rituals' : 'book-greater')!.click();
      this.inspectedSpell = pair;
      this.refreshBook();
      this.bookButtons.find(b => b.dataset.spell === pair)?.scrollIntoView({block:'nearest'});
    };
    const tabs = ['core','rituals','greater'];
    for (const id of [...tabs,'ready','sort','read','stay']) {
      const b = byId('book-'+id)!;
      b.onclick = () => {
        if (tabs.includes(id)) {
          for (const tab of tabs) byId('book-'+tab)!.setAttribute('aria-pressed',String(id===tab));
        } else b.setAttribute('aria-pressed',String(!this.bookOption(id)));
        if (id === 'stay') return;
        this.inspectedSpell = undefined;
        this.onSpellOpen?.();
        if (sheet) sheet.scrollTop = 0;
      };
    }
    document.querySelectorAll<HTMLButtonElement>('.spell[data-spell]').forEach((b) => {
      const id = b.dataset.spell as SpellId;
      const list = this.spellEls.get(id) ?? [];
      list.push(b);
      this.spellEls.set(id, list);
    });
    this.toolEls = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool[data-tool]'));
  }

  private buildHelp(): void {
    const body = byId('help-body');
    if (!body) return;
    let html = '<div class="help-sec"><h3>Quick actions</h3>' +
      'Open Mission to choose your next tool. Tap the raid bar to scout. Use Plan costs in Build to price several tiles. ' +
      'Tap the ruby to return to the Heart. Steer near it for fine movement or slide past the arrows for speed. Switch sides in the pause menu. ' +
      'Expand the map to zoom, rotate or jump to the Portal. Tap outside a panel to dismiss it. Repeat selects your last build without spending gold. ' +
      'Tap the speed number to cycle speeds. Pinch to zoom and hold a creature to slap. ' +
      'Focus mode hides the map and tips. Tap the same button to restore them.</div><div class="help-grid">';
    for (const sec of CONTROLS) {
      html += `<div class="help-sec"><h3>${esc(sec.title)}</h3>`;
      for (const [k, v] of sec.rows) html += `<div class="help-row"><kbd>${esc(k)}</kbd><span>${esc(v)}</span></div>`;
      html += '</div>';
    }
    html += '</div><div class="help-sec"><h3>Spells</h3><div class="help-keys">';
    html += `<span><kbd>Q</kbd>${esc(WORKER_SPELL.name)}</span>`;
    for (const s of SPELLS) html += `<span><kbd>${esc(s.key)}</kbd>${esc(s.name)}</span>`;
    html += '</div></div><div class="help-sec"><h3>Rituals</h3>Open Spells → Rituals. Use Inspect to read effects before spending mana.</div><div class="help-sec"><h3>Rooms &amp; defences</h3><div class="help-keys">';
    for (const t of BUILD_TOOLS) if (t.key) html += `<span><kbd>${esc(t.key)}</kbd>${esc(t.name)}</span>`;
    html += '</div></div>';
    body.innerHTML = html;
  }

  /* -------------------------------------------------------------- wiring */

  private bindChrome(): void {
    const groups = byId('room-groups')!;
    groups.onclick = e => {
      const button = (e.target as HTMLElement).closest('button');
      if (!button) return;
      if (button.id === 'rooms-wages') this.onReserve?.();
      else {
        const enable = button.getAttribute('aria-pressed') !== 'true';
        groups.querySelectorAll('[data-group]').forEach(b => b.setAttribute('aria-pressed',String(b===button && enable)));
        byId('room-list')!.scrollTop = 0;
      }
      this.onRosterOpen?.();
    };
    for (const id of ['rooms-ready','rooms-blocked','rooms-largest']) {
      const button = byId(id)!;
      button.onclick = () => {
        button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
        if (id !== 'rooms-largest')
          byId(id === 'rooms-ready' ? 'rooms-blocked' : 'rooms-ready')!.setAttribute('aria-pressed','false');
        this.onRosterOpen?.();
        byId('room-list')!.scrollTop = 0;
      };
    }
    byId('room-list')!.onclick = e => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-room-id]');
      if (row) this.onRoomSelect?.(Number(row.dataset.roomId));
    };
    const modes = ['skill-primary','skill-tactics','skill-smart'];
    const refreshSkills = () => {
      this.onRosterOpen?.();
      if (this.rosterList) this.rosterList.scrollTop = 0;
    };
    byId('skill-role')!.onchange = refreshSkills;
    for (const id of modes) {
      byId(id)!.onclick = () => {
        for (const key of modes) byId(key)!.setAttribute('aria-pressed',String(id === key));
        refreshSkills();
      };
    }
    for (const id of ['skill-ready','skill-soon','skill-charging']) {
      const button = byId(id)!;
      button.onclick = () => {
        button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
        if (id !== 'skill-soon') {
          byId(id === 'skill-ready' ? 'skill-charging' : 'skill-ready')!.setAttribute('aria-pressed','false');
        }
        this.onRosterOpen?.();
        if (this.rosterList) this.rosterList.scrollTop = 0;
      };
    }
    byId('roster-order')?.addEventListener('click', e => {
      const choice = (e.target as HTMLElement).closest<HTMLElement>('[data-order]');
      if (!choice) return;
      this.rosterOrder = choice.dataset.order || 'normal';
      byId('roster-order')?.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === choice)));
      this.onRosterOpen?.();
      if (this.rosterList) this.rosterList.scrollTop = 0;
    });
    byId('roster-filters')?.addEventListener('click', e => {
      const choice = (e.target as HTMLElement).closest<HTMLElement>('[data-filter]');
      if (!choice) return;
      this.rosterFilter = choice.dataset.filter || 'all';
      this.onRosterOpen?.();
      if (this.rosterList) this.rosterList.scrollTop = 0;
    });
    const hud = byId('hud');
    hud?.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const tool = t.closest<HTMLElement>('.tool[data-tool]');
      if (tool) {
        const id = tool.dataset.tool as ToolMode;
        // Clicking the tool you already hold puts it down again.
        const next: ToolMode = id === this.activeTool && id !== 'select' ? 'select' : id;
        this.setActiveTool(next);
        this.onToolChange?.(next);
        if (this.openSheet && (this.touchScreen.matches || (ROOM_TOOL_IDS.has(id) && this.openSheet === 'build'))) {
          this.closeSheet(this.openSheet);
        }
        if (this.touchScreen.matches) this.foldMission();
        return;
      }
      const spell = t.closest<HTMLElement>('.spell[data-spell]');
      if (spell) {
        const id = spell.dataset.spell as SpellId;
        if (this.isSpellbookOpen() && this.bookOption('read') && id !== 'createWorker') {
          this.inspectedSpell = id;
          this.refreshBook();
          return;
        }
        this.castFromBook(id);
        return;
      }
      const toggle = t.closest<HTMLElement>('[data-sheet]');
      if (toggle) {
        this.toggleSheet(toggle.dataset.sheet as SheetId);
        return;
      }
      const close = t.closest<HTMLElement>('.sheet-close');
      if (close) {
        this.closeSheet(close.dataset.close as SheetId);
        return;
      }
      const tab = t.closest<HTMLElement>('.tab[data-tab]');
      if (tab) {
        this.setRosterTab(tab.dataset.tab === 'portal' ? 'portal' : tab.dataset.tab === 'rooms' ? 'rooms' : 'roster');
        return;
      }
      const row = t.closest<HTMLElement>('.roster-row');
      if (row) {
        this.onRosterSelect?.(Number(row.dataset.id));
        this.closeSheet('roster');
        return;
      }
      const act = t.closest<HTMLElement>('[data-insp]');
      if (act && !(act as HTMLButtonElement).disabled) {
        this.onInspectorAction?.(act.dataset.insp || '');
        return;
      }
      const alert = t.closest<HTMLElement>('.alert');
      if (alert) {
        if (alert.dataset.x && alert.dataset.y) this.onAlertClick?.(Number(alert.dataset.x), Number(alert.dataset.y));
        alert.remove();
      }
    });

    byId('insp-close')?.addEventListener('click', () => {
      this.hideInspector();
      this.onInspectorClose?.();
    });
    byId('overlay-btn')?.addEventListener('click', () => {
      this.hideOverlay();
      this.onOverlayContinue?.();
    });
    byId('overlay-btn-secondary')?.addEventListener('click', () => {
      this.hideOverlay();
      this.onNewGame?.();
    });
    byId('btn-new-game')?.addEventListener('click', () => {
      this.closeModal();
      this.onNewGame?.();
    });
    byId('mentor-dismiss')?.addEventListener('click', () => this.dismissMentor());
    byId('btn-mute')?.addEventListener('click', () => this.onToggleMute?.());
    const details = byId('insp-details')!;
    details.onclick = () => {
      const expanded = details.getAttribute('aria-expanded') !== 'true';
      details.setAttribute('aria-expanded', String(expanded));
      this.inspectorEl.scrollTop = 0;
    };
    byId('menu-sound')!.onclick = () => this.onToggleMute?.();
    byId('menu-log')!.onclick = () => this.setModal('log');
    byId('btn-pause')!.onclick = () => this.onPause?.();
    byId('btn-rate')!.onclick = () => this.onSpeed?.(this.speed === 1 ? 2 : this.speed === 2 ? 3 : 1);
    byId('cancel-aim')!.onclick = () => this.onCancelAim?.();
    const side = byId('menu-pad')!;
    const setPadSide = (right: boolean) => {
      this.pad.reset();
      document.body.classList.toggle('pad-right', right);
      side.textContent = right ? 'Pad on right' : 'Pad on left';
      side.setAttribute('aria-pressed', String(right));
      side.setAttribute('aria-label', right ? 'Move pad to left' : 'Move pad to right');
    };
    let right = false;
    try { right = localStorage.getItem('underkeep-pad') === 'right'; } catch { /* optional */ }
    setPadSide(right);
    side.onclick = () => {
      right = !right;
      setPadSide(right);
      try { localStorage.setItem('underkeep-pad', right ? 'right' : 'left'); } catch { /* session only */ }
    };
    byId('btn-menu')?.addEventListener('click', () => this.toggleMenu());
    byId('btn-help')?.addEventListener('click', () => this.toggleHelp());
    byId('btn-log')?.addEventListener('click', () => this.toggleLog());
    const save = byId('menu-save');
    save?.addEventListener('click', () => {
      save.textContent = this.onSave?.() ? 'Saved on this device' : 'Save failed · Retry';
    });
    const home = byId('menu-home');
    home?.addEventListener('click', () => {
      if (this.onSave?.()) location.assign('./');
      else home.textContent = 'Save failed · Retry before leaving';
    });
    byId('menu-resume')?.addEventListener('click', () => this.closeModal());
    byId('menu-help')?.addEventListener('click', () => this.setModal('help'));
    byId('help-close')?.addEventListener('click', () => this.closeModal());
    byId('log-close')?.addEventListener('click', () => this.closeModal());
    byId('btn-studio')?.addEventListener('click', () => this.closeModal());
    byId('menu-fullscreen')?.addEventListener('click', () => {
      try {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen();
      } catch {
        /* fullscreen is optional */
      }
      this.closeModal();
    });
    document.querySelectorAll<HTMLElement>('#menu-quality button').forEach((b) => {
      b.addEventListener('click', () => {
        const q = b.dataset.q as QualityId;
        this.setQuality(q);
        this.onQuality?.(q);
      });
    });
    // Click the dim backdrop to close a modal.
    for (const id of ['menu', 'help', 'log']) {
      byId(id)?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget) this.closeModal();
      });
    }
    document.querySelectorAll<HTMLElement>('#speed-bar button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = Number(btn.dataset.speed);
        if (s === 0 || s === 1 || s === 2 || s === 3) this.onSpeed?.(s);
      });
    });
    this.waveEl?.addEventListener('click', () => this.onRaidFocus?.());
    this.paydayChip?.addEventListener('click', () => this.onReserve?.());
    byId('stat-workers')?.addEventListener('click', () => this.onCycle?.('workers'));
    byId('stat-creatures')?.addEventListener('click', () => this.onCycle?.('minions'));
    byId('stat-heart')?.addEventListener('click', () => this.onCamera?.('home'));
    byId('mission-head')?.addEventListener('click', () => {
      const m = byId('mission');
      if (!m) return;
      const collapsed = m.classList.toggle('collapsed');
      if (!collapsed) this.pad.reset();
      byId('mission-head')?.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    });
    byId('cancel-placement')!.onclick = () => {
      this.setActiveTool('select');
      this.onToolChange?.('select');
    };
    byId('repeat-build')!.onclick = () => {
      const id = this.lastBuild;
      if (!id || this.activeTool !== 'select' || this.isModalOpen() || this.openSheet) return;
      this.setActiveTool(id);
      this.onToolChange?.(id);
    };
    byId('field-backdrop')!.onclick = () => {
      if (!this.closePanels()) this.foldMission();
    };
    const cam: Array<[string, CameraAction]> = [
      ['mm-gate','gate'], ['mm-portal','portal'],
      ['mm-home', 'home'], ['mm-rot-l', 'rotL'], ['mm-rot-r', 'rotR'], ['mm-zoom-in', 'zoomIn'], ['mm-zoom-out', 'zoomOut'],
    ];
    for (const [id, action] of cam) byId(id)?.addEventListener('click', () => {
      if (action === 'home' || action === 'portal' || action === 'gate') this.expandMap(false);
      this.onCamera?.(action);
    });
    hud?.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private foldMission(): void {
    byId('mission')!.classList.add('collapsed');
    byId('mission-head')!.setAttribute('aria-expanded','false');
  }

  private expandMap(open: boolean): void {
    if (open === document.body.classList.contains('map-open')) return;
    this.pad.reset();
    this.mapPointer = null;
    const btn = byId('mm-expand')!;
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close map' : 'Expand map');
    btn.innerHTML = icon(open ? 'close' : 'quiet');
    document.body.classList.toggle('map-open', open);
  }

  openDefenses(): void {
    this.showSheet('build');
    byId('build-groups')!.querySelector<HTMLButtonElement>('[data-group-filter=defence]')!.click();
  }

  resetFieldControls(): void {
    this.lastBuild = null;
    byId('repeat-build')!.hidden = true;
    this.expandMap(false);
  }

  private bindMinimap(): void {
    byId('mm-expand')!.onclick = () => this.expandMap(!document.body.classList.contains('map-open'));
    this.touchScreen.addEventListener('change', () => this.expandMap(false));
    const canvas = this.minimap;
    if (!canvas) return;
    const at = (e: PointerEvent) => {
      const layout = this.mapLayout;
      if (!layout) return;
      const rect = canvas.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
      const py = ((e.clientY - rect.top) / rect.height) * canvas.height;
      const x = Math.floor((px - layout.ox) / layout.cell);
      const y = Math.floor((py - layout.oy) / layout.cell);
      if (x < 0 || y < 0 || x >= layout.gw || y >= layout.gh) return;
      this.onMinimap?.(x, y);
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.mapPointer !== null) return;
      this.mapPointer = e.pointerId;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      at(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.mapPointer === e.pointerId) at(e);
    });
    const end = (e: PointerEvent) => {
      if (this.mapPointer !== e.pointerId) return;
      this.mapPointer = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
    window.addEventListener('blur', () => { this.mapPointer = null; });
  }

  /* ------------------------------------------------------------ tooltips */

  private bindTips(): void {
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
      if (el === this.tipTarget) return;
      this.tipTarget = el;
      this.renderTip();
    });
    document.addEventListener('pointerdown', () => {
      this.tipTarget = null;
      this.renderTip();
    });
  }

  private tipFor(key: string): TipContent | null {
    const s = this.stats;
    if (key.startsWith('tool:')) {
      const id = key.slice(5) as ToolMode;
      const d = toolDef(id);
      if (!d) return null;
      const price = this.buildState.prices[id] ?? d.cost;
      const kit = id === 'door' ? this.buildState.kits.door : id === 'sentry' ? this.buildState.kits.sentry : id === 'spike' ? this.buildState.kits.spike : 0;
      let cost = price != null ? `${price} gold${d.per ? ` per ${d.per}` : ''}` : undefined;
      if (kit > 0) cost = `${kit} kit${kit === 1 ? '' : 's'} first, then ${price}g each`;
      const short = price != null && kit <= 0 && this.buildState.gold < price;
      return {
        title: d.name,
        key: d.key,
        body: d.desc,
        tip: d.area ? `${d.tip ? d.tip + ' ' : ''}Drag to lay out several tiles at once.` : d.tip,
        cost,
        warn: short ? `You have ${Math.floor(this.buildState.gold)} gold.` : undefined,
      };
    }
    if (key.startsWith('spell:')) {
      const id = key.slice(6) as SpellId;
      const d = spellDef(id);
      if (!d) return null;
      const st = this.spellStates.get(id);
      const unit = id === 'createWorker' ? 'gold' : 'mana';
      const costN = id === 'createWorker' ? s.workerCost : st?.cost;
      let warn: string | undefined;
      if (st?.locked) warn = st.locked;
      else if (st?.cooldownText) warn = st.cooldownText;
      else if (st && !st.affordable) warn = st.missing ? `Need ${st.missing} more ${unit}.` : `Not enough ${unit}.`;
      return {
        title: d.name,
        key: d.key,
        body: d.desc,
        tip: d.targeted && st?.cost === 0 ? 'Tap again to ' + (st.hint === 'Release' ? 'leave possession.' : 'cancel targeting.') : d.targeted ? `${d.tip ? d.tip + ' ' : ''}Click the spell, then click the map. Right-click cancels.` : d.tip,
        cost: costN != null ? `${costN} ${unit}` : undefined,
        warn,
      };
    }
    switch (key) {
      case 'gold':
        return {
          title: 'Gold',
          body: `${Math.floor(s.gold)} of ${Math.floor(s.goldCap)} stored.`,
          tip: 'Dig gold seams and Scrabblers will haul it home. Each Treasury tile holds 200 more.',
          warn: s.gold >= s.goldCap ? 'The vault is full — build more Treasury.' : undefined,
        };
      case 'mana':
        return {
          title: 'Mana',
          body: `${Math.floor(s.mana)} of ${Math.floor(s.maxMana)}.`,
          tip: 'Regenerates on its own. Claimed land and Temples raise the ceiling.',
        };
      case 'heart':
        return {
          title: 'Dungeon Heart',
          key: 'Home',
          body: `${Math.ceil(s.heartHp)} of ${Math.ceil(s.heartMax)} health.`,
          tip: 'If the Heart is destroyed, the Underkeep falls. Click to look at it.',
        };
      case 'payday':
        return {
          title: 'Payday',
          body: s.paydayDue > 0 ? `${s.paydayDue} gold due in ${Math.ceil(s.paydayIn)}s.` : `Next payday in ${Math.ceil(s.paydayIn)}s. Nobody is owed yet.`,
          tip: this.reserveWages ? 'Wages protected from training and wagers. Tap to release.' :
            'Tap to protect wages from training and wagers. You can still spend gold directly.',
          warn: s.paydayDue > s.gold ? 'You cannot cover the next payday.' : undefined,
        };
      case 'workers':
        return { title: 'Scrabblers', body: `${s.workers} at work.`, tip: 'Click to jump to the next one.' };
      case 'minions':
        return {
          title: 'Minions',
          body: s.portalCap > 0 ? `${s.minions} of the ${s.portalCap} the Portal will hold.` : `${s.minions}. Claim the Portal to attract more.`,
          tip: 'Click to jump to the next one. Open Roster to see who else would come.',
        };
      case 'speed0':
        return { title: 'Pause', key: 'Space', body: 'Freeze the dungeon. You can still tag tiles and look around.' };
      case 'speed1':
        return { title: 'Normal speed', key: '−', body: 'Run the clock at its normal pace.' };
      case 'speed2':
        return { title: 'Double speed', key: '=', body: 'Twice as fast.' };
      case 'speed3':
        return { title: 'Triple speed', body: 'For when the digging drags.' };
      case 'log':
        return { title: 'Message log', body: 'Everything the Mentor has told you.' };
      case 'help':
        return { title: 'Controls', key: 'F1', body: 'Every key and click.' };
      case 'mute':
        return { title: this.muted ? 'Sound is off' : 'Sound is on', body: 'Click to toggle.' };
      case 'focus':
        return { title: 'Focus mode', key: 'F2', body: 'Hide or restore the minimap, mission, mentor and spell shortcuts. Raid warnings stay visible.' };
      case 'menu':
        return { title: 'Menu', key: 'Esc', body: 'Pause, graphics, new game.' };
      case 'mmHome':
        return { title: 'Centre on the Heart', key: 'Home' };
      case 'mmRotL':
        return { title: 'Rotate left', key: ',' };
      case 'mmRotR':
        return { title: 'Rotate right', key: '.' };
      case 'mmZoomIn':
        return { title: 'Zoom in', key: 'Wheel' };
      case 'mmZoomOut':
        return { title: 'Zoom out', key: 'Wheel' };
      case 'sheet:build':
        return { title: 'Build', key: 'Tab', body: 'Rooms, doors, traps and bridges.' };
      case 'sheet:spells':
        return { title: 'Spells', body: 'Spend mana on the Keeper\'s magic.' };
      case 'sheet:roster':
        return { title: 'Roster', key: 'L', body: 'Everyone in your service, and who else the Portal could bring.' };
      default:
        return null;
    }
  }

  private renderTip(): void {
    const tip = this.tipEl;
    if (!tip) return;
    const el = this.tipTarget;
    const content = el && el.isConnected ? this.tipFor(el.dataset.tip || '') : null;
    if (!el || !content) {
      if (!tip.hidden) tip.hidden = true;
      return;
    }
    const html =
      `<div class="tip-head"><b>${esc(content.title)}</b>${content.key ? `<kbd>${esc(content.key)}</kbd>` : ''}</div>` +
      (content.body ? `<p>${esc(content.body)}</p>` : '') +
      (content.tip ? `<p class="tip-sub">${esc(content.tip)}</p>` : '') +
      (content.cost ? `<p class="tip-cost">${esc(content.cost)}</p>` : '') +
      (content.warn ? `<p class="tip-warn">${esc(content.warn)}</p>` : '');
    if (tip.dataset.html !== html) {
      tip.dataset.html = html;
      tip.innerHTML = html;
    }
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let x = r.left + r.width / 2 - tw / 2;
    x = Math.max(8, Math.min(vw - tw - 8, x));
    let y = r.top - th - 10;
    if (y < 8) y = Math.min(vh - th - 8, r.bottom + 10);
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  /* -------------------------------------------------------------- sheets */

  private sheetEl(which: SheetId): HTMLElement | null {
    return byId(which === 'build' ? 'build-sheet' : which === 'spells' ? 'spells-sheet' : 'roster-sheet');
  }

  toggleSheet(which: SheetId): void {
    if (this.openSheet === which) this.closeSheet(which);
    else this.showSheet(which);
  }

  showSheet(which: SheetId): void {
    this.expandMap(false);
    if (this.touchScreen.matches) this.foldMission();
    this.pad.reset();
    for (const id of ['build', 'spells', 'roster'] as SheetId[]) {
      const el = this.sheetEl(id);
      const on = id === which;
      if (el) el.hidden = !on;
      const btn = byId(`btn-${id}`);
      btn?.classList.toggle('open', on);
      btn?.setAttribute('aria-expanded', on ? 'true' : 'false');
    }
    if (which === 'build') this.toggleWatch(false);
    this.openSheet = which;
    document.body.classList.add('sheet-open');
    if (which === 'roster') this.onRosterOpen?.();
    if (which === 'spells') this.onSpellOpen?.();
  }

  closeSheet(which: SheetId): void {
    const el = this.sheetEl(which);
    if (el) el.hidden = true;
    const btn = byId(`btn-${which}`);
    btn?.classList.remove('open');
    btn?.setAttribute('aria-expanded', 'false');
    if (this.openSheet === which) {
      this.openSheet = null;
      document.body.classList.remove('sheet-open');
    }
  }

  /** Close whatever panel is open. Returns true if something was closed. */
  closePanels(): boolean {
    if (this.openModal) {
      this.closeModal();
      return true;
    }
    if (document.body.classList.contains('map-open')) {
      this.expandMap(false);
      return true;
    }
    if (this.openSheet) {
      this.closeSheet(this.openSheet);
      return true;
    }
    return false;
  }

  returnToRooms(id: number): void {
    this.showSheet('roster');
    this.setRosterTab('rooms');
    const row = byId('room-list')!.querySelector<HTMLElement>(`[data-room-id="${id}"]`);
    row?.focus({preventScroll:true});
    row?.scrollIntoView({block:'nearest'});
  }

  openSkills(id: number): void {
    this.rosterFilter = 'skills';
    this.showSheet('roster');
    this.setRosterTab('roster');
    const row = this.rosterList?.querySelector<HTMLElement>('[data-id="' + id + '"]');
    (row ?? byId('skill-primary'))?.focus({preventScroll:true});
    row?.scrollIntoView({block:'nearest'});
  }

  openRoster(): void {
    this.showSheet('roster');
  }

  toggleRoster(): void {
    this.toggleSheet('roster');
  }

  toggleBuild(): void {
    this.toggleSheet('build');
  }

  isRosterOpen(): boolean {
    return this.openSheet === 'roster';
  }

  isRoomDirectoryOpen(): boolean {
    return this.isRosterOpen() && !byId('room-directory')!.hidden;
  }

  updateRooms(all: RoomRow[], stock: {food:number; cap:number; mana:number; gold:number; kits:number; due:number; reserve:boolean; short:number}): void {
    const list = byId('room-list')!;
    const wages = byId('rooms-wages')!;
    wages.setAttribute('aria-pressed',String(stock.reserve));
    wages.classList.toggle('short',stock.short>0);
    setText(wages,stock.short ? (stock.reserve ? 'Held · ' : 'Off · ') + stock.short + 'g short' :
      (stock.reserve ? 'Wages held ' : 'Reserve ') + stock.due + 'g');
    wages.setAttribute('aria-label',`Reserve payroll of ${stock.due} gold, ${stock.reserve?'on':'off'}. Short by ${stock.short} gold.`);
    const values = [stock.food + '/' + stock.cap,stock.mana,stock.gold,stock.kits];
    byId('room-stock')!.querySelectorAll('b').forEach((el,i) => setText(el,String(values[i])));
    const actions = (r: RoomRow) => [r.order,r.support].filter((a): a is InspectorAction => !!a);
    const ready = (r: RoomRow) => actions(r).some(a => !a.disabled);
    const only = byId('rooms-ready')!.getAttribute('aria-pressed') === 'true';
    const blocked = byId('rooms-blocked')!.getAttribute('aria-pressed') === 'true';
    const group = byId('room-groups')!.querySelector<HTMLElement>('[data-group][aria-pressed=true]')?.dataset.group;
    const scope = group ? all.filter(r => r.group === group) : all;
    const rows = only ? scope.filter(ready) : blocked ? scope.filter(r => actions(r).some(a => a.disabled)) : scope;
    if (byId('rooms-largest')!.getAttribute('aria-pressed') === 'true')
      rows.sort((a,b) => b.tiles-a.tiles || a.id-b.id);
    const orders: InspectorAction[] = [];
    for (const room of scope) orders.push(...actions(room));
    setText(byId('room-count'), `${orders.filter(a=>!a.disabled).length}/${orders.length} orders ready`);
    if (!rows.length) {
      list.innerHTML = '<div class="roster-empty">' + (group && !scope.length ? 'No rooms in this group. Tap the group again to see all rooms.' :
        only ? 'No orders ready. Tap Ready to see every room.' :
        blocked ? 'No blocked orders. Tap Blocked to see every room.' :
        'Build your first room on claimed ground.') + '</div>';
      return;
    }
    // Keep the same button under a finger as meters or costs change.
    if (list.dataset.ids !== rows.map(r=>r.id).join(',') || !list.querySelector('button')) {
      list.dataset.ids = rows.map(r=>r.id).join(',');
      list.innerHTML = rows.map(r =>
        `<button type="button" class="room-entry" data-room-id="${r.id}">` +
        `<span class="rm-icon">${icon(r.icon)}</span><span class="rm-body"><b>${esc(r.name)}</b> <small></small>` +
        '<span class="rm-detail"></span><span class="rm-track" aria-hidden="true"><i></i></span></span>' +
        '<span class="rm-order"><span></span><span></span></span><span class="rm-arrow" aria-hidden="true">›</span></button>'
      ).join('');
    }
    rows.forEach((r,i) => {
      const b = list.children[i] as HTMLElement;
      b.classList.toggle('ready', ready(r));
      setText(b.querySelector('small'), r.tiles + (r.tiles===1 ? ' tile' : ' tiles'));
      setText(b.querySelector('.rm-detail'), r.detail);
      const quotes = actions(r);
      b.querySelectorAll<HTMLElement>('.rm-order span').forEach((el,j) => {
        const a = quotes[j];
        el.hidden = !a && j > 0;
        el.className = !a ? '' : a.disabled ? 'blocked' : 'available';
        setText(el, !a ? 'Inspect' : (a.disabled ? '– ' : '✓ ') + a.label);
      });
      b.querySelector<HTMLElement>('.rm-track')!.hidden = r.fill === undefined;
      b.querySelector<HTMLElement>('i')!.style.width = 100*Math.min(1,Math.max(0,r.fill ?? 0)) + '%';
      b.setAttribute('aria-label', `Find ${r.name}, ${r.tiles} tiles, ${r.detail}. ${quotes.map(a => (a.disabled ? 'Blocked ' : 'Ready ') + a.label).join('. ')}`);
    });
  }

  private setRosterTab(tab: 'roster' | 'portal' | 'rooms'): void {
    document.querySelectorAll<HTMLElement>('#roster-sheet .tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    });
    byId('skill-options')!.hidden = tab !== 'roster' || this.rosterFilter !== 'skills';
    byId('roster-order')?.toggleAttribute('hidden', tab !== 'roster');
    byId('roster-filters')?.toggleAttribute('hidden', tab !== 'roster');
    if (this.rosterList) this.rosterList.hidden = tab !== 'roster';
    if (this.attractList) this.attractList.hidden = tab !== 'portal';
    byId('room-directory')!.hidden = tab !== 'rooms';
    this.onRosterOpen?.();
  }

  /* -------------------------------------------------------------- modals */

  private setModal(which: 'menu' | 'help' | 'log' | null): void {
    const was = this.isModalOpen();
    this.openModal = which;
    for (const id of ['menu', 'help', 'log']) byId(id)?.classList.toggle('hidden', id !== which);
    if (which === 'log') this.renderLog();
    const now = this.isModalOpen();
    if (was !== now) this.onModalChange?.(now);
  }

  closeModal(): void {
    this.setModal(null);
  }

  toggleMenu(): void {
    const save = byId('menu-save');
    if (save) save.textContent = 'Save dungeon';
    const home = byId('menu-home');
    if (home) home.textContent = 'Save & return home';
    this.setModal(this.openModal === 'menu' ? null : 'menu');
  }

  toggleHelp(): void {
    this.setModal(this.openModal === 'help' ? null : 'help');
  }

  toggleLog(): void {
    this.setModal(this.openModal === 'log' ? null : 'log');
  }

  /** True while a menu, the help sheet, the log or the briefing/end card covers the map. */
  isModalOpen(): boolean {
    return this.openModal !== null || this.isOverlayOpen();
  }

  isOverlayOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  setQuality(q: QualityId): void {
    document.querySelectorAll<HTMLElement>('#menu-quality button').forEach((b) => {
      b.classList.toggle('active', b.dataset.q === q);
    });
  }

  private renderLog(): void {
    const body = byId('log-body');
    if (!body) return;
    if (!this.log.length) {
      body.innerHTML = '<p class="log-empty">Nothing yet. The dark is patient.</p>';
      return;
    }
    body.innerHTML = this.log
      .slice()
      .reverse()
      .map((l) => `<p>${esc(l)}</p>`)
      .join('');
  }

  /* --------------------------------------------------------------- state */

  setSpeed(speed: Speed): void {
    this.speed = speed;
    const pause = byId('btn-pause')!;
    pause.innerHTML = icon(speed ? 'pause' : 'play');
    pause.setAttribute('aria-label', speed ? 'Pause' : 'Resume');
    const rate = byId('btn-rate') as HTMLButtonElement;
    rate.textContent = speed ? speed + '×' : '0×';
    rate.disabled = !speed;
    rate.setAttribute('aria-label', speed ? 'Change speed from ' + speed + '× to ' + (speed % 3 + 1) + '×' : 'Paused');
    document.querySelectorAll<HTMLElement>('#speed-bar button').forEach((btn) => {
      const active = Number(btn.dataset.speed) === speed;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed',String(active));
    });
    document.body.classList.toggle('paused', speed === 0);
  }

  getSpeed(): Speed {
    return this.speed;
  }

  setWaveLine(text: string, mode: 'calm' | 'soon' | 'fight' | 'paused', compact = text): void {
    setText(this.waveText, text);
    setText(this.waveShort, compact);
    if (this.waveEl && this.waveEl.getAttribute('aria-label') !== text) {
      this.waveEl.setAttribute('aria-label',text);
      this.waveEl.title = text + ' · Scout the gate or cycle raiders';
    }
    if (this.waveEl && this.waveMode !== mode) {
      this.waveMode = mode;
      this.waveEl.dataset.mode = mode;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    setText(byId('menu-sound'), muted ? 'Enable sound' : 'Mute sound');
    const btn = byId('btn-mute');
    if (!btn) return;
    btn.innerHTML = icon(muted ? 'soundOff' : 'soundOn');
    btn.classList.toggle('off', muted);
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  setManaBudget(mana: number, discount: boolean): void {
    this.bookMana = mana;
    setText(byId('mana-budget'), mana + ' mana' + (discount ? ' · 20% off' : ''));
  }

  setAimAction(spell: SpellId | null, possessed: boolean): void {
    const btn = byId('cancel-aim')!;
    const label = possessed ? 'Release' : spell ? 'Cancel ' + spellDef(spell)?.name : '';
    const hidden = !label;
    if (btn.hidden !== hidden) btn.hidden = hidden;
    if (label) setText(btn.querySelector('span'), label);
  }

  setSpellArmed(spell: SpellId, armed: boolean): void {
    for (const b of this.spellEls.get(spell) ?? []) b.classList.toggle('armed', armed);
  }

  setSpellAffordable(spell: SpellId, ok: boolean): void {
    for (const b of this.spellEls.get(spell) ?? []) {
      if (b.classList.contains('short') === ok) b.classList.toggle('short', !ok);
    }
  }

  /** Price, lock and cooldown for one spell button. */
  setSpellState(spell: SpellId, st: SpellState): void {
    const prev = this.spellStates.get(spell);
    this.spellStates.set(spell, st);
    const cd = Math.max(0, Math.min(1, st.cooldown ?? 0));
    const step = (v: number | undefined) => Math.round(Math.max(0, Math.min(1, v ?? 0)) * 60);
    if (
      prev &&
      prev.cost === st.cost && prev.hint === st.hint && prev.missing === st.missing &&
      prev.cooldownText === st.cooldownText &&
      prev.affordable === st.affordable &&
      (prev.locked ?? null) === (st.locked ?? null) &&
      step(prev.cooldown) === step(cd)
    ) {
      return;
    }
    for (const b of this.spellEls.get(spell) ?? []) {
      b.classList.toggle('short', !st.affordable);
      b.classList.toggle('locked', !!st.locked);
      b.classList.toggle('cooling', cd > 0);
      b.style.setProperty('--cd', `${(cd * 360).toFixed(0)}deg`);
      setText(b.querySelector<HTMLElement>('[data-spell-cost]'), String(st.cost));
      if (spell !== 'createWorker') {
        const hint = st.cooldownText || (st.locked ? st.hint : !st.affordable ? 'Need ' + st.missing + ' more' : st.hint) || 'Pick target';
        setText(b.querySelector<HTMLElement>('.spell-hint'), hint);
        b.setAttribute('aria-label', spellDef(spell)?.name + ', ' + st.cost + ' mana, ' + hint);
      }
    }
    if (spell === 'createWorker') this.setWorkerCost(st.cost);
  }

  /** Gold on hand, live prices and kit stock — greys out what cannot be afforded. */
  setBuildState(st: BuildState): void {
    this.buildState = st;
    const key = `${this.estimateCount}|${this.cheapestFirst}|${Math.floor(st.gold)}|${st.wages}|${JSON.stringify(st.prices)}|${st.kits.door},${st.kits.sentry},${st.kits.spike}`;
    if (key === this.buildKey) return;
    this.buildKey = key;
    this.updateRepeat();
    const budget = Math.floor(st.gold) - st.wages;
    const count = this.estimateCount;
    setText(byId('estimate-qty'), `Price ×${count}`);
    (byId('estimate-less') as HTMLButtonElement).disabled = count === 1;
    (byId('estimate-more') as HTMLButtonElement).disabled = count === 9;
    byId('estimate-sort')!.setAttribute('aria-pressed', String(this.cheapestFirst));
    setText(byId('build-budget'), `Payday ${st.wages}g · ${budget < 0 ? -budget + 'g short' : budget + 'g left after wages'}`);
    byId('build-budget')?.classList.toggle('deficit', budget < 0);
    for (const t of BUILD_TOOLS) {
      const price = st.prices[t.id] ?? t.cost ?? 0;
      const kit = t.id === 'door' ? st.kits.door : t.id === 'sentry' ? st.kits.sentry : t.id === 'spike' ? st.kits.spike : 0;
      const short = kit <= 0 && st.gold < price;
      document.querySelectorAll<HTMLElement>(`.card[data-tool="${t.id}"]`).forEach((card) => {
        card.classList.toggle('short', short);
        // Only one rally flag can stand. Other cards quote a run at the current unit price.
        const units = t.id === 'rally' ? 1 : count;
        const used = Math.min(kit, units);
        const cost = price * (units - used);
        const balance = budget - cost;
        const detail = card.querySelector<HTMLElement>('.estimate-line')!;
        const plan = used === units ? `${used} kit${used === 1 ? '' : 's'}` : used ? `${used} kit${used === 1 ? '' : 's'} + ${units-used} × ${price}g`
          : t.id === 'rally' ? 'One flag' : `${units} × ${price}g`;
        const outcome = cost === 0 ? 'Free' : cost > Math.floor(st.gold) ? `Need ${cost - Math.floor(st.gold)}g`
          : balance < 0 ? `Pay short ${-balance}g` : `${balance}g left`;
        setText(detail, plan + ' · ' + outcome);
        card.classList.toggle('risk', balance < 0 && cost > 0);
        card.dataset.safe = String(cost === 0 || balance >= 0);
        card.style.order = this.cheapestFirst ? String(cost) : '';
        card.setAttribute('aria-label', `${t.name}. Estimate for ${units}, ${cost} gold. ${plan}. ${outcome}. Estimate only.`);
        const p = card.querySelector<HTMLElement>('[data-price]');
        if (p) {
          setText(p, String(cost));
          p.classList.toggle('free', cost === 0);
        }
      });
    }
    this.filterBuild();
    const total = st.kits.door + st.kits.sentry + st.kits.spike;
    setText(
      byId('build-kits'),
      total > 0 ? `Workshop kits — ${st.kits.door} door · ${st.kits.sentry} sentry · ${st.kits.spike} spike` : ''
    );
  }

  setKits(doorKits: number, sentryKits: number, spikeKits = 0): void {
    const k = this.buildState.kits;
    if (k.door === doorKits && k.sentry === sentryKits && k.spike === spikeKits) return;
    this.setBuildState({ ...this.buildState, kits: { door: doorKits, sentry: sentryKits, spike: spikeKits } });
  }

  setWorkerCost(cost: number): void {
    this.stats.workerCost = cost;
    setText(byId('worker-cost'), String(cost));
  }

  private updateRepeat(): void {
    const btn = byId('repeat-build')!;
    const id = this.lastBuild;
    btn.hidden = !id || this.activeTool !== 'select';
    if (!id || btn.hidden) return;
    const item = toolDef(id)!;
    const st = this.buildState;
    const kit = (id === 'sentry' || id === 'door' || id === 'spike') && st.kits[id] > 0;
    const price = st.prices[id] ?? item.cost ?? 0;
    if (btn.dataset.last !== id) {
      btn.dataset.last = id;
      btn.firstElementChild!.innerHTML = icon(item.icon);
      setText(btn.querySelector('.repeat-label'), 'Repeat ' + item.name);
    }
    setText(btn.querySelector('b'), kit ? 'Kit' : price + 'g');
    btn.classList.toggle('short', !kit && st.gold < price);
  }

  setActiveTool(tool: ToolMode): void {
    this.activeTool = tool;
    if (ROOM_TOOL_IDS.has(tool)) this.lastBuild = tool;
    this.updateRepeat();
    for (const b of this.toolEls) {
      b.classList.toggle('active', b.dataset.tool === tool);
      b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    }
    const cancel = byId('cancel-placement')!;
    cancel.hidden = !ROOM_TOOL_IDS.has(tool);
    if (!cancel.hidden) {
      const label = toolDef(tool)?.name ?? tool;
      setText(cancel.querySelector('span'), label);
      cancel.setAttribute('aria-label', 'Cancel ' + label + ' placement');
    }
    byId('btn-build')?.classList.toggle('active', ROOM_TOOL_IDS.has(tool));
    document.body.dataset.tool = tool;
  }

  updateStats(gold: number, mana: number, maxMana: number, workers: number, creatures: number): void {
    const g = Number.isFinite(gold) ? Math.max(0, gold) : 0;
    const mm = Number.isFinite(maxMana) && maxMana > 0 ? maxMana : 1;
    const m = Number.isFinite(mana) ? Math.max(0, Math.min(mm, mana)) : 0;
    const s = this.stats;
    s.gold = g;
    s.mana = m;
    s.maxMana = mm;
    s.workers = Math.max(0, workers | 0);
    s.minions = Math.max(0, creatures | 0);
    setText(this.goldEl, String(Math.floor(g)));
    setText(this.manaEl, String(Math.floor(m)));
    setText(this.manaCapEl, `/${Math.floor(mm)}`);
    setWidth(this.manaBar, (m / mm) * 100);
    setText(this.workersEl, String(s.workers));
  }

  private reserveWages = false;

  setWageReserve(enabled: boolean): void {
    this.reserveWages = enabled;
    this.paydayChip?.setAttribute('aria-pressed', String(enabled));
  }

  updateKeepVitals(opts: {
    goldCap: number;
    heartHp: number;
    heartMax: number;
    paydayIn: number;
    paydayDue: number;
    portalCount: number;
    portalCap: number;
    paydayEvery?: number;
  }): void {
    const s = this.stats;
    s.goldCap = opts.goldCap;
    s.heartHp = opts.heartHp;
    s.heartMax = opts.heartMax;
    s.paydayIn = opts.paydayIn;
    s.paydayDue = opts.paydayDue;
    s.portalCap = opts.portalCap;
    s.minions = Math.max(0, opts.portalCount | 0);
    setText(this.goldCapEl, `/${Math.floor(opts.goldCap)}`);
    setWidth(this.goldBar, opts.goldCap > 0 ? (s.gold / opts.goldCap) * 100 : 0);
    this.goldChip?.classList.toggle('full', s.gold >= opts.goldCap - 0.5);
    setText(this.heartEl, String(Math.max(0, Math.ceil(opts.heartHp))));
    const hpPct = opts.heartMax > 0 ? (opts.heartHp / opts.heartMax) * 100 : 0;
    setWidth(this.heartBar, hpPct);
    this.heartChip?.classList.toggle('low', hpPct < 50);
    const secs = Math.max(0, Math.ceil(opts.paydayIn));
    setText(this.paydayEl, `${secs}s`);
    const short = Math.ceil(opts.paydayDue - s.gold);
    setText(this.paydayDueEl, short > 0 ? `${short}g short` :
      this.reserveWages ? `${opts.paydayDue}g held` : opts.paydayDue > 0 ? `${opts.paydayDue}g due` : 'Payday');
    const every = opts.paydayEvery && opts.paydayEvery > 0 ? opts.paydayEvery : 48;
    setWidth(this.paydayBar, (1 - opts.paydayIn / every) * 100);
    this.paydayChip?.classList.toggle('short', opts.paydayDue > s.gold && opts.paydayDue > 0);
    setText(this.creaturesEl, opts.portalCap > 0 ? `${s.minions}/${opts.portalCap}` : String(s.minions));
  }

  setObjective(text: string): void {
    setText(this.objectiveEl, text);
  }

  setMission(m: MissionState): void {
    if (!this.missionBody) return;
    const key = (m.shortcut?.label ?? '') + JSON.stringify(m.steps) + `|${m.wavesCleared}|${m.wavesTotal}|${Math.floor(m.gold)}`;
    if (key === this.missionKey) return;
    this.missionKey = key;
    const done = m.steps.filter(s => s.done).length;
    setText(byId('mission-count'), done + ' / ' + m.steps.length);
    byId('mission')!.style.setProperty('--progress', (100 * done / Math.max(1, m.steps.length)) + '%');
    const action = byId('mission-action')!;
    const shortcut = m.shortcut;
    action.hidden = !shortcut;
    if (shortcut && action.dataset.action !== shortcut.label) {
      action.dataset.action = shortcut.label;
      action.innerHTML = icon(shortcut.icon) + '<span>' + esc(shortcut.label) + '</span>';
      action.onclick = () => {
        this.closePanels();
        if (shortcut.tool) {
          this.setActiveTool(shortcut.tool);
          this.onToolChange?.(shortcut.tool);
          if (shortcut.portal) this.onCamera?.('portal');
        } else this.onRaidFocus?.();
        byId('mission')!.classList.add('collapsed');
        byId('mission-head')!.setAttribute('aria-expanded', 'false');
      };
    }
    let html = '<ol class="steps">';
    for (const s of m.steps) {
      html +=
        `<li class="${s.done ? 'done' : s.active ? 'active' : ''}"><span class="tick"></span>` +
        `<span class="step-label">${esc(s.label)}</span>${s.note ? `<span class="step-note">${esc(s.note)}</span>` : ''}</li>`;
    }
    html += '</ol><div class="goal"><div class="goal-row"><span>Raids broken</span><span class="pips">';
    for (let i = 0; i < m.wavesTotal; i++) html += `<i class="${i < m.wavesCleared ? 'on' : ''}"></i>`;
    html += '</span></div>';
    const pct = m.goldGoal > 0 ? Math.max(0, Math.min(100, (Math.floor(m.gold) / m.goldGoal) * 100)) : 0;
    html +=
      `<div class="goal-row"><span>or hoard</span><span class="goal-num">${Math.floor(m.gold)} / ${m.goldGoal}</span></div>` +
      `<div class="meter gold"><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
    this.missionBody.innerHTML = html;
  }

  /* -------------------------------------------------------------- mentor */

  private remember(line: string): void {
    if (!line || this.log[this.log.length - 1] === line) return;
    this.log.push(line);
    if (this.log.length > 80) this.log.shift();
  }

  say(line: string): void {
    this.mentorQueue.push(line);
    if (this.mentorQueue.length > 6) this.mentorQueue.splice(0, this.mentorQueue.length - 6);
    if (this.mentorTimer <= 0) this.popMentor();
  }

  /** Immediate mentor toast — preempts the queue (slap feedback must be conclusive). */
  sayNow(line: string): void {
    this.mentorQueue.length = 0;
    this.showMentor(line, true);
  }

  dismissMentor(): void {
    this.mentorTimer = 0;
    this.mentorQueue.length = 0;
    this.mentorEl.classList.remove('visible', 'immediate');
  }

  private showMentor(line: string, immediate = false): void {
    this.mentorEl.classList.toggle('immediate', immediate);
    this.remember(line);
    this.mentorText.textContent = line;
    this.mentorEl.classList.add('visible');
    this.mentorTimer = Math.max(3.2, Math.min(7, 1.6 + line.length * 0.045));
  }

  private popMentor(): void {
    const line = this.mentorQueue.shift();
    if (!line) {
      this.mentorEl.classList.remove('visible', 'immediate');
      return;
    }
    this.showMentor(line);
  }

  /* --------------------------------------------------------------- hover */

  setTooltip(text: string): void {
    const key = `t|${text}`;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.tooltipEl.textContent = text;
    this.hoverEl.dataset.tone = '';
    this.hoverEl.classList.toggle('show', !!text);
  }

  /** Structured line about whatever is under the pointer. */
  setHoverInfo(info: HoverInfo | null): void {
    if (!info) {
      if (this.hoverKey !== '') {
        this.hoverKey = '';
        this.hoverEl.classList.remove('show');
      }
      return;
    }
    const key = `${info.title}|${(info.tags ?? []).join('|')}|${info.hint ?? ''}|${info.tone ?? ''}`;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    let html = `<b>${esc(info.title)}</b>`;
    for (const t of info.tags ?? []) html += `<span class="tag">${esc(t)}</span>`;
    if (info.hint) html += `<em>${esc(info.hint)}</em>`;
    this.tooltipEl.innerHTML = html;
    this.hoverEl.dataset.tone = info.tone ?? '';
    this.hoverEl.classList.add('show');
  }

  /** Small label that rides the pointer while a room is being dragged out. */
  showPlaceTag(clientX: number, clientY: number, text: string, ok: boolean): void {
    const el = this.placeTag;
    if (!el) return;
    setText(el, text);
    el.classList.toggle('bad', !ok);
    el.hidden = false;
    // Flip the price tag beside the pointer at the edges of the screen.
    const width = el.offsetWidth, height = el.offsetHeight;
    const x = clientX + width + 26 <= innerWidth ? clientX + 18 : clientX - width - 18;
    const y = clientY + height + 26 <= innerHeight ? clientY + 18 : clientY - height - 18;
    el.style.transform = `translate(${Math.round(Math.max(8, x))}px, ${Math.round(Math.max(8, y))}px)`;
  }

  hidePlaceTag(): void {
    if (this.placeTag && !this.placeTag.hidden) this.placeTag.hidden = true;
  }

  /* -------------------------------------------------------------- alerts */

  pushAlert(a: AlertOpts): void {
    const root = this.alertsEl;
    if (!root) return;
    const last = this.alertSeen.get(a.text);
    if (last !== undefined && this.clock - last < 6) return;
    this.alertSeen.set(a.text, this.clock);
    while (root.childElementCount >= 4) root.firstElementChild?.remove();
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `alert alert-${a.kind}`;
    if (a.x !== undefined && a.y !== undefined) {
      el.dataset.x = String(a.x);
      el.dataset.y = String(a.y);
      el.classList.add('jump');
    }
    const fallback = a.kind === 'danger' ? 'hero' : a.kind === 'good' ? 'minions' : a.kind === 'warn' ? 'payday' : 'log';
    el.innerHTML = `<span class="alert-ic">${icon(a.icon ?? fallback)}</span><span class="alert-text">${esc(a.text)}</span>`;
    root.appendChild(el);
    const ttl = (a.ttl ?? 8) * 1000;
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 320);
    }, ttl);
  }

  /** Viewport-space combat / bounty text. Capped so a brawl can't leak DOM nodes. */
  spawnFloater(x: number, y: number, text: string, color: string): void {
    const root = byId('floaters');
    if (!root) return;
    while (root.childElementCount > 26) root.firstElementChild?.remove();
    const el = document.createElement('div');
    el.className = 'floater';
    el.textContent = text;
    el.style.left = `${x + (Math.random() - 0.5) * 14}px`;
    el.style.top = `${y}px`;
    el.style.color = color;
    root.appendChild(el);
    window.setTimeout(() => el.remove(), 1000);
  }

  /* ----------------------------------------------------------- per-frame */

  update(dt: number): void {
    this.clock += dt;
    if (this.mentorTimer > 0) {
      this.mentorTimer -= dt;
      if (this.mentorTimer <= 0) this.popMentor();
    }
    if (this.tipTarget) {
      this.tipAcc += dt;
      if (this.tipAcc > 0.3) {
        this.tipAcc = 0;
        this.renderTip();
      }
    }
  }

  /* ----------------------------------------------------------- inspector */

  showInspector(data: InspectorData): void {
    try {
      const clamp = (n: number, lo: number, hi: number, fb = lo) => (Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb);
      const maxHp = clamp(data.maxHp, 1, 99999, 1);
      const hp = clamp(data.hp, 0, maxHp, 0);
      const hunger = clamp(data.hunger, 0, 100, 0);
      const tired = clamp(data.tired, 0, 100, 0);
      const mood = clamp(data.mood, 0, 100, 50);
      let eff = Number.isFinite(data.efficiency) ? data.efficiency : 0.85;
      if (eff > 1.5) eff = eff / 100;
      eff = clamp(eff, 0, 1.2, 0.85);

      const root = this.inspectorEl;
      if (root.classList.contains('hidden') || root.dataset.subject !== data.kind) {
        root.scrollTop = 0;
        root.dataset.subject = data.kind;
        byId('insp-details')!.setAttribute('aria-expanded', 'false');
      }
      root.dataset.tone = data.tone ?? 'friend';
      byId('room-nav')!.hidden = !data.roomNav;
      root.classList.toggle('no-bars', !!data.noBars);
      root.classList.toggle('no-needs', !!data.noNeeds || !!data.worker);
      const ic = byId('insp-ic');
      const icName = data.icon ?? 'minions';
      if (ic && ic.dataset.name !== icName) {
        ic.dataset.name = icName;
        ic.innerHTML = icon(icName);
      }
      setText(byId('insp-name'), data.held ? `${data.kind} · held` : data.kind);
      setText(byId('insp-job'), data.job || 'Idle');

      if (!data.noBars) {
        setText(byId('insp-hp'), `${Math.ceil(hp)}/${Math.ceil(maxHp)}`);
        setWidth(byId('insp-hp-bar'), (hp / maxHp) * 100);
        byId('insp-hp-bar')?.classList.toggle('low', hp / maxHp < 0.35);
        setText(byId('insp-hunger'), String(Math.floor(hunger)));
        setWidth(byId('insp-hunger-bar'), hunger);
        setText(byId('insp-tired'), String(Math.floor(tired)));
        setWidth(byId('insp-tired-bar'), tired);
        const moodLabel =
          mood >= 75 ? 'Happy' : mood >= 50 ? 'Content' : mood >= 30 ? 'Grumpy' : mood >= 15 ? 'Angry' : 'Leaving?';
        setText(byId('insp-mood'), moodLabel);
        setWidth(byId('insp-mood-bar'), mood);
        byId('insp-mood-bar')?.classList.toggle('low', mood < 30);
      }

      const facts: Array<[string, string]> = data.noBars || data.tone === 'foe' ? [] : [['Efficiency', `${Math.round(eff * 100)}%`]];
      for (const f of data.facts ?? []) facts.push(f);
      const key = JSON.stringify([facts, data.note ?? '']);
      if (key !== this.inspKey) {
        this.inspKey = key;
        const fEl = byId('insp-facts');
        if (fEl) {
          fEl.innerHTML =
            facts.map(([k, v]) => {
              const units = /^(\d+)(?:\/(\d+)|%)$/.exec(v);
              const meter = units && data.tone === 'room'
                ? `<meter aria-label="${esc(k)}" min="0" value="${units[1]}" max="${units[2] || '100'}"></meter>` : '';
              return `<div class="fact"><span>${esc(k)}</span>${meter}<b>${esc(v)}</b></div>`;
            }).join('') +
            (data.note ? `<p class="insp-note">${esc(data.note)}</p>` : '');
        }
      }
      // Preserve focus and in-flight taps while a quote, preview or countdown changes.
      const actions = data.actions ?? [];
      const actionsKey = JSON.stringify(actions);
      if (actionsKey !== this.actionKey) {
        this.actionKey = actionsKey;
        const host = byId('insp-actions')!;
        actions.forEach((a,i) => {
          let button = host.children[i] as HTMLButtonElement | undefined;
          if (!button || button.dataset.insp !== a.id) {
            const next = document.createElement('button');
            next.type = 'button';
            next.dataset.insp = a.id;
            if (button) button.replaceWith(next);
            else host.append(next);
            button = next;
          }
          button.disabled = !!a.disabled;
          button.title = a.title ?? '';
          const content = icon(a.icon) + '<span>' + esc(a.label) +
            (a.preview ? '<small>' + esc(a.preview) + '</small>' : '') + '</span>';
          if (button.innerHTML !== content) button.innerHTML = content;
        });
        while (host.children.length > actions.length) host.lastElementChild!.remove();
      }
      root.classList.remove('hidden');
    } catch (err) {
      console.warn('[underkeep] showInspector failed', err);
      try { this.inspectorEl.classList.add('hidden'); } catch { /* ignore */ }
    }
  }

  hideInspector(): void {
    if (!this.inspectorEl.classList.contains('hidden')) this.inspectorEl.classList.add('hidden');
  }

  /* -------------------------------------------------------------- roster */

  private rosterFilter = 'all';
  private rosterOrder = 'normal';

  showingSkills(): boolean {
    return this.isRosterOpen() && this.rosterFilter === 'skills' && !this.rosterList?.hidden;
  }

  skillMode(): 'primary' | 'tactics' | 'smart' {
    if (!this.showingSkills()) return 'primary';
    if (byId('skill-smart')!.getAttribute('aria-pressed') === 'true') return 'smart';
    return byId('skill-tactics')!.getAttribute('aria-pressed') === 'true' ? 'tactics' : 'primary';
  }

  showingTactics(): boolean {
    return this.skillMode() === 'tactics';
  }

  skillRole(): string {
    return this.showingSkills() ? (byId('skill-role') as HTMLSelectElement).value : 'all';
  }

  updateRoster(all: RosterRow[], mana: number): void {
    const list = this.rosterList;
    if (!list) return;
    const groups: Record<string, RosterRow[]> = {
      all,
      guard: all.filter(r => !r.worker),
      dig: all.filter(r => r.worker),
      skills: all.filter(r => r.skill),
      hurt: all.filter(r => r.knockedOut || r.hp < r.maxHp)
        .sort((a,b) => Number(!!b.knockedOut) - Number(!!a.knockedOut) || a.hp/a.maxHp - b.hp/b.maxHp),
    };
    document.querySelectorAll<HTMLElement>('#roster-filters button').forEach(b => {
      const key = b.dataset.filter!;
      b.setAttribute('aria-pressed', String(key === this.rosterFilter));
      setText(b.querySelector('b'), String(groups[key].length));
    });
    let rows = groups[this.rosterFilter];
    const skills = this.showingSkills();
    byId('skill-options')!.hidden = !skills;
    const only = skills && byId('skill-ready')!.getAttribute('aria-pressed') === 'true';
    const charging = skills && byId('skill-charging')!.getAttribute('aria-pressed') === 'true';
    if (skills) {
      setText(byId('skill-mana'),Math.floor(mana) + ' mana');
      const ready = rows.filter(r => r.cast?.ready);
      setText(byId('skill-count'), ready.length + ' of ' + rows.length + ' ready');
      if (only) rows = ready;
      if (charging) rows = rows.filter(r => r.skillTime > 0);
    }
    if (this.rosterOrder === 'level') rows.sort((a,b) => b.level-a.level);
    if (this.rosterOrder === 'health') rows.sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp);
    if (this.rosterOrder === 'mood') rows.sort((a,b) => Number(a.worker)-Number(b.worker) || a.mood-b.mood);
    if (skills && byId('skill-soon')!.getAttribute('aria-pressed') === 'true') {
      const wait = (r: RosterRow) => r.cast?.ready ? 0 : r.skillTime || Number.MAX_SAFE_INTEGER;
      rows.sort((a,b) => wait(a)-wait(b));
    }
    if (!rows.length) {
      const message = charging ? 'No cooldowns running. Turn off Recharging to see all choices.' :
        skills && this.skillRole() !== 'all' && !groups.skills.length ? 'No matching abilities. Choose All roles to see everyone.' :
        only ? 'No skills ready. Turn off Ready only to check requirements.' : this.rosterFilter === 'skills' ? 'Recruit a specialist or create a Scrabbler.' :
        this.rosterFilter === 'hurt' ? 'No wounds to tend.' :
        this.rosterFilter === 'dig' ? 'Use Worker to create a Scrabbler.' : 'Dig to the Portal and claim it to attract minions.';
      if (this.rosterKey !== message) {
        this.rosterKey = message;
        list.innerHTML = `<div class="roster-empty">${message}</div>`;
      }
      return;
    }
    const idKey = (skills ? this.skillMode() + ':' : '') + rows.map((r) => r.id).join(',');
    if (idKey !== this.rosterKey) {
      // Membership changed: rebuild the rows once, then only patch values (keeps hover and focus).
      this.rosterKey = idKey;
      list.innerHTML = rows
        .map(
          (r) => skills && r.cast ?
            `<button type="button" class="roster-row cast-row" data-id="${r.id}">` +
            '<span class="r-ic"></span>' +
            '<span class="cast-info"><b class="r-skill"></b><span class="r-name"></span><span class="cast-hp" aria-hidden="true"><i></i></span></span>' +
            '<span class="cast-state"><b class="cast-cost"></b><span class="cast-hint"></span></span>' +
            '<span class="cast-meter" aria-hidden="true"><i></i></span></button>' :
            `<button type="button" class="roster-row" data-id="${r.id}">` +
            `<span class="r-ic">${icon(r.worker ? 'dig' : 'minions')}</span>` +
            `<span class="r-main"><span class="r-name"></span><span class="r-job"></span><span class="r-skill"></span></span>` +
            `<span class="r-bars"><span class="r-life"></span><span class="meter hp"><i></i></span><span class="meter mood"><i></i></span></span>` +
            `</button>`
        )
        .join('');
    }
    const els = list.children;
    for (let i = 0; i < rows.length && i < els.length; i++) {
      const r = rows[i];
      const el = els[i] as HTMLElement;
      el.classList.toggle('ko', !!r.knockedOut);
      el.classList.toggle('hurt', r.hp < r.maxHp * 0.4);
      el.classList.toggle('sel', !!r.selected);
      if (skills && r.cast) {
        const plan = r.cast;
        const iconHost = el.querySelector<HTMLElement>('.r-ic')!;
        if (iconHost.dataset.icon !== plan.icon) {
          iconHost.dataset.icon = plan.icon;
          iconHost.innerHTML = icon(plan.icon);
        }
        el.classList.toggle('alt',plan.alternate);
        setWidth(el.querySelector('.cast-hp i'),100*r.hp/Math.max(1,r.maxHp));
        setText(el.querySelector('.r-name'), r.name + ' · ' + Math.ceil(r.hp) + '/' + r.maxHp + ' HP');
        setText(el.querySelector('.r-skill'), r.skill || '');
        setText(el.querySelector('.cast-cost'), (plan.ready ? 'Ready · ' : '') + plan.cost);
        setText(el.querySelector('.cast-hint'), plan.hint);
        el.classList.toggle('available',plan.ready);
        el.classList.toggle('charging',r.skillTime > 0);
        setWidth(el.querySelector('.cast-meter i'), plan.recovery);
        continue;
      }
      setText(el.querySelector<HTMLElement>('.r-name'), r.name);
      setText(el.querySelector<HTMLElement>('.r-skill'), r.skill ? r.skill + (r.skillTime ? ' · ' + r.skillTime + 's' : '') : '');
      const moodLabel = r.worker ? '' : ' · Mood ' + Math.floor(r.mood);
      setText(el.querySelector<HTMLElement>('.r-job'), r.job + moodLabel);
      setText(el.querySelector<HTMLElement>('.r-life'), Math.ceil(r.hp) + ' / ' + Math.ceil(r.maxHp) + ' HP');
      el.querySelector<HTMLElement>('.meter.mood')!.hidden = !!r.worker;
      setWidth(el.querySelector<HTMLElement>('.meter.hp i'), (r.hp / Math.max(1, r.maxHp)) * 100);
      const mood = el.querySelector<HTMLElement>('.meter.mood i');
      setWidth(mood, r.worker ? 0 : r.mood);
      mood?.classList.toggle('low', r.mood < 30);
    }
  }

  /** "Who will come" — which Portal creatures have arrived, are ready, or still want something. */
  setAttraction(rows: AttractRow[], used: number, cap: number): void {
    const list = this.attractList;
    if (!list) return;
    const key = JSON.stringify([rows, used, cap]);
    if (key === this.attractKey) return;
    this.attractKey = key;
    const headline = !cap ? 'Claim a Portal to recruit' : used >= cap ? 'Portal full' : 'Portal capacity';
    const rank = (key: string) => {
      const row = rows.find(r => r.key === key);
      return row?.arrived ? 2 : row?.ready ? 0 : 1;
    };
    list.innerHTML = `<div class="portal-count">${headline}<b>${cap ? used + ' / ' + cap : ''}</b></div>` +
      [...ATTRACTION].sort((a,b) => rank(a.key) - rank(b.key)).map((a) => {
      const r = rows.find((x) => x.key === a.key);
      const state = r?.arrived ? 'here' : r?.ready ? 'ready' : 'wants';
      const status = r?.arrived ? `${r.here} in the keep` : r?.ready ? (used >= cap ? 'Full' : r.needsBed ? 'Need Lair' : 'Eligible') : 'Needs';
      return (
        `<div class="attract ${state}"><span class="r-ic">${icon(r?.arrived ? 'minions' : r?.ready ? 'portal' : 'lock')}</span>` +
        `<span class="r-main"><span class="r-name">${esc(a.name)} <small>${esc(a.role)}</small></span>` +
        `<span class="r-job">${esc(a.needs)}</span></span><span class="attract-state">${esc(status)}</span></div>`
      );
    }).join('');
  }

  /* ------------------------------------------------------------- minimap */

  /** Overview of the dungeon: terrain layer cached, creatures and camera box drawn over it. */
  drawMinimap(opts: MinimapOpts): void {
    const canvas = this.minimap;
    const ctx = this.minimapCtx;
    if (!canvas || !ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const gw = opts.width;
    const gh = opts.height;
    const cell = Math.max(1, Math.floor(Math.min(W / gw, H / gh)));
    const ox = Math.floor((W - cell * gw) / 2);
    const oy = Math.floor((H - cell * gh) / 2);
    this.mapLayout = { gw, gh, cell, ox, oy };

    let terrain = opts.terrain !== false;
    if (!this.mapBase) {
      this.mapBase = document.createElement('canvas');
      this.mapBase.width = W;
      this.mapBase.height = H;
      terrain = true;
    }
    if (terrain) {
      const b = this.mapBase.getContext('2d');
      if (b) {
        b.fillStyle = '#07060a';
        b.fillRect(0, 0, W, H);
        for (let y = 0; y < gh; y++) {
          for (let x = 0; x < gw; x++) {
            const kind = opts.kindAt(x, y);
            const explored = opts.exploredAt(x, y);
            const solid = kind === 0 || kind === 1 || kind === 2 || kind === 11 || kind === 6;
            if (!explored && !solid) continue;
            let col: string;
            if (kind === 0) col = '#252d40';
            else if (kind === 1) col = opts.fortifiedAt?.(x, y) ? '#6a4436' : '#423234';
            else if (kind === 6) col = '#6a4436';
            else if (kind === 2) col = '#e2ad46';
            else if (kind === 11) col = '#4a86d8';
            else if (kind === 3) col = '#5a4638';
            else if (kind === 4) col = MINIMAP_ROOM_COLORS[opts.roomAt?.(x, y) ?? 0] ?? '#8390a6';
            else if (kind === 5) col = '#ff3838';
            else if (kind === 7) col = '#e2521c';
            else if (kind === 8) col = '#2c6a86';
            else if (kind === 9 || kind === 10) col = '#9a7a50';
            else if (kind === 12) col = '#e8e8ff';
            else col = '#423234';
            b.fillStyle = col;
            b.fillRect(ox + x * cell, oy + y * cell, cell, cell);
            if (solid && kind !== 2 && kind !== 11) {
              b.fillStyle = 'rgba(6,10,20,0.22)';
              b.fillRect(ox + x * cell, oy + (y + 1) * cell - 1, cell, 1);
            } else if (kind === 2 || kind === 11) {
              b.fillStyle = kind === 2 ? '#ffe19c' : '#abf5ff';
              b.fillRect(ox + x * cell + 1, oy + y * cell + 1, cell / 2, 1);
            }
            const mark = opts.markAt?.(x, y) ?? 0;
            if (mark) {
              b.fillStyle = mark === 1 ? 'rgba(255,150,40,0.85)' : mark === 2 ? 'rgba(90,160,255,0.85)' : 'rgba(170,190,220,0.7)';
              b.fillRect(ox + x * cell + 1, oy + y * cell + 1, Math.max(1, cell - 2), Math.max(1, cell - 2));
            }
          }
        }
      }
    }
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.mapBase, 0, 0);

    const cx = (x: number) => ox + (x + 0.5) * cell;
    const cy = (y: number) => oy + (y + 0.5) * cell;
    const pulse = 0.5 + 0.5 * Math.sin(this.clock * 5);

    // Heart
    ctx.lineWidth = 2;
    ctx.strokeStyle = opts.heartAlarm ? `rgba(255,${Math.round(80 + 140 * pulse)},80,1)` : '#ffd0a0';
    ctx.beginPath();
    ctx.arc(cx(opts.heartX), cy(opts.heartY), cell * (opts.heartAlarm ? 1.6 + pulse : 1.4), 0, Math.PI * 2);
    ctx.stroke();
    // Portal
    if (opts.portalX || opts.portalY) {
      ctx.strokeStyle = '#c090ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx(opts.portalX), cy(opts.portalY), cell * 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Hero Gate
    if (opts.gateX !== undefined && opts.gateY !== undefined && opts.exploredAt(opts.gateX, opts.gateY)) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      const s = cell * 2.4;
      ctx.strokeRect(cx(opts.gateX) - s / 2, cy(opts.gateY) - s / 2, s, s);
    }
    // Creatures
    for (const d of opts.dots ?? []) {
      const r = d.type === 'hero' ? cell * 0.75 : d.type === 'selected' ? cell * 0.7 : cell * 0.55;
      ctx.fillStyle =
        d.type === 'hero' ? '#ff4a4a' : d.type === 'worker' ? '#ffe9a8' : d.type === 'prisoner' ? '#9aa4b4' : d.type === 'selected' ? '#ffffff' : '#7dff8a';
      ctx.beginPath();
      ctx.arc(cx(d.x), cy(d.y), Math.max(1.6, r), 0, Math.PI * 2);
      ctx.fill();
      if (d.type === 'hero') {
        ctx.strokeStyle = `rgba(255,90,90,${0.35 + 0.5 * pulse})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx(d.x), cy(d.y), r + 2 + pulse * 2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // Camera footprint
    const v = opts.view;
    if (v && v.length >= 3) {
      ctx.strokeStyle = 'rgba(255,236,190,0.9)';
      ctx.fillStyle = 'rgba(255,236,190,0.07)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      v.forEach((p, i) => {
        const px = ox + p.x * cell;
        const py = oy + p.y * cell;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  /* ------------------------------------------------------------- overlay */

  private overlayArgs?: Parameters<HUD['showOverlay']>;

  /** A temporary graphics warning must give the interrupted dialog back. */
  captureOverlay(): () => void {
    const previous = this.isOverlayOpen() ? this.overlayArgs : undefined;
    return () => previous ? this.showOverlay(...previous) : this.hideOverlay();
  }

  showOverlay(title: string, msg: string, btn = 'Continue', secondaryBtn?: string, extra?: OverlayExtra): void {
    this.overlayArgs = [title, msg, btn, secondaryBtn, extra];
    const was = this.isModalOpen();
    this.overlayTitle.textContent = title;
    this.overlayMsg.textContent = msg;
    const primary = byId('overlay-btn');
    if (primary) primary.textContent = btn;
    const sec = byId('overlay-btn-secondary');
    if (sec) {
      if (secondaryBtn) {
        sec.textContent = secondaryBtn;
        sec.classList.remove('hidden');
      } else {
        sec.classList.add('hidden');
      }
    }
    if (this.overlayExtra) {
      let html = '';
      if (extra?.bullets?.length) {
        html += '<ul class="overlay-bullets">' + extra.bullets.map((b, i) => `<li>${icon(['dig', 'portal', 'lair', 'guard'][i] ?? 'heart')}<span>${esc(b)}</span></li>`).join('') + '</ul>';
      }
      if (extra?.stats?.length) {
        html +=
          '<div class="overlay-stats">' +
          extra.stats.map(([k, v]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('') +
          '</div>';
      }
      this.overlayExtra.innerHTML = html;
    }
    this.briefingVisible = extra?.tone === 'brief';
    document.body.classList.toggle('briefing', this.briefingVisible);
    this.overlay.dataset.tone = extra?.tone ?? '';
    this.overlay.classList.remove('hidden');
    if (!was) this.onModalChange?.(true);
  }

  hideOverlay(): void {
    if (this.overlay.classList.contains('hidden')) return;
    this.briefingVisible = false;
    document.body.classList.remove('briefing');
    this.overlay.classList.add('hidden');
    if (!this.isModalOpen()) this.onModalChange?.(false);
  }
}
