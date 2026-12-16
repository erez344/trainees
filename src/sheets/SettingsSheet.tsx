import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CaretDownIcon, DownloadSimpleIcon, FileXlsIcon, KeyIcon, ShieldCheckIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { Sheet } from '../components/Sheet';
import { db } from '../db';
import { bootstrap } from '../lib/actions';
import { syncCharges } from '../lib/billing';
import { exportBackup, importBackup } from '../lib/backup';
import { fullDate } from '../lib/dates';
import { PLACEHOLDERS } from '../lib/messages';
import { parseAmount } from '../lib/money';
import { DEFAULT_TEMPLATES, saveSetting, useSettings, type AppSettings, type Templates } from '../lib/settings';
import { activate, isLocked } from '../license/license';
import { useUI } from '../ui';

interface Props { closing: boolean; onClose: () => void }

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

const TEMPLATE_NAMES: Record<keyof Templates, string> = {
  pay: 'תזכורת תשלום חודשית',
  debt: 'תזכורת על חוב',
  nudge: '"מה נשמע?" למי שלא מגיע',
  punch: 'כרטיסייה נגמרת',
};

export function SettingsSheet({ closing, onClose }: Props) {
  const ui = useUI();
  const settings = useSettings();
  const lastBackup = useLiveQuery(async () => ((await db.settings.get('lastBackup'))?.value as number) ?? 0);
  const [form, setForm] = useState<AppSettings | null>(null);
  const [openTpl, setOpenTpl] = useState<keyof Templates | null>(null);
  const [key, setKey] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (settings && !form) setForm(settings);
  }, [settings, form]);

  if (!form) return null;

  function set<K extends keyof AppSettings>(k: K, v: AppSettings[K]) {
    setForm((f) => ({ ...f!, [k]: v }));
    saveSetting(k, v);
    if (k === 'nutritionPrice') syncCharges();
  }

  const num = (k: 'nutritionPrice' | 'payDay' | 'graceDays' | 'absenceDays', min: number, max: number) => ({
    inputMode: 'numeric' as const,
    value: String(form[k]),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const n = parseAmount(e.target.value);
      setForm((f) => ({ ...f!, [k]: e.target.value === '' ? ('' as unknown as number) : n }));
      if (n >= min && n <= max) saveSetting(k, n).then(() => {
          if (k === 'nutritionPrice') return syncCharges();
        });
    },
  });

  async function doExport() {
    try {
      if (await exportBackup()) ui.toast('הגיבוי נשמר');
    } catch {
      ui.toast('הגיבוי לא הצליח, אפשר לנסות שוב');
    }
  }

  async function doExcel() {
    try {
      const { exportExcel } = await import('../lib/exportExcel');
      if (await exportExcel()) ui.toast('קובץ האקסל נוצר');
    } catch {
      ui.toast('יצירת הקובץ לא הצליחה, אפשר לנסות שוב');
    }
  }

  async function doImport(file: File | undefined) {
    if (!file) return;
    if (!confirm('לשחזר מהגיבוי?\nכל המידע הנוכחי באפליקציה יוחלף בתוכן הקובץ.')) return;
    try {
      await importBackup(file);
      await bootstrap();
      ui.toast('המידע שוחזר מהגיבוי');
      onClose();
    } catch (e) {
      alert((e as Error).message === 'locked' ? 'המערכת במצב צפייה בלבד.' : (e as Error).message || 'הקובץ לא נקרא');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function renew() {
    const ok = await activate(key);
    if (!ok) return alert('הקוד לא תקין או שלא נוצר עבור המכשיר הזה.');
    setKey('');
    await ui.refreshLicense();
    ui.toast(ok.e ? `הקוד הופעל עד ${fullDate(ok.e)}` : 'הקוד הופעל');
  }

  const lic = ui.license;
  const last = lastBackup ? new Date(lastBackup).toLocaleDateString('he-IL') : null;

  return (
    <Sheet title="הגדרות" closing={closing} onClose={onClose}>
      <div className="grid-2">
        <label className="field">
          <span className="label">השם שלך</span>
          <input className="input" value={form.signature} onChange={(e) => set('signature', e.target.value)} autoComplete="given-name" />
        </label>
        <label className="field">
          <span className="label">שם העסק</span>
          <input className="input" value={form.businessName} onChange={(e) => set('businessName', e.target.value)} />
        </label>
      </div>
      <p className="hint" style={{ marginTop: -10, marginBottom: 18 }}>מופיעים בברכה ובחתימה של ההודעות.</p>

      <span className="label">תשלומים</span>
      <div className="panel panel-pad">
        <div className="grid-2">
          <label className="field" style={{ marginBottom: 8 }}>
            <span className="label">תוכנית תזונה (ברירת מחדל)</span>
            <div className="input-wrap"><input className="input" {...num('nutritionPrice', 0, 100000)} /><span className="suffix">₪</span></div>
          </label>
          <label className="field" style={{ marginBottom: 8 }}>
            <span className="label">יום תשלום בחודש</span>
            <input className="input" {...num('payDay', 1, 28)} />
          </label>
        </div>
        <label className="field" style={{ marginBottom: 0 }}>
          <span className="label">אחרי כמה ימים זה נחשב חוב</span>
          <div className="input-wrap"><input className="input" {...num('graceDays', 0, 27)} /><span className="suffix">ימים</span></div>
          <p className="hint">
            ב־{form.payDay} לחודש מופיעה רשימת "תזכורות תשלום". מי שלא שילם עד ה־{Number(form.payDay) + Number(form.graceDays)} עובר ל"חובות".
          </p>
        </label>
      </div>

      <span className="label">נוכחות</span>
      <div className="panel panel-pad">
        <label className="field" style={{ marginBottom: 0 }}>
          <span className="label">התראה כשמתאמן לא מגיע במשך</span>
          <div className="input-wrap"><input className="input" {...num('absenceDays', 2, 60)} /><span className="suffix">ימים</span></div>
          <p className="hint">רק אם היה אימון שסומנה בו נוכחות והוא/היא לא הגיע/ה. מוקפאים לא נספרים.</p>
        </label>
      </div>

      <span className="label">נוסח ההודעות</span>
      <div className="panel">
        {(Object.keys(TEMPLATE_NAMES) as (keyof Templates)[]).map((k) => (
          <div key={k}>
            <button className="switch-row" style={{ width: '100%' }} onClick={() => setOpenTpl(openTpl === k ? null : k)} aria-expanded={openTpl === k}>
              <span>{TEMPLATE_NAMES[k]}</span>
              <CaretDownIcon size={18} className="muted" style={{ transform: openTpl === k ? 'rotate(180deg)' : undefined, transition: 'transform 0.2s' }} />
            </button>
            {openTpl === k && (
              <div className="sub-row">
                <textarea
                  className="input"
                  style={{ minHeight: 150 }}
                  value={form.templates[k]}
                  onChange={(e) => set('templates', { ...form.templates, [k]: e.target.value })}
                />
                <p className="hint">אפשר להשתמש ב: {PLACEHOLDERS[k].map((p) => `{${p}}`).join(' ')}</p>
                {form.templates[k] !== DEFAULT_TEMPLATES[k] && (
                  <button className="link" onClick={() => set('templates', { ...form.templates, [k]: DEFAULT_TEMPLATES[k] })}>חזרה לנוסח המקורי</button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="note-box">
        <ShieldCheckIcon size={20} weight="fill" />
        <span>כל המידע נשמר רק בטלפון הזה ועובד גם בלי אינטרנט. שום דבר לא נשלח החוצה — חוץ מהודעות שבוחרים לשלוח בוואטסאפ.</span>
      </div>

      <span className="label">גיבוי</span>
      <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
        מכיוון שהמידע רק בטלפון, כדאי לשמור גיבוי פעם בשבוע-שבועיים (לקבצים, לדרייב או לוואטסאפ לעצמך).
        {last ? ` גיבוי אחרון: ${last}.` : ' עדיין לא נשמר גיבוי.'}
      </p>
      <button className="btn btn-soft btn-block" onClick={doExport}>
        <DownloadSimpleIcon size={20} />שמירת גיבוי
      </button>
      <div className="btn-row" style={{ marginBottom: 18 }}>
        <button className="btn btn-quiet" onClick={() => fileRef.current?.click()}>
          <UploadSimpleIcon size={20} />שחזור מגיבוי
        </button>
      </div>
      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => doImport(e.target.files?.[0])} />

      <span className="label">ייצוא לאקסל</span>
      <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
        קובץ אקסל עם כל המידע: מתאמנים (פרטים, קבוצות, אימון אישי, תזונה, יתרה, נוכחות החודש), קבוצות, תשלומים, סכומים שהתקבלו ונוכחות.
      </p>
      <button className="btn btn-soft btn-block" style={{ marginBottom: 18 }} onClick={doExcel}>
        <FileXlsIcon size={20} />הורדת קובץ אקסל
      </button>

      {!isStandalone() && (
        <div className="note-box" style={{ display: 'block' }}>
          <b style={{ color: 'var(--ink)' }}>התקנה במסך הבית</b>
          <br />
          {isIOS() ? 'בספארי: כפתור השיתוף ← "הוספה למסך הבית".' : 'בכרום: תפריט ⋮ ← "התקנת אפליקציה".'}
        </div>
      )}

      <span className="label">רישיון</span>
      <div className="panel">
        <div className="kv"><span>קוד מכשיר</span><span className="ltr num" style={{ userSelect: 'all' }}>{lic.deviceId}</span></div>
        <div className="kv">
          <span>מצב</span>
          <span className={isLocked(lic) ? 'amount bad' : ''}>
            {lic.status === 'revoked' ? 'לא פעיל' : lic.status === 'offline' ? 'ממתין לחיבור לאינטרנט' : lic.payload?.e ? `ניסיון עד ${fullDate(lic.payload.e)}` : 'פעיל'}
          </span>
        </div>
        {lic.lastCheck && <div className="kv"><span>בדיקה אחרונה</span><span>{fullDate(lic.lastCheck)}</span></div>}
        <div className="sub-row" style={{ paddingTop: 10 }}>
          <textarea
            className="input ltr"
            style={{ display: 'block', width: '100%', minHeight: 70, fontSize: 13, wordBreak: 'break-all' }}
            dir="ltr"
            placeholder="קוד הפעלה חדש (רק אם קיבלת)"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button className="btn btn-quiet btn-block btn-sm" style={{ marginTop: 8 }} disabled={!key.trim()} onClick={renew}>
            <KeyIcon size={18} />הפעלת קוד
          </button>
        </div>
      </div>
    </Sheet>
  );
}
