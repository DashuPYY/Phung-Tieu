import { ChangeEvent, FormEvent, useMemo, useRef, useState } from 'react';
import {
  ArchiveRestore,
  CheckCircle2,
  Download,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildClientBackupPayload,
  computeRestorePlan,
  formatBytes,
  validateBackupPayload,
} from '../shared/backupLogic';
import {
  BackupMetadata,
  BackupPolicyInfo,
  BackupSnapshot,
  BackupTrigger,
  CategoryBudget,
  RestoreMode,
  Transaction,
} from '../shared/types';

interface BackupsViewProps {
  transactions: Transaction[];
  budgets: CategoryBudget[];
  backups: BackupMetadata[];
  policy: BackupPolicyInfo | null;
  loading: boolean;
  isSignedIn: boolean;
  onRefresh: () => Promise<void>;
  onCreateBackup: (note: string) => Promise<BackupMetadata>;
  onFetchBackupSnapshot: (backupId: string) => Promise<BackupSnapshot>;
  onDeleteBackup: (backupId: string) => Promise<void>;
  onRestoreSnapshot: (
    snapshot: { transactions: Transaction[]; budgets: CategoryBudget[]; label: string },
    mode: RestoreMode,
  ) => Promise<{ createdTx: number; updatedTx: number; deletedTx: number; createdBudgets: number }>;
}

const TRIGGER_LABELS: Record<BackupTrigger, string> = {
  startup: '启动自动备份',
  manual: '手动备份',
  pre_restore: '恢复前保护',
};

const TRIGGER_TEXT_STYLES: Record<BackupTrigger, string> = {
  startup: 'text-[#2F5D50]',
  manual: 'text-[#5C564E]',
  pre_restore: 'text-[#A87424]',
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '暂无记录';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function downloadJsonFile(payload: BackupSnapshot, filename: string): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

interface PendingRestore {
  label: string;
  createdAt?: string;
  transactions: Transaction[];
  budgets: CategoryBudget[];
  skippedTransactions?: number;
  skippedBudgets?: number;
}

export function BackupsView({
  transactions,
  budgets,
  backups,
  policy,
  loading,
  isSignedIn,
  onRefresh,
  onCreateBackup,
  onFetchBackupSnapshot,
  onDeleteBackup,
  onRestoreSnapshot,
}: BackupsViewProps) {
  const [note, setNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('merge');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const restorePlan = useMemo(() => {
    if (!pendingRestore) return null;
    return computeRestorePlan(
      transactions,
      budgets,
      pendingRestore.transactions,
      pendingRestore.budgets,
      restoreMode,
    );
  }, [pendingRestore, transactions, budgets, restoreMode]);

  const handleManualBackup = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const created = await onCreateBackup(note.trim());
      setNote('');
      setStatusMessage(
        `备份已保存（${created.transactionCount} 笔账单 · ${created.budgetCount} 项预算）。`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '创建备份失败，请稍后重试。');
    } finally {
      setCreating(false);
    }
  };

  const handleExportCurrentJson = () => {
    setErrorMessage(null);
    const payload = buildClientBackupPayload(transactions, budgets, '手动导出本地副本');
    const dateTag = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
    downloadJsonFile(payload, `ledger-backup-${dateTag}.json`);
    setStatusMessage(`已导出包含 ${transactions.length} 笔账单和 ${budgets.length} 项预算的 JSON 备份文件。`);
  };

  const handleDownloadSnapshot = async (meta: BackupMetadata) => {
    setLoadingId(meta.id);
    setErrorMessage(null);
    try {
      const snapshot = await onFetchBackupSnapshot(meta.id);
      downloadJsonFile(snapshot, `${snapshot.id}.json`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '下载备份文件失败。');
    } finally {
      setLoadingId(null);
    }
  };

  const handlePrepareServerRestore = async (meta: BackupMetadata) => {
    setLoadingId(meta.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const snapshot = await onFetchBackupSnapshot(meta.id);
      const validated = validateBackupPayload(snapshot);
      if (!validated.ok) {
        setErrorMessage(validated.errors.join('；'));
        return;
      }
      setRestoreMode('merge');
      setPendingRestore({
        label: `${TRIGGER_LABELS[meta.trigger]}（${formatDateTime(meta.createdAt)}）`,
        createdAt: meta.createdAt,
        transactions: validated.transactions,
        budgets: validated.budgets,
        skippedTransactions: validated.skippedTransactions,
        skippedBudgets: validated.skippedBudgets,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '读取备份快照失败。');
    } finally {
      setLoadingId(null);
    }
  };

  const handleImportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMessage(null);
    setStatusMessage(null);

    if (file.size > 5 * 1024 * 1024) {
      setErrorMessage('导入文件大小不能超过 5 MB。');
      return;
    }

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const validated = validateBackupPayload(parsed);
      if (!validated.ok) {
        setErrorMessage(validated.errors.join('；'));
        return;
      }
      setRestoreMode('merge');
      setPendingRestore({
        label: `本地文件：${file.name}`,
        transactions: validated.transactions,
        budgets: validated.budgets,
        skippedTransactions: validated.skippedTransactions,
        skippedBudgets: validated.skippedBudgets,
      });
    } catch {
      setErrorMessage('无法解析所选文件，请确认它是有效的 JSON 备份文件。');
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setRestoring(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const summary = await onRestoreSnapshot(
        {
          transactions: pendingRestore.transactions,
          budgets: pendingRestore.budgets,
          label: pendingRestore.label,
        },
        restoreMode,
      );
      setPendingRestore(null);
      setStatusMessage(
        restoreMode === 'merge'
          ? `合并恢复完成：新增 ${summary.createdTx} 笔账单、${summary.createdBudgets} 项预算（恢复前已自动保存当前数据快照）。`
          : `完全覆盖恢复完成：新增 ${summary.createdTx} 笔、更新 ${summary.updatedTx} 笔、移除 ${summary.deletedTx} 笔账单（恢复前已自动保存当前数据快照）。`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '执行恢复失败，请稍后重试。');
    } finally {
      setRestoring(false);
    }
  };

  const handleDeleteSnapshot = async (backupId: string) => {
    setLoadingId(backupId);
    setErrorMessage(null);
    try {
      await onDeleteBackup(backupId);
      setConfirmDeleteId(null);
      setStatusMessage('已删除指定备份快照。');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '删除备份失败。');
    } finally {
      setLoadingId(null);
    }
  };

  const latestBackup = backups[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Top 3-column Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="paper-sheet rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#7A7368]">
            <span>自动备份策略</span>
            <ShieldCheck className="w-4 h-4 text-[#2F5D50]" />
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-[#24211E]">
            每次启动服务自动备份
          </p>
          <p className="mt-1 text-xs text-[#7A7368]">
            保存目录 <span className="font-mono text-[#3A3530]">{policy?.backupDirLabel ?? './backups'}</span>
            ，最多保留 {policy?.maxRetained ?? 30} 份
          </p>
        </div>

        <div className="paper-sheet rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#7A7368]">
            <span>当前账本数据</span>
            <HardDrive className="w-4 h-4 text-[#8C8478]" />
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-[#24211E] tabular-nums">
            {transactions.length} 笔账单 · {budgets.length} 项预算
          </p>
          <p className="mt-1 text-xs text-[#7A7368]">
            {isSignedIn ? '已连接云端账本，恢复操作将同步写回云端' : '本地体验模式，恢复操作将即时更新当前工作区'}
          </p>
        </div>

        <div className="paper-sheet rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#7A7368]">
            <span>历史备份快照</span>
            <ArchiveRestore className="w-4 h-4 text-[#8C8478]" />
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-[#24211E] tabular-nums">
            {backups.length} 份可用
          </p>
          <p className="mt-1 text-xs text-[#7A7368] tabular-nums">
            最新：{latestBackup ? formatDateTime(latestBackup.createdAt) : '尚未生成'}
          </p>
        </div>
      </div>

      {/* Feedback Alerts */}
      {statusMessage && (
        <div
          role="status"
          className="px-4 py-3 bg-[#EAF1EE] border border-[#C5D7D0] rounded-xl flex items-center justify-between gap-4 text-xs text-[#244A3F]"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#2F5D50] shrink-0" />
            <span>{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="font-medium underline shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="px-4 py-3 bg-[#FBF0ED] border border-[#ECCAC2] rounded-xl flex items-center justify-between gap-4 text-xs text-[#9C3F2C]"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="font-medium underline shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {/* Restore Preview & Confirmation Card */}
      {pendingRestore && restorePlan && (
        <section
          aria-label="恢复备份确认"
          className="bg-[#FFFDF9] border-2 border-[#2F5D50] rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#24211E]">
                准备恢复备份数据
              </h2>
              <p className="text-xs text-[#5C564E] mt-0.5">
                来源：{pendingRestore.label}（共 {pendingRestore.transactions.length} 笔账单、
                {pendingRestore.budgets.length} 项预算）
                {(pendingRestore.skippedTransactions || 0) > 0 &&
                  ` · 已跳过 ${pendingRestore.skippedTransactions} 条无效账单`}
              </p>
            </div>
            <button
              type="button"
              disabled={restoring}
              onClick={() => setPendingRestore(null)}
              className="text-xs text-[#6B655D] hover:text-[#24211E] underline"
            >
              取消
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setRestoreMode('merge')}
              className={`text-left p-4 rounded-xl border transition-colors ${
                restoreMode === 'merge'
                  ? 'border-[#2F5D50] bg-[#EAF1EE]/65'
                  : 'border-[#E5DDD0] hover:border-[#CFC4B2] bg-[#FFFDF9]'
              }`}
            >
              <p className="font-display text-sm font-semibold text-[#24211E]">合并恢复（推荐）</p>
              <p className="text-xs text-[#5C564E] mt-1 leading-relaxed">
                只补回当前账本中缺失的账单与预算，不会删除或覆盖现有记录。
              </p>
            </button>

            <button
              type="button"
              onClick={() => setRestoreMode('replace')}
              className={`text-left p-4 rounded-xl border transition-colors ${
                restoreMode === 'replace'
                  ? 'border-[#A87424] bg-[#FAF3E6]'
                  : 'border-[#E5DDD0] hover:border-[#CFC4B2] bg-[#FFFDF9]'
              }`}
            >
              <p className="font-display text-sm font-semibold text-[#24211E]">完全覆盖恢复</p>
              <p className="text-xs text-[#5C564E] mt-1 leading-relaxed">
                将账本完全还原到该备份时刻的状态。执行前会自动为当前数据创建一份保护快照。
              </p>
            </button>
          </div>

          <div className="bg-[#F7F4EC] border border-[#E5DDD0] rounded-lg px-4 py-3 text-xs text-[#46413B] flex flex-wrap gap-x-6 gap-y-1.5 tabular-nums">
            <span>
              账单变更：新增 <strong className="text-[#2F5D50]">{restorePlan.transactionsToCreate.length}</strong> 笔 · 更新{' '}
              <strong>{restorePlan.transactionsToUpdate.length}</strong> 笔 · 移除{' '}
              <strong className={restorePlan.transactionIdsToDelete.length > 0 ? 'text-[#B6503B]' : ''}>
                {restorePlan.transactionIdsToDelete.length}
              </strong>{' '}
              笔
            </span>
            <span>
              预算变更：新增 <strong className="text-[#2F5D50]">{restorePlan.budgetsToCreate.length}</strong> 项 · 更新{' '}
              <strong>{restorePlan.budgetsToUpdate.length}</strong> 项 · 移除{' '}
              <strong className={restorePlan.budgetIdsToDelete.length > 0 ? 'text-[#B6503B]' : ''}>
                {restorePlan.budgetIdsToDelete.length}
              </strong>{' '}
              项
            </span>
          </div>

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={restoring}
              onClick={() => setPendingRestore(null)}
              className="px-4 py-2 text-xs font-medium text-[#5C564E] bg-[#EFEAE0] hover:bg-[#E5DDD0] rounded-lg transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              disabled={restoring}
              onClick={handleConfirmRestore}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFDF9] rounded-lg transition-colors disabled:opacity-50 ${
                restoreMode === 'replace'
                  ? 'bg-[#A87424] hover:bg-[#8E611D]'
                  : 'bg-[#2F5D50] hover:bg-[#244A3F]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {restoring ? '正在恢复...' : '确认执行恢复'}
            </button>
          </div>
        </section>
      )}

      {/* Manual Snapshot + Export / Import Card */}
      <section className="paper-sheet rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#24211E]">
              创建备份与导入导出
            </h2>
            <p className="text-xs text-[#6B655D] mt-0.5">
              服务每次启动都会自动生成备份快照；在批量修改或清理前，也可以随时手动备份或导出 JSON 文件留存。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCurrentJson}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#46413B] bg-[#FFFDF9] border border-[#DDD4C4] hover:bg-[#EFEAE0] rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              导出 JSON 文件
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#46413B] bg-[#FFFDF9] border border-[#DDD4C4] hover:bg-[#EFEAE0] rounded-lg transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              从 JSON 导入恢复
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFileChange}
              className="hidden"
              aria-label="选择 JSON 备份文件"
            />
          </div>
        </div>

        <form onSubmit={handleManualBackup} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={120}
            placeholder="备份备注（可选，例如：11月对账前备份）"
            className="flex-1 px-3.5 py-2 text-sm bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] placeholder:text-[#9A9287] focus:outline-none focus:border-[#2F5D50] focus:ring-2 focus:ring-[#2F5D50]/15 focus:bg-[#FFFDF9]"
          />
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <HardDrive className="w-4 h-4" />
            {creating ? '正在备份...' : '立即创建备份'}
          </button>
        </form>
      </section>

      {/* Server Backup Snapshots List */}
      <section className="paper-sheet rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EAE3D7] flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#24211E]">
              服务端备份历史
            </h2>
            <p className="text-xs text-[#6B655D] mt-0.5">
              包含每次服务启动自动生成的快照、手动备份以及恢复前的自动保护快照。
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#5C564E] hover:text-[#24211E] bg-[#EFEAE0] hover:bg-[#E5DDD0] rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新列表
          </button>
        </div>

        {backups.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="font-display text-sm font-semibold text-[#24211E]">当前工作区暂无备份快照</p>
            <p className="text-xs text-[#7A7368] mt-1">
              点击上方「立即创建备份」，或重启服务后系统将自动为您保存第一份快照。
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#EFE9DE]">
            {backups.map((item) => {
              const busy = loadingId === item.id;
              return (
                <div
                  key={item.id}
                  className="px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-[#F7F4EC]/60 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={`text-xs font-semibold ${TRIGGER_TEXT_STYLES[item.trigger]}`}>
                        {TRIGGER_LABELS[item.trigger]}
                      </span>
                      <span className="text-[#C8BDAE]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-sm font-medium text-[#24211E] font-mono tabular-nums">
                        {formatDateTime(item.createdAt)}
                      </span>
                      <span className="text-[#C8BDAE]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs text-[#8C8478] font-mono tabular-nums">
                        {formatBytes(item.sizeBytes)}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B655D] truncate">
                      {item.note || '自动备份快照'} ·{' '}
                      <span className="tabular-nums text-[#7A7368]">
                        {item.transactionCount} 笔账单 · {item.budgetCount} 项预算
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy || restoring}
                      onClick={() => void handlePrepareServerRestore(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#2F5D50] bg-[#EAF1EE] hover:bg-[#DCE9E3] border border-[#C5D7D0] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      恢复
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDownloadSnapshot(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#46413B] bg-[#FFFDF9] hover:bg-[#EFEAE0] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      下载
                    </button>
                    {confirmDeleteId === item.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteSnapshot(item.id)}
                          className="px-2.5 py-1.5 text-xs font-medium text-[#FFFDF9] bg-[#B6503B] hover:bg-[#9C3F2C] rounded-lg transition-colors whitespace-nowrap"
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 text-xs text-[#6B655D] hover:text-[#24211E]"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(item.id)}
                        aria-label="删除此备份"
                        className="p-1.5 text-[#8C8478] hover:text-[#B6503B] rounded-lg transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
