const moneyFmt = new Intl.NumberFormat('he-IL', {
  style: 'currency',
  currency: 'ILS',
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});
export const fmtMoney = (n: number) => moneyFmt.format(n);

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** "אימון אחד" / "3 אימונים" */
export const countText = (n: number) => (n === 1 ? 'אימון אחד' : `${n} אימונים`);

/** "מתאמן אחד" / "12 מתאמנים" */
export const membersText = (n: number) => (n === 1 ? 'מתאמן אחד' : `${n} מתאמנים`);

/** "יום אחד" / "9 ימים" */
export const daysText = (n: number) => (n === 1 ? 'יום אחד' : `${n} ימים`);

/** Parses a typed amount ("120", "99.5") — returns NaN when empty or invalid. */
export const parseAmount = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));
