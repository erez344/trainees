// All dates are local calendar strings (YYYY-MM-DD / YYYY-MM) to avoid time-zone drift.

export const pad = (n: number) => String(n).padStart(2, '0');

export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => toISO(new Date());

export function parseISO(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const monthOf = (iso: string) => iso.slice(0, 7);
export const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const currentMonth = () => monthKey(new Date());

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}

/** First and last day of a month, inclusive. */
export function monthRange(month: string): [string, string] {
  const [y, m] = month.split('-').map(Number);
  return [`${month}-01`, toISO(new Date(y, m, 0))];
}

const monthFmt = new Intl.DateTimeFormat('he-IL', { month: 'long' });
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return monthFmt.format(new Date(y, m - 1, 1));
}
export function monthLabel(month: string): string {
  const year = month.slice(0, 4);
  return new Date().getFullYear() === Number(year) ? monthName(month) : `${monthName(month)} ${year}`;
}

export const WEEKDAYS_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
export const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

/** "יום ב׳ 3.11" */
export function dayLabel(iso: string): string {
  const d = parseISO(iso);
  return `יום ${WEEKDAYS_SHORT[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`;
}

/** "היום" / "מחר" / "יום ב׳ 3.11" */
export function relativeDayLabel(iso: string): string {
  const today = todayISO();
  if (iso === today) return 'היום';
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (iso === toISO(tomorrow)) return 'מחר';
  return dayLabel(iso);
}

export const shortDate = (iso: string) => {
  const d = parseISO(iso);
  return `${d.getDate()}.${d.getMonth() + 1}`;
};

export function toMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export const daysLeftInMonth = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
};

export function addDays(iso: string, n: number): string {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** Whole days from a to b (b later → positive). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86_400_000);
}

export const nowTime = () => {
  const n = new Date();
  return `${pad(n.getHours())}:${pad(n.getMinutes())}`;
};

/** "3.11.24" style long date for history lines. */
export const fullDate = (iso: string) => {
  const d = parseISO(iso);
  return `${d.getDate()}.${d.getMonth() + 1}.${String(d.getFullYear()).slice(2)}`;
};

/** "שנה ו־3 חודשים" — how long since a date. */
export function durationSince(iso: string): string {
  const today = todayISO();
  if (iso > today) return 'מתחיל/ה בקרוב';
  const a = parseISO(iso);
  const b = parseISO(today);
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months--;
  if (months < 1) {
    const days = daysBetween(iso, today);
    return days === 0 ? 'מהיום' : days === 1 ? 'יום אחד' : `${days} ימים`;
  }
  const y = Math.floor(months / 12);
  const m = months % 12;
  const yText = y === 0 ? '' : y === 1 ? 'שנה' : y === 2 ? 'שנתיים' : `${y} שנים`;
  const mText = m === 0 ? '' : m === 1 ? 'חודש' : m === 2 ? 'חודשיים' : `${m} חודשים`;
  if (yText && mText) return `${yText} ו${/^\d/.test(mText) ? '־' : ''}${mText}`;
  return yText || mText || 'חודש';
}
