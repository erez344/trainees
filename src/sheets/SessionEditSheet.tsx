import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet } from '../components/Sheet';
import { db, type Session, type SessionKind } from '../db';
import { saveSession, newMember } from '../lib/actions';
import { addDays, pad, relativeDayLabel, todayISO, toMinutes } from '../lib/dates';
import { fmtMoney, parseAmount } from '../lib/money';
import { personalBilling } from '../lib/schedule';
import { useUI } from '../ui';

interface Props {
  closing: boolean;
  onClose: () => void;
  session?: Session;
  date?: string;
  groupId?: number;
  memberId?: number;
}

const shiftTime = (t: string, mins: number) => {
  const m = Math.min(23 * 60 + 59, Math.max(0, toMinutes(t) + mins));
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

/** New one-off training, or moving / changing one training (the weekly schedule stays). */
export function SessionEditSheet({ closing, onClose, session, date, groupId, memberId }: Props) {
  const ui = useUI();
  const editing = !!session?.id;
  const [kind, setKind] = useState<SessionKind>(session?.kind ?? (memberId ? 'personal' : 'group'));
  const [gid, setGid] = useState<number | ''>(session?.groupId ?? groupId ?? '');
  const [mid, setMid] = useState<number | ''>(session?.memberId ?? memberId ?? '');
  const [day, setDay] = useState(session?.date ?? date ?? todayISO());
  const [start, setStart] = useState(session?.start ?? '18:00');
  const [end, setEnd] = useState(session?.end ?? '19:00');
  const [note, setNote] = useState(session?.note ?? '');
  const [trial, setTrial] = useState(session?.trial === 1);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [price, setPrice] = useState(session?.billing === 'perSession' && session.price != null ? String(session.price) : '');
  const isNew = kind === 'personal' && mid === -1;

  const lists = useLiveQuery(async () => ({
    groups: (await db.groups.toArray()).filter((g) => !g.archived).sort((a, b) => a.name.localeCompare(b.name, 'he')),
    members: (await db.members.toArray()).filter((m) => m.status !== 'left').sort((a, b) => a.name.localeCompare(b.name, 'he')),
  }));

  const member = lists?.members.find((m) => m.id === mid);
  const plan = member?.personal;
  // Choosing a trainee: their price per session, if that's how they pay.
  const firstPick = useRef(true);
  useEffect(() => {
    if (firstPick.current && editing) {
      firstPick.current = false;
      return;
    }
    firstPick.current = false;
    if (!lists) return;
    const p = lists.members.find((m) => m.id === mid)?.personal;
    setPrice(p?.type === 'perSession' && p.price > 0 ? String(p.price) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mid, !!lists]);
  const n = parseAmount(price);
  const priceOk = kind !== 'personal' || trial || price.trim() === '' || (n >= 0 && !Number.isNaN(n));

  const valid = priceOk && !!day && !!start && !!end && end > start && (kind === 'group' ? gid !== '' : mid !== '' && (!isNew || !!newName.trim()));

  function moveBy(mins: number) {
    setStart(shiftTime(start, mins));
    setEnd(shiftTime(end, mins));
  }

  async function save() {
    if (!valid) return;
    // Someone new (usually for a trial): add them as a member right here.
    let personId = mid;
    if (isNew) personId = await db.members.add({ ...newMember(), name: newName.trim(), phone: newPhone.trim(), startDate: day });
    const person = kind === 'personal' && !isNew ? member : undefined;
    const base: Session = session ?? {
      kind,
      groupId: null,
      memberId: null,
      date: day,
      origDate: day,
      start,
      end,
      status: 'ok',
      ruleId: null,
      edited: 0,
      billing: null,
      price: null,
      taken: 0,
      note: '',
    };
    const next: Session = {
      ...base,
      kind,
      groupId: kind === 'group' ? Number(gid) : null,
      memberId: kind === 'personal' ? Number(personId) : null,
      date: day,
      origDate: base.ruleId != null ? base.origDate : day,
      start,
      end,
      note: note.trim(),
    };
    next.trial = kind === 'personal' && trial ? 1 : 0;
    if (kind === 'personal') {
      // The price typed here is what this session costs; empty = as in the trainee's plan
      // (included in a monthly subscription / a punch card, or nothing without a plan).
      if (next.trial) Object.assign(next, { billing: null, price: null });
      else if (price.trim() !== '') Object.assign(next, n > 0 ? { billing: 'perSession', price: n } : { billing: null, price: null });
      else Object.assign(next, plan?.type === 'perSession' ? { billing: null, price: null } : personalBilling(person));
    }
    await saveSession(next);
    onClose();
    ui.toast(editing ? (session!.date !== day ? `האימון הועבר ל${relativeDayLabel(day)}` : 'נשמר') : 'האימון נוסף');
  }

  return (
    <Sheet
      title={editing ? 'שינוי אימון' : 'אימון חדש'}
      closing={closing}
      onClose={onClose}
      footer={<button className="btn btn-primary" disabled={!valid} onClick={save}>{editing ? 'שמירה' : 'הוספה'}</button>}
    >
      {!editing && (
        <div className="seg" style={{ marginBottom: 16 }}>
          <button aria-pressed={kind === 'group'} onClick={() => setKind('group')}>קבוצה</button>
          <button aria-pressed={kind === 'personal'} onClick={() => setKind('personal')}>אימון אישי</button>
        </div>
      )}

      {kind === 'group' ? (
        <label className="field">
          <span className="label">קבוצה</span>
          <select className="input" value={gid} onChange={(e) => setGid(e.target.value ? Number(e.target.value) : '')} disabled={editing && session?.ruleId != null}>
            <option value="">בחירת קבוצה</option>
            {lists?.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
      ) : (
        <label className="field">
          <span className="label">מתאמן</span>
          <select className="input" value={mid} onChange={(e) => setMid(e.target.value ? Number(e.target.value) : '')} disabled={editing && session?.ruleId != null}>
            <option value="">בחירת מתאמן</option>
            {!editing && <option value={-1}>+ מישהו חדש</option>}
            {lists?.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      )}
      {isNew && (
        <div className="grid-2">
          <label className="field">
            <span className="label">שם</span>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} autoComplete="off" />
          </label>
          <label className="field">
            <span className="label">טלפון</span>
            <input className="input ltr" type="tel" inputMode="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
          </label>
        </div>
      )}
      {kind === 'personal' && !trial && (
        <label className="field">
          <span className="label">מחיר האימון</span>
          <div className="input-wrap">
            <input
              className="input"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder={plan?.type === 'monthly' ? 'כלול במנוי' : plan?.type === 'punch' ? 'מהכרטיסייה' : '0'}
            />
            <span className="suffix">₪</span>
          </div>
          {n > 0 && <p className="hint">{fmtMoney(n)} יתווסף לחיוב של החודש של האימון.</p>}
        </label>
      )}
      {kind === 'personal' && (
        <button className="pick" aria-pressed={trial} style={{ marginTop: -4, marginBottom: 16 }} onClick={() => setTrial(!trial)}>
          {trial ? '✓ ' : ''}אימון ניסיון — בלי תשלום
        </button>
      )}

      <label className="field">
        <span className="label">תאריך</span>
        <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        <div className="chips" style={{ marginTop: 8 }}>
          <button className="pick" onClick={() => setDay(addDays(day, -1))}>יום אחורה</button>
          <button className="pick" onClick={() => setDay(addDays(day, 1))}>יום קדימה</button>
          <button className="pick" onClick={() => setDay(addDays(day, 7))}>שבוע קדימה</button>
        </div>
      </label>

      <div className="grid-2">
        <label className="field">
          <span className="label">התחלה</span>
          <input className="input" type="time" value={start} onChange={(e) => {
            const dur = toMinutes(end) - toMinutes(start);
            setStart(e.target.value);
            if (e.target.value && dur > 0) setEnd(shiftTime(e.target.value, dur));
          }} />
        </label>
        <label className="field">
          <span className="label">סיום</span>
          <input className="input" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      <div className="chips" style={{ marginTop: -6, marginBottom: 16 }}>
        <button className="pick" onClick={() => moveBy(-60)}>שעה מוקדם</button>
        <button className="pick" onClick={() => moveBy(-30)}>−30 דק׳</button>
        <button className="pick" onClick={() => moveBy(30)}>+30 דק׳</button>
        <button className="pick" onClick={() => moveBy(60)}>שעה מאוחר</button>
      </div>

      <label className="field">
        <span className="label">הערה (לא חובה)</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: בפארק במקום בסטודיו" />
      </label>

      {editing && session?.ruleId != null && (
        <p className="hint">השינוי חל רק על האימון הזה. כדי לשנות את הזמן הקבוע מכאן והלאה — עורכים את הקבוצה או את המתאמן.</p>
      )}
    </Sheet>
  );
}
