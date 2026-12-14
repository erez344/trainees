import { useLiveQuery } from 'dexie-react-hooks';
import { ArchiveIcon, ArrowCounterClockwiseIcon, CalendarDotsIcon, PencilSimpleIcon, UserPlusIcon, UsersIcon } from '@phosphor-icons/react';
import { Avatar, PayChip, StatusChips, TimeRange } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { db } from '../db';
import { archiveGroup, leaveGroup, restoreGroup } from '../lib/actions';
import { allLedgers } from '../lib/billing';
import { currentMonth, daysBetween, relativeDayLabel, todayISO } from '../lib/dates';
import { fmtMoney, membersText } from '../lib/money';
import { activeSlots, bySchedule, membershipOn } from '../lib/schedule';
import { slotsText } from '../screens/Members';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; groupId: number }

export function GroupSheet({ closing, onClose, groupId }: Props) {
  const ui = useUI();

  const data = useLiveQuery(async () => {
    const g = await db.groups.get(groupId);
    if (!g) return { g: null };
    const today = todayISO();
    const [ms, slots, upcoming, ledgers] = await Promise.all([
      db.memberships.where('groupId').equals(groupId).toArray(),
      activeSlots({ groupId }),
      db.sessions.where('groupId').equals(groupId).filter((s) => s.date >= today && s.status !== 'deleted').toArray(),
      allLedgers(),
    ]);
    const current = ms.filter((x) => membershipOn(x, today) || x.from > today);
    const members = await db.members.bulkGet(current.map((x) => x.memberId));
    const rows = current
      .map((x, i) => ({ x, m: members[i]! }))
      .filter((r) => r.m)
      .sort((a, b) => a.m.name.localeCompare(b.m.name, 'he'));
    return { g, rows, slots, upcoming: upcoming.sort(bySchedule).slice(0, 4), ledgers };
  }, [groupId]);

  if (!data) return null;
  if (!data.g) return <Sheet title="הקבוצה לא נמצאה" closing={closing} onClose={onClose}><p className="muted">ייתכן שנמחקה.</p></Sheet>;
  const { g, rows } = data;
  const month = currentMonth();
  const today = todayISO();
  const active = rows!.filter((r) => r.m.status === 'active').length;

  async function remove(membershipId: number, from: string, name: string) {
    if (!confirm(`להוציא את ${name} מהקבוצה?\nההיסטוריה נשמרת.`)) return;
    await leaveGroup(membershipId, from);
    ui.toast(`${name} הוצא/ה מהקבוצה`);
  }

  async function archive() {
    if (!confirm(`לסגור את הקבוצה "${g!.name}"?\nהאימונים העתידיים יימחקו והמתאמנים ייצאו ממנה. ההיסטוריה נשמרת.`)) return;
    await archiveGroup(groupId);
    onClose();
    ui.toast('הקבוצה נסגרה');
  }

  return (
    <Sheet title={g.name} closing={closing} onClose={onClose}>
      <div className="card" style={{ ['--c' as string]: g.color, boxShadow: 'none', marginBottom: 14 }}>
        <div className="card-head">
          <span className="big-number num">{fmtMoney(g.price)}<span className="muted" style={{ fontSize: 15, fontWeight: 400 }}> לחודש</span></span>
        </div>
        <div className="card-meta">
          <span><UsersIcon size={16} />{membersText(active)}</span>
          <span className="num"><CalendarDotsIcon size={16} />{slotsText(data.slots!)}</span>
        </div>
        {g.archived === 1 && <span className="chip warn" style={{ marginTop: 8 }}>קבוצה סגורה</span>}
      </div>

      {g.archived === 0 && (
        <div className="btn-row" style={{ marginBottom: 18 }}>
          <button className="btn btn-dark" onClick={() => ui.open({ type: 'pickMembers', groupId })}>
            <UserPlusIcon size={20} />הוספת מתאמנים
          </button>
          <button className="btn btn-quiet" onClick={() => ui.open({ type: 'groupEdit', group: g })}>
            <PencilSimpleIcon size={20} />עריכה וזמנים
          </button>
        </div>
      )}

      {data.upcoming!.length > 0 && (
        <>
          <div className="section-head"><h3 className="section-title">האימונים הבאים</h3></div>
          <div className="list" style={{ marginBottom: 18 }}>
            {data.upcoming!.map((s) => (
              <button key={s.id} className={`row${s.status === 'canceled' ? ' canceled' : ''}`} style={{ minHeight: 52 }} onClick={() => ui.open({ type: 'session', sessionId: s.id! })}>
                <div className="row-main"><div className="row-title">{relativeDayLabel(s.date)}</div></div>
                <TimeRange start={s.start} end={s.end} />
                {s.status === 'canceled' ? <span className="chip">בוטל</span> : s.edited ? <span className="chip outline">שונה</span> : null}
              </button>
            ))}
          </div>
        </>
      )}

      <div className="section-head">
        <h3 className="section-title">מתאמנים בקבוצה <span className="count num">{rows!.length}</span></h3>
        {g.archived === 0 && <button className="link" onClick={() => ui.open({ type: 'memberEdit', groupId })}>+ מתאמן חדש</button>}
      </div>
      <div className="list" style={{ marginBottom: 18 }}>
        {rows!.length === 0 && <div className="list-empty">אין עדיין מתאמנים בקבוצה.</div>}
        {rows!.map(({ x, m }) => {
          const line = data.ledgers!.get(m.id!)?.months.find((l) => l.month === month);
          const days = m.lastSeen ? daysBetween(m.lastSeen, today) : null;
          return (
            <div key={x.id} className="row" role="button" tabIndex={0} onClick={() => ui.open({ type: 'member', memberId: m.id! })}>
              <Avatar name={m.name} size="sm" />
              <div className="row-main">
                <div className="row-title">{m.name}<StatusChips m={m} /></div>
                <div className="row-sub">
                  {days == null ? 'עדיין לא הגיע/ה' : days === 0 ? 'הגיע/ה היום' : `הגיע/ה לפני ${days} ימים`}
                  {x.price != null ? ` · ${fmtMoney(x.price)}` : ''}
                </div>
              </div>
              {line && line.total > 0 && <PayChip status={line.status} />}
              {g.archived === 0 && (
                <button
                  className="icon-btn"
                  style={{ width: 36, height: 36, fontSize: 20 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(x.id!, x.from, m.name);
                  }}
                  aria-label={`הוצאת ${m.name} מהקבוצה`}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
      </div>

      {g.archived === 0 ? (
        <button className="btn btn-danger btn-block" onClick={archive}><ArchiveIcon size={20} />סגירת הקבוצה</button>
      ) : (
        <button className="btn btn-quiet btn-block" onClick={() => restoreGroup(groupId)}><ArrowCounterClockwiseIcon size={20} />פתיחה מחדש</button>
      )}
    </Sheet>
  );
}
