// The four arrow buttons are also one continuous touch surface. Pointer capture
// keeps a sliding thumb out of the map's painting and pinch handlers.
export class DirectionPad {
  x = 0;
  y = 0;
  private owner: number | null = null;
  private sampled = false;
  private centerTap = false;
  private startedAt = 0;
  speed = 1;
  onHome?: () => void;
  private directions = [
    { name: 'up', x: 0, y: -1 }, { name: 'right', x: 1, y: 0 },
    { name: 'down', x: 0, y: 1 }, { name: 'left', x: -1, y: 0 },
  ];
  private buttons: HTMLButtonElement[];
  onNudge?: (x: number, y: number) => void;

  constructor(private pad: HTMLElement) {
    pad.innerHTML = `
      <svg class="dial" viewBox="-80 -80 160 160" aria-hidden="true">
        <defs>
          <linearGradient id="brass" x2="0" y2="1">
            <stop stop-color="#fff3b9"/><stop offset=".25" stop-color="#bb7a36"/>
            <stop offset=".54" stop-color="#f1c271"/><stop offset="1" stop-color="#744323"/>
          </linearGradient>
          <radialGradient id="garnet" cx=".42" cy=".28" r=".68">
            <stop stop-color="#ffb080"/><stop offset=".35" stop-color="#fa3825"/>
            <stop offset=".8" stop-color="#920919"/><stop offset="1" stop-color="#46060d"/>
          </radialGradient>
        </defs>
        <circle r="78" fill="#090810dc" stroke="url(#brass)" stroke-width="3"/>
        <circle r="72" fill="none" stroke="#c89655" stroke-dasharray="1 6.07" stroke-width="4"/>
        <circle r="68" fill="#251d29" stroke="url(#brass)" stroke-width="1.5"/>
        ${this.directions.map((_,i) => `
          <g transform="rotate(${45+i*90})">
            <path d="M0 -68V-21" stroke="#0a0810" stroke-width="5"/>
            <path d="M0 -64V-24" stroke="#997047"/>
            <path d="M0 -78L5 -71 0 -64 -5 -71Z" fill="url(#brass)" stroke="#251818"/>
          </g>`).join('')}
        <circle r="24" fill="#0a070e" stroke="url(#brass)" stroke-width="2"/>
        <path d="M0 -21L17 0 0 21 -17 0Z" fill="url(#garnet)" stroke="url(#brass)" stroke-width="2"/>
        <path d="M0 -19L-15 0 -6 -2 0 17 6 -2Z" fill="#ffbaa5" opacity=".3"/>
      </svg>` + this.directions.map(({name}, i) => `
        <button type="button" aria-label="Move ${name}" style="--angle:${90*i}deg">
          <svg viewBox="0 0 48 42" aria-hidden="true">
            <path d="M2 26L24 3 46 26 32 22 24 38 16 22Z" fill="currentColor" stroke="#1d0b0a" stroke-width="2"/>
            <path d="M24 5L5 24 24 15 43 24Z" fill="#fff3bd"/>
            <path d="M24 15V35L31 21 41 24Z" fill="#975326"/>
          </svg>
        </button>`).join('');
    this.buttons = Array.from(pad.querySelectorAll('button'));
    this.buttons.forEach((btn, i) => btn.onclick = e => {
      // Keyboard or assistive activation has no preceding pointer gesture.
      if (e.detail === 0) this.onNudge?.(this.directions[i].x, this.directions[i].y);
    });
    pad.onpointerdown = e => {
      if (this.owner !== null || e.button !== 0) return;
      e.preventDefault();
      pad.setPointerCapture(e.pointerId);
      this.owner = e.pointerId;
      this.sampled = false;
      this.centerTap = true;
      this.startedAt = e.timeStamp;
      this.move(e);
    };
    pad.onpointermove = e => { if (e.pointerId === this.owner) this.move(e); };
    pad.onpointerup = e => {
      if (e.pointerId !== this.owner) return;
      // Sliding back through the hub brakes without jumping to the Heart.
      if (this.centerTap && e.timeStamp - this.startedAt <= 300) this.onHome?.();
      // A tap entirely between frames must still move the camera once.
      if (!this.sampled && (this.x || this.y)) this.onNudge?.(this.x, this.y);
      this.reset();
    };
    pad.onpointercancel = pad.onlostpointercapture = e => {
      if (e.pointerId === this.owner) this.reset();
    };
    window.addEventListener('resize', () => this.reset());
  }

  private move(e: PointerEvent): void {
    const r = this.pad.getBoundingClientRect();
    const dx = e.clientX - r.left - r.width / 2;
    const dy = e.clientY - r.top - r.height / 2;
    // The ruby is neutral. Snap to eight sectors so holding a cardinal
    // direction doesn't slowly pull the camera to one side.
    const angle = Math.round(Math.atan2(dy, dx) * 4 / Math.PI) * Math.PI / 4;
    const radius = Math.hypot(dx, dy) / r.width;
    const active = radius > .135;
    if (active) this.centerTap = false;
    // At the inner edge, creep around a build site. Reach full speed at
    // the arrow and accelerate only when dragging past its outer rim.
    this.speed = Math.min(1.65, .3 + Math.max(0, radius - .135) * 3.8);
    this.set(active ? Math.round(Math.cos(angle)) : 0, active ? Math.round(Math.sin(angle)) : 0);
  }

  private set(x: number, y: number): void {
    if (x === this.x && y === this.y) return;
    this.x = x;
    this.y = y;
    this.buttons.forEach((b, i) => {
      const d = this.directions[i];
      b.classList.toggle('lit', d.x * x + d.y * y > 0);
    });
  }

  read(): this {
    if (this.x || this.y) this.sampled = true;
    return this;
  }

  reset(): void {
    const id = this.owner;
    this.owner = null;
    this.centerTap = false;
    this.speed = 1;
    this.set(0, 0);
    if (id !== null && this.pad.hasPointerCapture(id)) this.pad.releasePointerCapture(id);
  }
}
