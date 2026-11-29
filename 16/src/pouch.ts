// The active mushroom in hand, bottom right: shows the rendered 3D specimen you are about to sow or fling
// instead of a paper packet. Swapping (1 to 9, or the mouse wheel) updates in place with a gentle pop, and
// each throw gives a quick upward kick. Tapping it opens the fungarium. Shift + digit plants directly at sight.
import type { FungusKind } from './fungi';
import { SPECIES, type Species } from './fungarium';

export class Pouch {
  private el: HTMLElement;
  private hold: HTMLElement;
  private pic: HTMLElement;
  private nameEl: HTMLElement;
  private thumbs = new Map<FungusKind, string>();
  private wheelAt = 0;
  private shown: FungusKind;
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
        <span class="caption"><b></b><span class="range"><kbd>1</kbd><span class="dash">-</span><kbd>9</kbd></span></span>
      </button>`;
    this.hold = this.el.querySelector('.hold')!;
    this.pic = this.el.querySelector('.pic')!;
    this.nameEl = this.el.querySelector('.caption b')!;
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
    this.nameEl.textContent = `${i + 1} - ${s.en}`;
  }

  /** Every frame: instant swap in place (gentle pop, never disappears off-screen) and throw kick. */
  update(dt: number, _phase = 0, _walking = 0) {
    if (this.shown !== this.selected) {
      this.shown = this.selected;
      this.paint();
      this.kickT = Math.max(this.kickT, 0.55);
    }
    this.kickT = Math.max(0, this.kickT - dt * 3.2);
    const k = Math.sin(Math.min(1, this.kickT) * Math.PI) * this.kickT;
    const tf = k === 0
      ? 'translate3d(0,0,0)'
      : `translate3d(0, ${(-k * 14).toFixed(2)}px, 0) rotate(${(k * 4).toFixed(2)}deg)`;
    if (tf !== this.lastTransform) {
      this.lastTransform = tf;
      this.hold.style.transform = tf;
    }
  }
}
