import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Home,
  Users,
  Scale,
  Activity,
  User,
  Plus,
  ArrowUpRight,
  ArrowDownLeft,
  Search,
  Check,
  Clock,
  Wifi,
  WifiOff,
  RefreshCw,
  ChevronRight,
  ChevronLeft,
  X,
  Trash2,
  Receipt,
  Copy,
  Bell,
  FileSpreadsheet,
  FileText,
  Moon,
  Sun,
  UserPlus,
  KeyRound,
  Sparkles,
  ShieldCheck,
  LogOut,
  AlertCircle,
  SlidersHorizontal,
  ArrowRight,
  Tag,
  Building2,
  Utensils,
  Plane,
  ShoppingBag,
  Zap,
  Film,
  MoreHorizontal,
  Upload,
  RotateCcw,
  CheckCircle2,
} from 'lucide-react';
import {
  splitEquallyMinor,
  splitByPercentageMinor,
  computePersonBalances,
  simplifyGroupDebts,
} from './lib/finance';

// ============================================================================
// TYPES & DOMAIN MODEL (Integer Minor Units for All Financial Figures)
// ============================================================================

type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';

type SplitMethod =
  | 'equal_all'
  | 'equal_selected'
  | 'one_on_one'
  | 'custom'
  | 'percentage'
  | 'full_to_other';

type ExpenseCategory =
  | 'Dining'
  | 'Travel'
  | 'Groceries'
  | 'Utilities'
  | 'Rent'
  | 'Entertainment'
  | 'Shopping'
  | 'Other';

type SyncStatus = 'synced' | 'pending' | 'offline_local';

interface Person {
  id: string;
  name: string;
  email: string;
  initials: string;
  isCurrentUser?: boolean;
  addedDirectly?: boolean;
}

interface InviteCode {
  code: string;
  groupId: string;
  createdAt: string;
  redeemedBy?: string;
  redeemedAt?: string;
  expired: boolean;
}

interface Group {
  id: string;
  name: string;
  description: string;
  defaultCurrency: CurrencyCode;
  memberIds: string[];
  createdAt: string;
}

interface ExpenseShare {
  personId: string;
  shareMinor: number;
  percentage?: number;
}

interface Expense {
  id: string;
  clientMutationId: string;
  type: 'group' | 'individual';
  groupId?: string;
  description: string;
  amountMinor: number;
  currency: CurrencyCode;
  dateTime: string;
  category: ExpenseCategory;
  paidBy: string;
  splitMethod: SplitMethod;
  shares: ExpenseShare[];
  notes?: string;
  receiptName?: string;
  receiptDataUrl?: string;
  syncStatus: SyncStatus;
  deleted?: boolean;
  updatedAt: string;
}

interface Settlement {
  id: string;
  clientMutationId: string;
  fromPersonId: string;
  toPersonId: string;
  amountMinor: number;
  currency: CurrencyCode;
  groupId?: string;
  dateTime: string;
  methodNote: string;
  notes?: string;
  confirmed: boolean;
  confirmedAt?: string;
  syncStatus: SyncStatus;
}

interface ActivityItem {
  id: string;
  type:
    | 'expense_created'
    | 'expense_updated'
    | 'expense_deleted'
    | 'settlement_recorded'
    | 'settlement_confirmed'
    | 'group_created'
    | 'invite_redeemed'
    | 'person_added'
    | 'reminder_sent';
  title: string;
  subtitle: string;
  amountMinor?: number;
  currency?: CurrencyCode;
  timestamp: string;
  syncStatus: SyncStatus;
  relatedId?: string;
  category?: ExpenseCategory;
}

interface AppState {
  currentUser: Person;
  people: Person[];
  groups: Group[];
  inviteCodes: InviteCode[];
  expenses: Expense[];
  settlements: Settlement[];
  activities: ActivityItem[];
  exchangeRatesToINR: Record<CurrencyCode, number>;
  defaultCurrency: CurrencyCode;
  darkMode: boolean;
  isOffline: boolean;
  onboardingComplete: boolean;
  authenticated: boolean;
}

type MainTab = 'home' | 'groups' | 'balances' | 'activity' | 'profile';

type SubView =
  | { kind: 'none' }
  | { kind: 'people' }
  | { kind: 'person_detail'; personId: string }
  | { kind: 'group_detail'; groupId: string }
  | { kind: 'reports' }
  | { kind: 'settings' }
  | { kind: 'welcome' }
  | { kind: 'auth'; mode: 'login' | 'signup' };

// ============================================================================
// CURRENCY & FORMATTING UTILITIES (Zero Floating-Point Drift)
// ============================================================================

const CURRENCY_META: Record<
  CurrencyCode,
  { symbol: string; locale: string; label: string; minorFactor: number }
> = {
  INR: { symbol: '₹', locale: 'en-IN', label: 'Indian Rupee (INR)', minorFactor: 100 },
  USD: { symbol: '$', locale: 'en-US', label: 'US Dollar (USD)', minorFactor: 100 },
  EUR: { symbol: '€', locale: 'de-DE', label: 'Euro (EUR)', minorFactor: 100 },
  GBP: { symbol: '£', locale: 'en-GB', label: 'British Pound (GBP)', minorFactor: 100 },
};

const CURRENCIES: CurrencyCode[] = ['INR', 'USD', 'EUR', 'GBP'];

const CATEGORIES: ExpenseCategory[] = [
  'Dining',
  'Travel',
  'Groceries',
  'Utilities',
  'Rent',
  'Entertainment',
  'Shopping',
  'Other',
];

function formatMinor(
  amountMinor: number,
  currency: CurrencyCode,
  options?: { signed?: boolean; abs?: boolean }
): string {
  const meta = CURRENCY_META[currency];
  const sign = amountMinor < 0 ? '-' : amountMinor > 0 && options?.signed ? '+' : '';
  const absMinor = Math.abs(Math.round(amountMinor));
  const major = Math.floor(absMinor / meta.minorFactor);
  const minor = absMinor % meta.minorFactor;
  const formattedMajor = major.toLocaleString(meta.locale);
  const formattedMinor = minor.toString().padStart(2, '0');
  const prefix = options?.abs ? '' : sign;
  return `${prefix}${meta.symbol}${formattedMajor}.${formattedMinor}`;
}

function parseMajorToMinor(raw: string): number {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return 0;
  const parts = cleaned.split('.');
  const major = parseInt(parts[0] || '0', 10) || 0;
  const minorStr = (parts[1] || '').slice(0, 2).padEnd(2, '0');
  const minor = parseInt(minorStr, 10) || 0;
  return major * 100 + minor;
}

function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function generateInviteCode(groupName: string): string {
  const slug =
    groupName
      .replace(/[^A-Za-z]/g, '')
      .toUpperCase()
      .slice(0, 3) || 'GRP';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  for (let i = 0; i < 4; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  return `SF-${slug}-${rand}`;
}

// ============================================================================
// PHASE 3: PERSISTENT OFFLINE STORAGE (IndexedDB + LocalStorage Fallback)
// ============================================================================

const IDB_NAME = 'splitflow_offline_db';
const IDB_STORE = 'app_state';
const IDB_KEY = 'snapshot_v1';
const LS_FALLBACK_KEY = 'splitflow_state_v1';

async function saveStateToIndexedDB(state: AppState): Promise<void> {
  try {
    if (typeof indexedDB !== 'undefined') {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(state, IDB_KEY);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
        req.onerror = () => reject(req.error);
      });
      return;
    }
  } catch {
    // Fallback below
  }
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable
  }
}

async function loadStateFromIndexedDB(): Promise<AppState | null> {
  try {
    if (typeof indexedDB !== 'undefined') {
      const result = await new Promise<AppState | null>((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readonly');
          const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
          getReq.onsuccess = () => {
            db.close();
            resolve((getReq.result as AppState) || null);
          };
          getReq.onerror = () => {
            db.close();
            reject(getReq.error);
          };
        };
        req.onerror = () => reject(req.error);
      });
      if (result) return result;
    }
  } catch {
    // Fallback below
  }
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    return raw ? (JSON.parse(raw) as AppState) : null;
  } catch {
    return null;
  }
}

// ============================================================================
// REALISTIC DEMONSTRATION DATASET
// ============================================================================

function createInitialDemoState(): AppState {
  const me: Person = {
    id: 'p_me',
    name: 'Aarav Mehta',
    email: 'aarav.mehta@example.com',
    initials: 'AM',
    isCurrentUser: true,
  };

  const people: Person[] = [
    me,
    { id: 'p_rohan', name: 'Rohan Kulkarni', email: 'rohan.k@example.com', initials: 'RK', addedDirectly: true },
    { id: 'p_ananya', name: 'Ananya Desai', email: 'ananya.d@example.com', initials: 'AD', addedDirectly: true },
    { id: 'p_kabir', name: 'Kabir Shah', email: 'kabir.shah@example.com', initials: 'KS', addedDirectly: true },
    { id: 'p_meera', name: 'Meera Nair', email: 'meera.nair@example.com', initials: 'MN', addedDirectly: true },
    { id: 'p_dev', name: 'Devika Joshi', email: 'devika.j@example.com', initials: 'DJ', addedDirectly: false },
  ];

  const groups: Group[] = [
    {
      id: 'g_goa',
      name: 'Goa Winter Retreat',
      description: 'Assagao villa stay, coastal dinners & scooter rentals',
      defaultCurrency: 'INR',
      memberIds: ['p_me', 'p_rohan', 'p_ananya', 'p_kabir'],
      createdAt: '2026-12-01T10:00:00+05:30',
    },
    {
      id: 'g_bandra',
      name: 'Bandra Flat 402',
      description: 'Monthly electricity, fiber & household essentials',
      defaultCurrency: 'INR',
      memberIds: ['p_me', 'p_rohan', 'p_meera'],
      createdAt: '2026-10-15T09:00:00+05:30',
    },
    {
      id: 'g_london',
      name: 'London Design Week',
      description: 'Shoreditch apartment, rail passes & studio meals',
      defaultCurrency: 'GBP',
      memberIds: ['p_me', 'p_ananya', 'p_dev'],
      createdAt: '2026-11-10T14:30:00+05:30',
    },
  ];

  const inviteCodes: InviteCode[] = [
    {
      code: 'SF-GOA-7K2M',
      groupId: 'g_goa',
      createdAt: '2026-12-02T11:00:00+05:30',
      expired: false,
    },
    {
      code: 'SF-GOA-3P9Q',
      groupId: 'g_goa',
      createdAt: '2026-12-01T10:05:00+05:30',
      redeemedBy: 'Kabir Shah',
      redeemedAt: '2026-12-01T10:42:00+05:30',
      expired: true,
    },
    {
      code: 'SF-LON-48X9',
      groupId: 'g_london',
      createdAt: '2026-11-11T16:00:00+05:30',
      expired: false,
    },
  ];

  const expenses: Expense[] = [
    {
      id: 'exp_1',
      clientMutationId: 'mut_exp_1',
      type: 'group',
      groupId: 'g_goa',
      description: 'Assagao Villa Deposit (3 nights)',
      amountMinor: 3600000,
      currency: 'INR',
      dateTime: '2026-12-12T14:20:00+05:30',
      category: 'Travel',
      paidBy: 'p_me',
      splitMethod: 'equal_all',
      shares: splitEquallyMinor(3600000, ['p_me', 'p_rohan', 'p_ananya', 'p_kabir']),
      notes: 'Paid 50% advance via bank transfer',
      syncStatus: 'synced',
      updatedAt: '2026-12-12T14:20:00+05:30',
    },
    {
      id: 'exp_2',
      clientMutationId: 'mut_exp_2',
      type: 'group',
      groupId: 'g_goa',
      description: 'Dinner at Gunpowder, Assagao',
      amountMinor: 642000,
      currency: 'INR',
      dateTime: '2026-12-13T21:45:00+05:30',
      category: 'Dining',
      paidBy: 'p_ananya',
      splitMethod: 'equal_all',
      shares: splitEquallyMinor(642000, ['p_me', 'p_rohan', 'p_ananya', 'p_kabir']),
      notes: 'Includes service charge',
      syncStatus: 'synced',
      updatedAt: '2026-12-13T21:45:00+05:30',
    },
    {
      id: 'exp_3',
      clientMutationId: 'mut_exp_3',
      type: 'group',
      groupId: 'g_bandra',
      description: 'Electricity & Fiber Broadband',
      amountMinor: 549000,
      currency: 'INR',
      dateTime: '2026-12-10T11:15:00+05:30',
      category: 'Utilities',
      paidBy: 'p_meera',
      splitMethod: 'equal_all',
      shares: splitEquallyMinor(549000, ['p_me', 'p_rohan', 'p_meera']),
      notes: 'December billing cycle',
      syncStatus: 'synced',
      updatedAt: '2026-12-10T11:15:00+05:30',
    },
    {
      id: 'exp_4',
      clientMutationId: 'mut_exp_4',
      type: 'individual',
      description: 'Blue Tokai coffee & sourdough',
      amountMinor: 118000,
      currency: 'INR',
      dateTime: '2026-12-14T10:30:00+05:30',
      category: 'Dining',
      paidBy: 'p_me',
      splitMethod: 'one_on_one',
      shares: splitEquallyMinor(118000, ['p_me', 'p_kabir']),
      notes: 'Morning catch-up in Pali Hill',
      syncStatus: 'synced',
      updatedAt: '2026-12-14T10:30:00+05:30',
    },
    {
      id: 'exp_5',
      clientMutationId: 'mut_exp_5',
      type: 'individual',
      description: 'NCPA Jazz Evening tickets',
      amountMinor: 480000,
      currency: 'INR',
      dateTime: '2026-12-11T19:00:00+05:30',
      category: 'Entertainment',
      paidBy: 'p_rohan',
      splitMethod: 'full_to_other',
      shares: [{ personId: 'p_me', shareMinor: 480000 }],
      notes: 'Two guest passes booked by Rohan',
      syncStatus: 'synced',
      updatedAt: '2026-12-11T19:00:00+05:30',
    },
    {
      id: 'exp_6',
      clientMutationId: 'mut_exp_6',
      type: 'group',
      groupId: 'g_london',
      description: 'Heathrow Express & Oyster cards',
      amountMinor: 14400,
      currency: 'GBP',
      dateTime: '2026-11-18T16:10:00+05:30',
      category: 'Travel',
      paidBy: 'p_me',
      splitMethod: 'equal_all',
      shares: splitEquallyMinor(14400, ['p_me', 'p_ananya', 'p_dev']),
      syncStatus: 'synced',
      updatedAt: '2026-11-18T16:10:00+05:30',
    },
    {
      id: 'exp_7',
      clientMutationId: 'mut_exp_7',
      type: 'individual',
      description: 'Figma & Linear annual seats',
      amountMinor: 9600,
      currency: 'USD',
      dateTime: '2026-12-08T15:00:00+05:30',
      category: 'Other',
      paidBy: 'p_me',
      splitMethod: 'one_on_one',
      shares: splitEquallyMinor(9600, ['p_me', 'p_kabir']),
      notes: 'Shared studio workspace tools',
      syncStatus: 'synced',
      updatedAt: '2026-12-08T15:00:00+05:30',
    },
  ];

  const settlements: Settlement[] = [
    {
      id: 'st_1',
      clientMutationId: 'mut_st_1',
      fromPersonId: 'p_kabir',
      toPersonId: 'p_me',
      amountMinor: 450000,
      currency: 'INR',
      groupId: 'g_goa',
      dateTime: '2026-12-14T18:05:00+05:30',
      methodNote: 'Bank transfer (NEFT)',
      notes: 'Partial settlement for Goa villa',
      confirmed: false,
      syncStatus: 'synced',
    },
  ];

  const activities: ActivityItem[] = [
    {
      id: 'act_1',
      type: 'settlement_recorded',
      title: 'Kabir Shah logged a partial settlement',
      subtitle: 'Goa Winter Retreat · Waiting for your confirmation',
      amountMinor: 450000,
      currency: 'INR',
      timestamp: '2026-12-14T18:05:00+05:30',
      syncStatus: 'synced',
      relatedId: 'st_1',
    },
    {
      id: 'act_2',
      type: 'expense_created',
      title: 'You added Blue Tokai coffee & sourdough',
      subtitle: '1-on-1 with Kabir Shah · Split equally',
      amountMinor: 118000,
      currency: 'INR',
      timestamp: '2026-12-14T10:30:00+05:30',
      syncStatus: 'synced',
      relatedId: 'exp_4',
      category: 'Dining',
    },
    {
      id: 'act_3',
      type: 'expense_created',
      title: 'Ananya Desai added Dinner at Gunpowder',
      subtitle: 'Goa Winter Retreat · Split 4 ways',
      amountMinor: 642000,
      currency: 'INR',
      timestamp: '2026-12-13T21:45:00+05:30',
      syncStatus: 'synced',
      relatedId: 'exp_2',
      category: 'Dining',
    },
    {
      id: 'act_4',
      type: 'expense_created',
      title: 'You added Assagao Villa Deposit (3 nights)',
      subtitle: 'Goa Winter Retreat · Split 4 ways',
      amountMinor: 3600000,
      currency: 'INR',
      timestamp: '2026-12-12T14:20:00+05:30',
      syncStatus: 'synced',
      relatedId: 'exp_1',
      category: 'Travel',
    },
    {
      id: 'act_5',
      type: 'expense_created',
      title: 'Rohan Kulkarni added NCPA Jazz Evening tickets',
      subtitle: '1-on-1 · Full amount assigned to you',
      amountMinor: 480000,
      currency: 'INR',
      timestamp: '2026-12-11T19:00:00+05:30',
      syncStatus: 'synced',
      relatedId: 'exp_5',
      category: 'Entertainment',
    },
    {
      id: 'act_6',
      type: 'invite_redeemed',
      title: 'Kabir Shah joined Goa Winter Retreat',
      subtitle: 'Single-use code SF-GOA-3P9Q redeemed & expired',
      timestamp: '2026-12-01T10:42:00+05:30',
      syncStatus: 'synced',
    },
  ];

  return {
    currentUser: me,
    people,
    groups,
    inviteCodes,
    expenses,
    settlements,
    activities,
    exchangeRatesToINR: {
      INR: 1,
      USD: 84.5,
      EUR: 91.2,
      GBP: 107.4,
    },
    defaultCurrency: 'INR',
    darkMode: false,
    isOffline: false,
    onboardingComplete: true,
    authenticated: true,
  };
}

// ============================================================================
// DESIGN SYSTEM HELPERS (Buttons, Avatars, Icons)
// ============================================================================

function getBtnClasses(dk: boolean) {
  return {
    primary:
      'min-h-[44px] px-5 py-2.5 rounded-lg bg-[#12263A] hover:bg-[#0B1A29] active:scale-[0.985] text-[#F7F8FA] text-sm font-semibold tracking-[-0.01em] inline-flex items-center justify-center gap-2 shadow-sm hover:shadow transition-colors transition-transform duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12263A]/50 focus-visible:ring-offset-2',
    primaryLight:
      'min-h-[44px] px-5 py-2.5 rounded-lg bg-[#F7F8FA] hover:bg-white active:scale-[0.985] text-[#12263A] text-sm font-semibold tracking-[-0.01em] inline-flex items-center justify-center gap-2 shadow-sm transition-colors transition-transform duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F7F8FA]/60',
    secondary: dk
      ? 'min-h-[42px] px-4 py-2 rounded-lg bg-[#1B293E] hover:bg-[#23354F] active:scale-[0.985] text-[#F4F7FB] border border-[#2E415C] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors transition-transform duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34D399]/40'
      : 'min-h-[42px] px-4 py-2 rounded-lg bg-white hover:bg-[#EFF3F8] active:scale-[0.985] text-[#0F172A] border border-[#CBD5E1] hover:border-[#12263A]/40 text-sm font-medium inline-flex items-center justify-center gap-2 shadow-[0_1px_2px_rgba(23,56,46,0.04)] transition-colors transition-transform duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12263A]/30',
    danger:
      'min-h-[40px] px-4 py-2 rounded-lg bg-[#C2413B] hover:bg-[#A3322D] active:scale-[0.985] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors transition-transform duration-150 cursor-pointer',
    subtleSm: dk
      ? 'min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1B283C] hover:bg-[#23354F] active:scale-[0.98] text-[#E2E8F0] border border-[#2B3C56] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors transition-transform duration-150 cursor-pointer'
      : 'min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F7F8FA] hover:bg-[#E5EAF2] active:scale-[0.98] text-[#0F172A] border border-[#D5DCE6] hover:border-[#12263A]/30 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors transition-transform duration-150 cursor-pointer',
    primarySm:
      'min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#12263A] hover:bg-[#0B1A29] active:scale-[0.98] text-[#F7F8FA] text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors transition-transform duration-150 cursor-pointer',
  };
}

function CategoryIcon({ category, className = 'w-4 h-4' }: { category: ExpenseCategory; className?: string }) {
  switch (category) {
    case 'Dining':
      return <Utensils className={className} />;
    case 'Travel':
      return <Plane className={className} />;
    case 'Groceries':
      return <ShoppingBag className={className} />;
    case 'Utilities':
      return <Zap className={className} />;
    case 'Rent':
      return <Building2 className={className} />;
    case 'Entertainment':
      return <Film className={className} />;
    case 'Shopping':
      return <Tag className={className} />;
    default:
      return <MoreHorizontal className={className} />;
  }
}

function Avatar({
  initials,
  darkMode,
  highlight = false,
  size = 'md',
}: {
  initials: string;
  darkMode: boolean;
  highlight?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dims =
    size === 'sm' ? 'w-9 h-9 text-xs' : size === 'lg' ? 'w-12 h-12 text-base' : 'w-10 h-10 text-sm';
  const colors = highlight
    ? 'bg-[#12263A] text-[#F7F8FA] border border-[#12263A]'
    : darkMode
    ? 'bg-[#1E2D42] text-[#99D5C9] border border-[#2D3F59]'
    : 'bg-[#E6F4F1] text-[#12263A] border border-[#C8DAEC]';
  return (
    <div
      className={`${dims} ${colors} rounded-lg flex items-center justify-center font-semibold shrink-0 select-none tracking-tight`}
    >
      {initials}
    </div>
  );
}

// ============================================================================
// MAIN APPLICATION
// ============================================================================

export default function App() {
  const [state, setState] = useState<AppState>(() => createInitialDemoState());
  const [storageReady, setStorageReady] = useState(false);
  const [activeTab, setActiveTab] = useState<MainTab>('home');
  const [subView, setSubView] = useState<SubView>({ kind: 'none' });
  const [selectedCurrency, setSelectedCurrency] = useState<CurrencyCode>('INR');

  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [expensePrefill, setExpensePrefill] = useState<{
    type?: 'group' | 'individual';
    groupId?: string;
    personId?: string;
    currency?: CurrencyCode;
  }>({});

  const [settlementModalOpen, setSettlementModalOpen] = useState(false);
  const [settlementPrefill, setSettlementPrefill] = useState<{
    fromPersonId?: string;
    toPersonId?: string;
    amountMinor?: number;
    currency?: CurrencyCode;
    groupId?: string;
  }>({});

  const [groupModalOpen, setGroupModalOpen] = useState<'create' | 'join' | null>(null);
  const [addPersonModalOpen, setAddPersonModalOpen] = useState(false);
  const [receiptViewer, setReceiptViewer] = useState<{ name: string; dataUrl: string } | null>(null);

  const [toast, setToast] = useState<{ message: string; tone?: 'default' | 'error' } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((message: string, tone: 'default' | 'error' = 'default') => {
    setToast({ message, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Load Editorial Serif (Newsreader) + Crisp Geometric Sans (Plus Jakarta Sans)
  useEffect(() => {
    const linkId = 'splitflow-google-fonts-v2';
    if (!document.getElementById(linkId)) {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href =
        'https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;1,6..72,400&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap';
      document.head.appendChild(link);
    }
    const styleId = 'splitflow-editorial-styles-v2';
    if (!document.getElementById(styleId)) {
      const style = document.createElement('style');
      style.id = styleId;
      style.textContent = `
        body {
          font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        .font-editorial {
          font-family: 'Newsreader', Georgia, serif;
          font-optical-sizing: auto;
        }
        .tabular {
          font-variant-numeric: tabular-nums;
        }
        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
        }
        @media print {
          .no-print { display: none !important; }
          body { background: #FFFFFF !important; color: #0F172A !important; }
        }
      `;
      document.head.appendChild(style);
    }
  }, []);

  // Hydrate from IndexedDB
  useEffect(() => {
    let active = true;
    loadStateFromIndexedDB().then((saved) => {
      if (!active) return;
      if (saved && saved.currentUser && Array.isArray(saved.expenses)) {
        setState(saved);
        setSelectedCurrency(saved.defaultCurrency || 'INR');
      }
      setStorageReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    saveStateToIndexedDB(state);
  }, [state, storageReady]);

  useEffect(() => {
    const onOffline = () => {
      setState((prev) => ({ ...prev, isOffline: true }));
      showToast('You are offline. New entries will save locally and sync later.');
    };
    const onOnline = () => {
      setState((prev) => ({ ...prev, isOffline: false }));
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [showToast]);

  const pendingSyncCount = useMemo(() => {
    const expPending = state.expenses.filter((e) => e.syncStatus !== 'synced').length;
    const stPending = state.settlements.filter((s) => s.syncStatus !== 'synced').length;
    return expPending + stPending;
  }, [state.expenses, state.settlements]);

  const runLocalSync = useCallback(() => {
    if (state.isOffline) {
      showToast('Reconnect to the internet to sync pending entries.', 'error');
      return;
    }
    if (pendingSyncCount === 0) {
      showToast('Everything is saved and up to date.');
      return;
    }
    setState((prev) => ({
      ...prev,
      expenses: prev.expenses.map((e) => ({ ...e, syncStatus: 'synced' })),
      settlements: prev.settlements.map((s) => ({ ...s, syncStatus: 'synced' })),
      activities: prev.activities.map((a) => ({ ...a, syncStatus: 'synced' })),
    }));
    showToast(`Synced ${pendingSyncCount} offline ${pendingSyncCount > 1 ? 'entries' : 'entry'}.`);
  }, [state.isOffline, pendingSyncCount, showToast]);

  useEffect(() => {
    if (!state.isOffline && pendingSyncCount > 0) {
      const t = window.setTimeout(() => {
        runLocalSync();
      }, 900);
      return () => window.clearTimeout(t);
    }
  }, [state.isOffline, pendingSyncCount, runLocalSync]);

  const personMap = useMemo(() => {
    const map: Record<string, Person> = {};
    for (const p of state.people) map[p.id] = p;
    return map;
  }, [state.people]);

  const groupMap = useMemo(() => {
    const map: Record<string, Group> = {};
    for (const g of state.groups) map[g.id] = g;
    return map;
  }, [state.groups]);

  const overallBalances = useMemo(
    () =>
      computePersonBalances(state.currentUser.id, state.expenses, state.settlements, {
        scope: 'all',
        currency: selectedCurrency,
      }),
    [state.currentUser.id, state.expenses, state.settlements, selectedCurrency]
  );

  const summaryTotals = useMemo(() => {
    let receivable = 0;
    let payable = 0;
    let receivablePeople = 0;
    let payablePeople = 0;
    for (const val of Object.values(overallBalances)) {
      if (val > 0) {
        receivable += val;
        receivablePeople++;
      } else if (val < 0) {
        payable += Math.abs(val);
        payablePeople++;
      }
    }
    return {
      receivable,
      payable,
      net: receivable - payable,
      receivablePeople,
      payablePeople,
    };
  }, [overallBalances]);

  const activeCurrencies = useMemo(() => {
    const set = new Set<CurrencyCode>([state.defaultCurrency]);
    state.expenses.filter((e) => !e.deleted).forEach((e) => set.add(e.currency));
    state.settlements.forEach((s) => set.add(s.currency));
    return CURRENCIES.filter((c) => set.has(c));
  }, [state.expenses, state.settlements, state.defaultCurrency]);

  const copyText = (text: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
        return;
      }
    } catch {
      // Fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      // Ignore
    }
  };

  // ============================================================================
  // MUTATIONS
  // ============================================================================

  const handleSaveExpense = useCallback(
    (draft: Omit<Expense, 'id' | 'clientMutationId' | 'syncStatus' | 'updatedAt'>, existingId?: string) => {
      const now = new Date().toISOString();
      const syncStatus: SyncStatus = state.isOffline ? 'pending' : 'synced';

      setState((prev) => {
        if (existingId) {
          const updatedExpenses = prev.expenses.map((e) =>
            e.id === existingId ? { ...e, ...draft, syncStatus, updatedAt: now } : e
          );
          const act: ActivityItem = {
            id: generateId('act'),
            type: 'expense_updated',
            title: `Updated "${draft.description}"`,
            subtitle:
              draft.type === 'group' && draft.groupId
                ? `${prev.groups.find((g) => g.id === draft.groupId)?.name || 'Group'} · Edited`
                : '1-on-1 expense · Edited',
            amountMinor: draft.amountMinor,
            currency: draft.currency,
            timestamp: now,
            syncStatus,
            relatedId: existingId,
            category: draft.category,
          };
          return {
            ...prev,
            expenses: updatedExpenses,
            activities: [act, ...prev.activities],
          };
        } else {
          const newId = generateId('exp');
          const newExpense: Expense = {
            ...draft,
            id: newId,
            clientMutationId: generateId('mut'),
            syncStatus,
            updatedAt: now,
          };
          const payerName =
            draft.paidBy === prev.currentUser.id
              ? 'You'
              : prev.people.find((p) => p.id === draft.paidBy)?.name || 'Member';
          const act: ActivityItem = {
            id: generateId('act'),
            type: 'expense_created',
            title: `${payerName} added ${draft.description}`,
            subtitle:
              draft.type === 'group' && draft.groupId
                ? `${prev.groups.find((g) => g.id === draft.groupId)?.name || 'Group'} · ${draft.shares.length} people`
                : `1-on-1 · ${draft.shares.length} people`,
            amountMinor: draft.amountMinor,
            currency: draft.currency,
            timestamp: now,
            syncStatus,
            relatedId: newId,
            category: draft.category,
          };
          return {
            ...prev,
            expenses: [newExpense, ...prev.expenses],
            activities: [act, ...prev.activities],
          };
        }
      });

      setSelectedCurrency(draft.currency);
      setExpenseModalOpen(false);
      setEditingExpense(null);
      showToast(
        existingId
          ? state.isOffline
            ? 'Changes saved offline — will sync automatically.'
            : 'Expense updated.'
          : state.isOffline
          ? 'Saved offline — queued for automatic sync.'
          : 'Expense added to your ledger.'
      );
    },
    [state.isOffline, showToast]
  );

  const handleDeleteExpense = useCallback(
    (expense: Expense) => {
      const now = new Date().toISOString();
      const syncStatus: SyncStatus = state.isOffline ? 'pending' : 'synced';
      setState((prev) => ({
        ...prev,
        expenses: prev.expenses.map((e) =>
          e.id === expense.id ? { ...e, deleted: true, syncStatus, updatedAt: now } : e
        ),
        activities: [
          {
            id: generateId('act'),
            type: 'expense_deleted',
            title: `Removed "${expense.description}"`,
            subtitle:
              expense.type === 'group' && expense.groupId
                ? `${prev.groups.find((g) => g.id === expense.groupId)?.name || 'Group'} · Balances recalculated`
                : '1-on-1 expense · Balances recalculated',
            amountMinor: expense.amountMinor,
            currency: expense.currency,
            timestamp: now,
            syncStatus,
            relatedId: expense.id,
            category: expense.category,
          },
          ...prev.activities,
        ],
      }));
      setExpenseModalOpen(false);
      setEditingExpense(null);
      showToast('Expense removed and logged to Activity.');
    },
    [state.isOffline, showToast]
  );

  const handleRecordSettlement = useCallback(
    (draft: {
      fromPersonId: string;
      toPersonId: string;
      amountMinor: number;
      currency: CurrencyCode;
      groupId?: string;
      methodNote: string;
      notes?: string;
    }) => {
      const now = new Date().toISOString();
      const syncStatus: SyncStatus = state.isOffline ? 'pending' : 'synced';
      const newId = generateId('st');
      const autoConfirmed = draft.toPersonId === state.currentUser.id;
      const newSettlement: Settlement = {
        id: newId,
        clientMutationId: generateId('mut'),
        ...draft,
        dateTime: now,
        confirmed: autoConfirmed,
        confirmedAt: autoConfirmed ? now : undefined,
        syncStatus,
      };
      const fromName =
        draft.fromPersonId === state.currentUser.id
          ? 'You'
          : personMap[draft.fromPersonId]?.name || 'Member';
      const toName =
        draft.toPersonId === state.currentUser.id
          ? 'you'
          : personMap[draft.toPersonId]?.name || 'Member';

      setState((prev) => ({
        ...prev,
        settlements: [newSettlement, ...prev.settlements],
        activities: [
          {
            id: generateId('act'),
            type: 'settlement_recorded',
            title: `${fromName} settled with ${toName}`,
            subtitle: `${draft.methodNote} · ${autoConfirmed ? 'Confirmed' : 'Waiting for confirmation'}`,
            amountMinor: draft.amountMinor,
            currency: draft.currency,
            timestamp: now,
            syncStatus,
            relatedId: newId,
          },
          ...prev.activities,
        ],
      }));
      setSettlementModalOpen(false);
      showToast(
        state.isOffline
          ? 'Settlement saved offline — will sync automatically.'
          : 'Settlement recorded.'
      );
    },
    [state.isOffline, state.currentUser.id, personMap, showToast]
  );

  const handleConfirmSettlement = useCallback(
    (settlementId: string) => {
      const now = new Date().toISOString();
      const syncStatus: SyncStatus = state.isOffline ? 'pending' : 'synced';
      const target = state.settlements.find((s) => s.id === settlementId);
      if (!target || target.confirmed) return;

      setState((prev) => ({
        ...prev,
        settlements: prev.settlements.map((s) =>
          s.id === settlementId ? { ...s, confirmed: true, confirmedAt: now, syncStatus } : s
        ),
        activities: [
          {
            id: generateId('act'),
            type: 'settlement_confirmed',
            title: `Confirmed receipt from ${personMap[target.fromPersonId]?.name || 'Member'}`,
            subtitle: `${target.methodNote} · Marked as received`,
            amountMinor: target.amountMinor,
            currency: target.currency,
            timestamp: now,
            syncStatus,
            relatedId: settlementId,
          },
          ...prev.activities,
        ],
      }));
      showToast('Receipt confirmed.');
    },
    [state.isOffline, state.settlements, personMap, showToast]
  );

  const handleCreateGroup = useCallback(
    (name: string, description: string, defaultCurrency: CurrencyCode, memberIds: string[]) => {
      const now = new Date().toISOString();
      const groupId = generateId('g');
      const allMembers = Array.from(new Set([state.currentUser.id, ...memberIds]));
      const inviteCode: InviteCode = {
        code: generateInviteCode(name),
        groupId,
        createdAt: now,
        expired: false,
      };
      setState((prev) => ({
        ...prev,
        groups: [
          {
            id: groupId,
            name: name.trim(),
            description: description.trim(),
            defaultCurrency,
            memberIds: allMembers,
            createdAt: now,
          },
          ...prev.groups,
        ],
        inviteCodes: [inviteCode, ...prev.inviteCodes],
        activities: [
          {
            id: generateId('act'),
            type: 'group_created',
            title: `Created "${name.trim()}"`,
            subtitle: `${allMembers.length} members · Single-use code ${inviteCode.code}`,
            timestamp: now,
            syncStatus: prev.isOffline ? 'pending' : 'synced',
            relatedId: groupId,
          },
          ...prev.activities,
        ],
      }));
      setGroupModalOpen(null);
      setSubView({ kind: 'group_detail', groupId });
      showToast(`Group created. Share invite code ${inviteCode.code}.`);
    },
    [state.currentUser.id, showToast]
  );

  const handleRedeemInvite = useCallback(
    (rawCode: string): { ok: boolean; message: string } => {
      if (state.isOffline) {
        return {
          ok: false,
          message: 'Go back online to verify and redeem an invitation code.',
        };
      }
      const code = rawCode.trim().toUpperCase();
      const found = state.inviteCodes.find((c) => c.code === code);
      if (!found) {
        return {
          ok: false,
          message: 'Code not recognized. Try active demo code SF-LON-48X9 or SF-GOA-7K2M.',
        };
      }
      if (found.expired) {
        return {
          ok: false,
          message: `This single-use code has already expired${found.redeemedBy ? ` (redeemed by ${found.redeemedBy})` : ''}.`,
        };
      }
      const now = new Date().toISOString();
      const group = state.groups.find((g) => g.id === found.groupId);
      setState((prev) => ({
        ...prev,
        inviteCodes: prev.inviteCodes.map((c) =>
          c.code === code
            ? { ...c, expired: true, redeemedBy: prev.currentUser.name, redeemedAt: now }
            : c
        ),
        groups: prev.groups.map((g) =>
          g.id === found.groupId && !g.memberIds.includes(prev.currentUser.id)
            ? { ...g, memberIds: [...g.memberIds, prev.currentUser.id] }
            : g
        ),
        activities: [
          {
            id: generateId('act'),
            type: 'invite_redeemed',
            title: `Redeemed invite code ${code}`,
            subtitle: `Joined ${group?.name || 'group'} · Code expired automatically`,
            timestamp: now,
            syncStatus: 'synced',
            relatedId: found.groupId,
          },
          ...prev.activities,
        ],
      }));
      setGroupModalOpen(null);
      if (group) setSubView({ kind: 'group_detail', groupId: group.id });
      showToast(`Joined ${group?.name || 'group'}. Code ${code} is now expired.`);
      return { ok: true, message: 'Redeemed.' };
    },
    [state.isOffline, state.inviteCodes, state.groups, showToast]
  );

  const handleGenerateInviteForGroup = useCallback(
    (groupId: string) => {
      const group = groupMap[groupId];
      if (!group) return;
      const newCode: InviteCode = {
        code: generateInviteCode(group.name),
        groupId,
        createdAt: new Date().toISOString(),
        expired: false,
      };
      setState((prev) => ({
        ...prev,
        inviteCodes: [newCode, ...prev.inviteCodes],
      }));
      showToast(`New single-use code ready: ${newCode.code}`);
    },
    [groupMap, showToast]
  );

  const handleAddPerson = useCallback(
    (name: string, email: string) => {
      const cleanName = name.trim();
      const parts = cleanName.split(/\s+/);
      const initials =
        parts.length >= 2
          ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
          : cleanName.slice(0, 2).toUpperCase();
      const newPerson: Person = {
        id: generateId('p'),
        name: cleanName,
        email: email.trim(),
        initials,
        addedDirectly: true,
      };
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        people: [...prev.people, newPerson],
        activities: [
          {
            id: generateId('act'),
            type: 'person_added',
            title: `Added ${cleanName} to People`,
            subtitle: 'Ready for direct 1-on-1 expense tracking',
            timestamp: now,
            syncStatus: prev.isOffline ? 'pending' : 'synced',
            relatedId: newPerson.id,
          },
          ...prev.activities,
        ],
      }));
      setAddPersonModalOpen(false);
      showToast(`${cleanName} added to your People list.`);
    },
    [showToast]
  );

  const handleSendReminder = useCallback(
    (person: Person, amountMinor: number, currency: CurrencyCode) => {
      const msg = `Hi ${person.name.split(' ')[0]}, quick nudge from SplitFlow — our open balance is ${formatMinor(
        amountMinor,
        currency,
        { abs: true }
      )}. Let me know whenever you settle so I can mark it confirmed.`;
      copyText(msg);
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        activities: [
          {
            id: generateId('act'),
            type: 'reminder_sent',
            title: `Copied payment reminder for ${person.name}`,
            subtitle: `Open balance of ${formatMinor(amountMinor, currency, { abs: true })}`,
            amountMinor: Math.abs(amountMinor),
            currency,
            timestamp: now,
            syncStatus: prev.isOffline ? 'pending' : 'synced',
            relatedId: person.id,
          },
          ...prev.activities,
        ],
      }));
      showToast(`Friendly reminder copied for ${person.name.split(' ')[0]}.`);
    },
    [showToast]
  );

  const openAddExpense = (prefill?: typeof expensePrefill) => {
    setEditingExpense(null);
    setExpensePrefill(prefill || {});
    setExpenseModalOpen(true);
  };

  const openEditExpense = (expense: Expense) => {
    setEditingExpense(expense);
    setExpensePrefill({});
    setExpenseModalOpen(true);
  };

  const openSettlement = (prefill?: typeof settlementPrefill) => {
    setSettlementPrefill(prefill || {});
    setSettlementModalOpen(true);
  };

  const navigateTab = (tab: MainTab) => {
    setActiveTab(tab);
    setSubView({ kind: 'none' });
  };

  // ============================================================================
  // REFINED COLOR TOKENS
  // ============================================================================

  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgPage = dk ? 'bg-[#0B111B] text-[#F4F7FB]' : 'bg-[#F7F8FA] text-[#0F172A]';
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';
  const payableText = dk ? 'text-[#F87171]' : 'text-[#C2413B]';

  if (subView.kind === 'welcome') {
    return (
      <WelcomeScreen
        darkMode={dk}
        onContinueDemo={() => setSubView({ kind: 'none' })}
        onOpenAuth={(mode) => setSubView({ kind: 'auth', mode })}
      />
    );
  }

  if (subView.kind === 'auth') {
    return (
      <AuthScreen
        mode={subView.mode}
        darkMode={dk}
        isOffline={state.isOffline}
        inviteCodes={state.inviteCodes}
        onSwitchMode={(mode) => setSubView({ kind: 'auth', mode })}
        onBack={() => setSubView({ kind: 'welcome' })}
        onRedeemAndRegister={(code, name, email) => {
          const res = handleRedeemInvite(code);
          if (!res.ok) return res;
          setState((prev) => ({
            ...prev,
            authenticated: true,
            currentUser: {
              ...prev.currentUser,
              name: name || prev.currentUser.name,
              email: email || prev.currentUser.email,
              initials: (name || prev.currentUser.name)
                .split(/\s+/)
                .map((w) => w[0])
                .join('')
                .toUpperCase()
                .slice(0, 2),
            },
          }));
          return { ok: true, message: 'Account created and invite redeemed.' };
        }}
        onComplete={(name, email) => {
          setState((prev) => ({
            ...prev,
            authenticated: true,
            currentUser: {
              ...prev.currentUser,
              name: name || prev.currentUser.name,
              email: email || prev.currentUser.email,
              initials: (name || prev.currentUser.name)
                .split(/\s+/)
                .map((w) => w[0])
                .join('')
                .toUpperCase()
                .slice(0, 2),
            },
            people: prev.people.map((p) =>
              p.id === prev.currentUser.id
                ? { ...p, name: name || p.name, email: email || p.email }
                : p
            ),
          }));
          setSubView({ kind: 'none' });
          setActiveTab('home');
          showToast('Signed into your workspace.');
        }}
      />
    );
  }

  return (
    <div className={`min-h-screen ${bgPage} transition-colors duration-200 flex flex-col md:flex-row`}>
      {/* DESKTOP SIDEBAR RAIL */}
      <aside
        className={`hidden md:flex md:flex-col md:w-64 lg:w-72 shrink-0 border-r ${borderHairline} ${
          dk ? 'bg-[#0F1724]' : 'bg-[#EEF1F6]'
        } sticky top-0 h-screen no-print`}
      >
        <div className="px-6 pt-7 pb-6">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-[#12263A] flex items-center justify-center text-[#F7F8FA] font-editorial font-semibold text-lg shadow-sm">
              S
            </div>
            <div>
              <span className="font-editorial font-semibold text-xl tracking-tight leading-none block">
                SplitFlow
              </span>
              <span className={`text-[11px] ${textMuted}`}>Personal & Shared Ledger</span>
            </div>
          </div>
        </div>

        <div className="px-4 mb-5">
          <button
            type="button"
            onClick={() => openAddExpense({ currency: selectedCurrency })}
            className={`w-full ${btn.primary}`}
          >
            <Plus className="w-4 h-4 stroke-[2.25]" />
            Add expense
          </button>
        </div>

        <nav className="flex-1 px-3 space-y-1">
          {(
            [
              { id: 'home', label: 'Home', icon: Home },
              { id: 'groups', label: 'Groups', icon: Users },
              { id: 'balances', label: 'Balances', icon: Scale },
              { id: 'activity', label: 'Activity', icon: Activity },
              { id: 'profile', label: 'Profile', icon: User },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id && subView.kind === 'none';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-lg flex items-center gap-3 text-sm transition-colors duration-150 cursor-pointer ${
                  isActive
                    ? dk
                      ? 'bg-[#1B2A40] text-[#F4F7FB] font-semibold'
                      : 'bg-white text-[#12263A] font-semibold shadow-[0_1px_2px_rgba(23,56,46,0.06)]'
                    : `${textMuted} font-medium ${dk ? 'hover:bg-[#162133] hover:text-[#F4F7FB]' : 'hover:bg-[#E2E7F0] hover:text-[#0F172A]'}`
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
                {item.label}
              </button>
            );
          })}

          <div className={`pt-4 mt-4 border-t ${borderHairline} space-y-1`}>
            {[
              { kind: 'people' as const, label: 'People', icon: UserPlus },
              { kind: 'reports' as const, label: 'Reports & exports', icon: FileSpreadsheet },
              { kind: 'settings' as const, label: 'Settings', icon: SlidersHorizontal },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = subView.kind === item.kind;
              return (
                <button
                  key={item.kind}
                  type="button"
                  onClick={() => setSubView({ kind: item.kind })}
                  className={`w-full min-h-[40px] px-3.5 py-2 rounded-lg flex items-center gap-3 text-sm transition-colors duration-150 cursor-pointer ${
                    isActive
                      ? dk
                        ? 'bg-[#1B2A40] text-[#F4F7FB] font-semibold'
                        : 'bg-white text-[#12263A] font-semibold shadow-[0_1px_2px_rgba(23,56,46,0.06)]'
                      : `${textMuted} font-medium ${dk ? 'hover:bg-[#162133]' : 'hover:bg-[#E2E7F0]'}`
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Sync Status Footer */}
        <div className={`p-4 border-t ${borderHairline}`}>
          <button
            type="button"
            onClick={() => setState((prev) => ({ ...prev, isOffline: !prev.isOffline }))}
            className={`w-full px-3.5 py-2.5 rounded-lg border ${borderHairline} ${
              dk ? 'bg-[#131D2D] hover:bg-[#1B293E]' : 'bg-white/80 hover:bg-white'
            } flex items-center justify-between text-xs cursor-pointer transition-colors duration-150`}
          >
            <span className="flex items-center gap-2 font-medium">
              {state.isOffline ? (
                <>
                  <WifiOff className={`w-3.5 h-3.5 ${payableText}`} />
                  <span>Offline mode</span>
                </>
              ) : pendingSyncCount > 0 ? (
                <>
                  <RefreshCw className={`w-3.5 h-3.5 animate-spin ${receivableText}`} />
                  <span>Syncing ({pendingSyncCount})</span>
                </>
              ) : (
                <>
                  <Wifi className={`w-3.5 h-3.5 ${receivableText}`} />
                  <span>Saved locally</span>
                </>
              )}
            </span>
            <span className={`font-medium ${receivableText}`}>
              {state.isOffline ? 'Reconnect' : 'Test offline'}
            </span>
          </button>
        </div>
      </aside>

      {/* MAIN WORKSPACE */}
      <div className="flex-1 flex flex-col min-w-0 pb-28 md:pb-12">
        {/* TOP HEADER BAR */}
        <header
          className={`sticky top-0 z-20 border-b ${borderHairline} ${
            dk ? 'bg-[#0B111B]/95' : 'bg-[#F7F8FA]/95'
          } backdrop-blur-sm px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between no-print`}
        >
          <div className="flex items-center gap-3 min-w-0">
            {subView.kind !== 'none' ? (
              <button
                type="button"
                onClick={() => setSubView({ kind: 'none' })}
                className={btn.subtleSm}
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 md:hidden">
                <div className="w-7 h-7 rounded-lg bg-[#12263A] flex items-center justify-center text-[#F7F8FA] font-editorial font-semibold text-base">
                  S
                </div>
                <span className="font-editorial font-semibold text-lg tracking-tight">SplitFlow</span>
              </div>
            )}
            {subView.kind === 'none' && (
              <span className={`hidden md:inline-block text-sm font-medium capitalize ${textMuted}`}>
                {activeTab === 'home' ? 'Overview' : activeTab}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Active currency"
              value={selectedCurrency}
              onChange={(e) => setSelectedCurrency(e.target.value as CurrencyCode)}
              className={`min-h-[38px] text-xs font-semibold rounded-lg border ${borderHairline} ${
                dk ? 'bg-[#131D2D] text-[#F4F7FB]' : 'bg-white text-[#0F172A]'
              } px-3 py-1.5 cursor-pointer tabular shadow-[0_1px_2px_rgba(23,56,46,0.04)]`}
            >
              {activeCurrencies.map((c) => (
                <option key={c} value={c}>
                  {c} · {CURRENCY_META[c].symbol}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                if (state.isOffline) {
                  setState((prev) => ({ ...prev, isOffline: false }));
                  showToast('Back online — syncing queued changes.');
                } else {
                  setState((prev) => ({ ...prev, isOffline: true }));
                  showToast('Offline mode active. Entries save to IndexedDB.');
                }
              }}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors duration-150 ${
                state.isOffline
                  ? dk
                    ? 'bg-[#2E171B] text-[#F87171] border-[#52262B]'
                    : 'bg-[#FEF2F2] text-[#C2413B] border-[#FECACA]'
                  : pendingSyncCount > 0
                  ? dk
                    ? 'bg-[#132B2C] text-[#34D399] border-[#1F4647]'
                    : 'bg-[#E6F4F1] text-[#12263A] border-[#B6DDD5]'
                  : dk
                  ? 'bg-[#131D2D] text-[#94A3B8] border-[#223047] hover:text-[#F4F7FB]'
                  : 'bg-white text-[#526071] border-[#E2E7F0] hover:text-[#0F172A]'
              }`}
            >
              {state.isOffline ? (
                <>
                  <WifiOff className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Offline</span>
                  {pendingSyncCount > 0 && <span className="tabular">({pendingSyncCount})</span>}
                </>
              ) : pendingSyncCount > 0 ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span className="tabular">{pendingSyncCount} syncing</span>
                </>
              ) : (
                <>
                  <Wifi className={`w-3.5 h-3.5 ${receivableText}`} />
                  <span className="hidden sm:inline">Synced</span>
                </>
              )}
            </button>

            <button
              type="button"
              aria-label="Toggle color theme"
              onClick={() => setState((prev) => ({ ...prev, darkMode: !prev.darkMode }))}
              className={`min-h-[38px] min-w-[38px] rounded-lg border ${borderHairline} ${
                dk ? 'bg-[#131D2D] hover:bg-[#1B293E]' : 'bg-white hover:bg-[#EFF3F8]'
              } flex items-center justify-center cursor-pointer transition-colors duration-150`}
            >
              {dk ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* CONTENT CONTAINER */}
        <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-10 py-7">
          {subView.kind === 'people' && (
            <PeopleView
              state={state}
              selectedCurrency={selectedCurrency}
              overallBalances={overallBalances}
              onOpenPerson={(personId) => setSubView({ kind: 'person_detail', personId })}
              onAddPerson={() => setAddPersonModalOpen(true)}
              onAddOneOnOne={(personId) =>
                openAddExpense({ type: 'individual', personId, currency: selectedCurrency })
              }
            />
          )}

          {subView.kind === 'person_detail' && (
            <PersonDetailView
              personId={subView.personId}
              state={state}
              selectedCurrency={selectedCurrency}
              personMap={personMap}
              groupMap={groupMap}
              onAddExpense={(personId) =>
                openAddExpense({ type: 'individual', personId, currency: selectedCurrency })
              }
              onEditExpense={openEditExpense}
              onRecordSettlement={(fromId, toId, amountMinor) =>
                openSettlement({
                  fromPersonId: fromId,
                  toPersonId: toId,
                  amountMinor,
                  currency: selectedCurrency,
                })
              }
              onConfirmSettlement={handleConfirmSettlement}
              onSendReminder={handleSendReminder}
              onViewReceipt={(name, dataUrl) => setReceiptViewer({ name, dataUrl })}
            />
          )}

          {subView.kind === 'group_detail' && (
            <GroupDetailView
              groupId={subView.groupId}
              state={state}
              personMap={personMap}
              onAddGroupExpense={(groupId, currency) =>
                openAddExpense({ type: 'group', groupId, currency })
              }
              onEditExpense={openEditExpense}
              onSettleTransfer={(fromPersonId, toPersonId, amountMinor, currency, groupId) =>
                openSettlement({ fromPersonId, toPersonId, amountMinor, currency, groupId })
              }
              onGenerateInvite={handleGenerateInviteForGroup}
              onCopyCode={(code) => {
                copyText(code);
                showToast(`Invite code ${code} copied.`);
              }}
              onConfirmSettlement={handleConfirmSettlement}
              onViewReceipt={(name, dataUrl) => setReceiptViewer({ name, dataUrl })}
            />
          )}

          {subView.kind === 'reports' && (
            <ReportsView
              state={state}
              personMap={personMap}
              groupMap={groupMap}
              onUpdateRate={(cur, rate) =>
                setState((prev) => ({
                  ...prev,
                  exchangeRatesToINR: { ...prev.exchangeRatesToINR, [cur]: rate },
                }))
              }
              onToast={showToast}
            />
          )}

          {subView.kind === 'settings' && (
            <SettingsView
              state={state}
              pendingSyncCount={pendingSyncCount}
              onToggleDarkMode={() => setState((prev) => ({ ...prev, darkMode: !prev.darkMode }))}
              onToggleOffline={() => setState((prev) => ({ ...prev, isOffline: !prev.isOffline }))}
              onSyncNow={runLocalSync}
              onChangeDefaultCurrency={(cur) => {
                setState((prev) => ({ ...prev, defaultCurrency: cur }));
                setSelectedCurrency(cur);
                showToast(`Default currency updated to ${cur}.`);
              }}
              onResetDemo={() => {
                const fresh = createInitialDemoState();
                setState(fresh);
                setSelectedCurrency(fresh.defaultCurrency);
                showToast('Demo workspace restored.');
              }}
              onOpenWelcome={() => setSubView({ kind: 'welcome' })}
              onOpenAuth={() => setSubView({ kind: 'auth', mode: 'login' })}
            />
          )}

          {subView.kind === 'none' && activeTab === 'home' && (
            <HomeView
              state={state}
              selectedCurrency={selectedCurrency}
              summaryTotals={summaryTotals}
              overallBalances={overallBalances}
              personMap={personMap}
              groupMap={groupMap}
              onAddExpense={() => openAddExpense({ currency: selectedCurrency })}
              onOpenGroup={(groupId) => setSubView({ kind: 'group_detail', groupId })}
              onOpenPeople={() => setSubView({ kind: 'people' })}
              onOpenPerson={(personId) => setSubView({ kind: 'person_detail', personId })}
              onEditExpense={openEditExpense}
              onOpenBalances={() => navigateTab('balances')}
              onOpenGroups={() => navigateTab('groups')}
            />
          )}

          {subView.kind === 'none' && activeTab === 'groups' && (
            <GroupsView
              state={state}
              onOpenGroup={(groupId) => setSubView({ kind: 'group_detail', groupId })}
              onCreateGroup={() => setGroupModalOpen('create')}
              onJoinGroup={() => setGroupModalOpen('join')}
            />
          )}

          {subView.kind === 'none' && activeTab === 'balances' && (
            <BalancesView
              state={state}
              selectedCurrency={selectedCurrency}
              onChangeCurrency={setSelectedCurrency}
              personMap={personMap}
              onOpenPerson={(personId) => setSubView({ kind: 'person_detail', personId })}
              onRecordSettlement={(fromPersonId, toPersonId, amountMinor, currency, groupId) =>
                openSettlement({ fromPersonId, toPersonId, amountMinor, currency, groupId })
              }
              onSendReminder={handleSendReminder}
              onOpenReports={() => setSubView({ kind: 'reports' })}
            />
          )}

          {subView.kind === 'none' && activeTab === 'activity' && <ActivityView state={state} />}

          {subView.kind === 'none' && activeTab === 'profile' && (
            <ProfileView
              state={state}
              pendingSyncCount={pendingSyncCount}
              onOpenReports={() => setSubView({ kind: 'reports' })}
              onOpenSettings={() => setSubView({ kind: 'settings' })}
              onOpenPeople={() => setSubView({ kind: 'people' })}
              onOpenWelcome={() => setSubView({ kind: 'welcome' })}
              onOpenAuth={() => setSubView({ kind: 'auth', mode: 'login' })}
            />
          )}
        </main>
      </div>

      {/* MOBILE FLOATING ADD EXPENSE BUTTON */}
      <button
        type="button"
        onClick={() => openAddExpense({ currency: selectedCurrency })}
        aria-label="Add expense"
        className="md:hidden fixed right-4 bottom-20 z-30 h-12 px-5 rounded-full bg-[#12263A] hover:bg-[#0B1A29] active:scale-95 text-[#F7F8FA] font-semibold text-sm flex items-center gap-2 border border-[#234263] transition-transform duration-150 cursor-pointer no-print"
        style={{ boxShadow: '0 8px 22px rgba(18, 38, 58, 0.30)' }}
      >
        <Plus className="w-4 h-4 stroke-[2.5]" />
        <span>Add expense</span>
      </button>

      {/* MOBILE FIXED 5-TAB BOTTOM NAVIGATION */}
      <nav
        aria-label="Primary navigation"
        className={`md:hidden fixed bottom-0 inset-x-0 z-30 border-t ${borderHairline} ${
          dk ? 'bg-[#0F1724]' : 'bg-white'
        } grid grid-cols-5 h-16 no-print`}
      >
        {(
          [
            { id: 'home', label: 'Home', icon: Home },
            { id: 'groups', label: 'Groups', icon: Users },
            { id: 'balances', label: 'Balances', icon: Scale },
            { id: 'activity', label: 'Activity', icon: Activity },
            { id: 'profile', label: 'Profile', icon: User },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id && subView.kind === 'none';
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigateTab(tab.id)}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] transition-colors duration-150 cursor-pointer ${
                active
                  ? dk
                    ? 'text-[#34D399] font-semibold'
                    : 'text-[#12263A] font-semibold'
                  : `${textMuted} font-medium`
              }`}
            >
              <Icon className={`w-5 h-5 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* MODALS */}
      {expenseModalOpen && (
        <ExpenseModal
          state={state}
          editingExpense={editingExpense}
          prefill={expensePrefill}
          onClose={() => {
            setExpenseModalOpen(false);
            setEditingExpense(null);
          }}
          onSave={handleSaveExpense}
          onDelete={handleDeleteExpense}
        />
      )}

      {settlementModalOpen && (
        <SettlementModal
          state={state}
          prefill={settlementPrefill}
          onClose={() => setSettlementModalOpen(false)}
          onSubmit={handleRecordSettlement}
        />
      )}

      {groupModalOpen && (
        <GroupModal
          mode={groupModalOpen}
          state={state}
          onClose={() => setGroupModalOpen(null)}
          onCreate={handleCreateGroup}
          onRedeem={handleRedeemInvite}
        />
      )}

      {addPersonModalOpen && (
        <AddPersonModal
          darkMode={dk}
          onClose={() => setAddPersonModalOpen(false)}
          onAdd={handleAddPerson}
        />
      )}

      {receiptViewer && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setReceiptViewer(null)}
        >
          <div
            className={`max-w-lg w-full rounded-xl border ${bgCard} overflow-hidden`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`px-5 py-3.5 border-b ${borderHairline} flex items-center justify-between`}>
              <span className="text-sm font-semibold truncate">{receiptViewer.name}</span>
              <button
                type="button"
                onClick={() => setReceiptViewer(null)}
                className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex justify-center max-h-[75vh] overflow-auto">
              <img
                src={receiptViewer.dataUrl}
                alt={receiptViewer.name}
                className="max-w-full h-auto rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* TOAST */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-3 rounded-lg text-sm font-medium flex items-center gap-2.5 border shadow-lg ${
            toast.tone === 'error'
              ? 'bg-[#C2413B] text-white border-[#A3322D]'
              : 'bg-[#0F172A] text-[#F7F8FA] border-[#24344D]'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <Check className="w-4 h-4 shrink-0 text-[#34D399]" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SCREEN 1: HOME DASHBOARD
// ============================================================================

function HomeView({
  state,
  selectedCurrency,
  summaryTotals,
  overallBalances,
  personMap,
  groupMap,
  onAddExpense,
  onOpenGroup,
  onOpenPeople,
  onOpenPerson,
  onEditExpense,
  onOpenBalances,
  onOpenGroups,
}: {
  state: AppState;
  selectedCurrency: CurrencyCode;
  summaryTotals: {
    receivable: number;
    payable: number;
    net: number;
    receivablePeople: number;
    payablePeople: number;
  };
  overallBalances: Record<string, number>;
  personMap: Record<string, Person>;
  groupMap: Record<string, Group>;
  onAddExpense: () => void;
  onOpenGroup: (id: string) => void;
  onOpenPeople: () => void;
  onOpenPerson: (id: string) => void;
  onEditExpense: (e: Expense) => void;
  onOpenBalances: () => void;
  onOpenGroups: () => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';
  const payableText = dk ? 'text-[#F87171]' : 'text-[#C2413B]';

  const activeExpenses = useMemo(
    () => state.expenses.filter((e) => !e.deleted).slice(0, 5),
    [state.expenses]
  );

  const otherPeople = state.people.filter((p) => !p.isCurrentUser);
  const firstName = state.currentUser.name.split(' ')[0];

  return (
    <div className="space-y-8">
      {/* EDITORIAL HEADER GREETING */}
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial font-semibold text-3xl sm:text-4xl tracking-tight leading-tight">
            Hello, {firstName}
          </h1>
          <p className={`text-sm mt-1 ${textMuted}`}>
            Here is where your shared balances stand in {selectedCurrency}.
          </p>
        </div>
      </div>

      {/* SIGNATURE FOREST GREEN LEDGER HERO CARD */}
      <section
        className={`rounded-xl p-6 sm:p-7 border ${
          dk
            ? 'bg-[#162C46] border-[#2A4B70] text-[#F4F7FB]'
            : 'bg-[#12263A] border-[#0D1E2E] text-[#F7F8FA]'
        }`}
        style={{ boxShadow: '0 10px 28px rgba(18, 38, 58, 0.18)' }}
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
          <div>
            <p className="text-xs font-medium text-[#A9C1D9] tracking-wide">
              Net balance ({selectedCurrency})
            </p>
            <p className="font-editorial font-semibold text-4xl sm:text-5xl mt-1.5 tracking-tight tabular leading-none">
              {formatMinor(summaryTotals.net, selectedCurrency, { signed: true })}
            </p>
            <p className="text-sm mt-2.5 text-[#C8DAEC]">
              {summaryTotals.net > 0
                ? 'You are owed more than you owe overall.'
                : summaryTotals.net < 0
                ? 'You have a net payable balance to settle.'
                : 'Everything is settled up in this currency.'}
            </p>
          </div>
          <button type="button" onClick={onAddExpense} className={btn.primaryLight}>
            <Plus className="w-4 h-4 stroke-[2.25]" />
            Add expense
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 mt-7 pt-5 border-t border-white/15">
          <button
            type="button"
            onClick={onOpenBalances}
            className="text-left group rounded-lg p-2 -m-2 hover:bg-white/5 transition-colors duration-150 cursor-pointer"
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#A9C1D9]">
              <ArrowDownLeft className="w-3.5 h-3.5 text-[#34D399]" />
              <span>Needs to pay you</span>
            </div>
            <p className="text-xl sm:text-2xl font-semibold mt-1 tabular text-white">
              {formatMinor(summaryTotals.receivable, selectedCurrency)}
            </p>
            <p className="text-xs mt-0.5 text-[#8FAAC7]">
              {summaryTotals.receivablePeople}{' '}
              {summaryTotals.receivablePeople === 1 ? 'person' : 'people'}
            </p>
          </button>

          <button
            type="button"
            onClick={onOpenBalances}
            className="text-left group rounded-lg p-2 -m-2 pl-5 border-l border-white/15 hover:bg-white/5 transition-colors duration-150 cursor-pointer"
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#A9C1D9]">
              <ArrowUpRight className="w-3.5 h-3.5 text-[#FCA5A5]" />
              <span>You need to pay</span>
            </div>
            <p className="text-xl sm:text-2xl font-semibold mt-1 tabular text-white">
              {formatMinor(summaryTotals.payable, selectedCurrency)}
            </p>
            <p className="text-xs mt-0.5 text-[#8FAAC7]">
              {summaryTotals.payablePeople}{' '}
              {summaryTotals.payablePeople === 1 ? 'person' : 'people'}
            </p>
          </button>
        </div>
      </section>

      {/* GROUPS OVERVIEW */}
      <section>
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="font-editorial font-semibold text-xl tracking-tight">Active groups</h2>
          <button
            type="button"
            onClick={onOpenGroups}
            className={`text-xs font-semibold flex items-center gap-1 px-2.5 py-1.5 rounded-lg ${
              dk ? 'hover:bg-[#1E2A25] text-[#34D399]' : 'hover:bg-[#E5EAF2] text-[#12263A]'
            } transition-colors duration-150 cursor-pointer`}
          >
            All groups <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {state.groups.slice(0, 3).map((g) => {
            const gBalMap = computePersonBalances(
              state.currentUser.id,
              state.expenses,
              state.settlements,
              { scope: 'group', groupId: g.id, currency: g.defaultCurrency }
            );
            const gNet = Object.values(gBalMap).reduce((a, b) => a + b, 0);
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => onOpenGroup(g.id)}
                className={`group text-left rounded-xl border ${bgCard} p-5 transition-colors duration-150 ${
                  dk ? 'hover:border-[#3B5478] hover:bg-[#182438]' : 'hover:border-[#12263A]/35 hover:bg-[#FAFBFE]'
                } cursor-pointer`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-sm truncate">{g.name}</p>
                  <ChevronRight
                    className={`w-4 h-4 shrink-0 ${textMuted} group-hover:translate-x-0.5 transition-transform duration-150`}
                  />
                </div>
                <p className={`text-xs mt-1 ${textMuted}`}>
                  {g.memberIds.length} members · {g.defaultCurrency}
                </p>
                <div className={`mt-4 pt-3 border-t ${borderHairline}`}>
                  <p
                    className={`text-sm font-semibold tabular ${
                      gNet > 0 ? receivableText : gNet < 0 ? payableText : textMuted
                    }`}
                  >
                    {gNet === 0
                      ? 'All settled'
                      : gNet > 0
                      ? `Owed ${formatMinor(gNet, g.defaultCurrency)}`
                      : `You owe ${formatMinor(gNet, g.defaultCurrency, { abs: true })}`}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* PEOPLE SECTION */}
      <section>
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="font-editorial font-semibold text-xl tracking-tight">People</h2>
          <button
            type="button"
            onClick={onOpenPeople}
            className={`text-xs font-semibold flex items-center gap-1 px-2.5 py-1.5 rounded-lg ${
              dk ? 'hover:bg-[#1E2A25] text-[#34D399]' : 'hover:bg-[#E5EAF2] text-[#12263A]'
            } transition-colors duration-150 cursor-pointer`}
          >
            Manage people <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
          {otherPeople.slice(0, 4).map((person) => {
            const bal = overallBalances[person.id] || 0;
            return (
              <button
                key={person.id}
                type="button"
                onClick={() => onOpenPerson(person.id)}
                className={`group w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors duration-150 ${
                  dk ? 'hover:bg-[#1B283C]' : 'hover:bg-[#F5F7FB]'
                } cursor-pointer`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar initials={person.initials} darkMode={dk} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{person.name}</p>
                    <p className={`text-xs truncate ${textMuted}`}>{person.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right">
                    {bal === 0 ? (
                      <span className={`text-xs font-medium ${textMuted}`}>Settled</span>
                    ) : (
                      <>
                        <p className={`text-[11px] font-medium ${textMuted}`}>
                          {bal > 0 ? 'Owes you' : 'You owe'}
                        </p>
                        <p
                          className={`text-sm font-semibold tabular ${
                            bal > 0 ? receivableText : payableText
                          }`}
                        >
                          {formatMinor(bal, selectedCurrency, { abs: true })}
                        </p>
                      </>
                    )}
                  </div>
                  <ChevronRight
                    className={`w-4 h-4 ${textMuted} group-hover:translate-x-0.5 transition-transform duration-150`}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* RECENT TRANSACTIONS */}
      <section>
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="font-editorial font-semibold text-xl tracking-tight">Recent entries</h2>
        </div>
        <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
          {activeExpenses.length === 0 ? (
            <div className="p-10 text-center">
              <Receipt className={`w-7 h-7 mx-auto mb-2.5 ${textMuted}`} />
              <p className="font-semibold text-sm">Your ledger is clear</p>
              <p className={`text-xs mt-1 mb-4 ${textMuted}`}>
                Add a shared group bill or a quick 1-on-1 expense to get started.
              </p>
              <button type="button" onClick={onAddExpense} className={btn.primarySm}>
                <Plus className="w-3.5 h-3.5" /> Add first expense
              </button>
            </div>
          ) : (
            activeExpenses.map((exp) => {
              const payer = personMap[exp.paidBy];
              const group = exp.groupId ? groupMap[exp.groupId] : null;
              return (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => onEditExpense(exp)}
                  className={`group w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors duration-150 ${
                    dk ? 'hover:bg-[#1B283C]' : 'hover:bg-[#F5F7FB]'
                  } cursor-pointer`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                        dk ? 'bg-[#1E2D42] text-[#99D5C9]' : 'bg-[#EFF3F8] text-[#12263A]'
                      }`}
                    >
                      <CategoryIcon category={exp.category} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{exp.description}</p>
                      <p className={`text-xs truncate mt-0.5 ${textMuted}`}>
                        {payer?.id === state.currentUser.id ? 'Paid by you' : `Paid by ${payer?.name || 'Member'}`} ·{' '}
                        {group ? group.name : '1-on-1'} · {formatDateShort(exp.dateTime)}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold tabular">
                      {formatMinor(exp.amountMinor, exp.currency)}
                    </p>
                    <p className={`text-[11px] font-medium mt-0.5 ${textMuted}`}>
                      {exp.syncStatus === 'synced' ? exp.category : 'Queued offline'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// SCREEN 2: GROUPS LISTING
// ============================================================================

function GroupsView({
  state,
  onOpenGroup,
  onCreateGroup,
  onJoinGroup,
}: {
  state: AppState;
  onOpenGroup: (id: string) => void;
  onCreateGroup: () => void;
  onJoinGroup: () => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';
  const payableText = dk ? 'text-[#F87171]' : 'text-[#C2413B]';

  const [query, setQuery] = useState('');

  const filtered = state.groups.filter(
    (g) =>
      g.name.toLowerCase().includes(query.toLowerCase()) ||
      g.description.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-editorial font-semibold text-3xl tracking-tight">Groups</h2>
          <p className={`text-sm mt-1 ${textMuted}`}>
            Separate ledgers for trips, households, and shared projects.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onJoinGroup} className={btn.secondary}>
            <KeyRound className="w-4 h-4" />
            Join with code
          </button>
          <button type="button" onClick={onCreateGroup} className={btn.primary}>
            <Plus className="w-4 h-4" />
            New group
          </button>
        </div>
      </div>

      <div className="relative">
        <Search className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${textMuted}`} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a group by name or description..."
          className={`w-full min-h-[44px] pl-10 pr-4 rounded-lg border ${borderHairline} ${bgCard} text-sm focus:outline-none focus:border-[#12263A]`}
        />
      </div>

      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className={`rounded-xl border ${bgCard} p-10 text-center`}>
            <Users className={`w-7 h-7 mx-auto mb-2.5 ${textMuted}`} />
            <p className="font-semibold text-sm">No groups match your search</p>
            <p className={`text-xs mt-1 mb-4 ${textMuted}`}>
              Start a new shared ledger or join one with a single-use invite code.
            </p>
            <button type="button" onClick={onCreateGroup} className={btn.primarySm}>
              <Plus className="w-3.5 h-3.5" /> Create group
            </button>
          </div>
        ) : (
          filtered.map((g) => {
            const balMap = computePersonBalances(
              state.currentUser.id,
              state.expenses,
              state.settlements,
              { scope: 'group', groupId: g.id, currency: g.defaultCurrency }
            );
            const net = Object.values(balMap).reduce((a, b) => a + b, 0);
            const expenseCount = state.expenses.filter(
              (e) => !e.deleted && e.groupId === g.id
            ).length;

            return (
              <button
                key={g.id}
                type="button"
                onClick={() => onOpenGroup(g.id)}
                className={`group w-full text-left rounded-xl border ${bgCard} p-5 flex items-center justify-between gap-4 transition-colors duration-150 ${
                  dk ? 'hover:border-[#3B5478] hover:bg-[#182438]' : 'hover:border-[#12263A]/35 hover:bg-[#FAFBFE]'
                } cursor-pointer`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h3 className="font-semibold text-base truncate">{g.name}</h3>
                    <span className={`text-xs font-medium ${textMuted}`}>{g.defaultCurrency}</span>
                  </div>
                  <p className={`text-sm mt-0.5 truncate ${textMuted}`}>
                    {g.description || 'Shared expense group'}
                  </p>
                  <p className={`text-xs mt-2.5 ${textMuted}`}>
                    {g.memberIds.length} members · {expenseCount}{' '}
                    {expenseCount === 1 ? 'expense' : 'expenses'}
                  </p>
                </div>
                <div className="text-right shrink-0 flex items-center gap-3">
                  <div>
                    <p className={`text-[11px] font-medium ${textMuted}`}>
                      {net > 0 ? 'Needs to pay you' : net < 0 ? 'You need to pay' : 'Balance'}
                    </p>
                    <p
                      className={`text-base font-semibold tabular mt-0.5 ${
                        net > 0 ? receivableText : net < 0 ? payableText : textMuted
                      }`}
                    >
                      {net === 0 ? 'Settled' : formatMinor(net, g.defaultCurrency, { abs: true })}
                    </p>
                  </div>
                  <ChevronRight
                    className={`w-4 h-4 ${textMuted} group-hover:translate-x-0.5 transition-transform duration-150`}
                  />
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================================
// SCREEN 3: GROUP DETAILS
// ============================================================================

function GroupDetailView({
  groupId,
  state,
  personMap,
  onAddGroupExpense,
  onEditExpense,
  onSettleTransfer,
  onGenerateInvite,
  onCopyCode,
  onConfirmSettlement,
  onViewReceipt,
}: {
  groupId: string;
  state: AppState;
  personMap: Record<string, Person>;
  onAddGroupExpense: (groupId: string, currency: CurrencyCode) => void;
  onEditExpense: (e: Expense) => void;
  onSettleTransfer: (
    fromId: string,
    toId: string,
    amountMinor: number,
    currency: CurrencyCode,
    groupId: string
  ) => void;
  onGenerateInvite: (groupId: string) => void;
  onCopyCode: (code: string) => void;
  onConfirmSettlement: (id: string) => void;
  onViewReceipt: (name: string, dataUrl: string) => void;
}) {
  const group = state.groups.find((g) => g.id === groupId);
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';
  const payableText = dk ? 'text-[#F87171]' : 'text-[#C2413B]';

  const [currency, setCurrency] = useState<CurrencyCode>(group?.defaultCurrency || 'INR');
  const [showInvites, setShowInvites] = useState(false);

  if (!group) return <p className={textMuted}>Group not found.</p>;

  const groupExpenses = state.expenses.filter((e) => !e.deleted && e.groupId === group.id);
  const groupSettlements = state.settlements.filter((s) => s.groupId === group.id);
  const groupInvites = state.inviteCodes.filter((c) => c.groupId === group.id);

  const simplified = simplifyGroupDebts(
    group.id,
    group.memberIds,
    state.expenses,
    state.settlements,
    currency
  );

  const totalSpentMinor = groupExpenses
    .filter((e) => e.currency === currency)
    .reduce((sum, e) => sum + e.amountMinor, 0);

  return (
    <div className="space-y-6">
      <div className={`rounded-xl border ${bgCard} p-6`}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h2 className="font-editorial font-semibold text-3xl tracking-tight">{group.name}</h2>
            <p className={`text-sm mt-1 ${textMuted}`}>{group.description}</p>
            <div className="flex flex-wrap items-center gap-3 mt-3.5 text-xs">
              <span className={textMuted}>{group.memberIds.length} members</span>
              <span className={textMuted}>·</span>
              <span className="tabular font-semibold">
                Total group spend ({currency}): {formatMinor(totalSpentMinor, currency)}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className={`min-h-[42px] text-xs font-semibold rounded-lg border ${borderHairline} ${bgCard} px-3`}
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onAddGroupExpense(group.id, currency)}
              className={btn.primary}
            >
              <Plus className="w-4 h-4" />
              Add expense
            </button>
          </div>
        </div>

        <div className={`mt-5 pt-4 border-t ${borderHairline} flex flex-wrap items-center justify-between gap-3`}>
          <div className="flex flex-wrap items-center gap-2">
            {group.memberIds.map((id) => {
              const p = personMap[id];
              if (!p) return null;
              return (
                <span
                  key={id}
                  className={`text-xs font-medium px-2.5 py-1 rounded-md border ${borderHairline} ${
                    dk ? 'bg-[#1B283C]' : 'bg-[#F7F8FA]'
                  }`}
                >
                  {p.id === state.currentUser.id ? 'You' : p.name}
                </span>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setShowInvites((v) => !v)}
            className={btn.subtleSm}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {showInvites ? 'Hide invite codes' : 'Invite codes'}
          </button>
        </div>

        {showInvites && (
          <div className={`mt-4 pt-4 border-t ${borderHairline} space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <p className={`text-xs ${textMuted}`}>
                Single-use codes automatically expire as soon as someone joins.
              </p>
              <button
                type="button"
                onClick={() => onGenerateInvite(group.id)}
                className={btn.primarySm}
              >
                New code
              </button>
            </div>
            <div className="space-y-2">
              {groupInvites.map((inv) => (
                <div
                  key={inv.code}
                  className={`px-3.5 py-2.5 rounded-lg border ${borderHairline} flex items-center justify-between text-xs`}
                >
                  <div className="flex items-center gap-3">
                    <code className="font-semibold tracking-wider tabular">{inv.code}</code>
                    <span className={`font-medium ${inv.expired ? payableText : receivableText}`}>
                      {inv.expired
                        ? `Expired${inv.redeemedBy ? ` · Redeemed by ${inv.redeemedBy}` : ''}`
                        : 'Ready · Single use'}
                    </span>
                  </div>
                  {!inv.expired && (
                    <button
                      type="button"
                      onClick={() => onCopyCode(inv.code)}
                      className={btn.subtleSm}
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* SMART DEBT SIMPLIFICATION */}
      <section className={`rounded-xl border ${bgCard} p-5`}>
        <div className="mb-3">
          <h3 className="font-editorial font-semibold text-lg flex items-center gap-2">
            <Sparkles className={`w-4 h-4 ${receivableText}`} />
            Simplified settlements ({currency})
          </h3>
          <p className={`text-xs mt-0.5 ${textMuted}`}>
            Fewest transfers needed to bring every member in this group to zero.
          </p>
        </div>
        {simplified.transfers.length === 0 ? (
          <p className={`text-sm ${textMuted}`}>All members are settled up in {currency}.</p>
        ) : (
          <div className={`divide-y ${borderHairline}`}>
            {simplified.transfers.map((tr, idx) => {
              const from = personMap[tr.fromPersonId];
              const to = personMap[tr.toPersonId];
              return (
                <div
                  key={`${tr.fromPersonId}_${tr.toPersonId}_${idx}`}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-semibold">
                      {from?.id === state.currentUser.id ? 'You' : from?.name}
                    </span>
                    <ArrowRight className={`w-3.5 h-3.5 ${textMuted}`} />
                    <span className="font-semibold">
                      {to?.id === state.currentUser.id ? 'You' : to?.name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-3">
                    <span className="text-sm font-semibold tabular">
                      {formatMinor(tr.amountMinor, currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSettleTransfer(
                          tr.fromPersonId,
                          tr.toPersonId,
                          tr.amountMinor,
                          currency,
                          group.id
                        )
                      }
                      className={btn.subtleSm}
                    >
                      Record settlement
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* GROUP EXPENSES */}
      <section>
        <h3 className="font-editorial font-semibold text-xl mb-3">Group expenses</h3>
        <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
          {groupExpenses.length === 0 ? (
            <div className="p-8 text-center">
              <p className={`text-sm ${textMuted}`}>No expenses logged in this group yet.</p>
            </div>
          ) : (
            groupExpenses.map((exp) => {
              const payer = personMap[exp.paidBy];
              return (
                <div
                  key={exp.id}
                  className={`px-4 py-3.5 flex items-center justify-between gap-3 transition-colors duration-150 ${
                    dk ? 'hover:bg-[#1B283C]' : 'hover:bg-[#F5F7FB]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onEditExpense(exp)}
                    className="flex items-center gap-3.5 min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                        dk ? 'bg-[#1E2D42] text-[#99D5C9]' : 'bg-[#EFF3F8] text-[#12263A]'
                      }`}
                    >
                      <CategoryIcon category={exp.category} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{exp.description}</p>
                      <p className={`text-xs truncate mt-0.5 ${textMuted}`}>
                        {payer?.id === state.currentUser.id ? 'Paid by you' : `Paid by ${payer?.name}`} ·{' '}
                        {formatDateShort(exp.dateTime)} · {exp.shares.length} people
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-3 shrink-0">
                    {exp.receiptDataUrl && (
                      <button
                        type="button"
                        onClick={() => onViewReceipt(exp.receiptName || 'Receipt', exp.receiptDataUrl!)}
                        title="View receipt"
                        className={btn.subtleSm}
                      >
                        <Receipt className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <div className="text-right">
                      <p className="text-sm font-semibold tabular">
                        {formatMinor(exp.amountMinor, exp.currency)}
                      </p>
                      <p className={`text-[11px] font-medium ${textMuted}`}>{exp.category}</p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* GROUP SETTLEMENTS */}
      {groupSettlements.length > 0 && (
        <section>
          <h3 className="font-editorial font-semibold text-xl mb-3">Recorded settlements</h3>
          <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
            {groupSettlements.map((st) => {
              const from = personMap[st.fromPersonId];
              const to = personMap[st.toPersonId];
              const canConfirm = !st.confirmed && st.toPersonId === state.currentUser.id;
              return (
                <div key={st.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">
                      {from?.id === state.currentUser.id ? 'You' : from?.name} paid{' '}
                      {to?.id === state.currentUser.id ? 'you' : to?.name}
                    </p>
                    <p className={`text-xs mt-0.5 ${textMuted}`}>
                      {st.methodNote} · {formatDateShort(st.dateTime)} ·{' '}
                      {st.confirmed ? 'Confirmed' : 'Waiting for confirmation'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold tabular">
                      {formatMinor(st.amountMinor, st.currency)}
                    </span>
                    {canConfirm && (
                      <button
                        type="button"
                        onClick={() => onConfirmSettlement(st.id)}
                        className={btn.primarySm}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Confirm receipt
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

// ============================================================================
// SCREEN 4: BALANCES TAB
// ============================================================================

function BalancesView({
  state,
  selectedCurrency,
  onChangeCurrency,
  personMap,
  onOpenPerson,
  onRecordSettlement,
  onSendReminder,
  onOpenReports,
}: {
  state: AppState;
  selectedCurrency: CurrencyCode;
  onChangeCurrency: (c: CurrencyCode) => void;
  personMap: Record<string, Person>;
  onOpenPerson: (personId: string) => void;
  onRecordSettlement: (
    fromId: string,
    toId: string,
    amountMinor: number,
    currency: CurrencyCode,
    groupId?: string
  ) => void;
  onSendReminder: (person: Person, amountMinor: number, currency: CurrencyCode) => void;
  onOpenReports: () => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';
  const payableText = dk ? 'text-[#F87171]' : 'text-[#C2413B]';

  const [scope, setScope] = useState<'all' | 'individual' | 'group'>('all');
  const [groupFilter, setGroupFilter] = useState<string>('');

  const balancesMap = useMemo(
    () =>
      computePersonBalances(state.currentUser.id, state.expenses, state.settlements, {
        scope,
        groupId: scope === 'group' && groupFilter ? groupFilter : undefined,
        currency: selectedCurrency,
      }),
    [state.currentUser.id, state.expenses, state.settlements, scope, groupFilter, selectedCurrency]
  );

  const receivables = Object.entries(balancesMap)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);

  const payables = Object.entries(balancesMap)
    .filter(([, v]) => v < 0)
    .sort((a, b) => a[1] - b[1]);

  const totalReceivable = receivables.reduce((s, [, v]) => s + v, 0);
  const totalPayable = payables.reduce((s, [, v]) => s + Math.abs(v), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-editorial font-semibold text-3xl tracking-tight">Balances</h2>
          <p className={`text-sm mt-1 ${textMuted}`}>
            Net person-by-person totals across your individual and group expenses.
          </p>
        </div>
        <button type="button" onClick={onOpenReports} className={btn.secondary}>
          <FileSpreadsheet className="w-4 h-4" />
          Reports & FX
        </button>
      </div>

      {/* ELEVATED SEGMENTED FILTER BAR */}
      <div className={`rounded-xl border ${bgCard} p-3.5 flex flex-col sm:flex-row gap-3 sm:items-center justify-between`}>
        <div
          className={`inline-flex p-1 rounded-lg ${
            dk ? 'bg-[#0B111B]' : 'bg-[#EEF1F6]'
          }`}
        >
          {(
            [
              { id: 'all', label: 'All balances' },
              { id: 'individual', label: '1-on-1 only' },
              { id: 'group', label: 'Groups only' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setScope(opt.id);
                if (opt.id !== 'group') setGroupFilter('');
              }}
              className={`min-h-[36px] px-3.5 rounded-md text-xs font-semibold transition-colors duration-150 cursor-pointer ${
                scope === opt.id
                  ? dk
                    ? 'bg-[#1E2E45] text-[#F4F7FB] shadow-sm'
                    : 'bg-white text-[#12263A] shadow-sm'
                  : textMuted
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scope === 'group' && (
            <select
              aria-label="Filter by specific group"
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className={`min-h-[38px] text-xs font-medium rounded-lg border ${borderHairline} ${bgCard} px-3`}
            >
              <option value="">All groups</option>
              {state.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Filter by currency"
            value={selectedCurrency}
            onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
            className={`min-h-[38px] text-xs font-semibold rounded-lg border ${borderHairline} ${bgCard} px-3 tabular`}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c} · {CURRENCY_META[c].symbol}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* SECTION 1: NEEDS TO PAY YOU */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="font-editorial font-semibold text-xl">Needs to pay you</h3>
          <span className={`text-base font-semibold tabular ${receivableText}`}>
            {formatMinor(totalReceivable, selectedCurrency)}
          </span>
        </div>
        <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
          {receivables.length === 0 ? (
            <div className="p-7 text-center">
              <p className={`text-sm ${textMuted}`}>
                No open receivables in {selectedCurrency} for this view.
              </p>
            </div>
          ) : (
            receivables.map(([personId, amt]) => {
              const p = personMap[personId];
              if (!p) return null;
              return (
                <div key={personId} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenPerson(personId)}
                    className="group flex items-center gap-3.5 text-left min-w-0 cursor-pointer"
                  >
                    <Avatar initials={p.initials} darkMode={dk} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate group-hover:underline">
                        {p.name}
                      </p>
                      <p className={`text-xs mt-0.5 ${textMuted}`}>View full transaction breakdown</p>
                    </div>
                  </button>
                  <div className="flex items-center justify-between sm:justify-end gap-2.5">
                    <span className={`text-base font-semibold tabular mr-1 ${receivableText}`}>
                      {formatMinor(amt, selectedCurrency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSendReminder(p, amt, selectedCurrency)}
                      className={btn.subtleSm}
                    >
                      <Bell className="w-3.5 h-3.5" />
                      Remind
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onRecordSettlement(
                          personId,
                          state.currentUser.id,
                          amt,
                          selectedCurrency,
                          groupFilter || undefined
                        )
                      }
                      className={btn.primarySm}
                    >
                      Mark settled
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* SECTION 2: YOU NEED TO PAY */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="font-editorial font-semibold text-xl">You need to pay</h3>
          <span className={`text-base font-semibold tabular ${payableText}`}>
            {formatMinor(totalPayable, selectedCurrency)}
          </span>
        </div>
        <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
          {payables.length === 0 ? (
            <div className="p-7 text-center">
              <p className={`text-sm ${textMuted}`}>
                You owe nothing in {selectedCurrency} for this view.
              </p>
            </div>
          ) : (
            payables.map(([personId, amt]) => {
              const p = personMap[personId];
              if (!p) return null;
              return (
                <div key={personId} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenPerson(personId)}
                    className="group flex items-center gap-3.5 text-left min-w-0 cursor-pointer"
                  >
                    <Avatar initials={p.initials} darkMode={dk} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate group-hover:underline">
                        {p.name}
                      </p>
                      <p className={`text-xs mt-0.5 ${textMuted}`}>View full transaction breakdown</p>
                    </div>
                  </button>
                  <div className="flex items-center justify-between sm:justify-end gap-3">
                    <span className={`text-base font-semibold tabular ${payableText}`}>
                      {formatMinor(amt, selectedCurrency, { abs: true })}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onRecordSettlement(
                          state.currentUser.id,
                          personId,
                          Math.abs(amt),
                          selectedCurrency,
                          groupFilter || undefined
                        )
                      }
                      className={btn.danger}
                    >
                      Record payment
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// SCREEN 5: PEOPLE LISTING & PERSON DETAIL
// ============================================================================

function PeopleView({
  state,
  selectedCurrency,
  overallBalances,
  onOpenPerson,
  onAddPerson,
  onAddOneOnOne,
}: {
  state: AppState;
  selectedCurrency: CurrencyCode;
  overallBalances: Record<string, number>;
  onOpenPerson: (id: string) => void;
  onAddPerson: () => void;
  onAddOneOnOne: (personId: string) => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';
  const payableText = dk ? 'text-[#F87171]' : 'text-[#C2413B]';

  const others = state.people.filter((p) => !p.isCurrentUser);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-editorial font-semibold text-3xl tracking-tight">People</h2>
          <p className={`text-sm mt-1 ${textMuted}`}>
            Split 1-on-1 expenses directly with friends, roommates, or colleagues.
          </p>
        </div>
        <button type="button" onClick={onAddPerson} className={btn.primary}>
          <UserPlus className="w-4 h-4" />
          Add person
        </button>
      </div>

      <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
        {others.map((p) => {
          const bal = overallBalances[p.id] || 0;
          return (
            <div key={p.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => onOpenPerson(p.id)}
                className="group flex items-center gap-3.5 text-left min-w-0 cursor-pointer"
              >
                <Avatar initials={p.initials} darkMode={dk} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate group-hover:underline">{p.name}</p>
                  <p className={`text-xs truncate mt-0.5 ${textMuted}`}>{p.email}</p>
                </div>
              </button>
              <div className="flex items-center justify-between sm:justify-end gap-3">
                <div className="text-right">
                  {bal === 0 ? (
                    <span className={`text-xs font-medium ${textMuted}`}>Settled ({selectedCurrency})</span>
                  ) : (
                    <>
                      <p className={`text-[11px] font-medium ${textMuted}`}>
                        {bal > 0 ? 'Owes you' : 'You owe'}
                      </p>
                      <p
                        className={`text-sm font-semibold tabular ${
                          bal > 0 ? receivableText : payableText
                        }`}
                      >
                        {formatMinor(bal, selectedCurrency, { abs: true })}
                      </p>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onAddOneOnOne(p.id)}
                  className={btn.subtleSm}
                >
                  <Plus className="w-3.5 h-3.5" /> 1-on-1
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PersonDetailView({
  personId,
  state,
  selectedCurrency,
  personMap,
  groupMap,
  onAddExpense,
  onEditExpense,
  onRecordSettlement,
  onConfirmSettlement,
  onSendReminder,
  onViewReceipt,
}: {
  personId: string;
  state: AppState;
  selectedCurrency: CurrencyCode;
  personMap: Record<string, Person>;
  groupMap: Record<string, Group>;
  onAddExpense: (personId: string) => void;
  onEditExpense: (e: Expense) => void;
  onRecordSettlement: (fromId: string, toId: string, amountMinor: number) => void;
  onConfirmSettlement: (id: string) => void;
  onSendReminder: (person: Person, amountMinor: number, currency: CurrencyCode) => void;
  onViewReceipt: (name: string, dataUrl: string) => void;
}) {
  const person = personMap[personId];
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';
  const payableText = dk ? 'text-[#F87171]' : 'text-[#C2413B]';

  if (!person) return <p className={textMuted}>Person not found.</p>;

  const meId = state.currentUser.id;
  const netAll =
    computePersonBalances(meId, state.expenses, state.settlements, {
      scope: 'all',
      currency: selectedCurrency,
    })[personId] || 0;
  const netInd =
    computePersonBalances(meId, state.expenses, state.settlements, {
      scope: 'individual',
      currency: selectedCurrency,
    })[personId] || 0;
  const netGrp =
    computePersonBalances(meId, state.expenses, state.settlements, {
      scope: 'group',
      currency: selectedCurrency,
    })[personId] || 0;

  const contributingExpenses = state.expenses.filter((exp) => {
    if (exp.deleted) return false;
    const involvesMe = exp.paidBy === meId || exp.shares.some((s) => s.personId === meId);
    const involvesThem = exp.paidBy === personId || exp.shares.some((s) => s.personId === personId);
    if (!involvesMe || !involvesThem) return false;
    return exp.paidBy === meId || exp.paidBy === personId;
  });

  const contributingSettlements = state.settlements.filter(
    (st) =>
      (st.fromPersonId === meId && st.toPersonId === personId) ||
      (st.fromPersonId === personId && st.toPersonId === meId)
  );

  return (
    <div className="space-y-6">
      <div className={`rounded-xl border ${bgCard} p-6`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar initials={person.initials} darkMode={dk} size="lg" />
            <div>
              <h2 className="font-editorial font-semibold text-2xl">{person.name}</h2>
              <p className={`text-sm ${textMuted}`}>{person.email}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onAddExpense(person.id)}
              className={btn.primary}
            >
              <Plus className="w-4 h-4" />
              Add 1-on-1
            </button>
            {netAll !== 0 && (
              <button
                type="button"
                onClick={() =>
                  onRecordSettlement(
                    netAll > 0 ? person.id : meId,
                    netAll > 0 ? meId : person.id,
                    Math.abs(netAll)
                  )
                }
                className={btn.secondary}
              >
                Settle up
              </button>
            )}
            {netAll > 0 && (
              <button
                type="button"
                onClick={() => onSendReminder(person, netAll, selectedCurrency)}
                className={btn.secondary}
              >
                <Bell className="w-4 h-4" />
                Remind
              </button>
            )}
          </div>
        </div>

        <div className={`grid grid-cols-3 gap-4 mt-6 pt-5 border-t ${borderHairline}`}>
          <div>
            <p className={`text-xs font-medium ${textMuted}`}>Net ({selectedCurrency})</p>
            <p
              className={`text-xl font-semibold mt-1 tabular ${
                netAll > 0 ? receivableText : netAll < 0 ? payableText : textMuted
              }`}
            >
              {formatMinor(netAll, selectedCurrency, { signed: true })}
            </p>
          </div>
          <div>
            <p className={`text-xs font-medium ${textMuted}`}>1-on-1 ledger</p>
            <p className="text-sm font-semibold mt-1.5 tabular">
              {formatMinor(netInd, selectedCurrency, { signed: true })}
            </p>
          </div>
          <div>
            <p className={`text-xs font-medium ${textMuted}`}>Shared groups</p>
            <p className="text-sm font-semibold mt-1.5 tabular">
              {formatMinor(netGrp, selectedCurrency, { signed: true })}
            </p>
          </div>
        </div>
      </div>

      <section>
        <h3 className="font-editorial font-semibold text-xl mb-3">
          Shared transactions ({contributingExpenses.length})
        </h3>
        <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
          {contributingExpenses.length === 0 ? (
            <div className="p-7 text-center">
              <p className={`text-sm ${textMuted}`}>No shared expenses with {person.name} yet.</p>
            </div>
          ) : (
            contributingExpenses.map((exp) => {
              const impact =
                exp.paidBy === meId
                  ? exp.shares.find((s) => s.personId === personId)?.shareMinor || 0
                  : -(exp.shares.find((s) => s.personId === meId)?.shareMinor || 0);
              const group = exp.groupId ? groupMap[exp.groupId] : null;
              return (
                <div
                  key={exp.id}
                  className={`px-4 py-3.5 flex items-center justify-between gap-3 transition-colors duration-150 ${
                    dk ? 'hover:bg-[#1B283C]' : 'hover:bg-[#F5F7FB]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onEditExpense(exp)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <p className="text-sm font-semibold truncate">{exp.description}</p>
                    <p className={`text-xs mt-0.5 ${textMuted}`}>
                      {group ? group.name : '1-on-1 expense'} · Total{' '}
                      {formatMinor(exp.amountMinor, exp.currency)} · {formatDateShort(exp.dateTime)}
                    </p>
                  </button>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {exp.receiptDataUrl && (
                      <button
                        type="button"
                        onClick={() => onViewReceipt(exp.receiptName || 'Receipt', exp.receiptDataUrl!)}
                        className={btn.subtleSm}
                      >
                        <Receipt className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <div className="text-right">
                      <p className={`text-[11px] font-medium ${textMuted}`}>
                        {impact > 0 ? 'Owes you' : 'You owe'}
                      </p>
                      <p
                        className={`text-sm font-semibold tabular ${
                          impact > 0 ? receivableText : payableText
                        }`}
                      >
                        {formatMinor(impact, exp.currency, { abs: true })}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {contributingSettlements.length > 0 && (
        <section>
          <h3 className="font-editorial font-semibold text-xl mb-3">Settlements</h3>
          <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
            {contributingSettlements.map((st) => {
              const canConfirm = !st.confirmed && st.toPersonId === meId;
              return (
                <div key={st.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">
                      {st.fromPersonId === meId ? `You paid ${person.name}` : `${person.name} paid you`}
                    </p>
                    <p className={`text-xs mt-0.5 ${textMuted}`}>
                      {st.methodNote} · {formatDateShort(st.dateTime)} ·{' '}
                      {st.confirmed ? 'Confirmed' : 'Waiting for confirmation'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold tabular">
                      {formatMinor(st.amountMinor, st.currency)}
                    </span>
                    {canConfirm && (
                      <button
                        type="button"
                        onClick={() => onConfirmSettlement(st.id)}
                        className={btn.primarySm}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Confirm receipt
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

// ============================================================================
// SCREEN 6: ACTIVITY HISTORY
// ============================================================================

function ActivityView({ state }: { state: AppState }) {
  const dk = state.darkMode;
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';
  const receivableText = dk ? 'text-[#34D399]' : 'text-[#0F766E]';

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'expenses' | 'settlements' | 'other'>('all');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');

  const filtered = state.activities.filter((a) => {
    const matchesQuery =
      !query.trim() ||
      a.title.toLowerCase().includes(query.toLowerCase()) ||
      a.subtitle.toLowerCase().includes(query.toLowerCase());
    if (!matchesQuery) return false;
    if (typeFilter === 'expenses' && !a.type.startsWith('expense')) return false;
    if (typeFilter === 'settlements' && !a.type.startsWith('settlement')) return false;
    if (
      typeFilter === 'other' &&
      (a.type.startsWith('expense') || a.type.startsWith('settlement'))
    )
      return false;
    if (currencyFilter !== 'ALL' && a.currency !== currencyFilter) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-editorial font-semibold text-3xl tracking-tight">Activity</h2>
        <p className={`text-sm mt-1 ${textMuted}`}>
          Every expense, edit, settlement, and invite recorded across your workspace.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${textMuted}`} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by description, person, or group..."
            className={`w-full min-h-[44px] pl-10 pr-4 rounded-lg border ${borderHairline} ${bgCard} text-sm focus:outline-none focus:border-[#12263A]`}
          />
        </div>
        <select
          aria-label="Filter by activity type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
          className={`min-h-[44px] px-3.5 rounded-lg border ${borderHairline} ${bgCard} text-xs font-semibold`}
        >
          <option value="all">All events</option>
          <option value="expenses">Expenses & edits</option>
          <option value="settlements">Settlements</option>
          <option value="other">Groups, invites & reminders</option>
        </select>
        <select
          aria-label="Filter by currency"
          value={currencyFilter}
          onChange={(e) => setCurrencyFilter(e.target.value)}
          className={`min-h-[44px] px-3.5 rounded-lg border ${borderHairline} ${bgCard} text-xs font-semibold`}
        >
          <option value="ALL">All currencies</option>
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <Clock className={`w-7 h-7 mx-auto mb-2.5 ${textMuted}`} />
            <p className="font-semibold text-sm">No matching activity</p>
            <p className={`text-xs mt-1 ${textMuted}`}>Try clearing one of your filters.</p>
          </div>
        ) : (
          filtered.map((item) => (
            <div key={item.id} className="px-4 py-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{item.title}</p>
                <p className={`text-xs mt-0.5 ${textMuted}`}>{item.subtitle}</p>
                <div className="flex items-center gap-2 mt-1.5 text-[11px] font-medium">
                  <span className={textMuted}>{formatDateTime(item.timestamp)}</span>
                  <span className={textMuted}>·</span>
                  <span className={item.syncStatus === 'synced' ? receivableText : 'text-[#C2413B]'}>
                    {item.syncStatus === 'synced' ? 'Synced' : 'Queued offline'}
                  </span>
                </div>
              </div>
              {typeof item.amountMinor === 'number' && item.currency && (
                <span className="text-sm font-semibold tabular shrink-0">
                  {formatMinor(item.amountMinor, item.currency)}
                </span>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============================================================================
// SCREEN 7: REPORTS & EXPORTS
// ============================================================================

function ReportsView({
  state,
  personMap,
  groupMap,
  onUpdateRate,
  onToast,
}: {
  state: AppState;
  personMap: Record<string, Person>;
  groupMap: Record<string, Group>;
  onUpdateRate: (cur: CurrencyCode, rate: number) => void;
  onToast: (msg: string) => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';

  const activeExpenses = state.expenses.filter((e) => !e.deleted);

  const categoryTotalsINR = useMemo(() => {
    const map: Record<string, number> = {};
    for (const exp of activeExpenses) {
      const rate = state.exchangeRatesToINR[exp.currency] || 1;
      const convertedMinor = Math.round(exp.amountMinor * rate);
      map[exp.category] = (map[exp.category] || 0) + convertedMinor;
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [activeExpenses, state.exchangeRatesToINR]);

  const grandTotalINR = categoryTotalsINR.reduce((s, [, v]) => s + v, 0);

  const exportCSVExcel = () => {
    const headers = [
      'Date',
      'Type',
      'Group',
      'Description',
      'Category',
      'Paid By',
      'Currency',
      'Amount',
      'Split Method',
      'Sync Status',
    ];
    const rows = activeExpenses.map((e) => [
      formatDateTime(e.dateTime),
      e.type,
      e.groupId ? groupMap[e.groupId]?.name || '' : 'Individual',
      `"${e.description.replace(/"/g, '""')}"`,
      e.category,
      personMap[e.paidBy]?.name || '',
      e.currency,
      (e.amountMinor / 100).toFixed(2),
      e.splitMethod,
      e.syncStatus,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `splitflow-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onToast('Downloaded Excel-ready CSV report.');
  };

  const exportPrintablePDF = () => {
    window.print();
    onToast('Opened print view to save as PDF.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-editorial font-semibold text-3xl tracking-tight">Reports & exports</h2>
          <p className={`text-sm mt-1 ${textMuted}`}>
            Category totals with transparent exchange rates and one-click CSV or PDF export.
          </p>
        </div>
        <div className="flex items-center gap-2.5 no-print">
          <button type="button" onClick={exportCSVExcel} className={btn.secondary}>
            <FileSpreadsheet className="w-4 h-4" />
            Export Excel (CSV)
          </button>
          <button type="button" onClick={exportPrintablePDF} className={btn.primary}>
            <FileText className="w-4 h-4" />
            Save as PDF
          </button>
        </div>
      </div>

      <section className={`rounded-xl border ${bgCard} p-6`}>
        <div className="flex items-baseline justify-between mb-5">
          <h3 className="font-editorial font-semibold text-lg">Spending by category</h3>
          <span className="text-base font-semibold tabular">
            Est. {formatMinor(grandTotalINR, 'INR')}
          </span>
        </div>
        <div className="space-y-4">
          {categoryTotalsINR.map(([cat, amt]) => {
            const pct = grandTotalINR > 0 ? Math.round((amt / grandTotalINR) * 100) : 0;
            return (
              <div key={cat}>
                <div className="flex items-center justify-between text-sm mb-1.5">
                  <span className="font-medium">{cat}</span>
                  <span className="tabular text-xs font-semibold">
                    {formatMinor(amt, 'INR')} · {pct}%
                  </span>
                </div>
                <div className={`h-2 rounded-full overflow-hidden ${dk ? 'bg-[#203047]' : 'bg-[#EEF1F6]'}`}>
                  <div
                    className={`h-full rounded-full ${dk ? 'bg-[#34D399]' : 'bg-[#12263A]'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className={`rounded-xl border ${bgCard} p-6`}>
        <h3 className="font-editorial font-semibold text-lg">Exchange rates for reporting</h3>
        <p className={`text-xs mt-1 mb-4 ${textMuted}`}>
          Your native balances stay strictly separate by currency. Adjust these rates only for the consolidated INR estimate above.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(['USD', 'EUR', 'GBP'] as CurrencyCode[]).map((cur) => (
            <label
              key={cur}
              className={`p-3.5 rounded-lg border ${borderHairline} flex items-center justify-between gap-2`}
            >
              <span className="text-sm font-semibold">1 {cur} = ₹</span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={state.exchangeRatesToINR[cur]}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (!Number.isNaN(val) && val > 0) onUpdateRate(cur, val);
                }}
                className={`w-24 text-right text-sm font-semibold tabular rounded-md border ${borderHairline} ${
                  dk ? 'bg-[#0B111B]' : 'bg-[#F7F8FA]'
                } px-2.5 py-1.5`}
              />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// SCREEN 8: PROFILE & SETTINGS
// ============================================================================

function ProfileView({
  state,
  pendingSyncCount,
  onOpenReports,
  onOpenSettings,
  onOpenPeople,
  onOpenWelcome,
  onOpenAuth,
}: {
  state: AppState;
  pendingSyncCount: number;
  onOpenReports: () => void;
  onOpenSettings: () => void;
  onOpenPeople: () => void;
  onOpenWelcome: () => void;
  onOpenAuth: () => void;
}) {
  const dk = state.darkMode;
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';

  return (
    <div className="space-y-6">
      <div className={`rounded-xl border ${bgCard} p-6 flex items-center gap-4`}>
        <Avatar initials={state.currentUser.initials} darkMode={dk} highlight size="lg" />
        <div>
          <h2 className="font-editorial font-semibold text-2xl">{state.currentUser.name}</h2>
          <p className={`text-sm ${textMuted}`}>{state.currentUser.email}</p>
          <p className={`text-xs mt-1 font-medium ${textMuted}`}>
            Default currency: {state.defaultCurrency} ·{' '}
            {pendingSyncCount === 0 ? 'All local records synced' : `${pendingSyncCount} queued offline`}
          </p>
        </div>
      </div>

      <div
        className={`rounded-xl border p-5 ${
          dk ? 'bg-[#102829] border-[#1C4445]' : 'bg-[#EBF5F3] border-[#C3DFDA]'
        }`}
      >
        <div className="flex items-start gap-3">
          <ShieldCheck
            className={`w-5 h-5 shrink-0 mt-0.5 ${dk ? 'text-[#34D399]' : 'text-[#12263A]'}`}
          />
          <div>
            <p className="text-sm font-semibold">Local Prototype Mode (Phases 1–3)</p>
            <p className={`text-xs mt-1 leading-relaxed ${textMuted}`}>
              All calculations, six split methods, debt simplification, invite expiration, reports, and IndexedDB offline storage run locally in your browser. Live Supabase authentication and multi-device PostgreSQL sync connect in Phase 4.
            </p>
          </div>
        </div>
      </div>

      <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
        {[
          { label: 'People & 1-on-1 contacts', sub: `${state.people.length - 1} active connections`, icon: Users, onClick: onOpenPeople },
          { label: 'Reports & exports', sub: 'Category breakdown, exchange rates, CSV & PDF', icon: FileSpreadsheet, onClick: onOpenReports },
          { label: 'Settings & offline storage', sub: 'Theme, currency, offline mode & IndexedDB', icon: SlidersHorizontal, onClick: onOpenSettings },
          { label: 'Welcome & onboarding', sub: 'Preview the first-run introduction screen', icon: Sparkles, onClick: onOpenWelcome },
          { label: 'Sign in & account creation', sub: 'Preview the authentication screen', icon: LogOut, onClick: onOpenAuth },
        ].map((row) => {
          const Icon = row.icon;
          return (
            <button
              key={row.label}
              type="button"
              onClick={row.onClick}
              className={`group w-full px-4 py-4 flex items-center justify-between gap-3 text-left transition-colors duration-150 ${
                dk ? 'hover:bg-[#1B283C]' : 'hover:bg-[#F5F7FB]'
              } cursor-pointer`}
            >
              <div className="flex items-center gap-3.5">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                    dk ? 'bg-[#1E2D42] text-[#99D5C9]' : 'bg-[#EFF3F8] text-[#12263A]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold">{row.label}</p>
                  <p className={`text-xs mt-0.5 ${textMuted}`}>{row.sub}</p>
                </div>
              </div>
              <ChevronRight
                className={`w-4 h-4 ${textMuted} group-hover:translate-x-0.5 transition-transform duration-150`}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SettingsView({
  state,
  pendingSyncCount,
  onToggleDarkMode,
  onToggleOffline,
  onSyncNow,
  onChangeDefaultCurrency,
  onResetDemo,
  onOpenWelcome,
  onOpenAuth,
}: {
  state: AppState;
  pendingSyncCount: number;
  onToggleDarkMode: () => void;
  onToggleOffline: () => void;
  onSyncNow: () => void;
  onChangeDefaultCurrency: (c: CurrencyCode) => void;
  onResetDemo: () => void;
  onOpenWelcome: () => void;
  onOpenAuth: () => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk
    ? 'bg-[#131D2D] border-[#223047]'
    : 'bg-white border-[#E2E7F0] shadow-[0_1px_2px_rgba(23,56,46,0.03)]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#E4E8F0]';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-editorial font-semibold text-3xl tracking-tight">Settings</h2>
        <p className={`text-sm mt-1 ${textMuted}`}>
          Customize theme, currency defaults, and offline storage behavior.
        </p>
      </div>

      <div className={`rounded-xl border ${bgCard} divide-y ${borderHairline} overflow-hidden`}>
        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold">Appearance</p>
            <p className={`text-xs mt-0.5 ${textMuted}`}>Toggle between crisp light mode and midnight dark mode.</p>
          </div>
          <button type="button" onClick={onToggleDarkMode} className={btn.secondary}>
            {dk ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {dk ? 'Light mode' : 'Dark mode'}
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold">Default currency</p>
            <p className={`text-xs mt-0.5 ${textMuted}`}>Pre-selected when logging new expenses.</p>
          </div>
          <select
            value={state.defaultCurrency}
            onChange={(e) => onChangeDefaultCurrency(e.target.value as CurrencyCode)}
            className={`min-h-[40px] px-3 rounded-lg border ${borderHairline} ${bgCard} text-xs font-semibold`}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_META[c].label}
              </option>
            ))}
          </select>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold">Offline mode test</p>
            <p className={`text-xs mt-0.5 ${textMuted}`}>
              Simulate no connection to test IndexedDB queueing. Queued: {pendingSyncCount}.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleOffline}
              className={state.isOffline ? btn.danger : btn.primarySm}
            >
              {state.isOffline ? 'Currently offline' : 'Go offline'}
            </button>
            {!state.isOffline && pendingSyncCount > 0 && (
              <button type="button" onClick={onSyncNow} className={btn.subtleSm}>
                Sync now
              </button>
            )}
          </div>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold">Reset sample data</p>
            <p className={`text-xs mt-0.5 ${textMuted}`}>Restore the original demo groups, people, and expenses.</p>
          </div>
          <button type="button" onClick={onResetDemo} className={btn.subtleSm}>
            <RotateCcw className="w-3.5 h-3.5" />
            Reset demo
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold">Onboarding & sign-in previews</p>
            <p className={`text-xs mt-0.5 ${textMuted}`}>Inspect the Welcome and Authentication flows.</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onOpenWelcome} className={btn.subtleSm}>
              Welcome
            </button>
            <button type="button" onClick={onOpenAuth} className={btn.subtleSm}>
              Sign in
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// SCREENS 9 & 10: WELCOME & AUTH
// ============================================================================

function WelcomeScreen({
  darkMode,
  onContinueDemo,
  onOpenAuth,
}: {
  darkMode: boolean;
  onContinueDemo: () => void;
  onOpenAuth: (mode: 'login' | 'signup') => void;
}) {
  const btn = getBtnClasses(darkMode);
  const bg = darkMode ? 'bg-[#0B111B] text-[#F4F7FB]' : 'bg-[#F7F8FA] text-[#0F172A]';
  const muted = darkMode ? 'text-[#94A3B8]' : 'text-[#526071]';
  const border = darkMode ? 'border-[#212F45]' : 'border-[#E2E7F0]';

  return (
    <div className={`min-h-screen ${bg} flex flex-col justify-between px-6 py-10 sm:px-12`}>
      <div className="max-w-2xl mx-auto w-full flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#12263A] flex items-center justify-center text-[#F7F8FA] font-editorial font-semibold text-lg">
            S
          </div>
          <span className="font-editorial font-semibold text-xl tracking-tight">SplitFlow</span>
        </div>
        <button type="button" onClick={onContinueDemo} className={btn.subtleSm}>
          Back to workspace
        </button>
      </div>

      <div className="max-w-2xl mx-auto w-full my-12 space-y-6">
        <h1 className="font-editorial font-semibold text-4xl sm:text-6xl tracking-tight leading-[1.06]">
          Shared expenses, settled without friction.
        </h1>
        <p className={`text-base sm:text-lg leading-relaxed max-w-xl ${muted}`}>
          Track group trips, household bills, and 1-on-1 IOUs with exact integer accounting, smart debt simplification, and full offline reliability.
        </p>

        <div className={`grid grid-cols-1 sm:grid-cols-3 gap-5 pt-6 border-t ${border}`}>
          <div>
            <p className="font-semibold text-sm">Six ways to split</p>
            <p className={`text-xs mt-1 leading-relaxed ${muted}`}>
              Equal, selected members, 1-on-1, exact amounts, percentages, or full assignment.
            </p>
          </div>
          <div>
            <p className="font-semibold text-sm">Works offline</p>
            <p className={`text-xs mt-1 leading-relaxed ${muted}`}>
              Record expenses on flights or road trips in IndexedDB and sync automatically.
            </p>
          </div>
          <div>
            <p className="font-semibold text-sm">Zero daily caps</p>
            <p className={`text-xs mt-1 leading-relaxed ${muted}`}>
              Unlimited entries, multi-currency ledgers, and clean Excel or PDF exports.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-4">
          <button type="button" onClick={() => onOpenAuth('signup')} className={btn.primary}>
            Join with invite code
          </button>
          <button type="button" onClick={onContinueDemo} className={btn.secondary}>
            Explore interactive demo
          </button>
        </div>
      </div>

      <div className="max-w-2xl mx-auto w-full text-xs flex items-center justify-between">
        <span className={muted}>Local Prototype · Phases 1–3</span>
        <button
          type="button"
          onClick={() => onOpenAuth('login')}
          className="font-semibold text-[#12263A] dark:text-[#34D399] hover:underline cursor-pointer"
        >
          Already have an account? Sign in
        </button>
      </div>
    </div>
  );
}

function AuthScreen({
  mode,
  darkMode,
  isOffline,
  inviteCodes,
  onSwitchMode,
  onBack,
  onRedeemAndRegister,
  onComplete,
}: {
  mode: 'login' | 'signup';
  darkMode: boolean;
  isOffline: boolean;
  inviteCodes: InviteCode[];
  onSwitchMode: (m: 'login' | 'signup') => void;
  onBack: () => void;
  onRedeemAndRegister: (code: string, name: string, email: string) => { ok: boolean; message: string };
  onComplete: (name: string, email: string) => void;
}) {
  const btn = getBtnClasses(darkMode);
  const [inviteCode, setInviteCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(mode === 'login' ? 'aarav.mehta@example.com' : '');
  const [password, setPassword] = useState(mode === 'login' ? '••••••••••••' : '');
  const [error, setError] = useState('');

  const activeDemoCode = inviteCodes.find((c) => !c.expired)?.code || 'SF-LON-48X9';

  const bg = darkMode ? 'bg-[#0B111B] text-[#F4F7FB]' : 'bg-[#F7F8FA] text-[#0F172A]';
  const card = darkMode ? 'bg-[#131D2D] border-[#223047]' : 'bg-white border-[#E2E7F0] shadow-sm';
  const muted = darkMode ? 'text-[#94A3B8]' : 'text-[#526071]';
  const border = darkMode ? 'border-[#212F45]' : 'border-[#CBD5E1]';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline) {
      setError('An internet connection is required for private sign-in and invite redemption.');
      return;
    }
    if (!email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (mode === 'signup') {
      if (!inviteCode.trim()) {
        setError('A valid single-use invitation code is required to join.');
        return;
      }
      if (!name.trim()) {
        setError('Enter your full name.');
        return;
      }
      const res = onRedeemAndRegister(inviteCode.trim(), name.trim(), email.trim());
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setError('');
      return;
    }
    setError('');
    onComplete(name.trim(), email.trim());
  };

  return (
    <div className={`min-h-screen ${bg} flex flex-col justify-center px-4 py-10`}>
      <div className={`max-w-md mx-auto w-full rounded-xl border ${card} p-7 sm:p-8`}>
        <button type="button" onClick={onBack} className={`${btn.subtleSm} mb-6`}>
          <ChevronLeft className="w-3.5 h-3.5" /> Back
        </button>

        <div className={`inline-flex p-1 rounded-lg w-full mb-6 ${darkMode ? 'bg-[#0B111B]' : 'bg-[#EEF1F6]'}`}>
          <button
            type="button"
            onClick={() => {
              setError('');
              onSwitchMode('login');
            }}
            className={`flex-1 min-h-[38px] rounded-md text-xs font-semibold cursor-pointer transition-colors duration-150 ${
              mode === 'login'
                ? darkMode
                  ? 'bg-[#1E2E45] text-[#F4F7FB] shadow-sm'
                  : 'bg-white text-[#12263A] shadow-sm'
                : muted
            }`}
          >
            Member sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              onSwitchMode('signup');
            }}
            className={`flex-1 min-h-[38px] rounded-md text-xs font-semibold cursor-pointer transition-colors duration-150 ${
              mode === 'signup'
                ? darkMode
                  ? 'bg-[#1E2E45] text-[#F4F7FB] shadow-sm'
                  : 'bg-white text-[#12263A] shadow-sm'
                : muted
            }`}
          >
            Join with invite code
          </button>
        </div>

        <h1 className="font-editorial font-semibold text-3xl tracking-tight">
          {mode === 'login' ? 'Private member sign in' : 'Redeem your invite'}
        </h1>
        <p className={`text-xs mt-1.5 leading-relaxed ${muted}`}>
          {mode === 'login'
            ? 'Public sign-ups are disabled. Sign in with your invited member account.'
            : `Enter your single-use code to create an account. Active demo code: ${activeDemoCode}.`}
        </p>

        {isOffline && (
          <div className="mt-4 p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#C2413B] text-xs flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>You are currently offline. Reconnect to sign in or redeem a code.</span>
          </div>
        )}

        {error && <p className="mt-4 text-xs text-[#C2413B] font-semibold">{error}</p>}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'signup' && (
            <>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Single-use invite code</label>
                <input
                  type="text"
                  required
                  placeholder={`e.g. ${activeDemoCode}`}
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  className={`w-full min-h-[44px] px-3.5 rounded-lg border ${border} bg-transparent text-sm tracking-wider uppercase font-semibold focus:outline-none focus:border-[#12263A]`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Full name</label>
                <input
                  type="text"
                  required
                  placeholder="Your full name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={`w-full min-h-[44px] px-3.5 rounded-lg border ${border} bg-transparent text-sm focus:outline-none focus:border-[#12263A]`}
                />
              </div>
            </>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1.5">Email address</label>
            <input
              type="email"
              required
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`w-full min-h-[44px] px-3.5 rounded-lg border ${border} bg-transparent text-sm focus:outline-none focus:border-[#12263A]`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Password</label>
            <input
              type="password"
              required
              placeholder="Minimum 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`w-full min-h-[44px] px-3.5 rounded-lg border ${border} bg-transparent text-sm focus:outline-none focus:border-[#12263A]`}
            />
          </div>
          <button type="submit" className={`w-full ${btn.primary}`}>
            {mode === 'login' ? 'Sign in' : 'Verify invite & create account'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// MODAL 1: ADD / EDIT EXPENSE
// ============================================================================

function ExpenseModal({
  state,
  editingExpense,
  prefill,
  onClose,
  onSave,
  onDelete,
}: {
  state: AppState;
  editingExpense: Expense | null;
  prefill: {
    type?: 'group' | 'individual';
    groupId?: string;
    personId?: string;
    currency?: CurrencyCode;
  };
  onClose: () => void;
  onSave: (
    draft: Omit<Expense, 'id' | 'clientMutationId' | 'syncStatus' | 'updatedAt'>,
    existingId?: string
  ) => void;
  onDelete: (expense: Expense) => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk ? 'bg-[#131D2D] border-[#223047] text-[#F4F7FB]' : 'bg-white border-[#E2E7F0] text-[#0F172A]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#CBD5E1]';

  const defaultOtherPerson =
    prefill.personId || state.people.find((p) => !p.isCurrentUser)?.id || state.currentUser.id;

  const [type, setType] = useState<'group' | 'individual'>(
    editingExpense?.type || prefill.type || (prefill.groupId ? 'group' : 'individual')
  );
  const [groupId, setGroupId] = useState<string>(
    editingExpense?.groupId || prefill.groupId || state.groups[0]?.id || ''
  );
  const [counterpartyId, setCounterpartyId] = useState<string>(() => {
    if (editingExpense && editingExpense.type === 'individual') {
      const other = editingExpense.shares.find((s) => s.personId !== state.currentUser.id)?.personId;
      if (other) return other;
      if (editingExpense.paidBy !== state.currentUser.id) return editingExpense.paidBy;
    }
    return defaultOtherPerson;
  });

  const [amountStr, setAmountStr] = useState<string>(
    editingExpense ? (editingExpense.amountMinor / 100).toFixed(2) : ''
  );
  const [currency, setCurrency] = useState<CurrencyCode>(
    editingExpense?.currency || prefill.currency || state.defaultCurrency
  );
  const [description, setDescription] = useState(editingExpense?.description || '');
  const [category, setCategory] = useState<ExpenseCategory>(editingExpense?.category || 'Dining');
  const [dateTime, setDateTime] = useState(
    editingExpense ? editingExpense.dateTime.slice(0, 16) : new Date().toISOString().slice(0, 16)
  );
  const [paidBy, setPaidBy] = useState(editingExpense?.paidBy || state.currentUser.id);
  const [splitMethod, setSplitMethod] = useState<SplitMethod>(
    editingExpense?.splitMethod || (type === 'individual' ? 'one_on_one' : 'equal_all')
  );
  const [notes, setNotes] = useState(editingExpense?.notes || '');
  const [receiptName, setReceiptName] = useState(editingExpense?.receiptName || '');
  const [receiptDataUrl, setReceiptDataUrl] = useState(editingExpense?.receiptDataUrl || '');

  const eligiblePeople = useMemo(() => {
    if (type === 'group') {
      const grp = state.groups.find((g) => g.id === groupId);
      const ids = grp ? grp.memberIds : [state.currentUser.id];
      return ids.map((id) => state.people.find((p) => p.id === id)).filter(Boolean) as Person[];
    }
    const other = state.people.find((p) => p.id === counterpartyId);
    return other ? [state.currentUser, other] : [state.currentUser];
  }, [type, groupId, counterpartyId, state.groups, state.people, state.currentUser]);

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    editingExpense
      ? editingExpense.shares.map((s) => s.personId)
      : eligiblePeople.map((p) => p.id)
  );
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    if (editingExpense) {
      for (const s of editingExpense.shares) {
        map[s.personId] = (s.shareMinor / 100).toFixed(2);
      }
    }
    return map;
  });
  const [percentages, setPercentages] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    if (editingExpense) {
      for (const s of editingExpense.shares) {
        if (s.percentage !== undefined) map[s.personId] = String(s.percentage);
      }
    }
    return map;
  });
  const [fullAssigneeId, setFullAssigneeId] = useState<string>(() => {
    if (editingExpense?.splitMethod === 'full_to_other' && editingExpense.shares[0]) {
      return editingExpense.shares[0].personId;
    }
    return defaultOtherPerson;
  });

  const [error, setError] = useState('');

  useEffect(() => {
    if (!editingExpense) {
      setSelectedIds(eligiblePeople.map((p) => p.id));
      if (!eligiblePeople.some((p) => p.id === paidBy)) {
        setPaidBy(state.currentUser.id);
      }
      const other = eligiblePeople.find((p) => p.id !== paidBy);
      if (other) setFullAssigneeId(other.id);
    }
  }, [eligiblePeople, editingExpense, paidBy, state.currentUser.id]);

  const totalMinor = parseMajorToMinor(amountStr);

  const computedShares: { shares: ExpenseShare[]; valid: boolean; reason?: string } = useMemo(() => {
    if (totalMinor <= 0) return { shares: [], valid: false, reason: 'Enter an amount above 0.' };

    const allIds = eligiblePeople.map((p) => p.id);

    if (splitMethod === 'equal_all') {
      return { shares: splitEquallyMinor(totalMinor, allIds), valid: true };
    }
    if (splitMethod === 'one_on_one') {
      const pair = allIds.slice(0, 2);
      if (pair.length < 2) return { shares: [], valid: false, reason: 'Choose two people for 1-on-1.' };
      return { shares: splitEquallyMinor(totalMinor, pair), valid: true };
    }
    if (splitMethod === 'equal_selected') {
      const chosen = allIds.filter((id) => selectedIds.includes(id));
      if (chosen.length === 0) return { shares: [], valid: false, reason: 'Select at least one person.' };
      return { shares: splitEquallyMinor(totalMinor, chosen), valid: true };
    }
    if (splitMethod === 'full_to_other') {
      if (!fullAssigneeId) return { shares: [], valid: false, reason: 'Select who owes the full amount.' };
      if (fullAssigneeId === paidBy) {
        return {
          shares: [],
          valid: false,
          reason: 'Choose someone other than the payer when assigning the full amount.',
        };
      }
      return { shares: [{ personId: fullAssigneeId, shareMinor: totalMinor }], valid: true };
    }
    if (splitMethod === 'custom') {
      const shares = allIds
        .map((id) => ({ personId: id, shareMinor: parseMajorToMinor(customAmounts[id] || '0') }))
        .filter((s) => s.shareMinor > 0);
      const sum = shares.reduce((a, b) => a + b.shareMinor, 0);
      if (sum !== totalMinor) {
        const diff = totalMinor - sum;
        return {
          shares,
          valid: false,
          reason:
            diff > 0
              ? `${formatMinor(diff, currency)} left to allocate.`
              : `Exceeds total by ${formatMinor(Math.abs(diff), currency)}.`,
        };
      }
      return { shares, valid: true };
    }
    if (splitMethod === 'percentage') {
      const entries = allIds
        .map((id) => ({ personId: id, percentage: parseFloat(percentages[id] || '0') || 0 }))
        .filter((e) => e.percentage > 0);
      const pctSum = entries.reduce((a, b) => a + b.percentage, 0);
      if (Math.abs(pctSum - 100) > 0.01) {
        return {
          shares: [],
          valid: false,
          reason: `Percentages must total 100% (currently ${pctSum.toFixed(1)}%).`,
        };
      }
      return { shares: splitByPercentageMinor(totalMinor, entries), valid: true };
    }
    return { shares: [], valid: false };
  }, [totalMinor, eligiblePeople, splitMethod, selectedIds, fullAssigneeId, paidBy, customAmounts, percentages, currency]);

  const handleReceiptChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReceiptName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setReceiptDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) {
      setError('Add a short description for this expense.');
      return;
    }
    if (!computedShares.valid) {
      setError(computedShares.reason || 'Check the split breakdown.');
      return;
    }
    setError('');
    onSave(
      {
        type,
        groupId: type === 'group' ? groupId : undefined,
        description: description.trim(),
        amountMinor: totalMinor,
        currency,
        dateTime: new Date(dateTime).toISOString(),
        category,
        paidBy,
        splitMethod,
        shares: computedShares.shares,
        notes: notes.trim() || undefined,
        receiptName: receiptName || undefined,
        receiptDataUrl: receiptDataUrl || undefined,
      },
      editingExpense?.id
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        className={`w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border ${bgCard} flex flex-col shadow-xl`}
      >
        <div className={`px-6 py-4 border-b ${borderHairline} flex items-center justify-between sticky top-0 ${bgCard} z-10`}>
          <h2 className="font-editorial font-semibold text-2xl">
            {editingExpense ? 'Edit expense' : 'Add expense'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className={`grid grid-cols-2 p-1 rounded-lg ${dk ? 'bg-[#0B111B]' : 'bg-[#EEF1F6]'}`}>
            <button
              type="button"
              onClick={() => {
                setType('individual');
                setSplitMethod('one_on_one');
              }}
              className={`min-h-[38px] rounded-md text-xs font-semibold cursor-pointer transition-colors duration-150 ${
                type === 'individual'
                  ? dk
                    ? 'bg-[#1E2E45] text-[#F4F7FB] shadow-sm'
                    : 'bg-white text-[#12263A] shadow-sm'
                  : textMuted
              }`}
            >
              1-on-1 expense
            </button>
            <button
              type="button"
              onClick={() => {
                setType('group');
                setSplitMethod('equal_all');
              }}
              className={`min-h-[38px] rounded-md text-xs font-semibold cursor-pointer transition-colors duration-150 ${
                type === 'group'
                  ? dk
                    ? 'bg-[#1E2E45] text-[#F4F7FB] shadow-sm'
                    : 'bg-white text-[#12263A] shadow-sm'
                  : textMuted
              }`}
            >
              Group expense
            </button>
          </div>

          {type === 'group' ? (
            <div>
              <label className="block text-xs font-semibold mb-1.5">Group</label>
              <select
                value={groupId}
                onChange={(e) => {
                  setGroupId(e.target.value);
                  const g = state.groups.find((x) => x.id === e.target.value);
                  if (g) setCurrency(g.defaultCurrency);
                }}
                className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                {state.groups.map((g) => (
                  <option key={g.id} value={g.id} className="text-[#0F172A]">
                    {g.name} ({g.defaultCurrency})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold mb-1.5">With</label>
              <select
                value={counterpartyId}
                onChange={(e) => setCounterpartyId(e.target.value)}
                className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                {state.people
                  .filter((p) => !p.isCurrentUser)
                  .map((p) => (
                    <option key={p.id} value={p.id} className="text-[#0F172A]">
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="block text-xs font-semibold mb-1.5">Amount</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                required
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className={`w-full min-h-[46px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-lg font-semibold tabular focus:outline-none focus:border-[#12263A]`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className={`w-full min-h-[46px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm font-semibold`}
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c} className="text-[#0F172A]">
                    {c} ({CURRENCY_META[c].symbol})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Description</label>
            <input
              type="text"
              required
              placeholder="e.g. Dinner at O Pedro, Airport cab"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm focus:outline-none focus:border-[#12263A]`}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c} className="text-[#0F172A]">
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Date & time</label>
              <input
                type="datetime-local"
                value={dateTime}
                onChange={(e) => setDateTime(e.target.value)}
                className={`w-full min-h-[42px] px-2.5 rounded-lg border ${borderHairline} bg-transparent text-xs`}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Paid by</label>
              <select
                value={paidBy}
                onChange={(e) => setPaidBy(e.target.value)}
                className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                {eligiblePeople.map((p) => (
                  <option key={p.id} value={p.id} className="text-[#0F172A]">
                    {p.isCurrentUser ? 'You' : p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Split method</label>
              <select
                value={splitMethod}
                onChange={(e) => setSplitMethod(e.target.value as SplitMethod)}
                className={`w-full min-h-[42px] px-2.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                <option value="equal_all" className="text-[#0F172A]">Equally among everyone</option>
                <option value="equal_selected" className="text-[#0F172A]">Equally among selected</option>
                <option value="one_on_one" className="text-[#0F172A]">One-on-one (50/50)</option>
                <option value="custom" className="text-[#0F172A]">Custom amounts</option>
                <option value="percentage" className="text-[#0F172A]">Percentage split</option>
                <option value="full_to_other" className="text-[#0F172A]">Full amount to one person</option>
              </select>
            </div>
          </div>

          {/* LIVE SPLIT BREAKDOWN */}
          <div className={`p-4 rounded-lg border ${borderHairline} ${dk ? 'bg-[#0E1522]' : 'bg-[#F5F7FA]'} space-y-2.5`}>
            <p className="text-xs font-semibold">Split preview</p>

            {splitMethod === 'equal_selected' && (
              <div className="space-y-1.5">
                {eligiblePeople.map((p) => {
                  const checked = selectedIds.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center justify-between text-sm cursor-pointer py-1">
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedIds((prev) => [...prev, p.id]);
                            else setSelectedIds((prev) => prev.filter((id) => id !== p.id));
                          }}
                        />
                        <span>{p.isCurrentUser ? 'You' : p.name}</span>
                      </span>
                      <span className="tabular text-xs font-semibold">
                        {formatMinor(
                          computedShares.shares.find((s) => s.personId === p.id)?.shareMinor || 0,
                          currency
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {splitMethod === 'custom' && (
              <div className="space-y-2">
                {eligiblePeople.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>{p.isCurrentUser ? 'You' : p.name}</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={customAmounts[p.id] || ''}
                      onChange={(e) =>
                        setCustomAmounts((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      className={`w-28 text-right px-2.5 py-1.5 rounded-md border ${borderHairline} bg-transparent text-sm tabular`}
                    />
                  </div>
                ))}
              </div>
            )}

            {splitMethod === 'percentage' && (
              <div className="space-y-2">
                {eligiblePeople.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>{p.isCurrentUser ? 'You' : p.name}</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        placeholder="0"
                        value={percentages[p.id] || ''}
                        onChange={(e) =>
                          setPercentages((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        className={`w-20 text-right px-2.5 py-1.5 rounded-md border ${borderHairline} bg-transparent text-sm tabular`}
                      />
                      <span className={`text-xs ${textMuted}`}>%</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {splitMethod === 'full_to_other' && (
              <select
                value={fullAssigneeId}
                onChange={(e) => setFullAssigneeId(e.target.value)}
                className={`w-full min-h-[40px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                {eligiblePeople.map((p) => (
                  <option key={p.id} value={p.id} className="text-[#0F172A]">
                    {p.isCurrentUser ? 'You owe the full amount' : `${p.name} owes the full amount`}
                  </option>
                ))}
              </select>
            )}

            {(splitMethod === 'equal_all' || splitMethod === 'one_on_one') &&
              computedShares.valid && (
                <div className="space-y-1.5">
                  {computedShares.shares.map((s) => {
                    const p = eligiblePeople.find((x) => x.id === s.personId);
                    return (
                      <div key={s.personId} className="flex items-center justify-between text-xs">
                        <span className={textMuted}>{p?.isCurrentUser ? 'You' : p?.name}</span>
                        <span className="font-semibold tabular">{formatMinor(s.shareMinor, currency)}</span>
                      </div>
                    );
                  })}
                </div>
              )}

            {!computedShares.valid && computedShares.reason && (
              <p className="text-xs text-[#C2413B] font-semibold">{computedShares.reason}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Notes (optional)</label>
              <input
                type="text"
                placeholder="Bill reference or note"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Receipt (optional)</label>
              <label
                className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} flex items-center gap-2 text-xs font-medium cursor-pointer truncate hover:border-[#12263A]/50 transition-colors duration-150`}
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{receiptName || 'Upload receipt photo'}</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleReceiptChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {error && <p className="text-xs text-[#C2413B] font-semibold">{error}</p>}

          <div className={`pt-4 border-t ${borderHairline} flex items-center justify-between gap-2`}>
            {editingExpense ? (
              <button
                type="button"
                onClick={() => onDelete(editingExpense)}
                className="min-h-[42px] px-3.5 py-2 rounded-lg text-xs font-semibold text-[#C2413B] flex items-center gap-1.5 hover:bg-[#C2413B]/10 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" /> Delete
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className={btn.secondary}>
                Cancel
              </button>
              <button type="submit" className={btn.primary}>
                {editingExpense ? 'Save changes' : 'Save expense'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// MODAL 2: SETTLEMENT RECORDING
// ============================================================================

function SettlementModal({
  state,
  prefill,
  onClose,
  onSubmit,
}: {
  state: AppState;
  prefill: {
    fromPersonId?: string;
    toPersonId?: string;
    amountMinor?: number;
    currency?: CurrencyCode;
    groupId?: string;
  };
  onClose: () => void;
  onSubmit: (draft: {
    fromPersonId: string;
    toPersonId: string;
    amountMinor: number;
    currency: CurrencyCode;
    groupId?: string;
    methodNote: string;
    notes?: string;
  }) => void;
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk ? 'bg-[#131D2D] border-[#223047] text-[#F4F7FB]' : 'bg-white border-[#E2E7F0] text-[#0F172A]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#CBD5E1]';

  const [fromPersonId, setFromPersonId] = useState(prefill.fromPersonId || state.currentUser.id);
  const [toPersonId, setToPersonId] = useState(
    prefill.toPersonId || state.people.find((p) => p.id !== fromPersonId)?.id || state.currentUser.id
  );
  const [amountStr, setAmountStr] = useState(
    prefill.amountMinor ? (prefill.amountMinor / 100).toFixed(2) : ''
  );
  const [currency, setCurrency] = useState<CurrencyCode>(prefill.currency || state.defaultCurrency);
  const [methodNote, setMethodNote] = useState('Bank transfer');
  const [notes, setNotes] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseMajorToMinor(amountStr);
    if (amt <= 0 || fromPersonId === toPersonId) return;
    onSubmit({
      fromPersonId,
      toPersonId,
      amountMinor: amt,
      currency,
      groupId: prefill.groupId,
      methodNote,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className={`w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border ${bgCard} shadow-xl`}>
        <div className={`px-6 py-4 border-b ${borderHairline} flex items-center justify-between`}>
          <h2 className="font-editorial font-semibold text-2xl">Record settlement</h2>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-black/5 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className={`text-xs leading-relaxed ${textMuted}`}>
            Record a full or partial payment made outside SplitFlow. No money is transferred through the app.
          </p>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Payer</label>
              <select
                value={fromPersonId}
                onChange={(e) => setFromPersonId(e.target.value)}
                className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                {state.people.map((p) => (
                  <option key={p.id} value={p.id} className="text-[#0F172A]">
                    {p.isCurrentUser ? 'You' : p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Recipient</label>
              <select
                value={toPersonId}
                onChange={(e) => setToPersonId(e.target.value)}
                className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
              >
                {state.people.map((p) => (
                  <option key={p.id} value={p.id} className="text-[#0F172A]">
                    {p.isCurrentUser ? 'You' : p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="block text-xs font-semibold mb-1.5">Amount</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-base font-semibold tabular`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className={`w-full min-h-[44px] px-2.5 rounded-lg border ${borderHairline} bg-transparent text-sm font-semibold`}
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c} className="text-[#0F172A]">
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">How it was paid</label>
            <select
              value={methodNote}
              onChange={(e) => setMethodNote(e.target.value)}
              className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
            >
              <option value="Bank transfer" className="text-[#0F172A]">Bank transfer</option>
              <option value="Cash" className="text-[#0F172A]">Cash</option>
              <option value="External transfer" className="text-[#0F172A]">External transfer</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Notes (optional)</label>
            <input
              type="text"
              placeholder="Reference number or remark"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={`w-full min-h-[42px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className={btn.secondary}>
              Cancel
            </button>
            <button type="submit" className={btn.primary}>
              Save settlement
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// MODAL 3: GROUP CREATION & INVITE JOINING
// ============================================================================

function GroupModal({
  mode,
  state,
  onClose,
  onCreate,
  onRedeem,
}: {
  mode: 'create' | 'join';
  state: AppState;
  onClose: () => void;
  onCreate: (name: string, desc: string, cur: CurrencyCode, memberIds: string[]) => void;
  onRedeem: (code: string) => { ok: boolean; message: string };
}) {
  const dk = state.darkMode;
  const btn = getBtnClasses(dk);
  const bgCard = dk ? 'bg-[#131D2D] border-[#223047] text-[#F4F7FB]' : 'bg-white border-[#E2E7F0] text-[#0F172A]';
  const textMuted = dk ? 'text-[#94A3B8]' : 'text-[#526071]';
  const borderHairline = dk ? 'border-[#212F45]' : 'border-[#CBD5E1]';

  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [cur, setCur] = useState<CurrencyCode>(state.defaultCurrency);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [inviteCode, setInviteCode] = useState('');
  const [redeemError, setRedeemError] = useState('');

  if (mode === 'join') {
    return (
      <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div className={`w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border ${bgCard} shadow-xl`}>
          <div className={`px-6 py-4 border-b ${borderHairline} flex items-center justify-between`}>
            <h2 className="font-editorial font-semibold text-2xl">Join with invite code</h2>
            <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-black/5 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const res = onRedeem(inviteCode);
              if (!res.ok) setRedeemError(res.message);
            }}
            className="p-6 space-y-4"
          >
            <p className={`text-xs leading-relaxed ${textMuted}`}>
              Each invite code works once and expires immediately after you join. Try demo code{' '}
              <code className="font-semibold">SF-LON-48X9</code>.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Invitation code</label>
              <input
                type="text"
                required
                placeholder="e.g. SF-LON-48X9"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm tracking-wider uppercase font-semibold`}
              />
            </div>
            {redeemError && <p className="text-xs text-[#C2413B] font-semibold">{redeemError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={onClose} className={btn.secondary}>
                Cancel
              </button>
              <button type="submit" className={btn.primary}>
                Redeem code
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className={`w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border ${bgCard} shadow-xl`}>
        <div className={`px-6 py-4 border-b ${borderHairline} flex items-center justify-between`}>
          <h2 className="font-editorial font-semibold text-2xl">Create a group</h2>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-black/5 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onCreate(name, desc, cur, selectedMembers);
          }}
          className="p-6 space-y-4"
        >
          <div>
            <label className="block text-xs font-semibold mb-1.5">Group name</label>
            <input
              type="text"
              required
              placeholder="e.g. Coorg Weekend, Studio Flat"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Description (optional)</label>
            <input
              type="text"
              placeholder="Short note about this group"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Default currency</label>
            <select
              value={cur}
              onChange={(e) => setCur(e.target.value as CurrencyCode)}
              className={`w-full min-h-[42px] px-3 rounded-lg border ${borderHairline} bg-transparent text-sm`}
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c} className="text-[#0F172A]">
                  {CURRENCY_META[c].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-2">Include people</label>
            <div className="space-y-2 max-h-36 overflow-y-auto">
              {state.people
                .filter((p) => !p.isCurrentUser)
                .map((p) => (
                  <label key={p.id} className="flex items-center gap-2.5 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedMembers.includes(p.id)}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedMembers((prev) => [...prev, p.id]);
                        else setSelectedMembers((prev) => prev.filter((id) => id !== p.id));
                      }}
                    />
                    <span>{p.name}</span>
                  </label>
                ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className={btn.secondary}>
              Cancel
            </button>
            <button type="submit" className={btn.primary}>
              Create group
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// MODAL 4: ADD PERSON
// ============================================================================

function AddPersonModal({
  darkMode,
  onClose,
  onAdd,
}: {
  darkMode: boolean;
  onClose: () => void;
  onAdd: (name: string, email: string) => void;
}) {
  const btn = getBtnClasses(darkMode);
  const bgCard = darkMode ? 'bg-[#131D2D] border-[#223047] text-[#F4F7FB]' : 'bg-white border-[#E2E7F0] text-[#0F172A]';
  const borderHairline = darkMode ? 'border-[#212F45]' : 'border-[#CBD5E1]';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className={`w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border ${bgCard} shadow-xl`}>
        <div className={`px-6 py-4 border-b ${borderHairline} flex items-center justify-between`}>
          <h2 className="font-editorial font-semibold text-2xl">Add a person</h2>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-black/5 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onAdd(name, email || `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`);
          }}
          className="p-6 space-y-4"
        >
          <div>
            <label className="block text-xs font-semibold mb-1.5">Full name</label>
            <input
              type="text"
              required
              placeholder="e.g. Siddharth Rao"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Email address</label>
            <input
              type="email"
              placeholder="siddharth@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`w-full min-h-[44px] px-3.5 rounded-lg border ${borderHairline} bg-transparent text-sm`}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className={btn.secondary}>
              Cancel
            </button>
            <button type="submit" className={btn.primary}>
              Add person
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
