import type { Explanation } from '@falcon/shared';
import { money, moneyExact, monthName, number } from '../format.ts';

/** Every calculation behind an amount, so it can be checked by hand. */
export function Working({ value: v, currency }: { value: Explanation; currency: string }) {
  return <>
    {(v.people.length > 0 || !v.other.length) && <><p className="mb-2 text-quiet">Working days × daily rate × people × allocation = {currency} {moneyExact(v.peopleTotal)}</p>
      <div className="relative overflow-x-auto"><table className="table text-[13px]">
        <thead><tr><th>Month</th><th>Role</th><th className="num">Days</th><th className="num">Daily rate</th><th className="num">People</th><th className="num">Allocation</th><th className="num">Cost</th></tr></thead>
        <tbody>{v.people.map((r, i) => (
          <tr key={i}><td className="whitespace-nowrap">{monthName(r.month)} {r.month.slice(0, 4)}</td><td>{r.role}<span className="block text-quiet">{r.team}</span></td><td className="num">{r.workingDays}</td><td className="num">{moneyExact(r.dailyRate)}</td><td className="num">{number(r.quantity)}</td><td className="num">{number(r.allocation)}%</td><td className="num font-medium">{money(r.amount)}</td></tr>
        ))}</tbody>
      </table></div></>}
    {v.other.length > 0 && <><p className={`mb-2 text-quiet ${v.people.length ? 'mt-5' : ''}`}>Other costs = {currency} {moneyExact(v.otherTotal)}</p>
      <table className="table text-[13px]"><thead><tr><th>Month</th><th>Cost</th><th className="num">Part of the month</th><th className="num">Cost</th></tr></thead>
        <tbody>{v.other.map((r, i) => <tr key={i}><td className="whitespace-nowrap">{monthName(r.month)} {r.month.slice(0, 4)}</td><td>{r.name}</td><td className="num">{r.days && r.days < r.daysInMonth ? `${r.days} of ${r.daysInMonth} days` : '–'}</td><td className="num font-medium">{money(r.amount)}</td></tr>)}</tbody></table></>}
  </>;
}
