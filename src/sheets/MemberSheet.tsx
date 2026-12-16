import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CaretLeftIcon,
  ListChecksIcon,
  ArrowCounterClockwiseIcon,
  CoinsIcon,
  ForkKnifeIcon,
  PencilSimpleIcon,
  PhoneIcon,
  PlusIcon,
  SignOutIcon,
  SnowflakeIcon,
  TicketIcon,
  TrashIcon,
  WhatsappLogoIcon,
} from '@phosphor-icons/react';
import { Avatar, Dot, PayChip, StatusChips } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { db } from '../db';
import { deleteMember, freezeMember, memberBack, memberLeft, unfreezeMember } from '../lib/actions';
import { punchLeft } from '../lib/alerts';
import { coverage, isPaid, memberLedger } from '../lib/billing';
import { shortDate, currentMonth, daysBetween, durationSince, fullDate, monthLabel, monthName, relativeDayLabel, todayISO } from '../lib/dates';
import { hasPhone, openWhatsApp } from '../lib/messages';
import { countText, fmtMoney } from '../lib/money';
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
  const [showAllMonths, setShowAllMonths] = useState(false);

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
  const months = showAllMonths ? ledger.months : ledger.months.slice(0, 4);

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
      : `לפני ${daysBetween(m.lastSeen, today)} ימים · ${fullDate(m.lastSeen)}`
    : 'עדיין לא נרשמה נוכחות';

  return (
    <Sheet title={m.name} closing={closing} onClose={onClose}>
      <div className="profile">
        <Avatar name={m.name} size="lg" />
        <div className="grow">
          <div className="row-sub">
            מתאמן/ת כבר {durationSince(m.startDate)} · מאז {fullDate(m.startDate)}
          </div>
          <div className="flex" style={{ flexWrap: 'wrap', marginTop: 4, gap: 6 }}>
            <StatusChips m={m} />
            {m.status === 'frozen' && m.frozenUntil && <span className="chip outline">עד {fullDate(m.frozenUntil)}</span>}
            {!!m.nutrition && <span className="chip accent"><ForkKnifeIcon size={13} weight="fill" />תזונה</span>}
            {m.phone && <span className="row-sub ltr num">{m.phone}</span>}
          </div>
        </div>
      </div>

      <div className="quick">
        <button className="btn btn-wa" disabled={!hasPhone(m.phone)} onClick={() => openWhatsApp(m.phone)}>
          <WhatsappLogoIcon size={22} />וואטסאפ
        </button>
        <a className="btn btn-quiet" href={hasPhone(m.phone) ? `tel:${m.phone.replace(/[^\d+]/g, '')}` : undefined} aria-disabled={!hasPhone(m.phone)}>
          <PhoneIcon size={22} />שיחה
        </a>
        <button className="btn btn-soft" onClick={() => ui.open({ type: 'payment', memberId })}>
          <CoinsIcon size={22} />תשלום
        </button>
      </div>

      {/* ------------------------------------------------ balance */}
      <div className="panel panel-pad">
        <div className="flex" style={{ justifyContent: 'space-between' }}>
          <div>
            <div className="row-sub">{ledger.balance > 0 ? 'נשאר לתשלום' : 'מצב תשלומים'}</div>
            <div className="big-number num" style={{ color: ledger.balance > 0 ? 'var(--bad)' : undefined }}>
              {ledger.balance <= 0 ? 'הכול שולם' : fmtMoney(ledger.balance)}
            </div>
          </div>
          {ledger.open.length > 0 && (
            <span className="row-sub" style={{ textAlign: 'end' }}>
              {ledger.open.map((l) => monthLabel(l.month)).join(', ')}
            </span>
          )}
        </div>
        {data.ahead.length > 0 && (
          <div className="row-sub" style={{ marginTop: 6, color: 'var(--ok)' }}>
            שולם מראש:{' '}
            {data.ahead.map((x) => (x.paid >= x.total - 0.001 ? `${monthName(x.month)} ✓` : `${monthName(x.month)} (${fmtMoney(x.paid)} מתוך ${fmtMoney(x.total)})`)).join(' · ')}
          </div>
        )}
      </div>

      {/* ------------------------------------------------ plan */}
      <div className="section-head"><h3 className="section-title">מה כלול</h3>
        <button className="link" onClick={() => ui.open({ type: 'memberEdit', member: m })}>עריכה</button>
      </div>
      <div className="list" style={{ marginBottom: 16 }}>
        {data.groups.map(({ x, g }) => (
          <button key={x.id} className="row" onClick={() => ui.open({ type: 'group', groupId: g.id! })}>
            <Dot color={g.color} />
            <div className="row-main">
              <div className="row-title">{g.name}</div>
              <div className="row-sub">{x.from > today ? `מצטרף/ת ב־${fullDate(x.from)}` : `בקבוצה מאז ${fullDate(x.from)}`}</div>
            </div>
            <span className="amount num">{fmtMoney(x.price ?? g.price)}{x.price != null && <span className="chip outline" style={{ marginInlineStart: 6 }}>מחיר מיוחד</span>}</span>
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
              </div>
              {data.next && <div className="row-sub">הבא: {relativeDayLabel(data.next.date)} {data.next.start}</div>}
            </div>
            <button className="btn btn-quiet btn-sm" onClick={() => ui.open({ type: 'sessionEdit', memberId })}>
              <PlusIcon size={16} />אימון
            </button>
          </div>
        )}
        {!!m.nutrition && (
          <div className="row">
            <ForkKnifeIcon size={18} className="muted" />
            <div className="row-main"><div className="row-title">תוכנית תזונה</div></div>
            <span className="amount num">{fmtMoney(nutritionPrice)}</span>
          </div>
        )}
        {!data.groups.length && !m.personal && !m.nutrition && <div className="list-empty">לא משויך/ת לקבוצה או לאימון אישי.</div>}
      </div>

      {data.punch && (
        <div className="panel panel-pad flex" style={{ justifyContent: 'space-between' }}>
          <div>
            <div className="row-sub">נשארו בכרטיסייה</div>
            <div className="big-number num" style={{ color: data.punch.left <= 1 ? 'var(--bad)' : undefined }}>
              {data.punch.left <= 0 ? (data.punch.left < 0 ? `חריגה של ${-data.punch.left}` : 'נגמרה') : data.punch.left}
            </div>
            <div className="row-sub">{data.punch.cards.length === 1 ? 'כרטיסייה אחת עד היום' : data.punch.cards.length ? `${data.punch.cards.length} כרטיסיות עד היום` : 'עדיין לא נרכשה כרטיסייה'}</div>
          </div>
          <button className="btn btn-dark btn-sm" onClick={() => ui.open({ type: 'punch', memberId })}>
            <TicketIcon size={18} />כרטיסייה חדשה
          </button>
        </div>
      )}

      {/* ------------------------------------------------ attendance */}
      <div className="section-head"><h3 className="section-title">נוכחות</h3></div>
      <div className="panel">
        <div className="kv"><span>הגיע/ה לאחרונה</span><span>{seenText}</span></div>
        <div className="kv">
          <span>אימונים החודש</span>
          <span className="num">
            {data.month.held === 0 ? 'עדיין לא היו' : `הגיע/ה ל־${data.month.came} מתוך ${data.month.held}`}
          </span>
        </div>
        <div className="kv">
          <span>אחוז הגעה החודש</span>
          <span className="num">
            {data.month.rate == null ? '—' : <span className="ltr" style={{ color: data.month.rate < 50 ? 'var(--bad)' : undefined }}>{data.month.rate}%</span>}
          </span>
        </div>
        {(data.month.unmarked > 0 || data.month.extra > 0) && (
          <div className="sub-row" style={{ paddingTop: 0 }}>
            <p className="hint" style={{ margin: 0 }}>
              {[
                data.month.unmarked > 0 ? `${data.month.unmarked === 1 ? 'באימון אחד' : `ב־${data.month.unmarked} אימונים`} עוד לא סומנה נוכחות (לא נכנס לאחוז)` : '',
                data.month.extra > 0 ? `הגיע/ה גם ל־${countText(data.month.extra)} נוספים (השלמה)` : '',
              ].filter(Boolean).join(' · ')}
            </p>
          </div>
        )}
        <button className="row" style={{ minHeight: 48 }} onClick={() => ui.open({ type: 'attendance', memberId })}>
          <ListChecksIcon size={20} className="muted" />
          <div className="row-main"><div className="row-title">פירוט נוכחות מלא</div></div>
          <CaretLeftIcon size={18} className="muted" />
        </button>
      </div>

      {/* ------------------------------------------------ money history */}
      <div className="section-head">
        <h3 className="section-title">תשלומים לפי חודש</h3>
        <button className="link" onClick={() => ui.open({ type: 'payHistory', memberId })}>פירוט מלא ושליחה</button>
      </div>
      <div className="list" style={{ marginBottom: 8 }}>
        {months.length === 0 && <div className="list-empty">עדיין אין חיובים.</div>}
        {months.map((l) => (
          <div key={l.month}>
            <button className="row" style={{ minHeight: 48, background: 'var(--bg)' }} onClick={() => ui.open({ type: 'payment', memberId })}>
              <div className="row-main"><div className="row-title">{monthLabel(l.month)}</div></div>
              <span className="amount num">{fmtMoney(l.total)}</span>
              <PayChip status={l.status} />
            </button>
            {l.charges.map((c) => (
              <button key={c.key} className="row" style={{ minHeight: 48 }} onClick={() => ui.open({ type: 'charge', memberId, charge: c })}>
                <div className="row-main"><div className="row-sub" style={{ color: 'var(--ink)' }}>{c.label}{c.locked && c.kind !== 'manual' && c.kind !== 'punch' ? ' · נערך' : ''}</div></div>
                <span className="num row-sub" style={{ color: 'var(--ink)', textDecoration: c.amount === 0 ? 'line-through' : undefined }}>{fmtMoney(c.amount)}</span>
                {c.amount > 0 && <span className={`chip ${isPaid(c) ? 'ok' : c.part ? 'warn' : 'bad'}`}>{isPaid(c) ? (c.paidAt ? `שולם ${shortDate(c.paidAt)}` : 'שולם') : c.part ? 'חלקי' : 'לא שולם'}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
      {ledger.months.length > 4 && (
        <button className="link" style={{ marginBottom: 8 }} onClick={() => setShowAllMonths(!showAllMonths)}>
          {showAllMonths ? 'פחות' : `כל ${ledger.months.length} החודשים`}
        </button>
      )}

      <div style={{ height: 12 }} />

      {data.pastGroups.length > 0 && (
        <p className="hint" style={{ marginBottom: 16 }}>
          היה/הייתה בעבר: {data.pastGroups.map(({ x, g }) => `${g?.name ?? 'קבוצה שנמחקה'} (${fullDate(x.from)}–${fullDate(x.until!)})`).join(', ')}
        </p>
      )}
      {m.note && <div className="note-box" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{m.note}</div>}

      <div className="btn-row">
        <button className="btn btn-quiet" onClick={() => ui.open({ type: 'memberEdit', member: m })}><PencilSimpleIcon size={20} />עריכה</button>
        {m.status === 'active' && <button className="btn btn-quiet" onClick={freeze}><SnowflakeIcon size={20} />הקפאה</button>}
        {m.status === 'frozen' && <button className="btn btn-quiet" onClick={() => unfreezeMember(memberId)}><ArrowCounterClockwiseIcon size={20} />ביטול הקפאה</button>}
      </div>
      <div className="btn-row">
        {m.status !== 'left' ? (
          <button className="btn btn-quiet" onClick={leave}><SignOutIcon size={20} />הפסיק/ה להתאמן</button>
        ) : (
          <button className="btn btn-quiet" onClick={() => memberBack(memberId)}><ArrowCounterClockwiseIcon size={20} />חזר/ה להתאמן</button>
        )}
        <button className="btn btn-danger" onClick={remove}><TrashIcon size={20} />מחיקה</button>
      </div>
    </Sheet>
  );
}
