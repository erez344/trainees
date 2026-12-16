import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CaretLeftIcon, CheckIcon, WhatsappLogoIcon } from '@phosphor-icons/react';
import { PaymentRow } from '../components/PaymentRow';
import { Sheet } from '../components/Sheet';
import { db, type Charge, type PayMethod } from '../db';
import { markReminded, payItems, receivePayment } from '../lib/actions';
import { coverText, coverage, due, isOverdue, isPaid, memberLedger, personalDates, spread, type MonthCover } from '../lib/billing';
import { currentMonth, fullDate, monthLabel, monthName, todayISO } from '../lib/dates';
import { fmtMoney, parseAmount, round2 } from '../lib/money';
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

/** An item and how it stands. A tap opens it to change the amount (discount, half a month…). */
function ChargeRow({ c, onEdit }: { c: Charge; onEdit: () => void }) {
  const color = isPaid(c) ? 'var(--ok)' : c.part ? 'var(--warn)' : 'var(--bad)';
  return (
    <button className="row" style={{ minHeight: 52 }} onClick={onEdit} aria-label={`${c.label} — עריכה`}>
      <div className="row-main">
        <div className="row-title">{c.label}</div>
        <div className="row-sub" style={{ color }}>{itemStatus(c)}</div>
      </div>
      <span className="amount num">{fmtMoney(c.amount)}</span>
    </button>
  );
}

/**
 * Payment, in one place: "קיבלתי תשלום" → pick what it was for (the group, nutrition…), or type
 * another amount — that one pays the oldest open months first, then the coming months.
 * Paid 350 on a 320 month → December paid, January already has 30.
 */
export function PaymentSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const [mid, setMid] = useState<number | ''>(memberId ?? '');
  const [receiving, setReceiving] = useState(false);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [method, setMethod] = useState<PayMethod>('cash');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [custom, setCustom] = useState(false);
  const month = currentMonth();

  const members = useLiveQuery(
    async () => (memberId == null ? (await db.members.toArray()).filter((m) => m.status !== 'left').sort((a, b) => a.name.localeCompare(b.name, 'he')) : []),
    [memberId],
  );
  const data = useLiveQuery(async () => {
    if (mid === '') return null;
    const [member, ledger, cover, payments] = await Promise.all([
      db.members.get(mid),
      memberLedger(mid),
      coverage(mid),
      db.payments.where('memberId').equals(mid).toArray(),
    ]);
    const recent = payments.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).slice(0, 3);
    return { member, ledger, cover, recent };
  }, [mid]);

  const ledger = data?.ledger;
  const member = data?.member;
  const cover = data?.cover ?? [];
  const recent = data?.recent ?? [];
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
  const chosen = open.filter((c) => picked.has(c.key));
  const n = custom ? parseAmount(amount) : round2(chosen.reduce((k, c) => k + due(c), 0));
  const preview = spread(cover, custom ? n : 0);

  function startReceiving() {
    setPicked(new Set(open.map((c) => c.key)));
    setCustom(open.length === 0);
    setAmount(quick.length ? String(quick[0].amount) : '');
    setDate(todayISO());
    setReceiving(true);
  }

  function pick(key: string) {
    const next = new Set(custom ? [] : picked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setPicked(next);
    setCustom(false);
  }

  async function receive() {
    if (!member || n <= 0) return;
    if (custom) {
      const note = spreadNote(preview.months, preview.leftover);
      const r = await receivePayment(member.id!, n, date, method, note);
      setReceiving(false);
      ui.toast(`נרשם: ${fmtMoney(n)} · ${note}`, { label: 'ביטול', run: r.undo });
    } else {
      const r = await payItems(member.id!, chosen, date, method);
      setReceiving(false);
      ui.toast(`נרשם: ${fmtMoney(r.amount)} · ${r.note}`, { label: 'ביטול', run: r.undo });
    }
  }

  async function sendMessage() {
    if (!member || !ledger) return;
    const s = await loadSettings();
    const dates = await personalDates(member.id!, ledger.open.map((l) => l.month));
    openWhatsApp(member.phone, payMessage(member, ledger.open, s, dates));
    const late = ledger.open.some((l) => isOverdue(l.month, s.payDay, s.graceDays));
    await markReminded(member.id!, late ? 'debt' : 'pay');
  }

  const first = member?.name.split(' ')[0] ?? '';

  return (
    <Sheet
      title={member ? member.name : 'רישום תשלום'}
      closing={closing}
      onClose={onClose}
      footer={
        member &&
        (receiving ? (
          <>
            <button className="btn btn-quiet" onClick={() => setReceiving(false)}>ביטול</button>
            <button className="btn btn-primary" disabled={n <= 0 || !date} onClick={receive}>{n > 0 ? `שמירה · ${fmtMoney(n)}` : 'שמירה'}</button>
          </>
        ) : (
          <>
            <button className="btn btn-wa" disabled={!open.length || !hasPhone(member.phone)} onClick={sendMessage}>
              <WhatsappLogoIcon size={20} />בקשת תשלום
            </button>
            <button className="btn btn-primary" onClick={startReceiving}>קיבלתי תשלום</button>
          </>
        ))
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

      {member && ledger && receiving && (
        <>
          <span className="label">על מה {first} שילם/ה?</span>
          <div className="list" style={{ marginBottom: 16 }}>
            {open.map((c) => (
              <button key={c.key} className="att-row" role="checkbox" aria-checked={!custom && picked.has(c.key)} onClick={() => pick(c.key)}>
                <span className="check"><CheckIcon size={15} weight="bold" /></span>
                <span className="row-main">
                  <span className="row-title">{c.label}</span>
                  <span className="row-sub">{monthLabel(c.month)}{c.part ? ` · נשאר מתוך ${fmtMoney(c.amount)}` : ''}</span>
                </span>
                <span className="amount num">{fmtMoney(due(c))}</span>
              </button>
            ))}
            <button className="att-row" role="checkbox" aria-checked={custom} onClick={() => setCustom(true)}>
              <span className="check"><CheckIcon size={15} weight="bold" /></span>
              <span className="row-main">
                <span className="row-title">סכום אחר</span>
                <span className="row-sub">משלם קודם את החודשים הישנים, ואז את החודשים הבאים</span>
              </span>
            </button>
          </div>

          {custom && (
            <>
              <label className="field">
                <span className="label">סכום</span>
                <div className="input-wrap">
                  <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
                  <span className="suffix">₪</span>
                </div>
              </label>
              {quick.length > 1 && (
                <div className="chips" style={{ marginTop: -6, marginBottom: 16 }}>
                  {quick.map((q, i) => (
                    <button key={q.month} className="pick" aria-pressed={n === q.amount} onClick={() => setAmount(String(q.amount))}>
                      {i === 0 ? monthName(q.month) : `עד ${monthName(q.month)}`} · {fmtMoney(q.amount)}
                    </button>
                  ))}
                </div>
              )}
              {n > 0 && (
                <div className="list" style={{ marginBottom: 16 }}>
                  {preview.months.filter((x) => x.added > 0).map((x) => {
                    const full = x.paid >= x.total - 0.001;
                    return (
                      <div key={x.month} className="row" style={{ minHeight: 48 }}>
                        <div className="row-main">
                          <div className="row-title">{monthLabel(x.month)}</div>
                          <div className="row-sub" style={{ color: full ? 'var(--ok)' : 'var(--warn)' }}>
                            {full ? (x.future ? 'שולם מראש' : 'שולם') : `שולם ${fmtMoney(x.paid)} מתוך ${fmtMoney(x.total)} · נשאר ${fmtMoney(x.total - x.paid)}`}
                          </div>
                        </div>
                        <span className="num">{fmtMoney(x.added)}</span>
                      </div>
                    );
                  })}
                  {preview.leftover > 0 && (
                    <div className="row" style={{ minHeight: 48 }}>
                      <div className="row-main"><div className="row-sub">נשמר לחודשים הבאים</div></div>
                      <span className="num">{fmtMoney(preview.leftover)}</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          <span className="label">איך שולם</span>
          <div className="chips" style={{ marginBottom: 16 }}>
            {METHODS.map((m) => (
              <button key={m} className="pick" aria-pressed={method === m} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</button>
            ))}
          </div>
          <label className="field">
            <span className="label">תאריך</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </>
      )}

      {member && ledger && !receiving && (
        <>
          <div className="pay-top">
            <div className="summary-label">{open.length ? 'נשאר לתשלום' : 'אין חוב פתוח'}</div>
            {open.length > 0 && <div className="summary-amount num" style={{ color: 'var(--bad)' }}>{fmtMoney(owed)}</div>}
          </div>

          {lines.length === 0 && (
            <div className="list" style={{ marginBottom: 16 }}><div className="list-empty">אין חיובים החודש. מוסיפים קבוצה, אימון אישי או תזונה בעריכת המתאמן.</div></div>
          )}
          {lines.map((l) => (
            <div key={l.month} style={{ marginBottom: 18 }}>
              <div className="section-head">
                <h3 className="section-title">{monthLabel(l.month)}</h3>
                <span className="row-sub num">{fmtMoney(l.total)}</span>
              </div>
              <div className="list">
                {l.charges.filter((c) => c.amount > 0).map((c) => (
                  <ChargeRow key={c.key} c={c} onEdit={() => ui.open({ type: 'charge', memberId: member.id!, charge: c })} />
                ))}
              </div>
            </div>
          ))}

          {ahead.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <div className="section-head">
                <h3 className="section-title">שולם מראש</h3>
              </div>
              <div className="list">
                {ahead.map((x) => {
                  const full = x.paid >= x.total - 0.001;
                  return (
                    <div key={x.month} className="row" style={{ minHeight: 50 }}>
                      <div className="row-main">
                        <div className="row-title">{monthLabel(x.month)}</div>
                        <div className="row-sub" style={{ color: full ? 'var(--ok)' : 'var(--warn)' }}>{coverText(x)}</div>
                      </div>
                      <span className="amount num">{fmtMoney(x.paid)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {recent.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <div className="section-head">
                <h3 className="section-title">התקבל לאחרונה</h3>
              </div>
              <div className="list">
                {recent.map((p) => <PaymentRow key={p.id} p={p} />)}
              </div>
              <p className="hint">לחיצה ארוכה על תשלום — עריכה או ביטול.</p>
            </div>
          )}

          <div className="list actions" style={{ marginBottom: 8 }}>
            <button className="row" onClick={() => ui.open({ type: 'payHistory', memberId: member.id! })}>
              <div className="row-main">כל התשלומים</div>
              <CaretLeftIcon size={16} className="muted" />
            </button>
            <button className="row" onClick={() => ui.open({ type: 'charge', memberId: member.id! })}>
              <div className="row-main">הוספת חיוב חד־פעמי</div>
              <CaretLeftIcon size={16} className="muted" />
            </button>
          </div>
          {!hasPhone(member.phone) && open.length > 0 && <p className="hint">כדי לשלוח בקשת תשלום צריך מספר טלפון בכרטיס המתאמן.</p>}
        </>
      )}
    </Sheet>
  );
}
