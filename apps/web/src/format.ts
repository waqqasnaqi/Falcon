const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (v: string) => whole.format(Number(v));
export const moneyExact = (v: string) => exact.format(Number(v));
export const number = (v: string | number) => String(Number(v));
export const date = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const monthName = (key: string, style: 'short' | 'long' = 'short') => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: style, timeZone: 'UTC' });
export const daysIn = (key: string) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).getUTCDate();
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Days in a grid, to one decimal. Panels show two. */
export const dayCount = (v: number, places = 1) => String(Number(v.toFixed(places)));
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const dateRange = (from: string, to: string) => (from === to ? date(from) : `${date(from)} to ${date(to)}`);
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
/** How long ago, in the largest unit that fits. */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.round((Date.parse(iso) - now) / 60_000), size = Math.abs(minutes);
  return size < 1 ? 'just now' : size < 60 ? relative.format(minutes, 'minute') : size < 1440 ? relative.format(Math.round(minutes / 60), 'hour') : relative.format(Math.round(minutes / 1440), 'day');
}
