import { db, getSetting, setSetting, type Charge, type ChargeKind, type Group, type Member, type Membership, type Session } from '../db';
import { currentMonth, monthName, monthRange, shiftMonth, todayISO } from './dates';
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

/** Bring charges up to date. Safe to call often; concurrent calls are merged. */
export function syncCharges(): Promise<void> {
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

    // Current month: follow the plan.
    const ps = await personalBy(month);
    const desired = new Map<string, Omit<Charge, 'createdAt'>>();
    for (const mem of members) for (const c of plan(mem, month, ps)) desired.set(c.key, c);
    const monthCharges = await db.charges.where('month').equals(month).toArray();
    const current = monthCharges.filter((c) => AUTO.includes(c.kind));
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

  // Money paid in advance covers new items by itself (e.g. next month's subscription).
  const newKeys = new Set(added.map((c) => c.key));
  for (const memberId of new Set(added.map((c) => c.memberId))) {
    const m = await db.members.get(memberId);
    if (m?.credit && m.credit > 0) await applyCredit(memberId, todayISO(), (c) => newKeys.has(c.key));
  }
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

export function buildLedger(charges: Charge[]): Ledger {
  const sorted = [...charges].sort(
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
