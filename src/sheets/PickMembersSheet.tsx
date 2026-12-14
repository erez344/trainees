import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Avatar } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { db } from '../db';
import { addToGroup } from '../lib/actions';
import { todayISO } from '../lib/dates';
import { membersText } from '../lib/money';
import { membershipOn } from '../lib/schedule';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; groupId: number }

/** Add existing members to a group (many at once). */
export function PickMembersSheet({ closing, onClose, groupId }: Props) {
  const ui = useUI();
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');

  const data = useLiveQuery(async () => {
    const today = todayISO();
    const inGroup = new Set(
      (await db.memberships.where('groupId').equals(groupId).toArray()).filter((x) => membershipOn(x, today) || x.from > today).map((x) => x.memberId),
    );
    const members = (await db.members.toArray()).filter((m) => m.status !== 'left' && !inGroup.has(m.id!));
    return { members: members.sort((a, b) => a.name.localeCompare(b.name, 'he')), group: await db.groups.get(groupId) };
  }, [groupId]);

  const q = query.trim();
  const list = (data?.members ?? []).filter((m) => !q || m.name.includes(q) || m.phone.includes(q));

  function toggle(id: number) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  async function save() {
    await addToGroup([...picked], groupId);
    onClose();
    ui.toast(`${membersText(picked.size)} נוספו ל${data?.group?.name ?? 'קבוצה'}`);
  }

  return (
    <Sheet
      title={`הוספה ל${data?.group?.name ?? 'קבוצה'}`}
      closing={closing}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-quiet" onClick={() => ui.open({ type: 'memberEdit', groupId })}>מתאמן חדש</button>
          <button className="btn btn-primary" disabled={!picked.size} onClick={save}>
            {picked.size ? `הוספת ${membersText(picked.size)}` : 'בחירת מתאמנים'}
          </button>
        </>
      }
    >
      <label className="search" style={{ marginTop: 0 }}>
        <MagnifyingGlassIcon size={20} className="muted" />
        <input type="search" placeholder="חיפוש" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש" />
      </label>
      <div className="list">
        {list.length === 0 && <div className="list-empty">{data?.members.length ? 'אין תוצאות.' : 'כל המתאמנים כבר בקבוצה. אפשר להוסיף מתאמן חדש.'}</div>}
        {list.map((m) => (
          <button key={m.id} className="att-row" role="checkbox" aria-checked={picked.has(m.id!)} onClick={() => toggle(m.id!)}>
            <Avatar name={m.name} size="sm" />
            <span className="row-main"><span className="row-title">{m.name}</span></span>
            <span className="check"><CheckIcon size={18} weight="bold" /></span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
