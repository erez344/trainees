import { verifyAsync } from '@noble/ed25519';
import { db, getSetting, setSetting, setWriteLock } from '../db';
import { daysBetween, todayISO } from '../lib/dates';
import { LIST_SALT, PUBLIC_KEY } from './publicKey';

/**
 * Licence
 * - The app runs only with an activation key signed by the owner, made for this one device.
 *   Checked on the phone itself, so sharing the link (or someone else's key) gives nothing.
 * - Keys are permanent by default (an end date is optional, e.g. for a trial).
 * - Remote switch-off: whenever the phone is online the app quietly reads status.json from its own site.
 *   The file holds only hashes of blocked device codes (plus decoys), so nobody can read who is on it.
 *   A blocked device turns read-only; data stays viewable and exportable.
 * - If the app couldn't read that file for CHECK_DAYS, it turns read-only until it can —
 *   so staying offline on purpose doesn't dodge a switch-off.
 */

export interface LicensePayload {
  v: number;
  /** customer name */
  n: string;
  /** device code */
  d: string;
  /** optional end date (YYYY-MM-DD, inclusive); missing = permanent */
  e?: string | null;
  /** issued */
  i: string;
}

export type LicenseStatus =
  | 'none'
  | 'ok'
  | 'checkSoon' // hasn't reached the site for a while
  | 'offline' // hasn't reached the site for CHECK_DAYS → read-only until it does
  | 'expiring'
  | 'grace'
  | 'expired'
  | 'revoked';

export interface LicenseState {
  status: LicenseStatus;
  deviceId: string;
  payload: LicensePayload | null;
  /** days until the end date (negative = past it); null = permanent */
  daysLeft: number | null;
  /** last successful check of the block list */
  lastCheck: string | null;
  /** days left before the offline lock */
  checkDaysLeft: number;
}

export const CHECK_DAYS = 30;
const CHECK_WARN = 7;
export const GRACE_DAYS = 7;
const WARN_DAYS = 7;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const fromB64url = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

export async function getDeviceId(): Promise<string> {
  let id = (await getSetting<string | null>('deviceId', null)) ?? localStorage.getItem('deviceId');
  if (!id) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
    id = `${chars.slice(0, 4)}-${chars.slice(4)}`;
  }
  // Kept in two places so clearing one doesn't change the device code.
  localStorage.setItem('deviceId', id);
  await setSetting('deviceId', id);
  return id;
}

/** Returns the payload if the key is genuine and made for this device. */
export async function verifyKey(key: string, deviceId: string): Promise<LicensePayload | null> {
  try {
    const [body, sig] = key.trim().replace(/\s+/g, '').split('.');
    if (!body || !sig) return null;
    const ok = await verifyAsync(fromB64url(sig), new TextEncoder().encode(body), fromB64url(PUBLIC_KEY));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as LicensePayload;
    if (payload.d !== deviceId) return null;
    if (payload.e && !/^\d{4}-\d{2}-\d{2}$/.test(payload.e)) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * "Today" that can't go backwards: setting the phone's clock back doesn't buy more offline days.
 */
async function trustedToday(): Promise<string> {
  const today = todayISO();
  const seen = await getSetting<string | null>('maxDate', null);
  if (!seen || today > seen) {
    await setSetting('maxDate', today);
    return today;
  }
  return seen;
}

export async function readLicense(): Promise<LicenseState> {
  const deviceId = await getDeviceId();
  const key = await getSetting<string | null>('license', null);
  const payload = key ? await verifyKey(key, deviceId) : null;
  const lastCheck = await getSetting<string | null>('lastCheck', null);
  const base = { deviceId, payload, lastCheck, daysLeft: null as number | null, checkDaysLeft: CHECK_DAYS };
  if (!payload) return { ...base, status: 'none' };

  const today = await trustedToday();
  const daysLeft = payload.e ? daysBetween(today, payload.e) : null;
  const checkDaysLeft = CHECK_DAYS - (lastCheck ? daysBetween(lastCheck, today) : 0);

  let status: LicenseStatus = 'ok';
  if (await getSetting('revoked', false)) status = 'revoked';
  else if (daysLeft != null && daysLeft < -GRACE_DAYS) status = 'expired';
  else if (checkDaysLeft < 0) status = 'offline';
  else if (daysLeft != null && daysLeft < 0) status = 'grace';
  else if (daysLeft != null && daysLeft <= WARN_DAYS) status = 'expiring';
  else if (checkDaysLeft <= CHECK_WARN) status = 'checkSoon';
  return { ...base, status, daysLeft, checkDaysLeft };
}

/** Saves a key if it's valid for this device. */
export async function activate(key: string): Promise<LicensePayload | null> {
  const deviceId = await getDeviceId();
  const payload = await verifyKey(key, deviceId);
  if (!payload) return null;
  await setSetting('license', key.trim().replace(/\s+/g, ''));
  // The offline count starts at activation (activating may itself happen offline).
  if (!(await getSetting<string | null>('lastCheck', null))) await setSetting('lastCheck', todayISO());
  return payload;
}

export const isLocked = (s: LicenseState) => s.status === 'expired' || s.status === 'revoked' || s.status === 'offline';

export function applyLock(s: LicenseState) {
  setWriteLock(s.status === 'none' || isLocked(s));
}

/** The form a device code takes in status.json: a salted SHA-256, shortened. */
export async function deviceHash(deviceId: string): Promise<string> {
  const data = new TextEncoder().encode(`${LIST_SALT}:${deviceId.trim().toUpperCase()}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Quietly reads the block list from the app's own site. Offline or failing → nothing changes. */
export async function checkStatus(deviceId: string): Promise<void> {
  if (!navigator.onLine) return;
  try {
    const res = await fetch(`./status.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as { h?: string[] };
    if (!Array.isArray(data.h)) return;
    const blocked = data.h.includes(await deviceHash(deviceId));
    if (blocked !== (await getSetting('revoked', false))) await setSetting('revoked', blocked);
    await setSetting('lastCheck', todayISO());
  } catch {
    /* offline or blocked — keep the last known answer */
  }
}

export const hasAnyData = async () => (await db.members.count()) > 0;
