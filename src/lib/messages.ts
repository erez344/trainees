import type { Member } from '../db';
import type { MonthLine } from './billing';
import { monthName } from './dates';
import { fmtMoney, countText } from './money';
import type { AppSettings, Templates } from './settings';

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** Fills {placeholders}. Unknown ones are left as they are; empty lines left by empty values are removed. */
export function fill(template: string, values: Record<string, string>): string {
  return template
    .replace(/\{([^{}]+)\}/g, (all, k: string) => (k in values ? values[k] : all))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const PLACEHOLDERS: Record<keyof Templates, string[]> = {
  pay: ['שם', 'חודש', 'פירוט', 'סכום', 'חתימה'],
  debt: ['שם', 'סכום', 'חודשים', 'חתימה'],
  nudge: ['שם', 'ימים', 'חתימה'],
  punch: ['שם', 'נותרו', 'חתימה'],
};

const sign = (s: AppSettings) => [s.signature, s.businessName].filter(Boolean).join(' · ');

/** Asks for exactly the items that are still open (one month or several). */
export function payMessage(m: Member, lines: MonthLine[], s: AppSettings): string {
  const open = lines.filter((l) => l.unpaid.length);
  const several = open.length > 1;
  const details = open.flatMap((l) => l.unpaid.map((c) => `• ${c.label}${several ? ` (${monthName(l.month)})` : ''}: ${fmtMoney(c.amount)}`));
  const owed = open.reduce((n, l) => n + l.unpaid.reduce((k, c) => k + c.amount, 0), 0);
  return fill(s.templates.pay, {
    שם: firstName(m.name),
    חודש: open.map((l) => monthName(l.month)).join(', '),
    פירוט: details.join('\n'),
    סכום: fmtMoney(owed),
    חתימה: sign(s),
  });
}

export function debtMessage(m: Member, balance: number, months: MonthLine[], s: AppSettings): string {
  return fill(s.templates.debt, {
    שם: firstName(m.name),
    סכום: fmtMoney(balance),
    חודשים: months.map((l) => monthName(l.month)).join(', '),
    חתימה: sign(s),
  });
}

export function nudgeMessage(m: Member, days: number, s: AppSettings): string {
  return fill(s.templates.nudge, { שם: firstName(m.name), ימים: String(days), חתימה: sign(s) });
}

export function punchMessage(m: Member, left: number, s: AppSettings): string {
  const text = left <= 0 ? 'לא נשארו אימונים' : left === 1 ? 'נשאר אימון אחד' : `נשארו ${countText(left)}`;
  return fill(s.templates.punch, { שם: firstName(m.name), נותרו: text, חתימה: sign(s) });
}

/** Israeli local numbers (05x…) become international (9725x…). */
export function normalizePhone(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = '972' + digits.slice(1);
  return digits;
}

export const hasPhone = (phone: string) => normalizePhone(phone).length >= 9;

export function whatsappLink(phone: string, text?: string): string {
  const number = normalizePhone(phone);
  return `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/** Opens WhatsApp with the message ready; the user presses send there. */
export function openWhatsApp(phone: string, text?: string) {
  window.open(whatsappLink(phone, text), '_blank', 'noopener');
}
