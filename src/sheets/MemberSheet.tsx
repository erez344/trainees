import { useLiveQuery } from 'dexie-react-hooks';
import { CaretLeftIcon, ForkKnifeIcon, PhoneIcon, WhatsappLogoIcon } from '@phosphor-icons/react';
import { Avatar, Dot, StatusChips } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { db } from '../db';
import { deleteMember, freezeMember, memberBack, memberLeft, unfreezeMember } from '../lib/actions';
import { punchLeft } from '../lib/alerts';
import { coverage, memberLedger } from '../lib/billing';
import { currentMonth, daysBetween, durationSince, fullDate, monthName, relativeDayLabel, todayISO } from '../lib/dates';
import { hasPhone, openWhatsApp } from '../lib/messages';
import { fmtMoney } from '../lib/money';
import { activeSlots, membershipOn } from '../lib/schedule';
import { attendanceRate, memberAttendance } from '../lib/attendance';
import { useSettings } from '../lib/settings';
import { planText, slotsText } from '../screens/Members';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId: number }

/** Everything about one person: plan, money, attendance, history. */
export function MemberSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const settings = useSettings();

  const data = useLiveQuery(async () => {
    const m = await db.members.get(memberId);
    if (!m) return { m: null };
    const today = todayISO();
    const [ms, groups, ledger, monthLines, slots, cards, next, cover] = await Promise.all([
      db.memberships.where('memberId').equals(memberId).toArray(),
      db.groups.toArray(),
      memberLedger(memberId),
      memberAttendance(memberId, `${currentMonth()}-01`, today),
      activeSlots({ memberId }),
      db.punchCards.where('memberId').equals(memberId).toArray(),
      db.sessions.where('memberId').equals(memberId).filter((s) => s.kind === 'personal' && s.status === 'ok' && s.date >= today).toArray(),
      (m.credit ?? 0) > 0 ? coverage(memberId) : Promise.resolve([]),
    ]);
    const gById = new Map(groups.map((g) => [g.id!, g]));
    next.sort((a, b) => (a.date === b.date ? a.start.localeCompare(b.start) : a.date.localeCompare(b.date)));
    return {
      m,
      groups: ms
        .filter((x) => membershipOn(x, today) || x.from > today)
        .map((x) => ({ x, g: gById.get(x.groupId)! }))
        .filter((r) => r.g),
      pastGroups: ms.filter((x) => x.until && x.until < today).map((x) => ({ x, g: gById.get(x.groupId) })),
      ledger,
      ahead: cover.filter((x) => x.future && x.paid > 0),
      month: attendanceRate(monthLines),
      slots,
      punch: m.personal?.type === 'punch' ? { left: await punchLeft(memberId), cards } : null,
      next: next[0],
    };
  }, [memberId]);

  if (!data || !settings) return null;
  if (!data.m) return <Sheet title="המתאמן לא נמצא" closing={closing} onClose={onClose}><p className="muted">ייתכן שנמחק.</p></Sheet>;
  const { m, ledger } = data;
  const today = todayISO();
  const nutritionPrice = m.nutritionPrice ?? settings.nutritionPrice;

  async function freeze() {
    if (!confirm(`להקפיא את המנוי של ${m!.name}?\nמהחודש הבא לא יצאו חיובים, תזכורות והתראות היעדרות, עד שמבטלים את ההקפאה.`)) return;
    await freezeMember(memberId, null);
    ui.toast('המנוי הוקפא');
  }

  async function leave() {
    if (!confirm(`לסמן ש${m!.name} הפסיק/ה להתאמן?\nההיסטוריה נשמרת, והוא/היא יוצא/ת מהקבוצות.`)) return;
    await memberLeft(memberId);
    ui.toast('סומן/ה כעזב/ה');
  }

  async function remove() {
    if (!confirm(`למחוק את ${m!.name} לגמרי?\nכל ההיסטוריה (נוכחות ותשלומים) תימחק. אי אפשר לבטל.`)) return;
    await deleteMember(memberId);
    onClose();
    ui.toast('נמחק/ה');
  }

  const seenText = m.lastSeen
    ? m.lastSeen === today
      ? 'היום'
      : `לפני ${daysBetween(m.lastSeen, today)} ימים`
    : 'עוד לא נרשמה';

  const att = data.month;
  const attText = att.held === 0 ? 'עוד לא היו החודש' : `${att.came} מתוך ${att.held}${att.rate != null ? ` · ${att.rate}%` : ''}`;
  const since = `מאז ${fullDate(m.startDate)} (${durationSince(m.startDate)})`;
  const payStatus =
    ledger.balance > 0
      ? ledger.open.map((l) => monthName(l.month)).join(', ')
      : data.ahead.length
        ? `שולם מראש: ${data.ahead.map((x) => (x.paid >= x.total - 0.001 ? monthName(x.month) : `${monthName(x.month)} חלקית`)).join(', ')}`
        : 'אין חוב פתוח';

  return (
    <Sheet
      title={m.name}
      closing={closing}
      onClose={onClose}
      menu={[
        { label: 'עריכת פרטים', onClick: () => ui.open({ type: 'memberEdit', member: m }) },
        { label: 'אימון אישי נוסף', onClick: () => ui.open({ type: 'sessionEdit', memberId }), hidden: !m.personal },
        { label: 'הקפאת מנוי', onClick: freeze, hidden: m.status !== 'active' },
        { label: 'ביטול הקפאה', onClick: () => unfreezeMember(memberId), hidden: m.status !== 'frozen' },
        { label: 'הפסיק/ה להתאמן', onClick: leave, hidden: m.status === 'left' },
        { label: 'חזר/ה להתאמן', onClick: () => memberBack(memberId), hidden: m.status !== 'left' },
        { label: 'מחיקה', onClick: remove, danger: true },
      ]}
    >
      <div className="profile">
        <Avatar name={m.name} size="lg" />
        <div className="grow">
          <div className="flex" style={{ flexWrap: 'wrap', gap: 6 }}>
            <StatusChips m={m} />
            {m.status === 'frozen' && m.frozenUntil && <span className="chip">עד {fullDate(m.frozenUntil)}</span>}
          </div>
          <div className="row-sub">{since}</div>
        </div>
        <div className="contact">
          <button className="wa" disabled={!hasPhone(m.phone)} onClick={() => openWhatsApp(m.phone)} aria-label="וואטסאפ">
            <WhatsappLogoIcon size={22} />
          </button>
          <a href={hasPhone(m.phone) ? `tel:${m.phone.replace(/[^\d+]/g, '')}` : undefined} aria-disabled={!hasPhone(m.phone)} aria-label="שיחה">
            <PhoneIcon size={20} />
          </a>
        </div>
      </div>

      <div className="list" style={{ marginBottom: 22 }}>
        <button className="row" onClick={() => ui.open({ type: 'payment', memberId })}>
          <div className="row-main">
            <div className="row-title">תשלום</div>
            <div className="row-sub">{payStatus}</div>
          </div>
          <span className="amount num" style={{ color: ledger.balance > 0 ? 'var(--bad)' : 'var(--ok)' }}>
            {ledger.balance > 0 ? fmtMoney(ledger.balance) : 'הכול שולם'}
          </span>
          <CaretLeftIcon size={16} className="muted" aria-hidden="true" />
        </button>
        <button className="row" onClick={() => ui.open({ type: 'attendance', memberId })}>
          <div className="row-main">
            <div className="row-title">נוכחות</div>
            <div className="row-sub">לאחרונה: {seenText}</div>
          </div>
          <span className="num" style={{ color: att.rate != null && att.rate < 50 ? 'var(--bad)' : undefined }}>{attText}</span>
          <CaretLeftIcon size={16} className="muted" aria-hidden="true" />
        </button>
        {data.punch && (
          <button className="row" onClick={() => ui.open({ type: 'punch', memberId })}>
            <div className="row-main">
              <div className="row-title">כרטיסייה</div>
              <div className="row-sub">{data.punch.cards.length ? 'לחיצה לכרטיסייה חדשה' : 'עדיין לא נרכשה כרטיסייה'}</div>
            </div>
            <span className="num" style={{ color: data.punch.left <= 1 ? 'var(--bad)' : undefined }}>
              {data.punch.left <= 0 ? (data.punch.left < 0 ? `חריגה של ${-data.punch.left}` : 'נגמרה') : `נשארו ${data.punch.left}`}
            </span>
            <CaretLeftIcon size={16} className="muted" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="section-head"><h3 className="section-title">מה כלול</h3></div>
      <div className="list" style={{ marginBottom: 16 }}>
        {data.groups.map(({ x, g }) => (
          <button key={x.id} className="row" onClick={() => ui.open({ type: 'group', groupId: g.id! })}>
            <Dot color={g.color} />
            <div className="row-main">
              <div className="row-title">{g.name}</div>
              {x.from > today && <div className="row-sub">מצטרף/ת ב־{fullDate(x.from)}</div>}
            </div>
            <span className="num muted">{fmtMoney(x.price ?? g.price)}{x.price != null ? ' · מחיר מיוחד' : ''}</span>
          </button>
        ))}
        {m.personal && (
          <div className="row">
            <Dot color="#1e2220" />
            <div className="row-main">
              <div className="row-title">אימון אישי</div>
              <div className="row-sub">
                {planText(m)}
                {data.slots.length ? ` · ${slotsText(data.slots)}` : ''}
                {data.next ? ` · הבא: ${relativeDayLabel(data.next.date)} ${data.next.start}` : ''}
              </div>
            </div>
          </div>
        )}
        {!!m.nutrition && (
          <div className="row">
            <ForkKnifeIcon size={18} className="muted" />
            <div className="row-main"><div className="row-title">תוכנית תזונה</div></div>
            <span className="num muted">{fmtMoney(nutritionPrice)}</span>
          </div>
        )}
        {!data.groups.length && !m.personal && !m.nutrition && <div className="list-empty">לא משויך/ת לקבוצה או לאימון אישי.</div>}
      </div>

      {data.pastGroups.length > 0 && (
        <p className="hint" style={{ marginBottom: 16 }}>
          היה/הייתה בעבר: {data.pastGroups.map(({ x, g }) => `${g?.name ?? 'קבוצה שנמחקה'} (${fullDate(x.from)}–${fullDate(x.until!)})`).join(', ')}
        </p>
      )}
      {m.note && <div className="note-box" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{m.note}</div>}
    </Sheet>
  );
}
