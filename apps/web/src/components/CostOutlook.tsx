import type { BudgetView } from '@falcon/shared';
import { money, moneyExact } from '../format.ts';

/** Where the plan is heading: spent so far, what is still to come, and the budget they have to fit in. */
export function CostOutlook({ whole, currency }: { whole: BudgetView['whole']; currency: string }) {
  const { budget, actual, open, estimate, left } = whole;
  const [spent, coming, end] = [Math.max(0, Number(actual ?? 0)), Number(open), Number(budget?.inPlan ?? 0)];
  const scale = Math.max(spent + coming, end) || 1;
  const share = (n: number) => `${(n / scale) * 100}%`;
  const over = left !== null && Number(left) < 0;
  return <>
    <p className="mt-0.5 text-quiet">Expected to cost <strong className="font-semibold text-ink">{currency} {money(estimate)}</strong>{left === null ? '. No budget is set.' : Math.round(Number(left)) === 0 ? ', exactly the budget.' : <>, which is <strong className={`font-semibold ${over ? 'text-bad' : 'text-good'}`}>{money(String(Math.abs(Number(left))))} {over ? 'over' : 'under'}</strong> the budget.</>}</p>
    <div aria-hidden className="grow-across relative mt-4 h-5">
      <span className="absolute inset-y-0 left-0 rounded-l-[4px] bg-have" style={{ width: share(spent) }} />
      <span className={`absolute inset-y-0 rounded-r-[4px] border-[1.5px] border-quiet ${spent ? 'ml-0.5' : 'rounded-l-[4px]'}`} style={{ left: share(spent), width: `max(0px, calc(${share(coming)} - 2px))` }} />
      {budget && <span className="absolute -inset-y-1.5 w-[3px] -translate-x-full rounded-full bg-ink" style={{ left: share(end) }} />}
    </div>
    <dl className="mt-2.5 flex flex-wrap gap-x-7 gap-y-1">
      {([['bg-have', 'Actuals', actual ?? '0'], ['border-[1.5px] border-quiet', 'Forecast still to come', open], ...(budget ? [['w-[3px]! rounded-full bg-ink', budget.currency === currency ? 'Budget' : `Budget, ${budget.currency} ${money(budget.amount)}`, budget.inPlan]] : [])] as const).map(([mark, label, value]) => (
        <div key={label} className="flex items-center gap-2"><span aria-hidden className={`size-3 rounded-[3px] ${mark}`} /><dt className="text-quiet">{label}</dt><dd className="font-medium" title={moneyExact(value!)}>{money(value!)}</dd></div>))}
    </dl>
  </>;
}
