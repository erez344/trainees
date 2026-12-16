import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarPlusIcon, CaretLeftIcon, CheckIcon, CoinsIcon, ListChecksIcon, PencilSimpleIcon, WhatsappLogoIcon } from '@phosphor-icons/react';
import { Sheet } from '../components/Sheet';
import { PayChip } from '../components/bits';
import { db, type Charge, type PayMethod } from '../db';
import { markReminded, receivePayment, setPaid, spendCredit } from '../lib/actions';
import { due, isOverdue, isPaid, memberForecast, memberLedger } from '../lib/billing';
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

/**
 * Payment: every item of the month (group, personal training, nutrition…) with a "paid" tick.
 * Older months that still have something open are listed too. Money received in any amount pays the
 * oldest items first; anything extra is kept as credit for next month.
 */
export function PaymentSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const [mid, setMid] = useState<number | ''>(memberId ?? '');
  const [receiving, setReceiving] = useState<false | 'amount' | 'ahead'>(false);
  const [ahead, setAhead] = useState(1);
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
    const [member, ledger, coming] = await Promise.all([db.members.get(mid), memberLedger(mid), memberForecast(mid, 12)]);
    return { member, ledger, coming };
  }, [mid]);

  const ledger = data?.ledger;
  const member = data?.member;
  const credit = member?.credit ?? 0;
  const lines = (ledger?.months ?? []).filter((l) => l.month === month || l.status !== 'paid');
  const open = lines.flatMap((l) => l.unpaid);
  const owed = open.reduce((n, c) => n + due(c), 0);
  const coming = data?.coming ?? [];
  // Months already fully covered by money paid in advance, in a row from next month.
  let prepaidUntil: string | null = null;
  for (const c of coming) {
    if (!c.row || c.row.prepaid < c.row.total) break;
    prepaidUntil = c.month;
  }
  /** What paying `n` months ahead costs now: what's open + the coming months − credit already there. */
  const aheadCost = (n: number) =>
    Math.max(0, owed + coming.slice(0, n).reduce((k, c) => k + (c.row?.total ?? 0), 0) - credit);

  async function toggle(c: Charge) {
    await setPaid([c], !isPaid(c));
  }

  async function payAll() {
    const undo = await setPaid(open, true);
    ui.toast(`סומן כשולם: ${fmtMoney(owed)}`, { label: 'ביטול', run: undo });
  }

  function startReceiving() {
    setAmount(owed > 0 ? String(owed) : '');
    setDate(todayISO());
    setReceiving('amount');
  }

  function startAhead(n = 1) {
    setAhead(n);
    setAmount(String(aheadCost(n)));
    setDate(todayISO());
    setReceiving('ahead');
  }

  async function receive() {
    const n = parseAmount(amount);
    if (!member || n <= 0) return;
    const r = await receivePayment(member.id!, n, date, method);
    setReceiving(false);
    const extra = r.credit > 0 ? ` · ${fmtMoney(r.credit)} נשמרו לחודשים הבאים` : '';
    ui.toast(`התקבלו ${fmtMoney(n)}${r.used ? ` · כיסה ${fmtMoney(r.used)}` : ''}${extra}`, { label: 'ביטול', run: r.undo });
  }

  async function applyCreditNow() {
    if (!member) return;
    const used = await spendCredit(member.id!);
    ui.toast(used ? `קוזזו ${fmtMoney(used)} מהזכות` : 'אין מה לקזז');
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
          {credit > 0 && (
            <div className="calc" style={{ background: 'var(--ok-bg)', color: 'var(--ok)' }}>
              <span>
                זכות (שולם מראש)
                <span className="row-sub" style={{ display: 'block', color: 'inherit' }}>
                  {prepaidUntil ? `מכסה עד ${monthLabel(prepaidUntil)} · מתקזז לבד` : 'מתקזז לבד בחודש הבא'}
                </span>
              </span>
              <span className="flex" style={{ gap: 8 }}>
                <span className="num">{fmtMoney(credit)}</span>
                {open.length > 0 && <button className="chip ok" style={{ boxShadow: 'inset 0 0 0 1px currentColor' }} onClick={applyCreditNow}>קיזוז עכשיו</button>}
              </span>
            </div>
          )}

          {receiving ? (
            <div className="panel panel-pad" style={{ marginBottom: 14 }}>
              {receiving === 'ahead' && (
                <>
                  <span className="label">לכמה חודשים קדימה</span>
                  <div className="chips" style={{ marginBottom: 10 }}>
                    {[1, 2, 3, 6, 12].map((n) => (
                      <button key={n} className="pick" aria-pressed={ahead === n} onClick={() => startAhead(n)}>
                        {n === 1 ? 'חודש' : `${n} חודשים`}
                      </button>
                    ))}
                  </div>
                  <div className="list" style={{ marginBottom: 12 }}>
                    {owed > 0 && (
                      <div className="row" style={{ minHeight: 40 }}>
                        <div className="row-main"><div className="row-sub">מה שפתוח עכשיו</div></div>
                        <span className="num">{fmtMoney(owed)}</span>
                      </div>
                    )}
                    {coming.slice(0, ahead).map((c) => (
                      <div key={c.month} className="row" style={{ minHeight: 40 }}>
                        <div className="row-main"><div className="row-sub">{monthLabel(c.month)}</div></div>
                        <span className="num">{fmtMoney(c.row?.total ?? 0)}</span>
                      </div>
                    ))}
                    {credit > 0 && (
                      <div className="row" style={{ minHeight: 40 }}>
                        <div className="row-main"><div className="row-sub">פחות זכות קיימת</div></div>
                        <span className="num" style={{ color: 'var(--ok)' }}>−{fmtMoney(credit)}</span>
                      </div>
                    )}
                  </div>
                </>
              )}
              <label className="field">
                <span className="label">{receiving === 'ahead' ? 'סכום לתשלום (אפשר לשנות)' : 'כמה התקבל'}</span>
                <div className="input-wrap">
                  <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
                  <span className="suffix">₪</span>
                </div>
                <p className="hint">
                  {receiving === 'ahead'
                    ? `קודם נסגר מה שפתוח, והשאר נשמר כזכות שמתקזזת לבד בתחילת כל חודש (${coming.slice(0, ahead).map((c) => monthName(c.month)).join(', ')}).`
                    : parseAmount(amount) > owed
                      ? `${fmtMoney(parseAmount(amount) - owed)} מעבר למה שפתוח יישמרו כזכות ויתקזזו בחודש הבא.`
                      : 'הסכום מכסה קודם את הפריטים הישנים ביותר.'}
                </p>
              </label>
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
                <button className="btn btn-primary" disabled={parseAmount(amount) <= 0 || !date} onClick={receive}>שמירה</button>
              </div>
            </div>
          ) : (
            <div className="btn-row" style={{ marginTop: 0, marginBottom: 14 }}>
              <button className="btn btn-soft" onClick={startReceiving}>
                <CoinsIcon size={20} />קיבלתי סכום
              </button>
              <button className="btn btn-soft" onClick={() => startAhead(1)}>
                <CalendarPlusIcon size={20} />תשלום מראש
              </button>
            </div>
          )}

          <p className="hint" style={{ marginTop: -4, marginBottom: 12 }}>לוחצים על פריט כדי לסמן שהוא שולם היום (או לבטל את הסימון).</p>

          {lines.length === 0 && (
            <div className="list"><div className="list-empty">אין חיובים החודש. מוסיפים קבוצה, אימון אישי או תזונה בעריכת המתאמן.</div></div>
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
