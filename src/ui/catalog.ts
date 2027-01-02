/**
 * Everything the HUD needs to describe a tool, room or spell: one place for names, icons,
 * hotkeys, prices and the tooltip copy, so buttons, the build panel and the help sheet agree.
 */
import {
  BRIDGE_STONE_COST,
  BRIDGE_WOOD_COST,
  DOOR_COST,
  RALLY_COST,
  ROOM_COST,
  RoomType,
  SENTRY_COST,
  SPIKE_COST,
  SpellId,
  ToolMode,
} from '../game/types';

export type BuildGroup = 'keep' | 'creatures' | 'dark' | 'defence';

export interface ToolDef {
  id: ToolMode;
  name: string;
  icon: string;
  /** Label shown on the key cap. */
  key?: string;
  desc: string;
  /** Extra line of mechanics, shown smaller. */
  tip?: string;
  cost?: number;
  /** Unit after the price in the build panel. */
  per?: string;
  group?: BuildGroup;
  room?: RoomType;
  /** Rooms are dragged out as rectangles; everything else is placed tile by tile. */
  area?: boolean;
}

export const PRIMARY_TOOLS: ToolDef[] = [
  {
    id: 'select',
    name: 'Hand',
    icon: 'hand',
    key: '1',
    desc: 'Pick up, carry and drop your creatures.',
    tip: 'Drag a box to select a squad, then click ground to send it. Right-click slaps.',
  },
  {
    id: 'dig',
    name: 'Dig',
    icon: 'dig',
    key: '2',
    desc: 'Tag earth, gold and gem seams for Scrabblers to dig out.',
    tip: 'Click or drag to paint. Click a tagged tile again to untag it.',
  },
  {
    id: 'claim',
    name: 'Claim',
    icon: 'claim',
    key: '3',
    desc: 'Tag dug dirt so Scrabblers pave it into your territory.',
    tip: 'Rooms, doors and traps only fit on claimed floor.',
  },
  {
    id: 'fortify',
    name: 'Fortify',
    icon: 'fortify',
    key: '4',
    desc: 'Reinforce earth walls beside claimed floor.',
    tip: 'Heroes cannot tunnel through brick. Gold and rock cannot be fortified.',
  },
  {
    id: 'sell',
    name: 'Sell',
    icon: 'sell',
    key: 'X',
    desc: 'Sell a room tile, door, trap or banner for half its price.',
  },
];

export const BUILD_GROUPS: Array<{ id: BuildGroup; name: string }> = [
  { id: 'keep', name: 'Keep' },
  { id: 'creatures', name: 'Creatures' },
  { id: 'dark', name: 'Dark arts' },
  { id: 'defence', name: 'Defence' },
];

export const BUILD_TOOLS: ToolDef[] = [
  {
    id: 'treasury', name: 'Treasury', icon: 'treasury', key: '5', group: 'keep', room: RoomType.Treasury, area: true,
    cost: ROOM_COST[RoomType.Treasury], per: 'tile',
    desc: 'Each tile holds 200 more gold.',
    tip: 'The Heart alone stores 1000. Heroes with sticky fingers head here first.',
  },
  {
    id: 'hatchery', name: 'Hatchery', icon: 'hatchery', key: '7', group: 'keep', room: RoomType.Hatchery, area: true,
    cost: ROOM_COST[RoomType.Hatchery], per: 'tile',
    desc: 'Grows food for hungry minions.',
    tip: 'Bigger nests refill faster. Needed, with a Lair, before Rattlekin will come.',
  },
  {
    id: 'workshop', name: 'Workshop', icon: 'workshop', key: 'U', group: 'keep', room: RoomType.Workshop, area: true,
    cost: ROOM_COST[RoomType.Workshop], per: 'tile',
    desc: 'Crafts free door and trap kits.',
    tip: 'Inspect to set kit priority. Four tiles tempt a Forgebrute. Nine tiles, or research, unlock spike kits.',
  },
  {
    id: 'casino', name: 'Wagerden', icon: 'casino', group: 'keep', room: RoomType.Casino, area: true,
    cost: ROOM_COST[RoomType.Casino], per: 'tile',
    desc: 'Idle minions gamble their wages.',
    tip: 'Wins lift moods, losses sour them — and the house keeps the stake.',
  },
  {
    id: 'lair', name: 'Lair', icon: 'lair', key: '6', group: 'creatures', room: RoomType.Lair, area: true,
    cost: ROOM_COST[RoomType.Lair], per: 'tile',
    desc: 'One bed per tile. Minions sleep and heal here.',
    tip: 'No bed, no newcomer: the Portal stays quiet until there is room.',
  },
  {
    id: 'training', name: 'Training', icon: 'training', key: '8', group: 'creatures', room: RoomType.Training, area: true,
    cost: ROOM_COST[RoomType.Training], per: 'tile',
    desc: 'Minions drill here up to level 4.',
    tip: 'Two tiles, three beds and 200 gold in the vault draw an Emberling.',
  },
  {
    id: 'library', name: 'Library', icon: 'library', key: '9', group: 'creatures', room: RoomType.Library, area: true,
    cost: ROOM_COST[RoomType.Library], per: 'tile',
    desc: 'Gravemages research here: Heal, stronger spells, cheaper mana.',
    tip: 'Two tiles and two beds draw the first Gravemage.',
  },
  {
    id: 'combatPit', name: 'Combat Pit', icon: 'combatPit', key: 'C', group: 'creatures', room: RoomType.CombatPit, area: true,
    cost: ROOM_COST[RoomType.CombatPit], per: 'tile',
    desc: 'Veterans spar here past level 4.',
  },
  {
    id: 'temple', name: 'Temple', icon: 'temple', key: 'M', group: 'creatures', room: RoomType.Temple, area: true,
    cost: ROOM_COST[RoomType.Temple], per: 'tile',
    desc: 'Raises your mana ceiling. Prayer wards the Heart.',
    tip: 'A Temple also lets you call the Ashreaver.',
  },
  {
    id: 'prison', name: 'Prison', icon: 'prison', key: 'J', group: 'dark', room: RoomType.Prison, area: true,
    cost: ROOM_COST[RoomType.Prison], per: 'tile',
    desc: 'Holds knocked-out heroes. Captives pay ransom.',
    tip: 'Scrabblers drag the fallen in, or drop them here with the Hand.',
  },
  {
    id: 'torture', name: 'Torture', icon: 'torture', key: 'K', group: 'dark', room: RoomType.Torture, area: true,
    cost: ROOM_COST[RoomType.Torture], per: 'tile',
    desc: 'Breaks prisoners until they join you.',
    tip: 'A confession delays the next raid. A Thornwitch in the room works faster.',
  },
  {
    id: 'graveyard', name: 'Graveyard', icon: 'graveyard', key: 'H', group: 'dark', room: RoomType.Graveyard, area: true,
    cost: ROOM_COST[RoomType.Graveyard], per: 'tile',
    desc: 'The dead rise as Bonewretches.',
    tip: 'At six tiles, fallen heroes come back as Nightleeches.',
  },
  {
    id: 'guard', name: 'Guard Room', icon: 'guard', key: '⇧G', group: 'defence', room: RoomType.Guard, area: true,
    cost: ROOM_COST[RoomType.Guard], per: 'tile',
    desc: 'Idle fighters stand watch here.',
    tip: 'Put it between the Hero Gate and your Heart.',
  },
  {
    id: 'door', name: 'Door', icon: 'door', key: 'O', group: 'defence', cost: DOOR_COST,
    desc: 'Bars a corridor. Your creatures pass; heroes must batter it down.',
    tip: 'Brace for up to 45 gold. Doors above 100 integrity resist bashes. Inspect to ward or refit. Use Defense watch to release a ward burst.',
  },
  {
    id: 'sentry', name: 'Sentry', icon: 'sentry', key: 'F', group: 'defence', cost: SENTRY_COST,
    desc: 'A one-shot bolt trap. The first hero to step on its tile takes a heavy hit, then it is spent.',
    tip: 'Research adds 3 damage per rank. Manual fire targets thieves first within 3 tiles. Use Defense watch for Split shot.',
  },
  {
    id: 'spike', name: 'Spikes', icon: 'spike', key: '⇧K', group: 'defence', cost: SPIKE_COST,
    desc: 'A floor plate that stabs any hero who steps on it, then re-arms a few seconds later.',
    tip: 'Each research rank cuts reset time by 0.2s. Champions take 12 extra damage. Use Defense watch for Frost ring.',
  },
  {
    id: 'rally', name: 'Rally flag', icon: 'rally', key: 'Y', group: 'defence', cost: RALLY_COST,
    desc: 'Fighters gather and hold at the banner.',
    tip: 'The horn clears slows and stuns and gives cleansed allies 10 morale. Use Defense watch to order a march.',
  },
  {
    id: 'bridgeWood', name: 'Wood bridge', icon: 'bridgeWood', key: 'B', group: 'defence', cost: BRIDGE_WOOD_COST,
    desc: 'Planks over water or lava, built out from solid ground.',
  },
  {
    id: 'bridgeStone', name: 'Stone bridge', icon: 'bridgeStone', key: 'N', group: 'defence', cost: BRIDGE_STONE_COST,
    desc: 'A stone span over water or lava, built out from solid ground.',
  },
];

export const ALL_TOOLS: ToolDef[] = [...PRIMARY_TOOLS, ...BUILD_TOOLS];

export function toolDef(id: ToolMode): ToolDef | undefined {
  return ALL_TOOLS.find((t) => t.id === id);
}

export interface SpellDef {
  id: SpellId;
  name: string;
  icon: string;
  key: string;
  desc: string;
  tip?: string;
  /** Needs a click on the map after arming. */
  targeted?: boolean;
}

export const SPELLS: SpellDef[] = [
  {
    id: 'speed', name: 'Haste', icon: 'speed', key: 'E',
    desc: 'Clear slows. Move faster and work 50% faster for 6s, or 8s at research rank 2.',
  },
  {
    id: 'lightning', name: 'Lightning', icon: 'lightning', key: 'R',
    desc: 'Strikes the inspected invader or the nearest to the Heart. Arcs for half damage, then a quarter to a third raider at rank 2. Each jump needs sight within 2.5 tiles.',
    tip: 'Research makes it hit harder.',
  },
  {
    id: 'heal', name: 'Heal', icon: 'heal', key: 'T',
    desc: 'Revives allies and clears slows and stuns. Adds 12 HP in emergencies and 15 HP on claimed Lair tiles.',
    tip: 'Sealed until Gravemages research it in a Library.',
  },
  {
    id: 'sight', name: 'Sight', icon: 'sight', key: 'I', targeted: true,
    desc: 'Reveal 9×9 tiles, 11×11 at rank 2 or 13×13 at rank 4. Explored areas cost nothing.',
  },
  {
    id: 'callToArms', name: 'Call to Arms', icon: 'callToArms', key: 'Z', targeted: true,
    desc: 'Plant a banner on claimed land. Responding fighters get 4s of faster movement.',
  },
  {
    id: 'possess', name: 'Possess', icon: 'possess', key: 'P', targeted: true,
    desc: 'Ride a minion. WASD walks, Esc lets go.',
  },
  {
    id: 'caveIn', name: 'Cave-In', icon: 'caveIn', key: 'G', targeted: true,
    desc: 'Collapse earth, gold or a fortified wall. Crushes friend and foe alike.',
  },
  {
    id: 'summon', name: 'Ashreaver', icon: 'summon', key: '⇧Z',
    desc: 'Call a horned terror to a free, connected claimed tile. Its aura slows heroes.',
    tip: 'Needs Library research or a Temple. One at a time.',
  },
];

export const RITUAL_SPELLS: SpellDef[] = [
  { id:'collect', name:'Gold recall', icon:'treasury', key:'',
    desc:'Treasury • Recall 100 gold from active Scrabblers, plus 20 per extra tile (160 max). Excess stays with them.' },
  { id:'harvest', name:'Harvest', icon:'hatchery', key:'',
    desc:'Hatchery • Grow 6 food, plus 1 per extra tile (10 max). Stops at storage capacity.' },
  { id:'rewind', name:'Rewind', icon:'library', key:'',
    desc:'Library • Cut 8s from the 3 longest ally skill cooldowns. With 3+ tiles, affect 4 allies.' },
  { id:'sanctuary', name:'Sanctuary', icon:'temple', key:'',
    desc:'Temple • Free unshielded allies within 5 tiles of the Heart from stun and reduce their damage taken by 40% for 6s.' },
  { id:'disarm', name:'Disarm', icon:'portal', key:'',
    desc:'Portal • Delay attacks due in under 1.5s to 4s on the 3 closest raiders to the Heart. Also slow targeted gold carriers for 4s.' },
];

export const GREATER_RITUALS: SpellDef[] = [
  { id:'gild', name:'Gild Heart', icon:'treasury', key:'',
    desc:'Treasury • Repair up to 60 Heart HP at 1 spare gold per 2 HP, rounded up. Protected wages stay in the vault.' },
  { id:'ration', name:'Field ration', icon:'hatchery', key:'',
    desc:'Hatchery • Feed up to 3 wounded fighters with 40+ hunger, hungriest first. Each spends 1 food for 20 HP and 35 less hunger.' },
  { id:'fracture', name:'Ward break', icon:'library', key:'',
    desc:'Library • Strip up to 45 ward from the warded champion nearest the Heart on explored ground. Deals no HP damage.' },
  { id:'purify', name:'Purify', icon:'temple', key:'',
    desc:'Temple • Clear the 4 longest ally slows and boost their movement speed for at least 5s.' },
  { id:'snare', name:'Rift snare', icon:'portal', key:'',
    desc:'Portal • Stun up to 3 raiders within 4 tiles of the Heart for 2.5s, nearest first. Skips longer stuns.' },
];

export const WORKER_SPELL: SpellDef = {
  id: 'createWorker', name: 'Scrabbler', icon: 'worker', key: 'Q',
  desc: 'Forge another Scrabbler at the Heart. Each one costs more than the last.',
  tip: 'Scrabblers dig, claim, fortify, haul gold and drag the fallen. They need no bed, food or pay.',
};

export function spellDef(id: SpellId): SpellDef | undefined {
  if (id === 'createWorker') return WORKER_SPELL;
  return SPELLS.find((s) => s.id === id) ?? RITUAL_SPELLS.find(s => s.id === id) ?? GREATER_RITUALS.find(s => s.id === id);
}

/** What the Portal wants before each kind will come. Mirrors the admission rules in the sim. */
export interface AttractDef {
  key: 'skitterwing' | 'rattlekin' | 'emberling' | 'gravemage' | 'forgebrute' | 'ironhide';
  name: string;
  role: string;
  needs: string;
}

export const ATTRACTION: AttractDef[] = [
  { key: 'skitterwing', name: 'Skitterwing', role: 'Flying scout', needs: 'A claimed Portal and a free bed' },
  { key: 'rattlekin', name: 'Rattlekin', role: 'Line fighter', needs: 'Lair ×2 · Hatchery ×1' },
  { key: 'gravemage', name: 'Gravemage', role: 'Researcher', needs: 'Library ×2 · Lair ×2' },
  { key: 'emberling', name: 'Emberling', role: 'Fire-proof bruiser', needs: 'Training ×2 · Lair ×3 · 200 gold' },
  { key: 'forgebrute', name: 'Forgebrute', role: 'Smith', needs: 'Workshop ×4 · Lair ×3' },
  { key: 'ironhide', name: 'Ironhide', role: 'Heavy guard', needs: 'Lair ×4 · Hatchery ×4 · Training ×2 or a Combat Pit' },
];

export const CONTROLS: Array<{ title: string; rows: Array<[string, string]> }> = [
  {
    title: 'Camera',
    rows: [
      ['W A S D / arrows', 'Pan'],
      ['Mouse wheel', 'Zoom'],
      [', and .', 'Rotate'],
      ['Middle-drag', 'Pan'],
      ['Home', 'Back to the Heart'],
      ['Shift+F', 'Jump to the fight'],
    ],
  },
  {
    title: 'Hand',
    rows: [
      ['Click a creature', 'Pick it up'],
      ['Click again / Space', 'Drop it'],
      ['Right-click', 'Slap'],
      ['Drag a box', 'Select a squad'],
      ['Shift-click', 'Add to squad'],
      ['Click ground', 'Send the squad'],
    ],
  },
  {
    title: 'Building',
    rows: [
      ['1 – 4, X', 'Hand, Dig, Claim, Fortify, Sell'],
      ['Tab', 'Open the build panel'],
      ['Drag', 'Paint tags or drag out a room'],
      ['Right-click', 'Clear a tag / cancel'],
      ['Esc', 'Back to the Hand'],
    ],
  },
  {
    title: 'Keep',
    rows: [
      ['Space', 'Pause'],
      ['− and =', 'Slower / faster'],
      ['L', 'Creature roster'],
      ['F1', 'This help'],
      ['F2', 'Toggle focus mode'],
      ['Esc', 'Menu'],
    ],
  },
];
