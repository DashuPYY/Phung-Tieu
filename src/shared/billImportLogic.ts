import { isValidCalendarDate, roundMoney } from './ledgerLogic';
import {
  CurrencyCode,
  EXPENSE_CATEGORIES,
  FIELD_LIMITS,
  INCOME_CATEGORIES,
  Transaction,
  TransactionInput,
  TransactionType,
} from './types';

export type BillPlatform = 'wechat' | 'alipay';

export type ImportRowStatus = 'ready' | 'neutral' | 'closed' | 'duplicate';

export interface ImportedBillRow {
  rowId: string;
  fileName: string;
  platform: BillPlatform;
  externalOrderId: string;
  orderFingerprint: string;
  originalCategory: string;
  originalStatus: string;
  type: TransactionType;
  amount: number;
  currency: CurrencyCode;
  category: string;
  merchant: string;
  note: string;
  paymentMethod: string;
  occurredOn: string;
  status: ImportRowStatus;
  reason: string;
  selected: boolean;
  aiOptimized: boolean;
}

export interface ParsedBillFileSummary {
  fileName: string;
  platform: BillPlatform | 'unknown';
  encoding: string;
  totalRows: number;
  readyCount: number;
  duplicateCount: number;
  filteredCount: number;
  error?: string;
}

export interface AiCategorizeItemInput {
  id: string;
  platform: BillPlatform;
  type: TransactionType;
  amount: number;
  merchant: string;
  note: string;
  originalCategory: string;
}

const EXPENSE_SET: ReadonlySet<string> = new Set(EXPENSE_CATEGORIES);
const INCOME_SET: ReadonlySet<string> = new Set(INCOME_CATEGORIES);

const NEUTRAL_KEYWORDS = [
  '零钱通',
  '余额宝',
  '理财通',
  '信用卡还款',
  '零钱提现',
  '零钱充值',
  '提现',
  '充值',
  '转入零钱通',
  '转出到零钱',
  '余利宝',
  '基金申购',
  '基金赎回',
  '花呗还款',
  '借呗还款',
  '白条还款',
  '亲属卡',
  '内部转账',
];

const CLOSED_STATUS_KEYWORDS = [
  '交易关闭',
  '已全额退款',
  '全额退款',
  '退款成功',
  '已退款',
  '待付款',
  '等待付款',
  '已撤销',
  '失败',
  '已取消',
];

const ALIPAY_CATEGORY_MAP: Record<string, string> = {
  餐饮美食: '餐饮美食',
  交通出行: '交通出行',
  日用百货: '日常购物',
  服饰装扮: '日常购物',
  美容美发: '日常购物',
  家居家装: '日常购物',
  母婴亲子: '日常购物',
  数码电器: '数码软件',
  充值缴费: '住房物业',
  住房物业: '住房物业',
  水电煤: '住房物业',
  文化休闲: '休闲娱乐',
  运动户外: '休闲娱乐',
  酒店旅游: '休闲娱乐',
  医疗健康: '医疗健康',
  教育培训: '学习办公',
  办公用品: '学习办公',
  投资理财: '理财收益',
  收入: '其他收入',
  退款: '报销退款',
};

const EXPENSE_KEYWORD_RULES: { category: string; keywords: string[] }[] = [
  {
    category: '餐饮美食',
    keywords: [
      '美团', '饿了么', '星巴克', '瑞幸', 'luckin', 'manner', '喜茶', '奈雪', '霸王茶姬',
      '蜜雪冰城', '肯德基', 'kfc', '麦当劳', '必胜客', '海底捞', '餐饮', '餐馆', '饭店',
      '面馆', '拉面', '奶茶', '咖啡', '烘焙', '蛋糕', '烧烤', '火锅', '小吃', '食堂',
      '早餐', '午餐', '晚餐', '外卖', '茶百道', '古茗', '库迪', '汉堡', '沙县', '便利蜂',
    ],
  },
  {
    category: '交通出行',
    keywords: [
      '滴滴', '高德打车', '打车', '出租车', '网约车', '地铁', '公交', '铁路', '12306',
      '高铁', '火车', '航空', '机票', '携程', '去哪儿', '飞猪', '同程', '停车', '加油',
      '石化', '石油', '充电桩', '高速', 'etc', '哈啰', '青桔', '单车', '顺风车', '曹操出行',
    ],
  },
  {
    category: '住房物业',
    keywords: [
      '房租', '租金', '物业', '自如', '链家', '贝壳', '水费', '电费', '燃气', '供暖',
      '宽带', '电网', '国家电网', '水务', '中国移动', '中国联通', '中国电信', '话费',
    ],
  },
  {
    category: '数码软件',
    keywords: [
      'apple', 'app store', 'icloud', 'openai', 'cursor', 'github', 'claude', 'google',
      'microsoft', 'steam', 'adobe', 'jetbrains', '阿里云', '腾讯云', 'cloudflare', 'vercel',
      '会员', '订阅', '软件', '云服务', '域名', '数码', '电子', '百度网盘', 'wps', 'notion',
    ],
  },
  {
    category: '医疗健康',
    keywords: [
      '医院', '诊所', '药房', '药店', '大药房', '体检', '挂号', '牙科', '口腔', '医疗',
      '叮当快药', '阿里健康', '京东健康', '医保', '门诊',
    ],
  },
  {
    category: '学习办公',
    keywords: [
      '书店', '图书', '当当', '得到', '极客时间', '知乎', '文具', '打印', '复印', '办公',
      '课程', '培训', '考试', '报名费', '顺丰', '快递', '菜鸟', '中通', '圆通', '韵达',
    ],
  },
  {
    category: '休闲娱乐',
    keywords: [
      '电影', '影城', '猫眼', '淘票票', '大麦', '演出', '门票', '景区', '游乐', 'ktv',
      '健身', '游泳', '台球', '剧本杀', '密室', '网吧', '腾讯视频', '爱奇艺', '优酷',
      '哔哩哔哩', 'bilibili', '网易云音乐', 'qq音乐', '酒店', '民宿', '度假', '按摩', '足浴',
    ],
  },
  {
    category: '日常购物',
    keywords: [
      '淘宝', '天猫', '京东', '拼多多', '盒马', '山姆', '沃尔玛', '永辉', '大润发', '超市',
      '便利店', '7-11', '罗森', '全家', '屈臣氏', '名创优品', '优衣库', '迪卡侬', '宜家',
      '百货', '商城', '商城购物', '生鲜', '水果', '菜市场', '叮咚买菜', '朴朴', '小象超市',
      '唯品会', '得物', '小红书', '抖音电商',
    ],
  },
];

const INCOME_KEYWORD_RULES: { category: string; keywords: string[] }[] = [
  { category: '工资薪金', keywords: ['工资', '薪资', '薪酬', '代发', '奖金', '年终奖', '绩效'] },
  { category: '报销退款', keywords: ['退款', '报销', '退费', '退税', '售后', '赔付', '差旅报销'] },
  { category: '理财收益', keywords: ['收益', '分红', '利息', '结息', '理财', '股息', '红包收益'] },
  { category: '项目外包', keywords: ['外包', '咨询', '顾问', '稿费', '服务费', '尾款', '项目'] },
];

export function decodeBillBytes(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      encoding: 'UTF-8 (BOM)',
    };
  }
  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: utf8Text, encoding: 'UTF-8' };
  } catch {
    try {
      return { text: new TextDecoder('gb18030').decode(bytes), encoding: 'GB18030' };
    } catch {
      return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'UTF-8' };
    }
  }
}

export function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const cleanText = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }

  return rows;
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).replace(/\t/g, '').trim();
}

function parseDateCell(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = cellToString(value);
  const match = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!match) return null;
  const candidate = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  return isValidCalendarDate(candidate) ? candidate : null;
}

function parseAmountCell(value: unknown): number | null {
  if (typeof value === 'number') {
    const abs = roundMoney(Math.abs(value));
    return Number.isFinite(abs) && abs > 0 && abs <= FIELD_LIMITS.amountMax ? abs : null;
  }
  const cleaned = cellToString(value)
    .replace(/[¥￥,，\s元]/g, '')
    .replace(/^[+-]/, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0 || num > FIELD_LIMITS.amountMax) return null;
  return roundMoney(num);
}

interface DetectedHeader {
  platform: BillPlatform;
  headerRowIndex: number;
  cols: Record<string, number>;
}

export function detectPlatformAndHeader(matrix: unknown[][]): DetectedHeader | null {
  const maxScan = Math.min(matrix.length, 45);
  let hintPlatform: BillPlatform | null = null;

  for (let r = 0; r < maxScan; r += 1) {
    const row = matrix[r];
    if (!Array.isArray(row) || row.length === 0) continue;
    const cells = row.map((c) => cellToString(c));
    const joined = cells.join(' ');

    if (!hintPlatform) {
      if (joined.includes('微信支付账单明细')) hintPlatform = 'wechat';
      else if (joined.includes('支付宝交易记录明细') || joined.includes('支付宝账户')) {
        hintPlatform = 'alipay';
      }
    }

    const timeIdx = cells.findIndex((c) => c === '交易时间' || c === '付款时间');
    const counterpartyIdx = cells.findIndex((c) => c === '交易对方');
    const ioIdx = cells.findIndex((c) => c === '收/支');
    const amountIdx = cells.findIndex((c) => c === '金额(元)' || c === '金额');

    if (timeIdx !== -1 && counterpartyIdx !== -1 && ioIdx !== -1 && amountIdx !== -1) {
      const hasWechatCols = cells.some((c) => c === '金额(元)' || c === '交易类型' || c === '商品');
      const hasAlipayCols = cells.some((c) => c === '交易分类' || c === '商品说明' || c === '收/付款方式');

      let platform: BillPlatform;
      if (hasAlipayCols && !hasWechatCols) platform = 'alipay';
      else if (hasWechatCols && !hasAlipayCols) platform = 'wechat';
      else platform = hintPlatform ?? (cells.includes('金额(元)') ? 'wechat' : 'alipay');

      const cols: Record<string, number> = {
        time: timeIdx,
        counterparty: counterpartyIdx,
        io: ioIdx,
        amount: amountIdx,
        txType: cells.findIndex((c) => c === '交易类型' || c === '交易分类'),
        item: cells.findIndex((c) => c === '商品' || c === '商品说明'),
        paymentMethod: cells.findIndex((c) => c === '支付方式' || c === '收/付款方式'),
        status: cells.findIndex((c) => c === '当前状态' || c === '交易状态'),
        orderId: cells.findIndex((c) => c === '交易单号' || c === '交易订单号'),
        remark: cells.findIndex((c) => c === '备注'),
      };

      return { platform, headerRowIndex: r, cols };
    }
  }

  return null;
}

export function classifyLocally(
  type: TransactionType,
  merchant: string,
  itemDesc: string,
  originalCategory: string,
): string {
  const combined = `${merchant} ${itemDesc} ${originalCategory}`.toLowerCase();

  if (type === 'income') {
    for (const rule of INCOME_KEYWORD_RULES) {
      if (rule.keywords.some((kw) => combined.includes(kw.toLowerCase()))) {
        return rule.category;
      }
    }
    if (originalCategory && ALIPAY_CATEGORY_MAP[originalCategory]) {
      const mapped = ALIPAY_CATEGORY_MAP[originalCategory];
      if (INCOME_SET.has(mapped)) return mapped;
    }
    return '其他收入';
  }

  for (const rule of EXPENSE_KEYWORD_RULES) {
    if (rule.keywords.some((kw) => combined.includes(kw.toLowerCase()))) {
      return rule.category;
    }
  }

  if (originalCategory && ALIPAY_CATEGORY_MAP[originalCategory]) {
    const mapped = ALIPAY_CATEGORY_MAP[originalCategory];
    if (EXPENSE_SET.has(mapped)) return mapped;
  }

  return '其他支出';
}

function normalizePaymentMethod(raw: string, platform: BillPlatform): string {
  const cleaned = raw.replace(/[（(][^）)]*[）)]/g, '').trim();
  if (!cleaned || cleaned === '/' || cleaned === '-') {
    return platform === 'wechat' ? '微信支付' : '支付宝';
  }
  if (cleaned === '零钱' || cleaned.startsWith('微信')) return '微信支付';
  if (cleaned === '账户余额' || cleaned === '余额宝' || cleaned === '花呗') return '支付宝';
  if (cleaned.includes('信用卡')) return '信用卡';
  if (cleaned.includes('招商银行')) return '招商银行卡';
  return cleaned.slice(0, FIELD_LIMITS.paymentMethodMax);
}

function buildOrderFingerprint(platform: BillPlatform, orderId: string): string {
  const cleaned = orderId.replace(/[^a-zA-Z0-9]/g, '');
  if (cleaned.length < 6) return '';
  const tail = cleaned.slice(-10);
  return `${platform === 'wechat' ? 'wx' : 'zfb'}:${tail}`;
}

export function extractOrderFingerprintFromNote(note: string): string | null {
  const match = note.match(/\[单号:((?:wx|zfb):[a-zA-Z0-9]{6,12})\]/);
  return match ? match[1] : null;
}

export function normalizeMerchantKey(merchant: string): string {
  return merchant
    .toLowerCase()
    .replace(/[\s\-_()（）【】[\].,，。/·]+/g, '')
    .slice(0, 24);
}

export function buildContentDedupKey(
  occurredOn: string,
  type: TransactionType,
  amount: number,
  merchant: string,
): string {
  return `${occurredOn}|${type}|${roundMoney(amount).toFixed(2)}|${normalizeMerchantKey(merchant)}`;
}

function buildCompactNote(
  itemDesc: string,
  remark: string,
  fingerprint: string,
): string {
  const parts: string[] = [];
  if (itemDesc && itemDesc !== '/' && itemDesc !== '-') parts.push(itemDesc);
  if (remark && remark !== '/' && remark !== '-' && remark !== itemDesc) parts.push(remark);
  const tag = fingerprint ? `[单号:${fingerprint}]` : '';
  const base = parts.join(' · ').trim();

  if (!tag) return base.slice(0, FIELD_LIMITS.noteMax);
  if (!base) return tag;

  const maxBaseLen = FIELD_LIMITS.noteMax - tag.length - 1;
  if (maxBaseLen <= 0) return tag.slice(0, FIELD_LIMITS.noteMax);
  return `${base.slice(0, maxBaseLen)} ${tag}`;
}

export function parseBillMatrix(
  matrix: unknown[][],
  fileName: string,
  encodingLabel = 'UTF-8',
): { rows: ImportedBillRow[]; summary: ParsedBillFileSummary } {
  const detected = detectPlatformAndHeader(matrix);
  if (!detected) {
    return {
      rows: [],
      summary: {
        fileName,
        platform: 'unknown',
        encoding: encodingLabel,
        totalRows: 0,
        readyCount: 0,
        duplicateCount: 0,
        filteredCount: 0,
        error: '无法识别为微信支付或支付宝官方账单：未找到包含「交易时间 / 交易对方 / 收/支 / 金额」的表头行。',
      },
    };
  }

  const { platform, headerRowIndex, cols } = detected;
  const rows: ImportedBillRow[] = [];
  let readyCount = 0;
  let filteredCount = 0;

  for (let r = headerRowIndex + 1; r < matrix.length; r += 1) {
    const rawRow = matrix[r];
    if (!Array.isArray(rawRow) || rawRow.length === 0) continue;

    const occurredOn = parseDateCell(rawRow[cols.time]);
    const amount = parseAmountCell(rawRow[cols.amount]);
    if (!occurredOn || amount === null) continue;

    const rawIo = cellToString(rawRow[cols.io]);
    const rawMerchant = cellToString(rawRow[cols.counterparty]);
    const rawItem = cols.item !== -1 ? cellToString(rawRow[cols.item]) : '';
    const rawOriginalCat = cols.txType !== -1 ? cellToString(rawRow[cols.txType]) : '';
    const rawPayment = cols.paymentMethod !== -1 ? cellToString(rawRow[cols.paymentMethod]) : '';
    const rawStatus = cols.status !== -1 ? cellToString(rawRow[cols.status]) : '';
    const rawOrderId = cols.orderId !== -1 ? cellToString(rawRow[cols.orderId]) : '';
    const rawRemark = cols.remark !== -1 ? cellToString(rawRow[cols.remark]) : '';

    const isClosed = CLOSED_STATUS_KEYWORDS.some((kw) => rawStatus.includes(kw));
    const ioIsNeutral =
      rawIo === '不计收支' || rawIo === '/' || rawIo === '' || rawIo === '中性交易';
    const textForNeutral = `${rawOriginalCat} ${rawMerchant} ${rawItem}`;
    const keywordIsNeutral =
      ioIsNeutral || NEUTRAL_KEYWORDS.some((kw) => textForNeutral.includes(kw));

    const type: TransactionType = rawIo === '收入' ? 'income' : 'expense';
    const merchant = (rawMerchant && rawMerchant !== '/' ? rawMerchant : rawItem || rawOriginalCat || '未知商户')
      .slice(0, FIELD_LIMITS.merchantMax);
    const paymentMethod = normalizePaymentMethod(rawPayment, platform);
    const orderFingerprint = buildOrderFingerprint(platform, rawOrderId);
    const note = buildCompactNote(rawItem, rawRemark, orderFingerprint);
    const category = classifyLocally(type, merchant, rawItem, rawOriginalCat);

    let status: ImportRowStatus = 'ready';
    let reason = '';
    if (isClosed) {
      status = 'closed';
      reason = `交易状态：${rawStatus || '已关闭/退款'}`;
      filteredCount += 1;
    } else if (keywordIsNeutral) {
      status = 'neutral';
      const detail = rawOriginalCat || rawMerchant || '内部流转';
      reason = `不计收支：${detail.slice(0, 24)}`;
      filteredCount += 1;
    } else {
      readyCount += 1;
    }

    rows.push({
      rowId: `imp_${platform}_${r}_${rows.length + 1}`,
      fileName,
      platform,
      externalOrderId: rawOrderId,
      orderFingerprint,
      originalCategory: rawOriginalCat,
      originalStatus: rawStatus,
      type,
      amount,
      currency: 'CNY',
      category,
      merchant,
      note,
      paymentMethod,
      occurredOn,
      status,
      reason,
      selected: status === 'ready',
      aiOptimized: false,
    });
  }

  return {
    rows,
    summary: {
      fileName,
      platform,
      encoding: encodingLabel,
      totalRows: rows.length,
      readyCount,
      duplicateCount: 0,
      filteredCount,
      error: rows.length === 0 ? '已定位表头，但未解析出有效金额与日期的流水记录。' : undefined,
    },
  };
}

export function applyDeduplication(
  drafts: ImportedBillRow[],
  existingTransactions: Transaction[],
): ImportedBillRow[] {
  const existingFingerprints = new Set<string>();
  const existingContentKeys = new Set<string>();

  for (const tx of existingTransactions) {
    const fp = extractOrderFingerprintFromNote(tx.note);
    if (fp) existingFingerprints.add(fp);
    existingContentKeys.add(buildContentDedupKey(tx.occurredOn, tx.type, tx.amount, tx.merchant));
  }

  const batchFingerprints = new Set<string>();
  const batchContentKeys = new Set<string>();

  return drafts.map((row) => {
    // Only deduplicate rows that are otherwise ready (keep neutral/closed reasons intact)
    if (row.status === 'neutral' || row.status === 'closed') {
      return row;
    }

    const contentKey = buildContentDedupKey(row.occurredOn, row.type, row.amount, row.merchant);

    if (row.orderFingerprint && existingFingerprints.has(row.orderFingerprint)) {
      return {
        ...row,
        status: 'duplicate',
        selected: false,
        reason: '疑似重复：账本中已存在相同交易单号',
      };
    }

    if (existingContentKeys.has(contentKey)) {
      return {
        ...row,
        status: 'duplicate',
        selected: false,
        reason: '疑似重复：与现有账单日期、金额、商户一致',
      };
    }

    if (row.orderFingerprint && batchFingerprints.has(row.orderFingerprint)) {
      return {
        ...row,
        status: 'duplicate',
        selected: false,
        reason: '疑似重复：本次导入文件内存在相同交易单号',
      };
    }

    if (batchContentKeys.has(contentKey)) {
      return {
        ...row,
        status: 'duplicate',
        selected: false,
        reason: '疑似重复：本次导入文件内存在相同流水',
      };
    }

    if (row.orderFingerprint) batchFingerprints.add(row.orderFingerprint);
    batchContentKeys.add(contentKey);

    return row;
  });
}

export function isValidCategoryForType(category: string, type: TransactionType): boolean {
  return type === 'income' ? INCOME_SET.has(category) : EXPENSE_SET.has(category);
}

export function toSanitizedTransactionInput(row: ImportedBillRow): TransactionInput {
  const fallbackCategory = row.type === 'income' ? '其他收入' : '其他支出';
  const cleanCategory = (row.category || fallbackCategory)
    .trim()
    .slice(0, FIELD_LIMITS.categoryMax);

  return {
    type: row.type,
    amount: roundMoney(row.amount),
    currency: row.currency || 'CNY',
    category: cleanCategory || fallbackCategory,
    merchant: (row.merchant || '').trim().slice(0, FIELD_LIMITS.merchantMax),
    note: (row.note || '').trim().slice(0, FIELD_LIMITS.noteMax),
    paymentMethod: (row.paymentMethod || (row.platform === 'wechat' ? '微信支付' : '支付宝'))
      .trim()
      .slice(0, FIELD_LIMITS.paymentMethodMax),
    occurredOn: row.occurredOn,
    source: 'import',
  };
}

export function buildSampleBills(referenceMonth = '2026-12'): {
  fileName: string;
  matrix: string[][];
}[] {
  const m = /^[0-9]{4}-[0-9]{2}$/.test(referenceMonth) ? referenceMonth : '2026-12';

  const wechatCsv = [
    ['微信支付账单明细'],
    ['微信昵称：[示例用户]'],
    ['起始时间：[2026-12-01 00:00:00] 终止时间：[2026-12-31 23:59:59]'],
    ['----------------------微信支付账单明细列表--------------------'],
    ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'],
    [`${m}-01 12:18:30`, '商户消费', '瑞幸咖啡', '生椰拿铁', '支出', '¥19.90', '零钱', '支付成功', '4200002499202612010011223344', 'M001', '/'],
    [`${m}-01 18:45:10`, '商户消费', '青禾生活馆', '手工陶器摆件', '支出', '¥168.00', '招商银行储蓄卡(8821)', '支付成功', '4200002499202612010099887766', 'M002', '/'],
    [`${m}-02 09:05:00`, '零钱通', '零钱通转入', '/', '/', '¥2000.00', '零钱', '已存入零钱通', '4200002499202612020011112222', 'M003', '/'],
    [`${m}-02 14:20:00`, '商户消费', '顺丰速运', '文件寄件', '支出', '¥18.00', '微信支付', '已全额退款', '4200002499202612020033334444', 'M004', '/'],
  ];

  const alipayCsv = [
    ['支付宝交易记录明细查询'],
    ['账号:[sample@example.com]'],
    ['---------------------------------交易记录明细列表------------------------------------'],
    ['交易时间', '交易分类', '交易对方', '对方账号', '商品说明', '收/支', '金额', '收/付款方式', '交易状态', '交易订单号', '商家订单号', '备注'],
    [`${m}-01 08:30:12`, '交通出行', '滴滴出行', 'didi@alipay.com', '快车车费', '支出', '34.50', '花呗', '交易成功', '202612012200148899001122', 'S001', ''],
    [`${m}-01 20:10:00`, '其他', '云栖工作室', 'studio@alipay.com', '键盘客制化轴体', '支出', '245.00', '余额宝', '交易成功', '202612012200148899005566', 'S002', ''],
    [`${m}-02 10:00:00`, '收入', '星海科技报销专户', 'finance@company.com', '差旅交通报销款', '收入', '320.00', '账户余额', '交易成功', '202612022200148899007788', 'S003', ''],
    [`${m}-02 11:30:00`, '投资理财', '蚂蚁财富-余额宝', 'yuebao@alipay.com', '余额宝-自动转入', '不计收支', '1500.00', '招商银行(8821)', '交易成功', '202612022200148899009900', 'S004', ''],
  ];

  return [
    { fileName: `微信支付账单(${m}-示例).csv`, matrix: wechatCsv },
    { fileName: `支付宝账单(${m}-示例).csv`, matrix: alipayCsv },
  ];
}
