import { useState } from 'react';
import { Sheet } from '../components/Sheet';
import type { PayMethod, Payment } from '../db';
import { deletePayment, editPayment } from '../lib/actions';
import { fmtMoney, parseAmount } from '../lib/money';
import { useUI } from '../ui';
import { METHOD_LABEL } from './PaymentSheet';

interface Props { closing: boolean; onClose: () => void; payment: Payment }

const METHODS: PayMethod[] = ['cash', 'bit', 'transfer', 'card', 'other'];

/** Fix or cancel a payment that was recorded (opened with a long press on it). */
export function PaymentEditSheet({ closing, onClose, payment: p }: Props) {
  const ui = useUI();
  const [amount, setAmount] = useState(String(p.amount));
  const [date, setDate] = useState(p.date);
  const [method, setMethod] = useState<PayMethod>(p.method);
  const n = parseAmount(amount);
  const changed = n !== p.amount || date !== p.date || method !== p.method;

  async function save() {
    if (n <= 0 || !date) return;
    const undo = await editPayment(p, n, date, method);
    onClose();
    ui.toast('התשלום עודכן', { label: 'ביטול', run: undo });
  }

  async function remove() {
    const undo = await deletePayment(p);
    onClose();
    ui.toast(`התשלום של ${fmtMoney(p.amount)} בוטל`, { label: 'ביטול', run: undo });
  }

  return (
    <Sheet
      title="עריכת תשלום"
      closing={closing}
      onClose={onClose}
      footer={<button className="btn btn-primary" disabled={!changed || n <= 0 || !date} onClick={save}>שמירה</button>}
    >
      <label className="field">
        <span className="label">סכום</span>
        <div className="input-wrap">
          <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <span className="suffix">₪</span>
        </div>
        {n > 0 && n !== p.amount && <p className="hint">החודשים ששולמו יתעדכנו לפי הסכום החדש.</p>}
      </label>

      <span className="label">איך שולם</span>
      <div className="chips" style={{ marginBottom: 16 }}>
        {METHODS.map((m) => (
          <button key={m} className="pick" aria-pressed={method === m} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</button>
        ))}
      </div>

      <label className="field">
        <span className="label">תאריך</span>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>

      <div className="list actions" style={{ marginTop: 8 }}>
        <button className="row danger" onClick={remove}>
          <div className="row-main">ביטול התשלום</div>
        </button>
      </div>
      <p className="hint">תשלום שמבטלים יורד מהחודשים שהוא שילם. אפשר להחזיר אותו מיד בכפתור "ביטול" שמופיע למטה.</p>
    </Sheet>
  );
}
