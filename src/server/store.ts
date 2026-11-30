import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeCategoryBreakdown,
  computeLedgerSummary,
  filterTransactions,
  getCurrentMonthString,
  validateTransactionInput,
} from '../shared/ledgerLogic';
import {
  SEED_BUDGETS,
  SEED_TRANSACTIONS,
  Transaction,
  TransactionInput,
} from '../shared/types';

export interface StoredApiKey {
  id: string;
  workspaceId: string;
  label: string;
  keyPrefix: string;
  keyHash: string;
  status: 'active' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export interface InboundEvent {
  eventId: string;
  action: 'upsert' | 'delete';
  transaction?: Transaction;
  transactionId?: string;
  timestamp: string;
}

interface PersistedState {
  workspaces: Record<string, Transaction[]>;
  apiKeys: StoredApiKey[];
  inboundQueues: Record<string, InboundEvent[]>;
}

const DATA_FILE = path.resolve(process.cwd(), '.ledger-server-state.json');

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function generateApiKey(prefix: 'lmcp_' | 'lmcp_sbx_' = 'lmcp_'): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const secret = crypto.randomBytes(24).toString('hex');
  const rawKey = `${prefix}${secret}`;
  return {
    rawKey,
    keyPrefix: `${rawKey.slice(0, 12)}...`,
    keyHash: hashApiKey(rawKey),
  };
}

export class LedgerServerStore {
  private workspaces = new Map<string, Transaction[]>();
  private apiKeys = new Map<string, StoredApiKey>();
  private inboundQueues = new Map<string, InboundEvent[]>();
  private persistToDisk: boolean;

  constructor(options?: { persistToDisk?: boolean }) {
    this.persistToDisk = options?.persistToDisk ?? true;
    if (this.persistToDisk) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(DATA_FILE)) return;
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (parsed.workspaces) {
        for (const [wid, txs] of Object.entries(parsed.workspaces)) {
          if (Array.isArray(txs)) {
            this.workspaces.set(wid, txs);
          }
        }
      }
      if (Array.isArray(parsed.apiKeys)) {
        for (const key of parsed.apiKeys) {
          this.apiKeys.set(key.id, key);
        }
      }
      if (parsed.inboundQueues) {
        for (const [wid, events] of Object.entries(parsed.inboundQueues)) {
          if (Array.isArray(events)) {
            this.inboundQueues.set(wid, events);
          }
        }
      }
    } catch (err) {
      console.error('Failed to restore ledger server state:', err);
    }
  }

  private saveToDisk(): void {
    if (!this.persistToDisk) return;
    try {
      const state: PersistedState = {
        workspaces: Object.fromEntries(this.workspaces.entries()),
        apiKeys: Array.from(this.apiKeys.values()),
        inboundQueues: Object.fromEntries(this.inboundQueues.entries()),
      };
      const tmpPath = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
      fs.renameSync(tmpPath, DATA_FILE);
    } catch (err) {
      console.error('Failed to persist ledger server state:', err);
    }
  }

  ensureWorkspace(workspaceId: string, seedIfEmpty = false): Transaction[] {
    let existing = this.workspaces.get(workspaceId);
    if (!existing) {
      existing = seedIfEmpty
        ? SEED_TRANSACTIONS.map((tx) => ({ ...tx, userId: workspaceId }))
        : [];
      this.workspaces.set(workspaceId, existing);
      this.saveToDisk();
    }
    return existing;
  }

  syncWorkspaceSnapshot(workspaceId: string, transactions: Transaction[]): void {
    const cleaned = transactions.slice(0, 1000).map((tx) => ({
      ...tx,
      userId: workspaceId,
    }));
    this.workspaces.set(workspaceId, cleaned);
    this.saveToDisk();
  }

  createApiKey(
    workspaceId: string,
    label: string,
    prefix: 'lmcp_' | 'lmcp_sbx_' = 'lmcp_',
  ): { record: StoredApiKey; rawKey: string } {
    const cleanLabel = label.trim().slice(0, 60) || 'External Client';
    const { rawKey, keyPrefix, keyHash } = generateApiKey(prefix);
    const now = new Date().toISOString();
    const record: StoredApiKey = {
      id: `key_${crypto.randomBytes(8).toString('hex')}`,
      workspaceId,
      label: cleanLabel,
      keyPrefix,
      keyHash,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.apiKeys.set(record.id, record);
    this.saveToDisk();
    return { record, rawKey };
  }

  registerExternalKeyHash(record: StoredApiKey): void {
    this.apiKeys.set(record.id, record);
    this.saveToDisk();
  }

  syncWorkspaceApiKeys(
    workspaceId: string,
    keys: {
      id: string;
      label: string;
      keyPrefix: string;
      keyHash: string;
      status: 'active' | 'revoked';
      createdAt?: string;
      updatedAt?: string;
    }[],
  ): number {
    let hydrated = 0;
    const now = new Date().toISOString();
    for (const item of keys.slice(0, 50)) {
      if (
        typeof item.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{4,64}$/.test(item.id) ||
        typeof item.keyHash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(item.keyHash)
      ) {
        continue;
      }
      const existing = this.apiKeys.get(item.id);
      if (existing && existing.workspaceId !== workspaceId) {
        continue;
      }
      this.apiKeys.set(item.id, {
        id: item.id,
        workspaceId,
        label: typeof item.label === 'string' ? item.label.slice(0, 60) : 'External Client',
        keyPrefix: typeof item.keyPrefix === 'string' ? item.keyPrefix.slice(0, 20) : 'lmcp_...',
        keyHash: item.keyHash,
        status: item.status === 'revoked' ? 'revoked' : 'active',
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : now,
      });
      hydrated += 1;
    }
    if (hydrated > 0) {
      this.saveToDisk();
    }
    return hydrated;
  }

  listApiKeys(workspaceId: string): Omit<StoredApiKey, 'keyHash'>[] {
    return Array.from(this.apiKeys.values())
      .filter((k) => k.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ keyHash: _omit, ...rest }) => rest);
  }

  revokeApiKey(workspaceId: string, keyId: string): boolean {
    const found = this.apiKeys.get(keyId);
    if (!found || found.workspaceId !== workspaceId) return false;
    found.status = 'revoked';
    found.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return true;
  }

  verifyApiKey(rawKey: string): StoredApiKey | null {
    if (!rawKey || rawKey.length < 16 || rawKey.length > 160) return null;
    const candidateHash = Buffer.from(hashApiKey(rawKey), 'hex');
    for (const key of this.apiKeys.values()) {
      if (key.status !== 'active') continue;
      const storedHash = Buffer.from(key.keyHash, 'hex');
      if (
        storedHash.length === candidateHash.length &&
        crypto.timingSafeEqual(storedHash, candidateHash)
      ) {
        return key;
      }
    }
    return null;
  }

  listTransactions(
    workspaceId: string,
    opts?: {
      month?: string;
      type?: 'all' | 'expense' | 'income';
      category?: string;
      source?: 'all' | 'manual' | 'ai' | 'mcp' | 'api';
      search?: string;
      limit?: number;
    },
  ): Transaction[] {
    const all = this.ensureWorkspace(workspaceId, workspaceId.startsWith('sandbox_'));
    const filtered = filterTransactions(all, {
      month: opts?.month || 'all',
      type: opts?.type || 'all',
      category: opts?.category || 'all',
      source: opts?.source || 'all',
      search: opts?.search || '',
    });
    const limit = opts?.limit && opts.limit > 0 ? Math.min(opts.limit, 200) : 50;
    return filtered.slice(0, limit);
  }

  recordTransaction(
    workspaceId: string,
    input: Partial<TransactionInput>,
    enqueueForClientSync = true,
  ): { ok: true; transaction: Transaction } | { ok: false; errors: string[] } {
    const validated = validateTransactionInput(input);
    if (!validated.ok || !validated.data) {
      return { ok: false, errors: validated.errors };
    }
    const list = this.ensureWorkspace(workspaceId, workspaceId.startsWith('sandbox_'));
    const now = new Date().toISOString();
    const tx: Transaction = {
      id: `tx_${crypto.randomBytes(8).toString('hex')}`,
      userId: workspaceId,
      ...validated.data,
      createdAt: now,
      updatedAt: now,
    };
    list.unshift(tx);
    if (enqueueForClientSync) {
      this.enqueueInbound(workspaceId, {
        eventId: `evt_${crypto.randomBytes(6).toString('hex')}`,
        action: 'upsert',
        transaction: tx,
        timestamp: now,
      });
    }
    this.saveToDisk();
    return { ok: true, transaction: tx };
  }

  updateTransaction(
    workspaceId: string,
    transactionId: string,
    patch: Partial<TransactionInput>,
    enqueueForClientSync = true,
  ): { ok: true; transaction: Transaction } | { ok: false; errors: string[]; notFound?: boolean } {
    const list = this.ensureWorkspace(workspaceId, workspaceId.startsWith('sandbox_'));
    const idx = list.findIndex((t) => t.id === transactionId);
    if (idx === -1) {
      return { ok: false, errors: ['未找到指定 ID 的账单记录'], notFound: true };
    }
    const existing = list[idx];
    const merged: Partial<TransactionInput> = {
      type: patch.type ?? existing.type,
      amount: patch.amount ?? existing.amount,
      currency: patch.currency ?? existing.currency,
      category: patch.category ?? existing.category,
      merchant: patch.merchant ?? existing.merchant,
      note: patch.note ?? existing.note,
      paymentMethod: patch.paymentMethod ?? existing.paymentMethod,
      occurredOn: patch.occurredOn ?? existing.occurredOn,
      source: existing.source,
    };
    const validated = validateTransactionInput(merged);
    if (!validated.ok || !validated.data) {
      return { ok: false, errors: validated.errors };
    }
    const now = new Date().toISOString();
    const updated: Transaction = {
      ...existing,
      ...validated.data,
      updatedAt: now,
    };
    list[idx] = updated;
    if (enqueueForClientSync) {
      this.enqueueInbound(workspaceId, {
        eventId: `evt_${crypto.randomBytes(6).toString('hex')}`,
        action: 'upsert',
        transaction: updated,
        timestamp: now,
      });
    }
    this.saveToDisk();
    return { ok: true, transaction: updated };
  }

  deleteTransaction(
    workspaceId: string,
    transactionId: string,
    enqueueForClientSync = true,
  ): { ok: true; deletedId: string } | { ok: false; error: string } {
    const list = this.ensureWorkspace(workspaceId, workspaceId.startsWith('sandbox_'));
    const idx = list.findIndex((t) => t.id === transactionId);
    if (idx === -1) {
      return { ok: false, error: '未找到指定 ID 的账单记录' };
    }
    list.splice(idx, 1);
    if (enqueueForClientSync) {
      this.enqueueInbound(workspaceId, {
        eventId: `evt_${crypto.randomBytes(6).toString('hex')}`,
        action: 'delete',
        transactionId,
        timestamp: new Date().toISOString(),
      });
    }
    this.saveToDisk();
    return { ok: true, deletedId: transactionId };
  }

  getSummary(workspaceId: string, month?: string) {
    const targetMonth = month || getCurrentMonthString();
    const txs = this.listTransactions(workspaceId, {
      month: targetMonth,
      limit: 200,
    });
    const summary = computeLedgerSummary(txs, 10000);
    const categories = computeCategoryBreakdown(txs, SEED_BUDGETS, 'expense');
    return {
      month: targetMonth,
      summary,
      topExpenseCategories: categories.slice(0, 6),
    };
  }

  private enqueueInbound(workspaceId: string, event: InboundEvent): void {
    const queue = this.inboundQueues.get(workspaceId) ?? [];
    queue.push(event);
    if (queue.length > 200) {
      queue.splice(0, queue.length - 200);
    }
    this.inboundQueues.set(workspaceId, queue);
  }

  drainInboundEvents(workspaceId: string): InboundEvent[] {
    const queue = this.inboundQueues.get(workspaceId) ?? [];
    if (queue.length === 0) return [];
    this.inboundQueues.set(workspaceId, []);
    this.saveToDisk();
    return queue;
  }
}

export const serverStore = new LedgerServerStore();
