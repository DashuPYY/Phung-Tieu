import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  HelpCircle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { parseUploadedBillFile } from '../lib/billFileReader';
import {
  AiCategorizeItemInput,
  applyDeduplication,
  buildSampleBills,
  ImportedBillRow,
  isValidCategoryForType,
  parseBillMatrix,
  ParsedBillFileSummary,
  toSanitizedTransactionInput,
} from '../shared/billImportLogic';
import { formatCurrency, roundMoney } from '../shared/ledgerLogic';
import {
  ALL_CATEGORIES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  Transaction,
  TransactionInput,
  TransactionType,
} from '../shared/types';

type FilterTab = 'all' | 'ready' | 'other' | 'duplicate' | 'filtered';

interface BillImportViewProps {
  existingTransactions: Transaction[];
  selectedMonth: string;
  activeProviderSummary: string;
  isSignedIn: boolean;
  onAiCategorizeBatch: (
    items: AiCategorizeItemInput[],
  ) => Promise<{ results: { id: string; category: string }[]; providerLabel: string }>;
  onCommitImport: (
    inputs: TransactionInput[],
    options: {
      createSafetyBackup: boolean;
      fileNames: string[];
      onProgress: (done: number, total: number) => void;
    },
  ) => Promise<{ importedCount: number; skippedCount: number; firstError?: string }>;
  onOpenOverview: () => void;
}

const PLATFORM_LABELS = {
  wechat: '微信支付',
  alipay: '支付宝',
  unknown: '未知格式',
} as const;

export function BillImportView({
  existingTransactions,
  selectedMonth,
  activeProviderSummary,
  isSignedIn,
  onAiCategorizeBatch,
  onCommitImport,
  onOpenOverview,
}: BillImportViewProps) {
  const [rows, setRows] = useState<ImportedBillRow[]>([]);
  const [fileSummaries, setFileSummaries] = useState<ParsedBillFileSummary[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');
  const [bulkCategory, setBulkCategory] = useState<string>(EXPENSE_CATEGORIES[0]);

  const [aiRunning, setAiRunning] = useState(false);
  const [aiProgress, setAiProgress] = useState<{ done: number; total: number } | null>(null);
  const [createSafetyBackup, setCreateSafetyBackup] = useState(true);

  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [importResult, setImportResult] = useState<{
    importedCount: number;
    skippedCount: number;
    firstError?: string;
  } | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setParsing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setImportResult(null);

    try {
      const parsedList = await Promise.all(files.map((f) => parseUploadedBillFile(f)));
      const newSummaries: ParsedBillFileSummary[] = [];
      const incomingRows: ImportedBillRow[] = [];

      for (const item of parsedList) {
        newSummaries.push(item.summary);
        incomingRows.push(...item.rows);
      }

      const combinedRaw = [...rows, ...incomingRows];
      const deduped = applyDeduplication(combinedRaw, existingTransactions);

      // Recount duplicates per summary for display
      const dupCountByFile = new Map<string, number>();
      const readyCountByFile = new Map<string, number>();
      for (const r of deduped) {
        if (r.status === 'duplicate') {
          dupCountByFile.set(r.fileName, (dupCountByFile.get(r.fileName) ?? 0) + 1);
        } else if (r.status === 'ready') {
          readyCountByFile.set(r.fileName, (readyCountByFile.get(r.fileName) ?? 0) + 1);
        }
      }

      const mergedSummaries = [...fileSummaries, ...newSummaries].map((s) => ({
        ...s,
        readyCount: readyCountByFile.get(s.fileName) ?? s.readyCount,
        duplicateCount: dupCountByFile.get(s.fileName) ?? 0,
      }));

      setRows(deduped);
      setFileSummaries(mergedSummaries);

      const failedFiles = newSummaries.filter((s) => s.error);
      if (failedFiles.length > 0 && incomingRows.length === 0) {
        setErrorMessage(failedFiles.map((f) => `${f.fileName}：${f.error}`).join('；'));
      } else if (incomingRows.length > 0) {
        setStatusMessage(
          `已解析 ${files.length} 个文件，新增 ${incomingRows.length} 条记录，已完成去重与本地规则归类。`,
        );
      }
    } finally {
      setParsing(false);
    }
  };

  const handleLoadSamples = () => {
    setErrorMessage(null);
    setImportResult(null);
    const samples = buildSampleBills(selectedMonth === 'all' ? '2026-12' : selectedMonth);
    const summaries: ParsedBillFileSummary[] = [];
    const parsedRows: ImportedBillRow[] = [];

    for (const s of samples) {
      const res = parseBillMatrix(s.matrix, s.fileName, 'UTF-8 (示例)');
      summaries.push(res.summary);
      parsedRows.push(...res.rows);
    }

    const deduped = applyDeduplication(parsedRows, existingTransactions);
    setRows(deduped);
    setFileSummaries(summaries);
    setFilterTab('all');
    setStatusMessage('已加载微信支付与支付宝官方格式示例账单，可体验筛选、AI 分类与批量导入。');
  };

  const handleClearAll = () => {
    setRows([]);
    setFileSummaries([]);
    setSearch('');
    setFilterTab('all');
    setStatusMessage(null);
    setErrorMessage(null);
    setImportResult(null);
  };

  const stats = useMemo(() => {
    let selectedCount = 0;
    let selectedExpense = 0;
    let selectedIncome = 0;
    let duplicateCount = 0;
    let filteredCount = 0;
    let otherCount = 0;
    let readyCount = 0;

    for (const r of rows) {
      if (r.status === 'duplicate') duplicateCount += 1;
      else if (r.status === 'neutral' || r.status === 'closed') filteredCount += 1;
      else readyCount += 1;

      const isOther = r.category === '其他支出' || r.category === '其他收入';
      if (isOther && (r.selected || r.status === 'ready')) {
        otherCount += 1;
      }

      if (r.selected) {
        selectedCount += 1;
        if (r.type === 'income') selectedIncome += r.amount;
        else selectedExpense += r.amount;
      }
    }

    return {
      totalCount: rows.length,
      readyCount,
      selectedCount,
      selectedExpense: roundMoney(selectedExpense),
      selectedIncome: roundMoney(selectedIncome),
      selectedNet: roundMoney(selectedIncome - selectedExpense),
      duplicateCount,
      filteredCount,
      otherCount,
    };
  }, [rows]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterTab === 'ready' && !r.selected) return false;
      if (
        filterTab === 'other' &&
        !(r.category === '其他支出' || r.category === '其他收入')
      ) {
        return false;
      }
      if (filterTab === 'duplicate' && r.status !== 'duplicate') return false;
      if (filterTab === 'filtered' && r.status !== 'neutral' && r.status !== 'closed') {
        return false;
      }

      if (q) {
        const hay =
          `${r.merchant} ${r.note} ${r.category} ${r.originalCategory} ${r.paymentMethod} ${r.occurredOn} ${r.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, filterTab, search]);

  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((r) => r.selected);

  const toggleSelectAllVisible = () => {
    const visibleIds = new Set(visibleRows.map((r) => r.rowId));
    const nextVal = !allVisibleSelected;
    setRows((prev) =>
      prev.map((r) => (visibleIds.has(r.rowId) ? { ...r, selected: nextVal } : r)),
    );
  };

  const toggleRow = (rowId: string) => {
    setRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, selected: !r.selected } : r)),
    );
  };

  const updateRowType = (rowId: string, nextType: TransactionType) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const nextCat = isValidCategoryForType(r.category, nextType)
          ? r.category
          : nextType === 'income'
            ? '其他收入'
            : '其他支出';
        return { ...r, type: nextType, category: nextCat };
      }),
    );
  };

  const updateRowCategory = (rowId: string, nextCategory: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId ? { ...r, category: nextCategory, aiOptimized: false } : r,
      ),
    );
  };

  const applyBulkCategory = () => {
    const visibleIds = new Set(visibleRows.filter((r) => r.selected).map((r) => r.rowId));
    if (visibleIds.size === 0) {
      setErrorMessage('请先勾选至少一条记录，再批量修改分类。');
      return;
    }
    const isIncomeCat = (INCOME_CATEGORIES as readonly string[]).includes(bulkCategory);
    setRows((prev) =>
      prev.map((r) => {
        if (!visibleIds.has(r.rowId)) return r;
        return {
          ...r,
          type: isIncomeCat ? 'income' : 'expense',
          category: bulkCategory,
          aiOptimized: false,
        };
      }),
    );
    setErrorMessage(null);
    setStatusMessage(`已将当前筛选视图中 ${visibleIds.size} 条选中记录归类为「${bulkCategory}」。`);
  };

  const handleAiOptimizeOther = async () => {
    const targets = rows.filter(
      (r) =>
        (r.selected || r.status === 'ready') &&
        (r.category === '其他支出' || r.category === '其他收入'),
    );
    if (targets.length === 0) {
      setStatusMessage('当前没有归类为「其他支出 / 其他收入」的待导入记录。');
      return;
    }

    setAiRunning(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setAiProgress({ done: 0, total: targets.length });

    let optimizedTotal = 0;
    let lastProvider = '';

    try {
      const batchSize = 40;
      const updates = new Map<string, string>();

      for (let i = 0; i < targets.length; i += batchSize) {
        const chunk = targets.slice(i, i + batchSize);
        const payload: AiCategorizeItemInput[] = chunk.map((r) => ({
          id: r.rowId,
          platform: r.platform,
          type: r.type,
          amount: r.amount,
          merchant: r.merchant,
          note: r.note,
          originalCategory: r.originalCategory,
        }));

        const res = await onAiCategorizeBatch(payload);
        lastProvider = res.providerLabel;
        for (const item of res.results) {
          updates.set(item.id, item.category);
        }
        setAiProgress({ done: Math.min(i + chunk.length, targets.length), total: targets.length });
      }

      if (updates.size > 0) {
        setRows((prev) =>
          prev.map((r) => {
            const nextCat = updates.get(r.rowId);
            if (!nextCat || nextCat === r.category) return r;
            optimizedTotal += 1;
            return { ...r, category: nextCat, aiOptimized: true };
          }),
        );
      }

      setStatusMessage(
        optimizedTotal > 0
          ? `AI 分类优化完成（${lastProvider}）：已为 ${optimizedTotal} 条记录细化分类，请核对后入账。`
          : `已完成检查（${lastProvider}），暂未发现需要变更的分类。`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `AI 分类优化未能完成：${err.message}（已保留当前草稿，可稍后重试或手动调整）`
          : 'AI 分类优化失败，已保留当前草稿。',
      );
    } finally {
      setAiRunning(false);
      setAiProgress(null);
    }
  };

  const handleConfirmImport = async () => {
    const selectedRows = rows.filter((r) => r.selected);
    if (selectedRows.length === 0) {
      setErrorMessage('请至少勾选 1 笔账单后再执行导入。');
      return;
    }

    setImporting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setImportProgress({ done: 0, total: selectedRows.length });

    try {
      const sanitizedInputs = selectedRows.map((r) => toSanitizedTransactionInput(r));
      const res = await onCommitImport(sanitizedInputs, {
        createSafetyBackup,
        fileNames: fileSummaries.map((s) => s.fileName),
        onProgress: (done, total) => setImportProgress({ done, total }),
      });

      if (res.importedCount === 0) {
        setErrorMessage(
          `未能写入任何账单（共 ${res.skippedCount} 笔失败）：${
            res.firstError || '请检查网络连接，或确认云端 Firestore 安全规则已允许 import 来源。'
          } 已为您保留当前草稿，可直接重试。`,
        );
        return;
      }

      setImportResult(res);
      setRows([]);
      setFileSummaries([]);
      if (res.skippedCount > 0 && res.firstError) {
        setErrorMessage(`有 ${res.skippedCount} 笔记录未能写入：${res.firstError}`);
      }
      setStatusMessage(
        `批量导入完成：成功写入 ${res.importedCount} 笔账单${
          res.skippedCount > 0 ? `，跳过 ${res.skippedCount} 笔异常记录` : ''
        }。`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `批量导入过程中发生错误：${err.message}`
          : '批量导入失败，请稍后重试。',
      );
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Completion Banner */}
      {importResult && (
        <section
          aria-label="导入完成结果"
          className="paper-sheet rounded-xl p-6 border-[#2F5D50] space-y-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#2F5D50] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-[#24211E]">
                账单已安全入账
              </h2>
              <p className="text-sm text-[#5C564E] tabular-nums">
                本次共成功写入 <strong className="text-[#2F5D50]">{importResult.importedCount}</strong>{' '}
                笔账单（来源标记为「账单导入」）
                {importResult.skippedCount > 0 && `，跳过 ${importResult.skippedCount} 笔`}。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onOpenOverview}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] rounded-lg transition-colors whitespace-nowrap"
            >
              <span>前往账单总览查看</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setImportResult(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap"
            >
              <span>继续导入其他文件</span>
            </button>
          </div>
        </section>
      )}

      {/* Upload & Guide Section */}
      <section aria-label="上传账单文件" className="paper-sheet rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#24211E]">
              微信支付 &amp; 支付宝官方账单导入
            </h2>
            <p className="text-xs text-[#6B655D] mt-1 leading-relaxed">
              支持同时拖入多个 <span className="font-mono">.csv</span> /{' '}
              <span className="font-mono">.xlsx</span> 官方导出文件，自动识别 UTF-8 与 GBK
              编码、跳过前言行并在本地完成去重与初筛。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadSamples}
              disabled={parsing || importing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#2F5D50] bg-[#EAF1EE] hover:bg-[#DCE9E3] border border-[#C5D7D0] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>加载示例账单</span>
            </button>
            {rows.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                disabled={importing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#6B655D] hover:text-[#B6503B] bg-[#F7F4EC] hover:bg-[#FBF0ED] border border-[#E5DDD0] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>清空当前草稿</span>
              </button>
            )}
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`cursor-pointer rounded-xl border border-dashed px-6 py-8 text-center transition-colors duration-150 ${
            isDragging
              ? 'border-[#2F5D50] bg-[#EAF1EE]/60'
              : 'border-[#CFC4B2] bg-[#F7F4EC]/70 hover:border-[#2F5D50] hover:bg-[#F7F4EC]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            multiple
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
            aria-label="选择微信支付或支付宝账单文件"
          />
          <div className="mx-auto w-10 h-10 rounded-lg bg-[#FFFDF9] border border-[#E5DDD0] flex items-center justify-center text-[#2F5D50]">
            <Upload className="w-5 h-5" />
          </div>
          <p className="mt-3 text-sm font-medium text-[#24211E]">
            {parsing ? '正在本地解析账单文件...' : '拖拽账单文件到此处，或点击选择文件'}
          </p>
          <p className="mt-1 text-xs text-[#7A7368]">
            支持多文件合并导入（如同时导入本月微信账单与支付宝账单）· 单文件 ≤ 15 MB · 全程本地解析
          </p>
        </div>

        {/* Collapsible Official Export Instructions */}
        <div className="border-t border-[#EAE3D7] pt-3">
          <button
            type="button"
            onClick={() => setGuideOpen((v) => !v)}
            aria-expanded={guideOpen}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5C564E] hover:text-[#24211E] whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5 text-[#8C8478]" />
            <span>如何从微信支付 / 支付宝导出官方账单？</span>
            {guideOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {guideOpen && (
            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-[#5C564E] bg-[#F7F4EC] border border-[#E5DDD0] rounded-lg p-4 leading-relaxed">
              <div>
                <p className="font-semibold text-[#24211E]">微信支付（导出 .xlsx 或 .csv）</p>
                <p className="mt-1">
                  微信 App → 我 → 服务 → 钱包 → 右上角「账单」→「常见问题」→「下载账单」→
                  选择「用于个人对账」并按月/季度发送至邮箱，解压后即可拖入此处。
                </p>
              </div>
              <div>
                <p className="font-semibold text-[#24211E]">支付宝（导出 .csv）</p>
                <p className="mt-1">
                  支付宝 App → 我的 → 账单 → 右上角「…」→「开具交易流水证明」→
                  选择「用于个人对账」并填写邮箱接收压缩包，解压得到 GBK/UTF-8 格式 CSV 即可直接导入。
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Per-File Parse Status */}
        {fileSummaries.length > 0 && (
          <div className="border-t border-[#EAE3D7] pt-3 space-y-1.5">
            {fileSummaries.map((f, idx) => (
              <div
                key={`${f.fileName}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 text-xs py-1"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-medium text-[#24211E] truncate">{f.fileName}</span>
                  <span className="text-[#B3AA9C]" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[#6B655D] whitespace-nowrap">
                    {PLATFORM_LABELS[f.platform]}
                  </span>
                  <span className="text-[#B3AA9C]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-[#7A7368] whitespace-nowrap">{f.encoding}</span>
                </div>
                {f.error ? (
                  <span className="text-[#B6503B]">{f.error}</span>
                ) : (
                  <span className="text-[#6B655D] font-mono tabular-nums whitespace-nowrap">
                    解析 {f.totalRows} 条 · 重复 {f.duplicateCount} · 过滤 {f.filteredCount}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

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
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-[#B6503B] shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="font-medium underline shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {/* Parsed Data Workspace */}
      {rows.length > 0 && (
        <>
          {/* 4-column Summary Strip */}
          <section aria-label="解析汇总统计" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="paper-sheet rounded-xl p-5">
              <p className="text-xs font-medium text-[#7A7368]">全部解析记录</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#24211E] tabular-nums">
                {stats.totalCount} 笔
              </p>
              <p className="mt-1 text-xs text-[#8C8478] tabular-nums">
                来自 {fileSummaries.length} 个账单文件
              </p>
            </div>

            <div className="paper-sheet rounded-xl p-5">
              <p className="text-xs font-medium text-[#7A7368]">预计导入与净收支</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#2F5D50] tabular-nums">
                {stats.selectedCount} 笔
              </p>
              <p className="mt-1 text-xs text-[#6B655D] font-mono tabular-nums">
                支 -{formatCurrency(stats.selectedExpense)} · 收 +{formatCurrency(stats.selectedIncome)}
              </p>
            </div>

            <div className="paper-sheet rounded-xl p-5">
              <p className="text-xs font-medium text-[#7A7368]">检测到疑似重复</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#A87424] tabular-nums">
                {stats.duplicateCount} 笔
              </p>
              <p className="mt-1 text-xs text-[#8C8478]">已默认取消勾选，可随时核对恢复</p>
            </div>

            <div className="paper-sheet rounded-xl p-5">
              <p className="text-xs font-medium text-[#7A7368]">默认过滤（不计收支/关闭）</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#5C564E] tabular-nums">
                {stats.filteredCount} 笔
              </p>
              <p className="mt-1 text-xs text-[#8C8478]">含内部互转、理财申赎与全额退款</p>
            </div>
          </section>

          {/* Filter, Bulk Actions & Preview Table */}
          <section aria-label="账单预览与编辑" className="paper-sheet rounded-xl overflow-hidden">
            {/* Toolbar */}
            <div className="p-4 sm:p-5 border-b border-[#EAE3D7] space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Segmented Filter Tabs */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EFEAE0] border border-[#E2D9C8] rounded-lg">
                  {(
                    [
                      ['all', `全部 (${stats.totalCount})`],
                      ['ready', `待导入 (${stats.selectedCount})`],
                      ['other', `待归类「其他」 (${stats.otherCount})`],
                      ['duplicate', `疑似重复 (${stats.duplicateCount})`],
                      ['filtered', `已过滤 (${stats.filteredCount})`],
                    ] as [FilterTab, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setFilterTab(id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                        filterTab === id
                          ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                          : 'text-[#5C564E] hover:text-[#24211E]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* AI Optimize Other Category Button */}
                <button
                  type="button"
                  disabled={aiRunning || importing || stats.otherCount === 0}
                  onClick={() => void handleAiOptimizeOther()}
                  title={`使用当前已配置通道（${activeProviderSummary}）仅对「其他支出/其他收入」进行智能细分`}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap disabled:opacity-45 ${
                    stats.otherCount > 0
                      ? 'bg-[#2F5D50] hover:bg-[#244A3F] text-[#FFFDF9]'
                      : 'bg-[#EFEAE0] text-[#7A7368] border border-[#DDD4C4]'
                  }`}
                >
                  {aiRunning ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span className="tabular-nums">
                        AI 分类中 {aiProgress ? `${aiProgress.done}/${aiProgress.total}` : '...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span className="tabular-nums">
                        AI 优化「其他」分类{stats.otherCount > 0 ? ` (${stats.otherCount})` : ''}
                      </span>
                    </>
                  )}
                </button>
              </div>

              {/* Search + Bulk Actions Row */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-[200px] max-w-md">
                  <Search className="w-4 h-4 text-[#948C80] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <label htmlFor="import-search" className="sr-only">
                    搜索商户、商品说明或状态
                  </label>
                  <input
                    id="import-search"
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索商户、商品、支付渠道或过滤原因..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] placeholder:text-[#9A9287] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    disabled={visibleRows.length === 0}
                    className="px-3 py-1.5 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap disabled:opacity-45"
                  >
                    {allVisibleSelected ? '取消勾选当前视图' : '全选当前视图'}
                  </button>

                  <div className="inline-flex items-center gap-1.5">
                    <label htmlFor="bulk-category-select" className="sr-only">
                      批量目标分类
                    </label>
                    <select
                      id="bulk-category-select"
                      value={bulkCategory}
                      onChange={(e) => setBulkCategory(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50]"
                    >
                      {ALL_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={applyBulkCategory}
                      className="px-3 py-1.5 text-xs font-medium text-[#46413B] bg-[#FFFDF9] hover:bg-[#EFEAE0] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap"
                    >
                      批量应用分类
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* High-Density Table */}
            {visibleRows.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-[#7A7368]">
                当前筛选条件下没有匹配的账单记录。
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-[#F7F4EC] border-b border-[#EAE3D7] text-xs font-medium text-[#7A7368]">
                    <tr>
                      <th className="py-2.5 pl-4 pr-2 w-10">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          aria-label="全选当前列表"
                          className="rounded border-[#CFC4B2] accent-[#2F5D50]"
                        />
                      </th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">日期</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">商户与交易说明</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">收支</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">分类</th>
                      <th className="py-2.5 pl-2.5 pr-4 text-right whitespace-nowrap">金额</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE9DE] text-xs">
                    {visibleRows.map((row) => {
                      const categoryOptions =
                        row.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
                      const displayNote = row.note.replace(/\s*\[单号:[^\]]+\]/g, '').trim();
                      return (
                        <tr
                          key={row.rowId}
                          className={`transition-colors ${
                            row.selected
                              ? 'bg-[#FFFDF9] hover:bg-[#F7F4EC]/70'
                              : 'bg-[#F7F4EC]/40 text-[#8C8478] hover:bg-[#F7F4EC]/80'
                          }`}
                        >
                          <td className="py-2.5 pl-4 pr-2 align-middle">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={() => toggleRow(row.rowId)}
                              aria-label={`选择 ${row.merchant} ${row.amount}`}
                              className="rounded border-[#CFC4B2] accent-[#2F5D50]"
                            />
                          </td>

                          <td className="py-2.5 px-2.5 font-mono tabular-nums whitespace-nowrap align-middle text-[#6B655D]">
                            {row.occurredOn}
                          </td>

                          <td className="py-2.5 px-2.5 align-middle min-w-[240px]">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-sm font-medium leading-tight truncate max-w-[280px] ${
                                  row.selected ? 'text-[#24211E]' : 'text-[#6B655D]'
                                }`}
                              >
                                {row.merchant}
                              </span>
                              {displayNote && displayNote !== row.merchant && (
                                <span className="text-xs text-[#7A7368] truncate max-w-[200px]">
                                  {displayNote}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 text-[11px] text-[#8C8478]">
                              <span>{PLATFORM_LABELS[row.platform]}</span>
                              {row.originalCategory && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>原分类：{row.originalCategory}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{row.paymentMethod}</span>
                              {row.aiOptimized && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#2F5D50] font-medium">AI 已优化</span>
                                </>
                              )}
                              {row.reason && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#A87424] font-medium">{row.reason}</span>
                                </>
                              )}
                            </div>
                          </td>

                          <td className="py-2.5 px-2.5 align-middle whitespace-nowrap">
                            <select
                              aria-label={`${row.merchant} 收支类型`}
                              value={row.type}
                              onChange={(e) =>
                                updateRowType(row.rowId, e.target.value as TransactionType)
                              }
                              className="px-2 py-1 text-xs bg-[#F7F4EC] border border-[#DDD4C4] rounded-md text-[#24211E] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50]"
                            >
                              <option value="expense">支出</option>
                              <option value="income">收入</option>
                            </select>
                          </td>

                          <td className="py-2.5 px-2.5 align-middle whitespace-nowrap">
                            <select
                              aria-label={`${row.merchant} 分类`}
                              value={row.category}
                              onChange={(e) => updateRowCategory(row.rowId, e.target.value)}
                              className={`px-2 py-1 text-xs border rounded-md focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50] ${
                                row.category === '其他支出' || row.category === '其他收入'
                                  ? 'bg-[#FAF3E6] border-[#E7D3AD] text-[#7D5718]'
                                  : 'bg-[#F7F4EC] border-[#DDD4C4] text-[#24211E]'
                              }`}
                            >
                              {categoryOptions.map((cat) => (
                                <option key={cat} value={cat}>
                                  {cat}
                                </option>
                              ))}
                            </select>
                          </td>

                          <td
                            className={`py-2.5 pl-2.5 pr-4 text-right font-mono text-sm font-semibold tabular-nums whitespace-nowrap align-middle ${
                              !row.selected
                                ? 'text-[#948C80]'
                                : row.type === 'income'
                                  ? 'text-[#367857]'
                                  : 'text-[#24211E]'
                            }`}
                          >
                            {row.type === 'income' ? '+' : '-'}
                            {formatCurrency(row.amount, row.currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Bottom Confirmation Bar */}
            <div className="px-5 py-4 bg-[#F7F4EC] border-t border-[#E5DDD0] flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#46413B] tabular-nums">
                  <span>
                    已勾选 <strong className="text-[#24211E]">{stats.selectedCount}</strong> 笔账单
                  </span>
                  <span className="font-mono">
                    总支出 <strong className="text-[#24211E]">-{formatCurrency(stats.selectedExpense)}</strong>
                  </span>
                  <span className="font-mono">
                    总收入 <strong className="text-[#367857]">+{formatCurrency(stats.selectedIncome)}</strong>
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 text-[11px] text-[#6B655D] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createSafetyBackup}
                    onChange={(e) => setCreateSafetyBackup(e.target.checked)}
                    className="rounded border-[#CFC4B2] accent-[#2F5D50]"
                  />
                  <span>
                    导入前自动创建一份安全备份快照（{isSignedIn ? '同步写入云端 Firestore' : '写入本地体验工作区'}）
                  </span>
                </label>
              </div>

              <button
                type="button"
                disabled={importing || aiRunning || stats.selectedCount === 0}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {importing ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span className="tabular-nums">
                      正在入账 {importProgress ? `${importProgress.done}/${importProgress.total}` : '...'}
                    </span>
                  </>
                ) : (
                  <span className="tabular-nums">确认导入 {stats.selectedCount} 笔账单</span>
                )}
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
