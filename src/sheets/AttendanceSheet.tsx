import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Dot } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { db } from '../db';
import { attendanceRate, memberAttendance, type AttendanceLine } from '../lib/attendance';
import { dayLabel, monthLabel, monthOf, todayISO } from '../lib/dates';
import { sessionColor } from '../lib/schedule';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId: number }

type Filter = 'all' | 'came' | 'missed';

/** Every session a member was supposed to come to, by date: which one, and whether they came. */
export function AttendanceSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const [filter, setFilter] = useState<Filter>('all');

  const data = useLiveQuery(async () => {
    const [member, lines, groups] = await Promise.all([
      db.members.get(memberId),
      memberAttendance(memberId, '2000-01-01', todayISO()),
      db.groups.toArray(),
    ]);
    const byMonth = new Map<string, AttendanceLine[]>();
    for (const l of lines) {
      const m = monthOf(l.session.date);
      (byMonth.get(m) ?? byMonth.set(m, []).get(m)!).push(l);
    }
    return { member, months: [...byMonth.entries()], groups: new Map(groups.map((g) => [g.id!, g])), total: attendanceRate(lines) };
  }, [memberId]);

  if (!data) return null;
  const show = (l: AttendanceLine) => filter === 'all' || (filter === 'came' ? l.present === 1 : l.present === 0);

  return (
    <Sheet title={data.member ? `נוכחות · ${data.member.name}` : 'נוכחות'} closing={closing} onClose={onClose}>
      <div className="seg" style={{ marginBottom: 14 }}>
        <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>הכול</button>
        <button aria-pressed={filter === 'came'} onClick={() => setFilter('came')}>הגיע/ה</button>
        <button aria-pressed={filter === 'missed'} onClick={() => setFilter('missed')}>לא הגיע/ה</button>
      </div>

      {data.months.length === 0 && <div className="list"><div className="list-empty">עדיין לא היו אימונים.</div></div>}

      {data.months.map(([month, lines]) => {
        const r = attendanceRate(lines);
        const visible = lines.filter(show);
        if (!visible.length) return null;
        return (
          <section key={month} style={{ marginBottom: 16 }}>
            <div className="section-head" style={{ marginTop: 0 }}>
              <h3 className="section-title">{monthLabel(month)}</h3>
              <span className="row-sub num">
                {r.came}/{r.held}
                {r.rate != null && <> · <span className="ltr">{r.rate}%</span></>}
              </span>
            </div>
            <div className="list">
              {visible.map(({ session: s, present, guest }) => (
                <button key={s.id} className="row" style={{ minHeight: 52 }} onClick={() => ui.open({ type: 'session', sessionId: s.id! })}>
                  <div className="row-main">
                    <div className="row-title" style={{ fontSize: 15 }}>
                      <Dot color={sessionColor(s, data.groups)} />
                      {s.kind === 'group' ? (data.groups.get(s.groupId!)?.name ?? 'קבוצה שנמחקה') : s.trial ? 'אימון ניסיון' : 'אימון אישי'}
                    </div>
                    <div className="row-sub num">{dayLabel(s.date)} · {s.start}</div>
                  </div>
                  {guest && <span className="chip outline">השלמה</span>}
                  <span className={`chip ${present === 1 ? 'ok' : present === 0 ? 'bad' : 'outline'}`}>
                    {present === 1 ? 'הגיע/ה' : present === 0 ? 'לא הגיע/ה' : 'לא סומן'}
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
      {data.months.length > 0 && (
        <p className="hint" style={{ textAlign: 'center', marginBottom: 12 }}>
          סה״כ: {data.total.came} מתוך {data.total.held}
          {data.total.rate != null && <> · <span className="ltr">{data.total.rate}%</span> הגעה</>}
          {' · '}לוחצים על אימון כדי לתקן נוכחות
        </p>
      )}
    </Sheet>
  );
}
