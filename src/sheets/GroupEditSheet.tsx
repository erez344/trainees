import { useEffect, useState } from 'react';
import { Sheet } from '../components/Sheet';
import { SlotEditor, slotsValid } from '../components/SlotEditor';
import type { Group } from '../db';
import { saveGroup } from '../lib/actions';
import { todayISO } from '../lib/dates';
import { parseAmount } from '../lib/money';
import { activeSlots, sameSlot, type Slot } from '../lib/schedule';
import { GROUP_COLORS, useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; group?: Group }

export function GroupEditSheet({ closing, onClose, group }: Props) {
  const ui = useUI();
  const editing = group?.id != null;
  const [name, setName] = useState(group?.name ?? '');
  const [color, setColor] = useState(group?.color ?? GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)]);
  const [price, setPrice] = useState(group ? String(group.price) : '');
  const [note, setNote] = useState(group?.note ?? '');
  const [slots, setSlots] = useState<Slot[]>(editing ? [] : [{ weekday: 0, start: '18:00', end: '19:00' }]);
  const [original, setOriginal] = useState<Slot[]>([]);
  const [from, setFrom] = useState(todayISO());
  const [loaded, setLoaded] = useState(!editing);

  useEffect(() => {
    if (!editing) return;
    activeSlots({ groupId: group!.id! }).then((s) => {
      setSlots(s);
      setOriginal(s);
      setLoaded(true);
    });
  }, [editing, group]);

  const amount = parseAmount(price);
  const valid = loaded && name.trim() && amount >= 0 && slotsValid(slots);
  const scheduleChanged = editing && (slots.length !== original.length || slots.some((s) => !original.some((o) => sameSlot(o, s))));

  async function save() {
    if (!valid) return;
    const g: Group = {
      ...(group ?? { archived: 0, createdAt: Date.now() }),
      name: name.trim(),
      color,
      price: amount,
      note: note.trim(),
    } as Group;
    const id = await saveGroup(g, slots, editing ? from : todayISO());
    onClose();
    if (!editing) ui.toast('הקבוצה נוצרה', { label: 'הוספת מתאמנים', run: () => ui.open({ type: 'pickMembers', groupId: id }) });
    else ui.toast('נשמר');
  }

  return (
    <Sheet
      title={editing ? 'עריכת קבוצה' : 'קבוצה חדשה'}
      closing={closing}
      onClose={onClose}
      footer={<button className="btn btn-primary" disabled={!valid} onClick={save}>{editing ? 'שמירה' : 'יצירת קבוצה'}</button>}
    >
      <label className="field">
        <span className="label">שם הקבוצה</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: פונקציונלי ערב" />
      </label>
      <label className="field">
        <span className="label">מחיר חודשי למתאמן</span>
        <div className="input-wrap">
          <input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          <span className="suffix">₪</span>
        </div>
        <p className="hint">אפשר לתת למתאמן מסוים מחיר אחר בכרטיס שלו.</p>
      </label>

      <span className="label">ימים ושעות קבועים</span>
      <SlotEditor slots={slots} onChange={setSlots} />
      {scheduleChanged && (
        <label className="field" style={{ marginTop: 14 }}>
          <span className="label">הזמנים החדשים חלים מתאריך</span>
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <p className="hint">אימונים לפני התאריך נשארים כמו שהם. לשינוי של אימון אחד בלבד — פותחים אותו בלוח ולוחצים "שינוי / הזזה".</p>
        </label>
      )}

      <span className="label" style={{ marginTop: 18 }}>צבע בלוח</span>
      <div className="chips" style={{ marginBottom: 18 }}>
        {GROUP_COLORS.map((c) => (
          <button key={c} className="swatch" style={{ background: c }} aria-pressed={color === c} onClick={() => setColor(c)} aria-label="צבע" />
        ))}
      </div>

      <label className="field">
        <span className="label">הערות</span>
        <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="מיקום, ציוד, רמה…" />
      </label>
    </Sheet>
  );
}
