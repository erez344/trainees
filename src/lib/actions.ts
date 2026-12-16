import {
  db,
  type Charge,
  type Group,
  type Member,
  type PayMethod,
  type Payment,
  type PunchCard,
  type ReminderType,
  type Session,
} from '../db';
import { applyCredit, due, syncCharges, takeBack } from './billing';
import { round2 } from './money';
import { addDays, currentMonth, monthName, todayISO } from './dates';
import { endAllRules, materializeAround, personalBilling, setSchedule, type Slot } from './schedule';

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export function newMember(): Member {
  return {
    name: '',
    phone: '',
    startDate: todayISO(),
    status: 'active',
    frozenFrom: null,
    frozenUntil: null,
    leftAt: null,
    nutrition: 0,
    nutritionPrice: null,
    personal: null,
    note: '',
    lastSeen: null,
    lastAbsent: null,
    nudgedAt: null,
    createdAt: Date.now(),
  };
}

export interface MemberForm {
  member: Member;
  /** groupId → personal price (null = group price) */
  groups: Map<number, number | null>;
  /** weekly personal slots (only when member.personal) */
  slots: Slot[] | null;
}

/** Saves a member with their groups and personal schedule. Returns the id. */
export async function saveMember({ member, groups, slots }: MemberForm): Promise<number> {
  const today = todayISO();
  const id = member.id != null ? (await db.members.put(member), member.id) : await db.members.add(member);

  // Groups: join new ones, leave removed ones, update personal prices.
  const ms = (await db.memberships.where('memberId').equals(id).toArray()).filter((x) => !x.until || x.until >= today);
  const joinFrom = member.startDate > today ? member.startDate : today;
  for (const x of ms) {
    if (!groups.has(x.groupId)) await leaveGroup(x.id!, x.from);
    else if (groups.get(x.groupId) !== x.price) await db.memberships.update(x.id!, { price: groups.get(x.groupId) ?? null });
  }
  for (const [groupId, price] of groups) {
    if (!ms.some((x) => x.groupId === groupId)) await db.memberships.add({ memberId: id, groupId, price, from: joinFrom, until: null });
  }

  // Personal training: keep future sessions' billing in line with the plan.
  const fresh = (await db.members.get(id))!;
  const future = await db.sessions.where('memberId').equals(id).filter((s) => s.kind === 'personal' && s.date >= today && !s.taken && !s.trial).toArray();
  const pb = personalBilling(fresh);
  for (const s of future) {
    if (s.billing !== pb.billing || s.price !== pb.price) await db.sessions.update(s.id!, pb);
  }
  if (slots) await setSchedule({ memberId: id }, fresh.personal ? slots : [], joinFrom);

  await syncCharges();
  return id;
}

/** Leaving a group: today is the last day. Joined by mistake today → removed entirely. */
export async function leaveGroup(membershipId: number, from: string) {
  const today = todayISO();
  if (from >= today) {
    await db.memberships.delete(membershipId);
    await db.charges.where('key').startsWith(`g:${membershipId}:`).filter((c) => !c.locked).delete();
  } else {
    await db.memberships.update(membershipId, { until: addDays(today, -1) });
  }
}

export async function addToGroup(memberIds: number[], groupId: number) {
  const today = todayISO();
  for (const memberId of memberIds) {
    const has = (await db.memberships.where('memberId').equals(memberId).toArray()).some(
      (x) => x.groupId === groupId && (!x.until || x.until >= today),
    );
    if (!has) await db.memberships.add({ memberId, groupId, price: null, from: today, until: null });
  }
  await syncCharges();
}

export async function freezeMember(id: number, until: string | null) {
  await db.members.update(id, { status: 'frozen', frozenFrom: todayISO(), frozenUntil: until });
  await syncCharges();
}

export async function unfreezeMember(id: number) {
  await db.members.update(id, { status: 'active', frozenFrom: null, frozenUntil: null });
  await syncCharges();
}

/** Ends frozen periods whose return date passed. */
export async function wakeFrozen() {
  const today = todayISO();
  const due = await db.members.where('status').equals('frozen').filter((m) => !!m.frozenUntil && m.frozenUntil < today).toArray();
  for (const m of due) await db.members.update(m.id!, { status: 'active', frozenFrom: null, frozenUntil: null });
}

/** A member who stopped training: history stays, groups and future sessions end. */
export async function memberLeft(id: number) {
  const today = todayISO();
  await db.members.update(id, { status: 'left', leftAt: today });
  const ms = (await db.memberships.where('memberId').equals(id).toArray()).filter((x) => !x.until || x.until >= today);
  for (const x of ms) await leaveGroup(x.id!, x.from);
  await endAllRules({ memberId: id }, today);
  await syncCharges();
}

export async function memberBack(id: number) {
  await db.members.update(id, { status: 'active', leftAt: null, frozenFrom: null, frozenUntil: null });
  await syncCharges();
}

export async function deleteMember(id: number) {
  await endAllRules({ memberId: id }, '0000-01-01');
  await db.transaction(
    'rw',
    [db.members, db.memberships, db.sessions, db.attendance, db.charges, db.payments, db.punchCards, db.reminders],
    async () => {
      await db.members.delete(id);
      await db.memberships.where('memberId').equals(id).delete();
      await db.sessions.where('memberId').equals(id).delete();
      await db.attendance.where('memberId').equals(id).delete();
      await db.charges.where('memberId').equals(id).delete();
      await db.payments.where('memberId').equals(id).delete();
      await db.punchCards.where('memberId').equals(id).delete();
      await db.reminders.where('memberId').equals(id).delete();
    },
  );
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

export async function saveGroup(group: Group, slots: Slot[], scheduleFrom: string): Promise<number> {
  const id = group.id != null ? (await db.groups.put(group), group.id) : await db.groups.add(group);
  await setSchedule({ groupId: id }, slots, scheduleFrom);
  await syncCharges();
  return id;
}

export async function archiveGroup(id: number) {
  const today = todayISO();
  await db.groups.update(id, { archived: 1 });
  await endAllRules({ groupId: id }, today);
  const ms = (await db.memberships.where('groupId').equals(id).toArray()).filter((x) => !x.until || x.until >= today);
  for (const x of ms) await leaveGroup(x.id!, x.from);
  await syncCharges();
}

export async function restoreGroup(id: number) {
  await db.groups.update(id, { archived: 0 });
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export async function saveSession(s: Session) {
  if (s.id == null) {
    await db.sessions.add(s);
  } else {
    const before = await db.sessions.get(s.id);
    await db.sessions.put({ ...s, edited: s.ruleId != null ? 1 : s.edited });
    if (before && before.date !== s.date) {
      await db.attendance.where('sessionId').equals(s.id).modify({ date: s.date });
    }
  }
  await syncCharges();
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

/** Saves who came to a session. Everyone listed who isn't present is recorded as absent. */
export async function saveAttendance(session: Session, memberIds: number[], present: Set<number>) {
  const records = memberIds.map((memberId) => ({
    key: `${session.id}:${memberId}`,
    sessionId: session.id!,
    memberId,
    date: session.date,
    present: (present.has(memberId) ? 1 : 0) as 0 | 1,
  }));
  await db.transaction('rw', db.attendance, db.sessions, async () => {
    const old = await db.attendance.where('sessionId').equals(session.id!).toArray();
    const keep = new Set(records.map((r) => r.key));
    await db.attendance.bulkDelete(old.filter((r) => !keep.has(r.key)).map((r) => r.key));
    await db.attendance.bulkPut(records);
    await db.sessions.update(session.id!, { taken: 1 });
  });
  const old = new Set(memberIds);
  await refreshSeen([...old]);
}

/** Recomputes lastSeen / lastAbsent from the attendance records. */
export async function refreshSeen(memberIds: number[]) {
  for (const id of memberIds) {
    const recs = await db.attendance.where('[memberId+date]').between([id, ''], [id, '￿']).toArray();
    let lastSeen = '';
    let lastAbsent = '';
    for (const r of recs) {
      if (r.present && r.date > lastSeen) lastSeen = r.date;
      if (!r.present && r.date > lastAbsent) lastAbsent = r.date;
    }
    await db.members.update(id, { lastSeen: lastSeen || null, lastAbsent: lastAbsent || null });
  }
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/**
 * Ticks items as paid / not paid. Returns an undo.
 * Ticking means the money was received, so it is recorded as a payment for exactly those items —
 * it shows with the other payments and can be fixed or cancelled like them.
 */
export async function setPaid(charges: Charge[], paid: boolean, date = todayISO()): Promise<() => Promise<void>> {
  const ids = [...new Set(charges.map((c) => c.memberId))];
  const before = (await Promise.all(ids.map((id) => db.charges.where('memberId').equals(id).toArray()))).flat();
  const paysBefore = (await Promise.all(ids.map((id) => db.payments.where('memberId').equals(id).toArray()))).flat();
  const creditBefore = new Map<number, number>();
  for (const id of ids) creditBefore.set(id, (await db.members.get(id))?.credit ?? 0);
  const added: number[] = [];

  if (paid) {
    for (const id of ids) {
      const mine = charges.filter((c) => c.memberId === id && due(c) > 0);
      if (!mine.length) continue;
      const covers = mine.map((c) => ({ key: c.key, amount: due(c) }));
      const amount = round2(covers.reduce((n, x) => n + x.amount, 0));
      const note = mine.map((c) => `${c.label} (${monthName(c.month)})`).join(', ');
      await db.transaction('rw', db.charges, db.payments, async () => {
        added.push(await db.payments.add({ memberId: id, amount, date, method: 'other', note, covers, createdAt: Date.now() }));
        await db.charges.bulkPut(
          mine.map((c, i) => ({ ...c, paid: 1 as const, paidAt: date, part: c.amount, fromCredit: round2((c.fromCredit ?? 0) + covers[i].amount) })),
        );
      });
    }
  } else {
    const back = new Map<number, number>();
    await db.transaction('rw', db.charges, db.members, db.payments, async () => {
      for (const c of charges) {
        // The payment made by ticking this item goes away with the tick.
        let ticked = 0;
        for (const p of await db.payments.where('memberId').equals(c.memberId).toArray()) {
          const share = round2((p.covers ?? []).filter((x) => x.key === c.key).reduce((n, x) => n + x.amount, 0));
          if (share <= 0) continue;
          ticked += share;
          const covers = p.covers!.filter((x) => x.key !== c.key);
          if (covers.length) await db.payments.put({ ...p, amount: round2(p.amount - share), covers });
          else await db.payments.delete(p.id!);
        }
        // Money from other payments that went to this item goes back to the member's credit.
        const rest = round2((c.fromCredit ?? 0) - ticked);
        if (rest > 0) back.set(c.memberId, round2((back.get(c.memberId) ?? 0) + rest));
        await db.charges.put({ ...c, paid: 0, paidAt: null, part: 0, fromCredit: 0 });
      }
      for (const [id, n] of back) {
        const m = await db.members.get(id);
        await db.members.update(id, { credit: round2((m?.credit ?? 0) + n) });
      }
    });
    // That money still exists: it pays something else that's open, or the coming months.
    const unmarked = new Set(charges.map((c) => c.key));
    for (const id of back.keys()) await applyCredit(id, date, (c) => !unmarked.has(c.key));
  }

  return async () => {
    await db.transaction('rw', db.charges, db.members, db.payments, async () => {
      await db.charges.bulkPut(before);
      for (const [id, c] of creditBefore) await db.members.update(id, { credit: c });
      if (added.length) await db.payments.bulkDelete(added);
      await db.payments.bulkPut(paysBefore);
    });
  };
}

/**
 * Money received (any amount): pays open items oldest first; whatever is left stays as credit
 * and is used up by the next items automatically.
 */
export async function receivePayment(memberId: number, amount: number, date: string, method: PayMethod, note = '') {
  const [m, charges] = await Promise.all([db.members.get(memberId), db.charges.where('memberId').equals(memberId).toArray()]);
  const before = { credit: m?.credit ?? 0, charges };
  const paymentId = await db.payments.add({ memberId, amount, date, method, note, createdAt: Date.now() });
  await db.members.update(memberId, { credit: round2((m?.credit ?? 0) + amount) });
  const used = await applyCredit(memberId, date);
  const credit = (await db.members.get(memberId))?.credit ?? 0;
  return {
    used,
    credit,
    undo: async () => {
      await db.payments.delete(paymentId);
      await db.charges.bulkPut(before.charges);
      await db.members.update(memberId, { credit: before.credit });
    },
  };
}

/** Everything a payment change can touch for one member — so it can be undone. */
async function snapshotMoney(memberId: number, payment: Payment) {
  const [m, charges] = await Promise.all([db.members.get(memberId), db.charges.where('memberId').equals(memberId).toArray()]);
  return async () => {
    await db.transaction('rw', db.charges, db.members, db.payments, async () => {
      await db.charges.bulkPut(charges);
      await db.members.update(memberId, { credit: m?.credit ?? 0 });
      await db.payments.put(payment);
    });
  };
}

/**
 * Fix a payment that was recorded wrong (amount, date, how it was paid).
 * A different amount moves which months are paid, as if it had been recorded that way.
 */
export async function editPayment(p: Payment, amount: number, date: string, method: PayMethod): Promise<() => Promise<void>> {
  const undo = await snapshotMoney(p.memberId, p);
  const delta = round2(amount - p.amount);
  // The "which months" note no longer fits a different amount; it's an ordinary payment from now on.
  await db.payments.put(delta === 0 ? { ...p, date, method } : { ...p, amount, date, method, note: '', covers: undefined });
  if (delta > 0) {
    const m = await db.members.get(p.memberId);
    await db.members.update(p.memberId, { credit: round2((m?.credit ?? 0) + delta) });
    await applyCredit(p.memberId, date);
  } else if (delta < 0) {
    await takeBack(p.memberId, -delta, (p.covers ?? []).map((x) => x.key));
  }
  return undo;
}

/** Cancel a payment: the money comes off the months it paid. */
export async function deletePayment(p: Payment): Promise<() => Promise<void>> {
  const undo = await snapshotMoney(p.memberId, p);
  await db.payments.delete(p.id!);
  // A payment made by ticking items comes off those items first.
  await takeBack(p.memberId, p.amount, (p.covers ?? []).map((x) => x.key));
  return undo;
}

/** Uses the member's credit for what is open now. */
export const spendCredit = (memberId: number) => applyCredit(memberId, todayISO());

export async function editCharge(c: Charge, amount: number, label: string) {
  await db.charges.put({ ...c, amount, label, locked: 1 });
}

export async function addManualCharge(memberId: number, label: string, amount: number, month = currentMonth()) {
  await db.charges.add({
    key: `x:${memberId}:${Date.now()}`,
    memberId,
    month,
    kind: 'manual',
    refId: null,
    label,
    amount,
    locked: 1,
    paid: 0,
    paidAt: null,
    createdAt: Date.now(),
  });
}

export async function deleteCharge(c: Charge): Promise<() => Promise<void>> {
  // Automatic charges are kept at 0 (locked) so they don't come back by themselves.
  if (c.kind === 'manual' || c.kind === 'punch') await db.charges.delete(c.key);
  else await db.charges.put({ ...c, amount: 0, locked: 1 });
  return async () => {
    await db.charges.put(c);
  };
}

export async function buyPunchCard(card: Omit<PunchCard, 'id'>) {
  const id = await db.punchCards.add(card);
  await db.charges.add({
    key: `p:${id}`,
    memberId: card.memberId,
    month: card.date.slice(0, 7),
    kind: 'punch',
    refId: id,
    label: `כרטיסייה · ${card.size} אימונים`,
    amount: card.price,
    locked: 1,
    paid: 0,
    paidAt: null,
    createdAt: Date.now(),
  });
}

export async function deletePunchCard(card: PunchCard) {
  await db.punchCards.delete(card.id!);
  await db.charges.delete(`p:${card.id}`);
}

// ---------------------------------------------------------------------------
// Reminders sent (so they leave the to-do list)
// ---------------------------------------------------------------------------

export async function markReminded(memberId: number, type: ReminderType, month = currentMonth()) {
  await db.reminders.put({ key: `${type}:${memberId}:${month}`, memberId, month, type, at: todayISO() });
}

export async function markNudged(memberId: number) {
  await db.members.update(memberId, { nudgedAt: todayISO() });
}

export async function bootstrap() {
  await wakeFrozen();
  await materializeAround();
  await syncCharges();
}
