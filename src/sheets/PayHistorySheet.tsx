import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { PaperPlaneTiltIcon } from '@phosphor-icons/react';
import { PayChip } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { db } from '../db';
import { coverText, coverage, due, isPaid, memberLedger } from '../lib/billing';
import { fullDate, monthLabel } from '../lib/dates';
import { PERIOD_LABEL, hasPhone, paymentReport, periodStart, sendText, type Period } from '../lib/messages';
import { fmtMoney } from '../lib/money';
import { loadSettings } from '../lib/settings';
import { useUI } from '../ui';
import { METHOD_LABEL, itemStatus } from './PaymentSheet';

interface Props { closing: boolean; onClose: () => void; memberId: number }

/** Everything a member was charged and paid, by month, with dates — and one tap to send it to them. */
export function PayHistorySheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const [period, setPeriod] = useState<Period>('3m');

  const data = useLiveQuery(async () => {
    const from = periodStart(period);
    const [member, ledger, payments, cover] = await Promise.all([
      db.members.get(memberId),
      memberLedger(memberId),
      db.payments.where('memberId').equals(memberId).toArray(),
      coverage(memberId),
    ]);
    const months = ledger.months.filter((l) => l.month >= from.slice(0, 7));
    return {
      member,
      months,
      ahead: cover.filter((x) => x.future && x.paid > 0),
      payments: payments.filter((p) => p.date >= from).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt),
      charged: months.reduce((n, l) => n + l.total, 0),
      paid: months.reduce((n, l) => n + l.covered, 0),
      owed: months.reduce((n, l) => n + l.unpaid.reduce((k, c) => k + due(c), 0), 0),
    };
  }, [memberId, period]);

  if (!data?.member) return null;
  const m = data.member;

  async function send() {
    const s = await loadSettings();
    const how = await sendText(m.phone, paymentReport(m, data!.months, data!.payments, data!.ahead, period, s));
    if (how === 'copied') ui.toast('הפירוט הועתק — אפשר להדביק בכל הודעה');
  }

  return (
    <Sheet
      title={`תשלומים · ${m.name}`}
      closing={closing}
      onClose={onClose}
      footer={
        <button className={`btn ${hasPhone(m.phone) ? 'btn-wa' : 'btn-dark'}`} style={{ flex: 1 }} onClick={send} disabled={!data.months.length && !data.payments.length}>
          <PaperPlaneTiltIcon size={20} />שליחת הפירוט ל{m.name.split(' ')[0]}
        </button>
      }
    >
      <div className="seg" style={{ marginBottom: 14 }}>
        {(['month', '3m', 'all'] as Period[]).map((p) => (
          <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>{PERIOD_LABEL[p]}</button>
        ))}
      </div>

      <div className="tiles" style={{ marginBottom: 16 }}>
        <div className="tile"><b className="num">{fmtMoney(data.charged)}</b><span>חויב</span></div>
        <div className="tile ok"><b className="num">{fmtMoney(data.paid)}</b><span>שולם</span></div>
        <div className={`tile ${data.owed > 0 ? 'bad' : ''}`}><b className="num">{fmtMoney(data.owed)}</b><span>נשאר</span></div>
      </div>
      {data.ahead.length > 0 && (
        <section style={{ marginBottom: 16 }}>
          <div className="section-head" style={{ marginTop: 0 }}>
            <h3 className="section-title">שולם מראש</h3>
          </div>
          <div className="list">
            {data.ahead.map((x) => (
              <div key={x.month} className="row" style={{ minHeight: 52 }}>
                <div className="row-main">
                  <div className="row-title" style={{ fontSize: 15 }}>{monthLabel(x.month)}</div>
                  <div className="row-sub" style={{ color: x.paid >= x.total - 0.001 ? 'var(--ok)' : 'var(--warn)' }}>{coverText(x)}</div>
                </div>
                <span className="amount num">{fmtMoney(x.paid)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {data.months.length === 0 && <div className="list" style={{ marginBottom: 16 }}><div className="list-empty">אין חיובים בתקופה הזו.</div></div>}
      {data.months.map((l) => (
        <section key={l.month} style={{ marginBottom: 16 }}>
          <div className="section-head" style={{ marginTop: 0 }}>
            <h3 className="section-title">{monthLabel(l.month)} <span className="count num">{fmtMoney(l.total)}</span></h3>
            <PayChip status={l.status} />
          </div>
          <div className="list">
            {l.charges.filter((c) => c.amount > 0).map((c) => (
              <div key={c.key} className="row" style={{ minHeight: 52 }}>
                <div className="row-main">
                  <div className="row-title" style={{ fontSize: 15 }}>{c.label}</div>
                  <div className="row-sub" style={{ color: isPaid(c) ? 'var(--ok)' : c.part ? 'var(--warn)' : 'var(--bad)' }}>{itemStatus(c)}</div>
                </div>
                <span className="amount num">{fmtMoney(c.amount)}</span>
              </div>
            ))}
          </div>
        </section>
      ))}

      {data.payments.length > 0 && (
        <section style={{ marginBottom: 16 }}>
          <div className="section-head" style={{ marginTop: 0 }}>
            <h3 className="section-title">סכומים שהתקבלו</h3>
          </div>
          <div className="list">
            {data.payments.map((p) => (
              <div key={p.id} className="row" style={{ minHeight: 48 }}>
                <div className="time-col" style={{ width: 'auto' }}>{fullDate(p.date)}</div>
                <div className="row-main">
                  <div className="row-sub">{METHOD_LABEL[p.method]}</div>
                  {p.note && <div className="row-sub" style={{ fontSize: 12 }}>עבור: {p.note}</div>}
                </div>
                <span className="amount num" style={{ color: 'var(--ok)' }}>{fmtMoney(p.amount)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {!hasPhone(m.phone) && <p className="hint">אין מספר טלפון בכרטיס — הפירוט יישלח דרך תפריט השיתוף או יועתק.</p>}
    </Sheet>
  );
}
