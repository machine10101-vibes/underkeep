/**
 * Inline line-icon set for the HUD. Drawn on a 24×24 grid with the current text colour,
 * so one sprite follows every button state (idle, hover, active, disabled).
 */
const P: Record<string, string> = {
  // --- tools
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V13m0-3.5a1.5 1.5 0 0 1 3 0V15a6.5 6.5 0 0 1-6.5 6.5H13a6 6 0 0 1-5-2.7L4.6 14a1.6 1.6 0 0 1 2.6-1.8L8 13.2"/>',
  dig: '<path d="M4 9c4-4.5 11-5.5 16-1.5"/><path d="M13.5 5.8 15 9l-9.8 10.8a1.4 1.4 0 0 1-2-2L13 8"/>',
  claim: '<path d="M6 21V4"/><path d="M6 5h11l-2.5 3.5L17 12H6"/>',
  fortify: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19"/>',
  sell: '<circle cx="9" cy="14" r="5.5"/><path d="M9 11.5v5M7.5 13h2.2a1 1 0 0 1 0 2H7.5"/><path d="M13.5 5.2A5.5 5.5 0 1 1 16 15.6"/>',
  // --- rooms
  treasury: '<path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v8H4z"/><path d="M4 12h16M12 10.5v3.5"/><circle cx="12" cy="12" r="1.6"/>',
  lair: '<path d="M3 18v-8M3 15h18v3M21 15v-2.5a3 3 0 0 0-3-3h-7V15"/><circle cx="7" cy="11.5" r="1.8"/>',
  hatchery: '<path d="M12 3c3.6 0 6 5.2 6 9.5a6 6 0 0 1-12 0C6 8.2 8.4 3 12 3z"/><path d="m8.5 12 1.8 1.6 1.7-1.6 1.7 1.6 1.8-1.6"/>',
  training: '<path d="m5 4 9.5 9.5M19 4 9.5 13.5M5 4h3M5 4v3M19 4h-3M19 4v3"/><path d="m7 16 2.5 2.5M5.5 20 8 17.5M17 16l-2.5 2.5M18.5 20 16 17.5"/>',
  library: '<path d="M4 5.5C6.5 4.5 9.5 4.8 12 6.5c2.5-1.7 5.5-2 8-1v13c-2.5-1-5.5-.7-8 1-2.5-1.7-5.5-2-8-1z"/><path d="M12 6.5v13"/>',
  guard: '<path d="M12 3 5 5.8V11c0 4.6 2.9 8.3 7 10 4.1-1.7 7-5.4 7-10V5.8z"/><path d="M12 7.5v9M8.5 11h7"/>',
  workshop: '<path d="M4 10h11a5 5 0 0 0 5-3H4z"/><path d="M9 10v3.5M13 10v3.5M6.5 20l1.5-6.5h6l1.5 6.5z"/>',
  prison: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M8 4v16M12 4v16M16 4v16"/>',
  torture: '<path d="M12 3c3 4 5 6.7 5 9.5a5 5 0 0 1-10 0C7 9.7 9 7 12 3z"/><path d="M4 21h16M7 21v-2M12 21v-2.5M17 21v-2"/>',
  graveyard: '<path d="M7 20v-9a5 5 0 0 1 10 0v9"/><path d="M4 20h16M12 9.5v5M10 11.5h4"/>',
  temple: '<path d="m3 9 9-5.5L21 9z"/><path d="M5.5 9v9M10 9v9M14 9v9M18.5 9v9M3 20h18"/>',
  combatPit: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 8.5 7 7M15.5 8.5l-7 7"/><circle cx="12" cy="12" r="2"/>',
  casino: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8.5" cy="8.5" r="1"/><circle cx="15.5" cy="8.5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="8.5" cy="15.5" r="1"/><circle cx="15.5" cy="15.5" r="1"/>',
  door: '<path d="M6 21V8a6 6 0 0 1 12 0v13z"/><path d="M12 2.5V21M4 21h16"/><circle cx="14.5" cy="13" r=".8"/>',
  sentry: '<circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><circle cx="12" cy="12" r="1.5"/>',
  spike: '<path d="M3 20h18M4.5 20 7 9l2.5 11M9.5 20 12 5l2.5 15M14.5 20 17 9l2.5 11"/>',
  rally: '<path d="M6 21V3"/><path d="M6 4h12v9l-6-2.5L6 13"/>',
  bridgeWood: '<path d="M2.5 9h19M2.5 15h19M6 6.5v11M10 6.5v11M14 6.5v11M18 6.5v11"/>',
  bridgeStone: '<path d="M2.5 9h19v7h-3a3.5 3.5 0 0 0-7 0h-2a3.5 3.5 0 0 0-7 0z" transform="translate(1.5 0) scale(.88 1)"/><path d="M2.5 9V7M21.5 9V7M8.5 9v3M15.5 9v3"/>',
  // --- spells
  worker: '<path d="M12 4a4 4 0 0 1 4 4c0 2.5-1.8 4.5-4 4.5S8 10.5 8 8a4 4 0 0 1 4-4z"/><path d="M8.3 6.5 5 4l.8 4.2M15.7 6.5 19 4l-.8 4.2M6 20c.5-3.5 2.8-5.5 6-5.5s5.5 2 6 5.5"/>',
  speed: '<path d="M3 8h9M2 12h7M4 16h8"/><path d="m13 5 6 7-6 7"/>',
  lightning: '<path d="M13.5 2.5 5 13.5h6l-1.5 8L19 10h-6.5z"/>',
  heal: '<path d="M12 20.5s-7.5-4.6-7.5-10.2a4.3 4.3 0 0 1 7.5-2.8 4.3 4.3 0 0 1 7.5 2.8c0 5.6-7.5 10.2-7.5 10.2z"/><path d="M12 9.5v5M9.5 12h5"/>',
  possess: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M12 10.5v3"/>',
  sight: '<path d="M4 14s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/><circle cx="12" cy="14" r="2.2"/><path d="M12 2.5v3M5.5 5l1.8 2.4M18.5 5l-1.8 2.4"/>',
  callToArms: '<path d="M4 10.5v4l10 4.5V5.5z"/><path d="M14 8.5h2.5a3.5 3.5 0 0 1 0 7H14M6.5 15.5v4h3v-2.7"/>',
  caveIn: '<path d="m4 4 4 2.5L12 3l4 3.5L20 4"/><path d="M8.5 10.5 11 9l2.5 2-1 2.5h-3zM14 16l2-1.2 2 1.5-.7 2.2h-2.6zM5 16.5l1.8-1 1.7 1.3-.6 1.9H5.7z"/>',
  summon: '<path d="M7.5 9C6 8 4.5 6 4.5 3.5 7 4 8.8 5.2 9.8 6.6M16.5 9c1.5-1 3-3 3-5.5-2.5.5-4.3 1.7-5.3 3.1"/><path d="M12 6a6 6 0 0 0-6 6c0 2 .9 3.5 2.2 4.5V19h7.6v-2.5A5.7 5.7 0 0 0 18 12a6 6 0 0 0-6-6z"/><circle cx="9.7" cy="12" r="1"/><circle cx="14.3" cy="12" r="1"/><path d="M10.5 19v-1.5M13.5 19v-1.5"/>',
  // --- resources / chrome
  gold: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
  mana: '<path d="m12 2.5 2.3 6.2 6.2 2.3-6.2 2.3L12 19.5l-2.3-6.2L3.5 11l6.2-2.3z"/><path d="M18.5 16.5v4M16.5 18.5h4"/>',
  heart: '<path d="M12 20.5s-7.5-4.6-7.5-10.2a4.3 4.3 0 0 1 7.5-2.8 4.3 4.3 0 0 1 7.5 2.8c0 5.6-7.5 10.2-7.5 10.2z"/>',
  payday: '<path d="M6.5 3h11M6.5 21h11M7.5 3c0 4.5 4.5 5.5 4.5 9s-4.5 4.5-4.5 9M16.5 3c0 4.5-4.5 5.5-4.5 9s4.5 4.5 4.5 9"/>',
  minions: '<path d="M5 11.5c0-4.4 3.1-7.5 7-7.5s7 3.1 7 7.5V20l-2.3-1.8L14.3 20 12 18.2 9.7 20l-2.4-1.8L5 20z"/><circle cx="9.5" cy="11" r="1.2"/><circle cx="14.5" cy="11" r="1.2"/>',
  build: '<path d="M14 6.5 17.5 3l3.5 3.5-3.5 3.5z"/><path d="m15.5 8.5-11 11a1.4 1.4 0 0 1-2-2l11-11"/><path d="M4 9V5h4"/>',
  spells: '<path d="m4 20 10-10M15.5 3.5l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9zM19 12l.6 1.4 1.4.6-1.4.6L19 16l-.6-1.4L17 14l1.4-.6zM6.5 4l.5 1.2 1.2.5-1.2.5L6.5 7.4 6 6.2l-1.2-.5L6 5.2z"/>',
  roster: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.3"/><circle cx="4.5" cy="12" r="1.3"/><circle cx="4.5" cy="18" r="1.3"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  fast: '<path d="M3.5 5.5v13l8.5-6.5zM12 5.5v13l8.5-6.5z"/>',
  faster: '<path d="M2.5 6v12l6-6zM9 6v12l6-6zM15.5 6v12l6-6z"/>',
  soundOn: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>',
  soundOff: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.3a2.8 2.8 0 1 1 4.2 2.5c-.9.5-1.5 1.2-1.5 2.2"/><circle cx="12" cy="17" r=".6"/>',
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  home: '<path d="m3.5 11.5 8.5-7 8.5 7M6 10v9.5h4.5V15h3v4.5H18V10"/>',
  rotL: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M3.5 4v4.5H8"/>',
  rotR: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20.5 4v4.5H16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  log: '<path d="M6 3.5h9l4 4V20.5H6z"/><path d="M15 3.5v4h4M9 12h7M9 15.5h7M9 8.5h3"/>',
  focus: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21"/>',
  hero: '<path d="M6 21v-4l-1-7 3 2 4-8 4 8 3-2-1 7v4z"/><path d="M6 17h12"/>',
  portal: '<ellipse cx="12" cy="12" rx="6.5" ry="9"/><path d="M12 7.5c2 1.2 2 7.8 0 9-2-1.2-2-7.8 0-9z"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  slap: '<path d="M7 12.5V7a1.5 1.5 0 0 1 3 0v4M10 10.5V5.5a1.5 1.5 0 0 1 3 0v5M13 10.5V7a1.5 1.5 0 0 1 3 0v6.5l1.7-1.5a1.5 1.5 0 0 1 2.1 2.1L16 19.5A4.8 4.8 0 0 1 12.5 21H12a5 5 0 0 1-5-5z"/><path d="M3 5.5 5 7M3.5 10H5.5M5.5 2.5 6.5 4.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  studio: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
  skull: '<path d="M12 3.5a7.5 7.5 0 0 0-7.5 7.5c0 2.5 1.2 4.5 3 5.8V20h9v-3.2c1.8-1.3 3-3.3 3-5.8A7.5 7.5 0 0 0 12 3.5z"/><circle cx="9" cy="11.5" r="1.5"/><circle cx="15" cy="11.5" r="1.5"/><path d="M10.5 20v-2M13.5 20v-2"/>',
  save: '<path d="M5 3.5h11l3.5 3.5v13.5H5z"/><path d="M8 3.5v5h7v-5M8 20.5v-6h8v6"/>',
  wave: '<path d="M12 3 5 5.8V11c0 4.6 2.9 8.3 7 10 4.1-1.7 7-5.4 7-10V5.8z"/><path d="m9 11.5 2.2 2.2L15.2 9.5"/>',
};

const CACHE = new Map<string, string>();

export function icon(name: string, cls = ''): string {
  const key = `${name}|${cls}`;
  let svg = CACHE.get(key);
  if (!svg) {
    const body = P[name] ?? P.help;
    svg =
      `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" ` +
      `stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    CACHE.set(key, svg);
  }
  return svg;
}

export function hasIcon(name: string): boolean {
  return name in P;
}
