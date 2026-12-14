import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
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
import { db, type Payment } from '../db';
import { deleteMember, deletePayment, freezeMember, memberBack, memberLeft, unfreezeMember } from '../lib/actions';
import { punchLeft } from '../lib/alerts';
import { memberLedger } from '../lib/billing';
import { addDays, currentMonth, daysBetween, durationSince, fullDate, monthLabel, relativeDayLabel, todayISO } from '../lib/dates';
import { hasPhone, openWhatsApp } from '../lib/messages';
import { countText, fmtMoney } from '../lib/money';
import { activeSlots, membershipOn } from '../lib/schedule';
import { useSettings } from '../lib/settings';
import { METHOD_LABEL } from '../screens/Payments';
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
    const [ms, groups, ledger, payments, att, slots, cards, next] = await Promise.all([
      db.memberships.where('memberId').equals(memberId).toArray(),
      db.groups.toArray(),
      memberLedger(memberId),
      db.payments.where('memberId').equals(memberId).toArray(),
      db.attendance.where('[memberId+date]').between([memberId, ''], [memberId, '￿']).toArray(),
      activeSlots({ memberId }),
      db.punchCards.where('memberId').equals(memberId).toArray(),
      db.sessions.where('memberId').equals(memberId).filter((s) => s.kind === 'personal' && s.status === 'ok' && s.date >= today).toArray(),
    ]);
    const gById = new Map(groups.map((g) => [g.id!, g]));
    const monthAtt = att.filter((a) => a.date.startsWith(currentMonth()));
    const last30 = att.filter((a) => a.date >= addDays(today, -30));
    next.sort((a, b) => (a.date === b.date ? a.start.localeCompare(b.start) : a.date.localeCompare(b.date)));
    return {
      m,
      groups: ms
        .filter((x) => membershipOn(x, today) || x.from > today)
        .map((x) => ({ x, g: gById.get(x.groupId)! }))
        .filter((r) => r.g),
      pastGroups: ms.filter((x) => x.until && x.until < today).map((x) => ({ x, g: gById.get(x.groupId) })),
      ledger,
      payments: payments.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt),
      recent: att.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 24).reverse(),
      monthPresent: monthAtt.filter((a) => a.present).length,
      rate: last30.length ? Math.round((last30.filter((a) => a.present).length / last30.length) * 100) : null,
      totalPresent: att.filter((a) => a.present).length,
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

  async function removePayment(p: Payment) {
    if (!confirm(`למחוק תשלום של ${fmtMoney(p.amount)} מ־${fullDate(p.date)}?`)) return;
    const undo = await deletePayment(p);
    ui.toast('התשלום נמחק', { label: 'ביטול', run: undo });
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
        <button className="btn btn-soft" onClick={() => ui.open({ type: 'payment', memberId, amount: Math.max(0, ledger.balance) })}>
          <CoinsIcon size={22} />תשלום
        </button>
      </div>

      {/* ------------------------------------------------ balance */}
      <div className="panel panel-pad">
        <div className="flex" style={{ justifyContent: 'space-between' }}>
          <div>
            <div className="row-sub">{ledger.balance > 0 ? 'יתרה לתשלום' : ledger.balance < 0 ? 'זכות (שולם מראש)' : 'מצב תשלומים'}</div>
            <div className="big-number num" style={{ color: ledger.balance > 0 ? 'var(--bad)' : undefined }}>
              {ledger.balance === 0 ? 'הכול שולם' : fmtMoney(Math.abs(ledger.balance))}
            </div>
          </div>
          {ledger.open.length > 0 && (
            <span className="row-sub" style={{ textAlign: 'end' }}>
              {ledger.open.map((l) => monthLabel(l.month)).join(', ')}
            </span>
          )}
        </div>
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
        <div className="kv"><span>החודש</span><span className="num">{countText(data.monthPresent)}</span></div>
        <div className="kv"><span>30 הימים האחרונים</span><span className="num">{data.rate == null ? '—' : <><span className="ltr">{data.rate}%</span> הגעה</>}</span></div>
        <div className="kv"><span>סה״כ מאז שהתחיל/ה</span><span className="num">{countText(data.totalPresent)}</span></div>
        {data.recent.length > 0 && (
          <div className="sub-row" style={{ paddingTop: 10 }}>
            <div className="history" aria-label="אימונים אחרונים: ירוק הגיע, אדום לא הגיע">
              {data.recent.map((a) => <i key={a.key} className={a.present ? 'p' : 'a'} title={`${fullDate(a.date)} · ${a.present ? 'הגיע/ה' : 'לא הגיע/ה'}`} />)}
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------ money history */}
      <div className="section-head">
        <h3 className="section-title">חיובים לפי חודש</h3>
        <button className="link" onClick={() => ui.open({ type: 'charge', memberId })}>+ חיוב</button>
      </div>
      <div className="list" style={{ marginBottom: 8 }}>
        {months.length === 0 && <div className="list-empty">עדיין אין חיובים.</div>}
        {months.map((l) => (
          <div key={l.month}>
            <div className="row" style={{ minHeight: 48, background: 'var(--bg)' }}>
              <div className="row-main"><div className="row-title">{monthLabel(l.month)}</div></div>
              <span className="amount num">{fmtMoney(l.total)}</span>
              <PayChip status={l.status} />
            </div>
            {l.charges.map((c) => (
              <button key={c.key} className="row" style={{ minHeight: 48 }} onClick={() => ui.open({ type: 'charge', memberId, charge: c })}>
                <div className="row-main"><div className="row-sub" style={{ color: 'var(--ink)' }}>{c.label}{c.locked && c.kind !== 'manual' && c.kind !== 'punch' ? ' · נערך' : ''}</div></div>
                <span className="num row-sub" style={{ color: 'var(--ink)', textDecoration: c.amount === 0 ? 'line-through' : undefined }}>{fmtMoney(c.amount)}</span>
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

      <div className="section-head" style={{ marginTop: 12 }}>
        <h3 className="section-title">תשלומים <span className="count num">{fmtMoney(ledger.paid)}</span></h3>
      </div>
      <div className="list" style={{ marginBottom: 20 }}>
        {data.payments.length === 0 && <div className="list-empty">עדיין לא נרשמו תשלומים.</div>}
        {data.payments.map((p) => (
          <div key={p.id} className="row">
            <div className="time-col">{fullDate(p.date)}</div>
            <div className="row-main">
              <div className="row-title">{fmtMoney(p.amount)}</div>
              <div className="row-sub">{METHOD_LABEL[p.method]}{p.note ? ` · ${p.note}` : ''}</div>
            </div>
            <button className="icon-btn" onClick={() => removePayment(p)} aria-label="מחיקת תשלום"><TrashIcon size={18} /></button>
          </div>
        ))}
      </div>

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
