// The fungarium: a compact pocket field guide ("den lilla boken") with an olive-green woven cloth spine,
// warm cream graph-paper pages, stacked rounded page edges, three clean spreads matching the mockup:
//   1. Cover: olive cloth spine, FUNGARIUM, "A pocket guide to woodland spores", hero mushroom, [1]-[9] prompt
//   2. 3x3 Index: crisp hairline 3x3 grid with boxed [1]-[9] badges + mushrooms only, and 9-dot pager below
//   3. Species pages (1/9..9/9): top bar with N/9 + 9 interactive dots, bold Swedish + italic Latin + short rule
//      + concise description on the left, and the live growing 3D mushroom right on the paper on the right.
import * as THREE from 'three';
import { Fungi, type FungusKind } from './fungi';
import { loadModels } from './models';

export interface Species { kind: FungusKind; sv: string; en: string; latin: string; note: string; seed: number; scale: number }

export const SPECIES: Species[] = [
  {
    kind: 'funnel', sv: 'Trattkantarell', en: 'Yellow foot', latin: 'Craterellus tubaeformis', seed: 11, scale: 1.1,
    note: 'A trumpet-shaped chanterelle that often grows in clusters in mossy spruce forests.',
  },
  {
    kind: 'finger', sv: 'Kamfingersvamp', en: 'Crested coral', latin: 'Clavulina cristata', seed: 5, scale: 1.0,
    note: 'A coral-like fungus with slender, branching arms in moss and spruce needle litter.',
  },
  {
    kind: 'chanterelle', sv: 'Kantarell', en: 'Chanterelle', latin: 'Cantharellus cibarius', seed: 7, scale: 1.0,
    note: 'A golden chanterelle with a wavy, fluted cap and blunt forking ridges down the stem.',
  },
  {
    kind: 'puffball', sv: 'Vårtig röksvamp', en: 'Common puffball', latin: 'Lycoperdon perlatum', seed: 3, scale: 1.0,
    note: 'A common pear-shaped puffball with a pearly, warted surface that puffs spores when ripe.',
  },
  {
    kind: 'agaric', sv: 'Röd flugsvamp', en: 'Fly agaric', latin: 'Amanita muscaria', seed: 4, scale: 1.0,
    note: 'A classic toadstool with a scarlet warted cap, white gills, and a skirted stem. Poisonous.',
  },
  {
    kind: 'porcini', sv: 'Karljohan', en: 'Porcini', latin: 'Boletus edulis', seed: 8, scale: 1.0,
    note: 'A prized bolete with a thick brown bun cap, plump netted stem, and soft pores underneath.',
  },
  {
    kind: 'slippery', sv: 'Smörsopp', en: 'Slippery jack', latin: 'Suillus luteus', seed: 6, scale: 1.0,
    note: 'Under pine in autumn. A glossy chestnut cap that shines when wet and bright yellow pores.',
  },
  {
    kind: 'morel', sv: 'Toppmurkla', en: 'Black morel', latin: 'Morchella elata', seed: 9, scale: 1.0,
    note: 'A spring honeycomb cone of olive-brown pits and dark ridges on a pale, hollow stem.',
  },
  {
    kind: 'waxcap', sv: 'Sotvaxskivling', en: 'Sooty waxcap', latin: 'Hygrophorus camarophyllus', seed: 4, scale: 1.0,
    note: 'A late-autumn spruce mushroom with a sooty streaked cap and thick, waxy white gills.',
  },
];

type PageView = 'cover' | 'grid' | 'detail';

export class Fungarium {
  private el: HTMLElement;
  private book: HTMLElement;
  private cover: HTMLElement;
  private coverPic: HTMLElement;
  private overview: HTMLElement;
  private grid: HTMLElement;
  private detail: HTMLElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.001, 10);
  private fungi: Fungi | null = null;
  private uniforms: Record<string, { value: unknown }>;
  private current: Species | null = null;
  private view: PageView = 'cover';
  private seenCover = false;
  private spin = 0;
  private raf = 0;
  private last = 0;
  selected: FungusKind = 'funnel';
  isOpen = false;
  /** Each species' specimen as a high-res transparent PNG, once drawn (shared with the active mushroom picker). */
  thumbs = new Map<FungusKind, string>();
  /** Called when the thumbs were drawn again (once GLB models finish loading). */
  onThumbs?: () => void;

  constructor(private onSelect: (kind: FungusKind) => void) {
    // lit like the forest at dusk, from the side and a little behind so the flesh glows, no shadow map
    const L = new THREE.Vector3(0.7, 0.35, -0.55).normalize();
    this.uniforms = {
      uCavityAO: { value: 0 }, uLightDir: { value: L }, uLightDirC: { value: L }, uRimDir: { value: L }, uRim: { value: 1.65 },
      uHemi: { value: 1 }, uTone: { value: 2 }, uExposure: { value: 1.55 }, toneMappingExposure: { value: 1 },
      uShadowMap: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShadowFloor: { value: 1 },
      uTime: { value: 0 },
    };
    const dotsMarkup = SPECIES.map(
      (s, i) => `<button class="dot" type="button" data-index="${i}" aria-label="${i + 1} ${s.en}" title="${i + 1} · ${s.en}"></button>`,
    ).join('');
    this.el = document.createElement('div');
    this.el.className = 'fungarium';
    this.el.innerHTML = `
      <div class="book" data-view="cover" role="dialog" aria-modal="true" aria-label="Fungarium">
        <div class="spine" aria-hidden="true"></div>
        <div class="page">
          <button class="close" type="button" aria-label="Close"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg></button>

          <!-- Page 0: Pocket Book Cover -->
          <div class="cover">
            <div class="cover-head">
              <b>Fungarium</b>
              <i>A pocket guide<br>to woodland spores</i>
            </div>
            <button class="cover-open" type="button" aria-label="Open guide">
              <span class="cover-pic"></span>
            </button>
            <button class="cover-foot" type="button">
              <span class="caps"><kbd>1</kbd><span class="dash">–</span><kbd>9</kbd></span>
              <i>Flip to a mushroom</i>
            </button>
          </div>

          <!-- Page 1: Clean 3x3 Specimen Index -->
          <div class="overview" hidden>
            <div class="grid"></div>
            <div class="overview-foot">
              <button class="to-cover" type="button" title="Back to cover">Cover</button>
              <div class="dots" role="tablist" aria-label="Species pages">${dotsMarkup}</div>
              <span class="spacer" aria-hidden="true"></span>
            </div>
          </div>

          <!-- Pages 2..10: Species Cards (1 / 9 .. 9 / 9) -->
          <div class="detail" hidden>
            <div class="card-bar">
              <span class="index"></span>
              <div class="dots" role="tablist" aria-label="Species pages">${dotsMarkup}</div>
            </div>
            <div class="detail-split">
              <div class="info">
                <h2 class="sv"></h2>
                <p class="latin"></p>
                <span class="rule" aria-hidden="true"></span>
                <p class="note"></p>
              </div>
              <div class="stage"><canvas></canvas></div>
            </div>
            <div class="detail-foot">
              <button class="back" type="button"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>Index</button>
              <div class="acts">
                <button class="regrow" type="button">Grow</button>
                <button class="pick" type="button">Use spores</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(this.el);
    this.book = this.el.querySelector('.book')!;
    this.cover = this.el.querySelector('.cover')!;
    this.coverPic = this.el.querySelector('.cover-pic')!;
    this.overview = this.el.querySelector('.overview')!;
    this.grid = this.el.querySelector('.grid')!;
    this.detail = this.el.querySelector('.detail')!;

    this.el.querySelector('.close')!.addEventListener('click', () => this.close());
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.close(); });
    this.el.querySelector('.cover-open')!.addEventListener('click', () => this.showGrid());
    this.el.querySelector('.cover-foot')!.addEventListener('click', () => this.showGrid());
    this.el.querySelector('.to-cover')!.addEventListener('click', () => this.showCover());
    this.el.querySelector('.back')!.addEventListener('click', () => this.showGrid());
    this.el.querySelector('.regrow')!.addEventListener('click', () => this.current && this.plant(this.current, false));
    this.el.querySelector('.pick')!.addEventListener('click', () => {
      if (!this.current) return;
      this.select(this.current.kind);
      this.onSelect(this.selected);
      this.close();
    });
    for (const dot of this.el.querySelectorAll<HTMLButtonElement>('.dot')) {
      dot.addEventListener('click', () => {
        const s = SPECIES[Number(dot.dataset.index)];
        if (s) this.showDetail(s, false);
      });
    }
    SPECIES.forEach((s, n) => {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.kind = s.kind;
      cell.innerHTML = `<button class="take" type="button" aria-label="${n + 1} ${s.en}" title="${s.en} (${s.latin})">
          <kbd>${(n + 1) % 10}</kbd>
          <span class="pic"></span>
        </button>`;
      // Clicking a mushroom in the 3x3 index selects it immediately AND flips to its pocket species card
      cell.querySelector('.take')!.addEventListener('click', () => {
        this.select(s.kind);
        this.onSelect(s.kind);
        this.showDetail(s, false);
      });
      this.grid.appendChild(cell);
    });
    this.markSelected();

    // Keyboard navigation while open: 1-9 picks & closes (or flips); arrows flip Cover <-> Index <-> 1/9..9/9
    addEventListener('keydown', (e) => {
      if (!this.isOpen || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const m = /^Digit(\d)$/.exec(e.code);
      if (m) {
        const sp = SPECIES[(Number(m[1]) + 9) % 10];
        if (sp) { e.preventDefault(); this.take(sp); }
        return;
      }
      if (e.code === 'Enter' && this.view === 'cover') { e.preventDefault(); this.showGrid(); return; }
      if (e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') return;
      e.preventDefault();
      const page = this.view === 'cover' ? -1 : this.view === 'grid' || !this.current ? 0 : SPECIES.indexOf(this.current) + 1;
      const next = page + (e.code === 'ArrowRight' ? 1 : -1);
      if (next < -1 || next > SPECIES.length) return;
      if (next === -1) this.showCover();
      else if (next === 0) this.showGrid();
      else this.showDetail(SPECIES[next - 1], false);
    });
  }

  /** This species is what your spores grow: marked, told, and the little book shut. */
  private take(s: Species) {
    this.select(s.kind);
    this.onSelect(s.kind);
    this.close();
  }

  /** Draw the specimens now (they are otherwise drawn the first time the book opens). */
  drawThumbs() { this.ensureRenderer(); return this.thumbs; }

  /** Mark this species as the one your spores grow, without telling anyone. */
  select(kind: FungusKind) {
    this.selected = kind;
    this.markSelected();
  }

  private ensureRenderer() {
    if (this.renderer) return;
    const canvas = this.el.querySelector<HTMLCanvasElement>('.detail canvas')!;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.fungi = new Fungi((m) => { for (const k of Object.keys(this.uniforms)) m.uniforms[k] = this.uniforms[k]; });
    this.scene.add(this.fungi.group);
    this.thumbnails();
    loadModels().then((geos) => {
      if (!geos.some(Boolean)) return;
      const again = () => { if (this.isOpen) { setTimeout(again, 1000); return; } this.thumbnails(); this.onThumbs?.(); };
      again();
    });
  }

  /** One crisp high-res grown specimen per species, drawn once for the cover, 3x3 index, and active mushroom picker. */
  private thumbnails() {
    const r = this.renderer!;
    const size = matchMedia('(pointer: coarse)').matches ? 260 : 420;
    r.setPixelRatio(1);
    r.setSize(size, size, false);
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();
    for (const s of SPECIES) {
      this.plant(s, true);
      this.frame(0.6);
      r.render(this.scene, this.camera);
      const url = r.domElement.toDataURL('image/png');
      this.thumbs.set(s.kind, url);
      const pic = this.grid.querySelector<HTMLElement>(`.cell[data-kind="${s.kind}"] .pic`)!;
      pic.style.backgroundImage = `url(${url})`;
    }
    this.updateCoverPic();
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
  }

  private updateCoverPic() {
    const url = this.thumbs.get(this.selected) ?? this.thumbs.get('funnel');
    if (url) this.coverPic.style.backgroundImage = `url(${url})`;
  }

  /** Put this species' cluster in the middle, grown or growing from nothing. */
  private plant(s: Species, grown: boolean) {
    const f = this.fungi!;
    for (const c of [...f.list]) f.remove(c);
    f.spawn(s.kind, 0, 0, 0, { grown, seed: s.seed, scale: s.scale });
    this.current = s;
  }

  /** Frame the camera on the cluster using both height and radial width so wide clusters never clip at the canvas edges. */
  private frame(turn: number) {
    const c = this.fungi!.list[0];
    const h = c ? Math.max(c.height, 0.04) : 0.08;
    const r = c ? Math.max(c.radius, h * 0.45) : 0.05;
    const d = Math.max(h * 3.25, r * 5.1);
    this.camera.position.set(Math.sin(turn) * d, h * 0.44 + d * 0.24, Math.cos(turn) * d);
    this.camera.lookAt(0, h * 0.44, 0);
  }

  private markDots(activeIndex: number) {
    for (const dot of this.el.querySelectorAll<HTMLButtonElement>('.dot')) {
      dot.classList.toggle('on', Number(dot.dataset.index) === activeIndex);
    }
  }

  private setView(v: PageView) {
    this.view = v;
    this.book.dataset.view = v;
    this.cover.hidden = v !== 'cover';
    this.overview.hidden = v !== 'grid';
    this.detail.hidden = v !== 'detail';
  }

  private showCover() {
    this.seenCover = true;
    this.updateCoverPic();
    this.setView('cover');
  }

  private showGrid() {
    this.seenCover = true;
    this.setView('grid');
    this.markDots(SPECIES.findIndex((s) => s.kind === this.selected));
  }

  private showDetail(s: Species, grown: boolean) {
    this.seenCover = true;
    this.setView('detail');
    const idx = SPECIES.indexOf(s);
    this.markDots(idx);
    (this.detail.querySelector('.index') as HTMLElement).textContent = `${idx + 1} / ${SPECIES.length}`;
    (this.detail.querySelector('.sv') as HTMLElement).textContent = s.en;
    (this.detail.querySelector('.latin') as HTMLElement).textContent = s.latin;
    (this.detail.querySelector('.note') as HTMLElement).textContent = s.note;
    (this.detail.querySelector('.pick') as HTMLElement).textContent = this.selected === s.kind ? 'Selected' : 'Use spores';
    this.resize();
    this.plant(s, grown);
    this.spin = 0.4;
  }

  private markSelected() {
    const selIdx = SPECIES.findIndex((s) => s.kind === this.selected);
    for (const c of this.grid.querySelectorAll<HTMLElement>('.cell')) c.classList.toggle('on', c.dataset.kind === this.selected);
    if (this.view === 'grid') this.markDots(selIdx);
    this.updateCoverPic();
  }

  /** Square canvas sized cleanly to the right-hand specimen half of the pocket card. */
  private resize() {
    const r = this.renderer!;
    const canvas = r.domElement;
    const stage = this.detail.querySelector<HTMLElement>('.stage')!;
    const w = Math.round(Math.min(stage.clientWidth || 190, stage.clientHeight || 220, innerHeight * 0.36, 210));
    canvas.style.width = canvas.style.height = `${w}px`;
    r.setSize(w, w, false);
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();
  }

  open() {
    this.ensureRenderer();
    this.el.classList.add('open');
    this.isOpen = true;
    // First open reveals the little olive-spined book cover; subsequent opens jump straight to the 3x3 index
    if (!this.seenCover) this.showCover();
    else this.showGrid();
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.isOpen) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (this.view === 'detail') {
        this.uniforms.uTime.value = (this.uniforms.uTime.value as number) + dt;
        this.fungi!.update(dt, this.uniforms.uTime.value as number);
        this.spin += dt * 0.25;
        this.frame(this.spin);
        this.renderer!.render(this.scene, this.camera);
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  close() {
    this.el.classList.remove('open');
    this.isOpen = false;
    cancelAnimationFrame(this.raf);
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }
}
