import {
  CategoryBreakdownItem,
  CategoryBudget,
  CurrencyCode,
  FIELD_LIMITS,
  LedgerSummary,
  MonthlyTrendPoint,
  Transaction,
  TransactionFilters,
  TransactionInput,
  TransactionSource,
  TransactionType,
} from './types';

const VALID_CURRENCIES: ReadonlySet<string> = new Set(['CNY', 'USD', 'EUR', 'JPY', 'HKD']);
const VALID_TYPES: ReadonlySet<string> = new Set(['expense', 'income']);
const VALID_SOURCES: ReadonlySet<string> = new Set(['manual', 'ai', 'mcp', 'api', 'import']);
const DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  errors: string[];
}

export function getTodayDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCurrentMonthString(now: Date = new Date()): string {
  return getTodayDateString(now).slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [yStr, mStr] = month.split('-');
  const year = Number(yStr);
  const mon = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(mon)) {
    return getCurrentMonthString();
  }
  const date = new Date(year, mon - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(month: string): string {
  if (month === 'all') return '全部时间';
  const [y, m] = month.split('-');
  if (!y || !m) return month;
  return `${y}年${Number(m)}月`;
}

export function isValidDocId(id: string): boolean {
  return typeof id === 'string' && DOC_ID_REGEX.test(id);
}

export function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatCurrency(amount: number, currency: CurrencyCode = 'CNY'): string {
  const symbols: Record<CurrencyCode, string> = {
    CNY: '¥',
    USD: '$',
    EUR: '€',
    JPY: '¥',
    HKD: 'HK$',
  };
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('zh-CN', {
    minimumFractionDigits: currency === 'JPY' ? 0 : 2,
    maximumFractionDigits: currency === 'JPY' ? 0 : 2,
  });
  const sign = amount < 0 ? '-' : '';
  return `${sign}${symbols[currency] ?? '¥'}${formatted}`;
}

export interface SanitizedTransactionInput {
  type: TransactionType;
  amount: number;
  currency: CurrencyCode;
  category: string;
  merchant: string;
  note: string;
  paymentMethod: string;
  occurredOn: string;
  source: TransactionSource;
}

export function validateTransactionInput(
  raw: Partial<TransactionInput>,
  fallbackDate?: string,
): ValidationResult<SanitizedTransactionInput> {
  const errors: string[] = [];

  const type = raw.type;
  if (!type || !VALID_TYPES.has(type)) {
    errors.push('交易类型必须为支出 (expense) 或收入 (income)');
  }

  const parsedAmount = typeof raw.amount === 'string' ? Number(raw.amount) : raw.amount;
  if (
    typeof parsedAmount !== 'number' ||
    !Number.isFinite(parsedAmount) ||
    parsedAmount <= 0 ||
    parsedAmount > FIELD_LIMITS.amountMax
  ) {
    errors.push(`金额必须为大于 0 且不超过 ${FIELD_LIMITS.amountMax.toLocaleString()} 的有效数字`);
  }

  const currency = (raw.currency ?? 'CNY').toUpperCase();
  if (!VALID_CURRENCIES.has(currency)) {
    errors.push('不支持的币种代码');
  }

  const category = (raw.category ?? '').trim();
  if (!category || category.length > FIELD_LIMITS.categoryMax) {
    errors.push(`分类不能为空，且长度不能超过 ${FIELD_LIMITS.categoryMax} 个字符`);
  }

  const merchant = (raw.merchant ?? '').trim();
  if (merchant.length > FIELD_LIMITS.merchantMax) {
    errors.push(`商户名称长度不能超过 ${FIELD_LIMITS.merchantMax} 个字符`);
  }

  const note = (raw.note ?? '').trim();
  if (note.length > FIELD_LIMITS.noteMax) {
    errors.push(`备注长度不能超过 ${FIELD_LIMITS.noteMax} 个字符`);
  }

  const paymentMethod = (raw.paymentMethod ?? '微信支付').trim();
  if (!paymentMethod || paymentMethod.length > FIELD_LIMITS.paymentMethodMax) {
    errors.push(`支付方式不能为空，且不能超过 ${FIELD_LIMITS.paymentMethodMax} 个字符`);
  }

  const occurredOn = (raw.occurredOn ?? fallbackDate ?? getTodayDateString()).trim();
  if (!isValidCalendarDate(occurredOn)) {
    errors.push('日期格式必须为有效的 YYYY-MM-DD');
  }

  const source = raw.source ?? 'manual';
  if (!VALID_SOURCES.has(source)) {
    errors.push('无效的记录来源');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    data: {
      type: type as TransactionType,
      amount: roundMoney(parsedAmount as number),
      currency: currency as CurrencyCode,
      category,
      merchant,
      note,
      paymentMethod,
      occurredOn,
      source: source as TransactionSource,
    },
  };
}

export function validateBudgetInput(
  category: string,
  monthlyLimit: number,
): ValidationResult<{ category: string; monthlyLimit: number }> {
  const errors: string[] = [];
  const trimmedCategory = category.trim();
  if (!trimmedCategory || trimmedCategory.length > FIELD_LIMITS.categoryMax) {
    errors.push(`分类名称不能为空且不超过 ${FIELD_LIMITS.categoryMax} 字`);
  }
  if (
    typeof monthlyLimit !== 'number' ||
    !Number.isFinite(monthlyLimit) ||
    monthlyLimit <= 0 ||
    monthlyLimit > FIELD_LIMITS.amountMax
  ) {
    errors.push('预算金额必须为大于 0 的有效数字');
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    errors: [],
    data: {
      category: trimmedCategory,
      monthlyLimit: roundMoney(monthlyLimit),
    },
  };
}

export function filterTransactions(
  transactions: Transaction[],
  filters: TransactionFilters,
): Transaction[] {
  const query = filters.search.trim().toLowerCase();
  return transactions
    .filter((tx) => {
      if (filters.month !== 'all' && !tx.occurredOn.startsWith(filters.month)) {
        return false;
      }
      if (filters.type !== 'all' && tx.type !== filters.type) {
        return false;
      }
      if (filters.category !== 'all' && tx.category !== filters.category) {
        return false;
      }
      if (filters.source !== 'all' && tx.source !== filters.source) {
        return false;
      }
      if (query) {
        const haystack = `${tx.category} ${tx.merchant} ${tx.note} ${tx.paymentMethod} ${tx.occurredOn}`.toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (a.occurredOn !== b.occurredOn) {
        return b.occurredOn.localeCompare(a.occurredOn);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
}

export function computeLedgerSummary(
  transactions: Transaction[],
  monthlyBudget: number = 10000,
): LedgerSummary {
  let totalExpense = 0;
  let totalIncome = 0;
  let expenseCount = 0;
  let incomeCount = 0;

  for (const tx of transactions) {
    if (tx.type === 'expense') {
      totalExpense += tx.amount;
      expenseCount += 1;
    } else {
      totalIncome += tx.amount;
      incomeCount += 1;
    }
  }

  totalExpense = roundMoney(totalExpense);
  totalIncome = roundMoney(totalIncome);
  const netBalance = roundMoney(totalIncome - totalExpense);
  const savingsRate = totalIncome > 0 ? roundMoney((netBalance / totalIncome) * 100) : 0;
  const budgetUtilization =
    monthlyBudget > 0 ? roundMoney((totalExpense / monthlyBudget) * 100) : 0;

  return {
    totalExpense,
    totalIncome,
    netBalance,
    savingsRate,
    transactionCount: transactions.length,
    expenseCount,
    incomeCount,
    monthlyBudget,
    budgetUtilization,
  };
}

export function computeCategoryBreakdown(
  transactions: Transaction[],
  budgets: CategoryBudget[] = [],
  type: TransactionType = 'expense',
): CategoryBreakdownItem[] {
  const budgetMap = new Map<string, number>();
  for (const b of budgets) {
    budgetMap.set(b.category, b.monthlyLimit);
  }

  const totals = new Map<string, { amount: number; count: number }>();
  let grandTotal = 0;

  for (const tx of transactions) {
    if (tx.type !== type) continue;
    grandTotal += tx.amount;
    const prev = totals.get(tx.category) ?? { amount: 0, count: 0 };
    totals.set(tx.category, {
      amount: roundMoney(prev.amount + tx.amount),
      count: prev.count + 1,
    });
  }

  const items: CategoryBreakdownItem[] = [];
  for (const [category, stat] of totals.entries()) {
    const budgetLimit = budgetMap.get(category);
    items.push({
      category,
      amount: stat.amount,
      count: stat.count,
      share: grandTotal > 0 ? roundMoney((stat.amount / grandTotal) * 100) : 0,
      budgetLimit,
      budgetUsage:
        budgetLimit && budgetLimit > 0
          ? roundMoney((stat.amount / budgetLimit) * 100)
          : undefined,
    });
  }

  return items.sort((a, b) => b.amount - a.amount);
}

export function computeMonthlyTrend(
  transactions: Transaction[],
  anchorMonth: string,
  monthsCount: number = 6,
): MonthlyTrendPoint[] {
  const months: string[] = [];
  for (let i = monthsCount - 1; i >= 0; i -= 1) {
    months.push(shiftMonth(anchorMonth, -i));
  }

  const buckets = new Map<string, { expense: number; income: number }>();
  for (const m of months) {
    buckets.set(m, { expense: 0, income: 0 });
  }

  for (const tx of transactions) {
    const m = tx.occurredOn.slice(0, 7);
    const bucket = buckets.get(m);
    if (!bucket) continue;
    if (tx.type === 'expense') {
      bucket.expense = roundMoney(bucket.expense + tx.amount);
    } else {
      bucket.income = roundMoney(bucket.income + tx.amount);
    }
  }

  return months.map((m) => {
    const bucket = buckets.get(m)!;
    const [, mon] = m.split('-');
    return {
      month: m,
      label: `${Number(mon)}月`,
      expense: bucket.expense,
      income: bucket.income,
      net: roundMoney(bucket.income - bucket.expense),
    };
  });
}

function escapeCsvCell(value: string): string {
  const neutralized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function transactionsToCsv(transactions: Transaction[]): string {
  const headers = ['日期', '类型', '分类', '金额', '币种', '商户', '支付方式', '来源', '备注'];
  const rows = transactions.map((tx) => [
    tx.occurredOn,
    tx.type === 'expense' ? '支出' : '收入',
    tx.category,
    tx.amount.toFixed(2),
    tx.currency,
    tx.merchant,
    tx.paymentMethod,
    tx.source,
    tx.note,
  ]);
  return [headers, ...rows]
    .map((row) => row.map((cell) => escapeCsvCell(String(cell))).join(','))
    .join('\n');
}
