import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { RestorePlan } from '../shared/backupLogic';
import {
  SanitizedTransactionInput,
  validateBudgetInput,
  validateTransactionInput,
} from '../shared/ledgerLogic';
import {
  ApiKeyMetadata,
  CategoryBudget,
  CurrencyCode,
  Transaction,
  TransactionInput,
} from '../shared/types';
import { db, handleFirestoreError, OperationType } from './firebase';

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function makeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName: (user.displayName || '记账用户').slice(0, 100),
        email: (user.email || 'unknown@example.com').slice(0, 254),
        currency: 'CNY' as CurrencyCode,
        monthlyBudget: 10000,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserTransactions(
  userId: string,
  onData: (txs: Transaction[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const path = 'transactions';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: Transaction[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          userId: String(d.userId ?? userId),
          type: d.type === 'income' ? 'income' : 'expense',
          amount: Number(d.amount ?? 0),
          currency: (d.currency as CurrencyCode) || 'CNY',
          category: String(d.category ?? '其他支出'),
          merchant: String(d.merchant ?? ''),
          note: String(d.note ?? ''),
          paymentMethod: String(d.paymentMethod ?? '微信支付'),
          occurredOn: String(d.occurredOn ?? ''),
          source: (d.source as Transaction['source']) || 'manual',
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createFirestoreTransaction(
  userId: string,
  input: Partial<TransactionInput>,
  explicitId?: string,
): Promise<Transaction> {
  const validated = validateTransactionInput(input);
  if (!validated.ok || !validated.data) {
    throw new Error(validated.errors.join('；'));
  }
  const clean: SanitizedTransactionInput = validated.data;
  const docId =
    explicitId && /^[a-zA-Z0-9_-]{1,128}$/.test(explicitId)
      ? explicitId
      : makeDocId('tx');
  const path = `transactions/${docId}`;
  try {
    await setDoc(doc(db, 'transactions', docId), {
      userId,
      ...clean,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id: docId,
      userId,
      ...clean,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreTransaction(
  transactionId: string,
  input: Partial<TransactionInput>,
): Promise<void> {
  const validated = validateTransactionInput(input);
  if (!validated.ok || !validated.data) {
    throw new Error(validated.errors.join('；'));
  }
  const clean = validated.data;
  const path = `transactions/${transactionId}`;
  try {
    await updateDoc(doc(db, 'transactions', transactionId), {
      type: clean.type,
      amount: clean.amount,
      currency: clean.currency,
      category: clean.category,
      merchant: clean.merchant,
      note: clean.note,
      paymentMethod: clean.paymentMethod,
      occurredOn: clean.occurredOn,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreTransaction(transactionId: string): Promise<void> {
  const path = `transactions/${transactionId}`;
  try {
    await deleteDoc(doc(db, 'transactions', transactionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserBudgets(
  userId: string,
  onData: (budgets: CategoryBudget[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const path = 'budgets';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: CategoryBudget[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          userId: String(d.userId ?? userId),
          category: String(d.category ?? ''),
          monthlyLimit: Number(d.monthlyLimit ?? 0),
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function upsertFirestoreBudget(
  userId: string,
  existingId: string | undefined,
  category: string,
  monthlyLimit: number,
): Promise<void> {
  const validated = validateBudgetInput(category, monthlyLimit);
  if (!validated.ok || !validated.data) {
    throw new Error(validated.errors.join('；'));
  }
  const clean = validated.data;
  if (existingId) {
    const path = `budgets/${existingId}`;
    try {
      await updateDoc(doc(db, 'budgets', existingId), {
        monthlyLimit: clean.monthlyLimit,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    return;
  }

  const docId = makeDocId('bgt');
  const path = `budgets/${docId}`;
  try {
    await setDoc(doc(db, 'budgets', docId), {
      userId,
      category: clean.category,
      monthlyLimit: clean.monthlyLimit,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeUserApiKeys(
  userId: string,
  onData: (keys: ApiKeyMetadata[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const path = 'apiKeys';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ApiKeyMetadata[] = snapshot.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            userId: String(d.userId ?? userId),
            label: String(d.label ?? ''),
            keyPrefix: String(d.keyPrefix ?? ''),
            keyHash: typeof d.keyHash === 'string' ? d.keyHash : undefined,
            status: d.status === 'revoked' ? ('revoked' as const) : ('active' as const),
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveFirestoreApiKey(
  userId: string,
  record: { id: string; label: string; keyPrefix: string; keyHash: string },
): Promise<void> {
  const path = `apiKeys/${record.id}`;
  try {
    await setDoc(doc(db, 'apiKeys', record.id), {
      userId,
      label: record.label.slice(0, 60),
      keyPrefix: record.keyPrefix.slice(0, 20),
      keyHash: record.keyHash,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeFirestoreApiKey(keyId: string): Promise<void> {
  const path = `apiKeys/${keyId}`;
  try {
    await updateDoc(doc(db, 'apiKeys', keyId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreBudget(budgetId: string): Promise<void> {
  const path = `budgets/${budgetId}`;
  try {
    await deleteDoc(doc(db, 'budgets', budgetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Applies a precomputed RestorePlan to Firestore while strictly honoring
 * immutable createdAt rules and ownership boundaries.
 */
export async function restoreFirestoreLedger(
  userId: string,
  plan: RestorePlan,
): Promise<void> {
  for (const txId of plan.transactionIdsToDelete) {
    await deleteFirestoreTransaction(txId);
  }

  for (const tx of plan.transactionsToUpdate) {
    await updateFirestoreTransaction(tx.id, tx);
  }

  for (const tx of plan.transactionsToCreate) {
    const canReuseId =
      tx.userId === userId &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(tx.id) &&
      !tx.id.startsWith('seed_') &&
      !tx.id.startsWith('imp_');
    await createFirestoreTransaction(userId, tx, canReuseId ? tx.id : undefined);
  }

  for (const bId of plan.budgetIdsToDelete) {
    await deleteFirestoreBudget(bId);
  }

  for (const item of plan.budgetsToUpdate) {
    await upsertFirestoreBudget(
      userId,
      item.existingId,
      item.budget.category,
      item.budget.monthlyLimit,
    );
  }

  for (const b of plan.budgetsToCreate) {
    await upsertFirestoreBudget(userId, undefined, b.category, b.monthlyLimit);
  }
}
