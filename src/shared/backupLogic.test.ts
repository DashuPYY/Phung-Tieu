import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildClientBackupPayload,
  computeRestorePlan,
  formatBytes,
  validateBackupPayload,
} from './backupLogic.ts';
import { SEED_BUDGETS, SEED_TRANSACTIONS } from './types.ts';

test('validateBackupPayload accepts valid BackupSnapshot and skips malformed rows', () => {
  const payload = buildClientBackupPayload(SEED_TRANSACTIONS.slice(0, 2), SEED_BUDGETS.slice(0, 2));
  const corrupted = {
    ...payload,
    transactions: [
      ...payload.transactions,
      { id: 'bad', type: 'expense', amount: -50, category: '餐饮美食' },
    ],
    budgets: [
      ...payload.budgets,
      { id: 'bad_bgt', category: '餐饮美食', monthlyLimit: 999 }, // duplicate category
      { id: 'bad_bgt_2', category: '娱乐', monthlyLimit: 0 }, // invalid limit
    ],
  };

  const result = validateBackupPayload(corrupted);
  assert.equal(result.ok, true);
  assert.equal(result.transactions.length, 2);
  assert.equal(result.skippedTransactions, 1);
  assert.equal(result.budgets.length, 2);
  assert.equal(result.skippedBudgets, 2);
});

test('validateBackupPayload rejects completely invalid JSON shapes', () => {
  assert.equal(validateBackupPayload(null).ok, false);
  assert.equal(validateBackupPayload({ foo: 'bar' }).ok, false);
  assert.equal(validateBackupPayload({ transactions: [], budgets: [] }).ok, false);
});

test('computeRestorePlan merge mode only adds missing items without deleting existing records', () => {
  const currentTxs = SEED_TRANSACTIONS.slice(0, 2);
  const backupTxs = SEED_TRANSACTIONS.slice(1, 4); // tx_02 overlaps, tx_03 and tx_04 are missing
  const currentBudgets = SEED_BUDGETS.slice(0, 1);
  const backupBudgets = SEED_BUDGETS.slice(0, 3);

  const plan = computeRestorePlan(currentTxs, currentBudgets, backupTxs, backupBudgets, 'merge');
  assert.equal(plan.transactionsToCreate.length, 2);
  assert.equal(plan.transactionsToUpdate.length, 0);
  assert.equal(plan.transactionIdsToDelete.length, 0);
  assert.equal(plan.transactionsUnchanged, 1);
  assert.equal(plan.budgetsToCreate.length, 2);
  assert.equal(plan.budgetIdsToDelete.length, 0);
  assert.equal(plan.budgetsUnchanged, 1);
});

test('computeRestorePlan replace mode updates shared IDs, creates missing, and deletes extras', () => {
  const currentTxs = SEED_TRANSACTIONS.slice(0, 2); // tx_01, tx_02
  const backupTxs = SEED_TRANSACTIONS.slice(1, 3); // tx_02, tx_03
  const currentBudgets = SEED_BUDGETS.slice(0, 2); // food, housing
  const backupBudgets = SEED_BUDGETS.slice(1, 3); // housing, transport

  const plan = computeRestorePlan(currentTxs, currentBudgets, backupTxs, backupBudgets, 'replace');
  assert.deepEqual(
    plan.transactionsToCreate.map((t) => t.id),
    [SEED_TRANSACTIONS[2].id],
  );
  assert.deepEqual(
    plan.transactionsToUpdate.map((t) => t.id),
    [SEED_TRANSACTIONS[1].id],
  );
  assert.deepEqual(plan.transactionIdsToDelete, [SEED_TRANSACTIONS[0].id]);
  assert.deepEqual(
    plan.budgetsToCreate.map((b) => b.category),
    [SEED_BUDGETS[2].category],
  );
  assert.deepEqual(
    plan.budgetsToUpdate.map((u) => u.budget.category),
    [SEED_BUDGETS[1].category],
  );
  assert.deepEqual(plan.budgetIdsToDelete, [SEED_BUDGETS[0].id]);
});

test('formatBytes formats byte sizes cleanly', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(1024 * 1024 * 1.5), '1.50 MB');
});
