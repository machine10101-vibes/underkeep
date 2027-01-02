import { DoorState, MapLayout, MarkType, RoomType, TILE_SIZE, Tile, TileKind, TrapType, Vec2, isDiggableKind } from './types';

const GATE_DISTANCE = 16;
const STARTER_ROAD_END = 8;

export class Grid {
  readonly width: number;
  readonly height: number;
  readonly tiles: Tile[];
  heartPos: Vec2 = { x: 0, y: 0 };
  /** Center of the map-placed Portal chamber (DK2: found, not built). */
  portalPos: Vec2 = { x: 0, y: 0 };
  /** Approach arch the hero parties march through. */
  gatePos: Vec2 = { x: 0, y: 0 };
  /** Basin opens north, the Cleft east, the Stair south. */
  layout: MapLayout = 'basin';
  /** One step from the gate toward the Heart. */
  gateForward: Vec2 = { x: 0, y: 1 };

  constructor(width = 48, height = 48) {
    this.width = width;
    this.height = height;
    this.tiles = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        this.tiles.push({
          x,
          y,
          kind: TileKind.Earth,
          room: RoomType.None,
          mark: MarkType.None,
          fortified: false,
          goldAmount: 0,
          claimedProgress: 0,
          digProgress: 0,
          torch: false,
          door: DoorState.None,
          trap: TrapType.None,
          rally: false,
          explored: false,
        });
      }
    }
    this.layout = this.pickLayout();
    this.generate();
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  get(x: number, y: number): Tile | null {
    if (!this.inBounds(x, y)) return null;
    return this.tiles[this.idx(x, y)];
  }

  worldToTile(wx: number, wz: number): Vec2 {
    return {
      x: Math.floor(wx / TILE_SIZE + this.width / 2),
      y: Math.floor(wz / TILE_SIZE + this.height / 2),
    };
  }

  tileToWorld(x: number, y: number): { x: number; z: number } {
    return {
      x: (x - this.width / 2 + 0.5) * TILE_SIZE,
      z: (y - this.height / 2 + 0.5) * TILE_SIZE,
    };
  }

  private pickLayout(): MapLayout {
    try {
      const forced = localStorage.getItem('underkeep-layout');
      if (forced === 'basin' || forced === 'cleft' || forced === 'stair') {
        localStorage.removeItem('underkeep-layout');
        return forced;
      }
    } catch {
      /* private mode */
    }
    const roll = Math.random();
    if (roll < 1 / 3) return 'stair';
    if (roll < 2 / 3) return 'cleft';
    return 'basin';
  }

  /** Far tile of the starter road, and the chamber tile that opens onto it. */
  private approach(distance = GATE_DISTANCE): { gate: Vec2; mouthDx: number; mouthDy: number } {
    const cx = this.heartPos.x;
    const cy = this.heartPos.y;
    if (this.layout === 'cleft') {
      return { gate: { x: Math.min(this.width - 4, cx + distance), y: cy }, mouthDx: 3, mouthDy: 0 };
    }
    if (this.layout === 'stair') {
      return { gate: { x: cx, y: Math.min(this.height - 4, cy + distance) }, mouthDx: 0, mouthDy: 3 };
    }
    return { gate: { x: cx, y: Math.max(3, cy - distance) }, mouthDx: 0, mouthDy: -3 };
  }

  private generate(): void {
    const cx = Math.floor(this.width / 2);
    const cy = Math.floor(this.height / 2);
    this.heartPos = { x: cx, y: cy };

    // Border rock
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const t = this.get(x, y)!;
        if (x < 2 || y < 2 || x >= this.width - 2 || y >= this.height - 2) {
          t.kind = TileKind.Rock;
        }
      }
    }

    // Gold veins
    for (let i = 0; i < 14; i++) {
      let gx = 4 + Math.floor(Math.random() * (this.width - 8));
      let gy = 4 + Math.floor(Math.random() * (this.height - 8));
      const len = 4 + Math.floor(Math.random() * 8);
      for (let j = 0; j < len; j++) {
        const t = this.get(gx, gy);
        if (t && t.kind === TileKind.Earth) {
          t.kind = TileKind.Gold;
          t.goldAmount = 200 + Math.floor(Math.random() * 300);
        }
        gx += Math.floor(Math.random() * 3) - 1;
        gy += Math.floor(Math.random() * 3) - 1;
        gx = Math.max(3, Math.min(this.width - 4, gx));
        gy = Math.max(3, Math.min(this.height - 4, gy));
      }
    }

    // Inland rock outcrops (cool gray, taller) so Rock ≠ Earth at overview
    for (let i = 0; i < 8; i++) {
      let rx = 5 + Math.floor(Math.random() * (this.width - 10));
      let ry = 5 + Math.floor(Math.random() * (this.height - 10));
      // keep clear of heart area
      if (Math.abs(rx - cx) < 7 && Math.abs(ry - cy) < 7) continue;
      const blob = 2 + Math.floor(Math.random() * 3);
      for (let dy = -blob; dy <= blob; dy++) {
        for (let dx = -blob; dx <= blob; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > blob) continue;
          const t = this.get(rx + dx, ry + dy);
          if (t && t.kind === TileKind.Earth) {
            t.kind = TileKind.Rock;
            t.goldAmount = 0;
          }
        }
      }
    }

    // Starting chamber around heart
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const t = this.get(cx + dx, cy + dy);
        if (!t) continue;
        if (dx === 0 && dy === 0) {
          t.goldAmount = 0;
          t.kind = TileKind.Heart;
          t.room = RoomType.None;
          continue;
        }
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        if (dist <= 2) {
          t.goldAmount = 0;
          t.kind = TileKind.Claimed;
          t.claimedProgress = 1;
        } else if (dist === 3) {
          const approach = this.approach();
          const mouth = dx === approach.mouthDx && dy === approach.mouthDy;
          if (mouth) {
            t.goldAmount = 0;
            t.kind = TileKind.Claimed;
            t.claimedProgress = 1;
          }
        }
      }
    }

    this.openApproach();

    // Mirror both veins away from the gate road. Keep all 16 tiles
    // connected to a dig face even when an outcrop reaches the perimeter.
    const goldX = this.layout === 'cleft' ? -1 : 1;
    const goldY = this.layout === 'stair' ? -1 : 1;
    const paintGold = (dx: number, dy: number, amount: number) => {
      const x = cx + dx * goldX, y = cy + dy * goldY;
      if (x < 2 || y < 2 || x >= this.width-2 || y >= this.height-2) return;
      const t = this.get(x,y)!;
      if (t.kind === TileKind.Earth || t.kind === TileKind.Gold || t.kind === TileKind.Rock) {
        t.kind = TileKind.Gold;
        t.goldAmount = Math.max(t.goldAmount, amount);
        t.fortified = false;
      }
    };
    for (let i = 0; i < 5; i++) paintGold(i - 1, 3, 380 + i * 30);
    for (let i = 0; i < 4; i++) paintGold(i, 4, 320 + i * 40);
    for (let i = 0; i < 4; i++) paintGold(3, i - 1, 360 + i * 25);
    for (let i = 0; i < 3; i++) paintGold(4, i, 300 + i * 35);

    // Lava river / pools (west of heart) — distinct from gold veins
    this.paintHazardBlob(cx - 10, cy + 2, 3, TileKind.Lava);
    this.paintHazardBlob(cx - 12, cy - 1, 2, TileKind.Lava);
    // Thin lava seam south-east for bridge demos
    for (let i = 0; i < 5; i++) {
      const t = this.get(cx + 6 + (i % 2), cy + 6 + Math.floor(i / 2));
        if (t && (t.kind === TileKind.Earth || t.kind === TileKind.Gold)) {
          t.kind = TileKind.Lava;
          t.goldAmount = 0;
          t.fortified = false;
        }
    }
    // Small water moat pocket north-west
    this.paintHazardBlob(cx - 8, cy - 8, 2, TileKind.Water);

    // Gem seam — infinite gold, east of the plaza (after hazards so lava cannot eat it)
    {
      const gx = Math.min(this.width - 6, cx + 9);
      const gy = Math.max(4, cy + 1);
      // Reserve one diggable approach. A rock blob can otherwise seal
      // the entire seam or replace it before the first worker spawns.
      for (let x = cx + 3; x < gx; x++) {
        const t = this.get(x, gy);
        if (t?.kind === TileKind.Rock) t.kind = TileKind.Earth;
      }
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
        [2, 0],
      ] as const) {
        const t = this.get(gx + dx, gy + dy);
        if (t && (t.kind === TileKind.Earth || t.kind === TileKind.Gold || t.kind === TileKind.Rock)) {
          t.kind = TileKind.Gem;
          t.goldAmount = 9999;
          t.fortified = false;
        }
      }
    }

    // Neutral Portal chamber — buried in the earth; the Keeper must dig to it
    this.placeMapPortal();
    this.placeHeroGate();

    // Place a few torches on claimed tiles near walls
    this.refreshTorches();
    this.seedExploration();
  }

  /**
   * DK2 Portal: a 3×3 gateway found on the map, never built.
   * Picked at random among legal chambers, then buried until the Keeper digs in.
   */
  private placeMapPortal(): void {
    const hx = this.heartPos.x;
    const hy = this.heartPos.y;
    const candidates: Vec2[] = [];
    for (let y = 4; y < this.height - 4; y++) {
      for (let x = 4; x < this.width - 4; x++) {
        if (Math.max(Math.abs(x - hx), Math.abs(y - hy)) < 8) continue;
        if (this.portalChamberFits(x, y)) candidates.push({ x, y });
      }
    }
    if (candidates.length) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      this.carvePortalChamber(pick.x, pick.y);
      this.portalPos = pick;
      return;
    }
    const fallback = { x: Math.max(5, hx - 10), y: Math.max(5, Math.min(this.height - 6, hy)) };
    this.carvePortalChamber(fallback.x, fallback.y);
    this.portalPos = fallback;
  }

  /** Keep the original owned floor count. A neutral passage leads to a
   * three-wide formation area. Its narrow middle clears the Cleft gem seam. */
  private openApproach(): void {
    const { gate } = this.approach();
    const { x, y } = this.heartPos;
    const dx = Math.sign(gate.x - x), dy = Math.sign(gate.y - y);
    const length = Math.abs(gate.x - x) + Math.abs(gate.y - y);
    for (let step = 4; step <= length; step++) {
      const width = step <= STARTER_ROAD_END || step >= length - 4 ? 1 : 0;
      for (let side = -width; side <= width; side++) {
        const t = this.get(x + step * dx - side * dy, y + step * dy + side * dx);
        if (!t) continue;
        const owned = step < STARTER_ROAD_END || (step === STARTER_ROAD_END && side !== 0);
        t.kind = owned ? TileKind.Claimed : TileKind.Dirt;
        t.claimedProgress = owned ? 1 : 0;
        // Keep idle imps home until the keeper marks the approach for claiming.
        if (!owned && (step !== length || side !== 0)) t.claimOrder = 'canceled';
        t.goldAmount = 0;
        t.fortified = false;
      }
    }
  }

  /**
   * The Hero Gate sits at the mouth of the starter corridor.
   * Basin: north. The Cleft: east. The Stair: south.
   */
  private placeHeroGate(): void {
    const { gate } = this.approach();
    const x = gate.x;
    const y = gate.y;
    const t = this.get(x, y);
    if (!t || t.kind === TileKind.Heart) {
      this.aimGate();
      return;
    }
    t.kind = TileKind.HeroGate;
    t.room = RoomType.None;
    t.fortified = false;
    t.goldAmount = 0;
    t.mark = MarkType.None;
    t.door = DoorState.None;
    t.trap = TrapType.None;
    t.explored = true;
    this.gatePos = { x, y };
    this.aimGate();
  }

  /** Old saves have no arch. Stamp the approach mouth when that tile is still open floor. */
  restoreHeroGate(): void {
    const existing = this.tiles.find((t) => t.kind === TileKind.HeroGate);
    if (existing) {
      existing.room = RoomType.None;
      existing.fortified = false;
      existing.explored = true;
      this.gatePos = { x: existing.x, y: existing.y };
      this.aimGate();
      return;
    }
    // Maps predating arches only have the short starter road.
    const { gate } = this.approach(STARTER_ROAD_END);
    const x = gate.x;
    const y = gate.y;
    const t = this.get(x, y);
    if (
      t &&
      t.room === RoomType.None && !t.fortified && !t.rally &&
      t.door === DoorState.None && t.trap === TrapType.None && t.mark === MarkType.None &&
      (t.kind === TileKind.Claimed || t.kind === TileKind.Dirt || t.kind === TileKind.Earth)
    ) {
      t.kind = TileKind.HeroGate;
      t.fortified = false;
      t.goldAmount = 0;
      t.explored = true;
      this.gatePos = { x, y };
      this.aimGate();
      return;
    }
    this.gatePos = { x: 0, y: 0 };
    this.aimGate();
  }

  private aimGate(): void {
    const dx = this.heartPos.x - this.gatePos.x;
    const dy = this.heartPos.y - this.gatePos.y;
    if (this.gatePos.x === 0 && this.gatePos.y === 0) {
      this.gateForward = { x: 0, y: 1 };
      return;
    }
    if (Math.abs(dx) >= Math.abs(dy)) this.gateForward = { x: Math.sign(dx) || 1, y: 0 };
    else this.gateForward = { x: 0, y: Math.sign(dy) || 1 };
  }

  private portalChamberFits(cx: number, cy: number): boolean {
    const hx = this.heartPos.x;
    const hy = this.heartPos.y;
    if (Math.max(Math.abs(cx - hx), Math.abs(cy - hy)) < 8) return false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const t = this.get(cx + dx, cy + dy);
        if (!t) return false;
        if (t.kind === TileKind.Heart || t.kind === TileKind.Rock || t.kind === TileKind.Gem) return false;
        // A neutral road is walkable too. Keep the buried portal off its
        // surface and behind at least one wall until the player digs in.
        if (t.kind === TileKind.Claimed || t.kind === TileKind.Dirt) return false;
        if (this.neighbors4(t.x,t.y).some(n => n.kind === TileKind.Dirt || n.kind === TileKind.Claimed)) return false;
        if (t.kind === TileKind.Lava || t.kind === TileKind.Water) return false;
        if (t.room !== RoomType.None) return false;
      }
    }
    return true;
  }

  private carvePortalChamber(cx: number, cy: number): boolean {
    const cells: Tile[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const t = this.get(cx + dx, cy + dy);
        if (!t) return false;
        if (t.kind === TileKind.Heart || t.kind === TileKind.Rock || t.kind === TileKind.Gem) return false;
        if (t.kind === TileKind.Claimed) return false;
        cells.push(t);
      }
    }
    for (const t of cells) {
      t.kind = TileKind.Dirt;
      t.room = RoomType.Portal;
      t.goldAmount = 0;
      t.fortified = false;
      t.digProgress = 0;
      t.claimedProgress = 0;
      t.mark = MarkType.None;
      t.explored = false;
      t.door = DoorState.None;
      t.trap = TrapType.None;
      t.rally = false;
    }
    return true;
  }

  /** Carve a soft blob of lava/water into diggable earth (keeps clear of heart). */
  private paintHazardBlob(cx: number, cy: number, radius: number, kind: TileKind.Lava | TileKind.Water): void {
    const hx = this.heartPos.x;
    const hy = this.heartPos.y;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius + 0.5) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (Math.abs(x - hx) < 5 && Math.abs(y - hy) < 5) continue;
        const t = this.get(x, y);
        if (!t) continue;
        if (t.kind === TileKind.Earth || t.kind === TileKind.Gold) {
          t.kind = kind;
          t.goldAmount = 0;
          t.fortified = false;
          t.digProgress = 0;
          t.room = RoomType.None;
        }
      }
    }
  }

  refreshTorches(): void {
    for (const t of this.tiles) t.torch = false;
    for (const t of this.tiles) {
      if (t.kind !== TileKind.Claimed && t.kind !== TileKind.Dirt && t.kind !== TileKind.Heart) continue;
      if ((t.x + t.y) % 4 !== 0) continue;
      // near a solid wall
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        const n = this.get(t.x + dx, t.y + dy);
        if (n && (isDiggableKind(n.kind) || n.kind === TileKind.Rock || n.fortified)) {
          t.torch = true;
          break;
        }
      }
    }
  }

  isSolid(x: number, y: number): boolean {
    const t = this.get(x, y);
    if (!t) return true;
    return (
      isDiggableKind(t.kind) ||
      t.kind === TileKind.Rock ||
      t.fortified
    );
  }

  isHazard(x: number, y: number): boolean {
    const t = this.get(x, y);
    return !!t && (t.kind === TileKind.Lava || t.kind === TileKind.Water);
  }

  isBridge(x: number, y: number): boolean {
    const t = this.get(x, y);
    return !!t && (t.kind === TileKind.BridgeWood || t.kind === TileKind.BridgeStone);
  }

  /**
   * Default walkable floors. Lava/water are NOT walkable for Scrabblers (block pathing).
   * Pass allowHazard for heat-resistant / flyers / combat units that can risk crossing.
   */
  isWalkable(x: number, y: number, opts?: { allowHazard?: boolean }): boolean {
    const t = this.get(x, y);
    if (!t || t.fortified) return false;
    if (
      t.kind === TileKind.Dirt ||
      t.kind === TileKind.Claimed ||
      t.kind === TileKind.Heart ||
      t.kind === TileKind.HeroGate ||
      t.kind === TileKind.BridgeWood ||
      t.kind === TileKind.BridgeStone
    ) {
      return true;
    }
    if (opts?.allowHazard && (t.kind === TileKind.Lava || t.kind === TileKind.Water)) {
      return true;
    }
    return false;
  }

  /** Bridge must sit on lava/water and touch an existing walkable tile. */
  canPlaceBridge(x: number, y: number): boolean {
    const t = this.get(x, y);
    if (!t) return false;
    if (t.kind !== TileKind.Lava && t.kind !== TileKind.Water) return false;
    return this.neighbors4(x, y).some(
      (n) =>
        !n.fortified &&
        (n.kind === TileKind.Dirt ||
          n.kind === TileKind.Claimed ||
          n.kind === TileKind.Heart ||
          n.kind === TileKind.HeroGate ||
          n.kind === TileKind.BridgeWood ||
          n.kind === TileKind.BridgeStone)
    );
  }

  isDiggable(x: number, y: number): boolean {
    const t = this.get(x, y);
    if (!t) return false;
    if (!isDiggableKind(t.kind)) return false;
    // Player Dig marks tear down auto-fortified earth so the opening excavation can happen
    if (t.fortified && t.mark !== MarkType.Dig) return false;
    return true;
  }

  countClaimed(): number {
    let n = 0;
    for (const t of this.tiles) {
      if (t.kind === TileKind.Claimed || t.kind === TileKind.Heart) n++;
    }
    return n;
  }

  countRoom(room: RoomType): number {
    let n = 0;
    for (const t of this.tiles) if (t.room === room) n++;
    return n;
  }

  /** Claimed tiles of a room — unclaimed map Portals do not count. */
  countClaimedRoom(room: RoomType): number {
    let n = 0;
    for (const t of this.tiles) {
      if (t.room === room && t.kind === TileKind.Claimed) n++;
    }
    return n;
  }

  hasClaimedPortal(): boolean {
    return this.countClaimedRoom(RoomType.Portal) > 0;
  }

  /** Recompute the gateway center from Portal tiles (save restore / extra chambers). */
  restorePortalPos(): void {
    const pts = this.tiles.filter((t) => t.room === RoomType.Portal);
    if (!pts.length) {
      this.portalPos = { x: 0, y: 0 };
      return;
    }
    const minX = Math.min(...pts.map((t) => t.x));
    const maxX = Math.max(...pts.map((t) => t.x));
    const minY = Math.min(...pts.map((t) => t.y));
    const maxY = Math.max(...pts.map((t) => t.y));
    // Separate chambers can leave the bounding-box centre in solid rock.
    const distance = (t: Tile) => Math.hypot(t.x - (minX + maxX)/2, t.y - (minY + maxY)/2);
    const center = pts.reduce((a,b) => distance(b) < distance(a) ? b : a);
    this.portalPos = { x: center.x, y: center.y };
  }

  /** Only orthogonally joined tiles share staff and local room bonuses. */
  roomTiles(start: Tile, seen = new Set<Tile>()): Set<Tile> {
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const t = stack.pop()!;
      for (const n of this.neighbors4(t.x, t.y)) {
        if (n.room === start.room && !seen.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
    return seen;
  }

  largestContiguousRoom(room: RoomType): number {
    if (room === RoomType.None) return 0;
    const seen = new Set<Tile>();
    let best = 0;
    for (const t of this.tiles) {
      if (t.room !== room || seen.has(t)) continue;
      const before = seen.size;
      this.roomTiles(t,seen);
      best = Math.max(best,seen.size-before);
    }
    return best;
  }

  /** Flood outward in walking distance, stopping as soon as the caller finds a seat. */
  *reachableTiles(sx: number, sy: number, opts: { allowHazard?: boolean; forHero?: boolean }): Generator<Tile> {
    const start = this.get(Math.round(sx), Math.round(sy));
    if (!start) return;
    const seen = new Uint8Array(this.tiles.length);
    const queue = [start];
    seen[start.y * this.width + start.x] = 1;
    for (let i = 0; i < queue.length; i++) {
      const tile = queue[i];
      if (this.isWalkable(tile.x, tile.y, opts)) yield tile;
      for (const next of this.neighbors4(tile.x, tile.y)) {
        const index = next.y * this.width + next.x;
        if (seen[index]) continue;
        seen[index] = 1;
        if (opts.forHero && this.blocksHero(next.x, next.y)) continue;
        if (this.isWalkable(next.x, next.y, opts)) queue.push(next);
      }
    }
  }

  neighbors4(x: number, y: number): Tile[] {
    const out: Tile[] = [];
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const t = this.get(x + dx, y + dy);
      if (t) out.push(t);
    }
    return out;
  }


  /** True if a diggable tile has at least one orthogonal walkable neighbor. */
  isReachableSolid(x: number, y: number): boolean {
    return this.neighbors4(x, y).some((t) => this.isWalkable(t.x, t.y));
  }

  /**
   * Open marked face a Scrabbler may chip.
   * Only tagged earth/gold/gem is legal — never an unmarked neighbor
   * used as a shortcut tunnel.
   */
  findDiggableFace(x: number, y: number): Vec2 | null {
    const start = this.get(x, y);
    if (!start || !isDiggableKind(start.kind) || start.mark !== MarkType.Dig) return null;
    if (this.isReachableSolid(x, y)) return { x, y };
    const seen = new Set<string>([`${x},${y}`]);
    const q: Vec2[] = [{ x, y }];
    let guard = 0;
    while (q.length && guard++ < 256) {
      const cur = q.shift()!;
      for (const n of this.neighbors4(cur.x, cur.y)) {
        const key = `${n.x},${n.y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!isDiggableKind(n.kind) || n.mark !== MarkType.Dig) continue;
        if (n.fortified && n.mark !== MarkType.Dig) continue;
        if (this.isReachableSolid(n.x, n.y)) return { x: n.x, y: n.y };
        q.push({ x: n.x, y: n.y });
      }
    }
    return null;
  }

  /** Tiles workers may chip: only blocks the Keeper tagged Dig. */
  activeDigWorkKeys(): Set<string> {
    const keys = new Set<string>();
    for (const t of this.tiles) {
      if (t.mark !== MarkType.Dig || !isDiggableKind(t.kind)) continue;
      keys.add(`${t.x},${t.y}`);
    }
    return keys;
  }

  hasAdjacentClaimed(x: number, y: number): boolean {
    return this.neighbors4(x, y).some(
      (t) => t.kind === TileKind.Claimed || t.kind === TileKind.Heart || t.kind === TileKind.HeroGate
    );
  }

  /** Trace cell boundaries in order. At an exact corner both sides must
   * be blocked to stop a shot. Endpoints themselves are valid targets. */
  hasLineOfSight(x0: number, y0: number, x1: number, y1: number): boolean {
    let x = Math.round(x0), y = Math.round(y0);
    const tx = Math.round(x1), ty = Math.round(y1);
    if (!this.inBounds(x,y) || !this.inBounds(tx,ty)) return false;
    const dx = Math.abs(tx-x), dy = Math.abs(ty-y);
    const sx = Math.sign(tx-x), sy = Math.sign(ty-y);
    const solid = (i: number,j: number) => {
      const t = this.get(i,j);
      return !t || t.fortified || t.kind === TileKind.Rock || t.kind === TileKind.Wall ||
        t.door === DoorState.Closed || isDiggableKind(t.kind);
    };
    let crossX = dy, crossY = dx;
    while (x !== tx || y !== ty) {
      if (crossX === crossY) {
        if (solid(x+sx,y) && solid(x,y+sy)) return false;
        x += sx; y += sy; crossX += 2*dy; crossY += 2*dx;
      } else if (crossX < crossY) {
        x += sx; crossX += 2*dy;
      } else {
        y += sy; crossY += 2*dx;
      }
      if ((x !== tx || y !== ty) && solid(x,y)) return false;
    }
    return true;
  }

  /** True if a closed door blocks heroes on this tile. Creatures may open/pass. */
  blocksHero(x: number, y: number): boolean {
    const t = this.get(x, y);
    return !!t && t.door === DoorState.Closed;
  }

  /** Corridor mouth / room-adjacent claimed tile suitable for a wooden door. */
  /**
   * A door belongs in a chokepoint: solid ground on both sides and floor to walk through.
   * (Anywhere looser and invaders simply stroll around it.)
   */
  canPlaceDoor(x: number, y: number): boolean {
    const t = this.get(x, y);
    if (!t || t.kind !== TileKind.Claimed) return false;
    if (t.door !== DoorState.None) return true; // Includes legacy room/door overlaps.
    if (t.room !== RoomType.None) return false;
    if (t.trap !== TrapType.None || t.rally) return false;
    const solid = (dx: number, dy: number): boolean => {
      const n = this.get(x + dx, y + dy);
      return !n || n.fortified || isDiggableKind(n.kind) || n.kind === TileKind.Rock || n.kind === TileKind.Wall;
    };
    const open = (dx: number, dy: number): boolean => {
      const n = this.get(x + dx, y + dy);
      return (
        !!n &&
        !n.fortified &&
        (n.kind === TileKind.Dirt ||
          n.kind === TileKind.Claimed ||
          n.kind === TileKind.Heart ||
          n.kind === TileKind.HeroGate ||
          n.kind === TileKind.BridgeWood ||
          n.kind === TileKind.BridgeStone)
      );
    };
    const acrossX = solid(-1, 0) && solid(1, 0) && (open(0, -1) || open(0, 1));
    const acrossY = solid(0, -1) && solid(0, 1) && (open(-1, 0) || open(1, 0));
    return acrossX || acrossY;
  }


  /**
   * Fog of war seed: claimed/heart/dirt known, plus orthogonal wall faces (LOS).
   * Far earth/rock stays dark until dig/claim expands territory.
   */
  seedExploration(): void {
    for (const t of this.tiles) t.explored = false;
    for (const t of this.tiles) {
      // Buried map Portals stay fogged — the Keeper must dig to the wound.
      if (t.room === RoomType.Portal) continue;
      if (
        t.kind === TileKind.Claimed ||
        t.kind === TileKind.Heart ||
        t.kind === TileKind.HeroGate ||
        t.kind === TileKind.Dirt
      ) {
        t.explored = true;
      }
    }
    // LOS: solids adjacent to claimed/heart are visible wall faces
    for (const t of this.tiles) {
      if (!t.explored) continue;
      if (t.room === RoomType.Portal) continue;
      if (
        t.kind !== TileKind.Claimed &&
        t.kind !== TileKind.Heart &&
        t.kind !== TileKind.HeroGate &&
        t.kind !== TileKind.Dirt
      ) {
        continue;
      }
      for (const n of this.neighbors4(t.x, t.y)) {
        n.explored = true;
      }
    }
  }

  /** Reveal a tile; returns true if newly explored. */
  revealTile(x: number, y: number): boolean {
    const t = this.get(x, y);
    if (!t || t.explored) return false;
    t.explored = true;
    return true;
  }

  /**
   * Reveal tile + Chebyshev neighborhood (dig/claim nearby).
   * Returns true if any tile newly explored.
   */
  revealAround(x: number, y: number, radius = 1): boolean {
    let changed = false;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (this.revealTile(x + dx, y + dy)) changed = true;
      }
    }
    return changed;
  }

  /** Peel fog in a disc. Sight only — rock stays rock. */
  revealArea(cx: number, cy: number, radius: number): boolean {
    let changed = false;
    const r2 = radius * radius;
    for (const t of this.tiles) {
      const dx = t.x - cx;
      const dy = t.y - cy;
      if (dx * dx + dy * dy > r2) continue;
      if (!t.explored) {
        t.explored = true;
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Expand LOS from all claimed/heart/dirt — call after claim or dig-open.
   * Cheap enough for coalesced rebuild path (not every chip).
   */
  revealFromTerritory(): boolean {
    let changed = false;
    for (const t of this.tiles) {
      if (t.room === RoomType.Portal && t.kind !== TileKind.Claimed) continue;
      if (
        t.kind !== TileKind.Claimed &&
        t.kind !== TileKind.Heart &&
        t.kind !== TileKind.HeroGate &&
        t.kind !== TileKind.Dirt
      ) {
        continue;
      }
      if (!t.explored) {
        t.explored = true;
        changed = true;
      }
      for (const n of this.neighbors4(t.x, t.y)) {
        if (!n.explored) {
          n.explored = true;
          changed = true;
        }
      }
    }
    return changed;
  }

  isExplored(x: number, y: number): boolean {
    const t = this.get(x, y);
    return !!t && t.explored;
  }

  /** A* pathfinding on walkable tiles (goal may be diggable solid when explicitly targeted). */
  findPath(
    sx: number,
    sy: number,
    gx: number,
    gy: number,
    opts?: { forHero?: boolean; allowHazard?: boolean; blocked?: Set<number> }
  ): Vec2[] | null {
    sx = Math.round(sx);
    sy = Math.round(sy);
    gx = Math.round(gx);
    gy = Math.round(gy);
    if (!this.inBounds(sx, sy) || !this.inBounds(gx, gy)) return null;
    if (sx === gx && sy === gy) return [{ x: gx, y: gy }];

    const key = (x: number, y: number) => y * this.width + x;
    const open: { x: number; y: number; f: number }[] = [{ x: sx, y: sy, f: 0 }];
    const came = new Map<number, number>();
    const gScore = new Map<number, number>();
    gScore.set(key(sx, sy), 0);
    const closed = new Set<number>();
    const h = (x: number, y: number) => Math.abs(x - gx) + Math.abs(y - gy);
    const forHero = !!opts?.forHero;
    const allowHazard = !!opts?.allowHazard;
    const blocked = opts?.blocked;
    const passable = (nx: number, ny: number): boolean => {
      if (blocked && blocked.has(key(nx, ny)) && !(nx === gx && ny === gy)) return false;
      if (forHero && this.blocksHero(nx, ny)) return false;
      if (this.isWalkable(nx, ny, { allowHazard })) return true;
      // Allow stepping onto diggable goal only (stand-in for adjacent jobs uses walkable goals)
      if (nx === gx && ny === gy && this.isDiggable(nx, ny)) return true;
      if (nx === gx && ny === gy && (nx === this.heartPos.x && ny === this.heartPos.y)) return true;
      return false;
    };
    const stepCost = (nx: number, ny: number): number => {
      const t = this.get(nx, ny);
      if (!t) return 1;
      if (t.kind === TileKind.Lava) return 4; // slow / discourage
      if (t.kind === TileKind.Water) return 3;
      return 1;
    };

    let guard = 0;
    while (open.length && guard++ < 5000) {
      open.sort((a, b) => a.f - b.f);
      const cur = open.shift()!;
      const ck = key(cur.x, cur.y);
      if (closed.has(ck)) continue;
      closed.add(ck);
      if (cur.x === gx && cur.y === gy) {
        const path: Vec2[] = [{ x: gx, y: gy }];
        let k = ck;
        while (came.has(k)) {
          const prev = came.get(k)!;
          path.push({ x: prev % this.width, y: Math.floor(prev / this.width) });
          k = prev;
        }
        path.reverse();
        return path;
      }
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (!this.inBounds(nx, ny) || !passable(nx, ny)) continue;
        const nk = key(nx, ny);
        if (closed.has(nk)) continue;
        const tent = (gScore.get(ck) ?? Infinity) + stepCost(nx, ny);
        if (tent < (gScore.get(nk) ?? Infinity)) {
          came.set(nk, ck);
          gScore.set(nk, tent);
          open.push({ x: nx, y: ny, f: tent + h(nx, ny) });
        }
      }
    }
    return null;
  }

  /** Path to a tile adjacent to target (for digging/mining/fortify) */
  findPathAdjacent(
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    opts?: { forHero?: boolean; allowHazard?: boolean }
  ): Vec2[] | null {
    let best: Vec2[] | null = null;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const ax = tx + dx;
      const ay = ty + dy;
      if (!this.isWalkable(ax, ay, { allowHazard: !!opts?.allowHazard })) continue;
      if (opts?.forHero && this.blocksHero(ax, ay)) continue;
      const p = this.findPath(sx, sy, ax, ay, opts);
      if (p && (!best || p.length < best.length)) best = p;
    }
    return best;
  }
}
