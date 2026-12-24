import { useState } from 'react';
import type { HolidayReport } from '@falcon/shared';
import { api, refresh } from '../api.ts';
import { localToday, plural } from '../format.ts';
import { Button, Dialog, Field, Form } from './ui.tsx';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const weekendText = (days: number[]) => days.map((d) => WEEKDAYS[d - 1]).join(' and ') || 'none';
export const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export function WeekendDays({ value }: { value: number[] }) {
  return <fieldset><legend className="mb-1.5 font-medium">Weekend</legend><div className="flex flex-wrap gap-x-5 gap-y-2">{WEEKDAYS.map((d, i) => <label key={d} className="flex items-center gap-2"><input type="checkbox" name="weekend" value={i + 1} defaultChecked={value.includes(i + 1)} className="size-4 accent-(--slate)" />{d}</label>)}</div></fieldset>;
}

/** A year folds away once it is over. */
export function HolidayYears<H extends { date: string; name: string }>({ holidays, onDelete }: { holidays: H[]; onDelete?: ((h: H) => void) | undefined }) {
  const years = [...Map.groupBy(holidays, (h) => h.date.slice(0, 4))].sort(([a], [b]) => b.localeCompare(a)), thisYear = localToday().slice(0, 4);
  return years.map(([year, list]) => <details key={year} open={year >= thisYear} className="mb-2 rounded-[8px] border border-line bg-surface"><summary className="px-3 py-2 font-medium">{year} <span className="font-normal text-quiet">{plural(list.length, 'holiday')}</span></summary>
    <ul>{list.map((h) => <li key={`${h.date} ${h.name}`} className="flex items-center justify-between gap-3 border-t border-line py-1 pr-2 pl-3"><span className="grid flex-1 gap-x-4 py-1 sm:grid-cols-[13rem_1fr]"><span className="text-quiet">{longDate(h.date)}</span>{h.name}</span>
      {onDelete && <Button variant="quiet" className="h-7! px-2!" aria-label={`Delete ${h.name} on ${longDate(h.date)}`} onClick={() => onDelete(h)}>Delete</Button>}</li>)}</ul></details>);
}

/** Takes a pasted year of holidays, and lists the lines it could not read. */
export function AddHolidays({ to, path, extra = {}, onClose, onDone }: { to?: string | undefined; path: string; extra?: object; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const [report, setReport] = useState<HolidayReport>();
  return <Dialog title={`Add holidays${to ? ` to ${to}` : ''}`} description="One on each line: the date, then the name. You can paste a whole year." onClose={onClose}>
    {report ? <div className="grid gap-4"><p>{plural(report.added, 'holiday')} added. {plural(report.skipped.length, 'line was', 'lines were')} left out:</p><ul className="grid gap-2">{report.skipped.map((x, i) => <li key={i} className="border-b border-line pb-2"><span className="block font-medium">{x.line}</span><span className="text-bad">{x.reason}</span></li>)}</ul><Button className="justify-self-end" onClick={onClose}>Done</Button></div>
      : <Form submit="Add holidays" onCancel={onClose} action={async (v) => { const r = await api<HolidayReport>('POST', path, { ...v, ...extra }); if (!r.skipped.length) return onDone(`${plural(r.added, 'holiday')} added`); await refresh(); setReport(r); }}>
        <Field label="Holidays" name="lines" long hint="Such as 2 Dec 2027, National Day" /></Form>}
  </Dialog>;
}
