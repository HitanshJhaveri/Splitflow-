export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';

export type SplitMethod =
  | 'equal_all'
  | 'equal_selected'
  | 'one_on_one'
  | 'custom'
  | 'percentage'
  | 'full_to_other';

export type ExpenseCategory =
  | 'Dining'
  | 'Travel'
  | 'Groceries'
  | 'Utilities'
  | 'Rent'
  | 'Entertainment'
  | 'Shopping'
  | 'Other';

export type SyncStatus = 'synced' | 'pending' | 'offline_local';

export interface Person {
  id: string;
  name: string;
  email: string;
  initials: string;
  isCurrentUser?: boolean;
  addedDirectly?: boolean;
}

export interface InviteCode {
  code: string;
  groupId: string;
  createdAt: string;
  redeemedBy?: string;
  redeemedAt?: string;
  expired: boolean;
}

export interface Group {
  id: string;
  name: string;
  description: string;
  defaultCurrency: CurrencyCode;
  memberIds: string[];
  createdAt: string;
}

export interface ExpenseShare {
  personId: string;
  shareMinor: number;
  percentage?: number;
}

export interface Expense {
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

export interface Settlement {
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

export interface SimplifiedTransfer {
  fromPersonId: string;
  toPersonId: string;
  amountMinor: number;
}
