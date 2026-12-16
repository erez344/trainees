import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowCounterClockwiseIcon, CheckIcon, PencilSimpleIcon, ProhibitIcon, TrashIcon, UserPlusIcon } from '@phosphor-icons/react';
import { Avatar, TimeRange } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { db, type Member } from '../db';
import { saveAttendance, saveSession } from '../lib/actions';
import { WEEKDAYS, daysBetween, parseISO, relativeDayLabel, todayISO } from '../lib/dates';
import { fmtMoney } from '../lib/money';
import { removeSession, rosterFor, sessionLabel } from '../lib/schedule';
import { useLongPress } from '../lib/useLongPress';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; sessionId: number }

/** One training: who came (one tap each), and quick changes. */
export function SessionSheet({ closing, onClose, sessionId }: Props) {
  const ui = useUI();
  const [present, setPresent] = useState<Set<number> | null>(null);
  const [guest, setGuest] = useState('');

  const data = useLiveQuery(async () => {
    const s = await db.sessions.get(sessionId);
    if (!s) return { s: null };
    const [roster, records, groups, allMembers] = await Promise.all([
      rosterFor(s),
      db.attendance.where('sessionId').equals(sessionId).toArray(),
      db.groups.toArray(),
      db.members.toArray(),
    ]);
    const members = new Map(allMembers.map((m) => [m.id!, m]));
    const inRoster = new Set(roster.map((m) => m.id!));
    const guests = records.filter((r) => !inRoster.has(r.memberId)).map((r) => members.get(r.memberId)).filter((m): m is Member => !!m);
    return {
      s,
      people: [...roster, ...guests],
      guests: new Set(guests.map((g) => g.id!)),
      records,
      label: sessionLabel(s, new Map(groups.map((g) => [g.id!, g])), members),
      others: allMembers.filter((m) => m.status !== 'left' && !inRoster.has(m.id!) && !guests.some((g) => g.id === m.id)).sort((a, b) => a.name.localeCompare(b.name, 'he')),
    };
  }, [sessionId]);

  useEffect(() => {
    if (data?.s && present === null) setPresent(new Set(data.records!.filter((r) => r.present).map((r) => r.memberId)));
  }, [data, present]);

  if (!data) return null;
  if (!data.s) {
    return <Sheet title="האימון לא נמצא" closing={closing} onClose={onClose}><p className="muted">ייתכן שנמחק.</p></Sheet>;
  }
  const s = data.s;
  const people = data.people!;
  const set = present ?? new Set<number>();
  const today = todayISO();
  const future = s.date > today;
  const canceled = s.status === 'canceled';

  async function persist(next: Set<number>, ids = people.map((m) => m.id!)) {
    setPresent(next);
    await saveAttendance(s, ids, next);
  }

  function toggle(id: number) {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    persist(next);
  }

  async function addGuest(id: number) {
    setGuest('');
    const next = new Set(set).add(id);
    await persist(next, [...people.map((m) => m.id!), id]);
  }

  async function cancelToggle() {
    await saveSession({ ...s, status: canceled ? 'ok' : 'canceled' });
    ui.toast(canceled ? 'האימון הוחזר' : 'האימון בוטל');
  }

  async function remove() {
    if (!confirm('למחוק את האימון הזה?')) return;
    const undo = await removeSession(s);
    onClose();
    ui.toast('האימון נמחק', { label: 'ביטול', run: undo });
  }

  const d = parseISO(s.date);
  const when = `${relativeDayLabel(s.date) === 'היום' || relativeDayLabel(s.date) === 'מחר' ? relativeDayLabel(s.date) + ' · ' : ''}יום ${WEEKDAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`;

  return (
    <Sheet title={data.label!} closing={closing} onClose={onClose}>
      <div className="flex" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
        <div>
          <div style={{ fontWeight: 500 }}>{when}</div>
          <div className="row-sub">
            <TimeRange start={s.start} end={s.end} />
            {s.kind === 'personal' ? ' · אימון אישי' : ''}
            {s.kind === 'personal' && s.billing === 'perSession' && s.price ? ` · ${fmtMoney(s.price)}` : ''}
            {s.kind === 'personal' && s.billing === 'punch' ? ' · מהכרטיסייה' : ''}
          </div>
          {s.note && <div className="row-sub">{s.note}</div>}
        </div>
        <button className="btn btn-quiet btn-sm" onClick={() => ui.open({ type: 'sessionEdit', session: s })}>
          <PencilSimpleIcon size={18} />
          שינוי / הזזה
        </button>
      </div>

      {canceled ? (
        <div className="note-box"><ProhibitIcon size={20} /><span>האימון בוטל. הוא נשאר בהיסטוריה ולא נספר.</span></div>
      ) : (
        <>
          <div className="section-head" style={{ marginTop: 4 }}>
            <h3 className="section-title">
              נוכחות
              <span className="count att-count">{set.size}/{people.length}</span>
            </h3>
            {people.length > 1 && (
              <button className="link" onClick={() => persist(set.size === people.length ? new Set() : new Set(people.map((m) => m.id!)))}>
                {set.size === people.length ? 'ניקוי' : 'כולם הגיעו'}
              </button>
            )}
          </div>
          {people.length > 0 && <p className="hint" style={{ marginTop: -4, marginBottom: 10 }}>לחיצה מסמנת הגעה. לחיצה ארוכה פותחת את פרטי המתאמן.</p>}
          {future && daysBetween(today, s.date) > 0 && (
            <p className="hint" style={{ marginTop: -4, marginBottom: 10 }}>האימון עוד לא התקיים — אפשר לסמן כבר עכשיו או ביום עצמו.</p>
          )}
          <div className="list" style={{ marginBottom: 12 }}>
            {people.length === 0 && <div className="list-empty">אין מתאמנים בקבוצה בתאריך הזה.</div>}
            {people.map((m) => (
              <AttendanceRow
                key={m.id}
                name={m.name}
                on={set.has(m.id!)}
                absent={!set.has(m.id!) && !!s.taken}
                guest={data.guests!.has(m.id!)}
                onToggle={() => toggle(m.id!)}
                onLong={() => ui.open({ type: 'member', memberId: m.id! })}
              />
            ))}
          </div>
          {s.kind === 'group' && data.others!.length > 0 && (
            <label className="slot" style={{ paddingInlineStart: 12 }}>
              <UserPlusIcon size={20} className="muted" />
              <select value={guest} onChange={(e) => e.target.value && addGuest(Number(e.target.value))} aria-label="הוספת מתאמן לאימון הזה">
                <option value="">הוספת מתאמן לאימון הזה (השלמה / ניסיון)</option>
                {data.others!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
          )}
          {s.taken === 1 && <p className="hint">נשמר אוטומטית · מי שלא סומן נרשם כ"לא הגיע"</p>}
        </>
      )}

      <div className="btn-row" style={{ marginTop: 18 }}>
        <button className="btn btn-quiet" onClick={cancelToggle}>
          {canceled ? <ArrowCounterClockwiseIcon size={20} /> : <ProhibitIcon size={20} />}
          {canceled ? 'החזרת האימון' : 'ביטול האימון'}
        </button>
        <button className="btn btn-danger" onClick={remove}>
          <TrashIcon size={20} />
          מחיקה
        </button>
      </div>
    </Sheet>
  );
}

/** One person in the attendance list: tap = came / didn't, long press = their details. */
function AttendanceRow({ name, on, absent, guest, onToggle, onLong }: {
  name: string;
  on: boolean;
  absent: boolean;
  guest: boolean;
  onToggle: () => void;
  onLong: () => void;
}) {
  const press = useLongPress(onLong, onToggle);
  return (
    <button className={`att-row${absent ? ' absent' : ''}`} role="checkbox" aria-checked={on} {...press}>
      <Avatar name={name} size="sm" />
      <span className="row-main">
        <span className="row-title">
          {name}
          {guest && <span className="chip outline">אורח/ת</span>}
        </span>
      </span>
      <span className="check"><CheckIcon size={18} weight="bold" /></span>
    </button>
  );
}
