import { PlusIcon, XIcon } from '@phosphor-icons/react';
import { WEEKDAYS } from '../lib/dates';
import type { Slot } from '../lib/schedule';

/** Weekly fixed times: day + start + end, as many as needed. */
export function SlotEditor({ slots, onChange }: { slots: Slot[]; onChange: (s: Slot[]) => void }) {
  const set = (i: number, patch: Partial<Slot>) => onChange(slots.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  function add() {
    const last = slots[slots.length - 1];
    onChange([...slots, last ? { ...last, weekday: (last.weekday + 2) % 7 } : { weekday: 0, start: '18:00', end: '19:00' }]);
  }

  return (
    <div>
      {slots.map((s, i) => (
        <div className="slot" key={i}>
          <select value={s.weekday} onChange={(e) => set(i, { weekday: Number(e.target.value) })} aria-label="יום">
            {WEEKDAYS.map((d, n) => (
              <option key={n} value={n}>
                יום {d}
              </option>
            ))}
          </select>
          <input type="time" value={s.start} onChange={(e) => set(i, { start: e.target.value })} aria-label="התחלה" />
          <span className="muted">–</span>
          <input type="time" value={s.end} onChange={(e) => set(i, { end: e.target.value })} aria-label="סיום" />
          <button className="icon-btn" style={{ width: 36, height: 36 }} onClick={() => onChange(slots.filter((_, j) => j !== i))} aria-label="הסרה">
            <XIcon size={18} />
          </button>
        </div>
      ))}
      <button className="pick dashed" onClick={add}>
        <PlusIcon size={18} />
        {slots.length ? 'עוד יום' : 'הוספת יום ושעה קבועים'}
      </button>
    </div>
  );
}

export const slotsValid = (slots: Slot[]) => slots.every((s) => s.start && s.end && s.end > s.start);
