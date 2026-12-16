import { createContext, useContext } from 'react';
import type { Charge, Group, Member, Payment, Session } from './db';
import type { LicenseState } from './license/license';

export type QueueKind = 'pay' | 'debt' | 'absent' | 'punch';

export type SheetSpec =
  | { type: 'session'; sessionId: number }
  | { type: 'sessionEdit'; session?: Session; date?: string; groupId?: number; memberId?: number }
  | { type: 'member'; memberId: number }
  | { type: 'attendance'; memberId: number }
  | { type: 'payHistory'; memberId: number }
  | { type: 'memberEdit'; member?: Member; groupId?: number; personal?: boolean }
  | { type: 'group'; groupId: number }
  | { type: 'groupEdit'; group?: Group }
  | { type: 'pickMembers'; groupId: number }
  | { type: 'payment'; memberId?: number }
  | { type: 'charge'; memberId: number; charge?: Charge }
  | { type: 'paymentEdit'; payment: Payment }
  | { type: 'personalNew'; memberId?: number }
  | { type: 'punch'; memberId: number }
  | { type: 'queue'; kind: QueueKind }
  | { type: 'settings' };

export interface ToastAction {
  label: string;
  run: () => void | Promise<void>;
}

export interface UI {
  open: (spec: SheetSpec) => void;
  close: () => void;
  toast: (text: string, action?: ToastAction) => void;
  goTo: (tab: Tab, date?: string) => void;
  license: LicenseState;
  refreshLicense: () => Promise<void>;
}

export type Tab = 'home' | 'schedule' | 'members' | 'payments';

export const UIContext = createContext<UI | null>(null);

export function useUI(): UI {
  const ui = useContext(UIContext);
  if (!ui) throw new Error('useUI outside provider');
  return ui;
}

/** Calm, distinguishable group colours that read well for any audience. */
export const GROUP_COLORS = ['#5f8a78', '#6b7fa3', '#b08d5b', '#a86b5c', '#8a7aa6', '#4f8b94', '#9a9a5a', '#7d8a8f'];
