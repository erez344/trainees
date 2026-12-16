import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CaretLeftIcon, CheckIcon, CoinsIcon, ListChecksIcon, PencilSimpleIcon, WhatsappLogoIcon } from '@phosphor-icons/react';
import { Sheet } from '../components/Sheet';
import { PayChip } from '../components/bits';
import { db, type Charge, type PayMethod } from '../db';
import { markReminded, receivePayment, setPaid } from '../lib/actions';
import { coverText, coverage, due, isOverdue, isPaid, memberLedger, spread, type MonthCover } from '../lib/billing';
import { currentMonth, fullDate, monthLabel, monthName, todayISO } from '../lib/dates';
import { fmtMoney, parseAmount } from '../lib/money';
import { hasPhone, openWhatsApp, payMessage } from '../lib/messages';
import { loadSettings } from '../lib/settings';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId?: number }

export const METHOD_LABEL: Record<PayMethod, string> = { cash: 'מזומן', bit: 'ביט / פייבוקס', transfer: 'העברה', card: 'אשראי', other: 'אחר' };
const METHODS: PayMethod[] = ['cash', 'bit', 'transfer', 'card', 'other'];

/** How an item stands: "שולם ב־16.12.26", "שולם 250 · נשאר 70" or "לא שולם". */
export function itemStatus(c: Charge): string {
  if (isPaid(c)) return c.paidAt ? `שולם ב־${fullDate(c.paidAt)}` : 'שולם';
  if (c.part) return `שולם ${fmtMoney(c.part)} · נשאר ${fmtMoney(due(c))}`;
  return 'לא שולם';
}

/** "דצמבר · ינואר (30 ₪)" — which months a payment went to. */
function spreadNote(months: (MonthCover & { added: number })[], leftover: number): string {
  const parts = months
    .filter((x) => x.added > 0)
    .map((x) => (x.paid >= x.total - 0.001 ? monthName(x.month) : `${monthName(x.month)} (${fmtMoney(x.added)})`));
  if (leftover > 0) parts.push(`${fmtMoney(leftover)} לחודשים הבאים`);
  return parts.join(' · ');
}

/**
 * Payment, the simple way: "he paid X" — and the money goes to the months in order: what's open
 * first, then the coming months. Paid 350 on a 320 month → December paid, January already has 30.
 * Each item can also be ticked as paid on its own.
 */
export function PaymentSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const [mid, setMid] = useState<number | ''>(memberId ?? '');
  const [receiving, setReceiving] = useState(false);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [method, setMethod] = useState<PayMethod>('cash');
  const month = currentMonth();

  const members = useLiveQuery(
    async () => (memberId == null ? (await db.members.toArray()).filter((m) => m.status !== 'left').sort((a, b) => a.name.localeCompare(b.name, 'he')) : []),
    [memberId],
  );
  const data = useLiveQuery(async () => {
    if (mid === '') return null;
    const [member, ledger, cover] = await Promise.all([db.members.get(mid), memberLedger(mid), coverage(mid)]);
    return { member, ledger, cover };
  }, [mid]);

  const ledger = data?.ledger;
  const member = data?.member;
  const cover = data?.cover ?? [];
  const lines = (ledger?.months ?? []).filter((l) => l.month === month || l.status !== 'paid');
  const open = lines.flatMap((l) => l.unpaid);
  const owed = open.reduce((n, c) => n + due(c), 0);
  const ahead = cover.filter((x) => x.future && x.paid > 0);

  // Quick amounts: "December · 100", "up to January · 200", …
  const quick: { month: string; amount: number }[] = [];
  let sum = 0;
  for (const x of cover) {
    const room = x.total - x.paid;
    if (room <= 0) continue;
    sum += room;
    quick.push({ month: x.month, amount: sum });
    if (quick.length === 4) break;
  }
  const n = parseAmount(amount);
  const preview = spread(cover, n);

  async function toggle(c: Charge) {
    await setPaid([c], !isPaid(c));
  }

  async function payAll() {
    const undo = await setPaid(open, true);
    ui.toast(`סומן כשולם: ${fmtMoney(owed)}`, { label: 'ביטול', run: undo });
  }

  function startReceiving() {
    setAmount(quick.length ? String(quick[0].amount) : '');
    setDate(todayISO());
    setReceiving(true);
  }

  async function receive() {
    if (!member || n <= 0) return;
    const note = spreadNote(preview.months, preview.leftover);
    const r = await receivePayment(member.id!, n, date, method, note);
    setReceiving(false);
    ui.toast(`נרשם: ${fmtMoney(n)} · ${note}`, { label: 'ביטול', run: r.undo });
  }

  async function sendMessage() {
    if (!member || !ledger) return;
    const s = await loadSettings();
    openWhatsApp(member.phone, payMessage(member, ledger.open, s));
    const late = ledger.open.some((l) => isOverdue(l.month, s.payDay, s.graceDays));
    await markReminded(member.id!, late ? 'debt' : 'pay');
  }

  return (
    <Sheet
      title={member ? `תשלום · ${member.name}` : 'תשלום'}
      closing={closing}
      onClose={onClose}
      footer={
        member && (
          <>
            <button className="btn btn-wa" disabled={!open.length || !hasPhone(member.phone)} onClick={sendMessage}>
              <WhatsappLogoIcon size={20} />בקשת תשלום
            </button>
            <button className="btn btn-primary" disabled={!open.length} onClick={payAll}>
              <CheckIcon size={20} weight="bold" />הכול שולם
            </button>
          </>
        )
      }
    >
      {memberId == null && (
        <label className="field">
          <span className="label">מתאמן</span>
          <select className="input" value={mid} onChange={(e) => setMid(e.target.value ? Number(e.target.value) : '')}>
            <option value="">בחירת מתאמן</option>
            {members?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      )}

      {member && ledger && (
        <>
          <div className="calc">
            <span>{open.length ? 'נשאר לתשלום' : 'הכול שולם 🎉'}</span>
            {open.length > 0 && <span className="num">{fmtMoney(owed)}</span>}
          </div>

          {receiving ? (
            <div className="panel panel-pad" style={{ marginBottom: 14 }}>
              <label className="field">
                <span className="label">כמה {member.name.split(' ')[0]} שילם/ה?</span>
                <div className="input-wrap">
                  <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
                  <span className="suffix">₪</span>
                </div>
              </label>
              {quick.length > 0 && (
                <div className="chips" style={{ marginBottom: 12 }}>
                  {quick.map((q, i) => (
                    <button key={q.month} className="pick" aria-pressed={n === q.amount} onClick={() => setAmount(String(q.amount))}>
                      {i === 0 ? monthName(q.month) : `עד ${monthName(q.month)}`} · {fmtMoney(q.amount)}
                    </button>
                  ))}
                </div>
              )}

              {n > 0 && (
                <>
                  <span className="label">הכסף נרשם כך</span>
                  <div className="list" style={{ marginBottom: 12 }}>
                    {preview.months.filter((x) => x.added > 0).map((x) => {
                      const full = x.paid >= x.total - 0.001;
                      return (
                        <div key={x.month} className="row" style={{ minHeight: 44 }}>
                          <div className="row-main">
                            <div className="row-title" style={{ fontSize: 15 }}>{monthLabel(x.month)}</div>
                            <div className="row-sub" style={{ color: full ? 'var(--ok)' : 'var(--warn)' }}>
                              {full ? `✓ ${x.future ? 'שולם מראש' : 'שולם'}` : `שולם ${fmtMoney(x.paid)} מתוך ${fmtMoney(x.total)} · נשאר ${fmtMoney(x.total - x.paid)}`}
                            </div>
                          </div>
                          <span className="num">{fmtMoney(x.added)}</span>
                        </div>
                      );
                    })}
                    {preview.leftover > 0 && (
                      <div className="row" style={{ minHeight: 44 }}>
                        <div className="row-main"><div className="row-sub">נשמר לחודשים הבאים</div></div>
                        <span className="num">{fmtMoney(preview.leftover)}</span>
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="chips" style={{ marginBottom: 12 }}>
                {METHODS.map((m) => (
                  <button key={m} className="pick" aria-pressed={method === m} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</button>
                ))}
              </div>
              <label className="field">
                <span className="label">מתי שולם</span>
                <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <div className="btn-row" style={{ marginTop: 0 }}>
                <button className="btn btn-quiet" onClick={() => setReceiving(false)}>ביטול</button>
                <button className="btn btn-primary" disabled={n <= 0 || !date} onClick={receive}>שמירה</button>
              </div>
            </div>
          ) : (
            <button className="btn btn-soft btn-block" style={{ marginBottom: 14 }} onClick={startReceiving}>
              <CoinsIcon size={20} />קיבלתי תשלום
            </button>
          )}

          {lines.length === 0 && (
            <div className="list" style={{ marginBottom: 14 }}><div className="list-empty">אין חיובים החודש. מוסיפים קבוצה, אימון אישי או תזונה בעריכת המתאמן.</div></div>
          )}
          {lines.map((l) => (
            <div key={l.month} style={{ marginBottom: 14 }}>
              <div className="section-head" style={{ marginTop: 0 }}>
                <h3 className="section-title">
                  {monthLabel(l.month)}
                  <span className="count num">{fmtMoney(l.total)}</span>
                </h3>
                <PayChip status={l.status} />
              </div>
              <div className="list">
                {l.charges.filter((c) => c.amount > 0).map((c) => {
                  const paid = isPaid(c);
                  return (
                    <div key={c.key} className="pay-item">
                      <button className="att-row" role="checkbox" aria-checked={paid} onClick={() => toggle(c)}>
                        <span className="check"><CheckIcon size={18} weight="bold" /></span>
                        <span className="row-main">
                          <span className="row-title">{c.label}</span>
                          <span className="row-sub">{itemStatus(c)}</span>
                        </span>
                        <span className="amount num" style={{ color: paid ? 'var(--ok)' : undefined }}>{fmtMoney(c.amount)}</span>
                      </button>
                      <button className="icon-btn" aria-label={`עריכת ${c.label}`} onClick={() => ui.open({ type: 'charge', memberId: member.id!, charge: c })}>
                        <PencilSimpleIcon size={18} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {ahead.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <div className="section-head" style={{ marginTop: 0 }}>
                <h3 className="section-title">שולם מראש</h3>
              </div>
              <div className="list">
                {ahead.map((x) => {
                  const full = x.paid >= x.total - 0.001;
                  return (
                    <div key={x.month} className="row" style={{ minHeight: 52 }}>
                      <div className="row-main">
                        <div className="row-title" style={{ fontSize: 15 }}>{monthLabel(x.month)}</div>
                        <div className="row-sub" style={{ color: full ? 'var(--ok)' : 'var(--warn)' }}>{coverText(x)}</div>
                      </div>
                      <span className="amount num">{fmtMoney(x.paid)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <p className="hint" style={{ marginTop: -4, marginBottom: 10 }}>לחיצה על פריט מסמנת שהוא שולם (או מבטלת את הסימון).</p>
          <button className="link" style={{ marginBottom: 12 }} onClick={() => ui.open({ type: 'charge', memberId: member.id! })}>+ פריט נוסף (חד־פעמי)</button>
          <div className="list" style={{ marginBottom: 8 }}>
            <button className="row" style={{ minHeight: 48 }} onClick={() => ui.open({ type: 'payHistory', memberId: member.id! })}>
              <ListChecksIcon size={20} className="muted" />
              <div className="row-main"><div className="row-title">פירוט תשלומים מלא</div></div>
              <CaretLeftIcon size={18} className="muted" />
            </button>
          </div>
          {!hasPhone(member.phone) && open.length > 0 && <p className="hint">כדי לשלוח בקשת תשלום צריך מספר טלפון בכרטיס המתאמן.</p>}
        </>
      )}
    </Sheet>
  );
}
