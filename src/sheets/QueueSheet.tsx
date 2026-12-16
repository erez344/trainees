import { useEffect, useState } from 'react';
import { CheckCircleIcon, CoinsIcon, WhatsappLogoIcon } from '@phosphor-icons/react';
import { Avatar } from '../components/bits';
import { Sheet } from '../components/Sheet';
import { markNudged, markReminded } from '../lib/actions';
import { computeAlerts } from '../lib/alerts';
import { personalDates } from '../lib/billing';
import { monthName, currentMonth } from '../lib/dates';
import { debtMessage, hasPhone, nudgeMessage, openWhatsApp, payMessage, punchMessage } from '../lib/messages';
import { fmtMoney } from '../lib/money';
import { loadSettings } from '../lib/settings';
import { useUI, type QueueKind } from '../ui';

interface Props { closing: boolean; onClose: () => void; kind: QueueKind }

interface Item {
  memberId: number;
  name: string;
  phone: string;
  detail: string;
  amount?: number;
  text: string;
}

const TITLES: Record<QueueKind, string> = {
  pay: 'תזכורות תשלום',
  debt: 'חובות פתוחים',
  absent: 'הרבה זמן לא הגיעו',
  punch: 'כרטיסיות שנגמרות',
};

/**
 * Goes through a list of people one by one: each tap opens WhatsApp with the message ready,
 * and marks the person as handled. The list keeps its order while open, so nobody jumps around.
 */
export function QueueSheet({ closing, onClose, kind }: Props) {
  const ui = useUI();
  const [items, setItems] = useState<Item[] | null>(null);
  const [done, setDone] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      const a = await computeAlerts(s);
      let list: Item[] = [];
      if (kind === 'pay')
        list = await Promise.all(a.payDue.map(async ({ member: m, line, owed }) => ({
          memberId: m.id!, name: m.name, phone: m.phone, amount: owed,
          detail: line.unpaid.map((c) => c.label.split(' · ')[0]).join(' · '),
          text: payMessage(m, [line], s, await personalDates(m.id!, [line.month])),
        })));
      if (kind === 'debt')
        list = await Promise.all(a.debts.map(async ({ member: m, ledger, overdue, remindedAt }) => ({
          memberId: m.id!, name: m.name, phone: m.phone, amount: ledger.balance,
          detail: `${overdue.map((l) => monthName(l.month)).join(', ')}${remindedAt ? ' · כבר נשלחה תזכורת החודש' : ''}`,
          // A new month on top of an old debt: one request listing everything, item by item.
          text: ledger.open.some((l) => l.month === currentMonth())
            ? payMessage(m, ledger.open, s, await personalDates(m.id!, ledger.open.map((l) => l.month)))
            : debtMessage(m, ledger.balance, ledger.open, s),
        })));
      if (kind === 'absent')
        list = a.absent.map(({ member: m, days }) => ({
          memberId: m.id!, name: m.name, phone: m.phone,
          detail: m.lastSeen ? `לא הגיע/ה ${days} ימים` : `עוד לא הגיע/ה מאז שהצטרף/ה`,
          text: nudgeMessage(m, days, s),
        }));
      if (kind === 'punch')
        list = a.punch.map(({ member: m, left }) => ({
          memberId: m.id!, name: m.name, phone: m.phone,
          detail: left <= 0 ? 'הכרטיסייה נגמרה' : 'נשאר אימון אחד',
          text: punchMessage(m, left, s),
        }));
      setItems(list);
    })();
  }, [kind]);

  async function mark(id: number) {
    if (kind === 'absent') await markNudged(id);
    else await markReminded(id, kind === 'punch' ? 'punch' : kind === 'debt' ? 'debt' : 'pay', currentMonth());
    setDone((d) => new Set(d).add(id));
    setOpen(null);
  }

  async function send(it: Item) {
    openWhatsApp(it.phone, it.text);
    await mark(it.memberId);
  }

  const left = items ? items.filter((i) => !done.has(i.memberId)).length : 0;

  return (
    <Sheet title={TITLES[kind]} closing={closing} onClose={onClose}>
      {items && items.length > 0 && (
        <p className="hint" style={{ marginTop: 0, marginBottom: 12 }}>
          {left ? `נשארו ${left}. כל לחיצה פותחת וואטסאפ עם הודעה מוכנה — רק ללחוץ "שליחה" ולחזור לכאן.` : 'סיימת את כולם 👏'}
        </p>
      )}
      {items && items.length === 0 && <div className="list"><div className="list-empty">אין כרגע אף אחד ברשימה.</div></div>}
      <div className="list">
        {items?.map((it) => {
          const sent = done.has(it.memberId);
          return (
            <div key={it.memberId} style={sent ? { opacity: 0.55 } : undefined}>
              <div className="row" role="button" tabIndex={0} onClick={() => setOpen(open === it.memberId ? null : it.memberId)}>
                <Avatar name={it.name} size="sm" />
                <div className="row-main">
                  <div className="row-title">{it.name}</div>
                  <div className="row-sub">{it.detail}</div>
                </div>
                {it.amount != null && <span className="amount num">{fmtMoney(it.amount)}</span>}
                {sent ? (
                  <CheckCircleIcon size={28} weight="fill" style={{ color: 'var(--ok)' }} aria-label="טופל" />
                ) : (
                  <button
                    className="btn btn-wa btn-sm"
                    disabled={!hasPhone(it.phone)}
                    onClick={(e) => {
                      e.stopPropagation();
                      send(it);
                    }}
                    aria-label={`שליחה ל${it.name}`}
                  >
                    <WhatsappLogoIcon size={20} />
                  </button>
                )}
              </div>
              {open === it.memberId && (
                <div className="sub-row" style={{ paddingTop: 0 }}>
                  <pre className="msg-preview" style={{ fontFamily: 'inherit' }}>{it.text}</pre>
                  {!hasPhone(it.phone) && <p className="hint" style={{ color: 'var(--bad)', marginTop: -4 }}>אין מספר טלפון — אפשר להוסיף בכרטיס המתאמן.</p>}
                  <div className="btn-row" style={{ marginTop: 0 }}>
                    {(kind === 'pay' || kind === 'debt') && (
                      <button className="btn btn-soft btn-sm" onClick={() => ui.open({ type: 'payment', memberId: it.memberId })}>
                        <CoinsIcon size={18} />סימון תשלום
                      </button>
                    )}
                    <button className="btn btn-quiet btn-sm" onClick={() => ui.open({ type: 'member', memberId: it.memberId })}>לכרטיס</button>
                    {!sent && <button className="btn btn-quiet btn-sm" onClick={() => mark(it.memberId)}>טופל בלי הודעה</button>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
