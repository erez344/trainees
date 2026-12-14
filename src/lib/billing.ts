import { db, getSetting, setSetting, type Charge, type ChargeKind, type Group, type Member, type Membership, type Payment } from '../db';
import { currentMonth, monthName, monthOf, monthRange, shiftMonth, todayISO } from './dates';
import { round2 } from './money';
import { loadSettings } from './settings';
import { membershipOn } from './schedule';

// ---------------------------------------------------------------------------
// Charges
// ---------------------------------------------------------------------------
// The current month's automatic charges always mirror each member's plan (groups, nutrition,
// monthly personal training). Once a month is over its charges never change by themselves —
// so history stays true even after prices change. A charge edited by hand is "locked".

const AUTO: ChargeKind[] = ['group', 'nutrition', 'personal'];

/** Charges a member should have for a month according to the plan today. */
function planCharges(
  m: Member,
  month: string,
  ms: Membership[],
  groups: Map<number, Group>,
  nutritionDefault: number,
): Omit<Charge, 'createdAt'>[] {
  const [first, last] = monthRange(month);
  if (m.startDate > last) return [];
  if (m.status === 'left' && m.leftAt && m.leftAt <= first) return [];
  if (m.status === 'frozen' && m.frozenFrom && m.frozenFrom <= first && (!m.frozenUntil || m.frozenUntil >= last)) return [];

  const out: Omit<Charge, 'createdAt'>[] = [];
  for (const x of ms) {
    if (x.from > last || (x.until && x.until < first)) continue;
    const g = groups.get(x.groupId);
    if (!g) continue;
    out.push({
      key: `g:${x.id!}:${month}`,
      memberId: m.id!,
      month,
      kind: 'group',
      refId: x.groupId,
      label: `קבוצה · ${g.name}`,
      amount: x.price ?? g.price,
      locked: 0,
    });
  }
  if (m.nutrition) {
    out.push({
      key: `n:${m.id}:${month}`,
      memberId: m.id!,
      month,
      kind: 'nutrition',
      refId: null,
      label: 'תוכנית תזונה',
      amount: m.nutritionPrice ?? nutritionDefault,
      locked: 0,
    });
  }
  if (m.personal?.type === 'monthly') {
    out.push({
      key: `pm:${m.id}:${month}`,
      memberId: m.id!,
      month,
      kind: 'personal',
      refId: null,
      label: 'אימון אישי · מנוי חודשי',
      amount: m.personal.price,
      locked: 0,
    });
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
  const settings = await loadSettings();
  const billedThrough = await getSetting<string | null>('billedThrough', null);

  await db.transaction('rw', [db.members, db.memberships, db.groups, db.charges, db.sessions], async () => {
    const members = await db.members.toArray();
    const groups = new Map((await db.groups.toArray()).map((g) => [g.id!, g]));
    const allMs = await db.memberships.toArray();
    const msBy = new Map<number, typeof allMs>();
    for (const x of allMs) {
      const list = msBy.get(x.memberId) ?? [];
      list.push(x);
      msBy.set(x.memberId, list);
    }
    const now = Date.now();

    // Months the app was never opened in: add what's missing (they're past, so add-only).
    if (billedThrough) {
      for (let m = shiftMonth(billedThrough, 1); m < month; m = shiftMonth(m, 1)) {
        const existing = new Set((await db.charges.where('month').equals(m).toArray()).map((c) => c.key));
        const add: Charge[] = [];
        for (const mem of members) {
          for (const c of planCharges(mem, m, (msBy.get(mem.id!) ?? []), groups, settings.nutritionPrice)) {
            if (!existing.has(c.key)) add.push({ ...c, createdAt: now });
          }
        }
        if (add.length) await db.charges.bulkAdd(add);
      }
    }

    // Current month: mirror the plan.
    const desired = new Map<string, Omit<Charge, 'createdAt'>>();
    for (const mem of members) {
      for (const c of planCharges(mem, month, (msBy.get(mem.id!) ?? []), groups, settings.nutritionPrice)) desired.set(c.key, c);
    }
    const current = (await db.charges.where('month').equals(month).toArray()).filter((c) => AUTO.includes(c.kind));
    const have = new Map(current.map((c) => [c.key, c]));
    const del: string[] = [];
    const put: Charge[] = [];
    for (const c of current) {
      if (c.locked) continue;
      const d = desired.get(c.key);
      if (!d) del.push(c.key);
      else if (d.amount !== c.amount || d.label !== c.label) put.push({ ...c, amount: d.amount, label: d.label });
    }
    for (const [key, d] of desired) if (!have.has(key)) put.push({ ...d, createdAt: now });
    if (del.length) await db.charges.bulkDelete(del);
    if (put.length) await db.charges.bulkPut(put);

    // Personal sessions paid one by one: a charge for each one that took place (this + last month).
    const prev = shiftMonth(month, -1);
    const today = todayISO();
    const [from] = monthRange(prev);
    const sessions = await db.sessions.where('date').between(from, today, true, true).filter((s) => s.kind === 'personal' && s.billing === 'perSession').toArray();
    const sessionCharges = (await db.charges.where('kind').equals('session').toArray()).filter((c) => c.month >= prev);
    const sc = new Map(sessionCharges.map((c) => [c.key, c]));
    const want = new Set<string>();
    const sPut: Charge[] = [];
    for (const s of sessions) {
      if (s.status !== 'ok' || s.memberId == null || !s.price) continue;
      const key = `s:${s.id}`;
      want.add(key);
      const c = sc.get(key);
      const m = monthOf(s.date);
      if (c?.locked) continue;
      if (!c || c.amount !== s.price || c.month !== m) {
        sPut.push({
          key,
          memberId: s.memberId,
          month: m,
          kind: 'session',
          refId: s.id!,
          label: 'אימון אישי',
          amount: s.price,
          locked: 0,
          createdAt: c?.createdAt ?? now,
        });
      }
    }
    const sDel = sessionCharges.filter((c) => !want.has(c.key) && !c.locked).map((c) => c.key);
    if (sDel.length) await db.charges.bulkDelete(sDel);
    if (sPut.length) await db.charges.bulkPut(sPut);
  });

  if (billedThrough !== shiftMonth(month, -1)) await setSetting('billedThrough', shiftMonth(month, -1));
}

// ---------------------------------------------------------------------------
// Ledger — payments cover the oldest charges first
// ---------------------------------------------------------------------------

export type MonthPay = 'paid' | 'partial' | 'unpaid';

export interface MonthLine {
  month: string;
  charges: Charge[];
  total: number;
  covered: number;
  status: MonthPay;
}

export interface Ledger {
  charged: number;
  paid: number;
  /** > 0 owes, < 0 credit */
  balance: number;
  months: MonthLine[]; // newest first
  /** Unpaid months, oldest first */
  open: MonthLine[];
}

const KIND_ORDER: Record<ChargeKind, number> = { group: 0, personal: 1, nutrition: 2, session: 3, punch: 4, manual: 5 };

export function buildLedger(charges: Charge[], payments: Payment[]): Ledger {
  const sorted = [...charges].sort(
    (a, b) => a.month.localeCompare(b.month) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.createdAt - b.createdAt,
  );
  const paid = round2(payments.reduce((n, p) => n + p.amount, 0));
  let left = paid;
  const byMonth = new Map<string, MonthLine>();
  for (const c of sorted) {
    const line = byMonth.get(c.month) ?? { month: c.month, charges: [], total: 0, covered: 0, status: 'unpaid' as MonthPay };
    line.charges.push(c);
    line.total = round2(line.total + c.amount);
    const cover = Math.min(Math.max(left, 0), c.amount);
    line.covered = round2(line.covered + cover);
    left = round2(left - cover);
    byMonth.set(c.month, line);
  }
  const months = [...byMonth.values()];
  for (const l of months) l.status = l.covered >= l.total - 0.001 ? 'paid' : l.covered > 0 ? 'partial' : 'unpaid';
  const charged = round2(sorted.reduce((n, c) => n + c.amount, 0));
  return {
    charged,
    paid,
    balance: round2(charged - paid),
    months: months.reverse(),
    open: months.filter((l) => l.status !== 'paid' && l.total > 0).reverse(),
  };
}

/** Ledgers for many members at once (one read of each table). */
export async function allLedgers(): Promise<Map<number, Ledger>> {
  const [charges, payments] = await Promise.all([db.charges.toArray(), db.payments.toArray()]);
  const cBy = new Map<number, Charge[]>();
  const pBy = new Map<number, Payment[]>();
  for (const c of charges) (cBy.get(c.memberId) ?? cBy.set(c.memberId, []).get(c.memberId)!).push(c);
  for (const p of payments) (pBy.get(p.memberId) ?? pBy.set(p.memberId, []).get(p.memberId)!).push(p);
  const out = new Map<number, Ledger>();
  for (const id of new Set([...cBy.keys(), ...pBy.keys()])) out.set(id, buildLedger(cBy.get(id) ?? [], pBy.get(id) ?? []));
  return out;
}

export async function memberLedger(memberId: number): Promise<Ledger> {
  const [charges, payments] = await Promise.all([
    db.charges.where('memberId').equals(memberId).toArray(),
    db.payments.where('memberId').equals(memberId).toArray(),
  ]);
  return buildLedger(charges, payments);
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
