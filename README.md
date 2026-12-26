# Underkeep — Phase 1

Original-IP dungeon management game inspired by **Dungeon Keeper 2** (3D). Dark-fantasy keeper sim: dig, claim, fortify, build rooms, attract minions, and crush heroes. Protect the **Dungeon Heart**.

## Play online

**https://machine10101-vibes.github.io/underkeep/?v=pass7.4**

Pass 7.4: Temple prayer/mood/talisman, Combat Pit veteran leveling, creature roster sheet, flee & drag wounded to Lair (keeps Prison/Torture/Graveyard/efficiency + prior systems).

Works on desktop and phones (touch controls).

## Run locally

```bash
cd game   # or repo root if checked out flat
npm install
npm run dev
```

Open the URL Vite prints (default `http://localhost:5173/underkeep/`).

Production build:

```bash
npm run build
npm run preview
```

`vite` `base` is `/underkeep/` for GitHub Pages project hosting.

## Desktop controls

| Input | Action |
|-------|--------|
| **LMB** | Use tool · Hand: pick up · empty+selection: attack-move · shift-click: multi-select |
| **RMB** | Slap creature · Cancel tile mark · Drop held creature |
| **Space** | Drop held creature |
| **WASD / Arrows** | Pan camera |
| **Mouse wheel** | Zoom |
| **[ / ]** or **middle-drag** | Rotate camera |
| **Home** | Centre on the Dungeon Heart |
| **Z** / **X** | Pause · cycle game speed (1× / 2× / 3×) |
| **1** | Hand / Select (shift-click / drag-box multi-select) |
| **2** | Dig mark |
| **3** | Claim mark |
| **4** | Fortify mark |
| **5–0** | Rooms: Treasury, Lair, Hatchery, Training, Library, Portal |
| **Q** | Create Scrabbler (gold; cost scales) |
| **E** | Speed Burst (mana) — haste all minions |
| **R** | Lightning (mana) — strike nearest hero |
| **T** | Heal (mana; Library research unlock) |
| **P** | Possess (mana) — FP control one minion; Esc exits |
| **B** / **N** | Wooden / Stone bridge over lava or water |
| **U** | Workshop room |
| **J** / **K** / **H** | Prison / Torture Chamber / Graveyard |
| **M** / **C** | Temple / Combat Pit |
| **O** / **F** / **Y** | Door / Sentry turret / Rally flag |
| **L** | Creature roster sheet |

## Mobile / touch controls

| Gesture | Action |
|---------|--------|
| **Tap** | Same as left-click — use tool / pick up with Hand |
| **Long-press** (~0.45s) | Same as right-click — slap / cancel mark / drop |
| **Two-finger tap** | Same as right-click |
| **One-finger drag** (Hand on empty ground) | Pan camera |
| **One-finger drag** (Dig/Claim/etc.) | Paint marks / place rooms |
| **Pinch** | Zoom |
| **Pan pad** (✥ bottom-right) | Dedicated camera pan zone |
| **HUD buttons** | Tools & spells (Create Worker / Speed / Lightning) — large touch targets |

Browser page scroll/zoom on the game is disabled (`touch-action: none`, viewport `user-scalable=no`). Safe-area insets apply on notched phones.

Dropping a creature into a fight **stuns** them briefly (DK2-style).

## Phase 1 loop

1. Mark earth/gold for digging; Scrabblers dig & mine.
2. Mark dirt to **claim**; claimed tiles regenerate **mana**.
3. Fortify adjacent earth walls.
4. Build rooms on claimed tiles (costs gold).
5. Place a **Portal**; attract **Skitterwing**, **Rattlekin**, **Emberling** when thresholds are met.
6. Minions sleep (Lair), eat (Hatchery), train (Training).
7. Hero waves march toward the Heart (first at 4:00, growing each time, a Champion leads the last) — **survive 5 waves** OR bank **6000 gold** to win. The Heart has 600 HP and slowly heals when no hero is near.
8. **Fog of war** — unexplored tiles stay dark until dig/claim / LOS from claimed land.
9. Idle Scrabblers **auto-fortify** soft earth walls adjacent to claimed territory (rock stays impassable). Fortified walls can still be dug out, just slowly.
10. **Workshop** — Scrabblers craft free door/Sentry kits (or discounted gold builds).
11. **Minimap** — explored/claimed overview with Heart marker.
10. **Lava** burns non-resistant units; Scrabblers will not path across — build **wooden/stone bridges**.
11. **Possess** a minion (mana) for temporary FP steering; Esc returns to Keeper view.
12. **Payday** drains wages from the Treasury; empty coffers crash moods.
13. **Treasury capacity** — the Heart holds 1500 gold; every Treasury tile adds 450.
14. **Lair beds cap your army** — the Portal only sends minions while there is a free bed.
15. **Doors** let your minions through but stop heroes until they batter them down (220 HP). **Sentries** are permanent turrets that shoot any hero in sight.
16. **Ranged units** (Emberling, Gravemage, Hero Archer) fire projectiles and need line of sight.
17. **Prison → Torture / Graveyard** — knocked-out heroes are dragged to the Prison, converted in the Torture Chamber, or left to starve and rise as Bonewretches.

## Stack

Vite + TypeScript + Three.js. Everything is procedural — no external art assets:

- `src/rendering/pbr.ts` — tileable PBR surface sets (albedo / normal / roughness-metalness / emissive).
- `src/rendering/terrain.ts` — chunked terrain mesher (8×8 tile chunks, only changed chunks rebuild).
- `src/rendering/props.ts` — room furniture, doors, turrets, bridges, the Heart pedestal.
- `src/rendering/creatureRigs.ts` — jointed, animated creature models (`dev/rigs.html` is a viewer).
- `src/rendering/fx.ts` — pooled GPU particles, projectiles, lightning.
- `src/rendering/DungeonRenderer.ts` — lighting, post-processing (MSAA, bloom, ACES tone mapping), quality tiers. Add `?q=high|medium|low` to the URL to lock a tier; otherwise it adapts to frame rate.

## Roster (original names)

| Role | Name |
|------|------|
| Worker | Scrabbler |
| Scout flyer | Skitterwing |
| Early melee | Rattlekin |
| Fire unit | Emberling |
