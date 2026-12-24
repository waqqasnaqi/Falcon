const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (v: string) => whole.format(Number(v));
export const moneyExact = (v: string) => exact.format(Number(v));
export const number = (v: string | number) => String(Number(v));
export const date = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const monthName = (key: string, style: 'short' | 'long' = 'short') => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: style, timeZone: 'UTC' });
export const daysIn = (key: string) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).getUTCDate();
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
