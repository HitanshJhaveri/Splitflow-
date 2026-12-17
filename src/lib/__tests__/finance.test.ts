import { describe, it, expect } from 'vitest';
import {
  splitEquallyMinor,
  splitByPercentageMinor,
  computePersonBalances,
  simplifyGroupDebts,
} from '../finance';
import type { Expense, Settlement } from '../../types/domain';

describe('SplitFlow Integer Minor-Unit Financial Engine', () => {
  it('splits ₹100.00 (10000 paise) equally among 3 people with zero rounding loss', () => {
    const shares = splitEquallyMinor(10000, ['a', 'b', 'c']);
    expect(shares.map((s) => s.shareMinor)).toEqual([3334, 3333, 3333]);
    expect(shares.reduce((acc, s) => acc + s.shareMinor, 0)).toBe(10000);
  });

  it('splits by percentage using largest remainder so total minor units always match', () => {
    const shares = splitByPercentageMinor(10001, [
      { personId: 'a', percentage: 33.34 },
      { personId: 'b', percentage: 33.33 },
      { personId: 'c', percentage: 33.33 },
    ]);
    expect(shares.reduce((acc, s) => acc + s.shareMinor, 0)).toBe(10001);
  });

  it('computes net balances accurately across group expenses and partial settlements', () => {
    const expenses: Expense[] = [
      {
        id: 'e1',
        clientMutationId: 'm1',
        type: 'group',
        groupId: 'g1',
        description: 'Villa',
        amountMinor: 100000,
        currency: 'INR',
        dateTime: '2026-12-12T10:00:00Z',
        category: 'Travel',
        paidBy: 'me',
        splitMethod: 'equal_all',
        shares: splitEquallyMinor(100000, ['me', 'bob']),
        syncStatus: 'synced',
        updatedAt: '2026-12-12T10:00:00Z',
      },
    ];
    const settlements: Settlement[] = [
      {
        id: 's1',
        clientMutationId: 'm2',
        fromPersonId: 'bob',
        toPersonId: 'me',
        amountMinor: 20000,
        currency: 'INR',
        groupId: 'g1',
        dateTime: '2026-12-13T10:00:00Z',
        methodNote: 'Bank transfer',
        confirmed: true,
        syncStatus: 'synced',
      },
    ];
    const bal = computePersonBalances('me', expenses, settlements, {
      scope: 'all',
      currency: 'INR',
    });
    expect(bal['bob']).toBe(30000);
  });

  it('simplifies circular group debts into minimum transfers', () => {
    const expenses: Expense[] = [
      {
        id: 'e1',
        clientMutationId: 'm1',
        type: 'group',
        groupId: 'g1',
        description: 'Dinner',
        amountMinor: 30000,
        currency: 'INR',
        dateTime: '2026-12-12T10:00:00Z',
        category: 'Dining',
        paidBy: 'a',
        splitMethod: 'equal_all',
        shares: splitEquallyMinor(30000, ['a', 'b', 'c']),
        syncStatus: 'synced',
        updatedAt: '2026-12-12T10:00:00Z',
      },
      {
        id: 'e2',
        clientMutationId: 'm2',
        type: 'group',
        groupId: 'g1',
        description: 'Cab',
        amountMinor: 30000,
        currency: 'INR',
        dateTime: '2026-12-12T12:00:00Z',
        category: 'Travel',
        paidBy: 'b',
        splitMethod: 'equal_all',
        shares: splitEquallyMinor(30000, ['a', 'b', 'c']),
        syncStatus: 'synced',
        updatedAt: '2026-12-12T12:00:00Z',
      },
    ];
    const { transfers } = simplifyGroupDebts('g1', ['a', 'b', 'c'], expenses, [], 'INR');
    // c owes 20000 total: 10000 to a and 10000 to b (only 2 transfers)
    expect(transfers).toHaveLength(2);
    expect(transfers.every((t) => t.fromPersonId === 'c')).toBe(true);
    expect(transfers.reduce((sum, t) => sum + t.amountMinor, 0)).toBe(20000);
  });
  it('handles slight percentage tolerance over-sum on large totals with zero drift', () => {
    // 100.009% on ₹1,00,000.00 (10,000,000 paise) would otherwise exceed total by 900 paise
    const shares = splitByPercentageMinor(10000000, [
      { personId: 'a', percentage: 50.005 },
      { personId: 'b', percentage: 50.004 },
    ]);
    expect(shares.reduce((acc, s) => acc + s.shareMinor, 0)).toBe(10000000);
    expect(shares.every((s) => s.shareMinor >= 0)).toBe(true);
  });

  it('handles uneven large equal splits with exact remainder distribution', () => {
    const shares = splitEquallyMinor(50000, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
    expect(shares.reduce((acc, s) => acc + s.shareMinor, 0)).toBe(50000);
  });
});
