export function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: '简账 LedgerMCP OpenAPI',
      version: '1.0.0',
      description:
        '兼容 FastAPI / OpenAPI 3.1 标准的个人记账本 REST API 与 Streamable HTTP MCP 接口。所有 /api/v1/* 和 /mcp 请求均需携带 Authorization: Bearer <API_KEY> 或 X-API-Key 请求头。',
    },
    servers: [{ url: baseUrl || 'http://localhost:3000' }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: '在应用内「MCP & API 接入」页面生成的 lmcp_... API Key',
        },
      },
      schemas: {
        TransactionInput: {
          type: 'object',
          required: ['type', 'amount', 'category'],
          properties: {
            type: { type: 'string', enum: ['expense', 'income'] },
            amount: { type: 'number', exclusiveMinimum: 0, maximum: 100000000 },
            currency: {
              type: 'string',
              enum: ['CNY', 'USD', 'EUR', 'JPY', 'HKD'],
              default: 'CNY',
            },
            category: { type: 'string', maxLength: 32 },
            merchant: { type: 'string', maxLength: 80 },
            note: { type: 'string', maxLength: 240 },
            paymentMethod: { type: 'string', maxLength: 32, default: '微信支付' },
            occurredOn: {
              type: 'string',
              pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',
              example: '2026-11-30',
            },
          },
        },
        Transaction: {
          allOf: [
            { $ref: '#/components/schemas/TransactionInput' },
            {
              type: 'object',
              properties: {
                id: { type: 'string' },
                source: { type: 'string', enum: ['manual', 'ai', 'mcp', 'api', 'import'] },
                createdAt: { type: 'string', format: 'date-time' },
                updatedAt: { type: 'string', format: 'date-time' },
              },
            },
          ],
        },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: {
      '/api/v1/transactions': {
        get: {
          summary: '查询账单列表',
          operationId: 'list_transactions',
          parameters: [
            { name: 'month', in: 'query', schema: { type: 'string' }, description: 'YYYY-MM 或 all' },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['all', 'expense', 'income'] } },
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
          ],
          responses: {
            '200': {
              description: '账单明细列表',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      count: { type: 'integer' },
                      transactions: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Transaction' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        post: {
          summary: '新增一笔账单',
          operationId: 'create_transaction',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/TransactionInput' },
              },
            },
          },
          responses: {
            '201': {
              description: '创建成功',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      transaction: { $ref: '#/components/schemas/Transaction' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/v1/transactions/{id}': {
        patch: {
          summary: '更新指定账单',
          operationId: 'update_transaction',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/TransactionInput' },
              },
            },
          },
          responses: { '200': { description: '更新成功' } },
        },
        delete: {
          summary: '删除指定账单',
          operationId: 'delete_transaction',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: '删除成功' } },
        },
      },
      '/api/v1/summary': {
        get: {
          summary: '获取月度收支汇总',
          operationId: 'get_financial_summary',
          parameters: [{ name: 'month', in: 'query', schema: { type: 'string' } }],
          responses: { '200': { description: '汇总统计 JSON' } },
        },
      },
      '/api/v1/categories': {
        get: {
          summary: '获取标准分类与支付方式目录',
          operationId: 'list_categories',
          responses: { '200': { description: '分类目录 JSON' } },
        },
      },
      '/mcp': {
        post: {
          summary: 'Model Context Protocol (MCP) JSON-RPC 2.0 端点',
          operationId: 'mcp_jsonrpc',
          description:
            '支持 initialize、tools/list、tools/call、resources/list、resources/read 等标准 MCP Streamable HTTP 方法。',
          responses: { '200': { description: 'JSON-RPC 2.0 响应' } },
        },
      },
    },
  };
}

export function renderDocsHtml(baseUrl: string): string {
  const safeBase = baseUrl.replace(/[<>"'&]/g, '');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>简账 LedgerMCP — OpenAPI & MCP 接口文档</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; background: #f8fafc; color: #0f172a; line-height: 1.6; }
    .wrap { max-width: 960px; margin: 40px auto; padding: 0 24px; }
    h1 { font-size: 24px; margin: 0 0 8px; }
    .sub { color: #475569; margin: 0 0 24px; font-size: 14px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 16px; }
    .row { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; }
    .method { font-weight: 700; color: #0f766e; min-width: 64px; }
    pre { background: #0f172a; color: #e2e8f0; padding: 14px; border-radius: 8px; overflow-x: auto; font-size: 13px; }
    a { color: #0f766e; text-decoration: none; font-weight: 500; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>简账 LedgerMCP — OpenAPI 3.1 & MCP 接口文档</h1>
    <p class="sub">Base URL: <code>${safeBase}</code> · <a href="/openapi.json">下载 openapi.json</a> · <a href="/">返回记账本应用</a></p>
    <div class="card">
      <div class="row"><span class="method">POST</span><span>/mcp</span></div>
      <p>标准 Model Context Protocol (JSON-RPC 2.0 Streamable HTTP) 入口，支持 <code>initialize</code>、<code>tools/list</code>、<code>tools/call</code>（含 <code>record_transaction</code>、<code>list_transactions</code>、<code>get_financial_summary</code>、<code>update_transaction</code>、<code>delete_transaction</code>）。</p>
    </div>
    <div class="card">
      <div class="row"><span class="method">GET</span><span>/api/v1/transactions</span></div>
      <div class="row"><span class="method">POST</span><span>/api/v1/transactions</span></div>
      <div class="row"><span class="method">PATCH</span><span>/api/v1/transactions/{id}</span></div>
      <div class="row"><span class="method">DELETE</span><span>/api/v1/transactions/{id}</span></div>
      <div class="row"><span class="method">GET</span><span>/api/v1/summary</span></div>
      <div class="row"><span class="method">GET</span><span>/api/v1/categories</span></div>
      <p>认证方式：请求头携带 <code>Authorization: Bearer lmcp_...</code> 或 <code>X-API-Key: lmcp_...</code>。</p>
    </div>
  </div>
</body>
</html>`;
}
