import { db, type Group, type Member, type Membership, type Rule, type Session } from '../db';
import { addDays, currentMonth, monthOf, monthRange, parseISO, shiftMonth, toISO, todayISO } from './dates';

// ---------------------------------------------------------------------------
// Recurring sessions
// ---------------------------------------------------------------------------
// Rules are expanded into real session rows month by month. A generated row is never recreated
// once it exists (even when moved, canceled or deleted), so manual changes always win.

let queue: Promise<unknown> = Promise.resolve();

export function personalBilling(m: Member | undefined): Pick<Session, 'billing' | 'price'> {
  const p = m?.personal;
  if (!p) return { billing: null, price: null };
  return { billing: p.type, price: p.type === 'perSession' ? p.price : null };
}

export function materialize(month: string): Promise<void> {
  const run = queue.then(() =>
    db.transaction('rw', [db.sessions, db.rules, db.groups, db.members], async () => {
      const [first, last] = monthRange(month);
      const rules = await db.rules.toArray();
      const groups = new Map((await db.groups.toArray()).map((g) => [g.id!, g]));
      const members = new Map((await db.members.toArray()).map((m) => [m.id!, m]));
      const toAdd: Session[] = [];

      for (const r of rules) {
        let member: Member | undefined;
        if (r.kind === 'group') {
          const g = groups.get(r.groupId!);
          if (!g || g.archived) continue;
        } else {
          member = members.get(r.memberId!);
          if (!member || member.status === 'left') continue;
        }
        const from = r.from > first ? r.from : first;
        const to = r.until && r.until < last ? r.until : last;
        if (from > to) continue;

        const existing = new Set(
          (await db.sessions.where('ruleId').equals(r.id!).toArray())
            .filter((s) => s.origDate >= first && s.origDate <= last)
            .map((s) => s.origDate),
        );
        const d = parseISO(from);
        while (d.getDay() !== r.weekday) d.setDate(d.getDate() + 1);
        for (; toISO(d) <= to; d.setDate(d.getDate() + 7)) {
          const iso = toISO(d);
          if (existing.has(iso)) continue;
          toAdd.push({
            kind: r.kind,
            groupId: r.groupId,
            memberId: r.memberId,
            date: iso,
            origDate: iso,
            start: r.start,
            end: r.end,
            status: 'ok',
            ruleId: r.id!,
            edited: 0,
            ...(r.kind === 'personal' ? personalBilling(member) : { billing: null, price: null }),
            taken: 0,
            note: '',
          });
        }
      }
      if (toAdd.length) await db.sessions.bulkAdd(toAdd);
    }),
  );
  queue = run.catch(() => undefined);
  return run;
}

/** Expand the months the app shows by default (this one and the next). */
export async function materializeAround(...extra: string[]) {
  const months = new Set([currentMonth(), shiftMonth(currentMonth(), 1), ...extra]);
  for (const m of months) await materialize(m);
}

export type Slot = Pick<Rule, 'weekday' | 'start' | 'end'>;

export const sameSlot = (a: Slot, b: Slot) => a.weekday === b.weekday && a.start === b.start && a.end === b.end;

/**
 * Replace the weekly schedule of a group (or a member's personal training) from a date on.
 * Unchanged slots are kept as they are; removed ones end the day before; new ones start on `from`.
 */
export async function setSchedule(owner: { groupId: number } | { memberId: number }, slots: Slot[], from: string) {
  const isGroup = 'groupId' in owner;
  const rules = isGroup
    ? await db.rules.where('groupId').equals(owner.groupId).toArray()
    : await db.rules.where('memberId').equals(owner.memberId).filter((r) => r.kind === 'personal').toArray();
  const current = rules.filter((r) => !r.until || r.until >= from);
  const keep = new Set<number>();
  const toAdd: Slot[] = [];
  for (const s of slots) {
    const match = current.find((r) => !keep.has(r.id!) && sameSlot(r, s));
    if (match) keep.add(match.id!);
    else toAdd.push(s);
  }
  for (const r of current) {
    if (!keep.has(r.id!)) await endRule(r, from);
  }
  for (const s of toAdd) {
    await db.rules.add({
      kind: isGroup ? 'group' : 'personal',
      groupId: isGroup ? owner.groupId : null,
      memberId: isGroup ? null : owner.memberId,
      ...s,
      from,
      until: null,
    });
  }
  await materializeAround(monthOf(from));
}

/** Stop a rule from `from` on: future sessions that weren't edited by hand go away. */
async function endRule(r: Rule, from: string) {
  await db.transaction('rw', db.rules, db.sessions, async () => {
    if (r.from >= from) await db.rules.delete(r.id!);
    else await db.rules.update(r.id!, { until: addDays(from, -1) });
    const future = await db.sessions.where('ruleId').equals(r.id!).filter((s) => s.date >= from).toArray();
    await db.sessions.bulkDelete(future.filter((s) => !s.edited && !s.taken).map((s) => s.id!));
  });
}

export async function endAllRules(owner: { groupId: number } | { memberId: number }, from: string) {
  await setSchedule(owner, [], from);
}

export async function activeSlots(owner: { groupId: number } | { memberId: number }): Promise<Slot[]> {
  const today = todayISO();
  const rules =
    'groupId' in owner
      ? await db.rules.where('groupId').equals(owner.groupId).toArray()
      : await db.rules.where('memberId').equals(owner.memberId).filter((r) => r.kind === 'personal').toArray();
  return rules
    .filter((r) => !r.until || r.until >= today)
    .sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))
    .map(({ weekday, start, end }) => ({ weekday, start, end }));
}

// ---------------------------------------------------------------------------
// Single sessions
// ---------------------------------------------------------------------------

/** Removes a session and returns a function that undoes it. */
export async function removeSession(s: Session): Promise<() => Promise<void>> {
  const att = await db.attendance.where('sessionId').equals(s.id!).toArray();
  await db.transaction('rw', db.sessions, db.attendance, async () => {
    if (s.ruleId != null) await db.sessions.update(s.id!, { status: 'deleted' });
    else await db.sessions.delete(s.id!);
    await db.attendance.bulkDelete(att.map((a) => a.key));
  });
  // A personal session paid per session changes the month's amount.
  const resync = () => import('./billing').then((b) => b.syncCharges(s.date.slice(0, 7)));
  if (s.kind === 'personal') await resync();
  return async () => {
    await db.sessions.put(s);
    await db.attendance.bulkPut(att);
    if (s.kind === 'personal') await resync();
  };
}

export const bySchedule = (a: Pick<Session, 'date' | 'start'>, b: Pick<Session, 'date' | 'start'>) =>
  a.date === b.date ? a.start.localeCompare(b.start) : a.date.localeCompare(b.date);

// ---------------------------------------------------------------------------
// Who belongs where
// ---------------------------------------------------------------------------

export const isActiveOn = (m: Member, date: string) => {
  if (m.status === 'left' && m.leftAt && m.leftAt <= date) return false;
  if (m.status === 'frozen' && m.frozenFrom && m.frozenFrom <= date && (!m.frozenUntil || m.frozenUntil >= date)) return false;
  return true;
};

export const membershipOn = (ms: Membership, date: string) => ms.from <= date && (!ms.until || ms.until >= date);

/** Members expected at a session (not counting guests who were marked by hand). */
export async function rosterFor(s: Session): Promise<Member[]> {
  if (s.kind === 'personal') {
    const m = s.memberId != null ? await db.members.get(s.memberId) : undefined;
    return m ? [m] : [];
  }
  const ms = (await db.memberships.where('groupId').equals(s.groupId!).toArray()).filter((x) => membershipOn(x, s.date));
  const members = (await db.members.bulkGet(ms.map((x) => x.memberId))).filter((m): m is Member => !!m);
  return members.filter((m) => isActiveOn(m, s.date)).sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

export function sessionLabel(s: Session, groups: Map<number, Group>, members: Map<number, Member>): string {
  if (s.kind === 'group') return groups.get(s.groupId!)?.name ?? 'קבוצה שנמחקה';
  return members.get(s.memberId!)?.name ?? 'מתאמן שנמחק';
}

export const PERSONAL_COLOR = '#1e2220';

export function sessionColor(s: Session, groups: Map<number, Group>): string {
  return s.kind === 'group' ? (groups.get(s.groupId!)?.color ?? '#9aa09d') : PERSONAL_COLOR;
}
