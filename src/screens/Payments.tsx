import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CaretLeftIcon, CaretRightIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react';
import { Avatar, PayChip } from '../components/bits';
import { db } from '../db';
import { allLedgers, due, forecast, isOverdue, type MonthPay } from '../lib/billing';
import { useSettings } from '../lib/settings';
import { currentMonth, monthLabel, monthName, shiftMonth } from '../lib/dates';
import { countText, fmtMoney } from '../lib/money';
import { useUI } from '../ui';

/** How far ahead the payments screen looks. */
const AHEAD = 12;

export function Payments() {
  const [month, setMonth] = useState(currentMonth());
  const cur = currentMonth();
  const isCurrent = month === cur;
  const future = month > cur;
  const last = shiftMonth(cur, AHEAD);

  return (
    <>
      <div className="month-nav">
        <button className="icon-btn" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="החודש הקודם">
          <CaretRightIcon size={22} />
        </button>
        <div style={{ flex: 1 }}>
          <h1 className="title" style={{ textAlign: 'center' }}>{monthLabel(month)}</h1>
          {!isCurrent && (
            <button className="chip accent" style={{ display: 'block', margin: '4px auto 0' }} onClick={() => setMonth(cur)}>
              לחודש הנוכחי
            </button>
          )}
        </div>
        <button
          className="icon-btn"
          onClick={() => setMonth(shiftMonth(month, 1))}
          aria-label="החודש הבא"
          disabled={month >= last}
          style={month >= last ? { opacity: 0.3 } : undefined}
        >
          <CaretLeftIcon size={22} />
        </button>
      </div>
      {future ? <Forecast month={month} /> : <Actual month={month} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// This month and past months: what was charged and what was paid
// ---------------------------------------------------------------------------

function Actual({ month }: { month: string }) {
  const ui = useUI();
  const [onlyOpen, setOnlyOpen] = useState(false);
  const settings = useSettings();
  const isCurrent = month === currentMonth();

  const data = useLiveQuery(async () => {
    const [members, ledgers, reminders] = await Promise.all([
      db.members.toArray(),
      allLedgers(),
      db.reminders.where('month').equals(month).toArray(),
    ]);
    const byId = new Map(members.map((m) => [m.id!, m]));
    const rows = [];
    let expected = 0;
    let covered = 0;
    for (const [id, l] of ledgers) {
      const m = byId.get(id);
      if (!m) continue;
      const line = l.months.find((x) => x.month === month);
      if (line && line.total > 0) {
        expected += line.total;
        covered += line.covered;
      }
      // This month also shows what's left from earlier months — it's asked for together.
      const older = isCurrent ? l.open.filter((x) => x.month < month) : [];
      if ((!line || line.total <= 0) && !older.length) continue;
      const lineDue = line ? line.unpaid.reduce((n, c) => n + due(c), 0) : 0;
      const olderDue = older.reduce((n, x) => n + x.unpaid.reduce((k, c) => k + due(c), 0), 0);
      const status: MonthPay =
        lineDue + olderDue <= 0 ? 'paid' : (line?.covered ?? 0) > 0 || older.some((x) => x.covered > 0) ? 'partial' : 'unpaid';
      rows.push({ m, line, older, lineDue, olderDue, status, reminded: reminders.some((r) => r.memberId === id) });
    }
    const order = { unpaid: 0, partial: 1, paid: 2 };
    rows.sort((a, b) => order[a.status] - order[b.status] || a.m.name.localeCompare(b.m.name, 'he'));
    const debt = [...ledgers.values()].reduce((n, l) => n + Math.max(0, l.balance), 0);
    return { rows, expected, covered, debt };
  }, [month]);

  const rows = (data?.rows ?? []).filter((r) => !onlyOpen || r.status !== 'paid');
  const openCount = (data?.rows ?? []).filter((r) => r.status !== 'paid').length;

  return (
    <>
      {data && (
        <div className="summary">
          <div className="summary-label">{isCurrent ? 'נגבה החודש' : 'נגבה'}</div>
          <div className="summary-amount num">
            {fmtMoney(data.covered)}
            <small>מתוך {fmtMoney(data.expected)}</small>
          </div>
          <div className="bar" aria-hidden="true">
            <i style={{ width: `${data.expected > 0 ? Math.min(100, Math.round((data.covered / data.expected) * 100)) : 0}%` }} />
          </div>
          <div className="summary-foot" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{data.debt > 0 ? <>חובות פתוחים <b className="bad num">{fmtMoney(data.debt)}</b></> : 'אין חובות פתוחים'}</span>
            {isCurrent && openCount > 0 && (
              <button
                className="link flex"
                style={{ minHeight: 32, gap: 6 }}
                onClick={() => ui.open({ type: 'queue', kind: settings && isOverdue(month, settings.payDay, settings.graceDays) ? 'debt' : 'pay' })}
              >
                <PaperPlaneTiltIcon size={17} />
                שליחת תזכורות
              </button>
            )}
          </div>
        </div>
      )}

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">מתאמנים <span className="count num">{rows.length}</span></h2>
          <div className="seg" style={{ padding: 2 }}>
            <button aria-pressed={!onlyOpen} onClick={() => setOnlyOpen(false)} style={{ minHeight: 32 }}>הכול</button>
            <button aria-pressed={onlyOpen} onClick={() => setOnlyOpen(true)} style={{ minHeight: 32 }}>לא שולם</button>
          </div>
        </div>
        <div className="list">
          {rows.length === 0 && <div className="list-empty">{onlyOpen ? 'כולם שילמו.' : 'אין חיובים בחודש הזה.'}</div>}
          {rows.map(({ m, line, older, lineDue, olderDue, status, reminded }) => {
            const open = [...older.flatMap((x) => x.unpaid), ...(line?.unpaid ?? [])];
            const kinds = [...new Set((status === 'paid' ? (line?.charges ?? []).filter((c) => c.amount > 0) : open).map((c) => c.label.split(' · ')[0]))];
            return (
              <button key={m.id} className="row" onClick={() => ui.open({ type: 'payment', memberId: m.id! })}>
                <Avatar name={m.name} size="sm" />
                <div className="row-main">
                  <div className="row-title">{m.name}</div>
                  <div className="row-sub">{kinds.join(' · ')}{reminded && status !== 'paid' ? ' · נשלחה תזכורת' : ''}</div>
                  {olderDue > 0 && (
                    <div className="row-sub" style={{ color: 'var(--bad)' }}>
                      כולל חוב מ{older.map((x) => monthName(x.month)).join(', ')}: {fmtMoney(olderDue)}
                    </div>
                  )}
                </div>
                <div className="row-end">
                  <span className="amount num">{fmtMoney(status === 'paid' ? line?.total ?? 0 : lineDue + olderDue)}</span>
                  <PayChip status={status} />
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// Months ahead: sessions to come and what everyone will be charged
// ---------------------------------------------------------------------------

function Forecast({ month }: { month: string }) {
  const ui = useUI();
  const data = useLiveQuery(async () => {
    const [f] = await forecast([month]);
    const groups = new Map((await db.groups.toArray()).map((g) => [g.id!, g.name]));
    return { f, groups };
  }, [month]);
  const f = data?.f;
  if (!f) return null;

  return (
    <>
      <div className="summary">
        <div className="summary-label">צפוי לחיוב</div>
        <div className="summary-amount num">{fmtMoney(f.total)}</div>
        <div className="summary-foot">
          {f.prepaid > 0 && <span>שולם מראש <b className="num" style={{ color: 'var(--ok)' }}>{fmtMoney(f.prepaid)}</b></span>}
          <span><b className="num">{f.sessions.total}</b> אימונים</span>
        </div>
      </div>
      <p className="hint" style={{ marginTop: 10 }}>החיובים נוצרים לבד ב־1 ב{monthName(month)}.</p>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">אימונים בחודש <span className="count num">{f.sessions.total}</span></h2>
        </div>
        <div className="list">
          {f.sessions.total === 0 && <div className="list-empty">אין אימונים קבועים בחודש הזה.</div>}
          {[...f.sessions.byGroup.entries()]
            .sort((a, b) => (data.groups.get(a[0]) ?? '').localeCompare(data.groups.get(b[0]) ?? '', 'he'))
            .map(([gid, n]) => (
              <div key={gid} className="row" style={{ minHeight: 48 }}>
                <div className="row-main"><div className="row-title" style={{ fontSize: 15 }}>{data.groups.get(gid) ?? 'קבוצה'}</div></div>
                <span className="num">{countText(n)}</span>
              </div>
            ))}
          {f.sessions.personal > 0 && (
            <div className="row" style={{ minHeight: 48 }}>
              <div className="row-main"><div className="row-title" style={{ fontSize: 15 }}>אימונים אישיים</div></div>
              <span className="num">{countText(f.sessions.personal)}</span>
            </div>
          )}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">צפי תשלומים <span className="count num">{f.rows.length}</span></h2>
        </div>
        <div className="list">
          {f.rows.length === 0 && <div className="list-empty">אין חיובים צפויים בחודש הזה.</div>}
          {f.rows.map(({ member: m, items, total, prepaid }) => (
            <button key={m.id} className="row" onClick={() => ui.open({ type: 'payment', memberId: m.id! })}>
              <Avatar name={m.name} size="sm" />
              <div className="row-main">
                <div className="row-title">{m.name}</div>
                <div className="row-sub">{items.filter((c) => c.amount > 0).map((c) => c.label.replace('קבוצה · ', '')).join(' · ')}</div>
              </div>
              <div className="row-end">
                <span className="amount num">{fmtMoney(total)}</span>
                {prepaid >= total ? (
                  <span className="chip ok">שולם מראש</span>
                ) : prepaid > 0 ? (
                  <span className="chip warn">{fmtMoney(prepaid)} מראש</span>
                ) : (
                  <span className="chip">צפוי</span>
                )}
              </div>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}
