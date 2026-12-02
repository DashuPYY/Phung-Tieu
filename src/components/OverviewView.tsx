import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Download,
  ImagePlus,
  Mic,
  Pencil,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { EncodedAudioFile, EncodedImageFile, encodeImageFileForAi } from '../lib/mediaFiles';
import {
  computeCategoryBreakdown,
  computeLedgerSummary,
  filterTransactions,
  formatCurrency,
  transactionsToCsv,
} from '../shared/ledgerLogic';
import {
  ALL_CATEGORIES,
  AiImageAttachment,
  CategoryBudget,
  SOURCE_LABELS,
  Transaction,
  TransactionSource,
  TransactionType,
} from '../shared/types';

interface OverviewViewProps {
  transactions: Transaction[];
  budgets: CategoryBudget[];
  selectedMonth: string;
  activeProviderSummary: string;
  onEdit: (tx: Transaction) => void;
  onDelete: (id: string) => void;
  onQuickAiSubmit: (
    text: string,
    image?: AiImageAttachment,
  ) => Promise<{ reply: string; addedCount: number }>;
  onTranscribeAudio: (audio: EncodedAudioFile) => Promise<{ text: string; providerLabel: string }>;
  onOpenAiTab: () => void;
  onOpenSettingsTab: () => void;
  onOpenNewModal: () => void;
}

export function OverviewView({
  transactions,
  budgets,
  selectedMonth,
  activeProviderSummary,
  onEdit,
  onDelete,
  onQuickAiSubmit,
  onTranscribeAudio,
  onOpenAiTab,
  onOpenSettingsTab,
  onOpenNewModal,
}: OverviewViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | TransactionSource>('all');
  const [quickPrompt, setQuickPrompt] = useState('');
  const [quickImage, setQuickImage] = useState<EncodedImageFile | null>(null);
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickStage, setQuickStage] = useState<string | null>(null);
  const [quickFeedback, setQuickFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const voice = useVoiceRecorder(async (encodedAudio) => {
    setQuickLoading(true);
    setQuickFeedback(null);
    setQuickStage('正在转写语音内容...');
    try {
      const transcribed = await onTranscribeAudio(encodedAudio);
      setQuickPrompt(transcribed.text);
      setQuickStage('语音转写完成，正在自动解析入账...');
      const res = await onQuickAiSubmit(transcribed.text);
      setQuickPrompt('');
      setQuickFeedback({
        type: 'success',
        text: `语音识别「${transcribed.text}」→ ${res.reply}`,
      });
    } catch (err) {
      setQuickFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : '语音记账失败，请稍后重试。',
      });
    } finally {
      setQuickLoading(false);
      setQuickStage(null);
    }
  });

  const monthTransactions = useMemo(
    () =>
      filterTransactions(transactions, {
        month: selectedMonth,
        type: 'all',
        category: 'all',
        source: 'all',
        search: '',
      }),
    [transactions, selectedMonth],
  );

  const filtered = useMemo(
    () =>
      filterTransactions(transactions, {
        month: selectedMonth,
        type: typeFilter,
        category: categoryFilter,
        source: sourceFilter,
        search,
      }),
    [transactions, selectedMonth, typeFilter, categoryFilter, sourceFilter, search],
  );

  const totalMonthlyBudget = useMemo(() => {
    const sum = budgets.reduce((acc, b) => acc + b.monthlyLimit, 0);
    return sum > 0 ? sum : 10000;
  }, [budgets]);

  const summary = useMemo(
    () => computeLedgerSummary(monthTransactions, totalMonthlyBudget),
    [monthTransactions, totalMonthlyBudget],
  );

  const categoryBreakdown = useMemo(
    () => computeCategoryBreakdown(monthTransactions, budgets, 'expense'),
    [monthTransactions, budgets],
  );

  const handleSelectQuickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQuickFeedback(null);
    try {
      const encoded = await encodeImageFileForAi(file);
      setQuickImage(encoded);
    } catch (err) {
      setQuickFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : '读取图片失败。',
      });
    }
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickPrompt.trim();
    if (!trimmed && !quickImage) {
      setQuickFeedback({
        type: 'error',
        text: '请输入一句记账内容，或上传小票截图 / 点击语音口述。',
      });
      return;
    }
    setQuickLoading(true);
    setQuickFeedback(null);
    setQuickStage(quickImage ? '正在识别图片内容并入账...' : '正在解析自然语言并入账...');
    try {
      const res = await onQuickAiSubmit(trimmed, quickImage?.attachment);
      setQuickPrompt('');
      setQuickImage(null);
      setQuickFeedback({
        type: 'success',
        text: res.reply,
      });
    } catch (err) {
      setQuickFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'AI 记账失败，请稍后重试。',
      });
    } finally {
      setQuickLoading(false);
      setQuickStage(null);
    }
  };

  const handleExportCsv = () => {
    const csv = `\uFEFF${transactionsToCsv(filtered)}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ledger-${selectedMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* 4-column KPI Strip */}
      <section aria-label="核心收支指标" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="paper-sheet rounded-xl p-5">
          <p className="text-xs font-medium text-[#7A7368]">本期总支出</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#24211E] tabular-nums">
            {formatCurrency(summary.totalExpense)}
          </p>
          <p className="mt-1.5 text-xs text-[#8C8478] tabular-nums">
            共 {summary.expenseCount} 笔支出记录
          </p>
        </div>

        <div className="paper-sheet rounded-xl p-5">
          <p className="text-xs font-medium text-[#7A7368]">本期总收入</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#367857] tabular-nums">
            +{formatCurrency(summary.totalIncome)}
          </p>
          <p className="mt-1.5 text-xs text-[#8C8478] tabular-nums">
            共 {summary.incomeCount} 笔入账记录
          </p>
        </div>

        <div className="paper-sheet rounded-xl p-5">
          <p className="text-xs font-medium text-[#7A7368]">本期净结余</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              summary.netBalance >= 0 ? 'text-[#24211E]' : 'text-[#B6503B]'
            }`}
          >
            {summary.netBalance >= 0 ? '+' : ''}
            {formatCurrency(summary.netBalance)}
          </p>
          <p className="mt-1.5 text-xs text-[#8C8478] tabular-nums">
            储蓄率 {summary.savingsRate.toFixed(1)}%
          </p>
        </div>

        <div className="paper-sheet rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#7A7368]">月度预算剩余</p>
            <span
              className={`text-xs font-medium tabular-nums ${
                summary.budgetUtilization > 100
                  ? 'text-[#B6503B]'
                  : summary.budgetUtilization >= 80
                    ? 'text-[#A87424]'
                    : 'text-[#2F5D50]'
              }`}
            >
              {summary.budgetUtilization > 100
                ? '已超支'
                : summary.budgetUtilization >= 80
                  ? '接近上限'
                  : '稳健'}
              {' · '}
              {summary.budgetUtilization.toFixed(0)}%
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#24211E] tabular-nums">
            {formatCurrency(Math.max(0, summary.monthlyBudget - summary.totalExpense))}
          </p>
          <div className="mt-2.5 h-1.5 w-full bg-[#EFEAE0] rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                summary.budgetUtilization > 100
                  ? 'bg-[#B6503B]'
                  : summary.budgetUtilization >= 80
                    ? 'bg-[#C48B31]'
                    : 'bg-[#2F5D50]'
              }`}
              style={{ width: `${Math.min(100, summary.budgetUtilization)}%` }}
            />
          </div>
        </div>
      </section>

      {/* Inline Multimodal AI Quick Bookkeeping Bar */}
      <section aria-label="AI 多模态快捷记账" className="paper-sheet rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-semibold text-[#24211E]">
                AI 随手记账 · 文字 / 拍小票 / 语音口述
              </h2>
              <span className="text-xs text-[#948C80]" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={onOpenSettingsTab}
                className="text-xs text-[#666058] hover:text-[#2F5D50] underline decoration-[#D6CCBC] underline-offset-4 transition-colors"
              >
                {activeProviderSummary}
              </button>
            </div>
            <p className="text-xs text-[#7A7368] mt-1">
              说一句话、上传购物小票或支付截图，自动识别金额、分类、商户与日期并写入账本。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAiTab}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#2F5D50] hover:text-[#244A3F] whitespace-nowrap self-start sm:self-auto"
          >
            <span>进入完整对话助手</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {quickImage && (
          <div className="mb-3 inline-flex items-center gap-2.5 p-2 pr-3 bg-[#F7F4EC] border border-[#E2D9C8] rounded-lg">
            <img
              src={quickImage.previewUrl}
              alt="待识别小票预览"
              referrerPolicy="no-referrer"
              className="w-10 h-10 object-cover rounded-md border border-[#DDD4C4]"
            />
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#24211E] truncate max-w-[180px]">
                {quickImage.fileName}
              </p>
              <p className="text-[11px] text-[#7A7368]">已附带图片，点击右侧按钮立即识别入账</p>
            </div>
            <button
              type="button"
              onClick={() => setQuickImage(null)}
              aria-label="移除图片"
              className="p-1 text-[#8C8478] hover:text-[#B6503B] rounded-md"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <form onSubmit={handleQuickSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <label htmlFor="quick-ai-input" className="sr-only">
            输入自然语言记账内容
          </label>
          <input
            id="quick-ai-input"
            type="text"
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
            placeholder={
              quickImage
                ? '可补充说明（例如：只记我 AA 的一半），或直接点击 AI 自动入账'
                : '例如：中午在拉面馆花了 42 元，下午买咖啡 28 元，都是微信支付'
            }
            className="flex-1 px-3.5 py-2.5 text-sm bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] placeholder:text-[#9A9287] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50] focus:ring-2 focus:ring-[#2F5D50]/15"
          />

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={imageInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic"
              onChange={handleSelectQuickImage}
              className="hidden"
              aria-label="上传小票或支付截图"
            />
            <button
              type="button"
              disabled={quickLoading || voice.recording}
              onClick={() => imageInputRef.current?.click()}
              title="上传小票或账单截图"
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] border border-[#DDD4C4] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-4 h-4 text-[#2F5D50]" />
              <span>传图</span>
            </button>

            <button
              type="button"
              disabled={quickLoading}
              onClick={() => {
                if (voice.recording) {
                  voice.stopRecording();
                } else {
                  void voice.startRecording();
                }
              }}
              title={voice.recording ? '停止录音并自动入账' : '按住或点击开始语音口述记账'}
              className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 ${
                voice.recording
                  ? 'bg-[#FBF0ED] text-[#B6503B] border-[#E4B8AE]'
                  : 'bg-[#EFEAE0] hover:bg-[#E5DDD0] text-[#46413B] border-[#DDD4C4]'
              }`}
            >
              {voice.recording ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span className="tabular-nums">停止 {voice.elapsedSeconds}s</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4 text-[#2F5D50]" />
                  <span>语音</span>
                </>
              )}
            </button>

            <button
              type="submit"
              disabled={quickLoading || voice.recording}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[#FFFDF9] bg-[#24211E] hover:bg-[#3A3530] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              <span>{quickLoading ? '处理中...' : 'AI 自动入账'}</span>
            </button>
          </div>
        </form>

        {(quickStage || voice.error || quickFeedback) && (
          <p
            role={quickFeedback?.type === 'error' || voice.error ? 'alert' : 'status'}
            className={`mt-3 text-xs leading-relaxed ${
              voice.error || quickFeedback?.type === 'error'
                ? 'text-[#B6503B]'
                : 'text-[#2F5D50]'
            }`}
          >
            {quickStage || voice.error || quickFeedback?.text}
          </p>
        )}
      </section>

      {/* Main 2-column Workspace: Ledger Table + Category Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Ledger Table (8 cols) */}
        <section
          aria-label="账单明细列表"
          className="xl:col-span-8 paper-sheet rounded-xl overflow-hidden"
        >
          {/* Toolbar */}
          <div className="p-4 sm:p-5 border-b border-[#EAE3D7] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-sm font-semibold text-[#24211E]">手账流水明细</h2>
                <span className="text-xs text-[#B3AA9C]" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs text-[#7A7368] tabular-nums">
                  显示 {filtered.length} 条
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-[#EFEAE0] border border-[#E2D9C8] rounded-lg">
                  {(['all', 'expense', 'income'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        typeFilter === t
                          ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                          : 'text-[#5C564E] hover:text-[#24211E]'
                      }`}
                    >
                      {t === 'all' ? '全部' : t === 'expense' ? '支出' : '收入'}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={filtered.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>导出 CSV</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-6 relative">
                <Search className="w-4 h-4 text-[#948C80] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <label htmlFor="ledger-search" className="sr-only">
                  搜索商户、备注或分类
                </label>
                <input
                  id="ledger-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索商户、备注、支付方式..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] placeholder:text-[#9A9287] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50]"
                />
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="filter-category" className="sr-only">
                  按分类筛选
                </label>
                <select
                  id="filter-category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50]"
                >
                  <option value="all">全部分类</option>
                  {ALL_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="filter-source" className="sr-only">
                  按记录来源筛选
                </label>
                <select
                  id="filter-source"
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value as 'all' | TransactionSource)}
                  className="w-full px-3 py-2 text-xs bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50]"
                >
                  <option value="all">全部来源</option>
                  <option value="manual">手动录入</option>
                  <option value="ai">AI 记账</option>
                  <option value="import">账单导入</option>
                  <option value="mcp">MCP 写入</option>
                  <option value="api">REST API</option>
                </select>
              </div>
            </div>
          </div>

          {/* Table Content */}
          {filtered.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-3">
              <p className="font-display text-sm font-semibold text-[#24211E]">
                当前筛选条件下暂无手账记录
              </p>
              <p className="text-xs text-[#7A7368]">
                你可以调整月份或筛选条件，或使用上方语音/拍图快速记入一笔。
              </p>
              <button
                type="button"
                onClick={onOpenNewModal}
                className="inline-flex items-center px-4 py-2 text-xs font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] rounded-lg transition-colors"
              >
                记录第一笔账单
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#EAE3D7] bg-[#F7F4EC]/75 text-xs font-medium text-[#7A7368]">
                    <th className="py-3 pl-5 pr-3 whitespace-nowrap">日期</th>
                    <th className="py-3 px-3 whitespace-nowrap">账单内容与元数据</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">金额</th>
                    <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE9DE] text-sm">
                  {filtered.map((tx) => {
                    const title = tx.merchant || tx.note || tx.category;
                    return (
                      <tr
                        key={tx.id}
                        className="hover:bg-[#F7F4EC]/60 transition-colors"
                      >
                        <td className="py-3.5 pl-5 pr-3 font-mono text-xs text-[#7A7368] whitespace-nowrap tabular-nums align-top">
                          {tx.occurredOn}
                        </td>
                        <td className="py-3.5 px-3 align-top min-w-[220px]">
                          <div className="font-medium text-[#24211E] leading-snug">
                            {title}
                          </div>
                          {tx.note && tx.merchant && (
                            <div className="text-xs text-[#6B655D] mt-0.5 line-clamp-1">
                              {tx.note}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-1 text-xs text-[#8C8478]">
                            <span>{tx.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{tx.paymentMethod}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                tx.source === 'mcp' || tx.source === 'ai'
                                  ? 'text-[#2F5D50] font-medium'
                                  : ''
                              }
                            >
                              {SOURCE_LABELS[tx.source]}
                            </span>
                          </div>
                        </td>
                        <td
                          className={`py-3.5 px-3 text-right font-mono text-sm font-semibold whitespace-nowrap tabular-nums align-top ${
                            tx.type === 'income' ? 'text-[#367857]' : 'text-[#24211E]'
                          }`}
                        >
                          {tx.type === 'income' ? '+' : '-'}
                          {formatCurrency(tx.amount, tx.currency)}
                        </td>
                        <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap align-top">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onEdit(tx)}
                              aria-label={`编辑 ${title}`}
                              className="p-1.5 text-[#8C8478] hover:text-[#24211E] hover:bg-[#EFEAE0] rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDelete(tx.id)}
                              aria-label={`删除 ${title}`}
                              className="p-1.5 text-[#8C8478] hover:text-[#B6503B] hover:bg-[#FBF0ED] rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Category Breakdown Panel (4 cols) */}
        <section
          aria-label="支出分类构成"
          className="xl:col-span-4 paper-sheet rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#24211E]">支出分类占比</h2>
            <span className="text-xs font-mono text-[#7A7368] tabular-nums">
              {formatCurrency(summary.totalExpense)}
            </span>
          </div>

          {categoryBreakdown.length === 0 ? (
            <p className="text-xs text-[#8C8478] py-6 text-center">
              本期暂无支出分类数据。
            </p>
          ) : (
            <div className="space-y-4">
              {categoryBreakdown.map((item) => (
                <div key={item.category} className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-[#3A3530]">{item.category}</span>
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <span className="text-[#24211E] font-medium">
                        {formatCurrency(item.amount)}
                      </span>
                      <span className="text-[#8C8478] w-11 text-right">
                        {item.share.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full bg-[#EFEAE0] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#2F5D50] rounded-full"
                      style={{ width: `${Math.max(2, item.share)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
