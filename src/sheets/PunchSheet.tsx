import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { TrashIcon } from '@phosphor-icons/react';
import { Sheet } from '../components/Sheet';
import { db, type PunchCard } from '../db';
import { buyPunchCard, deletePunchCard } from '../lib/actions';
import { fullDate, todayISO } from '../lib/dates';
import { fmtMoney, parseAmount } from '../lib/money';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId: number }

export function PunchSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const data = useLiveQuery(async () => ({
    m: await db.members.get(memberId),
    cards: (await db.punchCards.where('memberId').equals(memberId).toArray()).sort((a, b) => b.date.localeCompare(a.date)),
  }), [memberId]);
  const [size, setSize] = useState('');
  const [price, setPrice] = useState('');
  const [date, setDate] = useState(todayISO());

  useEffect(() => {
    if (data?.m?.personal && size === '' && price === '') {
      setSize(String(data.m.personal.punchSize));
      setPrice(String(data.m.personal.price));
    }
  }, [data, size, price]);

  const n = Number(size);
  const p = parseAmount(price);
  const valid = n > 0 && p >= 0 && !!date;

  async function save() {
    if (!valid) return;
    await buyPunchCard({ memberId, size: n, price: p, date });
    onClose();
    ui.toast(`נוספה כרטיסייה של ${n} אימונים · ${fmtMoney(p)} נוסף לחיוב`);
  }

  async function remove(c: PunchCard) {
    if (!confirm(`למחוק את הכרטיסייה מ־${fullDate(c.date)}? גם החיוב שלה יימחק.`)) return;
    await deletePunchCard(c);
  }

  return (
    <Sheet title="כרטיסייה חדשה" closing={closing} onClose={onClose} footer={<button className="btn btn-primary" disabled={!valid} onClick={save}>הוספה</button>}>
      <div className="grid-2">
        <label className="field">
          <span className="label">מספר אימונים</span>
          <input className="input" inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="field">
          <span className="label">מחיר</span>
          <div className="input-wrap">
            <input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            <span className="suffix">₪</span>
          </div>
        </label>
      </div>
      <label className="field">
        <span className="label">תאריך רכישה</span>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <p className="hint">המחיר נכנס לחיובים של המתאמן. כל אימון אישי שמתקיים יורד מהכרטיסייה.</p>
      </label>
      {data && data.cards.length > 0 && (
        <>
          <span className="label">כרטיסיות קודמות</span>
          <div className="list">
            {data.cards.map((c) => (
              <div key={c.id} className="row" style={{ minHeight: 52 }}>
                <div className="row-main">
                  <div className="row-title">{c.size} אימונים</div>
                  <div className="row-sub">{fullDate(c.date)} · {fmtMoney(c.price)}</div>
                </div>
                <button className="icon-btn" onClick={() => remove(c)} aria-label="מחיקה"><TrashIcon size={18} /></button>
              </div>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}
