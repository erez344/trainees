import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ForkKnifeIcon, CalendarDotsIcon, MagnifyingGlassIcon, UsersIcon } from '@phosphor-icons/react';
import { Avatar, StatusChips } from '../components/bits';
import { db, type Member, type Rule } from '../db';
import { punchLeft } from '../lib/alerts';
import { allLedgers } from '../lib/billing';
import { WEEKDAYS_SHORT, relativeDayLabel, todayISO } from '../lib/dates';
import { fmtMoney, membersText } from '../lib/money';
import { membershipOn } from '../lib/schedule';
import { useUI } from '../ui';

export type MembersPane = 'groups' | 'personal' | 'all';
const PANES: { id: MembersPane; label: string }[] = [
  { id: 'groups', label: 'קבוצות' },
  { id: 'personal', label: 'אישיים' },
  { id: 'all', label: 'כל המתאמנים' },
];

type Filter = 'active' | 'owes' | 'nutrition' | 'frozen' | 'left' | 'everyone';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'active', label: 'פעילים' },
  { id: 'owes', label: 'חייבים' },
  { id: 'nutrition', label: 'תזונה' },
  { id: 'frozen', label: 'מוקפאים' },
  { id: 'left', label: 'עזבו' },
  { id: 'everyone', label: 'הכול' },
];

/** "א׳ ג׳ · 18:00" — weekly slots grouped by time. */
export function slotsText(rules: Pick<Rule, 'weekday' | 'start'>[]): string {
  if (!rules.length) return 'אין זמנים קבועים';
  const byTime = new Map<string, number[]>();
  for (const r of rules) (byTime.get(r.start) ?? byTime.set(r.start, []).get(r.start)!).push(r.weekday);
  return [...byTime.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([t, days]) => `${days.sort().map((d) => WEEKDAYS_SHORT[d]).join(' ')} · ${t}`)
    .join('  |  ');
}

export function planText(m: Member): string {
  const p = m.personal;
  if (!p) return '';
  if (p.type === 'perSession') return `${fmtMoney(p.price)} לאימון`;
  if (p.type === 'monthly') return `מנוי ${fmtMoney(p.price)} לחודש`;
  return `כרטיסייה · ${p.punchSize} אימונים`;
}

export function Members({ pane, setPane }: { pane: MembersPane; setPane: (p: MembersPane) => void }) {
  const ui = useUI();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const track = useRef<HTMLDivElement>(null);
  const refs = useRef<Record<MembersPane, HTMLElement | null>>({ groups: null, personal: null, all: null });
  const fromScroll = useRef(false);

  const data = useLiveQuery(async () => {
    const today = todayISO();
    const [members, groups, memberships, rules, ledgers] = await Promise.all([
      db.members.toArray(),
      db.groups.toArray(),
      db.memberships.toArray(),
      db.rules.toArray(),
      allLedgers(),
    ]);
    const activeMs = memberships.filter((x) => membershipOn(x, today));
    const groupsOf = new Map<number, number[]>();
    const countOf = new Map<number, number>();
    const byId = new Map(members.map((m) => [m.id!, m]));
    for (const x of activeMs) {
      (groupsOf.get(x.memberId) ?? groupsOf.set(x.memberId, []).get(x.memberId)!).push(x.groupId);
      if (byId.get(x.memberId)?.status === 'active') countOf.set(x.groupId, (countOf.get(x.groupId) ?? 0) + 1);
    }
    const liveRules = rules.filter((r) => !r.until || r.until >= today);

    // Personal: a fixed plan, or a one-off personal session coming up.
    const upcoming = new Set(
      (await db.sessions.where('date').aboveOrEqual(today).filter((s) => s.kind === 'personal' && s.status === 'ok').toArray()).map((s) => s.memberId),
    );
    const personal = members.filter((m) => (m.personal || upcoming.has(m.id!)) && m.status !== 'left');
    const extra = new Map<number, { next?: { date: string; start: string }; left?: number }>();
    for (const m of personal) {
      const next = await db.sessions
        .where('memberId')
        .equals(m.id!)
        .filter((s) => s.kind === 'personal' && s.status === 'ok' && s.date >= today)
        .toArray();
      next.sort((a, b) => (a.date === b.date ? a.start.localeCompare(b.start) : a.date.localeCompare(b.date)));
      extra.set(m.id!, { next: next[0], left: m.personal?.type === 'punch' ? await punchLeft(m.id!) : undefined });
    }

    return {
      members: members.sort((a, b) => a.name.localeCompare(b.name, 'he')),
      groups: groups.filter((g) => !g.archived).sort((a, b) => a.name.localeCompare(b.name, 'he')),
      groupName: new Map(groups.map((g) => [g.id!, g.name])),
      groupsOf,
      countOf,
      rulesOf: (groupId: number) => liveRules.filter((r) => r.kind === 'group' && r.groupId === groupId),
      ledgers,
      personal: personal.sort((a, b) => a.name.localeCompare(b.name, 'he')),
      extra,
    };
  }, []);

  // Segmented control ↔ swipeable panes.
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio > 0.6) {
            const id = (e.target as HTMLElement).dataset.pane as MembersPane;
            fromScroll.current = true;
            setPane(id);
          }
        }
      },
      { root: track.current, threshold: [0.6] },
    );
    Object.values(refs.current).forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [setPane]);

  useLayoutEffect(() => {
    if (fromScroll.current) {
      fromScroll.current = false;
    } else {
      refs.current[pane]?.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'instant' as ScrollBehavior });
    }
    // The track takes the height of the visible pane, so short panes don't leave empty scroll.
    const el = refs.current[pane];
    if (!el || !track.current) return;
    const ro = new ResizeObserver(() => {
      if (track.current) track.current.style.height = `${el.offsetHeight}px`;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [pane, data]);

  function choose(p: MembersPane) {
    setPane(p);
    refs.current[p]?.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'smooth' });
  }

  const q = query.trim().toLowerCase();
  const list = (data?.members ?? []).filter((m) => {
    if (q) return m.name.toLowerCase().includes(q) || m.phone.replace(/\D/g, '').includes(q.replace(/\D/g, '') || '§');
    const bal = data?.ledgers.get(m.id!)?.balance ?? 0;
    switch (filter) {
      case 'active': return m.status === 'active';
      case 'owes': return bal > 0;
      case 'nutrition': return !!m.nutrition && m.status !== 'left';
      case 'frozen': return m.status === 'frozen';
      case 'left': return m.status === 'left';
      default: return true;
    }
  });

  return (
    <>
      <header className="top" style={{ marginBottom: 12 }}>
        <h1 className="title">מתאמנים</h1>
      </header>
      <div className="seg sticky" role="tablist" aria-label="תצוגה">
        {PANES.map((p) => (
          <button key={p.id} role="tab" aria-pressed={pane === p.id} aria-selected={pane === p.id} onClick={() => choose(p.id)}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="panes" ref={track} style={{ alignItems: 'flex-start', overflowY: 'hidden', marginTop: 14 }}>
        {/* ------------------------------------------------ groups */}
        <section className="pane" data-pane="groups" ref={(el) => { refs.current.groups = el; }} aria-label="קבוצות">
          {data && data.groups.length === 0 && (
            <div className="list"><div className="empty">
              <h2>אין עדיין קבוצות</h2>
              <p>קבוצה = ימים ושעות קבועים, מחיר חודשי ורשימת מתאמנים.</p>
              <button className="btn btn-primary btn-block" onClick={() => ui.open({ type: 'groupEdit' })}>יצירת קבוצה</button>
            </div></div>
          )}
          <div className="cards">
            {data?.groups.map((g) => (
              <button key={g.id} className="card" style={{ ['--c' as string]: g.color }} onClick={() => ui.open({ type: 'group', groupId: g.id! })}>
                <div className="card-head">
                  <span className="card-title">{g.name}</span>
                  <span className="amount">{fmtMoney(g.price)}<span className="muted" style={{ fontWeight: 400, fontSize: 13 }}> / חודש</span></span>
                </div>
                <div className="card-meta">
                  <span><UsersIcon size={16} />{membersText(data.countOf.get(g.id!) ?? 0)}</span>
                  <span className="num"><CalendarDotsIcon size={16} />{slotsText(data.rulesOf(g.id!))}</span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* ------------------------------------------------ personal */}
        <section className="pane" data-pane="personal" ref={(el) => { refs.current.personal = el; }} aria-label="אימונים אישיים">
          <div className="list">
            {data && data.personal.length === 0 && (
              <div className="empty">
                <h2>אין אימונים אישיים</h2>
                <p>בוחרים מתאמן, וקובעים אימון חד־פעמי או אימונים קבועים עם מחיר.</p>
                <button className="btn btn-primary btn-block" onClick={() => ui.open({ type: 'personalNew' })}>אימון אישי חדש</button>
              </div>
            )}
            {data?.personal.map((m) => {
              const x = data.extra.get(m.id!);
              return (
                <button key={m.id} className="row" onClick={() => ui.open({ type: 'member', memberId: m.id! })}>
                  <Avatar name={m.name} />
                  <div className="row-main">
                    <div className="row-title">{m.name}<StatusChips m={m} /></div>
                    <div className="row-sub">
                      {planText(m) || 'חד־פעמי'}
                      {x?.next ? ` · הבא: ${relativeDayLabel(x.next.date)} ${x.next.start}` : ''}
                    </div>
                  </div>
                  <div className="row-end">
                    {x?.left !== undefined && (
                      <span className={`chip ${x.left <= 1 ? 'bad' : 'outline'} num`}>{x.left <= 0 ? 'נגמרה' : `נותרו ${x.left}`}</span>
                    )}
                    <Balance amount={(data.ledgers.get(m.id!)?.balance ?? 0) - (m.credit ?? 0)} />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* ------------------------------------------------ everyone */}
        <section className="pane" data-pane="all" ref={(el) => { refs.current.all = el; }} aria-label="כל המתאמנים">
          <label className="search" style={{ marginTop: 0 }}>
            <MagnifyingGlassIcon size={20} className="muted" />
            <input
              type="search"
              placeholder="חיפוש לפי שם או טלפון"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="search"
              aria-label="חיפוש"
            />
          </label>
          {!q && (
            <div className="filters" role="group" aria-label="סינון">
              {FILTERS.map((f) => (
                <button key={f.id} className="filter" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <p className="hint" style={{ margin: '0 4px 8px' }}>{membersText(list.length)}</p>
          <div className="list">
            {list.length === 0 && <div className="list-empty">{data?.members.length ? 'אין תוצאות.' : 'עדיין אין מתאמנים.'}</div>}
            {data &&
              list.map((m) => {
                const gs = (data.groupsOf.get(m.id!) ?? []).map((id) => data.groupName.get(id)).filter(Boolean);
                const parts = [...gs, m.personal ? 'אישי' : null].filter(Boolean);
                return (
                  <button key={m.id} className="row" onClick={() => ui.open({ type: 'member', memberId: m.id! })}>
                    <Avatar name={m.name} />
                    <div className="row-main">
                      <div className="row-title">
                        {m.name}
                        {!!m.nutrition && <ForkKnifeIcon size={15} weight="fill" className="muted" aria-label="תוכנית תזונה" />}
                        <StatusChips m={m} />
                      </div>
                      <div className="row-sub">{parts.length ? parts.join(' · ') : 'בלי קבוצה'}</div>
                    </div>
                    <div className="row-end">
                      <Balance amount={(data.ledgers.get(m.id!)?.balance ?? 0) - (m.credit ?? 0)} />
                    </div>
                  </button>
                );
              })}
          </div>
        </section>
      </div>
    </>
  );
}

function Balance({ amount }: { amount: number }) {
  if (amount > 0) return <span className="amount bad num">{fmtMoney(amount)}</span>;
  if (amount < 0) return <span className="chip ok num">שולם מראש {fmtMoney(-amount)}</span>;
  return null;
}
