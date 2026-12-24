import { groupTree, type CostGroupView } from '@falcon/shared';

/** Cost groups for a drop-down, indented to show what sits inside what. */
export const groupOptions = (groups: CostGroupView[], without: ReadonlySet<string> = new Set()) =>
  groupTree(groups).filter((g) => !without.has(g.id)).map((g) => ({ value: g.id, label: `${'\u00a0\u00a0\u00a0'.repeat(g.depth)}${g.name}` }));
/** A group and everything inside it: places it cannot be moved to. */
export function groupAndInside(groups: CostGroupView[], id: string): Set<string> {
  const found = new Set([id]);
  for (const g of groupTree(groups)) if (g.parentId && found.has(g.parentId)) found.add(g.id);
  return found;
}
