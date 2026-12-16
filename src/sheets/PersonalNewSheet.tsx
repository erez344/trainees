import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet } from '../components/Sheet';
import { SlotEditor, slotsValid } from '../components/SlotEditor';
import { db, type PersonalType } from '../db';
import { addPersonalSession, setPersonalPlan } from '../lib/actions';
import { pad, relativeDayLabel, todayISO, toMinutes } from '../lib/dates';
import { fmtMoney, parseAmount } from '../lib/money';
import { activeSlots, type Slot } from '../lib/schedule';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId?: number }

const plus = (t: string, mins: number) => {
  const m = Math.min(23 * 60 + 59, toMinutes(t) + mins);
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

/**
 * New personal training for one of the trainees: a one-off session (date, time, price),
 * or fixed weekly training (days, times, from when, and the price).
 */
export function PersonalNewSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const [mid, setMid] = useState<number | ''>(memberId ?? '');
  const [fixed, setFixed] = useState(false);
  // one-off
  const [day, setDay] = useState(todayISO());
  const [start, setStart] = useState('18:00');
  const [end, setEnd] = useState('19:00');
  const [trial, setTrial] = useState(false);
  // fixed
  const [slots, setSlots] = useState<Slot[]>([{ weekday: 0, start: '18:00', end: '19:00' }]);
  const [from, setFrom] = useState(todayISO());
  const [ptype, setPtype] = useState<PersonalType>('perSession');
  // both
  const [price, setPrice] = useState('');

  const members = useLiveQuery(async () =>
    (await db.members.toArray()).filter((m) => m.status !== 'left').sort((a, b) => a.name.localeCompare(b.name, 'he')),
  );
  const member = members?.find((m) => m.id === mid);

  // Picking a trainee: start from what they already have (their price, their fixed times).
  useEffect(() => {
    if (!member) return;
    const p = member.personal;
    if (p && p.type !== 'punch') setPtype(p.type);
    setPrice(p && p.price > 0 && (p.type === 'perSession' || fixed) ? String(p.price) : '');
    activeSlots({ memberId: member.id! }).then((s) => {
      if (s.length) setSlots(s);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mid]);

  const n = parseAmount(price);
  const free = !fixed && trial;
  const priceOk = free || (price.trim() !== '' && n >= 0 && !Number.isNaN(n));
  const valid = mid !== '' && priceOk && (fixed ? slots.length > 0 && slotsValid(slots) && !!from : !!day && !!start && end > start);

  async function save() {
    if (!valid || !member) return;
    const first = member.name.split(' ')[0];
    if (fixed) {
      await setPersonalPlan(member.id!, ptype, n, slots, from);
      ui.toast(`נקבעו אימונים אישיים ל${first}`);
    } else {
      await addPersonalSession(member.id!, day, start, end, trial ? 0 : n, trial);
      ui.toast(`נוסף אימון אישי ל${first} · ${relativeDayLabel(day)} ${start}`);
    }
    onClose();
  }

  return (
    <Sheet
      title="אימון אישי חדש"
      closing={closing}
      onClose={onClose}
      footer={<button className="btn btn-primary" disabled={!valid} onClick={save}>הוספה</button>}
    >
      <label className="field">
        <span className="label">מתאמן</span>
        <select className="input" value={mid} onChange={(e) => setMid(e.target.value ? Number(e.target.value) : '')}>
          <option value="">בחירת מתאמן</option>
          {members?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      {members && members.length === 0 && <p className="hint" style={{ marginTop: -6 }}>עדיין אין מתאמנים. מוסיפים מתאמן בלשונית "כל המתאמנים".</p>}

      <div className="seg" style={{ marginBottom: 16 }}>
        <button aria-pressed={!fixed} onClick={() => setFixed(false)}>חד־פעמי</button>
        <button aria-pressed={fixed} onClick={() => setFixed(true)}>קבוע</button>
      </div>

      {!fixed ? (
        <>
          <label className="field">
            <span className="label">תאריך</span>
            <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <div className="grid-2">
            <label className="field">
              <span className="label">התחלה</span>
              <input className="input" type="time" value={start} onChange={(e) => {
                const dur = toMinutes(end) - toMinutes(start);
                setStart(e.target.value);
                if (e.target.value && dur > 0) setEnd(plus(e.target.value, dur));
              }} />
            </label>
            <label className="field">
              <span className="label">סיום</span>
              <input className="input" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          {!trial && (
            <label className="field">
              <span className="label">מחיר האימון</span>
              <div className="input-wrap">
                <input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0" />
                <span className="suffix">₪</span>
              </div>
            </label>
          )}
          <button className="pick" aria-pressed={trial} style={{ marginBottom: 16 }} onClick={() => setTrial(!trial)}>
            {trial ? '✓ ' : ''}אימון ניסיון — בלי תשלום
          </button>
          {!trial && n > 0 && <p className="hint">{fmtMoney(n)} יתווסף לחיוב של החודש.</p>}
        </>
      ) : (
        <>
          <span className="label">ימים ושעות</span>
          <SlotEditor slots={slots} onChange={setSlots} />
          <label className="field" style={{ marginTop: 16 }}>
            <span className="label">מתאריך</span>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <span className="label">תשלום</span>
          <div className="seg" style={{ marginBottom: 12 }}>
            <button aria-pressed={ptype === 'perSession'} onClick={() => setPtype('perSession')}>לפי אימון</button>
            <button aria-pressed={ptype === 'monthly'} onClick={() => setPtype('monthly')}>מנוי חודשי</button>
          </div>
          <label className="field">
            <span className="label">{ptype === 'perSession' ? 'מחיר לאימון' : 'מחיר לחודש'}</span>
            <div className="input-wrap">
              <input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
              <span className="suffix">₪</span>
            </div>
          </label>
          {member?.personal && <p className="hint">הימים והמחיר מחליפים את מה שהיה ל{member.name.split(' ')[0]} עד עכשיו, מהתאריך שנבחר.</p>}
        </>
      )}
    </Sheet>
  );
}
