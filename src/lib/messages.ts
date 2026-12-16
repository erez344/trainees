import type { Charge, Group, Member, Payment, Session } from '../db';
import type { AttendanceLine } from './attendance';
import { due, type MonthCover, type MonthLine } from './billing';
import { WEEKDAYS_SHORT, dayLabel, fullDate, monthName, parseISO, shortDate } from './dates';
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

/** Personal sessions of a month, by month (see billing.personalDates). */
export type SessionDates = Map<string, Session[]>;

/** "א׳ 6.12, ג׳ 8.12, א׳ 13.12" */
const datesLine = (list: Session[]) => list.map((x) => `${WEEKDAYS_SHORT[parseISO(x.date).getDay()]} ${shortDate(x.date)}`).join(', ');

/** Under a personal-training item: the dates of its sessions. */
function withDates(line: string, c: Pick<Charge, 'kind' | 'month'>, dates?: SessionDates): string {
  const list = c.kind === 'personal' ? dates?.get(c.month) : undefined;
  return list?.length ? `${line}\n   ${datesLine(list)}` : line;
}

/** Asks for exactly the items that are still open (one month or several). */
export function payMessage(m: Member, lines: MonthLine[], s: AppSettings, dates?: SessionDates): string {
  const open = lines.filter((l) => l.unpaid.length);
  const several = open.length > 1;
  const details = open.flatMap((l) =>
    l.unpaid.map((c) =>
      withDates(`• ${c.label}${several ? ` (${monthName(l.month)})` : ''}: ${fmtMoney(due(c))}${c.part ? ` (נשאר מתוך ${fmtMoney(c.amount)})` : ''}`, c, dates),
    ),
  );
  const owed = open.reduce((n, l) => n + l.unpaid.reduce((k, c) => k + due(c), 0), 0);
  const names = open.map((l) => monthName(l.month));
  const monthsText = names.length > 1 ? `${names.slice(0, -1).join(', ')} ו${names[names.length - 1]}` : names.join('');
  // An old debt joined with this month: "עבור חודש נובמבר, דצמבר" → "עבור החודשים נובמבר ודצמבר".
  const template = several ? s.templates.pay.replace('חודש {חודש}', 'החודשים {חודש}') : s.templates.pay;
  return fill(template, {
    שם: firstName(m.name),
    חודש: monthsText,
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

// ---------------------------------------------------------------------------
// Detailed reports to send a member (what they paid and when, which sessions they came to)
// ---------------------------------------------------------------------------

export type Period = 'month' | '3m' | 'all';
export const PERIOD_LABEL: Record<Period, string> = { month: 'החודש', '3m': '3 חודשים', all: 'הכול' };

/** First day included in a period. */
export function periodStart(p: Period): string {
  const now = new Date();
  if (p === 'all') return '2000-01-01';
  const d = new Date(now.getFullYear(), now.getMonth() - (p === '3m' ? 2 : 0), 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

const periodText = (p: Period) => (p === 'month' ? 'החודש' : p === '3m' ? '3 החודשים האחרונים' : 'מאז שהתחלת');

/** A coming month: what it will charge and how much of it is paid ahead. */
export interface ComingMonth extends MonthCover {
  items: Omit<Charge, 'createdAt'>[];
}

export function paymentReport(
  m: Member,
  lines: MonthLine[],
  payments: Payment[],
  coming: ComingMonth[],
  period: Period,
  s: AppSettings,
  dates?: SessionDates,
): string {
  const out: string[] = [`היי ${firstName(m.name)},`, `פירוט התשלומים שלך (${periodText(period)}):`];
  for (const l of [...lines].reverse()) {
    out.push('', `*${monthName(l.month)}*`);
    for (const c of l.charges.filter((c) => c.amount > 0)) {
      const st = c.paid === 1 || c.amount <= 0 ? `✓ שולם${c.paidAt ? ` ב־${fullDate(c.paidAt)}` : ''}` : c.part ? `שולם ${fmtMoney(c.part)}, נשאר ${fmtMoney(due(c))}` : '✗ לא שולם';
      out.push(withDates(`• ${c.label}: ${fmtMoney(c.amount)} — ${st}`, c, dates));
    }
  }
  if (payments.length) {
    out.push('', '*תשלומים שהתקבלו*');
    for (const p of payments) out.push(`• ${fullDate(p.date)}: ${fmtMoney(p.amount)}${p.method === 'other' ? '' : ` (${METHOD_TEXT[p.method]})`}${p.note ? ` — עבור ${p.note}` : ''}`);
  }
  const owed = lines.reduce((n, l) => n + l.unpaid.reduce((k, c) => k + due(c), 0), 0);
  out.push('', owed > 0 ? `נשאר לתשלום: ${fmtMoney(owed)}` : 'הכול שולם, תודה! ✓');
  if (coming.length) {
    out.push('', '*החודשים הבאים*');
    for (const x of coming) {
      const st = x.paid >= x.total - 0.001 ? '✓ שולם מראש' : x.paid > 0 ? `שולם מראש ${fmtMoney(x.paid)} מתוך ${fmtMoney(x.total)}` : 'עוד לא שולם';
      out.push('', `*${monthName(x.month)}* · ${fmtMoney(x.total)} — ${st}`);
      for (const c of x.items.filter((c) => c.amount > 0)) out.push(withDates(`• ${c.label}: ${fmtMoney(c.amount)}`, c, dates));
    }
  }
  const sig = sign(s);
  if (sig) out.push('', sig);
  return out.join('\n');
}

const METHOD_TEXT: Record<Payment['method'], string> = { cash: 'מזומן', bit: 'ביט / פייבוקס', transfer: 'העברה', card: 'אשראי', other: 'אחר' };

export function attendanceReport(m: Member, lines: AttendanceLine[], period: Period, s: AppSettings, groups: Map<number, Group>): string {
  const out: string[] = [`היי ${firstName(m.name)},`, `פירוט הנוכחות שלך (${periodText(period)}):`];
  const byMonth = new Map<string, AttendanceLine[]>();
  lines = lines.filter((l) => l.present !== null); // not marked yet: nothing to tell the member
  for (const l of lines) (byMonth.get(l.session.date.slice(0, 7)) ?? byMonth.set(l.session.date.slice(0, 7), []).get(l.session.date.slice(0, 7))!).push(l);
  for (const [month, list] of byMonth) {
    const own = list.filter((l) => !l.guest);
    const came = own.filter((l) => l.present === 1).length;
    const rate = own.length ? ` (${Math.round((came / own.length) * 100)}%)` : '';
    out.push('', `*${monthName(month)}* · הגעת ל־${came} מתוך ${own.length}${rate}`);
    for (const { session: x, present, guest } of list) {
      const what = x.kind === 'group' ? (groups.get(x.groupId!)?.name ?? 'קבוצה') : x.trial ? 'אימון ניסיון' : 'אימון אישי';
      const mark = present === 1 ? '✓' : '✗';
      out.push(`${mark} ${dayLabel(x.date)} · ${what} ${x.start}${guest ? ' (השלמה)' : ''}`);
    }
  }
  if (!lines.length) out.push('', 'לא היו אימונים בתקופה הזו.');
  const sig = sign(s);
  if (sig) out.push('', sig);
  return out.join('\n');
}

/** Sends a text: WhatsApp to the member when there's a phone, otherwise the phone's share menu or the clipboard. */
export async function sendText(phone: string, text: string): Promise<'whatsapp' | 'share' | 'copied' | 'none'> {
  if (hasPhone(phone)) {
    openWhatsApp(phone, text);
    return 'whatsapp';
  }
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return 'share';
    } catch {
      return 'none';
    }
  }
  await navigator.clipboard?.writeText(text);
  return 'copied';
}
