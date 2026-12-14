import type { ReactNode } from 'react';
import type { Group, Member, Session } from '../db';
import type { MonthPay } from '../lib/billing';
import { sessionColor, sessionLabel } from '../lib/schedule';

export function Dot({ color }: { color: string }) {
  return <span className="dot" style={{ background: color }} aria-hidden="true" />;
}

export function TimeRange({ start, end }: { start: string; end: string }) {
  return (
    <span className="ltr num">
      {start}–{end}
    </span>
  );
}

export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('') || '?';

export function Avatar({ name, size }: { name: string; size?: 'sm' | 'lg' }) {
  return (
    <span className={`avatar${size ? ` ${size}` : ''}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export const PAY_LABEL: Record<MonthPay, string> = { paid: 'שולם', partial: 'שולם חלקית', unpaid: 'לא שולם' };
export const PAY_CLASS: Record<MonthPay, string> = { paid: 'ok', partial: 'warn', unpaid: 'bad' };

export function PayChip({ status }: { status: MonthPay }) {
  return <span className={`chip ${PAY_CLASS[status]}`}>{PAY_LABEL[status]}</span>;
}

export function StatusChips({ m }: { m: Member }) {
  return (
    <>
      {m.status === 'frozen' && <span className="chip warn">מוקפא</span>}
      {m.status === 'left' && <span className="chip">עזב/ה</span>}
    </>
  );
}

/** One session line: time · group / member · attendance. */
export function SessionRow({
  session,
  groups,
  members,
  sub,
  end,
  onClick,
}: {
  session: Session;
  groups: Map<number, Group>;
  members: Map<number, Member>;
  sub?: ReactNode;
  end?: ReactNode;
  onClick: () => void;
}) {
  const canceled = session.status === 'canceled';
  return (
    <button className={`row${canceled ? ' canceled' : ''}`} onClick={onClick}>
      <div className="time-col">
        {session.start}
        <small>{session.end}</small>
      </div>
      <div className="row-main">
        <div className="row-title">
          <Dot color={sessionColor(session, groups)} />
          {sessionLabel(session, groups, members)}
        </div>
        <div className="row-sub">
          {sub ?? (session.kind === 'personal' ? (session.trial ? 'אימון ניסיון · בלי תשלום' : 'אימון אישי') : 'קבוצה')}
          {session.note ? ` · ${session.note}` : ''}
        </div>
      </div>
      <div className="row-end">{canceled ? <span className="chip">בוטל</span> : end}</div>
    </button>
  );
}
