import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckIcon } from '@phosphor-icons/react';
import { Dot } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { SlotEditor, slotsValid } from '../components/SlotEditor';
import { db, type Member, type PersonalType } from '../db';
import { newMember, saveMember } from '../lib/actions';
import { todayISO } from '../lib/dates';
import { fmtMoney, parseAmount } from '../lib/money';
import { activeSlots, membershipOn, type Slot } from '../lib/schedule';
import { useSettings } from '../lib/settings';
import { useUI } from '../ui';

interface Props {
  closing: boolean;
  onClose: () => void;
  member?: Member;
  groupId?: number;
  personal?: boolean;
}

const TYPES: { id: PersonalType; label: string; priceLabel: string }[] = [
  { id: 'perSession', label: 'לפי אימון', priceLabel: 'מחיר לאימון' },
  { id: 'monthly', label: 'מנוי חודשי', priceLabel: 'מחיר לחודש' },
  { id: 'punch', label: 'כרטיסייה', priceLabel: 'מחיר כרטיסייה' },
];

export function MemberEditSheet({ closing, onClose, member, groupId, personal }: Props) {
  const ui = useUI();
  const settings = useSettings();
  const editing = member?.id != null;
  const base = member ?? newMember();

  const [name, setName] = useState(base.name);
  const [phone, setPhone] = useState(base.phone);
  const [startDate, setStartDate] = useState(base.startDate);
  const [groups, setGroups] = useState<Map<number, string>>(new Map(groupId ? [[groupId, '']] : []));
  const [hasPersonal, setHasPersonal] = useState(!!base.personal || !!personal);
  const [ptype, setPtype] = useState<PersonalType>(base.personal?.type ?? 'perSession');
  const [pprice, setPprice] = useState(base.personal ? String(base.personal.price) : '');
  const [psize, setPsize] = useState(String(base.personal?.punchSize ?? 10));
  const [slots, setSlots] = useState<Slot[]>([]);
  const [nutrition, setNutrition] = useState(!!base.nutrition);
  const [nprice, setNprice] = useState(base.nutritionPrice != null ? String(base.nutritionPrice) : '');
  const [note, setNote] = useState(base.note);
  const [loaded, setLoaded] = useState(!editing);

  const allGroups = useLiveQuery(async () =>
    (await db.groups.toArray()).filter((g) => !g.archived).sort((a, b) => a.name.localeCompare(b.name, 'he')),
  );

  // Editing: load current groups and personal schedule once.
  useEffect(() => {
    if (!editing) return;
    (async () => {
      const today = todayISO();
      const ms = (await db.memberships.where('memberId').equals(member!.id!).toArray()).filter(
        (x) => membershipOn(x, today) || x.from > today,
      );
      setGroups(new Map(ms.map((x) => [x.groupId, x.price != null ? String(x.price) : ''])));
      setSlots(await activeSlots({ memberId: member!.id! }));
      setLoaded(true);
    })();
  }, [editing, member]);

  const price = parseAmount(pprice);
  const size = Number(psize);
  const personalOk = !hasPersonal || (price >= 0 && !Number.isNaN(price) && (ptype !== 'punch' || size > 0));
  const valid = loaded && name.trim().length > 0 && personalOk && slotsValid(slots) && [...groups.values()].every((v) => v === '' || parseAmount(v) >= 0);

  function toggleGroup(id: number) {
    const next = new Map(groups);
    if (next.has(id)) next.delete(id);
    else next.set(id, '');
    setGroups(next);
  }

  async function save() {
    if (!valid) return;
    const m: Member = {
      ...base,
      name: name.trim(),
      phone: phone.trim(),
      startDate: startDate || todayISO(),
      nutrition: nutrition ? 1 : 0,
      nutritionPrice: nutrition && nprice.trim() !== '' ? parseAmount(nprice) : null,
      personal: hasPersonal ? { type: ptype, price, punchSize: ptype === 'punch' ? size : base.personal?.punchSize ?? 10 } : null,
      note: note.trim(),
    };
    const id = await saveMember({
      member: m,
      groups: new Map([...groups].map(([g, v]) => [g, v.trim() === '' ? null : parseAmount(v)])),
      slots: hasPersonal ? slots : [],
    });
    onClose();
    if (!editing) {
      ui.toast(`${m.name} נוסף/ה`, { label: 'לכרטיס', run: () => ui.open({ type: 'member', memberId: id }) });
    } else ui.toast('נשמר');
  }

  return (
    <Sheet
      title={editing ? 'עריכת מתאמן' : 'מתאמן חדש'}
      closing={closing}
      onClose={onClose}
      footer={<button className="btn btn-primary" disabled={!valid} onClick={save}>{editing ? 'שמירה' : 'הוספה'}</button>}
    >
      <label className="field">
        <span className="label">שם מלא</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" enterKeyHint="next" />
      </label>
      <div className="grid-2">
        <label className="field">
          <span className="label">טלפון</span>
          <input className="input ltr" style={{ display: 'block', textAlign: 'right' }} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="050-0000000" />
        </label>
        <label className="field">
          <span className="label">התחיל/ה להתאמן</span>
          <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
      </div>

      <span className="label">קבוצות</span>
      {allGroups && allGroups.length === 0 && <p className="hint" style={{ marginTop: 0 }}>עדיין אין קבוצות. אפשר ליצור בלשונית "מתאמנים".</p>}
      <div className="panel">
        {allGroups?.map((g) => {
          const on = groups.has(g.id!);
          return (
            <div key={g.id}>
              <button className="switch-row" style={{ width: '100%' }} onClick={() => toggleGroup(g.id!)} aria-pressed={on}>
                <span className="flex"><Dot color={g.color} />{g.name}<span className="muted num" style={{ fontSize: 14 }}>{fmtMoney(g.price)}</span></span>
                <span className="check" style={on ? { background: 'var(--ink)', borderColor: 'var(--ink)', color: '#fff' } : undefined}>
                  <CheckIcon size={18} weight="bold" />
                </span>
              </button>
              {on && (
                <div className="sub-row">
                  <div className="input-wrap">
                    <input
                      className="input"
                      inputMode="decimal"
                      value={groups.get(g.id!)}
                      onChange={(e) => setGroups(new Map(groups).set(g.id!, e.target.value))}
                      placeholder={`מחיר מיוחד (רגיל: ${fmtMoney(g.price)})`}
                      aria-label={`מחיר מיוחד ב${g.name}`}
                    />
                    <span className="suffix">₪ לחודש</span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="panel">
        <label className="switch-row">
          <span>
            <span style={{ display: 'block', fontWeight: 500 }}>אימון אישי</span>
            <span className="row-sub">לפי אימון, מנוי חודשי או כרטיסייה</span>
          </span>
          <input type="checkbox" className="switch" checked={hasPersonal} onChange={(e) => setHasPersonal(e.target.checked)} />
        </label>
        {hasPersonal && (
          <div className="sub-row">
            <div className="seg" style={{ marginBottom: 12 }}>
              {TYPES.map((t) => (
                <button key={t.id} aria-pressed={ptype === t.id} onClick={() => setPtype(t.id)}>{t.label}</button>
              ))}
            </div>
            <div className={ptype === 'punch' ? 'grid-2' : ''}>
              <label className="field" style={{ marginBottom: 12 }}>
                <span className="label">{TYPES.find((t) => t.id === ptype)!.priceLabel}</span>
                <div className="input-wrap">
                  <input className="input" inputMode="decimal" value={pprice} onChange={(e) => setPprice(e.target.value)} />
                  <span className="suffix">₪</span>
                </div>
              </label>
              {ptype === 'punch' && (
                <label className="field" style={{ marginBottom: 12 }}>
                  <span className="label">אימונים בכרטיסייה</span>
                  <input className="input" inputMode="numeric" value={psize} onChange={(e) => setPsize(e.target.value.replace(/\D/g, ''))} />
                </label>
              )}
            </div>
            <span className="label">זמנים קבועים (לא חובה)</span>
            <SlotEditor slots={slots} onChange={setSlots} />
            {ptype === 'punch' && !editing && <p className="hint">את הכרטיסייה עצמה רוכשים מכרטיס המתאמן אחרי השמירה.</p>}
          </div>
        )}
      </div>

      <div className="panel">
        <label className="switch-row">
          <span>
            <span style={{ display: 'block', fontWeight: 500 }}>תוכנית תזונה</span>
            <span className="row-sub">מתווסף לחיוב החודשי</span>
          </span>
          <input type="checkbox" className="switch" checked={nutrition} onChange={(e) => setNutrition(e.target.checked)} />
        </label>
        {nutrition && (
          <div className="sub-row">
            <div className="input-wrap">
              <input
                className="input"
                inputMode="decimal"
                value={nprice}
                onChange={(e) => setNprice(e.target.value)}
                placeholder={`מחיר רגיל: ${fmtMoney(settings?.nutritionPrice ?? 0)}`}
                aria-label="מחיר תוכנית תזונה"
              />
              <span className="suffix">₪ לחודש</span>
            </div>
          </div>
        )}
      </div>

      <label className="field">
        <span className="label">הערות</span>
        <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="פציעות, מטרות, כל דבר שחשוב לזכור" />
      </label>
    </Sheet>
  );
}
