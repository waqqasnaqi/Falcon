import { useQuery } from '@tanstack/react-query';
import { CAPABILITY_NAMES, PAGES, PAGE_NAMES, PERMISSION_NAMES, type Capability, type Level, type OwnAccessView, type Page } from '@falcon/shared';
import { get } from '../api.ts';
import { AREA_LEVELS } from '../components/KudosAreas.tsx';
import { Failed, Loading, TableBox } from '../components/ui.tsx';

export const LEVEL_NAMES: Record<Level, string> = { none: 'No access', read: 'View', write: 'View and change' };
const list = new Intl.ListFormat('en', { type: 'conjunction' });

/** Pages that hold nothing but costs. */
const COST_PAGES: Page[] = ['plan.cost', 'plan.budget'];

/** What the reader may do and why, so they know what to ask for. */
export function AccessPage() {
  const view = useQuery({ queryKey: ['access'], queryFn: () => get<OwnAccessView>('/access') });
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { username, person, superAdmin, groups, pages, permissions, areas } = view.data;
  return (
    <main className="grid w-full max-w-[860px] gap-8 px-6 pt-5 pb-10">
      <div className="min-w-0 max-sm:flex-1"><h1>My access</h1><p className="max-w-[70ch] text-quiet">You are signed in as {username}{person ? `, linked to ${person} in the directory` : ', not linked to a person in the directory'}. {superAdmin ? 'You are a SuperAdmin, so you can see and change everything.' : 'Access comes from your groups. To change it, ask a SuperAdmin.'}</p></div>
      {!superAdmin && <section><h2 className="mb-2">Your groups</h2>
        {groups.length ? <TableBox label="Your groups"><thead><tr><th>Group</th><th>Roles it gives you</th></tr></thead><tbody>{groups.map((g) => <tr key={g.name}><td className="font-medium">{g.name}</td><td>{g.roles.join(', ') || <span className="text-quiet">None</span>}</td></tr>)}</tbody></TableBox>
          : <p className="text-quiet">You are not in any group yet, so you cannot open any pages.</p>}</section>}
      {!superAdmin && <section><h2 className="mb-2">Pages</h2>
        <TableBox label="Pages"><thead><tr><th>Page</th><th>You can</th><th>Because of</th></tr></thead>
          {(Object.keys(CAPABILITY_NAMES) as Capability[]).map((c) => <tbody key={c}><tr><th colSpan={3} scope="rowgroup" className="bg-raised text-ink!">{CAPABILITY_NAMES[c]}</th></tr>
            {pages.filter((p) => PAGES[p.page] === c).map((p) => {
              const hidden = p.level !== 'none' && COST_PAGES.includes(p.page) && !permissions.some((x) => x.permission === 'view-costs'), level = hidden ? 'none' : p.level;
              return <tr key={p.page} className="[&>td]:border-b! [&>td]:border-line!"><td>{PAGE_NAMES[p.page]}</td><td className={level === 'none' ? 'text-quiet' : 'font-medium'}>{LEVEL_NAMES[level]}</td><td className="text-quiet">{hidden ? `Also needs “${PERMISSION_NAMES['view-costs'].toLowerCase()}”` : list.format(p.from)}</td></tr>; })}</tbody>)}
        </TableBox></section>}
      {!superAdmin && <section><h2 className="mb-2">Kudos garden</h2>
        {areas.length ? <TableBox label="Kudos garden"><thead><tr><th>Area</th><th>You can</th></tr></thead><tbody>{areas.map((a) => <tr key={a.name}><td>{a.name}</td><td className="font-medium">{AREA_LEVELS[a.thank ? 'write' : 'read']}</td></tr>)}</tbody></TableBox>
          : <p className="text-quiet">You cannot see any area’s island.</p>}</section>}
      {!superAdmin && <section><h2 className="mb-2">Extra permissions</h2>
        {permissions.length ? <TableBox label="Extra permissions"><thead><tr><th>You can also</th><th>Because of</th></tr></thead><tbody>{permissions.map((p) => <tr key={p.permission}><td className="font-medium">{PERMISSION_NAMES[p.permission]}</td><td className="text-quiet">{list.format(p.from)}</td></tr>)}</tbody></TableBox>
          : <p className="text-quiet">None. Rates, costs and contact details are hidden from you.</p>}</section>}
    </main>
  );
}
