import { db, type Session } from '../db';
import { nowTime, todayISO } from './dates';
import { isActiveOn, membershipOn } from './schedule';

export interface AttendanceLine {
  session: Session;
  /** 1 came, 0 didn't, null = attendance not marked yet */
  present: 0 | 1 | null;
  /** came to a session that isn't theirs (make-up / trial in another group) */
  guest: boolean;
}

/**
 * Every session a member was supposed to attend between two dates (their groups while they were in them,
 * and their personal sessions), plus sessions they joined as a guest. Newest first.
 */
export async function memberAttendance(memberId: number, from: string, to: string): Promise<AttendanceLine[]> {
  const [member, ms, personal, records] = await Promise.all([
    db.members.get(memberId),
    db.memberships.where('memberId').equals(memberId).toArray(),
    db.sessions.where('memberId').equals(memberId).filter((s) => s.kind === 'personal' && s.status === 'ok' && s.date >= from && s.date <= to).toArray(),
    db.attendance.where('[memberId+date]').between([memberId, from], [memberId, to], true, true).toArray(),
  ]);
  if (!member) return [];

  const groupIds = [...new Set(ms.map((x) => x.groupId))];
  const groupSessions = (
    await Promise.all(
      groupIds.map((gid) =>
        db.sessions
          .where('groupId')
          .equals(gid)
          .filter((s) => s.status === 'ok' && s.date >= from && s.date <= to && ms.some((x) => x.groupId === gid && membershipOn(x, s.date)))
          .toArray(),
      ),
    )
  ).flat();

  // Only sessions that already started: a session later today hasn't happened yet.
  const today = todayISO();
  const now = nowTime();
  const started = (s: Session) => s.date < today || (s.date === today && s.start <= now);
  const mark = new Map(records.map((r) => [r.sessionId, r.present]));
  const expected = [...groupSessions, ...personal].filter((s) => (started(s) || mark.has(s.id!)) && isActiveOn(member, s.date));
  const lines: AttendanceLine[] = expected.map((s) => ({ session: s, present: mark.get(s.id!) ?? null, guest: false }));

  const seen = new Set(expected.map((s) => s.id!));
  const guestIds = records.filter((r) => r.present && !seen.has(r.sessionId)).map((r) => r.sessionId);
  if (guestIds.length) {
    for (const s of await db.sessions.bulkGet(guestIds)) if (s && s.status === 'ok') lines.push({ session: s, present: 1, guest: true });
  }
  return lines.sort((a, b) => b.session.date.localeCompare(a.session.date) || b.session.start.localeCompare(a.session.start));
}

/** Came / supposed to come, counting only sessions whose attendance was marked. */
export function attendanceRate(lines: AttendanceLine[]) {
  const own = lines.filter((l) => !l.guest);
  const marked = own.filter((l) => l.present !== null);
  const came = marked.filter((l) => l.present === 1).length;
  return {
    held: own.length,
    came,
    unmarked: own.length - marked.length,
    rate: marked.length ? Math.round((came / marked.length) * 100) : null,
    extra: lines.filter((l) => l.guest).length,
  };
}
