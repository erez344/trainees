import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';

export interface Templates {
  pay: string;
  debt: string;
  nudge: string;
  punch: string;
}

export interface AppSettings {
  /** Shown in greetings and at the end of messages */
  signature: string;
  businessName: string;
  nutritionPrice: number;
  /** Day of the month on which the monthly payment reminder is due */
  payDay: number;
  /** Days after payDay until an unpaid month counts as a debt */
  graceDays: number;
  /** Days without attending (with a missed session) until the "we miss you" alert */
  absenceDays: number;
  templates: Templates;
}

export const DEFAULT_TEMPLATES: Templates = {
  pay: 'היי {שם},\nתזכורת לתשלום עבור חודש {חודש}:\n{פירוט}\n\nסה״כ לתשלום: {סכום}\n\nתודה!\n{חתימה}',
  debt: 'היי {שם},\nרק תזכורת קטנה — נשארה יתרה פתוחה של {סכום} ({חודשים}).\nאשמח להסדרה בהקדם, תודה!\n{חתימה}',
  nudge: 'היי {שם}, מה נשמע?\nשמנו לב שלא היית באימונים כבר {ימים} ימים — מתגעגעים!\nהכול בסדר? מחכים לראות אותך 💪\n{חתימה}',
  punch: 'היי {שם},\nבכרטיסייה שלך {נותרו}.\nרוצה לחדש? 🙂\n{חתימה}',
};

export const DEFAULT_SETTINGS: AppSettings = {
  signature: '',
  businessName: '',
  nutritionPrice: 150,
  payDay: 1,
  graceDays: 7,
  absenceDays: 7,
  templates: DEFAULT_TEMPLATES,
};

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[];

export async function loadSettings(): Promise<AppSettings> {
  const rows = await db.settings.bulkGet(KEYS);
  const s = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  rows.forEach((r, i) => {
    if (r && r.value !== undefined && r.value !== null) s[KEYS[i]] = r.value;
  });
  const out = s as unknown as AppSettings;
  out.templates = { ...DEFAULT_TEMPLATES, ...out.templates };
  return out;
}

export function useSettings(): AppSettings | undefined {
  return useLiveQuery(loadSettings);
}

export const saveSetting = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => db.settings.put({ key, value });
