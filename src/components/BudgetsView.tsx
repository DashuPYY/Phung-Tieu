import React, { useMemo, useState } from 'react';
import { Check, Pencil } from 'lucide-react';
import {
  computeCategoryBreakdown,
  computeMonthlyTrend,
  filterTransactions,
  formatCurrency,
  validateBudgetInput,
} from '../shared/ledgerLogic';
import { CategoryBudget, EXPENSE_CATEGORIES, Transaction } from '../shared/types';

interface BudgetsViewProps {
  transactions: Transaction[];
  budgets: CategoryBudget[];
  selectedMonth: string;
  onSaveBudget: (category: string, monthlyLimit: number) => Promise<void>;
}

export function BudgetsView({
  transactions,
  budgets,
  selectedMonth,
  onSaveBudget,
}: BudgetsViewProps) {
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [draftLimit, setDraftLimit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const anchorMonth = selectedMonth === 'all' ? '2026-11' : selectedMonth;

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

  const expenseByCategory = useMemo(() => {
    const items = computeCategoryBreakdown(monthTransactions, budgets, 'expense');
    const map = new Map<string, number>();
    for (const item of items) {
      map.set(item.category, item.amount);
    }
    return map;
  }, [monthTransactions, budgets]);

  const budgetMap = useMemo(() => {
    const map = new Map<string, CategoryBudget>();
    for (const b of budgets) {
      map.set(b.category, b);
    }
    return map;
  }, [budgets]);

  const trend = useMemo(
    () => computeMonthlyTrend(transactions, anchorMonth, 6),
    [transactions, anchorMonth],
  );

  const maxTrendVal = useMemo(() => {
    let max = 1000;
    for (const pt of trend) {
      if (pt.expense > max) max = pt.expense;
      if (pt.income > max) max = pt.income;
    }
    return max;
  }, [trend]);

  const startEdit = (category: string, currentLimit?: number) => {
    setEditingCategory(category);
    setDraftLimit(currentLimit ? String(currentLimit) : '1000');
    setError(null);
  };

  const handleCommit = async (e: React.FormEvent, category: string) => {
    e.preventDefault();
    const numeric = Number(draftLimit);
    const check = validateBudgetInput(category, numeric);
    if (!check.ok || !check.data) {
      setError(check.errors[0] || '请输入有效的正数预算金额');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveBudget(check.data.category, check.data.monthlyLimit);
      setEditingCategory(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存预算失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 6-Month Cashflow Trend */}
      <section aria-label="近六个月收支趋势" className="paper-sheet rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#24211E]">
              近六个月现金流趋势
            </h2>
            <p className="text-xs text-[#6B655D] mt-0.5">
              按月对比总收入与总支出，直观掌握月度结余变化。
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-[#5C564E]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#2F5D50] inline-block" aria-hidden="true" />
              月度收入
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#C8BDAE] inline-block" aria-hidden="true" />
              月度支出
            </span>
          </div>
        </div>

        <div className="grid grid-cols-6 gap-3 sm:gap-6 items-end h-48 pt-4 border-b border-[#EFE9DE] pb-3">
          {trend.map((pt) => {
            const incomePct = Math.round((pt.income / maxTrendVal) * 100);
            const expensePct = Math.round((pt.expense / maxTrendVal) * 100);
            return (
              <div key={pt.month} className="flex flex-col items-center h-full justify-end gap-2">
                <div className="w-full flex items-end justify-center gap-1.5 h-36">
                  <div
                    className="w-3.5 sm:w-5 bg-[#2F5D50] rounded-t-xs transition-all duration-200"
                    style={{ height: `${Math.max(pt.income > 0 ? 6 : 2, incomePct)}%` }}
                    title={`${pt.month} 收入 ${formatCurrency(pt.income)}`}
                  />
                  <div
                    className="w-3.5 sm:w-5 bg-[#C8BDAE] rounded-t-xs transition-all duration-200"
                    style={{ height: `${Math.max(pt.expense > 0 ? 6 : 2, expensePct)}%` }}
                    title={`${pt.month} 支出 ${formatCurrency(pt.expense)}`}
                  />
                </div>
                <div className="text-center">
                  <p className="text-xs font-medium text-[#3A3530] tabular-nums">{pt.label}</p>
                  <p className="text-[11px] font-mono text-[#8C8478] tabular-nums hidden sm:block">
                    {pt.expense > 0 ? formatCurrency(pt.expense) : '¥0'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Category Budgets Table */}
      <section aria-label="分类月度预算设置" className="paper-sheet rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#EAE3D7] flex items-center justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#24211E]">
              支出分类月度预算
            </h2>
            <p className="text-xs text-[#6B655D] mt-0.5">
              点击任意分类的调整按钮即可自定义该分类的月度限额。
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 bg-[#FBF0ED] border border-[#ECCAC2] rounded-lg text-xs text-[#9C3F2C]"
          >
            {error}
          </div>
        )}

        <div className="divide-y divide-[#EFE9DE]">
          {EXPENSE_CATEGORIES.map((category) => {
            const spent = expenseByCategory.get(category) ?? 0;
            const existing = budgetMap.get(category);
            const limit = existing?.monthlyLimit ?? 0;
            const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
            const isEditing = editingCategory === category;

            let statusText = '未设限额';
            let statusColor = 'text-[#8C8478]';
            let barColor = 'bg-[#D6CCBC]';
            if (limit > 0) {
              if (pct > 100) {
                statusText = `已超支 ${pct}%`;
                statusColor = 'text-[#B6503B]';
                barColor = 'bg-[#B6503B]';
              } else if (pct >= 80) {
                statusText = `接近上限 ${pct}%`;
                statusColor = 'text-[#A87424]';
                barColor = 'bg-[#C48B31]';
              } else {
                statusText = `稳健 ${pct}%`;
                statusColor = 'text-[#2F5D50]';
                barColor = 'bg-[#2F5D50]';
              }
            }

            return (
              <div
                key={category}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center gap-4 justify-between hover:bg-[#F7F4EC]/50 transition-colors"
              >
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center justify-between gap-4 text-sm">
                    <span className="font-medium text-[#24211E]">{category}</span>
                    <div className="flex items-center gap-3 text-xs tabular-nums">
                      <span className={`font-medium ${statusColor}`}>{statusText}</span>
                      <span className="font-mono text-[#5C564E]">
                        {formatCurrency(spent)}
                        {limit > 0 ? ` / ${formatCurrency(limit)}` : ''}
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full bg-[#EFEAE0] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                      style={{ width: `${limit > 0 ? Math.min(100, pct) : 0}%` }}
                    />
                  </div>
                </div>

                <div className="shrink-0 sm:w-52 flex justify-end">
                  {isEditing ? (
                    <form
                      noValidate
                      onSubmit={(e) => handleCommit(e, category)}
                      className="flex items-center gap-2 w-full sm:w-auto"
                    >
                      <label htmlFor={`budget-input-${category}`} className="sr-only">
                        {category} 月度预算上限
                      </label>
                      <input
                        id={`budget-input-${category}`}
                        type="number"
                        min="0.01"
                        step="any"
                        value={draftLimit}
                        onChange={(e) => setDraftLimit(e.target.value)}
                        className="w-28 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F7F4EC] text-[#24211E] border border-[#2F5D50] rounded-md focus:bg-[#FFFDF9] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={saving}
                        aria-label={`保存 ${category} 预算`}
                        className="p-1.5 text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] rounded-md transition-colors"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCategory(null)}
                        className="px-2 py-1 text-xs text-[#6B655D] hover:text-[#24211E]"
                      >
                        取消
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startEdit(category, existing?.monthlyLimit)}
                      aria-label={`设置 ${category} 预算`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3 text-[#2F5D50]" />
                      <span>{limit > 0 ? '调整预算' : '设定预算'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
