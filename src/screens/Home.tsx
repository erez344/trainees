import { useLiveQuery } from 'dexie-react-hooks';
import { GearSixIcon } from '@phosphor-icons/react';
import { SessionRow } from '../components/bits';
import { db, getSetting } from '../db';
import { computeAlerts } from '../lib/alerts';
import { currentMonth, monthName, monthRange, nowTime, relativeDayLabel, todayISO } from '../lib/dates';
import { fmtMoney } from '../lib/money';
import { bySchedule } from '../lib/schedule';
import { useSettings } from '../lib/settings';
import { useUI, type QueueKind } from '../ui';

const DAY = 86_400_000;

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'לילה טוב';
  if (h < 12) return 'בוקר טוב';
  if (h < 17) return 'צהריים טובים';
  return 'ערב טוב';
}

export function Home() {
  const ui = useUI();
  const settings = useSettings();
  const month = currentMonth();

  const data = useLiveQuery(async () => {
    if (!settings) return null;
    const today = todayISO();
    const [first, last] = monthRange(month);
    const [members, groups, todays, charges, alerts, lastBackup, monthSessions] = await Promise.all([
      db.members.toArray(),
      db.groups.toArray(),
      db.sessions.where('date').equals(today).filter((s) => s.status !== 'deleted').toArray(),
      db.charges.where('month').equals(month).toArray(),
      computeAlerts(settings),
      getSetting('lastBackup', 0),
      db.sessions.where('date').between(first, last, true, true).filter((s) => s.status === 'ok').count(),
    ]);
    const att = await db.attendance.where('date').equals(today).toArray();
    const presentBy = new Map<number, number>();
    for (const a of att) if (a.present) presentBy.set(a.sessionId, (presentBy.get(a.sessionId) ?? 0) + 1);
    return {
      members,
      memberById: new Map(members.map((m) => [m.id!, m])),
      groupById: new Map(groups.map((g) => [g.id!, g])),
      todays: todays.sort(bySchedule),
      presentBy,
      expected: charges.reduce((n, c) => n + c.amount, 0),
      collected: charges.reduce((n, c) => n + (c.paid ? c.amount : 0), 0),
      alerts,
      needsBackup: members.length >= 3 && Date.now() - lastBackup > 30 * DAY,
      total: members.filter((m) => m.status !== 'left').length,
      monthSessions,
    };
  }, [settings, month]);

  if (!data || !settings) return null;
  const { alerts } = data;
  const now = nowTime();
  const today = todayISO();
  const untakenEarlier = alerts.untaken.filter((s) => s.date < today);

  // What needs doing, as a few small tiles: a number and a word each.
  const todos: { kind: QueueKind; n: number; label: string; tone: string }[] = [];
  if (alerts.payDue.length) todos.push({ kind: 'pay', n: alerts.payDue.length, tone: '', label: 'לתזכורת תשלום' });
  if (alerts.debts.length) todos.push({ kind: 'debt', n: alerts.debts.length, tone: 'bad', label: 'חובות פתוחים' });
  if (alerts.absent.length) todos.push({ kind: 'absent', n: alerts.absent.length, tone: 'warn', label: 'לא הגיעו מזמן' });
  if (alerts.punch.length) todos.push({ kind: 'punch', n: alerts.punch.length, tone: 'warn', label: 'כרטיסיות נגמרות' });

  const pct = data.expected > 0 ? Math.min(100, Math.round((data.collected / data.expected) * 100)) : 0;
  const empty = data.members.length === 0 && data.groupById.size === 0;

  return (
    <>
      <header className="top">
        <div>
          <p className="eyebrow">
            {greeting()}
            {settings.signature ? `, ${settings.signature}` : ''}
          </p>
          <h1 className="title">{new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
        </div>
        <button
          className={`icon-btn${data.needsBackup ? ' has-dot' : ''}`}
          onClick={() => ui.open({ type: 'settings' })}
          aria-label={data.needsBackup ? 'הגדרות — כדאי לשמור גיבוי' : 'הגדרות'}
        >
          <GearSixIcon size={24} />
        </button>
      </header>

      {empty ? (
        <div className="list">
          <div className="empty">
            <h2>ברוכים הבאים</h2>
            <p>מתחילים ביצירת קבוצה (עם ימים, שעות ומחיר חודשי) ובהוספת המתאמנים אליה. אימונים אישיים מוסיפים מכרטיס המתאמן.</p>
            <button className="btn btn-primary btn-block" onClick={() => ui.open({ type: 'groupEdit' })}>
              יצירת קבוצה ראשונה
            </button>
            <button className="btn btn-quiet btn-block" style={{ marginTop: 10 }} onClick={() => ui.open({ type: 'memberEdit' })}>
              הוספת מתאמן
            </button>
          </div>
        </div>
      ) : (
        <>
          <button className="summary plain" onClick={() => ui.goTo('payments')}>
            <div className="summary-amount num">
              {fmtMoney(data.collected)}
              {data.expected > 0 && <small>מתוך {fmtMoney(data.expected)}</small>}
            </div>
            <div className="bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></div>
            <div className="summary-line">
              נגבה ב{monthName(month)} · <span className="num">{data.total}</span> מתאמנים · <span className="num">{data.monthSessions}</span> אימונים החודש
            </div>
          </button>

          {todos.length > 0 && (
            <div className="todo-tiles" style={{ gridTemplateColumns: `repeat(${Math.min(todos.length, 4)}, minmax(0, 1fr))` }}>
              {todos.map((t) => (
                <button key={t.kind} className={`todo-tile ${t.tone}`} onClick={() => ui.open({ type: 'queue', kind: t.kind })}>
                  <b>{t.n}</b>
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          )}

          {untakenEarlier.length > 0 && (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title">לסמן נוכחות</h2>
              </div>
              <div className="list">
                {untakenEarlier.slice(0, 6).map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    groups={data.groupById}
                    members={data.memberById}
                    sub={relativeDayLabel(s.date)}
                    end={<span className="chip accent">סימון</span>}
                    onClick={() => ui.open({ type: 'session', sessionId: s.id! })}
                  />
                ))}
              </div>
            </section>
          )}

          <section className="section">
            <div className="section-head">
              <h2 className="section-title">היום</h2>
              <button className="link" onClick={() => ui.goTo('schedule', today)}>ללוח</button>
            </div>
            <div className="list">
              {data.todays.length === 0 && <div className="list-empty">אין אימונים היום.</div>}
              {data.todays.map((s) => {
                const present = data.presentBy.get(s.id!) ?? 0;
                const ended = s.end <= now;
                return (
                  <SessionRow
                    key={s.id}
                    session={s}
                    groups={data.groupById}
                    members={data.memberById}
                    end={
                      s.taken ? (
                        <span className="chip ok num">{s.kind === 'personal' ? (present ? 'הגיע/ה' : 'לא הגיע/ה') : `${present} הגיעו`}</span>
                      ) : ended ? (
                        <span className="chip accent">סימון</span>
                      ) : s.start <= now ? (
                        <span className="chip accent">עכשיו</span>
                      ) : null
                    }
                    onClick={() => ui.open({ type: 'session', sessionId: s.id! })}
                  />
                );
              })}
            </div>
          </section>
        </>
      )}
    </>
  );
}
