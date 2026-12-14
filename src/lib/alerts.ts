import { db, type Member, type Session } from '../db';
import { allLedgers, isOverdue, type Ledger, type MonthLine } from './billing';
import { addDays, currentMonth, daysBetween, nowTime, todayISO } from './dates';
import type { AppSettings } from './settings';
import { membershipOn } from './schedule';

export interface DebtItem { member: Member; ledger: Ledger; overdue: MonthLine[]; remindedAt: string | null }
export interface PayItem { member: Member; line: MonthLine; owed: number }
export interface AbsentItem { member: Member; days: number }
export interface PunchItem { member: Member; left: number }

export interface Alerts {
  payDue: PayItem[];
  debts: DebtItem[];
  absent: AbsentItem[];
  punch: PunchItem[];
  untaken: Session[];
  /** What the badge on the app icon counts */
  count: number;
}

/** Remaining sessions on a member's punch cards. */
export async function punchLeft(memberId: number): Promise<number> {
  const today = todayISO();
  const [cards, used] = await Promise.all([
    db.punchCards.where('memberId').equals(memberId).toArray(),
    db.sessions
      .where('memberId')
      .equals(memberId)
      .filter((s) => s.kind === 'personal' && s.billing === 'punch' && s.status === 'ok' && !s.trial && s.date <= today)
      .count(),
  ]);
  return cards.reduce((n, c) => n + c.size, 0) - used;
}

export async function computeAlerts(s: AppSettings): Promise<Alerts> {
  const today = todayISO();
  const month = currentMonth();
  const [members, ledgers, reminders, recent, memberships] = await Promise.all([
    db.members.toArray(),
    allLedgers(),
    db.reminders.where('month').equals(month).toArray(),
    db.sessions.where('date').between(addDays(today, -7), today, true, true).toArray(),
    db.memberships.toArray(),
  ]);
  const reminded = new Map(reminders.map((r) => [r.key, r.at]));
  const live = members.filter((m) => m.status !== 'left');
  const weekAgo = addDays(today, -7);

  const payDue: PayItem[] = [];
  const debts: DebtItem[] = [];
  for (const m of members) {
    const l = ledgers.get(m.id!);
    if (!l || l.balance <= 0) continue;
    const overdue = l.open.filter((x) => isOverdue(x.month, s.payDay, s.graceDays));
    if (overdue.length) {
      debts.push({ member: m, ledger: l, overdue, remindedAt: reminded.get(`debt:${m.id}:${month}`) ?? null });
      continue;
    }
    const cur = l.open.find((x) => x.month === month);
    if (cur && new Date().getDate() >= s.payDay && !reminded.has(`pay:${m.id}:${month}`) && m.status !== 'left') {
      payDue.push({ member: m, line: cur, owed: cur.total - cur.covered });
    }
  }
  debts.sort((a, b) => b.ledger.balance - a.ledger.balance);

  const absent: AbsentItem[] = [];
  for (const m of live) {
    if (m.status !== 'active' || !m.lastAbsent) continue;
    if (m.lastSeen && m.lastAbsent < m.lastSeen) continue;
    const since = m.lastSeen ?? (m.startDate > today ? today : m.startDate);
    const days = daysBetween(since, today);
    if (days < s.absenceDays) continue;
    if (m.nudgedAt && m.nudgedAt >= m.lastAbsent) continue;
    if (m.nudgedAt && daysBetween(m.nudgedAt, today) < s.absenceDays) continue;
    absent.push({ member: m, days });
  }
  absent.sort((a, b) => b.days - a.days);

  const punch: PunchItem[] = [];
  for (const m of live) {
    if (m.personal?.type !== 'punch' || m.status !== 'active') continue;
    const left = await punchLeft(m.id!);
    if (left <= 1 && !reminded.has(`punch:${m.id}:${month}`)) punch.push({ member: m, left });
  }

  const now = nowTime();
  const untaken = recent
    .filter((x) => x.status === 'ok' && !x.taken && (x.date < today || x.end <= now))
    // A group with nobody in it on that day has no attendance to take.
    .filter((x) => x.kind === 'personal' || memberships.some((ms) => ms.groupId === x.groupId && membershipOn(ms, x.date)))
    .sort((a, b) => (a.date === b.date ? b.start.localeCompare(a.start) : b.date.localeCompare(a.date)));

  const debtsToChase = debts.filter((d) => !d.remindedAt || d.remindedAt < weekAgo).length;
  return {
    payDue,
    debts,
    absent,
    punch,
    untaken,
    count: payDue.length + debtsToChase + absent.length + punch.length + untaken.length,
  };
}

/** The number on the installed app's icon (where the phone supports it). */
export function setBadge(n: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (n > 0) nav.setAppBadge?.(n)?.catch(() => undefined);
    else nav.clearAppBadge?.()?.catch(() => undefined);
  } catch {
    /* not supported */
  }
}
