import { useState } from 'react';
import { TrashIcon } from '@phosphor-icons/react';
import { Sheet } from '../components/Sheet';
import type { Charge } from '../db';
import { addManualCharge, deleteCharge, editCharge } from '../lib/actions';
import { currentMonth, monthLabel, shiftMonth } from '../lib/dates';
import { fmtMoney, parseAmount } from '../lib/money';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId: number; charge?: Charge }

/** Add a one-off charge, or change / waive an existing one (discount, partial month…). */
export function ChargeSheet({ closing, onClose, memberId, charge }: Props) {
  const ui = useUI();
  const [label, setLabel] = useState(charge?.label ?? '');
  const [amount, setAmount] = useState(charge ? String(charge.amount) : '');
  const [month, setMonth] = useState(charge?.month ?? currentMonth());
  const n = parseAmount(amount);
  const valid = label.trim() && n >= 0;

  async function save() {
    if (!valid) return;
    if (charge) await editCharge(charge, n, label.trim(), month);
    else await addManualCharge(memberId, label.trim(), n, month);
    onClose();
    ui.toast('נשמר');
  }

  async function remove() {
    const undo = await deleteCharge(charge!);
    onClose();
    ui.toast(charge!.kind === 'manual' || charge!.kind === 'punch' ? 'החיוב נמחק' : `החיוב בוטל ל${monthLabel(charge!.month)}`, { label: 'ביטול', run: undo });
  }

  // A year back and a year ahead.
  const months = Array.from({ length: 25 }, (_, i) => shiftMonth(currentMonth(), i - 12));
  const canPickMonth = !charge || charge.kind === 'manual';

  return (
    <Sheet
      title={charge ? 'עריכת חיוב' : 'חיוב נוסף'}
      closing={closing}
      onClose={onClose}
      footer={<button className="btn btn-primary" disabled={!valid} onClick={save}>שמירה</button>}
    >
      <label className="field">
        <span className="label">על מה</span>
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="למשל: חולצת סטודיו, דמי רישום" />
      </label>
      <label className="field">
        <span className="label">סכום</span>
        <div className="input-wrap">
          <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <span className="suffix">₪</span>
        </div>
        {charge && charge.kind !== 'manual' && charge.kind !== 'punch' && (
          <p className="hint">חיוב אוטומטי. שינוי כאן (למשל הנחה או חצי חודש) חל רק על {monthLabel(charge.month)}; המחיר הקבוע לא משתנה. 0 = בלי חיוב החודש.</p>
        )}
      </label>
      {canPickMonth && (
        <label className="field">
          <span className="label">לאיזה חודש</span>
          <select className="input" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>{monthLabel(m)}{m === currentMonth() ? ' (החודש)' : ''}</option>
            ))}
          </select>
          {month > currentMonth() && <p className="hint">יופיע לתשלום ב{monthLabel(month)}. אם שולם מראש, הוא ייסגר מהכסף ששולם.</p>}
        </label>
      )}
      {charge && (
        <button className="btn btn-danger btn-block" onClick={remove}>
          <TrashIcon size={20} />
          {charge.kind === 'manual' || charge.kind === 'punch' ? 'מחיקת החיוב' : `ביטול החיוב (${fmtMoney(charge.amount)})`}
        </button>
      )}
    </Sheet>
  );
}
