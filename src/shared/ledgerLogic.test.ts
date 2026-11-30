import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCategoryBreakdown,
  computeLedgerSummary,
  computeMonthlyTrend,
  filterTransactions,
  shiftMonth,
  transactionsToCsv,
  validateBudgetInput,
  validateTransactionInput,
} from './ledgerLogic';
import { SEED_BUDGETS, SEED_TRANSACTIONS } from './types';

test('validateTransactionInput accepts valid expense and rounds money', () => {
  const result = validateTransactionInput({
    type: 'expense',
    amount: 42.556,
    category: '餐饮美食',
    merchant: 'Manner Coffee',
    note: '拿铁',
    paymentMethod: '微信支付',
    occurredOn: '2026-11-30',
    source: 'ai',
  });
  assert.equal(result.ok, true);
  assert.equal(result.data?.amount, 42.56);
  assert.equal(result.data?.currency, 'CNY');
  assert.equal(result.data?.source, 'ai');
});

test('validateTransactionInput rejects non-positive amounts and invalid dates', () => {
  const neg = validateTransactionInput({
    type: 'expense',
    amount: -10,
    category: '餐饮美食',
    occurredOn: '2026-02-30',
  });
  assert.equal(neg.ok, false);
  assert.ok(neg.errors.length >= 2);

  const zero = validateTransactionInput({
    type: 'income',
    amount: 0,
    category: '',
    occurredOn: '2026-11-30',
  });
  assert.equal(zero.ok, false);
  assert.ok(zero.errors.some((e) => e.includes('金额')));
  assert.ok(zero.errors.some((e) => e.includes('分类')));
});

test('validateBudgetInput enforces positive cap and category bounds', () => {
  assert.equal(validateBudgetInput('餐饮美食', 2000).ok, true);
  assert.equal(validateBudgetInput('', 2000).ok, false);
  assert.equal(validateBudgetInput('餐饮美食', 0).ok, false);
});

test('filterTransactions filters by month, type, source, and keyword in descending date order', () => {
  const nov = filterTransactions(SEED_TRANSACTIONS, {
    month: '2026-11',
    type: 'all',
    category: 'all',
    source: 'all',
    search: '',
  });
  assert.equal(nov.length, 8);
  assert.equal(nov[0].occurredOn, '2026-11-29');

  const mcpOnly = filterTransactions(SEED_TRANSACTIONS, {
    month: '2026-11',
    type: 'expense',
    category: 'all',
    source: 'mcp',
    search: '',
  });
  assert.equal(mcpOnly.length, 2);

  const searchCoffee = filterTransactions(SEED_TRANSACTIONS, {
    month: 'all',
    type: 'all',
    category: 'all',
    source: 'all',
    search: 'manner',
  });
  assert.equal(searchCoffee.length, 1);
  assert.equal(searchCoffee[0].merchant, 'Manner Coffee');
});

test('computeLedgerSummary and computeCategoryBreakdown compute exact totals', () => {
  const nov = filterTransactions(SEED_TRANSACTIONS, {
    month: '2026-11',
    type: 'all',
    category: 'all',
    source: 'all',
    search: '',
  });
  const summary = computeLedgerSummary(nov, 10000);
  // Expenses: 4800 + 148 + 318.5 + 86 + 268 + 42 = 5662.5
  // Income: 24500 + 3200 = 27700
  assert.equal(summary.totalExpense, 5662.5);
  assert.equal(summary.totalIncome, 27700);
  assert.equal(summary.netBalance, 22037.5);
  assert.equal(summary.budgetUtilization, 56.63);

  const breakdown = computeCategoryBreakdown(nov, SEED_BUDGETS, 'expense');
  assert.equal(breakdown[0].category, '住房物业');
  assert.equal(breakdown[0].amount, 4800);
  assert.equal(breakdown[0].budgetUsage, 96);
});

test('computeMonthlyTrend builds 6-month series and shiftMonth handles year boundary', () => {
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  const trend = computeMonthlyTrend(SEED_TRANSACTIONS, '2026-11', 6);
  assert.equal(trend.length, 6);
  assert.equal(trend[5].month, '2026-11');
  assert.equal(trend[5].expense, 5662.5);
  assert.equal(trend[4].month, '2026-10');
  assert.equal(trend[4].expense, 5710);
});

test('transactionsToCsv escapes quotes and neutralizes CSV formula injection', () => {
  const csv = transactionsToCsv([
    {
      ...SEED_TRANSACTIONS[0],
      merchant: '=CMD("evil")',
      note: 'contains, comma and "quote"',
    },
  ]);
  assert.ok(csv.includes("'=CMD(\"\"evil\"\")") || csv.includes('"\'=CMD(""evil"")"'));
  assert.ok(csv.includes('"contains, comma and ""quote"""'));
});
