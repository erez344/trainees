// Switches a customer's app off (read-only) or back on — remotely.
// Runs only on your computer.
//
//   npm run block   -- "בני מן"       כיבוי לפי שם (או לפי קוד: K7P2-9QXM)
//   npm run unblock -- "בני מן"       הפעלה מחדש
//   npm run block   -- --check "בני"  רק לבדוק למי השם מתאים, בלי לכבות
//   npm run block                     מי חסום עכשיו
//   npm run customers                 כל הלקוחות, ומי מהם חסום
//
// The public file (public/status.json) holds only salted hashes mixed with decoys, so nobody can tell
// who is on it or how many. The readable list lives only here, in admin/keys/blocked.csv (never uploaded).
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const statusFile = join(root, 'public', 'status.json');
const blockedFile = join(here, 'keys', 'blocked.csv');
const issuedFile = join(here, 'keys', 'issued.csv');

// Must match LIST_SALT in src/license/publicKey.ts.
const salt = readFileSync(join(root, 'src', 'license', 'publicKey.ts'), 'utf8').match(/LIST_SALT = '([^']+)'/)?.[1];
if (!salt) {
  console.error('לא נמצא LIST_SALT בקובץ src/license/publicKey.ts');
  process.exit(1);
}

const hash = (device) => createHash('sha256').update(`${salt}:${device.trim().toUpperCase()}`).digest().subarray(0, 12).toString('hex');

const args = process.argv.slice(2);
const flag = (f) => (args.includes(f) ? (args.splice(args.indexOf(f), 1), true) : false);
const unblock = flag('--unblock');
const check = flag('--check');
const listAll = flag('--list');
const query = args.join(' ').trim();
const CODE = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;

// Readable list (only on this computer).
const blocked = new Set(
  existsSync(blockedFile)
    ? readFileSync(blockedFile, 'utf8').split(/\r?\n/).map((l) => l.trim().toUpperCase()).filter((l) => CODE.test(l))
    : [],
);

// Names, from the activation log, so the list is readable.
const names = new Map();
if (existsSync(issuedFile)) {
  for (const line of readFileSync(issuedFile, 'utf8').split(/\r?\n/).slice(1)) {
    const m = line.match(/^[^,]*,"([^"]*)",([A-Z2-9-]+),/);
    if (m) names.set(m[2], m[1]);
  }
}
const label = (d) => (names.get(d) ? `${names.get(d)} (${d})` : d);
const customers = () =>
  names.size
    ? [...names.keys()].map((d) => `  • ${label(d)}${blocked.has(d) ? '  — חסום' : ''}`).join('\n')
    : '  (עוד לא הונפקו קודים)';

if (listAll) {
  console.log(`\nכל הלקוחות:\n${customers()}\n`);
  process.exit(0);
}
if (!query) {
  console.log(blocked.size ? `\nחסומים עכשיו:\n${[...blocked].map((d) => `  • ${label(d)}`).join('\n')}\n` : '\nאף אחד לא חסום.\n');
  process.exit(0);
}

// A device code, or (part of) the name given when the key was issued.
const norm = (t) => t.toLowerCase().replace(/["'׳״\-–—_.,()]/g, ' ').replace(/\s+/g, ' ').trim();
let device = query.toUpperCase();
if (!CODE.test(device)) {
  const words = norm(query).split(' ');
  const hits = [...names.keys()].filter((d) => words.every((w) => norm(names.get(d)).includes(w)));
  if (hits.length !== 1) {
    console.error(
      hits.length
        ? `\nכמה לקוחות מתאימים ל"${query}". צריך לבחור אחד (לפי השם המלא או הקוד):\n${hits.map((d) => `  • ${label(d)}`).join('\n')}\n`
        : `\nלא נמצא לקוח בשם "${query}". הלקוחות שיש:\n${customers()}\n`,
    );
    process.exit(1);
  }
  device = hits[0];
}
if (check) {
  console.log(`\nמתאים ל: ${label(device)}${blocked.has(device) ? '  — חסום עכשיו' : '  — פעיל'}\n`);
  process.exit(0);
}
if (unblock ? !blocked.has(device) : blocked.has(device)) {
  console.log(`\n${label(device)} כבר ${unblock ? 'פעיל' : 'חסום'}. לא שיניתי כלום.\n`);
  process.exit(0);
}

if (unblock) blocked.delete(device);
else blocked.add(device);

mkdirSync(dirname(blockedFile), { recursive: true });
writeFileSync(blockedFile, [...blocked].join('\n') + (blocked.size ? '\n' : ''));

// Public file: real hashes + fresh random decoys, shuffled, always a round number of entries.
const real = [...blocked].map(hash);
const size = Math.max(24, Math.ceil((real.length + 8) / 8) * 8);
const all = [...real];
while (all.length < size) all.push(randomBytes(12).toString('hex'));
for (let i = all.length - 1; i > 0; i--) {
  const j = randomBytes(4).readUInt32BE() % (i + 1);
  [all[i], all[j]] = [all[j], all[i]];
}
writeFileSync(statusFile, JSON.stringify({ v: 1, h: all }) + '\n');

console.log(`\n${unblock ? 'הופעל מחדש' : 'נחסם'}: ${label(device)}`);

// Publish right away when the project is connected to GitHub.
try {
  execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['add', 'public/status.json'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'Update status', '--', 'public/status.json'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['push'], { cwd: root, stdio: 'inherit' });
  console.log('הועלה לאתר. ייכנס לתוקף בחיבור הבא של הטלפון לאינטרנט (בדרך כלל תוך דקות).\n');
} catch {
  console.log('הקובץ public/status.json עודכן. צריך להעלות אותו לאתר (push) כדי שייכנס לתוקף.\n');
}
