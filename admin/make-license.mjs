// Issues an activation key for one customer's phone.
// Runs only on your computer: the private key in admin/keys/ never leaves it.
//
//   npm run license -- --name "שם הלקוח" --device ABCD-2345            (קבוע — ברירת המחדל)
//   npm run license -- --name "שם הלקוח" --device ABCD-2345 --days 14  (ניסיון לתקופה מוגבלת)
//
// First run creates the key pair and prints the public key that goes into src/license/publicKey.ts.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const keyFile = join(here, 'keys', 'private.pem');
const logFile = join(here, 'keys', 'issued.csv');

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function loadKey() {
  if (!existsSync(keyFile)) {
    mkdirSync(dirname(keyFile), { recursive: true });
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    console.log('\nנוצר מפתח חתימה חדש: admin/keys/private.pem  (לגבות! לא לשתף!)');
  }
  const privateKey = createPrivateKey(readFileSync(keyFile));
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  return { privateKey, publicKey: jwk.x }; // jwk.x = raw 32-byte public key, base64url
}

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    device: { type: 'string' },
    days: { type: 'string' },
    until: { type: 'string' },
    'public-key': { type: 'boolean', default: false },
  },
});

const { privateKey, publicKey } = loadKey();

if (values['public-key'] || !values.device) {
  console.log(`\nהמפתח הציבורי (נמצא ב-src/license/publicKey.ts):\n${publicKey}\n`);
  if (!values.device) {
    console.log('להנפקת קוד הפעלה קבוע:\n  npm run license -- --name "שם הלקוח" --device XXXX-XXXX');
    console.log('לתקופת ניסיון בלבד אפשר להוסיף:  --days 14   או   --until 2027-02-01\n');
  }
  process.exit(0);
}

const device = values.device.trim().toUpperCase();
if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(device)) {
  console.error('קוד מכשיר לא תקין. הוא נראה כך: ABCD-2345 (מופיע במסך ההפעלה באפליקציה).');
  process.exit(1);
}

// The name is how you find the customer later ("תכבה את בני מן"), so it is required.
const name = (values.name ?? '').replace(/["\r\n]/g, "'").trim();
if (!name) {
  console.error('חסר שם הלקוח. למשל:  npm run license -- --name "בני מן" --device ' + device);
  process.exit(1);
}

let until = values.until ?? null;
if (!until && values.days) {
  const d = new Date();
  d.setDate(d.getDate() + Number(values.days));
  until = d.toISOString().slice(0, 10);
}
if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) {
  console.error('תאריך לא תקין, צריך להיות בפורמט 2027-02-01');
  process.exit(1);
}

const payload = { v: 1, n: name, d: device, i: new Date().toISOString().slice(0, 10) };
if (until) payload.e = until;
const body = b64url(JSON.stringify(payload));
const sig = b64url(sign(null, Buffer.from(body), privateKey));
const key = `${body}.${sig}`;

mkdirSync(dirname(logFile), { recursive: true });
if (!existsSync(logFile)) writeFileSync(logFile, 'issued,name,device,until\n');
writeFileSync(logFile, `${payload.i},"${payload.n}",${device},${until ?? 'קבוע'}\n`, { flag: 'a' });

console.log(`\nקוד הפעלה ל-${payload.n || device}${until ? `, בתוקף עד ${until}` : ' (קבוע)'}:\n`);
console.log(key);
console.log('\nלשלוח ללקוח, שיעתיק וידביק במסך "הפעלת המערכת". זה הכול — אין חידושים.\n');
