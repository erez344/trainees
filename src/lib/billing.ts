import { db, getSetting, setSetting, type Charge, type ChargeKind, type Group, type Member, type Membership, type Session } from '../db';
import { addDays, currentMonth, monthName, monthRange, parseISO, shiftMonth, toISO, todayISO } from './dates';
import { countText, fmtMoney, round2 } from './money';
import { loadSettings } from './settings';
import { membershipOn } from './schedule';

// ---------------------------------------------------------------------------
// Charges — what each member should pay, item by item, month by month
// ---------------------------------------------------------------------------
// The current month's automatic items always follow each member's plan (groups, nutrition,
// personal training). Once a month is over its items never change by themselves — so history
// stays true even after prices change. An item edited by hand ("locked") or marked as paid is
// never changed automatically.
//
// Personal training paid per session is one item a month: the sessions scheduled for that
// month × their price (2 a week at 150 ₪ → about 8–9 × 150). Cancelled sessions drop out.

const AUTO: ChargeKind[] = ['group', 'nutrition', 'personal'];

/** Items a member should have for a month according to the plan today. */
function planCharges(
  m: Member,
  month: string,
  ms: Membership[],
  groups: Map<number, Group>,
  nutritionDefault: number,
  personalSessions: Session[],
): Omit<Charge, 'createdAt'>[] {
  const [first, last] = monthRange(month);
  if (m.startDate > last) return [];
  if (m.status === 'left' && m.leftAt && m.leftAt <= first) return [];
  if (m.status === 'frozen' && m.frozenFrom && m.frozenFrom <= first && (!m.frozenUntil || m.frozenUntil >= last)) return [];

  const base = { memberId: m.id!, month, locked: 0 as const };
  const out: Omit<Charge, 'createdAt'>[] = [];
  for (const x of ms) {
    if (x.from > last || (x.until && x.until < first)) continue;
    const g = groups.get(x.groupId);
    if (!g) continue;
    out.push({ ...base, key: `g:${x.id!}:${month}`, kind: 'group', refId: x.groupId, label: `קבוצה · ${g.name}`, amount: x.price ?? g.price });
  }
  if (m.nutrition) {
    out.push({ ...base, key: `n:${m.id}:${month}`, kind: 'nutrition', refId: null, label: 'תוכנית תזונה', amount: m.nutritionPrice ?? nutritionDefault });
  }
  if (m.personal?.type === 'monthly') {
    out.push({ ...base, key: `pm:${m.id}:${month}`, kind: 'personal', refId: null, label: 'אימון אישי · מנוי חודשי', amount: m.personal.price });
  }
  // Per-session personal training: every session of the month that isn't cancelled.
  const paidSessions = personalSessions.filter((s) => s.billing === 'perSession' && s.status === 'ok' && !s.trial && (s.price ?? 0) > 0);
  if (paidSessions.length) {
    const total = round2(paidSessions.reduce((n, s) => n + (s.price ?? 0), 0));
    const prices = new Set(paidSessions.map((s) => s.price));
    const detail = prices.size === 1 ? `${paidSessions.length} × ${fmtMoney(paidSessions[0].price!)}` : countText(paidSessions.length);
    out.push({ ...base, key: `ps:${m.id}:${month}`, kind: 'personal', refId: null, label: `אימון אישי · ${detail}`, amount: total });
  }
  return out.filter((c) => c.amount > 0);
}

let syncing: Promise<void> | null = null;
let again = false;
/** Past months whose sessions changed: their per-session charge is recounted on the next sync. */
const touched = new Set<string>();

/**
 * Bring charges up to date. Safe to call often; concurrent calls are merged.
 * `months`: past months where a session was added, moved or removed.
 */
export function syncCharges(...months: string[]): Promise<void> {
  for (const m of months) touched.add(m);
  if (syncing) {
    again = true;
    return syncing;
  }
  syncing = (async () => {
    do {
      again = false;
      await doSync();
    } while (again);
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

async function doSync() {
  const month = currentMonth();
  const added: Charge[] = [];
  const refunds = new Map<number, number>();
  const settings = await loadSettings();
  const billedThrough = await getSetting<string | null>('billedThrough', null);

  await db.transaction('rw', [db.members, db.memberships, db.groups, db.charges, db.sessions], async () => {
    const members = await db.members.toArray();
    const groups = new Map((await db.groups.toArray()).map((g) => [g.id!, g]));
    const allMs = await db.memberships.toArray();
    const msBy = new Map<number, typeof allMs>();
    for (const x of allMs) (msBy.get(x.memberId) ?? msBy.set(x.memberId, []).get(x.memberId)!).push(x);
    const now = Date.now();

    /** Personal sessions of a month, by member. */
    async function personalBy(m: string) {
      const [first, last] = monthRange(m);
      const list = await db.sessions.where('date').between(first, last, true, true).filter((x) => x.kind === 'personal' && x.memberId != null).toArray();
      const by = new Map<number, Session[]>();
      for (const x of list) (by.get(x.memberId!) ?? by.set(x.memberId!, []).get(x.memberId!)!).push(x);
      return by;
    }
    const plan = (mem: Member, m: string, ps: Map<number, Session[]>) =>
      planCharges(mem, m, msBy.get(mem.id!) ?? [], groups, settings.nutritionPrice, ps.get(mem.id!) ?? []);

    // Months the app was never opened in: add what's missing (they're past, so add-only).
    if (billedThrough) {
      for (let m = shiftMonth(billedThrough, 1); m < month; m = shiftMonth(m, 1)) {
        const existing = new Set((await db.charges.where('month').equals(m).toArray()).map((c) => c.key));
        const ps = await personalBy(m);
        const add: Charge[] = [];
        for (const mem of members) for (const c of plan(mem, m, ps)) if (!existing.has(c.key)) add.push({ ...c, paid: 0, paidAt: null, createdAt: now });
        if (add.length) await db.charges.bulkAdd(add);
        added.push(...add);
      }
    }

    /**
     * Personal training paid per session follows the sessions of the month — also after it was
     * paid: one more session → that much more to pay; one less → the money goes back to credit.
     */
    async function syncSessions(m: string, ps: Map<number, Session[]>) {
      const charges = await db.charges.where('month').equals(m).toArray();
      const legacy = new Set(charges.filter((c) => c.kind === 'session').map((c) => c.memberId));
      const have = new Map(charges.filter((c) => c.key.startsWith('ps:')).map((c) => [c.key, c]));
      const want = new Map<string, Omit<Charge, 'createdAt'>>();
      for (const mem of members) {
        if (legacy.has(mem.id!)) continue; // charged session by session by an older version
        const c = plan(mem, m, ps).find((x) => x.key.startsWith('ps:'));
        if (c) want.set(c.key, c);
      }
      const put: Charge[] = [];
      const del: string[] = [];
      for (const key of new Set([...have.keys(), ...want.keys()])) {
        const c = have.get(key);
        const d = want.get(key);
        if (c?.locked) continue;
        const amount = d?.amount ?? 0;
        if (!c) {
          const n: Charge = { ...d!, paid: 0, paidAt: null, createdAt: now };
          put.push(n);
          added.push(n);
          continue;
        }
        const label = d?.label ?? c.label;
        if (Math.abs(c.amount - amount) < 0.001 && c.label === label) continue;
        const paidSoFar = round2(c.paid === 1 ? Math.max(c.part ?? 0, c.amount) : c.part ?? 0);
        if (paidSoFar <= 0) {
          if (amount > 0) put.push({ ...c, amount, label });
          else del.push(key);
        } else if (amount >= paidSoFar - 0.001) {
          const full = amount <= paidSoFar + 0.001;
          put.push({ ...c, amount, label, part: paidSoFar, paid: full ? 1 : 0 });
        } else {
          const back = round2(paidSoFar - amount);
          put.push({ ...c, amount, label, part: amount, paid: 1, fromCredit: round2(Math.max(0, (c.fromCredit ?? 0) - back)) });
          refunds.set(c.memberId, round2((refunds.get(c.memberId) ?? 0) + back));
        }
      }
      if (del.length) await db.charges.bulkDelete(del);
      if (put.length) await db.charges.bulkPut(put);
    }

    // Past months where sessions changed.
    for (const m of [...touched]) {
      touched.delete(m);
      if (m < month) await syncSessions(m, await personalBy(m));
    }

    // Current month: follow the plan.
    const ps = await personalBy(month);
    await syncSessions(month, ps);
    const desired = new Map<string, Omit<Charge, 'createdAt'>>();
    for (const mem of members) for (const c of plan(mem, month, ps)) if (!c.key.startsWith('ps:')) desired.set(c.key, c);
    const monthCharges = await db.charges.where('month').equals(month).toArray();
    const current = monthCharges.filter((c) => AUTO.includes(c.kind) && !c.key.startsWith('ps:'));
    const have = new Map(current.map((c) => [c.key, c]));
    const del: string[] = [];
    const put: Charge[] = [];
    for (const c of current) {
      if (c.locked || c.paid || c.part) continue;
      const d = desired.get(c.key);
      if (!d) del.push(c.key);
      else if (d.amount !== c.amount || d.label !== c.label) put.push({ ...c, amount: d.amount, label: d.label });
    }
    for (const [key, d] of desired) {
      if (have.has(key)) continue;
      const c: Charge = { ...d, paid: 0, paidAt: null, createdAt: now };
      put.push(c);
      added.push(c);
    }
    // Older versions charged personal sessions one by one; this month they're one item now.
    for (const c of monthCharges) if (c.kind === 'session' && !c.paid && !c.locked) del.push(c.key);
    if (del.length) await db.charges.bulkDelete(del);
    if (put.length) await db.charges.bulkPut(put);
  });

  if (billedThrough !== shiftMonth(month, -1)) await setSetting('billedThrough', shiftMonth(month, -1));

  // Money paid for sessions that are no longer there: back to the member's credit.
  for (const [memberId, back] of refunds) {
    const m = await db.members.get(memberId);
    await db.members.update(memberId, { credit: round2((m?.credit ?? 0) + back) });
  }
  // Money paid in advance covers new items by itself (e.g. next month's subscription).
  const newKeys = new Set(added.map((c) => c.key));
  for (const memberId of new Set(added.map((c) => c.memberId))) {
    const m = await db.members.get(memberId);
    if (m?.credit && m.credit > 0) await applyCredit(memberId, todayISO(), (c) => newKeys.has(c.key));
  }
  for (const memberId of refunds.keys()) await applyCredit(memberId, todayISO());
}

/** What is still to pay on an item. */
export const due = (c: Charge) => (c.paid === 1 ? 0 : round2(Math.max(0, c.amount - (c.part ?? 0))));

/**
 * Uses a member's credit (money paid in advance) to pay open items, oldest first.
 * An item the credit can't fully cover gets a partial payment. Returns how much was used.
 */
export async function applyCredit(memberId: number, date: string, only?: (c: Charge) => boolean): Promise<number> {
  return db.transaction('rw', db.members, db.charges, async () => {
    const m = await db.members.get(memberId);
    let credit = round2(m?.credit ?? 0);
    if (!m || credit <= 0) return 0;
    const open = (await db.charges.where('memberId').equals(memberId).toArray())
      .filter((c) => due(c) > 0 && (!only || only(c)))
      .sort((a, b) => a.month.localeCompare(b.month) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.createdAt - b.createdAt);
    const used0 = credit;
    const put: Charge[] = [];
    for (const c of open) {
      if (credit <= 0) break;
      const use = Math.min(credit, due(c));
      const part = round2((c.part ?? 0) + use);
      const full = part >= c.amount - 0.001;
      put.push({ ...c, part, fromCredit: round2((c.fromCredit ?? 0) + use), paid: full ? 1 : 0, paidAt: full ? date : c.paidAt ?? null });
      credit = round2(credit - use);
    }
    if (put.length) await db.charges.bulkPut(put);
    await db.members.update(memberId, { credit });
    return round2(used0 - credit);
  });
}

/**
 * The opposite of applyCredit: money that turns out not to have been received (a payment was
 * cancelled or made smaller). It comes out of the unused credit first, then off the items it
 * paid — newest first, so the oldest months stay paid. Items ticked as paid by hand stay paid.
 * `first`: items this money was for (a payment made by ticking them) — they are reopened first.
 */
export async function takeBack(memberId: number, amount: number, first: string[] = []): Promise<void> {
  await db.transaction('rw', db.members, db.charges, async () => {
    let left = round2(amount);
    const funded = (await db.charges.where('memberId').equals(memberId).toArray())
      .filter((c) => (c.fromCredit ?? 0) > 0)
      .sort((a, b) => b.month.localeCompare(a.month) || KIND_ORDER[b.kind] - KIND_ORDER[a.kind] || b.createdAt - a.createdAt);
    const put: Charge[] = [];
    const off = (c: Charge) => {
      if (left <= 0) return;
      const take = Math.min(left, c.fromCredit!);
      const byHand = c.paid === 1 && (c.part ?? 0) < c.amount - 0.001;
      put.push({
        ...c,
        part: round2(Math.max(0, (c.part ?? 0) - take)),
        fromCredit: round2(c.fromCredit! - take),
        paid: byHand ? 1 : 0,
        paidAt: byHand ? c.paidAt ?? null : null,
      });
      left = round2(left - take);
    };
    for (const c of funded) if (first.includes(c.key)) off(c);
    // Then money not used yet, then what it paid, newest first.
    const m = await db.members.get(memberId);
    const credit = round2(m?.credit ?? 0);
    const fromCredit = Math.min(credit, left);
    left = round2(left - fromCredit);
    await db.members.update(memberId, { credit: round2(credit - fromCredit) });
    for (const c of funded) if (!first.includes(c.key)) off(c);
    if (put.length) await db.charges.bulkPut(put);
  });
}

// ---------------------------------------------------------------------------
// Ledger — what is paid and what is still open, by month
// ---------------------------------------------------------------------------

export type MonthPay = 'paid' | 'partial' | 'unpaid';

export interface MonthLine {
  month: string;
  charges: Charge[];
  /** items still to pay */
  unpaid: Charge[];
  total: number;
  covered: number;
  status: MonthPay;
}

export interface Ledger {
  charged: number;
  paid: number;
  /** what is still open */
  balance: number;
  months: MonthLine[]; // newest first
  /** Months with something open, oldest first */
  open: MonthLine[];
}

const KIND_ORDER: Record<ChargeKind, number> = { group: 0, personal: 1, nutrition: 2, session: 3, punch: 4, manual: 5 };

export const isPaid = (c: Charge) => c.paid === 1 || c.amount <= 0;

/** What is owed so far: months up to this one (a charge set for a coming month waits for it). */
export function buildLedger(charges: Charge[]): Ledger {
  const cur = currentMonth();
  const sorted = charges.filter((c) => c.month <= cur).sort(
    (a, b) => a.month.localeCompare(b.month) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.createdAt - b.createdAt,
  );
  const byMonth = new Map<string, MonthLine>();
  for (const c of sorted) {
    const line = byMonth.get(c.month) ?? { month: c.month, charges: [], unpaid: [], total: 0, covered: 0, status: 'unpaid' as MonthPay };
    line.charges.push(c);
    line.total = round2(line.total + c.amount);
    if (isPaid(c)) line.covered = round2(line.covered + Math.max(0, c.amount));
    else {
      line.covered = round2(line.covered + (c.part ?? 0));
      line.unpaid.push(c);
    }
    byMonth.set(c.month, line);
  }
  const months = [...byMonth.values()];
  for (const l of months) l.status = l.unpaid.length === 0 ? 'paid' : l.covered > 0 ? 'partial' : 'unpaid';
  const charged = round2(sorted.reduce((n, c) => n + c.amount, 0));
  const paid = round2(months.reduce((n, l) => n + l.covered, 0));
  return {
    charged,
    paid,
    balance: round2(charged - paid),
    months: months.reverse(),
    open: months.filter((l) => l.status !== 'paid').reverse(),
  };
}

/** Ledgers for many members at once (one read). */
export async function allLedgers(): Promise<Map<number, Ledger>> {
  const charges = await db.charges.toArray();
  const by = new Map<number, Charge[]>();
  for (const c of charges) (by.get(c.memberId) ?? by.set(c.memberId, []).get(c.memberId)!).push(c);
  const out = new Map<number, Ledger>();
  for (const [id, list] of by) out.set(id, buildLedger(list));
  return out;
}

export async function memberLedger(memberId: number): Promise<Ledger> {
  return buildLedger(await db.charges.where('memberId').equals(memberId).toArray());
}

/** Is an unpaid month already overdue (a debt), given the settings? */
export function isOverdue(month: string, payDay: number, graceDays: number): boolean {
  const cur = currentMonth();
  if (month < cur) return true;
  if (month > cur) return false;
  return new Date().getDate() >= payDay + graceDays;
}

export const monthsList = (lines: MonthLine[]) => lines.map((l) => monthName(l.month)).join(', ');

// ---------------------------------------------------------------------------
// Membership helpers used by billing screens
// ---------------------------------------------------------------------------

export async function activeGroupIds(memberId: number, date = todayISO()): Promise<number[]> {
  return (await db.memberships.where('memberId').equals(memberId).toArray()).filter((x) => membershipOn(x, date)).map((x) => x.groupId);
}

// ---------------------------------------------------------------------------
// Forecast — months that haven't started yet
// ---------------------------------------------------------------------------
// Nothing is written: future sessions come from the weekly schedules (plus any session already
// created or moved by hand), and future items from each member's plan as it is today.

export interface ForecastRow {
  member: Member;
  items: Omit<Charge, 'createdAt'>[];
  total: number;
  /** how much of this month is already covered by money paid in advance */
  prepaid: number;
}

export interface MonthForecast {
  month: string;
  sessions: { total: number; group: number; personal: number; byGroup: Map<number, number> };
  rows: ForecastRow[];
  total: number;
  prepaid: number;
}

/** How much of these items is paid already (a charge for a coming month can be paid ahead). */
const paidOf = (items: Omit<Charge, 'createdAt'>[]) =>
  round2(items.reduce((n, c) => n + (c.paid === 1 ? Math.max(0, c.amount) : c.part ?? 0), 0));

/** The sessions a month will have: what already exists plus what the weekly schedules will add. */
async function sessionsOf(month: string): Promise<Session[]> {
  const [first, last] = monthRange(month);
  const [existing, rules, groups, members] = await Promise.all([
    db.sessions.where('date').between(first, last, true, true).toArray(),
    db.rules.toArray(),
    db.groups.toArray(),
    db.members.toArray(),
  ]);
  const out = existing.filter((s) => s.status === 'ok');
  const made = new Set(
    (await db.sessions.where('date').between(addDays(first, -45), addDays(last, 45), true, true).toArray())
      .filter((s) => s.ruleId != null && s.origDate >= first && s.origDate <= last).map((s) => `${s.ruleId}:${s.origDate}`),
  );
  const groupOk = new Set(groups.filter((g) => !g.archived).map((g) => g.id!));
  const memberBy = new Map(members.map((m) => [m.id!, m]));
  for (const r of rules) {
    if (r.kind === 'group' ? !groupOk.has(r.groupId!) : memberBy.get(r.memberId!)?.status !== 'active') continue;
    const from = r.from > first ? r.from : first;
    const to = r.until && r.until < last ? r.until : last;
    if (from > to) continue;
    const d = parseISO(from);
    while (d.getDay() !== r.weekday) d.setDate(d.getDate() + 1);
    for (; toISO(d) <= to; d.setDate(d.getDate() + 7)) {
      const iso = toISO(d);
      if (made.has(`${r.id}:${iso}`)) continue;
      const m = r.kind === 'personal' ? memberBy.get(r.memberId!) : undefined;
      const p = m?.personal;
      out.push({
        kind: r.kind, groupId: r.groupId, memberId: r.memberId, date: iso, origDate: iso, start: r.start, end: r.end,
        status: 'ok', ruleId: r.id!, edited: 0, taken: 0, note: '',
        billing: p ? p.type : null, price: p?.type === 'perSession' ? p.price : null,
      });
    }
  }
  return out;
}

/**
 * A member's personal sessions in each of these months, by date — the ones that happened or are
 * set (past and this month), and the ones the weekly schedule will bring (coming months).
 * Free trials and cancelled sessions aren't listed.
 */
export async function personalDates(memberId: number, months: string[]): Promise<Map<string, Session[]>> {
  const cur = currentMonth();
  const out = new Map<string, Session[]>();
  for (const month of new Set(months)) {
    const [first, last] = monthRange(month);
    const list =
      month > cur
        ? (await sessionsOf(month)).filter((s) => s.memberId === memberId)
        : await db.sessions.where('date').between(first, last, true, true).filter((s) => s.memberId === memberId && s.status === 'ok').toArray();
    const mine = list.filter((s) => s.kind === 'personal' && !s.trial).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
    if (mine.length) out.set(month, mine);
  }
  return out;
}

/**
 * What the next months will look like: sessions and, for each member, the items they'll be
 * charged — with what their credit (paid in advance) already covers.
 */
export async function forecast(months: string[]): Promise<MonthForecast[]> {
  const settings = await loadSettings();
  const cur = currentMonth();
  const [members, groupsArr, allMs, charges] = await Promise.all([db.members.toArray(), db.groups.toArray(), db.memberships.toArray(), db.charges.toArray()]);
  const groups = new Map(groupsArr.map((g) => [g.id!, g]));
  const msBy = new Map<number, Membership[]>();
  for (const x of allMs) (msBy.get(x.memberId) ?? msBy.set(x.memberId, []).get(x.memberId)!).push(x);

  // Credit left after what is open now goes to the coming months in order.
  const left = new Map<number, number>();
  for (const m of members) {
    const open = charges.filter((c) => c.memberId === m.id && c.month <= cur).reduce((n, c) => n + due(c), 0);
    left.set(m.id!, Math.max(0, round2((m.credit ?? 0) - open)));
  }

  const sorted = [...new Set(months)].filter((m) => m > cur).sort();
  const last = sorted[sorted.length - 1];
  const out = new Map<string, MonthForecast>();
  for (let month = shiftMonth(cur, 1); last && month <= last; month = shiftMonth(month, 1)) {
    const sessions = await sessionsOf(month);
    const byMember = new Map<number, Session[]>();
    const byGroup = new Map<number, number>();
    for (const s of sessions) {
      if (s.kind === 'personal' && s.memberId != null) (byMember.get(s.memberId) ?? byMember.set(s.memberId, []).get(s.memberId)!).push(s);
      if (s.kind === 'group') byGroup.set(s.groupId!, (byGroup.get(s.groupId!) ?? 0) + 1);
    }
    const already = charges.filter((c) => c.month === month);
    const rows: ForecastRow[] = [];
    for (const m of members) {
      if (m.status === 'left') continue;
      const planned = planCharges(m, month, msBy.get(m.id!) ?? [], groups, settings.nutritionPrice, byMember.get(m.id!) ?? []);
      const mine = already.filter((c) => c.memberId === m.id);
      const keys = new Set(mine.map((c) => c.key));
      const items = [...mine, ...planned.filter((c) => !keys.has(c.key))];
      const total = round2(items.reduce((n, c) => n + c.amount, 0));
      if (total <= 0) continue;
      const credit = left.get(m.id!) ?? 0;
      const paidBefore = paidOf(items);
      const use = Math.min(credit, round2(total - paidBefore));
      const prepaid = round2(paidBefore + use);
      left.set(m.id!, round2(credit - use));
      rows.push({ member: m, items, total, prepaid });
    }
    rows.sort((a, b) => a.member.name.localeCompare(b.member.name, 'he'));
    const group = sessions.filter((s) => s.kind === 'group').length;
    out.set(month, {
      month,
      sessions: { total: sessions.length, group, personal: sessions.length - group, byGroup },
      rows,
      total: round2(rows.reduce((n, r) => n + r.total, 0)),
      prepaid: round2(rows.reduce((n, r) => n + r.prepaid, 0)),
    });
  }
  return sorted.map((m) => out.get(m)!).filter(Boolean);
}

/** One member's coming months (for paying in advance). */
export async function memberForecast(memberId: number, count: number) {
  const months = Array.from({ length: count }, (_, i) => shiftMonth(currentMonth(), i + 1));
  const f = await forecast(months);
  return f.map((x) => ({ month: x.month, row: x.rows.find((r) => r.member.id === memberId) ?? null }));
}

// ---------------------------------------------------------------------------
// Coverage — the trainer's view of payments: month by month, how much is paid
// ---------------------------------------------------------------------------

export interface MonthCover {
  month: string;
  total: number;
  paid: number;
  /** a month that hasn't started yet (paid in advance) */
  future: boolean;
}

/**
 * Every month that matters for a member: months still open (and this month), then the coming
 * months — with what is paid on each. Money paid in advance shows on the coming months in order.
 */
export async function coverage(memberId: number, ahead = 12): Promise<MonthCover[]> {
  const cur = currentMonth();
  const [m, ledger, coming] = await Promise.all([db.members.get(memberId), memberLedger(memberId), memberForecast(memberId, ahead)]);
  const out: MonthCover[] = ledger.months
    .filter((l) => l.month <= cur && (l.month === cur || l.status !== 'paid'))
    .map((l) => ({ month: l.month, total: l.total, paid: l.covered, future: false }))
    .reverse();
  let money = round2(m?.credit ?? 0);
  for (const c of coming) {
    const total = c.row?.total ?? 0;
    if (total <= 0) continue;
    const already = paidOf(c.row!.items);
    const use = Math.min(money, round2(total - already));
    money = round2(money - use);
    out.push({ month: c.month, total, paid: round2(already + use), future: true });
  }
  return out;
}

/** What happens when `amount` more is paid: fills the months in order. */
export function spread(months: MonthCover[], amount: number): { months: (MonthCover & { added: number })[]; leftover: number } {
  let left = round2(amount);
  const out = months.map((x) => {
    const add = Math.max(0, Math.min(left, round2(x.total - x.paid)));
    left = round2(left - add);
    return { ...x, paid: round2(x.paid + add), added: add };
  });
  return { months: out, leftover: left };
}

/** Short text of a month's state: "שולם" / "שולם 30 מתוך 320 · נשאר 290" / "לא שולם". */
export function coverText(x: MonthCover): string {
  if (x.paid >= x.total - 0.001) return x.future ? 'שולם מראש' : 'שולם';
  if (x.paid > 0) return `שולם ${fmtMoney(x.paid)} מתוך ${fmtMoney(x.total)} · נשאר ${fmtMoney(round2(x.total - x.paid))}`;
  return 'לא שולם';
}
