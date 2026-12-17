import Dexie, { type Table } from 'dexie';
import type { Expense, Group, InviteCode, Person, Settlement } from '../types/domain';

export interface SyncQueueItem {
  id: string;
  entity: 'expense' | 'settlement' | 'group' | 'person';
  operation: 'upsert' | 'delete';
  payload: unknown;
  createdAt: string;
}

class SplitFlowDatabase extends Dexie {
  people!: Table<Person, string>;
  groups!: Table<Group, string>;
  inviteCodes!: Table<InviteCode, string>;
  expenses!: Table<Expense, string>;
  settlements!: Table<Settlement, string>;
  syncQueue!: Table<SyncQueueItem, string>;

  constructor() {
    super('splitflow_dexie_v1');
    this.version(1).stores({
      people: 'id, email',
      groups: 'id, defaultCurrency',
      inviteCodes: 'code, groupId, expired',
      expenses: 'id, clientMutationId, groupId, currency, syncStatus, dateTime',
      settlements: 'id, clientMutationId, groupId, currency, syncStatus, confirmed',
      syncQueue: 'id, entity, createdAt',
    });
  }
}

export const db = new SplitFlowDatabase();
