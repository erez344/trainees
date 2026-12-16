import type { Payment } from '../db';
import { fullDate } from '../lib/dates';
import { fmtMoney } from '../lib/money';
import { useLongPress } from '../lib/useLongPress';
import { METHOD_LABEL } from '../sheets/PaymentSheet';
import { useUI } from '../ui';

/** One payment that was received. Long press (or a tap) opens it to fix or cancel. */
export function PaymentRow({ p }: { p: Payment }) {
  const ui = useUI();
  const open = () => ui.open({ type: 'paymentEdit', payment: p });
  const press = useLongPress(open, open);
  return (
    <button className="row" style={{ minHeight: 48 }} aria-label={`תשלום ${fmtMoney(p.amount)} מ־${fullDate(p.date)} — עריכה`} {...press}>
      <div className="time-col" style={{ width: 'auto' }}>{fullDate(p.date)}</div>
      <div className="row-main">
        <div className="row-sub">{p.covers && p.method === 'other' ? 'סומן כשולם' : METHOD_LABEL[p.method]}</div>
        {p.note && <div className="row-sub" style={{ fontSize: 12 }}>עבור: {p.note}</div>}
      </div>
      <span className="amount num" style={{ color: 'var(--ok)' }}>{fmtMoney(p.amount)}</span>
    </button>
  );
}
