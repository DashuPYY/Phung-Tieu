import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpPayload, handleMcpRequest, MCP_TOOLS } from './mcpHandler';
import { LedgerServerStore } from './store';

test('MCP initialize negotiates protocol version and tools/list returns 5 tools', () => {
  const store = new LedgerServerStore({ persistToDisk: false });
  const initRes = handleMcpRequest(store, 'ws_test', {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05' },
  });
  assert.equal(initRes?.jsonrpc, '2.0');
  assert.equal(initRes?.id, 1);
  assert.equal(
    (initRes?.result as { protocolVersion?: string })?.protocolVersion,
    '2024-11-05',
  );
  assert.ok(
    (initRes?.result as { serverInfo?: { name: string } })?.serverInfo?.name ===
      'ledger-mcp-server',
  );

  const toolsRes = handleMcpRequest(store, 'ws_test', {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
  });
  const tools = (toolsRes?.result as { tools: typeof MCP_TOOLS }).tools;
  assert.equal(tools.length, 5);
  assert.ok(tools.some((t) => t.name === 'record_transaction'));
});

test('MCP handles prompts/list, resources/templates/list, notifications, and batch requests', () => {
  const store = new LedgerServerStore({ persistToDisk: false });

  assert.equal(
    handleMcpRequest(store, 'ws_compat', {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    }),
    null,
  );
  assert.equal(
    handleMcpRequest(store, 'ws_compat', {
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 1 },
    }),
    null,
  );

  const batch = handleMcpPayload(store, 'ws_compat', [
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 10, method: 'prompts/list' },
    { jsonrpc: '2.0', id: 11, method: 'resources/templates/list' },
    { jsonrpc: '2.0', id: 12, method: 'logging/setLevel', params: { level: 'info' } },
  ]);
  assert.ok(Array.isArray(batch));
  assert.equal(batch.length, 3);
  assert.deepEqual((batch[0].result as { prompts: unknown[] }).prompts, []);
  assert.deepEqual(
    (batch[1].result as { resourceTemplates: unknown[] }).resourceTemplates,
    [],
  );
});

test('MCP record_transaction, list_transactions, get_financial_summary, and delete_transaction work end-to-end', () => {
  const store = new LedgerServerStore({ persistToDisk: false });
  const ws = 'ws_e2e';

  const rec = handleMcpRequest(store, ws, {
    jsonrpc: '2.0',
    id: 'r1',
    method: 'tools/call',
    params: {
      name: 'record_transaction',
      arguments: {
        type: 'expense',
        amount: 68.5,
        category: '餐饮美食',
        merchant: '一风堂拉面',
        note: '豚骨拉面套餐',
        paymentMethod: '微信支付',
        occurredOn: '2026-11-30',
      },
    },
  });

  const txId = (rec?.result as { structuredContent: { transaction: { id: string } } })
    .structuredContent.transaction.id;
  assert.ok(txId.startsWith('tx_'));

  const list = handleMcpRequest(store, ws, {
    jsonrpc: '2.0',
    id: 'r2',
    method: 'tools/call',
    params: {
      name: 'list_transactions',
      arguments: { month: '2026-11', search: '拉面' },
    },
  });
  const listed = (list?.result as { structuredContent: { count: number } }).structuredContent;
  assert.equal(listed.count, 1);

  const summary = handleMcpRequest(store, ws, {
    jsonrpc: '2.0',
    id: 'r3',
    method: 'tools/call',
    params: {
      name: 'get_financial_summary',
      arguments: { month: '2026-11' },
    },
  });
  const totalExpense = (summary?.result as { structuredContent: { summary: { totalExpense: number } } })
    .structuredContent.summary.totalExpense;
  assert.equal(totalExpense, 68.5);

  const del = handleMcpRequest(store, ws, {
    jsonrpc: '2.0',
    id: 'r4',
    method: 'tools/call',
    params: {
      name: 'delete_transaction',
      arguments: { id: txId },
    },
  });
  assert.equal(
    (del?.result as { structuredContent: { deletedId: string } }).structuredContent.deletedId,
    txId,
  );
  assert.equal(store.listTransactions(ws).length, 0);
});

test('MCP returns proper JSON-RPC errors for invalid methods and validation errors for bad params', () => {
  const store = new LedgerServerStore({ persistToDisk: false });
  const unknownMethod = handleMcpRequest(store, 'ws_err', {
    jsonrpc: '2.0',
    id: 99,
    method: 'nonexistent/method',
  });
  assert.equal(unknownMethod?.error?.code, -32601);

  const invalidTx = handleMcpRequest(store, 'ws_err', {
    jsonrpc: '2.0',
    id: 100,
    method: 'tools/call',
    params: {
      name: 'record_transaction',
      arguments: { type: 'expense', amount: -20, category: '' },
    },
  });
  assert.equal((invalidTx?.result as { isError?: boolean }).isError, true);
});
