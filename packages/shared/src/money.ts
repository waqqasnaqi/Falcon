import type { CostGroupView, MoneyValue } from './api.ts';

/** Reads an amount as people type it or a spreadsheet copies it: 1,200.50, (300), -300, USD 1,200. Undefined when it is not one. */
export function parseMoney(text: string, currency: string): MoneyValue | null | undefined {
  let t = text.replace(/[\s\u00a0\u202f]/g, '').replace(/[\u2212\u2013]/g, '-');
  if (!t || t === '-') return null;
  const code = /^([A-Za-z]{3})(?=[-(\d.])|(?<=[\d)])([A-Za-z]{3})$/.exec(t);
  if (code) t = t.replace(code[0], '');
  let negative = false;
  if (/^\(.*\)$/.test(t)) { negative = true; t = t.slice(1, -1); }
  if (t.startsWith('-')) { if (negative) return undefined; negative = true; t = t.slice(1); }
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,4})?$/.test(t)) return undefined;
  const amount = t.replaceAll(',', '').replace(/^0+(?=\d)/, '');
  return { amount: negative && Number(amount) ? `-${amount}` : amount, currency: (code?.[1] ?? code?.[2] ?? currency).toUpperCase() };
}

/** Groups in reading order, each after the one it sits in. */
export function groupTree<T extends CostGroupView>(groups: T[]): (T & { depth: number })[] {
  const inside = Map.groupBy(groups, (g) => g.parentId);
  const list = (parent: string | null, depth: number): (T & { depth: number })[] => (inside.get(parent) ?? []).flatMap((g) => [{ ...g, depth }, ...list(g.id, depth + 1)]);
  return list(null, 0);
}
