import { sql, type RawBuilder } from 'kysely';

/** The most of one kind that search returns. One more is read, to know whether to say there are others. */
export const MOST = 6;
export interface Found { id: string; name: string; detail: string; status: string | null; date: string | null; planId: string | null; planName: string | null }

type Text = RawBuilder<string>;
/** Every word has to be found, in any order. At least one must be in the record itself, or a plan's name would bring up everything in it. */
export function wordsOf(q: string): { where: (own: Text, around?: Text) => RawBuilder<boolean>; rank: (name: Text) => RawBuilder<number> } {
  const words = [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8), whole = words.join(' ');
  const has = (text: Text) => words.map((w) => sql`instr(fold(${text}), ${w}) > 0`);
  return {
    where: (own, around) => (around ? sql<boolean>`(${sql.join(has(sql`${own} || ' ' || ${around}`), sql` and `)} and (${sql.join(has(own), sql` or `)}))` : sql<boolean>`(${sql.join(has(own), sql` and `)})`),
    /** Names that start with the words first, then names with a word that does, then the rest. */
    rank: (name) => sql<number>`case when instr(fold(${name}), ${whole}) = 1 then 0 when instr(' ' || fold(${name}), ${` ${whole}`}) > 0 then 1 when instr(fold(${name}), ${whole}) > 0 then 2 else 3 end`,
  };
}
