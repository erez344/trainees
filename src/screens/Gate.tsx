import { useState } from 'react';
import { CopySimpleIcon, KeyIcon } from '@phosphor-icons/react';
import { activate, type LicenseState } from '../license/license';

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

/** First screen until the app is activated with a key made for this device. */
export function Gate({ state, onActivated }: { state: LicenseState; onActivated: () => void }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function submit() {
    setBusy(true);
    setError('');
    const ok = await activate(key);
    setBusy(false);
    if (ok) onActivated();
    else setError('הקוד לא תקין או שלא נוצר עבור המכשיר הזה. כדאי לבדוק שהועתק במלואו.');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(state.deviceId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the code is selectable anyway */
    }
  }

  return (
    <main className="gate">
      <span className="banner-icon" style={{ width: 52, height: 52 }}>
        <KeyIcon size={26} />
      </span>
      <h1>הפעלת המערכת</h1>
      <p>כדי להתחיל צריך קוד הפעלה. שלחו את קוד המכשיר למי שסיפק לכם את המערכת, וקבלו בחזרה קוד הפעלה.</p>

      {isIOS() && !isStandalone() && (
        <div className="note-box" style={{ display: 'block' }}>
          <b style={{ color: 'var(--ink)' }}>קודם מתקינים למסך הבית</b>
          <br />
          בספארי: כפתור השיתוף ← "הוספה למסך הבית". פותחים את האפליקציה משם ורק אז מפעילים — אחרת ההפעלה לא תעבור לאפליקציה המותקנת.
        </div>
      )}

      <span className="label">קוד המכשיר</span>
      <div className="device-code ltr" style={{ display: 'block' }}>{state.deviceId}</div>
      <button className="btn btn-quiet btn-block" onClick={copy} style={{ marginBottom: 22 }}>
        <CopySimpleIcon size={20} />
        {copied ? 'הועתק' : 'העתקת קוד המכשיר'}
      </button>

      <label className="field">
        <span className="label">קוד הפעלה</span>
        <textarea
          className="input ltr"
          style={{ display: 'block', width: '100%', fontSize: 14, minHeight: 92, wordBreak: 'break-all' }}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="מדביקים כאן את הקוד שקיבלתם"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          dir="ltr"
        />
        {error && <p className="hint" style={{ color: 'var(--bad)' }}>{error}</p>}
      </label>
      <button className="btn btn-primary btn-block" disabled={!key.trim() || busy} onClick={submit}>
        הפעלה
      </button>
    </main>
  );
}
