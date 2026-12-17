import type {
  CurrencyCode,
  Expense,
  ExpenseShare,
  Settlement,
  SimplifiedTransfer,
} from '../types/domain';

export function splitEquallyMinor(totalMinor: number, personIds: string[]): ExpenseShare[] {
  const n = personIds.length;
  if (n === 0) return [];
  const base = Math.floor(totalMinor / n);
  const remainder = totalMinor - base * n;
  return personIds.map((personId, idx) => ({
    personId,
    shareMinor: base + (idx < remainder ? 1 : 0),
  }));
}

export function splitByPercentageMinor(
  totalMinor: number,
  entries: { personId: string; percentage: number }[]
): ExpenseShare[] {
  if (entries.length === 0) return [];
  const exact = entries.map((e) => {
    const raw = (totalMinor * e.percentage) / 100;
    const floored = Math.floor(raw);
    return { ...e, floored, frac: raw - floored };
  });
  const remainder = totalMinor - exact.reduce((acc, x) => acc + x.floored, 0);
  const adjustments = new Array(entries.length).fill(0);

  if (remainder > 0) {
    const sortedDesc = exact
      .map((x, idx) => ({ idx, frac: x.frac }))
      .sort((a, b) => b.frac - a.frac);
    for (let i = 0; i < remainder; i++) {
      adjustments[sortedDesc[i % sortedDesc.length].idx] += 1;
    }
  } else if (remainder < 0) {
    // Handle slight over-sum tolerances (e.g. 100.009% on large totals)
    const sortedAsc = exact
      .map((x, idx) => ({ idx, frac: x.frac, share: x.floored }))
      .sort((a, b) => a.frac - b.frac);
    let toRemove = Math.abs(remainder);
    while (toRemove > 0 && sortedAsc.length > 0) {
      let removedThisPass = false;
      for (const target of sortedAsc) {
        if (toRemove === 0) break;
        if (exact[target.idx].floored + adjustments[target.idx] > 0) {
          adjustments[target.idx] -= 1;
          toRemove -= 1;
          removedThisPass = true;
        }
      }
      if (!removedThisPass) break;
    }
  }

  return exact.map((x, idx) => ({
    personId: x.personId,
    shareMinor: x.floored + adjustments[idx],
    percentage: x.percentage,
  }));
}

export function computePersonBalances(
  currentUserId: string,
  expenses: Expense[],
  settlements: Settlement[],
  filter: {
    scope: 'all' | 'individual' | 'group';
    groupId?: string;
    currency: CurrencyCode;
  }
): Record<string, number> {
  const net: Record<string, number> = {};
  const add = (personId: string, delta: number) => {
    if (personId === currentUserId || delta === 0) return;
    net[personId] = (net[personId] || 0) + delta;
  };

  for (const exp of expenses) {
    if (exp.deleted) continue;
    if (exp.currency !== filter.currency) continue;
    if (filter.scope === 'individual' && exp.type !== 'individual') continue;
    if (filter.scope === 'group' && exp.type !== 'group') continue;
    if (filter.groupId && exp.groupId !== filter.groupId) continue;

    if (exp.paidBy === currentUserId) {
      for (const s of exp.shares) {
        if (s.personId !== currentUserId) add(s.personId, s.shareMinor);
      }
    } else {
      const myShare = exp.shares.find((s) => s.personId === currentUserId);
      if (myShare) add(exp.paidBy, -myShare.shareMinor);
    }
  }

  for (const st of settlements) {
    if (st.currency !== filter.currency) continue;
    if (filter.scope === 'individual' && st.groupId) continue;
    if (filter.scope === 'group' && !st.groupId) continue;
    if (filter.groupId && st.groupId !== filter.groupId) continue;

    if (st.fromPersonId === currentUserId) add(st.toPersonId, st.amountMinor);
    else if (st.toPersonId === currentUserId) add(st.fromPersonId, -st.amountMinor);
  }

  return net;
}

export function simplifyGroupDebts(
  groupId: string,
  memberIds: string[],
  expenses: Expense[],
  settlements: Settlement[],
  currency: CurrencyCode
): { memberNet: Record<string, number>; transfers: SimplifiedTransfer[] } {
  const memberNet: Record<string, number> = {};
  for (const m of memberIds) memberNet[m] = 0;

  for (const exp of expenses) {
    if (exp.deleted || exp.groupId !== groupId || exp.currency !== currency) continue;
    memberNet[exp.paidBy] = (memberNet[exp.paidBy] || 0) + exp.amountMinor;
    for (const s of exp.shares) {
      memberNet[s.personId] = (memberNet[s.personId] || 0) - s.shareMinor;
    }
  }

  for (const st of settlements) {
    if (st.groupId !== groupId || st.currency !== currency) continue;
    memberNet[st.fromPersonId] = (memberNet[st.fromPersonId] || 0) + st.amountMinor;
    memberNet[st.toPersonId] = (memberNet[st.toPersonId] || 0) - st.amountMinor;
  }

  const debtors: { id: string; amount: number }[] = [];
  const creditors: { id: string; amount: number }[] = [];

  for (const [id, bal] of Object.entries(memberNet)) {
    if (bal < 0) debtors.push({ id, amount: -bal });
    else if (bal > 0) creditors.push({ id, amount: bal });
  }

  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const transfers: SimplifiedTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const settleAmt = Math.min(debtors[i].amount, creditors[j].amount);
    if (settleAmt > 0) {
      transfers.push({
        fromPersonId: debtors[i].id,
        toPersonId: creditors[j].id,
        amountMinor: settleAmt,
      });
    }
    debtors[i].amount -= settleAmt;
    creditors[j].amount -= settleAmt;
    if (debtors[i].amount === 0) i++;
    if (creditors[j].amount === 0) j++;
  }

  return { memberNet, transfers };
}
