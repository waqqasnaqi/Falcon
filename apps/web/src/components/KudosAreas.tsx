import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { Choice, Level, UserView } from '@falcon/shared';
import { api, messageOf, refresh } from '../api.ts';
import { Empty, TableBox, useNotify } from './ui.tsx';

export const AREA_LEVELS: Record<Level, string> = { none: 'No access', read: 'See', write: 'See and thank' };

/** Whose island each user can see, and where they can thank people. Every choice is saved as it is made. */
export function KudosAreas({ users, areas }: { users: UserView[]; areas: Choice[] }) {
  const notify = useNotify(), [busy, setBusy] = useState<string>();
  if (!areas.length) return <Empty title="No areas yet">The Kudos garden has an island for every area. Add areas under <Link to="/capacity/teams" className="text-slate underline">Capacity, Teams</Link> first.</Empty>;
  const save = async (user: UserView, area: Choice, to: Level | null) => {
    setBusy(`${user.id} ${area.id}`);
    try { await api('PUT', `/users/${user.id}/area`, { areaId: area.id, from: user.areas[area.id]!.set, to }); notify({ message: `${user.username}, ${area.name}: ${to ? AREA_LEVELS[to].toLowerCase() : 'follows their groups'}` }); }
    catch (e) { notify({ message: messageOf(e), bad: true }); } finally { await refresh(); setBusy(undefined); }
  };
  return <>
    <p className="mb-3 max-w-[80ch] text-quiet">Each area has an island in the Kudos garden. Groups decide who sees which one, and a choice made here replaces that for one user. It applies from their next click.</p>
    <TableBox label="Kudos areas">
      <thead><tr><th className="sticky left-0 z-10 bg-surface">User</th>{areas.map((a) => <th key={a.id} className="min-w-[210px]">{a.name}</th>)}</tr></thead>
      <tbody>{users.map((u) => <tr key={u.id}>
        <th scope="row" className="sticky left-0 z-10 bg-surface text-ink!"><span className="font-medium">{u.username}</span><span className="block text-[13px] font-normal text-quiet">{u.personName ?? 'Not linked to a person'}{!u.active && ', inactive'}</span></th>
        {areas.map((a) => { const { roles, set } = u.areas[a.id]!; return <td key={a.id} className="py-1.5!">
          {u.superAdmin ? <span className="block py-2 text-quiet">See and thank, as SuperAdmin</span>
            : <select aria-label={`${u.username} in ${a.name}`} disabled={busy === `${u.id} ${a.id}`} value={set ?? ''} onChange={(e) => void save(u, a, (e.target.value || null) as Level | null)} className={`control ${set ? 'font-medium' : 'text-quiet!'}`}>
              <option value="">From groups: {AREA_LEVELS[roles].toLowerCase()}</option>{Object.entries(AREA_LEVELS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</td>; })}
      </tr>)}</tbody>
    </TableBox></>;
}
