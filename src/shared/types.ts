export type TransactionType = 'expense' | 'income';

export type CurrencyCode = 'CNY' | 'USD' | 'EUR' | 'JPY' | 'HKD';

export type TransactionSource = 'manual' | 'ai' | 'mcp' | 'api' | 'import';

export interface Transaction {
  id: string;
  userId: string;
  type: TransactionType;
  amount: number;
  currency: CurrencyCode;
  category: string;
  merchant: string;
  note: string;
  paymentMethod: string;
  occurredOn: string; // YYYY-MM-DD
  source: TransactionSource;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionInput {
  type: TransactionType;
  amount: number;
  currency?: CurrencyCode;
  category: string;
  merchant?: string;
  note?: string;
  paymentMethod?: string;
  occurredOn?: string;
  source?: TransactionSource;
}

export interface CategoryBudget {
  id: string;
  userId: string;
  category: string;
  monthlyLimit: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApiKeyMetadata {
  id: string;
  userId: string;
  label: string;
  keyPrefix: string;
  keyHash?: string;
  status: 'active' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export interface LedgerSummary {
  totalExpense: number;
  totalIncome: number;
  netBalance: number;
  savingsRate: number;
  transactionCount: number;
  expenseCount: number;
  incomeCount: number;
  monthlyBudget: number;
  budgetUtilization: number;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  count: number;
  share: number;
  budgetLimit?: number;
  budgetUsage?: number;
}

export interface MonthlyTrendPoint {
  month: string; // YYYY-MM
  label: string;
  expense: number;
  income: number;
  net: number;
}

export interface TransactionFilters {
  month: string; // YYYY-MM or 'all'
  type: 'all' | TransactionType;
  category: string; // 'all' or specific category
  source: 'all' | TransactionSource;
  search: string;
}

export interface AiToolTrace {
  toolName: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  toolTraces?: AiToolTrace[];
  error?: boolean;
  imagePreviewUrl?: string;
  transcribedFromVoice?: boolean;
  providerLabel?: string;
}

export type AiProviderType = 'gemini' | 'openai_compatible';

export type AiThinkingPreset = 'LOW' | 'MEDIUM' | 'HIGH';

export type AiSttStrategy = 'gemini_builtin' | 'provider';

export interface AiImageAttachment {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic';
  dataBase64: string;
}

export interface WorkspaceAiSettings {
  provider: AiProviderType;
  geminiThinkingLevel: AiThinkingPreset;
  openaiPreset: string;
  openaiChatModel: string;
  openaiVisionModel: string;
  openaiSttModel: string;
  sttStrategy: AiSttStrategy;
  defaultPaymentMethod: string;
  customInstruction: string;
  updatedAt: string;
}

export interface AiEnvStatus {
  geminiConfigured: boolean;
  openaiBaseUrlConfigured: boolean;
  openaiBaseUrlHost: string | null;
  openaiApiKeyConfigured: boolean;
  allowLocalEndpoint: boolean;
  builtinChatModel: string;
  builtinSttModel: string;
  envOpenaiChatModel: string | null;
  envOpenaiVisionModel: string | null;
  envOpenaiSttModel: string | null;
}

export type BackupTrigger = 'startup' | 'manual' | 'pre_restore';

export type RestoreMode = 'merge' | 'replace';

export interface BackupMetadata {
  id: string;
  trigger: BackupTrigger;
  note: string;
  createdAt: string;
  transactionCount: number;
  budgetCount: number;
  sizeBytes: number;
}

export interface BackupSnapshot {
  version: 1;
  id: string;
  trigger: BackupTrigger;
  note: string;
  createdAt: string;
  transactions: Transaction[];
  budgets: CategoryBudget[];
}

export interface BackupPolicyInfo {
  autoBackupOnStartup: boolean;
  maxRetained: number;
  backupDirLabel: string;
  lastStartupRunAt: string | null;
}

export const EXPENSE_CATEGORIES = [
  '餐饮美食',
  '交通出行',
  '住房物业',
  '日常购物',
  '数码软件',
  '休闲娱乐',
  '医疗健康',
  '学习办公',
  '其他支出',
] as const;

export const INCOME_CATEGORIES = [
  '工资薪金',
  '项目外包',
  '理财收益',
  '报销退款',
  '其他收入',
] as const;

export const ALL_CATEGORIES = [
  ...EXPENSE_CATEGORIES,
  ...INCOME_CATEGORIES,
] as const;

export const PAYMENT_METHODS = [
  '微信支付',
  '支付宝',
  '招商银行卡',
  '信用卡',
  '云闪付',
  '现金',
] as const;

export const CURRENCIES: { code: CurrencyCode; symbol: string; label: string }[] = [
  { code: 'CNY', symbol: '¥', label: '人民币 (CNY)' },
  { code: 'USD', symbol: '$', label: '美元 (USD)' },
  { code: 'HKD', symbol: 'HK$', label: '港币 (HKD)' },
  { code: 'EUR', symbol: '€', label: '欧元 (EUR)' },
  { code: 'JPY', symbol: '¥', label: '日元 (JPY)' },
];

export const SOURCE_LABELS: Record<TransactionSource, string> = {
  manual: '手动录入',
  ai: 'AI 记账',
  mcp: 'MCP 写入',
  api: 'REST API',
  import: '账单导入',
};

export const FIELD_LIMITS = {
  categoryMax: 32,
  merchantMax: 80,
  noteMax: 240,
  paymentMethodMax: 32,
  labelMax: 60,
  amountMax: 100_000_000,
} as const;

export const SEED_TRANSACTIONS: Transaction[] = [
  {
    id: 'seed_tx_01',
    userId: 'sandbox',
    type: 'income',
    amount: 24500,
    currency: 'CNY',
    category: '工资薪金',
    merchant: '星海科技有限公司',
    note: '11月税后薪资发放',
    paymentMethod: '招商银行卡',
    occurredOn: '2026-11-05',
    source: 'manual',
    createdAt: '2026-11-05T09:15:00.000Z',
    updatedAt: '2026-11-05T09:15:00.000Z',
  },
  {
    id: 'seed_tx_02',
    userId: 'sandbox',
    type: 'expense',
    amount: 4800,
    currency: 'CNY',
    category: '住房物业',
    merchant: '链家自如公寓',
    note: '11月房租与物业管理费',
    paymentMethod: '招商银行卡',
    occurredOn: '2026-11-06',
    source: 'manual',
    createdAt: '2026-11-06T10:00:00.000Z',
    updatedAt: '2026-11-06T10:00:00.000Z',
  },
  {
    id: 'seed_tx_03',
    userId: 'sandbox',
    type: 'expense',
    amount: 148,
    currency: 'CNY',
    category: '数码软件',
    merchant: 'Cursor Pro / Cloud Hosting',
    note: 'AI 编程订阅续费',
    paymentMethod: '信用卡',
    occurredOn: '2026-11-12',
    source: 'mcp',
    createdAt: '2026-11-12T14:22:00.000Z',
    updatedAt: '2026-11-12T14:22:00.000Z',
  },
  {
    id: 'seed_tx_04',
    userId: 'sandbox',
    type: 'expense',
    amount: 318.5,
    currency: 'CNY',
    category: '日常购物',
    merchant: '盒马鲜生',
    note: '一周蔬果、牛奶与咖啡豆采购',
    paymentMethod: '支付宝',
    occurredOn: '2026-11-18',
    source: 'ai',
    createdAt: '2026-11-18T19:08:00.000Z',
    updatedAt: '2026-11-18T19:08:00.000Z',
  },
  {
    id: 'seed_tx_05',
    userId: 'sandbox',
    type: 'income',
    amount: 3200,
    currency: 'CNY',
    category: '项目外包',
    merchant: '开源咨询顾问',
    note: 'MCP 工具链架构评审尾款',
    paymentMethod: '招商银行卡',
    occurredOn: '2026-11-21',
    source: 'api',
    createdAt: '2026-11-21T16:40:00.000Z',
    updatedAt: '2026-11-21T16:40:00.000Z',
  },
  {
    id: 'seed_tx_06',
    userId: 'sandbox',
    type: 'expense',
    amount: 86,
    currency: 'CNY',
    category: '交通出行',
    merchant: '滴滴出行',
    note: '机场高速往返快车',
    paymentMethod: '微信支付',
    occurredOn: '2026-11-24',
    source: 'ai',
    createdAt: '2026-11-24T21:12:00.000Z',
    updatedAt: '2026-11-24T21:12:00.000Z',
  },
  {
    id: 'seed_tx_07',
    userId: 'sandbox',
    type: 'expense',
    amount: 268,
    currency: 'CNY',
    category: '餐饮美食',
    merchant: '松鹤楼面馆',
    note: '团队项目上线聚餐 AA',
    paymentMethod: '微信支付',
    occurredOn: '2026-11-27',
    source: 'ai',
    createdAt: '2026-11-27T13:05:00.000Z',
    updatedAt: '2026-11-27T13:05:00.000Z',
  },
  {
    id: 'seed_tx_08',
    userId: 'sandbox',
    type: 'expense',
    amount: 42,
    currency: 'CNY',
    category: '餐饮美食',
    merchant: 'Manner Coffee',
    note: '燕麦拿铁与牛角包早餐',
    paymentMethod: '支付宝',
    occurredOn: '2026-11-29',
    source: 'mcp',
    createdAt: '2026-11-29T08:45:00.000Z',
    updatedAt: '2026-11-29T08:45:00.000Z',
  },
  {
    id: 'seed_tx_09',
    userId: 'sandbox',
    type: 'expense',
    amount: 4250,
    currency: 'CNY',
    category: '住房物业',
    merchant: '链家自如公寓',
    note: '10月房租',
    paymentMethod: '招商银行卡',
    occurredOn: '2026-10-06',
    source: 'manual',
    createdAt: '2026-10-06T09:00:00.000Z',
    updatedAt: '2026-10-06T09:00:00.000Z',
  },
  {
    id: 'seed_tx_10',
    userId: 'sandbox',
    type: 'income',
    amount: 24500,
    currency: 'CNY',
    category: '工资薪金',
    merchant: '星海科技有限公司',
    note: '10月税后薪资发放',
    paymentMethod: '招商银行卡',
    occurredOn: '2026-10-05',
    source: 'manual',
    createdAt: '2026-10-05T09:00:00.000Z',
    updatedAt: '2026-10-05T09:00:00.000Z',
  },
  {
    id: 'seed_tx_11',
    userId: 'sandbox',
    type: 'expense',
    amount: 1460,
    currency: 'CNY',
    category: '餐饮美食',
    merchant: '10月日常餐饮汇总',
    note: '工作日午餐与周末聚会',
    paymentMethod: '微信支付',
    occurredOn: '2026-10-25',
    source: 'ai',
    createdAt: '2026-10-25T18:00:00.000Z',
    updatedAt: '2026-10-25T18:00:00.000Z',
  },
];

export const SEED_BUDGETS: CategoryBudget[] = [
  {
    id: 'seed_budget_food',
    userId: 'sandbox',
    category: '餐饮美食',
    monthlyLimit: 2000,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'seed_budget_housing',
    userId: 'sandbox',
    category: '住房物业',
    monthlyLimit: 5000,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'seed_budget_transport',
    userId: 'sandbox',
    category: '交通出行',
    monthlyLimit: 600,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'seed_budget_shopping',
    userId: 'sandbox',
    category: '日常购物',
    monthlyLimit: 1500,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'seed_budget_digital',
    userId: 'sandbox',
    category: '数码软件',
    monthlyLimit: 800,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
];
