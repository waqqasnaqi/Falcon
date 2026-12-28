import { FlowerArt, Garden, Sun, U, VIEW_R, View, createRenderer, createScene, loadTextureAsync, pokePlant, seesStrokes, state, type FlowerSpec, type GardenModel, type WebGLRenderer } from './engine/index.js';
import cloud from './engine/cloud.png';
import tooth from './engine/tooth.png';

/** What is under a point, from the most to the least exact. */
export interface Hit { flower?: string; person?: string; area?: string; /** An empty plot on this area's island. */ free?: string }
export interface StageEvents { onHover: (hit: Hit, x: number, y: number) => void; onTap: (hit: Hit) => void; /** The drawing was lost and cannot go on. */ onLost: () => void; /** Even with fewer pixels this computer cannot keep up, so movement should pause. Said once. */ onSlow: () => void }
export type Target = { area: string } | { person: string } | 'all';

/** Pixels per metre. Below FAR crayon marks are thinner than a pixel, and below SPECKS so are most flowers. */
const PLOT_TAGS_FROM = 6.5, CROWDED = 12, SIGNS_FROM = 1.2, FAR = 6, SPECKS = 3.2, NARROW = 640, BEAT = 1000 / 15;
let paper: Promise<void> | undefined;
const loadPaper = () => (paper ??= Promise.all([loadTextureAsync(tooth), loadTextureAsync(cloud)]).then(([a, b]) => { U.uTooth.value = a; U.uCloud.value = b; }).catch((e: unknown) => { paper = undefined; throw e; }));

/** Runs the drawing on a canvas of its own inside `host`. Everything the page needs to know about 3D ends here. */
export class Stage {
  private readonly canvas = document.createElement('canvas');
  private readonly renderer: WebGLRenderer;
  private readonly scene = createScene();
  private readonly view: View;
  private readonly sun: Sun;
  private readonly garden: Garden;
  private readonly art: FlowerArt;
  private readonly resizing: ResizeObserver;
  private readonly tags = new Map<HTMLElement, { person?: string; area?: string }>();
  private readonly ends = new AbortController();
  private request = 0;
  private last = performance.now();
  private pointer: { x: number; y: number } | undefined;
  private poked: string | undefined;
  private target: Target = 'all';
  /** Covered by a panel on the right, or below on a phone. */
  private covered = { right: 0, bottom: 0 };
  private quality = 1;
  private late = 0;
  private toldSlow = false;
  /** Frames still to draw while nothing moves. */
  private due = 3;
  private model: GardenModel | undefined;
  /** Islands still to build, the nearest last. */
  private coming: string[] = [];

  private constructor(private readonly host: HTMLElement, label: string, private readonly events: StageEvents) {
    this.canvas.className = 'absolute inset-0 size-full outline-offset-[-3px]';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute('aria-label', label);
    this.renderer = createRenderer(this.canvas);
    host.prepend(this.canvas);
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (!this.ends.signal.aborted) events.onLost(); }, { signal: this.ends.signal });
    this.view = new View(this.canvas);
    seesStrokes(this.view.camera);
    this.sun = new Sun(this.renderer);
    this.garden = new Garden(this.scene);
    this.art = new FlowerArt(this.renderer);
    this.view.onHover = (x, y) => { this.pointer = { x, y }; this.wake(); };
    this.view.onLeave = () => { this.pointer = undefined; this.point({}, 0, 0); };
    this.view.onUserMove = () => this.wake();
    this.view.onTap = (x, y) => { const hit = this.at(x, y, 1.4); events.onTap(hit); this.wake(); };
    this.resizing = new ResizeObserver(() => this.resize());
    this.resizing.observe(host);
    this.resize();
  }
  /** Throws if this browser cannot draw it. `signal` stops it if the page closes first. */
  static async open(host: HTMLElement, label: string, events: StageEvents, signal: AbortSignal): Promise<Stage | undefined> {
    await loadPaper();
    return signal.aborted ? undefined : new Stage(host, label, events);
  }
  close(): void {
    this.ends.abort();
    cancelAnimationFrame(this.request);
    this.resizing.disconnect();
    for (const x of [...this.garden.plots.values(), ...this.garden.islands.values(), this.garden.bridges, this.sun.rt, this.art.rt]) x?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  show(model: GardenModel): void {
    const first = !this.garden.islands.size, { target } = this;
    this.model = model;
    // An island takes a moment to build, so the one in view comes first and the others follow, one each frame.
    const start = model.islands.find((i) => typeof target === 'object' && ('area' in target ? i.tid === target.area : model.plots.some((p) => p.pid === target.person && p.tid === i.tid))) ?? model.islands[0];
    const away = (i: { ox: number; oz: number }) => (start ? Math.hypot(i.ox - start.ox, i.oz - start.oz) : 0);
    this.coming = model.islands.filter((i) => !this.garden.islands.has(i.tid)).toSorted((a, b) => away(b) - away(a)).map((i) => i.tid);
    this.build(!first);
    if (first) { this.look(target, 0); this.tick(performance.now()); } else if (!this.view.touched) this.look(target);
    this.wake();
  }
  /** Brings what is drawn up to date, with one more island if any are left. */
  private build(grow: boolean): void {
    const { garden, view, model } = this;
    if (!model) return;
    this.coming.pop();
    const left = new Set(this.coming), there = (id: string) => !left.has(id);
    garden.sync(left.size ? { ...model, islands: model.islands.filter((i) => there(i.tid)), plots: model.plots.filter((p) => there(p.tid)), flowers: model.flowers.filter((f) => there(f.tid)), bridges: [] } : model, Date.now(), grow);
    const { minX, maxX, minZ, maxZ } = garden.bounds(), reach = 300 + 1.5 * Math.max(maxX - minX, maxZ - minZ);
    view.setBounds({ minX, maxX, minZ, maxZ }, 20);
    // A garden of many islands is deeper than the camera was made for.
    const { camera } = view;
    camera.near = 600 - reach; camera.far = 600 + reach; camera.updateProjectionMatrix();
  }
  /** Moves the view to an island, a plot or everything. */
  look(target: Target, seconds = 1): void {
    this.target = target;
    const { garden, view } = this;
    if (!garden.islands.size) return;
    const points = target === 'all' ? this.whole() : 'area' in target ? garden.fitPoints(target.area) : garden.plotPoints(target.person);
    if (!points || view.w < 2) return;
    const narrow = view.w < NARROW, { right, bottom } = this.covered, { w } = view;
    // Fits into what is left beside the panel, then shifts over by half of what the panel covers.
    view.w = Math.max(200, w - right);
    view.setFit(points, { padTop: narrow ? 12 : 28, padBottom: (narrow ? 44 : 36) + bottom });
    view.w = w;
    const ppm = Math.min(view.fitPpm * (typeof target === 'object' && 'area' in target && narrow ? 1.25 : 1), typeof target === 'object' && 'person' in target ? 52 : 140), aside = right / 2 / ppm;
    const x = view.fitCenter.x + VIEW_R.x * aside, z = view.fitCenter.z + VIEW_R.z * aside;
    view.maxPpm = 260;
    view.minPpm = Math.min(view.minPpm, 2);
    view.touched = false;
    if (seconds) view.flyTo(x, z, ppm, seconds); else { view.fly = null; view.target.set(x, 0, z); view.ppm = ppm; view.apply(); }
    this.wake();
  }
  /** The corners of every island, built or still to come. */
  private whole(): number[][] {
    return this.model!.islands.flatMap(({ ox, oz, half }) => [[ox - half, 3.5, oz - half], ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].flatMap(([x, z]) => [0, -2].map((y) => [ox + x! * half, y, oz + z! * half]))]);
  }
  zoom(by: number): void { this.view.zoomBy(by); this.wake(); }
  cover(right: number, bottom: number): void { this.covered = { right, bottom }; }
  /** Outlines what is open, and rings one flower. */
  mark({ person, flower, hover }: { person?: string | undefined; flower?: string | undefined; hover?: string | undefined }): void {
    this.garden.open = person ?? null; this.garden.ringed = flower ?? null; if (hover !== undefined || !this.pointer) this.garden.hover = hover ?? null;
    this.wake();
  }
  /** Keeps a label in place over a plot or an island's square. Returns how to stop. */
  tag(element: HTMLElement, where: { person?: string; area?: string }): () => void { this.tags.set(element, where); this.wake(); return () => { this.tags.delete(element); }; }
  portrait(holder: HTMLElement, spec: FlowerSpec, id: string): void { this.art.into(holder, spec, 4, id); this.wake(); }
  set still(still: boolean) { state.calm = still; this.wake(); }

  private at(x: number, y: number, poke: number): Hit {
    const { garden, view } = this, flower = garden.pickFlower(view, x, y);
    if (flower && (flower.id !== this.poked || poke > 1)) pokePlant(flower.p, poke);
    this.poked = flower?.id;
    if (flower) return { flower: flower.id, person: flower.pid };
    const person = garden.pickPlot(view, x, y);
    if (person) return { person };
    const area = garden.pickCentre(view, x, y);
    if (area) return { area };
    const lot = garden.pickFreeLot(view, x, y);
    garden.hoverLot = lot;
    return lot ? { free: lot.tid } : {};
  }
  private point(hit: Hit, x: number, y: number): void {
    this.garden.hover = hit.person ?? null; this.garden.hoverTeam = hit.area ?? null; if (!hit.free) this.garden.hoverLot = null;
    this.canvas.style.cursor = Object.keys(hit).length ? 'pointer' : 'grab';
    this.events.onHover(hit, x, y);
  }
  private wake(): void { this.due = 3; }
  private resize(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (w < 2 || h < 2) return;
    const dpr = Math.max(0.7, Math.min(devicePixelRatio || 1, w < NARROW ? 2.5 : 2) * this.quality);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.view.resize(w, h, dpr);
    if (this.garden.islands.size && !this.view.touched) this.look(this.target, 0);
    this.wake();
  }
  /** Draws with fewer pixels on a computer that cannot keep up, and then asks to pause, so that the rest of the page stays quick. */
  private govern(gap: number): void {
    // Longer than two seconds is a page that was out of sight.
    if (gap <= 0 || gap > 2000) return;
    this.late = gap > 30 ? this.late + gap : Math.max(0, this.late - 2);
    if (this.late < 1600) return;
    this.late = 0;
    if (this.quality > 0.62) { this.quality = Math.max(0.6, this.quality - 0.14); this.resize(); }
    else if (!this.toldSlow && !state.calm) { this.toldSlow = true; U.uWind.value = 0; this.events.onSlow(); }
  }
  private readonly tick = (now: number): void => {
    this.request = requestAnimationFrame(this.tick);
    const gap = now - this.last, { garden, view } = this;
    const steered = !!view.fly || !!view.zoomGoal || view.dragging || view.vel.lengthSq() > 1e-5, moving = steered || garden.busy(), far = view.ppm < FAR;
    // Plants move 15 times a second. From afar nothing else can be seen to move, so more frames would be wasted.
    const slow = far && !moving && !this.coming.length;
    if (slow && gap < BEAT - 4) return;
    const dt = Math.max(0, Math.min(0.07, gap / 1000));
    this.last = now;
    if (this.coming.length && !steered && (this.target === 'all' || !garden.intro)) this.build(false);
    // Nothing moves by itself while still, so nothing is drawn until something happens.
    const wind = U.uWind.value, settled = state.calm && !wind && !moving && !this.coming.length && !this.art.waiting.size;
    if (settled && --this.due < 0) return;
    if (!slow || gap > 3 * BEAT) this.govern(gap);
    U.uHideMarks.value = far ? 1 : 0;
    for (const plot of garden.plots.values()) for (const { flowers } of plot.beds) if (flowers) flowers.group.visible = view.ppm > SPECKS || garden.plots.size < 60;
    state.time += dt; state.frames++;
    U.uTime.value = state.time;
    U.uBoil.value = state.calm ? 0 : Math.floor(state.time * 7);
    const calmer = wind + ((state.calm ? 0 : 1) - wind) * Math.min(1, dt * 2.5);
    U.uWind.value = calmer < 0.004 && state.calm ? 0 : calmer;
    // However few frames a computer manages, a move and the opening take as long as they should.
    view.update(Math.max(dt, Math.min(0.25, gap / 1000)));
    if (garden.intro) garden.intro.t += Math.max(0, Math.min(0.5, gap / 1000) - dt);
    if (this.pointer && !view.dragging) { const { x, y } = this.pointer; this.point(this.at(x, y, 0.8), x, y); if (state.calm) this.pointer = undefined; }
    garden.update(dt, state.time, Date.now());
    this.art.pump(3);
    this.sun.render(this.scene, view.camera, view);
    this.placeTags();
  };
  private placeTags(): void {
    const { view, garden } = this, spot = { x: 0, y: 0 };
    this.host.toggleAttribute('data-crowded', view.ppm < CROWDED);
    // Reads every size before moving anything, so the browser lays the page out once.
    const moves = [...this.tags].map(([element, { person, area }]) => {
      const anchor = person ? garden.tagAnchor(person) : garden.centreAnchor(area!);
      if (!anchor || garden.intro || view.ppm < (person ? PLOT_TAGS_FROM : SIGNS_FROM)) return { element };
      view.screen(anchor, spot);
      const { offsetWidth: w, offsetHeight: h } = element, x = Math.round(spot.x - w / 2), y = Math.round(spot.y + 5);
      return x < -w || y < -h || x > view.w || y > view.h ? { element } : { element, x, y };
    });
    for (const { element, x, y } of moves) { element.style.visibility = x === undefined ? 'hidden' : 'visible'; if (x !== undefined) element.style.transform = `translate(${x}px, ${y}px)`; }
  }
}
