import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet } from '../components/Sheet';
import { db, type PayMethod } from '../db';
import { addPayment } from '../lib/actions';
import { memberLedger } from '../lib/billing';
import { monthLabel, todayISO } from '../lib/dates';
import { fmtMoney, parseAmount } from '../lib/money';
import { METHOD_LABEL } from '../screens/Payments';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId?: number; amount?: number }

const METHODS: PayMethod[] = ['bit', 'transfer', 'cash', 'card', 'other'];

export function PaymentSheet({ closing, onClose, memberId, amount }: Props) {
  const ui = useUI();
  const [mid, setMid] = useState<number | ''>(memberId ?? '');
  const [value, setValue] = useState(amount ? String(amount) : '');
  const [date, setDate] = useState(todayISO());
  const [method, setMethod] = useState<PayMethod>('bit');
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(!!amount);

  const members = useLiveQuery(async () => (await db.members.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'he')));
  const ledger = useLiveQuery(async () => (mid === '' ? null : memberLedger(mid)), [mid]);

  // Choosing a member fills in what they owe.
  useEffect(() => {
    if (!touched && ledger && ledger.balance > 0) setValue(String(ledger.balance));
  }, [ledger, touched]);

  const n = parseAmount(value);
  const valid = mid !== '' && n > 0 && !!date;
  const member = members?.find((m) => m.id === mid);

  async function save() {
    if (!valid) return;
    const undo = await addPayment({ memberId: Number(mid), amount: n, date, method, note: note.trim() });
    onClose();
    ui.toast(`נרשם תשלום של ${fmtMoney(n)}${member ? ` מ${member.name}` : ''}`, { label: 'ביטול', run: undo });
  }

  return (
    <Sheet
      title="רישום תשלום"
      closing={closing}
      onClose={onClose}
      footer={<button className="btn btn-primary" disabled={!valid} onClick={save}>שמירה</button>}
    >
      {memberId == null && (
        <label className="field">
          <span className="label">מתאמן</span>
          <select className="input" value={mid} onChange={(e) => { setMid(e.target.value ? Number(e.target.value) : ''); setTouched(false); }}>
            <option value="">בחירת מתאמן</option>
            {members?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      )}
      {ledger && (
        <div className="calc">
          <span>{ledger.balance > 0 ? `יתרה לתשלום${ledger.open.length ? ` (${ledger.open.map((l) => monthLabel(l.month)).join(', ')})` : ''}` : ledger.balance < 0 ? 'יש זכות' : 'אין יתרה פתוחה'}</span>
          <span className="num">{fmtMoney(Math.abs(ledger.balance))}</span>
        </div>
      )}
      <label className="field">
        <span className="label">סכום</span>
        <div className="input-wrap">
          <input className="input" inputMode="decimal" value={value} onChange={(e) => { setValue(e.target.value); setTouched(true); }} />
          <span className="suffix">₪</span>
        </div>
        <p className="hint">התשלום מכסה קודם את החודשים הישנים. תשלום מראש נשמר כזכות.</p>
      </label>
      <span className="label">איך שולם</span>
      <div className="chips" style={{ marginBottom: 16 }}>
        {METHODS.map((m) => (
          <button key={m} className="pick" aria-pressed={method === m} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</button>
        ))}
      </div>
      <div className="grid-2">
        <label className="field">
          <span className="label">תאריך</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">הערה</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
    </Sheet>
  );
}
