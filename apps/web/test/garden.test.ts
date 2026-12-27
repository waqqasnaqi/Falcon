import { expect, it } from 'vitest';
import type { GardenView, KudosView } from '@falcon/shared';
import { flowerFor, layOut } from '../src/garden/layout.ts';

const areas = ['cards', 'loans', 'risk', 'tax', 'web'].map((id) => ({ id, name: id, thank: true }));
const person = (id: string, areaId: string, since: string | null = '2027-01-01') => ({ id, name: id, areaId, since });
let n = 0;
const kudo = (toId: string, areaId: string, fromId = 'x', extra: Partial<KudosView> = {}): KudosView => ({ id: `k${++n}`, toId, to: toId, fromId, from: fromId, areaId, area: areaId, kind: 'thanks', note: '', at: new Date(Date.UTC(2027, 3, 1, 0, n)).toISOString(), golden: false, canEdit: false, canRemove: false, ...extra });
const lay = (v: Partial<Pick<GardenView, 'areas' | 'people' | 'kudos'>>) => layOut({ areas, people: [], kudos: [], ...v }, '2027-04');
const spots = (m: ReturnType<typeof lay>) => Object.fromEntries(m.flowers.map((f) => [f.id, `${f.bed} ${f.qx} ${f.qy}`]));

it('gives every area an island of its own that touches no other', () => {
  const { islands } = lay({});
  expect(islands.map((i) => i.tid)).toEqual(areas.map((a) => a.id));
  expect(new Set(islands.map((i) => i.colour)).size).toBe(5);
  for (const a of islands) for (const b of islands) if (a !== b) expect(Math.max(Math.abs(a.ox - b.ox), Math.abs(a.oz - b.oz))).toBeGreaterThan(a.half + b.half);
});
it('gives a plot to everyone who has been thanked, in that order, and grows the island to fit', () => {
  const people = [person('new', 'cards', null), person('second', 'cards', '2027-02-01'), person('first', 'cards'), ...Array.from({ length: 40 }, (_, i) => person(`p${i}`, 'loans'))];
  const { plots, islands } = lay({ people });
  expect(plots.filter((p) => p.tid === 'cards').map((p) => p.pid)).toEqual(['first', 'second']);
  const loans = plots.filter((p) => p.tid === 'loans');
  expect(new Set(loans.map((p) => `${p.a} ${p.b}`)).size).toBe(40);
  expect(islands[1]!.ring).toBeGreaterThan(islands[0]!.ring);
});
it('never plants two flowers in one place, and leaves the others alone when one fades', () => {
  const people = [person('ada', 'cards')], kudos = Array.from({ length: 150 }, (_, i) => kudo('ada', 'cards', 'x', { kind: i % 9 ? 'thanks' : 'shout-out' })), full = lay({ people, kudos });
  const taken = full.flowers.flatMap((f) => (f.big ? [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => `${f.bed} ${f.qx + x!} ${f.qy + y!}`) : [`${f.bed} ${f.qx} ${f.qy}`]));
  expect(new Set(taken).size).toBe(taken.length);
  expect(full.flowers.length).toBeGreaterThan(100);
  // A bed holds 36. What does not fit is still counted, and is in the list.
  expect(full.plots[0]).toMatchObject({ beds: 4 });
  expect(full.plots[0]!.seeds).toHaveLength(150);
  const few = kudos.slice(0, 12), before = spots(lay({ people, kudos: few })), after = spots(lay({ people, kudos: few.slice(1) }));
  expect(Object.keys(after).filter((id) => after[id] !== before[id]).length).toBeLessThanOrEqual(1);
});
it('draws the same flower for the same thank-you every time', () => {
  expect(flowerFor({ id: 'a', kind: 'kudos', golden: false })).toEqual(flowerFor({ id: 'a', kind: 'kudos', golden: false }));
  for (let i = 0; i < 30; i++) expect(['sunflower', 'beanstalk']).toContain(flowerFor({ id: `s${i}`, kind: 'shout-out', golden: false }).kind);
});
it('builds bridges only between islands that can be seen', () => {
  const people = [person('ada', 'cards'), person('ben', 'loans')], kudos = [kudo('ada', 'cards', 'ben'), kudo('ben', 'loans', 'ada'), kudo('ada', 'cards', 'someone hidden')];
  expect(lay({ people, kudos }).bridges).toEqual([{ a: 'cards', b: 'loans', n: 2 }]);
  expect(lay({ people, kudos }).islands[0]!.thanks).toBe(2);
});
