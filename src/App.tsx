import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarBlankIcon, HouseIcon, PlusIcon, UsersThreeIcon, WalletIcon, WarningIcon } from '@phosphor-icons/react';
import { LockedError } from './db';
import { bootstrap } from './lib/actions';
import { computeAlerts, setBadge } from './lib/alerts';
import { todayISO } from './lib/dates';
import { useSettings } from './lib/settings';
import { applyLock, CHECK_DAYS, checkStatus, GRACE_DAYS, isLocked, readLicense, type LicenseState } from './license/license';
import { Gate } from './screens/Gate';
import { Home } from './screens/Home';
import { Members, type MembersPane } from './screens/Members';
import { Payments } from './screens/Payments';
import { Schedule } from './screens/Schedule';
import { ChargeSheet } from './sheets/ChargeSheet';
import { GroupEditSheet } from './sheets/GroupEditSheet';
import { GroupSheet } from './sheets/GroupSheet';
import { MemberEditSheet } from './sheets/MemberEditSheet';
import { MemberSheet } from './sheets/MemberSheet';
import { AttendanceSheet } from './sheets/AttendanceSheet';
import { PayHistorySheet } from './sheets/PayHistorySheet';
import { PaymentEditSheet } from './sheets/PaymentEditSheet';
import { PaymentSheet } from './sheets/PaymentSheet';
import { PersonalNewSheet } from './sheets/PersonalNewSheet';
import { PickMembersSheet } from './sheets/PickMembersSheet';
import { PunchSheet } from './sheets/PunchSheet';
import { QueueSheet } from './sheets/QueueSheet';
import { SessionEditSheet } from './sheets/SessionEditSheet';
import { SessionSheet } from './sheets/SessionSheet';
import { SettingsSheet } from './sheets/SettingsSheet';
import { UIContext, type SheetSpec, type Tab, type ToastAction, type UI } from './ui';

export function App() {
  const [license, setLicense] = useState<LicenseState | null>(null);

  const refresh = useCallback(async () => {
    const s = await readLicense();
    applyLock(s);
    setLicense(s);
  }, []);

  useEffect(() => {
    // Read the licence, then (when online) quietly check the block list and read again.
    const check = async () => {
      await refresh();
      const s = await readLicense();
      if (s.status === 'none') return;
      await checkStatus(s.deviceId);
      await refresh();
    };
    check();
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', check);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', check);
    };
  }, [refresh]);

  if (!license) return null;
  if (license.status === 'none') return <Gate state={license} onActivated={refresh} />;
  return <Shell license={license} refreshLicense={refresh} />;
}

interface Entry { id: number; spec: SheetSpec; closing: boolean }
interface ToastState { id: number; text: string; action?: ToastAction }

const TABS: { id: Tab; label: string; Icon: typeof HouseIcon }[] = [
  { id: 'home', label: 'היום', Icon: HouseIcon },
  { id: 'schedule', label: 'לוח', Icon: CalendarBlankIcon },
  { id: 'members', label: 'מתאמנים', Icon: UsersThreeIcon },
  { id: 'payments', label: 'תשלומים', Icon: WalletIcon },
];

let seq = 0;

function Shell({ license, refreshLicense }: { license: LicenseState; refreshLicense: () => Promise<void> }) {
  const [tab, setTab] = useState<Tab>('home');
  const [day, setDay] = useState(todayISO());
  const [pane, setPane] = useState<MembersPane>('groups');
  const [stack, setStack] = useState<Entry[]>([]);
  const [toast, setToast] = useState<ToastState | null>(null);
  const settings = useSettings();
  const locked = isLocked(license);

  // Sheets live on the browser history, so the phone's Back gesture closes them.
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const closingIds = useRef(new Set<number>());
  const pendingBacks = useRef(0);

  const closeTop = useCallback(() => {
    const top = [...stackRef.current].reverse().find((e) => !closingIds.current.has(e.id));
    if (!top) return;
    closingIds.current.add(top.id);
    setStack((s) => s.map((e) => (e.id === top.id ? { ...e, closing: true } : e)));
    setTimeout(() => {
      closingIds.current.delete(top.id);
      setStack((s) => s.filter((e) => e.id !== top.id));
    }, 200);
  }, []);

  useEffect(() => {
    const onPop = () => {
      pendingBacks.current = Math.max(0, pendingBacks.current - 1);
      closeTop();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [closeTop]);

  useEffect(() => {
    if (locked) return;
    bootstrap().catch(() => undefined);
    // An app left open in the background: when it comes back on a new day (or a new month),
    // the new month's charges and sessions are created right away.
    let day = todayISO();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || todayISO() === day) return;
      day = todayISO();
      bootstrap().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [locked]);

  const toastTimer = useRef<number>(undefined);
  const ui = useMemo<UI>(
    () => ({
      open(spec) {
        const id = ++seq;
        setStack((s) => [...s, { id, spec, closing: false }]);
        history.pushState({ sheet: id }, '');
      },
      close() {
        const open = stackRef.current.filter((e) => !closingIds.current.has(e.id)).length;
        if (pendingBacks.current >= open) return;
        pendingBacks.current++;
        history.back();
      },
      toast(text, action) {
        window.clearTimeout(toastTimer.current);
        setToast({ id: ++seq, text, action });
        toastTimer.current = window.setTimeout(() => setToast(null), action ? 5000 : 2600);
      },
      goTo(t, date) {
        if (date) setDay(date);
        setTab(t);
        window.scrollTo(0, 0);
      },
      license,
      refreshLicense,
    }),
    [license, refreshLicense],
  );

  // Writes refused by the read-only lock surface as one friendly message.
  useEffect(() => {
    const onReject = (e: PromiseRejectionEvent) => {
      if (e.reason instanceof LockedError) {
        e.preventDefault();
        ui.toast('המערכת במצב צפייה בלבד — צריך לחדש את הרישיון');
      }
    };
    window.addEventListener('unhandledrejection', onReject);
    return () => window.removeEventListener('unhandledrejection', onReject);
  }, [ui]);

  // The badge on the app icon + on the "today" tab.
  const alertCount = useLiveQuery(async () => (settings ? (await computeAlerts(settings)).count : 0), [settings]) ?? 0;
  useEffect(() => setBadge(alertCount), [alertCount]);

  function switchTab(t: Tab) {
    if (t === 'schedule' && tab !== 'schedule') setDay(todayISO());
    setTab(t);
    window.scrollTo(0, 0);
  }

  // The "+" adds what the screen is about. The home screen has none.
  const fab: { label: string; run: () => void } | null =
    locked || tab === 'home'
      ? null
      : tab === 'members'
        ? pane === 'groups'
          ? { label: 'קבוצה חדשה', run: () => ui.open({ type: 'groupEdit' }) }
          : pane === 'personal'
            ? { label: 'אימון אישי חדש', run: () => ui.open({ type: 'personalNew' }) }
            : { label: 'מתאמן חדש', run: () => ui.open({ type: 'memberEdit' }) }
        : tab === 'payments'
          ? { label: 'רישום תשלום', run: () => ui.open({ type: 'payment' }) }
          : { label: 'אימון חדש', run: () => ui.open({ type: 'sessionEdit', date: day }) };

  function renderSheet(e: Entry) {
    return <Fragment key={e.id}>{sheetFor(e)}</Fragment>;
  }

  function sheetFor(e: Entry) {
    const p = { closing: e.closing, onClose: ui.close };
    const s = e.spec;
    switch (s.type) {
      case 'session': return <SessionSheet {...p} sessionId={s.sessionId} />;
      case 'sessionEdit': return <SessionEditSheet {...p} session={s.session} date={s.date} groupId={s.groupId} memberId={s.memberId} />;
      case 'member': return <MemberSheet {...p} memberId={s.memberId} />;
      case 'attendance': return <AttendanceSheet {...p} memberId={s.memberId} />;
      case 'payHistory': return <PayHistorySheet {...p} memberId={s.memberId} />;
      case 'memberEdit': return <MemberEditSheet {...p} member={s.member} groupId={s.groupId} personal={s.personal} />;
      case 'group': return <GroupSheet {...p} groupId={s.groupId} />;
      case 'groupEdit': return <GroupEditSheet {...p} group={s.group} />;
      case 'pickMembers': return <PickMembersSheet {...p} groupId={s.groupId} />;
      case 'payment': return <PaymentSheet {...p} memberId={s.memberId} />;
      case 'charge': return <ChargeSheet {...p} memberId={s.memberId} charge={s.charge} />;
      case 'paymentEdit': return <PaymentEditSheet {...p} payment={s.payment} />;
      case 'personalNew': return <PersonalNewSheet {...p} memberId={s.memberId} />;
      case 'punch': return <PunchSheet {...p} memberId={s.memberId} />;
      case 'queue': return <QueueSheet {...p} kind={s.kind} />;
      case 'settings': return <SettingsSheet {...p} />;
    }
  }

  const lic = license;
  const left = lic.daysLeft ?? 0;
  const licBanner =
    lic.status === 'revoked' || lic.status === 'expired'
      ? { cls: 'bad', text: 'המנוי למערכת לא פעיל — המערכת במצב צפייה בלבד. לחידוש יש לפנות למי שמספק את המערכת.' }
      : lic.status === 'offline'
        ? { cls: 'bad', text: `המערכת לא התחברה לאינטרנט כבר ${CHECK_DAYS} יום ועברה לצפייה בלבד. מתחברים לאינטרנט ופותחים את האפליקציה — וזה מסתדר לבד.` }
        : lic.status === 'grace'
          ? { cls: 'bad', text: `תקופת הניסיון הסתיימה. בעוד ${GRACE_DAYS + left} ימים המערכת תעבור לצפייה בלבד.` }
          : lic.status === 'expiring'
            ? { cls: 'warn', text: left === 0 ? 'תקופת הניסיון מסתיימת היום.' : `תקופת הניסיון מסתיימת בעוד ${left} ימים.` }
            : lic.status === 'checkSoon'
              ? { cls: 'warn', text: `כדאי להתחבר לאינטרנט בימים הקרובים (נשארו ${Math.max(0, lic.checkDaysLeft)} ימים), כדי שהמערכת תמשיך לעבוד.` }
              : null;

  return (
    <UIContext.Provider value={ui}>
      <main className="app">
        {licBanner && (
          <button className={`banner ${licBanner.cls}`} style={{ marginTop: 0, marginBottom: 8 }} onClick={() => ui.open({ type: 'settings' })}>
            <span className="banner-icon"><WarningIcon size={18} /></span>
            <span className="row-sub" style={{ color: 'var(--ink)' }}>{licBanner.text}</span>
          </button>
        )}
        {tab === 'home' && <Home />}
        {tab === 'schedule' && <Schedule day={day} setDay={setDay} />}
        {tab === 'members' && <Members pane={pane} setPane={setPane} />}
        {tab === 'payments' && <Payments />}
      </main>

      {fab && (
        <button className="fab" onClick={fab.run} aria-label={fab.label} title={fab.label}>
          <PlusIcon size={26} weight="bold" />
        </button>
      )}

      <nav className="nav" aria-label="ניווט ראשי">
        <div className="nav-inner">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} className="nav-btn" aria-current={tab === id ? 'page' : undefined} onClick={() => switchTab(id)}>
              <Icon size={25} weight={tab === id ? 'fill' : 'regular'} />
              {label}
              {id === 'home' && alertCount > 0 && <span className="nav-badge num">{alertCount}</span>}
            </button>
          ))}
        </div>
      </nav>

      {stack.map(renderSheet)}

      {toast && (
        <div className="toast" role="status" aria-live="polite" key={toast.id}>
          <span>{toast.text}</span>
          {toast.action && (
            <button
              onClick={async () => {
                await toast.action!.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </UIContext.Provider>
  );
}
