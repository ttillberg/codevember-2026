// The active mushroom in hand, bottom right: shows the rendered 3D specimen you are about to sow or fling
// instead of a paper packet. Swapping (1 to 9, or the mouse wheel) drops the current mushroom out of view
// and pops up the next one; it bobs subtly as you walk and kicks upward on each throw. Tapping it opens the
// fungarium. Shift + digit plants a specimen directly at the sight.
import type { FungusKind } from './fungi';
import { SPECIES, type Species } from './fungarium';
import { COARSE } from './perf';

const DOWN = 0.14, UP = 0.22; // seconds to drop out of view, and to pop back up

export class Pouch {
  private el: HTMLElement;
  private hold: HTMLElement;
  private pic: HTMLElement;
  private nameEl: HTMLElement;
  private kbdEl: HTMLElement;
  private thumbs = new Map<FungusKind, string>();
  private wheelAt = 0;
  private shown: FungusKind;
  private drop = 0; // 0 in hand .. 1 out of view
  private kickT = 0;
  private lastTransform = '';
  selected: FungusKind = 'funnel';

  constructor(private onSelect: (kind: FungusKind) => void, private onPlant: (s: Species) => void, private blocked: () => boolean, private onOpen: () => void) {
    this.shown = this.selected;
    this.el = document.createElement('div');
    this.el.className = 'pouch';
    this.el.innerHTML = `
      <button class="hold" type="button" aria-label="Active mushroom; tap to open the fungarium and pick another species">
        <span class="specimen"><span class="pic"></span></span>
        <span class="caption"><kbd></kbd><b></b></span>
      </button>`;
    this.hold = this.el.querySelector('.hold')!;
    this.pic = this.el.querySelector('.pic')!;
    this.nameEl = this.el.querySelector('.caption b')!;
    this.kbdEl = this.el.querySelector('.caption kbd')!;
    this.hold.addEventListener('click', () => this.onOpen());
    document.body.appendChild(this.el);
    this.paint();

    addEventListener('keydown', (e) => {
      if (this.blocked() || e.metaKey || e.ctrlKey || e.altKey) return;
      const m = /^Digit(\d)$/.exec(e.code);
      if (!m) return;
      const s = SPECIES[(Number(m[1]) + 9) % 10]; // 1 is the first, 0 the tenth
      if (!s) return;
      e.preventDefault();
      if (e.shiftKey) this.onPlant(s);
      else this.pick(s.kind, true);
    });
    addEventListener('wheel', (e) => {
      if (this.blocked() || Math.abs(e.deltaY) < 4) return;
      const now = performance.now();
      if (now - this.wheelAt < 140) return; // one notch, one swap
      this.wheelAt = now;
      this.cycle(e.deltaY > 0 ? 1 : -1);
    }, { passive: true });
  }

  /** The specimens, once the fungarium has drawn them. */
  setThumbs(thumbs: Map<FungusKind, string>) {
    this.thumbs = thumbs;
    this.paint();
  }

  private cycle(dir: number) {
    const n = SPECIES.length;
    const i = SPECIES.findIndex((s) => s.kind === this.selected);
    this.pick(SPECIES[(i + dir + n) % n].kind, true);
  }

  /** Take another kind in hand; `tell` passes it on (not when the fungarium is the one telling us). */
  pick(kind: FungusKind, tell: boolean) {
    this.selected = kind;
    if (tell) this.onSelect(kind);
  }

  /** A throw: the mushroom kicks up. */
  kick() { this.kickT = 1; }

  private paint() {
    const i = SPECIES.findIndex((x) => x.kind === this.shown);
    const s = SPECIES[i];
    const url = this.thumbs.get(s.kind);
    this.pic.style.backgroundImage = url ? `url(${url})` : '';
    this.pic.classList.toggle('ready', !!url);
    this.nameEl.textContent = s.en;
    this.kbdEl.textContent = String((i + 1) % 10);
  }

  /** Every frame: the swap, the bob while walking (`phase` the gait, `walking` 0..1), the throw's kick. */
  update(dt: number, phase: number, walking: number) {
    if (this.shown !== this.selected) {
      this.drop = Math.min(1, this.drop + dt / DOWN);
      if (this.drop >= 1) { this.shown = this.selected; this.paint(); }
    } else this.drop = Math.max(0, this.drop - dt / UP);
    const d = this.shown !== this.selected ? this.drop * this.drop : this.drop ** 3;
    this.kickT = Math.max(0, this.kickT - dt * 3.2);
    const k = Math.sin(Math.min(1, this.kickT) * Math.PI) * this.kickT;
    // Phones skip the subtle 2px walk-bobbing DOM transform mutation every frame (still animates on swap & throw kick)
    const bobW = COARSE ? 0 : walking;
    const bx = Math.sin(phase) * 2.5 * bobW, by = Math.abs(Math.cos(phase)) * 2.5 * bobW;
    const tf = d === 0 && k === 0 && bobW === 0
      ? 'translate3d(0,0,0)'
      : `translate3d(${bx.toFixed(2)}px, calc(${(d * 115).toFixed(2)}% + ${(by - k * 16).toFixed(2)}px), 0) rotate(${(k * 5 + bx * 0.35).toFixed(2)}deg)`;
    if (tf !== this.lastTransform) {
      this.lastTransform = tf;
      this.hold.style.transform = tf;
    }
  }
}
