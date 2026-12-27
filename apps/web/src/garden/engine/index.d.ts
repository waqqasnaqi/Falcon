/* Only what Falcon uses of the engine, with no more of three.js than it touches, so the app needs no types for it. */
export interface Vector3 { x: number; y: number; z: number; set(x: number, y: number, z: number): this; lengthSq(): number }
interface IUniform<T> { value: T }
export interface Texture { dispose(): void }
export interface Camera { readonly isCamera: true; near: number; far: number; updateProjectionMatrix(): void }
export interface Scene { readonly isScene: true }
export interface WebGLRenderer { setPixelRatio(v: number): void; setSize(w: number, h: number, style: boolean): void; dispose(): void; forceContextLoss(): void }
export function createRenderer(canvas: HTMLCanvasElement): WebGLRenderer;
export function createScene(): Scene;
export interface FlowerSpec { kind: string; petal: string; accent: string; center: string; height: number; leaves: 'long' | 'round' | 'none'; variant: number; name: string; golden: boolean }
export interface GardenFlower { id: string; pid: string; tid: string; bed: number; qx: number; qy: number; at: number; big: boolean; spec: FlowerSpec }
export interface GardenLot { a: number; b: number; kind: 'plaza' | 'plot' | 'meadow' | 'wild'; pid?: string; beds?: number; pond?: boolean; feature?: string }
export interface GardenPlot { pid: string; tid: string; a: number; b: number; beds: number; seeds: { id: string; from: string; at: number; golden: boolean }[] }
export interface GardenIsland { tid: string; name: string; colour: string; ring: number; wild: number; half: number; ox: number; oz: number; thanks: number; lots: GardenLot[] }
/** `tid` is an area and `pid` a person. */
export interface GardenModel { islands: GardenIsland[]; bridges: { a: string; b: string; n: number }[]; plots: GardenPlot[]; flowers: GardenFlower[]; flowerById: Map<string, GardenFlower> }

type Points = number[][];
export const U: Record<'uTime' | 'uWind' | 'uBoil' | 'uHideMarks', IUniform<number>> & Record<'uTooth' | 'uCloud', IUniform<Texture | null>>;
export const VIEW_R: Vector3;
export const state: { time: number; frames: number; calm: boolean };
export const PETALS: string[];
export const BED_N: number, LOT: number, MAX_PLOTS: number;
export function loadTextureAsync(url: string): Promise<Texture>;
export function seesStrokes<T extends Camera>(camera: T): T;
export function hashStr(text: string): number;
export function hash2(a: number, b: number, seed: number): number;
export function rngOf(seed: number): () => number;
export function personColour(id: string): string;
export function lotCells(ring: number): { a: number; b: number; ring: number }[];
export function ringFor(people: number): number;
export function pokePlant(at: number[], how: number): void;
export class Sun { constructor(renderer: WebGLRenderer); rt: { dispose(): void }; render(scene: Scene, camera: Camera, view: View): void }
export class View {
  constructor(canvas: HTMLCanvasElement);
  camera: Camera; target: Vector3; vel: Vector3; w: number; h: number; ppm: number; fitPpm: number; minPpm: number; maxPpm: number; touched: boolean; dragging: boolean; fly: object | null; zoomGoal: object | null;
  fitCenter: { x: number; z: number }; pic: object;
  onTap: ((x: number, y: number) => void) | null; onHover: ((x: number, y: number) => void) | null; onLeave: (() => void) | null; onUserMove: (() => void) | null;
  resize(w: number, h: number, dpr: number): void;
  setFit(points: Points, pad: { padTop?: number; padBottom?: number }): void;
  setBounds(b: { minX: number; maxX: number; minZ: number; maxZ: number }, pad: number): void;
  screen(point: Vector3, out?: { x: number; y: number }): { x: number; y: number };
  flyTo(x: number, z: number, ppm: number, seconds?: number): void;
  apply(): void; zoomBy(k: number): void; update(dt: number): boolean;
}
export class FlowerArt { constructor(renderer: WebGLRenderer); waiting: Map<string, object>; rt: { dispose(): void }; into(holder: HTMLElement, spec: FlowerSpec, stage: number, seed: string): void; pump(n: number): void }
export class Garden {
  constructor(scene: Scene);
  hover: string | null; open: string | null; ringed: string | null; hoverTeam: string | null; openTeam: string | null; hoverLot: object | null;
  islands: Map<string, { dispose(): void }>; plots: Map<string, { dispose(): void; beds: { flowers: { group: { visible: boolean } } | null }[] }>; bridges?: { dispose(): void } | null; intro: { t: number } | null;
  sync(model: GardenModel, now: number, animate?: boolean): void; update(dt: number, time: number, now: number): void; busy(): boolean;
  bounds(): { minX: number; maxX: number; minZ: number; maxZ: number }; wholePoints(): Points; fitPoints(tid: string): Points; plotPoints(pid: string): Points | null;
  tagAnchor(pid: string): Vector3 | null; centreAnchor(tid: string): Vector3 | null;
  pickFlower(view: View, x: number, y: number): { id: string; pid: string; p: number[] } | null; pickPlot(view: View, x: number, y: number): string | null;
  pickCentre(view: View, x: number, y: number): string | null; pickFreeLot(view: View, x: number, y: number): { tid: string; a: number; b: number } | null;
}
