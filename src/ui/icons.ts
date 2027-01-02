/**
 * Inline glyphs for the HUD. The inlaid icons use fixed enamels on a 24×24 grid,
 * so one sprite follows every button state (idle, hover, active, disabled).
 */
const P: Record<string, string> = {
  gate: '<g stroke-width="1.35"><path fill="currentColor" fill-opacity=".15" d="M2 3h5v3h3V3h4v3h3V3h5v15l-10 4-10-4Z"/><path d="M7 19v-6a5 5 0 0 1 10 0v6m-7-9v9m4-9v9m-7-5h10"/></g>',
  quiet: '<path d="M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5"/><path d="m12 7 4 5-4 5-4-5Z" fill="currentColor"/>',
  restore: '<path d="M8 3v5H3m18 0h-5V3M3 16h5v5m8 0v-5h5"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  // --- tools
  hand: '<g stroke-width="1.35"><path d="M8 20q-1-2-5-6-2-4 2-3l3 2V5q1-3 3 0v5-7q2-3 3 0v7-5q2-3 3 0v6-4q3-2 3 1v7l-3 6Z" fill="#925235" stroke="#ffda9a"/><path d="M7 19h11v3H7z" fill="#b07a38"/><path d="m14 11 3 3-3 3-3-3z" fill="#4fffcf" stroke="#ffe5a5"/></g>',
  dig: '<g stroke-width="1.35"><path d="m3 19 12-13 2 2L6 22Z" fill="#b36a37" stroke="#ffce88"/><path d="M3 7Q14 1 20 10l2 6-7-6-6-2Z" fill="#91acc8" stroke="#e0efff"/><path d="m12 8 3-5 3 2-3 5Z" fill="#a4692c" stroke="#ffd279"/></g>',
  claim: '<g stroke-width="1.35"><path d="M6 22V3" stroke="#ffd37d" stroke-width="2"/><path d="M7 5q6-4 14 0l-3 5 3 4q-6-4-14 0Z" stroke="#7defda" fill="#196d66"/><path d="m13 6 2 2-2 2-2-2z" fill="#ffd583" stroke="#ffe5ab"/><path d="M3 22h7" stroke="#e3be81"/></g>',
  fortify: '<g stroke-width="1.35"><path d="M3 20V4h4v4h3V4h4v4h3V4h4v16Z" fill="#556a82" stroke="#d6dff6"/><path d="M4 11h16M4 15h16m-8-4v4m-5 0v5m10-5v5" stroke="#182239"/><path d="M2 20h20" stroke="#e0b57f"/></g>',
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
  worker: '<g stroke-width="1.35"><path d="m3 9 5 1 4-5 4 5 5-1-4 7-5 5-5-5Z" fill="#627245" stroke="#aaffbf"/><path d="M6 9a6 6 0 0 1 12 0Z" fill="#ac6b21" stroke="#ffd88d"/><path d="m8 13 2 1m6-1-2 1" stroke="#fff9b0" stroke-width="2"/><circle cx="12" cy="6" r="2" fill="#efffff" stroke="#69edff"/></g>',
  speed: '<g stroke-width="1.35"><path d="M2 5 12 8l5 6-6 5-2-4-4-2-2-4 5 1Z" fill="#2e9698" stroke="#9affef"/><path d="m14 4 8 8-8 8m-6-9 5 2" stroke="#cbfff4" stroke-width="2"/></g>',
  lightning: '<g stroke-width="1.35"><path d="M12 2h7l-6 8 6-1L6 23l4-10H4Z" fill="#ffd865" stroke="#fff6c5"/><path d="m3 5 2 2m14 9 2 2" stroke="#ffc146"/></g>',
  heal: '<g stroke-width="1.35"><path d="M12 22 3 17V5l9-3 9 3v12Z" fill="#145f57" stroke="#51daa5"/><path d="M7 11h10m-5-5v10" stroke-width="3" stroke="#d9ffe2"/></g>',
  possess: '<g stroke-width="1.35"><path d="M2 5 12 9 22 5l-4 13-6 4-6-4Z" fill="#375ea5" stroke="#8edcff"/><path d="m7 12 3 2m7-2-3 2" stroke="#ccffff" stroke-width="2.2"/><path d="m12 2 2 2-2 2-2-2z" fill="#ffce83" stroke="#fff2b5"/></g>',
  sight: '<g stroke-width="1.35"><path d="M1 12Q12-2 23 12 12 26 1 12Z" fill="#35205c" stroke="#d2adff"/><path d="m12 6 4 6-4 6-4-6Z" fill="#da90ff" stroke="#ffe5fc"/><path d="M12 2v2M4 4l2 2m14-2-2 2" stroke="#ffd987"/></g>',
  callToArms: '<g stroke-width="1.35"><path d="M4 11q7 0 15-7l2 14q-10-4-17-2Z" fill="#c56e2e" stroke="#ffe8a4"/><path d="M7 16q1 10 7 1m2-10 2 10M3 10v7" stroke="#ffe89a" stroke-width="2"/></g>',
  caveIn: '<g stroke-width="1.35"><path d="m3 3 6 2 5-2 7 2-8 5-5-2Z" fill="#9a5145" stroke="#ffb489"/><path d="m5 13 3-3 4 4-5 4zm10 4 3-5 4 5-3 4zm-6 5 3-4 2 4Z" fill="#fd7842" stroke="#ffd17f"/></g>',
  summon: '<path d="M7.5 9C6 8 4.5 6 4.5 3.5 7 4 8.8 5.2 9.8 6.6M16.5 9c1.5-1 3-3 3-5.5-2.5.5-4.3 1.7-5.3 3.1"/><path d="M12 6a6 6 0 0 0-6 6c0 2 .9 3.5 2.2 4.5V19h7.6v-2.5A5.7 5.7 0 0 0 18 12a6 6 0 0 0-6-6z"/><circle cx="9.7" cy="12" r="1"/><circle cx="14.3" cy="12" r="1"/><path d="M10.5 19v-1.5M13.5 19v-1.5"/>',
  // --- resources / chrome
  gold: '<g stroke-width="1.35"><path fill="#b46116" d="M3 7v10q9 7 18 0V7"/><path d="M3 12q9 7 18 0M3 15q9 7 18 0" stroke="#ffca58"/><ellipse fill="#ffcc56" stroke="#fff1a0" cx="12" cy="7" rx="9" ry="4"/><path d="m8 7 4-2 4 2-4 2z" fill="#ae541b" stroke="none"/></g>',
  mana: '<g stroke-width="1.35"><path d="M12 1 20 10 12 23 4 10Z" fill="#3363d6" stroke="#b6f6ff"/><path fill="#51d8ff" stroke="none" d="M12 2v19L5 10z"/><path d="M4 10h16M12 2 9 10l3 11 3-11z" stroke="#bcf9ff"/><path stroke="#fff" d="M19 2v5m-2-2.5h4"/></g>',
  heart: '<g stroke-width="1.35"><path fill="#891535" d="m2 10 5-6 5 2 5-2 5 6-10 12z" stroke="#ffd397"/><path fill="#fc4955" d="M2 10h20L12 21Z" stroke="none"/><path d="m7 4 5 17 5-17M2 10h20" stroke="#ff9c87"/><path d="M4 9 7 6m9 0 3 2" stroke="#fff0ce" stroke-width="2"/></g>',
  payday: '<g stroke-width="1.35"><path d="M6 4h12l-1 4-5 4 5 4 1 4H6l1-4 5-4-5-4z" fill="#342542"/><path d="M9 7h6l-3 3zm-1 12 4-4 4 4z" fill="#ffbf49" stroke="#ffe394"/><path d="M5 3h14M5 21h14" stroke-width="3" stroke="#c18c4c"/></g>',
  minions: '<g stroke-width="1.35"><path d="M8 7 2 2l1 8 3 3 1 6 5 3 5-3 1-6 3-3 1-8-6 5-4-2Z" fill="#624589" stroke="#e1baff"/><path d="m7 12 3 2m7-2-3 2" stroke="#ffda65" stroke-width="2.5"/><path d="M10 18h4" stroke="#f6dccc"/></g>',
  build: '<g stroke-width="1.35"><path d="m3 19 13-13 3 3L6 22z" fill="#874123" stroke="#ffd08a"/><path d="m8 6 4-4 10 10-4 4z" stroke="#dfebff" fill="#687993"/><path d="m12 10 4-4" stroke="#ffcd72" stroke-width="3"/></g>',
  spells: '<g stroke-width="1.35"><path fill="#513686" stroke="#e2b6ff" d="M2 5Q9 4 12 8q3-4 10-3v14q-6-1-10 2-4-3-10-2Z"/><path d="M12 8v12M5 9l4 1m-4 3 4 1m7-2 2-3 2 3-2 3Z" stroke="#ffdf91"/></g>',
  roster: '<g stroke-width="1.35"><path d="M4 3h16v18H4z" fill="#764931" stroke="#ffd79f"/><path d="M2 7h4m-4 5h4m-4 5h4" stroke="#fbd66c" stroke-width="2"/><path d="M9 8l4 2 4-2-1 7-3 2-3-2z" fill="#31a38f" stroke="#cefff3"/></g>',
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
