import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react';
import { Dot, SessionRow } from '../components/bits';
import { db, type Session } from '../db';
import {
  WEEKDAYS,
  WEEKDAYS_SHORT,
  addDays,
  monthLabel,
  monthOf,
  monthRange,
  parseISO,
  pad,
  relativeDayLabel,
  shiftMonth,
  todayISO,
} from '../lib/dates';
import { countText } from '../lib/money';
import { bySchedule, materialize, sessionColor } from '../lib/schedule';
import { useUI } from '../ui';

type View = 'week' | 'month';
const MAX_DOTS = 3;

const weekStart = (iso: string) => addDays(iso, -parseISO(iso).getDay());

export function Schedule({ day, setDay }: { day: string; setDay: (d: string) => void }) {
  const ui = useUI();
  const [view, setView] = useState<View>('week');
  const today = todayISO();
  const ws = weekStart(day);
  const [mFirst, mLast] = monthRange(monthOf(day));
  const from = view === 'week' ? ws : mFirst;
  const to = view === 'week' ? addDays(ws, 6) : mLast;

  // Make sure recurring sessions exist for whatever range is on screen.
  useEffect(() => {
    materialize(monthOf(from)).then(() => {
      if (monthOf(to) !== monthOf(from)) return materialize(monthOf(to));
    });
  }, [from, to]);

  const data = useLiveQuery(async () => {
    const [sessions, groups, members] = await Promise.all([
      db.sessions.where('date').between(from, to, true, true).filter((s) => s.status !== 'deleted').toArray(),
      db.groups.toArray(),
      db.members.toArray(),
    ]);
    const att = await db.attendance.where('date').between(from, to, true, true).toArray();
    const presentBy = new Map<number, number>();
    for (const a of att) if (a.present) presentBy.set(a.sessionId, (presentBy.get(a.sessionId) ?? 0) + 1);
    return {
      sessions: sessions.sort(bySchedule),
      groups: new Map(groups.map((g) => [g.id!, g])),
      members: new Map(members.map((m) => [m.id!, m])),
      presentBy,
    };
  }, [from, to]);

  const byDay = new Map<string, Session[]>();
  for (const s of data?.sessions ?? []) (byDay.get(s.date) ?? byDay.set(s.date, []).get(s.date)!).push(s);
  const daySessions = byDay.get(day) ?? [];

  function shift(delta: number) {
    if (view === 'week') setDay(addDays(day, delta * 7));
    else {
      const m = shiftMonth(monthOf(day), delta);
      setDay(m === monthOf(today) ? today : `${m}-01`);
    }
  }

  const title =
    view === 'month'
      ? monthLabel(monthOf(day))
      : `${parseISO(ws).getDate()}.${parseISO(ws).getMonth() + 1} – ${parseISO(addDays(ws, 6)).getDate()}.${parseISO(addDays(ws, 6)).getMonth() + 1}`;

  const cell = (iso: string, withWeekday: boolean) => {
    const list = byDay.get(iso) ?? [];
    const active = list.filter((s) => s.status === 'ok');
    const cls = ['cal-day'];
    if (iso === today) cls.push('today');
    if (active.length) cls.push('has');
    if (iso < today) cls.push('past');
    return (
      <button
        key={iso}
        className={cls.join(' ')}
        aria-pressed={iso === day}
        aria-label={`${relativeDayLabel(iso)}${active.length ? `, ${countText(active.length)}` : ''}`}
        onClick={() => setDay(iso)}
      >
        {withWeekday && <span className="wd">{WEEKDAYS_SHORT[parseISO(iso).getDay()]}</span>}
        <span className="cal-n">{Number(iso.slice(8))}</span>
        <span className="cal-dots" aria-hidden="true">
          {list.slice(0, MAX_DOTS).map((s) => (
            <i key={s.id} className={s.status === 'canceled' ? 'off' : ''} style={{ ['--c' as string]: data ? sessionColor(s, data.groups) : '#999' }} />
          ))}
          {list.length > MAX_DOTS && <b>+</b>}
        </span>
      </button>
    );
  };

  const lead = parseISO(mFirst).getDay();
  const daysInMonth = parseISO(mLast).getDate();
  const isThisPeriod = view === 'week' ? weekStart(today) === ws : monthOf(today) === monthOf(day);

  return (
    <>
      <div className="seg" role="group" aria-label="תצוגה" style={{ marginTop: 8 }}>
        <button aria-pressed={view === 'week'} onClick={() => setView('week')}>שבוע</button>
        <button aria-pressed={view === 'month'} onClick={() => setView('month')}>חודש</button>
      </div>

      <div className="month-nav">
        <button className="icon-btn" onClick={() => shift(-1)} aria-label="הקודם">
          <CaretRightIcon size={22} />
        </button>
        <div style={{ flex: 1 }}>
          <h1 className="title num" style={{ textAlign: 'center', fontSize: 24 }}>{title}</h1>
          {!isThisPeriod && (
            <button className="chip accent today-chip" style={{ display: 'block', margin: '4px auto 0' }} onClick={() => setDay(today)}>
              חזרה להיום
            </button>
          )}
        </div>
        <button className="icon-btn" onClick={() => shift(1)} aria-label="הבא">
          <CaretLeftIcon size={22} />
        </button>
      </div>

      {view === 'week' ? (
        <div className="week">{Array.from({ length: 7 }, (_, i) => cell(addDays(ws, i), true))}</div>
      ) : (
        <div className="cal">
          <div className="cal-head" aria-hidden="true">
            {WEEKDAYS_SHORT.map((d) => <span key={d}>{d}</span>)}
          </div>
          <div className="cal-grid">
            {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => cell(`${monthOf(day)}-${pad(i + 1)}`, false))}
          </div>
        </div>
      )}

      <div className="day-panel-head">
        <h2 className="section-title">
          {day === today ? 'היום' : `יום ${WEEKDAYS[parseISO(day).getDay()]}`}
          <span className="count num">{parseISO(day).getDate()}.{parseISO(day).getMonth() + 1}</span>
        </h2>
        <button className="link" onClick={() => ui.open({ type: 'sessionEdit', date: day })}>+ אימון ביום הזה</button>
      </div>
      <div className="list">
        {daySessions.length === 0 && <div className="list-empty">אין אימונים ביום הזה.</div>}
        {data &&
          daySessions.map((s) => {
            const present = data.presentBy.get(s.id!) ?? 0;
            return (
              <SessionRow
                key={s.id}
                session={s}
                groups={data.groups}
                members={data.members}
                end={
                  s.taken ? (
                    <span className="chip ok num">{s.kind === 'personal' ? (present ? 'הגיע/ה' : 'לא הגיע/ה') : `${present} הגיעו`}</span>
                  ) : s.edited && s.ruleId != null ? (
                    <span className="chip outline">שונה</span>
                  ) : null
                }
                onClick={() => ui.open({ type: 'session', sessionId: s.id! })}
              />
            );
          })}
      </div>

      {data && data.groups.size > 0 && (
        <div className="chips" style={{ marginTop: 16, gap: 12 }} aria-label="מקרא">
          {[...data.groups.values()].filter((g) => !g.archived).map((g) => (
            <span key={g.id} className="flex row-sub"><Dot color={g.color} />{g.name}</span>
          ))}
          <span className="flex row-sub"><Dot color="#1e2220" />אישי</span>
        </div>
      )}
    </>
  );
}
