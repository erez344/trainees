import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckIcon, PencilSimpleIcon, WhatsappLogoIcon } from '@phosphor-icons/react';
import { Sheet } from '../components/Sheet';
import { PayChip } from '../components/bits';
import { db, type Charge } from '../db';
import { markReminded, setPaid } from '../lib/actions';
import { isOverdue, isPaid, memberLedger } from '../lib/billing';
import { currentMonth, monthLabel } from '../lib/dates';
import { fmtMoney } from '../lib/money';
import { hasPhone, openWhatsApp, payMessage } from '../lib/messages';
import { loadSettings } from '../lib/settings';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void; memberId?: number }

/**
 * Payment: every item of the month (group, personal training, nutrition…) with a "paid" tick.
 * Older months that still have something open are listed too. The message asks for exactly what's open.
 */
export function PaymentSheet({ closing, onClose, memberId }: Props) {
  const ui = useUI();
  const [mid, setMid] = useState<number | ''>(memberId ?? '');
  const month = currentMonth();

  const members = useLiveQuery(
    async () => (memberId == null ? (await db.members.toArray()).filter((m) => m.status !== 'left').sort((a, b) => a.name.localeCompare(b.name, 'he')) : []),
    [memberId],
  );
  const data = useLiveQuery(async () => {
    if (mid === '') return null;
    const [member, ledger] = await Promise.all([db.members.get(mid), memberLedger(mid)]);
    return { member, ledger };
  }, [mid]);

  const ledger = data?.ledger;
  const member = data?.member;
  const lines = (ledger?.months ?? []).filter((l) => l.month === month || l.status !== 'paid');
  const open = lines.flatMap((l) => l.unpaid);
  const owed = open.reduce((n, c) => n + c.amount, 0);

  async function toggle(c: Charge) {
    await setPaid([c], !isPaid(c));
  }

  async function payAll() {
    const undo = await setPaid(open, true);
    ui.toast(`סומן כשולם: ${fmtMoney(owed)}`, { label: 'ביטול', run: undo });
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
          <p className="hint" style={{ marginTop: -6, marginBottom: 12 }}>לוחצים על פריט כדי לסמן שהוא שולם (או לבטל את הסימון).</p>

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
                          <span className="row-sub">{paid ? 'שולם' : 'לא שולם'}</span>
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
          <button className="link" style={{ marginBottom: 8 }} onClick={() => ui.open({ type: 'charge', memberId: member.id! })}>+ פריט נוסף (חד־פעמי)</button>
          {!hasPhone(member.phone) && open.length > 0 && <p className="hint">כדי לשלוח בקשת תשלום צריך מספר טלפון בכרטיס המתאמן.</p>}
        </>
      )}
    </Sheet>
  );
}
