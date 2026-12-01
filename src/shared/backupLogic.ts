import { validateBudgetInput, validateTransactionInput } from './ledgerLogic';
import {
  BackupSnapshot,
  CategoryBudget,
  RestoreMode,
  Transaction,
} from './types';

const SAFE_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_IMPORT_TRANSACTIONS = 1000;
const MAX_IMPORT_BUDGETS = 50;

export interface ValidatedBackupImport {
  ok: boolean;
  transactions: Transaction[];
  budgets: CategoryBudget[];
  skippedTransactions: number;
  skippedBudgets: number;
  errors: string[];
}

export interface RestorePlan {
  mode: RestoreMode;
  transactionsToCreate: Transaction[];
  transactionsToUpdate: Transaction[];
  transactionIdsToDelete: string[];
  transactionsUnchanged: number;
  budgetsToCreate: CategoryBudget[];
  budgetsToUpdate: { existingId: string; budget: CategoryBudget }[];
  budgetIdsToDelete: string[];
  budgetsUnchanged: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildClientBackupPayload(
  transactions: Transaction[],
  budgets: CategoryBudget[],
  note = '手动导出备份',
): BackupSnapshot {
  const now = new Date().toISOString();
  const compactTs = now.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return {
    version: 1,
    id: `bkp_${compactTs}_export`,
    trigger: 'manual',
    note: note.trim().slice(0, 120),
    createdAt: now,
    transactions: transactions.slice(0, MAX_IMPORT_TRANSACTIONS),
    budgets: budgets.slice(0, MAX_IMPORT_BUDGETS),
  };
}

/**
 * Validates and sanitizes an untrusted JSON backup object (from file upload or backup API).
 * Supports both the standard BackupSnapshot object and a raw array of transactions.
 */
export function validateBackupPayload(raw: unknown): ValidatedBackupImport {
  if (!raw || (typeof raw !== 'object' && !Array.isArray(raw))) {
    return {
      ok: false,
      transactions: [],
      budgets: [],
      skippedTransactions: 0,
      skippedBudgets: 0,
      errors: ['备份文件格式无效：根节点必须为 JSON 对象或账单数组。'],
    };
  }

  let rawTransactions: unknown[] = [];
  let rawBudgets: unknown[] = [];

  if (Array.isArray(raw)) {
    rawTransactions = raw;
  } else {
    const obj = raw as Record<string, unknown>;
    if (!Array.isArray(obj.transactions) && !Array.isArray(obj.budgets)) {
      return {
        ok: false,
        transactions: [],
        budgets: [],
        skippedTransactions: 0,
        skippedBudgets: 0,
        errors: ['备份文件中缺少 transactions 或 budgets 数组。'],
      };
    }
    rawTransactions = Array.isArray(obj.transactions) ? obj.transactions : [];
    rawBudgets = Array.isArray(obj.budgets) ? obj.budgets : [];
  }

  const now = new Date().toISOString();
  const cleanTransactions: Transaction[] = [];
  const seenTxIds = new Set<string>();
  let skippedTransactions = 0;

  for (let i = 0; i < Math.min(rawTransactions.length, MAX_IMPORT_TRANSACTIONS); i++) {
    const item = rawTransactions[i];
    if (!item || typeof item !== 'object') {
      skippedTransactions += 1;
      continue;
    }
    const rec = item as Record<string, unknown>;
    const validated = validateTransactionInput({
      type: rec.type as Transaction['type'],
      amount: typeof rec.amount === 'number' ? rec.amount : Number(rec.amount),
      currency: rec.currency as Transaction['currency'],
      category: typeof rec.category === 'string' ? rec.category : '',
      merchant: typeof rec.merchant === 'string' ? rec.merchant : '',
      note: typeof rec.note === 'string' ? rec.note : '',
      paymentMethod: typeof rec.paymentMethod === 'string' ? rec.paymentMethod : '微信支付',
      occurredOn: typeof rec.occurredOn === 'string' ? rec.occurredOn : undefined,
      source: rec.source as Transaction['source'],
    });
    if (!validated.ok || !validated.data) {
      skippedTransactions += 1;
      continue;
    }

    const rawId = typeof rec.id === 'string' && SAFE_DOC_ID_RE.test(rec.id) ? rec.id : `imp_tx_${i + 1}`;
    const uniqueId = seenTxIds.has(rawId) ? `${rawId}_${i + 1}`.slice(0, 128) : rawId;
    seenTxIds.add(uniqueId);

    cleanTransactions.push({
      id: uniqueId,
      userId: typeof rec.userId === 'string' && SAFE_DOC_ID_RE.test(rec.userId) ? rec.userId : 'imported',
      ...validated.data,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : now,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : now,
    });
  }

  if (rawTransactions.length > MAX_IMPORT_TRANSACTIONS) {
    skippedTransactions += rawTransactions.length - MAX_IMPORT_TRANSACTIONS;
  }

  const cleanBudgets: CategoryBudget[] = [];
  const seenCategories = new Set<string>();
  let skippedBudgets = 0;

  for (let i = 0; i < Math.min(rawBudgets.length, MAX_IMPORT_BUDGETS); i++) {
    const item = rawBudgets[i];
    if (!item || typeof item !== 'object') {
      skippedBudgets += 1;
      continue;
    }
    const rec = item as Record<string, unknown>;
    const validated = validateBudgetInput(
      typeof rec.category === 'string' ? rec.category : '',
      typeof rec.monthlyLimit === 'number' ? rec.monthlyLimit : Number(rec.monthlyLimit),
    );
    if (!validated.ok || !validated.data) {
      skippedBudgets += 1;
      continue;
    }
    if (seenCategories.has(validated.data.category)) {
      skippedBudgets += 1;
      continue;
    }
    seenCategories.add(validated.data.category);

    const rawId =
      typeof rec.id === 'string' && SAFE_DOC_ID_RE.test(rec.id) ? rec.id : `imp_bgt_${i + 1}`;
    cleanBudgets.push({
      id: rawId,
      userId: typeof rec.userId === 'string' && SAFE_DOC_ID_RE.test(rec.userId) ? rec.userId : 'imported',
      category: validated.data.category,
      monthlyLimit: validated.data.monthlyLimit,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : now,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : now,
    });
  }

  if (rawBudgets.length > MAX_IMPORT_BUDGETS) {
    skippedBudgets += rawBudgets.length - MAX_IMPORT_BUDGETS;
  }

  if (cleanTransactions.length === 0 && cleanBudgets.length === 0) {
    return {
      ok: false,
      transactions: [],
      budgets: [],
      skippedTransactions,
      skippedBudgets,
      errors: ['未在备份文件中解析到有效的账单或预算记录。'],
    };
  }

  return {
    ok: true,
    transactions: cleanTransactions,
    budgets: cleanBudgets,
    skippedTransactions,
    skippedBudgets,
    errors: [],
  };
}

/**
 * Computes a deterministic restore plan before mutating local or Firestore state.
 * - merge: adds missing transactions (by id) and missing category budgets without removing existing data.
 * - replace: makes current ledger match the backup snapshot (updating shared IDs, adding missing, deleting extras).
 */
export function computeRestorePlan(
  currentTransactions: Transaction[],
  currentBudgets: CategoryBudget[],
  backupTransactions: Transaction[],
  backupBudgets: CategoryBudget[],
  mode: RestoreMode,
): RestorePlan {
  const currentTxById = new Map(currentTransactions.map((tx) => [tx.id, tx]));
  const backupTxIds = new Set(backupTransactions.map((tx) => tx.id));

  const transactionsToCreate: Transaction[] = [];
  const transactionsToUpdate: Transaction[] = [];
  let transactionsUnchanged = 0;

  for (const tx of backupTransactions) {
    if (!currentTxById.has(tx.id)) {
      transactionsToCreate.push(tx);
    } else if (mode === 'replace') {
      transactionsToUpdate.push(tx);
    } else {
      transactionsUnchanged += 1;
    }
  }

  const transactionIdsToDelete =
    mode === 'replace'
      ? currentTransactions.filter((tx) => !backupTxIds.has(tx.id)).map((tx) => tx.id)
      : [];

  const currentBudgetByCategory = new Map(currentBudgets.map((b) => [b.category, b]));
  const backupBudgetCategories = new Set(backupBudgets.map((b) => b.category));

  const budgetsToCreate: CategoryBudget[] = [];
  const budgetsToUpdate: { existingId: string; budget: CategoryBudget }[] = [];
  let budgetsUnchanged = 0;

  for (const b of backupBudgets) {
    const existing = currentBudgetByCategory.get(b.category);
    if (!existing) {
      budgetsToCreate.push(b);
    } else if (mode === 'replace') {
      budgetsToUpdate.push({ existingId: existing.id, budget: b });
    } else {
      budgetsUnchanged += 1;
    }
  }

  const budgetIdsToDelete =
    mode === 'replace'
      ? currentBudgets
          .filter((b) => !backupBudgetCategories.has(b.category))
          .map((b) => b.id)
      : [];

  return {
    mode,
    transactionsToCreate,
    transactionsToUpdate,
    transactionIdsToDelete,
    transactionsUnchanged,
    budgetsToCreate,
    budgetsToUpdate,
    budgetIdsToDelete,
    budgetsUnchanged,
  };
}
