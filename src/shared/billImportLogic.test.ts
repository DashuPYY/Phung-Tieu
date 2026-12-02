import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDeduplication,
  buildSampleBills,
  decodeBillBytes,
  parseBillMatrix,
  parseCsvMatrix,
  toSanitizedTransactionInput,
} from './billImportLogic.ts';
import { Transaction } from './types.ts';

test('decodeBillBytes handles UTF-8 BOM and falls back to GB18030 for non-UTF8 Chinese bytes', () => {
  const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('交易时间,金额')]);
  const resBom = decodeBillBytes(utf8Bom);
  assert.equal(resBom.encoding, 'UTF-8 (BOM)');
  assert.equal(resBom.text, '交易时间,金额');

  // GB18030 bytes for "微信" (0xCE 0xA2 0xD0 0xC5) are invalid UTF-8
  const gbkBytes = new Uint8Array([0xce, 0xa2, 0xd0, 0xc5]);
  const resGbk = decodeBillBytes(gbkBytes);
  assert.equal(resGbk.encoding, 'GB18030');
  assert.equal(resGbk.text, '微信');
});

test('parseBillMatrix parses WeChat CSV with preamble rows, filters neutral and refunded items', () => {
  const csv = [
    '微信支付账单明细',
    '微信昵称：[测试]',
    '----------------------微信支付账单明细列表--------------------',
    '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注',
    '2026-12-01 12:10:00,商户消费,瑞幸咖啡,"生椰拿铁,冰",支出,¥19.90,零钱,支付成功,4200002499202612010011223344,M1,/',
    '2026-12-01 14:00:00,零钱通,零钱通转入,/,/,¥1000.00,零钱,已存入零钱通,4200002499202612010099999999,M2,/',
    '2026-12-01 15:00:00,商户消费,某网店,键盘,支出,¥299.00,招商银行(1234),已全额退款,4200002499202612010088888888,M3,/',
  ].join('\r\n');

  const matrix = parseCsvMatrix(csv);
  const { rows, summary } = parseBillMatrix(matrix, 'wechat.csv', 'UTF-8');

  assert.equal(summary.platform, 'wechat');
  assert.equal(summary.totalRows, 3);
  assert.equal(summary.readyCount, 1);
  assert.equal(summary.filteredCount, 2);

  assert.equal(rows[0].status, 'ready');
  assert.equal(rows[0].selected, true);
  assert.equal(rows[0].category, '餐饮美食');
  assert.equal(rows[0].amount, 19.9);
  assert.equal(rows[0].paymentMethod, '微信支付');
  assert.match(rows[0].note, /生椰拿铁,冰/);
  assert.match(rows[0].note, /\[单号:wx:0011223344\]/);

  assert.equal(rows[1].status, 'neutral');
  assert.equal(rows[1].selected, false);

  assert.equal(rows[2].status, 'closed');
  assert.equal(rows[2].selected, false);
});

test('parseBillMatrix parses Alipay bill with Date cells, tabs, and category mapping', () => {
  const matrix: unknown[][] = [
    ['支付宝交易记录明细查询'],
    ['交易时间', '交易分类', '交易对方', '对方账号', '商品说明', '收/支', '金额', '收/付款方式', '交易状态', '交易订单号', '商家订单号', '备注'],
    [new Date(2026, 11, 2), '交通出行', '滴滴出行\t', 'didi@alipay.com', '快车车费', '支出', 34.5, '花呗', '交易成功', '202612022200148899001122\t', 'S1', ''],
    ['2026-12-02 11:00:00', '投资理财', '余额宝', 'yb@alipay.com', '转入', '不计收支', '500.00', '招商银行(8821)', '交易成功', '202612022200148899003344', 'S2', ''],
  ];

  const { rows, summary } = parseBillMatrix(matrix, 'alipay.xlsx', 'XLSX');
  assert.equal(summary.platform, 'alipay');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].occurredOn, '2026-12-02');
  assert.equal(rows[0].merchant, '滴滴出行');
  assert.equal(rows[0].category, '交通出行');
  assert.equal(rows[0].paymentMethod, '支付宝');
  assert.equal(rows[0].status, 'ready');
  assert.equal(rows[1].status, 'neutral');
  assert.equal(rows[1].selected, false);
});

test('applyDeduplication detects order fingerprint match, content match, and intra-batch duplicates', () => {
  const samples = buildSampleBills('2026-12');
  const parsedWechat = parseBillMatrix(samples[0].matrix, samples[0].fileName, 'UTF-8').rows;
  const parsedAlipay = parseBillMatrix(samples[1].matrix, samples[1].fileName, 'UTF-8').rows;

  // Duplicate the first WeChat row inside the same batch to verify intra-batch dedup
  const combined = [...parsedWechat, { ...parsedWechat[0], rowId: 'dup_intra' }, ...parsedAlipay];

  const existing: Transaction[] = [
    {
      id: 'existing_1',
      userId: 'u1',
      type: 'expense',
      amount: 34.5,
      currency: 'CNY',
      category: '交通出行',
      merchant: '滴滴出行',
      note: '手动记的打车费',
      paymentMethod: '支付宝',
      occurredOn: '2026-12-01',
      source: 'manual',
      createdAt: '2026-12-01T08:40:00.000Z',
      updatedAt: '2026-12-01T08:40:00.000Z',
    },
    {
      id: 'existing_2',
      userId: 'u1',
      type: 'expense',
      amount: 168,
      currency: 'CNY',
      category: '日常购物',
      merchant: '改过名字的商户',
      note: '手工陶器 [单号:wx:0099887766]',
      paymentMethod: '招商银行卡',
      occurredOn: '2026-12-01',
      source: 'import',
      createdAt: '2026-12-01T19:00:00.000Z',
      updatedAt: '2026-12-01T19:00:00.000Z',
    },
  ];

  const deduped = applyDeduplication(combined, existing);

  const byMerchant = (name: string) => deduped.filter((r) => r.merchant === name);
  // First 瑞幸咖啡 ready, second intra-batch duplicate
  assert.equal(byMerchant('瑞幸咖啡')[0].status, 'ready');
  assert.equal(byMerchant('瑞幸咖啡')[1].status, 'duplicate');
  assert.equal(byMerchant('瑞幸咖啡')[1].selected, false);

  // 青禾生活馆 matched by order fingerprint despite different merchant in existing ledger
  assert.equal(byMerchant('青禾生活馆')[0].status, 'duplicate');
  assert.match(byMerchant('青禾生活馆')[0].reason, /交易单号/);

  // 滴滴出行 matched by Layer 2 content key (date + type + amount + merchant)
  assert.equal(byMerchant('滴滴出行')[0].status, 'duplicate');
  assert.match(byMerchant('滴滴出行')[0].reason, /日期、金额、商户/);
});

test('toSanitizedTransactionInput enforces Firestore field limits and sets source to import', () => {
  const longText = '超长字符串'.repeat(80);
  const sanitized = toSanitizedTransactionInput({
    rowId: 'r1',
    fileName: 'a.csv',
    platform: 'wechat',
    externalOrderId: '123',
    orderFingerprint: '',
    originalCategory: '',
    originalStatus: '支付成功',
    type: 'expense',
    amount: 88.886,
    currency: 'CNY',
    category: longText,
    merchant: longText,
    note: longText,
    paymentMethod: longText,
    occurredOn: '2026-12-02',
    status: 'ready',
    reason: '',
    selected: true,
    aiOptimized: false,
  });

  assert.equal(sanitized.source, 'import');
  assert.equal(sanitized.amount, 88.89);
  assert.ok(sanitized.category.length <= 32);
  assert.ok((sanitized.merchant ?? '').length <= 80);
  assert.ok((sanitized.note ?? '').length <= 240);
  assert.ok((sanitized.paymentMethod ?? '').length <= 32);
});
