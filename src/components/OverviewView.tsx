import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Download,
  Pencil,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  computeCategoryBreakdown,
  computeLedgerSummary,
  filterTransactions,
  formatCurrency,
  transactionsToCsv,
} from '../shared/ledgerLogic';
import {
  ALL_CATEGORIES,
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
  onEdit: (tx: Transaction) => void;
  onDelete: (id: string) => void;
  onQuickAiSubmit: (text: string) => Promise<{ reply: string; addedCount: number }>;
  onOpenAiTab: () => void;
  onOpenNewModal: () => void;
}

export function OverviewView({
  transactions,
  budgets,
  selectedMonth,
  onEdit,
  onDelete,
  onQuickAiSubmit,
  onOpenAiTab,
  onOpenNewModal,
}: OverviewViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | TransactionSource>('all');
  const [quickPrompt, setQuickPrompt] = useState('');
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickFeedback, setQuickFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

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

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickPrompt.trim();
    if (!trimmed) {
      setQuickFeedback({ type: 'error', text: '请输入一句话记账内容，例如：午饭拉面 38 元 微信支付' });
      return;
    }
    setQuickLoading(true);
    setQuickFeedback(null);
    try {
      const res = await onQuickAiSubmit(trimmed);
      setQuickPrompt('');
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
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">本期总支出</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatCurrency(summary.totalExpense)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            共 {summary.expenseCount} 笔支出记录
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">本期总收入</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            +{formatCurrency(summary.totalIncome)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            共 {summary.incomeCount} 笔入账记录
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">净结余</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              summary.netBalance >= 0 ? 'text-slate-900' : 'text-rose-700'
            }`}
          >
            {summary.netBalance >= 0 ? '+' : ''}
            {formatCurrency(summary.netBalance)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            储蓄率 {summary.savingsRate.toFixed(1)}%
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">月度预算进度</p>
            <span
              className={`text-xs font-medium tabular-nums ${
                summary.budgetUtilization > 100
                  ? 'text-rose-700'
                  : summary.budgetUtilization >= 80
                    ? 'text-amber-700'
                    : 'text-teal-700'
              }`}
            >
              {summary.budgetUtilization > 100
                ? '已超支'
                : summary.budgetUtilization >= 80
                  ? '接近上限'
                  : '正常'}
              {' · '}
              {summary.budgetUtilization.toFixed(0)}%
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatCurrency(Math.max(0, summary.monthlyBudget - summary.totalExpense))}
          </p>
          <div className="mt-2.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                summary.budgetUtilization > 100
                  ? 'bg-rose-600'
                  : summary.budgetUtilization >= 80
                    ? 'bg-amber-500'
                    : 'bg-teal-700'
              }`}
              style={{ width: `${Math.min(100, summary.budgetUtilization)}%` }}
            />
          </div>
        </div>
      </section>

      {/* Inline AI Quick Bookkeeping Bar */}
      <section aria-label="AI 一句话快速记账" className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              AI 一句话自动记账
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              直接输入消费或收入描述，AI 将自动解析金额、分类、商户与日期并写入账本。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAiTab}
            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap self-start sm:self-auto"
          >
            <span>进入完整对话助手</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={handleQuickSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <label htmlFor="quick-ai-input" className="sr-only">
            输入自然语言记账内容
          </label>
          <input
            id="quick-ai-input"
            type="text"
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
            placeholder="例如：今天中午在萨莉亚吃饭花了 64 元，微信支付，还买了 18 元矿泉水"
            className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
          />
          <button
            type="submit"
            disabled={quickLoading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4" />
            <span>{quickLoading ? 'AI 解析入账中...' : 'AI 自动入账'}</span>
          </button>
        </form>

        {quickFeedback && (
          <p
            role={quickFeedback.type === 'error' ? 'alert' : 'status'}
            className={`mt-3 text-xs leading-relaxed ${
              quickFeedback.type === 'error' ? 'text-rose-700' : 'text-teal-800'
            }`}
          >
            {quickFeedback.text}
          </p>
        )}
      </section>

      {/* Main 2-column Workspace: Ledger Table + Category Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Ledger Table (8 cols) */}
        <section
          aria-label="账单明细列表"
          className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden"
        >
          {/* Toolbar */}
          <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-900">账单明细</h2>
                <span className="text-xs text-slate-400" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  显示 {filtered.length} 条
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                  {(['all', 'expense', 'income'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        typeFilter === t
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>导出 CSV</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-6 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <label htmlFor="ledger-search" className="sr-only">
                  搜索商户、备注或分类
                </label>
                <input
                  id="ledger-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索商户、备注、支付方式..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-teal-700"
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
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-teal-700"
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
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-teal-700"
                >
                  <option value="all">全部来源</option>
                  <option value="manual">手动录入</option>
                  <option value="ai">AI 记账</option>
                  <option value="mcp">MCP 写入</option>
                  <option value="api">REST API</option>
                </select>
              </div>
            </div>
          </div>

          {/* Table Content */}
          {filtered.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-3">
              <p className="text-sm font-medium text-slate-800">当前筛选条件下暂无账单</p>
              <p className="text-xs text-slate-500">
                你可以调整月份或筛选条件，或立即记入一笔新账单。
              </p>
              <button
                type="button"
                onClick={onOpenNewModal}
                className="inline-flex items-center px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                记录第一笔账单
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 pl-5 pr-3 whitespace-nowrap">日期</th>
                    <th className="py-3 px-3 whitespace-nowrap">账单内容与元数据</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">金额</th>
                    <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((tx) => {
                    const title = tx.merchant || tx.note || tx.category;
                    return (
                      <tr
                        key={tx.id}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="py-3.5 pl-5 pr-3 font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums align-top">
                          {tx.occurredOn}
                        </td>
                        <td className="py-3.5 px-3 align-top min-w-[220px]">
                          <div className="font-medium text-slate-900 leading-snug">
                            {title}
                          </div>
                          {tx.note && tx.merchant && (
                            <div className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                              {tx.note}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-1 text-xs text-slate-500">
                            <span>{tx.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{tx.paymentMethod}</span>
                            <span aria-hidden="true">·</span>
                            <span className={tx.source === 'mcp' || tx.source === 'ai' ? 'text-teal-700 font-medium' : ''}>
                              {SOURCE_LABELS[tx.source]}
                            </span>
                          </div>
                        </td>
                        <td
                          className={`py-3.5 px-3 text-right font-mono text-sm font-semibold whitespace-nowrap tabular-nums align-top ${
                            tx.type === 'income' ? 'text-emerald-700' : 'text-slate-900'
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
                              className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-teal-700"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDelete(tx.id)}
                              aria-label={`删除 ${title}`}
                              className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-teal-700"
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
          className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900">支出分类占比</h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {formatCurrency(summary.totalExpense)}
            </span>
          </div>

          {categoryBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              本期暂无支出分类数据。
            </p>
          ) : (
            <div className="space-y-4">
              {categoryBreakdown.map((item) => (
                <div key={item.category} className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-slate-800">{item.category}</span>
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <span className="text-slate-900 font-medium">
                        {formatCurrency(item.amount)}
                      </span>
                      <span className="text-slate-400 w-11 text-right">
                        {item.share.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-700 rounded-full"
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
