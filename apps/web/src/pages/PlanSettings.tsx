import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { canAccess, type PlanSettingsView } from '@falcon/shared';
import { api, get, refresh } from '../api.ts';
import { AddHolidays, HolidayYears, WeekendDays, weekendText } from '../components/Holidays.tsx';
import { Button, Confirm, Dialog, ExportButton, Failed, Field, Form, Loading, saveChanges, useNotify } from '../components/ui.tsx';
import { plural } from '../format.ts';
import { useAccess } from '../session.ts';

type Open = { kind: 'holidays' | 'weekend' } | { kind: 'delete'; date: string; name: string };

export function PlanSettings() {
  const { plan: planId } = useParams({ from: '/plans/$plan/settings' });
  const canWrite = canAccess(useAccess(), 'plan.configuration', 'write');
  const view = useQuery({ queryKey: ['plan-settings', planId], queryFn: () => get<PlanSettingsView>(`/plans/${planId}/settings`) });
  const [open, setOpen] = useState<Open>();
  const [choice, setChoice] = useState<string>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { plan, hoursPerDay, calendar, weekend, holidays, calendars } = view.data;
  const base = `/plans/${planId}`, own = calendar === 'own', hours = String(Number(hoursPerDay));
  const next = choice ?? calendar, followed = calendars.find((c) => c.id === calendar)?.name;
  const inside = holidays.filter((h) => h.date >= plan.startDate && h.date <= plan.endDate), outside = holidays.length - inside.length;
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); setChoice(undefined); close(); notify({ message }); };
  const editOwn = canWrite && own;
  return (
    <main className="grid w-full max-w-[860px] gap-10 px-6 pt-5 pb-10">
      <div className="flex items-start justify-between gap-4"><div className="min-w-0 max-sm:flex-1"><h1>Plan settings</h1><p className="text-quiet">Working days and hours decide what this plan costs and how many people it needs.</p></div><ExportButton path={`${base}/settings`} /></div>
      <section className="[&_form>div:last-child]:justify-start">
        <h2 className="mb-3">Working time</h2>
        <Form key={`${hours} ${calendar}`} submit="Save settings" action={async (v) => { await saveChanges(`${base}/settings`, { hoursPerDay: hours, calendar }, { hoursPerDay: v.hoursPerDay, calendar: v.calendar }); await done('Settings saved'); }}>
          <fieldset disabled={!canWrite} className="grid items-start gap-4 sm:grid-cols-2">
            <Field label="Hours in a working day" name="hoursPerDay" inputMode="decimal" defaultValue={hours} hint="Turns hourly rates into daily costs. Other rates do not use it." />
            <Field label="Holidays and weekend" name="calendar" defaultValue={calendar} onChange={(e) => setChoice(e.target.value)} hint={next === 'own' ? 'Kept here, and not changed by Capacity' : 'Kept under Capacity, Settings, and shared with everyone who follows it'}>
              {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}, {plural(c.holidays, 'holiday')}</option>)}
              <option value="own">Only for this plan</option>
            </Field>
          </fieldset>
          {next !== calendar && <p className="rounded-[5px] bg-raised px-3 py-2">{next === 'own' ? `This plan starts with a copy of ${followed}, so its cost stays the same until you change something.` : `The plan's cost is worked out again with this calendar.${own && holidays.length ? ` The ${plural(holidays.length, 'holiday')} kept only for this plan ${holidays.length === 1 ? 'is' : 'are'} removed.` : ''}`}</p>}
        </Form>
      </section>
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div><h2>Days off during this plan</h2><p className="text-quiet">Weekend: {weekendText(weekend)}{!own && `. Set in Capacity, under ${followed}.`}</p></div>
          {editOwn && <div className="flex gap-2"><Button onClick={() => setOpen({ kind: 'weekend' })}>Change weekend</Button><Button onClick={() => setOpen({ kind: 'holidays' })}>Add holidays</Button></div>}</div>
        <HolidayYears holidays={inside} onDelete={editOwn ? (h) => setOpen({ kind: 'delete', ...h }) : undefined} />
        {!inside.length && <p className="text-quiet">No holidays fall within the plan, so every weekday counts as a working day.</p>}
        {outside > 0 && <p className="mt-2 text-quiet">{plural(outside, 'holiday')} outside the plan's dates {outside === 1 ? 'is' : 'are'} not listed.</p>}
      </section>
      {open?.kind === 'holidays' && <AddHolidays to="this plan" path={`${base}/holidays`} onClose={close} onDone={done} />}
      {open?.kind === 'weekend' && <Dialog title="Change the weekend" description="Only for this plan. Its cost is worked out again." onClose={close}>
        <Form submit="Save weekend" onCancel={close} action={async (_, data) => { await saveChanges(`${base}/settings`, { weekend }, { weekend: data.getAll('weekend').map(Number) }); await done('Weekend saved'); }}><WeekendDays value={weekend} /></Form></Dialog>}
      {open?.kind === 'delete' && <Confirm title={`Delete ${open.name}?`} action="Delete" danger onClose={close} run={async () => { await api('DELETE', `${base}/holidays/${open.date}`); await done('Holiday deleted'); }}>It becomes a working day, so the plan's cost is worked out again.</Confirm>}
    </main>
  );
}
