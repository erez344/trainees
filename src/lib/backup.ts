import { db, setSetting } from '../db';
import { todayISO } from './dates';

const APP_ID = 'trainees';
const TABLES = ['members', 'groups', 'memberships', 'rules', 'sessions', 'attendance', 'charges', 'payments', 'punchCards', 'reminders', 'settings'] as const;
/** Device-specific: never carried in a backup (a backup opened on another phone needs its own key). */
const LOCAL_SETTINGS = new Set(['lastBackup', 'license', 'deviceId', 'revoked']);

/**
 * Saves every table to a JSON file. On a phone this opens the share sheet,
 * so the file can go to Files / Drive / WhatsApp-to-self.
 * Returns false if the share sheet was dismissed.
 */
export async function exportBackup(): Promise<boolean> {
  const data: Record<string, unknown> = { app: APP_ID, version: 1, exportedAt: new Date().toISOString() };
  for (const t of TABLES) {
    const rows = await db.table(t).toArray();
    data[t] = t === 'settings' ? rows.filter((s: { key: string }) => !LOCAL_SETTINGS.has(s.key)) : rows;
  }
  const name = `trainees-backup-${todayISO()}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });

  if (!(await saveFile(file, 'גיבוי — המתאמנים שלי'))) return false;
  await setSetting('lastBackup', Date.now());
  return true;
}

/** Replaces all data with the content of a backup file (keeps this device's licence). */
export async function importBackup(file: File): Promise<void> {
  const data = JSON.parse(await file.text());
  if (data?.app !== APP_ID || !Array.isArray(data.members)) {
    throw new Error('זה לא נראה כמו קובץ גיבוי של האפליקציה.');
  }
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) {
      const table = db.table(t);
      if (t === 'settings') {
        const keep = (await table.toArray()).filter((s: { key: string }) => LOCAL_SETTINGS.has(s.key));
        await table.clear();
        await table.bulkAdd([...(data.settings ?? []).filter((s: { key: string }) => !LOCAL_SETTINGS.has(s.key)), ...keep]);
      } else {
        await table.clear();
        await table.bulkAdd(data[t] ?? []);
      }
    }
  });
  await setSetting('lastBackup', Date.now());
}

/** Hands a file to the user: the share sheet on a phone, a download elsewhere. False if dismissed. */
export async function saveFile(file: File, title: string): Promise<boolean> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return false;
      throw e;
    }
  } else {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return true;
}
