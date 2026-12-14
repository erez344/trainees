import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CaretLeftIcon, CaretRightIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react';
import { Avatar, PayChip } from '../components/bits';
import { db, type PayMethod } from '../db';
import { allLedgers, isOverdue } from '../lib/billing';
import { useSettings } from '../lib/settings';
import { currentMonth, monthLabel, monthRange, shiftMonth, shortDate } from '../lib/dates';
import { fmtMoney } from '../lib/money';
import { useUI } from '../ui';

export const METHOD_LABEL: Record<PayMethod, string> = { cash: 'מזומן', bit: 'ביט / פייבוקס', transfer: 'העברה', card: 'אשראי', other: 'אחר' };

export function Payments() {
  const ui = useUI();
  const [month, setMonth] = useState(currentMonth());
  const [onlyOpen, setOnlyOpen] = useState(false);
  const settings = useSettings();

  const data = useLiveQuery(async () => {
    const [first, last] = monthRange(month);
    const [members, ledgers, payments, reminders] = await Promise.all([
      db.members.toArray(),
      allLedgers(),
      db.payments.where('date').between(first, last, true, true).toArray(),
      db.reminders.where('month').equals(month).toArray(),
    ]);
    const byId = new Map(members.map((m) => [m.id!, m]));
    const rows = [];
    let expected = 0;
    let covered = 0;
    for (const [id, l] of ledgers) {
      const line = l.months.find((x) => x.month === month);
      const m = byId.get(id);
      if (!line || !m || line.total <= 0) continue;
      expected += line.total;
      covered += line.covered;
      rows.push({ m, line, reminded: reminders.some((r) => r.memberId === id) });
    }
    const order = { unpaid: 0, partial: 1, paid: 2 };
    rows.sort((a, b) => order[a.line.status] - order[b.line.status] || a.m.name.localeCompare(b.m.name, 'he'));
    const debt = [...ledgers.values()].reduce((n, l) => n + Math.max(0, l.balance), 0);
    return {
      rows,
      expected,
      covered,
      debt,
      collected: payments.reduce((n, p) => n + p.amount, 0),
      payments: payments.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt),
      byId,
    };
  }, [month]);

  const rows = (data?.rows ?? []).filter((r) => !onlyOpen || r.line.status !== 'paid');
  const openCount = (data?.rows ?? []).filter((r) => r.line.status !== 'paid').length;
  const isCurrent = month === currentMonth();

  return (
    <>
      <div className="month-nav">
        <button className="icon-btn" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="החודש הקודם">
          <CaretRightIcon size={22} />
        </button>
        <div style={{ flex: 1 }}>
          <h1 className="title" style={{ textAlign: 'center' }}>{monthLabel(month)}</h1>
          {!isCurrent && (
            <button className="chip accent" style={{ display: 'block', margin: '4px auto 0' }} onClick={() => setMonth(currentMonth())}>
              לחודש הנוכחי
            </button>
          )}
        </div>
        <button className="icon-btn" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="החודש הבא" disabled={isCurrent} style={isCurrent ? { opacity: 0.3 } : undefined}>
          <CaretLeftIcon size={22} />
        </button>
      </div>

      {data && (
        <div className="tiles">
          <div className="tile"><b className="num">{fmtMoney(data.expected)}</b><span>לחיוב בחודש</span></div>
          <div className="tile ok"><b className="num">{fmtMoney(data.covered)}</b><span>כוסה מזה</span></div>
          <div className="tile bad"><b className="num">{fmtMoney(data.debt)}</b><span>כל החובות</span></div>
        </div>
      )}

      {isCurrent && openCount > 0 && (
        <button
          className="btn btn-dark btn-block"
          style={{ marginTop: 14 }}
          onClick={() => ui.open({ type: 'queue', kind: settings && isOverdue(month, settings.payDay, settings.graceDays) ? 'debt' : 'pay' })}
        >
          <PaperPlaneTiltIcon size={20} />
          {settings && isOverdue(month, settings.payDay, settings.graceDays) ? 'תזכורות למי שעוד לא שילם' : 'שליחת תזכורות תשלום'}
        </button>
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
          {rows.length === 0 && <div className="list-empty">{onlyOpen ? 'כולם שילמו 🎉' : 'אין חיובים בחודש הזה.'}</div>}
          {rows.map(({ m, line, reminded }) => (
            <button key={m.id} className="row" onClick={() => ui.open({ type: 'member', memberId: m.id! })}>
              <Avatar name={m.name} size="sm" />
              <div className="row-main">
                <div className="row-title">{m.name}</div>
                <div className="row-sub">
                  {line.charges.filter((c) => c.amount > 0).map((c) => c.label.split(' · ').pop()).join(' · ')}
                </div>
              </div>
              <div className="row-end">
                <span className="amount num">{fmtMoney(line.total)}</span>
                <span className="flex" style={{ gap: 4 }}>
                  {reminded && line.status !== 'paid' && <span className="chip outline">נשלחה תזכורת</span>}
                  <PayChip status={line.status} />
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {data && data.payments.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">תשלומים שהתקבלו <span className="count num">{fmtMoney(data.collected)}</span></h2>
          </div>
          <div className="list">
            {data.payments.map((p) => (
              <button key={p.id} className="row" onClick={() => ui.open({ type: 'member', memberId: p.memberId })}>
                <div className="time-col">{shortDate(p.date)}</div>
                <div className="row-main">
                  <div className="row-title">{data.byId.get(p.memberId)?.name ?? 'מתאמן שנמחק'}</div>
                  <div className="row-sub">{METHOD_LABEL[p.method]}{p.note ? ` · ${p.note}` : ''}</div>
                </div>
                <span className="amount num" style={{ color: 'var(--ok)' }}>{fmtMoney(p.amount)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
