import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BackupMetadata,
  BackupPolicyInfo,
  BackupSnapshot,
  BackupTrigger,
  CategoryBudget,
  Transaction,
} from '../shared/types';

const BACKUP_ID_RE = /^bkp_[0-9]{8}T[0-9]{6}Z_[a-z0-9_]{4,32}$/;
const DEFAULT_MAX_RETAINED = 30;
const MAX_TRANSACTIONS_PER_BACKUP = 1000;
const MAX_BUDGETS_PER_BACKUP = 50;

export interface WorkspaceBackupSource {
  workspaceId: string;
  transactions: Transaction[];
  budgets: CategoryBudget[];
}

export interface CreateBackupOptions {
  transactions: Transaction[];
  budgets: CategoryBudget[];
  trigger: BackupTrigger;
  note?: string;
}

export class BackupManager {
  private baseDir: string;
  private maxRetained: number;
  private lastStartupRunAt: string | null = null;
  private bootBackedUpWorkspaces = new Set<string>();

  constructor(options?: { baseDir?: string; maxRetained?: number }) {
    this.baseDir = path.resolve(options?.baseDir ?? path.join(process.cwd(), 'backups'));
    this.maxRetained = options?.maxRetained ?? DEFAULT_MAX_RETAINED;
  }

  /**
   * Maps any workspaceId to a deterministic, traversal-proof subdirectory inside baseDir.
   */
  private resolveWorkspaceDir(workspaceId: string): string {
    const hash = crypto.createHash('sha256').update(workspaceId, 'utf8').digest('hex').slice(0, 24);
    const dirName = `ws_${hash}`;
    const resolved = path.resolve(this.baseDir, dirName);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid backup workspace directory path.');
    }
    return resolved;
  }

  /**
   * Resolves a backup JSON file strictly confined inside the caller's workspace directory.
   */
  private resolveBackupFilePath(workspaceId: string, backupId: string): string | null {
    if (!BACKUP_ID_RE.test(backupId)) {
      return null;
    }
    const workspaceDir = this.resolveWorkspaceDir(workspaceId);
    const targetPath = path.resolve(workspaceDir, `${backupId}.json`);
    if (!targetPath.startsWith(workspaceDir + path.sep)) {
      return null;
    }
    return targetPath;
  }

  private ensureDir(dirPath: string): void {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
  }

  private pruneOldBackups(workspaceDir: string): void {
    if (!fs.existsSync(workspaceDir)) return;
    const files = fs
      .readdirSync(workspaceDir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const fullPath = path.resolve(workspaceDir, name);
        if (!fullPath.startsWith(workspaceDir + path.sep)) return null;
        try {
          const stat = fs.statSync(fullPath);
          return { name, fullPath, mtimeMs: stat.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((item): item is { name: string; fullPath: string; mtimeMs: number } => item !== null)
      .sort((a, b) => b.name.localeCompare(a.name));

    if (files.length <= this.maxRetained) return;
    const toRemove = files.slice(this.maxRetained);
    for (const old of toRemove) {
      try {
        fs.unlinkSync(old.fullPath);
      } catch {
        // ignore individual cleanup errors
      }
    }
  }

  createBackup(workspaceId: string, options: CreateBackupOptions): BackupMetadata {
    const workspaceDir = this.resolveWorkspaceDir(workspaceId);
    this.ensureDir(workspaceDir);

    const now = new Date();
    const iso = now.toISOString();
    const compactTs = iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const suffix = crypto.randomBytes(3).toString('hex');
    const id = `bkp_${compactTs}_${options.trigger}_${suffix}`;

    const safeNote =
      typeof options.note === 'string' && options.note.trim().length > 0
        ? options.note.trim().slice(0, 120)
        : options.trigger === 'startup'
          ? '服务启动自动备份'
          : options.trigger === 'pre_restore'
            ? '恢复操作前自动保护备份'
            : '手动备份快照';

    const snapshot: BackupSnapshot = {
      version: 1,
      id,
      trigger: options.trigger,
      note: safeNote,
      createdAt: iso,
      transactions: options.transactions.slice(0, MAX_TRANSACTIONS_PER_BACKUP),
      budgets: options.budgets.slice(0, MAX_BUDGETS_PER_BACKUP),
    };

    const targetPath = this.resolveBackupFilePath(workspaceId, id);
    if (!targetPath) {
      throw new Error('Failed to construct valid backup file path.');
    }

    const serialized = JSON.stringify(snapshot, null, 2);
    const tmpPath = `${targetPath}.tmp`;
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, targetPath);

    this.pruneOldBackups(workspaceDir);

    return {
      id: snapshot.id,
      trigger: snapshot.trigger,
      note: snapshot.note,
      createdAt: snapshot.createdAt,
      transactionCount: snapshot.transactions.length,
      budgetCount: snapshot.budgets.length,
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
    };
  }

  /**
   * Runs once on server startup to automatically snapshot every persisted workspace that has data.
   */
  createStartupBackups(sources: WorkspaceBackupSource[]): {
    backedUpCount: number;
    timestamp: string;
  } {
    const timestamp = new Date().toISOString();
    this.lastStartupRunAt = timestamp;
    let backedUpCount = 0;

    for (const source of sources) {
      if (source.transactions.length === 0 && source.budgets.length === 0) {
        continue;
      }
      try {
        this.createBackup(source.workspaceId, {
          transactions: source.transactions,
          budgets: source.budgets,
          trigger: 'startup',
          note: '服务启动自动备份',
        });
        this.bootBackedUpWorkspaces.add(source.workspaceId);
        backedUpCount += 1;
      } catch (err) {
        console.error(`Startup backup failed for workspace:`, err);
      }
    }

    return { backedUpCount, timestamp };
  }

  /**
   * Ensures a workspace synced from the client gets an automatic startup backup once per server boot
   * even if the server started before the first cloud sync arrived.
   */
  ensureBootBackupForWorkspace(
    workspaceId: string,
    transactions: Transaction[],
    budgets: CategoryBudget[],
  ): BackupMetadata | null {
    if (this.bootBackedUpWorkspaces.has(workspaceId)) {
      return null;
    }
    if (transactions.length === 0 && budgets.length === 0) {
      return null;
    }
    this.bootBackedUpWorkspaces.add(workspaceId);
    const meta = this.createBackup(workspaceId, {
      transactions,
      budgets,
      trigger: 'startup',
      note: '服务启动后首次同步自动备份',
    });
    if (!this.lastStartupRunAt) {
      this.lastStartupRunAt = meta.createdAt;
    }
    return meta;
  }

  listBackups(workspaceId: string): BackupMetadata[] {
    const workspaceDir = this.resolveWorkspaceDir(workspaceId);
    if (!fs.existsSync(workspaceDir)) {
      return [];
    }

    const entries = fs.readdirSync(workspaceDir).filter((name) => name.endsWith('.json'));
    const results: BackupMetadata[] = [];

    for (const fileName of entries) {
      const id = fileName.slice(0, -'.json'.length);
      const filePath = this.resolveBackupFilePath(workspaceId, id);
      if (!filePath) continue;
      try {
        const stat = fs.statSync(filePath);
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<BackupSnapshot>;
        results.push({
          id: typeof parsed.id === 'string' ? parsed.id : id,
          trigger:
            parsed.trigger === 'startup' ||
            parsed.trigger === 'manual' ||
            parsed.trigger === 'pre_restore'
              ? parsed.trigger
              : 'manual',
          note: typeof parsed.note === 'string' ? parsed.note : '',
          createdAt:
            typeof parsed.createdAt === 'string'
              ? parsed.createdAt
              : stat.mtime.toISOString(),
          transactionCount: Array.isArray(parsed.transactions) ? parsed.transactions.length : 0,
          budgetCount: Array.isArray(parsed.budgets) ? parsed.budgets.length : 0,
          sizeBytes: stat.size,
        });
      } catch {
        // skip unreadable or corrupted file
      }
    }

    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getBackup(workspaceId: string, backupId: string): BackupSnapshot | null {
    const filePath = this.resolveBackupFilePath(workspaceId, backupId);
    if (!filePath || !fs.existsSync(filePath)) {
      return null;
    }
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<BackupSnapshot>;
      return {
        version: 1,
        id: typeof parsed.id === 'string' ? parsed.id : backupId,
        trigger:
          parsed.trigger === 'startup' ||
          parsed.trigger === 'manual' ||
          parsed.trigger === 'pre_restore'
            ? parsed.trigger
            : 'manual',
        note: typeof parsed.note === 'string' ? parsed.note : '',
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        budgets: Array.isArray(parsed.budgets) ? parsed.budgets : [],
      };
    } catch {
      return null;
    }
  }

  deleteBackup(workspaceId: string, backupId: string): boolean {
    const filePath = this.resolveBackupFilePath(workspaceId, backupId);
    if (!filePath || !fs.existsSync(filePath)) {
      return false;
    }
    try {
      fs.unlinkSync(filePath);
      return true;
    } catch {
      return false;
    }
  }

  getPolicyInfo(): BackupPolicyInfo {
    return {
      autoBackupOnStartup: true,
      maxRetained: this.maxRetained,
      backupDirLabel: './backups',
      lastStartupRunAt: this.lastStartupRunAt,
    };
  }
}

export const backupManager = new BackupManager();
