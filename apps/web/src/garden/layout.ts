import type { GardenView, KudosView } from '@falcon/shared';
import { BED_N, LOT, MAX_PLOTS, PETALS, hash2, hashStr, lotCells, ringFor, rngOf, type FlowerSpec, type GardenFlower, type GardenIsland, type GardenLot, type GardenModel, type GardenPlot } from './engine/index.js';

/* Decides what grows where: an island for each area, a plot for each person who has been thanked, a flower for each
   thank-you. Everything follows from ids and dates, so everyone sees the same garden and it stays put between visits. */

const COLOURS = ['#d9623b', '#4f7fb0', '#3f9a72', '#c9568a', '#e0a020', '#7b55dc', '#2e8bbf', '#a0643a'];

/* Flowers */
const NAMES = [['Morning', 'Honey', 'Little', 'Lantern', 'Velvet', 'Summer', 'Paper', 'Sunny', 'Quiet', 'Bright', 'Gentle', 'Silver', 'Meadow', 'Starlit', 'Kindly', 'Glad', 'Pocket', 'Cosy', 'Dawn', 'Copper', 'Pebble', 'Feather', 'Button', 'Maple', 'Clover'],
  ['Ember', 'Bell', 'Star', 'Cup', 'Lace', 'Button', 'Spark', 'Glow', 'Charm', 'Ribbon', 'Blush', 'Heart', 'Smile', 'Wish', 'Song', 'Puff', 'Drop', 'Crown', 'Sprig', 'Whistle', 'Halo', 'Lantern', 'Sail', 'Kiss', 'Trumpet']] as const;
const KINDS = {
  thanks: ['daisy', 'cosmos', 'tulip', 'forgetmenot', 'bell', 'aster', 'marigold', 'poppy', 'hollyhock', 'strawberry', 'carrot', 'pumpkin', 'tomato', 'corn', 'cabbage', 'pepper', 'blueberry', 'starflower'],
  kudos: ['rose', 'peony', 'lily', 'allium', 'cosmos', 'hydrangea', 'hollyhock', 'crystal', 'lantern', 'moonflower', 'pumpkin', 'watermelon', 'pineapple', 'aubergine', 'corn'],
};
/** Colours that sit well beside each petal. */
const BESIDE: Record<string, string[]> = {
  coral: ['butter', 'cream', 'peach'], rose: ['blush', 'cream', 'white'], blush: ['rose', 'cream', 'white'], magenta: ['blush', 'lilac', 'butter'], plum: ['lilac', 'blush', 'cream'], lilac: ['violet', 'cream', 'blush'],
  violet: ['lilac', 'sky', 'butter'], cornflower: ['sky', 'white', 'butter'], sky: ['cornflower', 'white', 'mint'], mint: ['sky', 'cream', 'butter'], butter: ['marigold', 'cream', 'coral'], marigold: ['butter', 'tangerine', 'cream'],
  tangerine: ['butter', 'marigold', 'peach'], poppy: ['coral', 'butter', 'cream'], peach: ['coral', 'cream', 'butter'], cream: ['butter', 'blush', 'sky'], white: ['butter', 'sky', 'blush'],
};
export function flowerFor({ id, kind, golden }: Pick<KudosView, 'id' | 'kind' | 'golden'>): FlowerSpec {
  const random = rngOf(hashStr(id)), pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!, upTo3 = () => Math.floor(random() * 3);
  if (kind === 'shout-out') {
    return random() < 1 / 3
      ? { kind: 'beanstalk', petal: pick(['blush', 'butter', 'lilac']), accent: pick(['mint', 'sky']), center: 'brown', height: 2, leaves: 'long', variant: upTo3(), name: `${pick(['Cloud', 'Sky', 'Giant', 'Lofty'])} ${pick(['Climber', 'Ladder', 'Vine', 'Stalk'])}`, golden }
      : { kind: 'sunflower', petal: pick(['butter', 'marigold', 'butter']), accent: 'butter', center: 'brown', height: 1 + upTo3(), leaves: 'long', variant: upTo3(), name: `${pick(NAMES[0])} ${pick(['Sun', 'Halo', 'Crown', 'Glow'])}`, golden };
  }
  const flower = pick(KINDS[kind]), petal = pick(PETALS);
  return {
    kind: flower, petal, accent: pick(BESIDE[petal] ?? ['cream', 'butter']), center: flower === 'poppy' ? pick(['wine', 'brown']) : pick(['sun', 'sun', 'amber']),
    height: 1 + upTo3(), leaves: pick(['long', 'long', 'round'] as const), variant: upTo3(), name: `${pick(NAMES[0])} ${pick(NAMES[1])}`, golden,
  };
}
const PLANTS: Record<string, string> = { forgetmenot: 'Forget-me-not', bell: 'Foxglove', carrot: 'Giant carrot', strawberry: 'Giant strawberry', crystal: 'Crystal bloom', lantern: 'Lantern plant', tomato: 'Tomato plant', corn: 'Sweetcorn', pepper: 'Bell pepper', blueberry: 'Blueberry bush' };
export const plantName = (kind: string) => PLANTS[kind] ?? kind[0]!.toUpperCase() + kind.slice(1);

/* Places in a bed. Small flowers sit on odd quarter-tiles from its middle; a tall one takes the four around an even one. */
const EDGE = 2 * BED_N - 1, AROUND = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
type Spot = readonly [x: number, y: number];
/** Three places along the back are for tall flowers, so one never hides the rest. Small ones start in the middle. */
const BACK: Spot[] = [[1 - EDGE, 1 - EDGE], [1 - EDGE, 0], [0, 1 - EDGE]];
const grid = (from: number) => { const out: Spot[] = []; for (let x = -from; x <= from; x += 2) for (let y = -from; y <= from; y += 2) out.push([x, y]); return out; };
const kept = ([x, y]: Spot) => BACK.some(([a, b]) => Math.abs(x - a) === 1 && Math.abs(y - b) === 1), ringOf = ([x, y]: Spot) => Math.max(Math.abs(x), Math.abs(y));
const SMALL = grid(EDGE).sort((a, b) => Number(kept(a)) - Number(kept(b)) || ringOf(a) - ringOf(b)), TALL = [...BACK, ...grid(EDGE - 1).filter((s) => !BACK.some((k) => k[0] === s[0] && k[1] === s[1]))];
/**
 * Each flower has a favourite place of its own and takes the next free one if that is taken. So when an old flower
 * fades, the others stay where they are instead of all moving up.
 */
function place(id: string, big: boolean, taken: Set<string>): { bed: number; x: number; y: number } | undefined {
  const covers = ([x, y]: Spot) => (big ? AROUND.map(([dx, dy]) => [x + dx, y + dy] as const) : [[x, y] as const]);
  for (let bed = 0; bed < MAX_PLOTS; bed++) {
    const free = (s: Spot) => covers(s).every(([x, y]) => !taken.has(`${bed} ${x} ${y}`)), start = hashStr(`${id} ${bed}`);
    // The middle fills first, then the whole bed.
    for (const spots of big ? [TALL.slice(0, BACK.length), TALL] : [SMALL.slice(0, 16), SMALL]) for (let i = 0; i < spots.length; i++) {
      const spot = spots[(start + i) % spots.length]!;
      if (!free(spot)) continue;
      for (const [x, y] of covers(spot)) taken.add(`${bed} ${x} ${y}`);
      return { bed, x: spot[0], y: spot[1] };
    }
  }
  return undefined;
}

/* Islands */
/** Countryside around the plots. The corners stay open, because bridges come ashore there. */
function feature(a: number, b: number, ring: number): string {
  if (Math.abs(a) === ring && Math.abs(b) === ring) return 'flowers';
  if (b === 0) return a === ring ? 'pond' : 'orchard';
  if (a === 0) return b === ring ? 'picnic' : 'woods';
  const [along, choices] = a === ring ? [b, ['hives', 'flowers']] : b === ring ? [-a, ['shed', 'well']] : a === -ring ? [-b, ['fairy', 'woods']] : [a, ['pond', 'rocks']];
  return (choices as string[])[(Math.abs(along as number) + ((along as number) < 0 ? 1 : 0)) % 2]!;
}
/** The same colour for an area on every visit, and a different one from its neighbours where there are enough. */
function coloursFor(ids: string[]): Map<string, string> {
  const free = [...COLOURS];
  return new Map([...ids].sort().map((id) => { if (!free.length) free.push(...COLOURS); return [id, free.splice(hashStr(id) % free.length, 1)[0]!]; }));
}
const GAP = 16, IN_A_ROW = 3;

/** `month` is the month its trees blossom for, as 2027-04. */
export function layOut({ areas, people, kudos }: Pick<GardenView, 'areas' | 'people' | 'kudos'>, month: string): GardenModel {
  const byPerson = Map.groupBy(kudos, (k) => k.toId), colours = coloursFor(areas.map((a) => a.id)), homes = new Map(people.map((p) => [p.id, p.areaId]));
  const plots: GardenPlot[] = [], flowers: GardenFlower[] = [];
  const islands = areas.map((area): GardenIsland => {
    // In the order they were first thanked, so a newcomer takes the next free plot and nobody moves.
    const residents = people.filter((p) => p.areaId === area.id && p.since).sort((x, y) => (x.since! < y.since! ? -1 : x.since! > y.since! ? 1 : x.id < y.id ? -1 : 1));
    const ring = ringFor(residents.length), cells = lotCells(ring), wild = ring + 1, lots: GardenLot[] = [{ a: 0, b: 0, kind: 'plaza' }];
    cells.forEach((cell, i) => {
      const person = residents[i];
      if (!person) { lots.push({ a: cell.a, b: cell.b, kind: 'meadow', pond: hash2(cell.a + 50, cell.b + 50, 4) < 0.3 }); return; }
      const taken = new Set<string>(), mine = (byPerson.get(person.id) ?? []).toSorted((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.id < y.id ? -1 : 1));
      const planted = mine.flatMap((k): GardenFlower[] => {
        const big = k.kind === 'shout-out', spot = place(k.id, big, taken);
        return spot ? [{ id: k.id, pid: person.id, tid: area.id, bed: spot.bed, qx: spot.x, qy: spot.y, at: Date.parse(k.at), big, spec: flowerFor(k) }] : [];
      });
      const beds = Math.max(1, ...planted.map((f) => f.bed + 1));
      flowers.push(...planted);
      plots.push({ pid: person.id, tid: area.id, a: cell.a, b: cell.b, beds, seeds: mine.map((k) => ({ id: k.id, from: k.fromId, at: Date.parse(k.at), golden: k.golden })) });
      lots.push({ a: cell.a, b: cell.b, kind: 'plot', pid: person.id, beds });
    });
    for (const cell of lotCells(wild)) if (cell.ring > ring) lots.push({ a: cell.a, b: cell.b, kind: 'wild', feature: feature(cell.a, cell.b, cell.ring) });
    return { tid: area.id, name: area.name, colour: colours.get(area.id)!, ring, wild, half: (wild + 0.5) * LOT + 2, ox: 0, oz: 0, thanks: kudos.filter((k) => k.areaId === area.id && k.at.startsWith(month)).length, lots };
  });
  // Rows across the picture, with water between.
  const step = 2 * Math.max(0, ...islands.map((i) => i.half)) * Math.SQRT2 + GAP, columns = Math.min(IN_A_ROW, islands.length), rows = Math.ceil(islands.length / columns);
  islands.forEach((island, i) => {
    const row = Math.floor(i / columns), inRow = Math.min(columns, islands.length - row * columns), across = (i % columns) - (inRow - 1) / 2, down = row - (rows - 1) / 2;
    island.ox = Math.round((across - down) * step * Math.SQRT1_2 * 100) / 100;
    island.oz = Math.round((-across - down) * step * Math.SQRT1_2 * 100) / 100;
  });
  // A bridge where people on neighbouring islands have thanked each other. A giver from an area that cannot be seen builds none.
  const links = new Map<string, number>(), at = new Map(islands.map((i) => [i.tid, i]));
  for (const k of kudos) {
    const from = homes.get(k.fromId), to = k.areaId;
    if (from && to && from !== to) { const key = [from, to].sort().join(' '); links.set(key, (links.get(key) ?? 0) + 1); }
  }
  const bridges = [...links].flatMap(([key, n]) => { const [a, b] = key.split(' ') as [string, string], [A, B] = [at.get(a), at.get(b)]; return A && B && Math.hypot(A.ox - B.ox, A.oz - B.oz) <= step * 1.25 ? [{ a, b, n }] : []; });
  return { islands, bridges, plots, flowers, flowerById: new Map(flowers.map((f) => [f.id, f])) };
}
