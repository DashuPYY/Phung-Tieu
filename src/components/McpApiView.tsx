import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { getTodayDateString } from '../shared/ledgerLogic';
import { ApiKeyMetadata } from '../shared/types';

interface McpApiViewProps {
  apiKeys: ApiKeyMetadata[];
  activeTestToken: string | null;
  getPlaygroundToken: () => Promise<string | null>;
  onCreateKey: (label: string) => Promise<string>;
  onRevokeKey: (keyId: string) => Promise<void>;
  onAfterExternalMutation: () => Promise<void>;
}

type PlaygroundAction =
  | 'mcp_tools_list'
  | 'mcp_record_transaction'
  | 'mcp_summary'
  | 'rest_create_transaction'
  | 'rest_list_transactions';

type SnippetTab = 'mcp' | 'sse' | 'stdio' | 'curl' | 'python';

export function McpApiView({
  apiKeys,
  activeTestToken,
  getPlaygroundToken,
  onCreateKey,
  onRevokeKey,
  onAfterExternalMutation,
}: McpApiViewProps) {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const isPrivatePreviewHost =
    typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-');
  const mcpUrl = `${origin}/mcp`;
  const sseUrl = `${origin}/sse`;
  const apiBase = `${origin}/api/v1`;

  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);

  const [snippetTab, setSnippetTab] = useState<SnippetTab>('mcp');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [selectedAction, setSelectedAction] = useState<PlaygroundAction>('mcp_record_transaction');
  const [playgroundPayload, setPlaygroundPayload] = useState(() =>
    JSON.stringify(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'record_transaction',
          arguments: {
            type: 'expense',
            amount: 58.0,
            category: '餐饮美食',
            merchant: '兰湘子湘菜',
            note: 'MCP 协议自动记录的工作日午餐',
            paymentMethod: '微信支付',
            occurredOn: getTodayDateString(),
          },
        },
      },
      null,
      2,
    ),
  );
  const [runningPlayground, setRunningPlayground] = useState(false);
  const [playgroundResult, setPlaygroundResult] = useState<{
    status: number;
    durationMs: number;
    body: string;
  } | null>(null);

  const displayToken = createdRawKey || activeTestToken || '<YOUR_API_KEY>';

  const snippets = useMemo(() => {
    const mcpConfig = JSON.stringify(
      {
        mcpServers: {
          'ledger-mcp': {
            type: 'streamable-http',
            url: mcpUrl,
            headers: {
              Authorization: `Bearer ${displayToken}`,
            },
          },
        },
      },
      null,
      2,
    );

    const sseConfig = JSON.stringify(
      {
        mcpServers: {
          'ledger-mcp-sse': {
            type: 'sse',
            url: sseUrl,
            headers: {
              Authorization: `Bearer ${displayToken}`,
            },
          },
        },
      },
      null,
      2,
    );

    const stdioConfig = JSON.stringify(
      {
        mcpServers: {
          'ledger-mcp-local': {
            command: 'npx',
            args: ['tsx', '/你的导出项目绝对路径/mcp-stdio.ts'],
            env: {
              LEDGER_WORKSPACE_ID: 'local_default',
            },
          },
        },
      },
      null,
      2,
    );

    const curlExample = `curl -X POST "${apiBase}/transactions" \\
  -H "Authorization: Bearer ${displayToken}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "expense",
    "amount": 45.5,
    "category": "餐饮美食",
    "merchant": "瑞幸咖啡",
    "note": "美式咖啡与三明治",
    "paymentMethod": "微信支付",
    "occurredOn": "${getTodayDateString()}"
  }'`;

    const pythonExample = `import httpx

# 兼容 FastAPI / OpenAPI 3.1 规范：完整 Schema 见 ${origin}/openapi.json
headers = {"Authorization": "Bearer ${displayToken}"}

# 方式一：调用 REST API 写入账单
resp = httpx.post(
    "${apiBase}/transactions",
    headers=headers,
    json={
        "type": "expense",
        "amount": 128.0,
        "category": "学习办公",
        "merchant": "京东自营",
        "note": "技术书籍采购",
        "paymentMethod": "支付宝",
    },
)
print(resp.json())

# 方式二：直接调用 MCP Streamable HTTP 工具
mcp_resp = httpx.post(
    "${mcpUrl}",
    headers=headers,
    json={
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "get_financial_summary",
            "arguments": {"month": "${getTodayDateString().slice(0, 7)}"},
        },
    },
)
print(mcp_resp.json())`;

    return {
      mcp: mcpConfig,
      sse: sseConfig,
      stdio: stdioConfig,
      curl: curlExample,
      python: pythonExample,
    };
  }, [mcpUrl, sseUrl, apiBase, origin, displayToken]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard restrictions in headless environments
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newKeyLabel.trim();
    if (!label) {
      setKeyError('请输入密钥用途名称，例如：Claude Desktop 或 Cursor');
      return;
    }
    setCreatingKey(true);
    setKeyError(null);
    try {
      const raw = await onCreateKey(label);
      setCreatedRawKey(raw);
      setNewKeyLabel('');
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : '生成密钥失败');
    } finally {
      setCreatingKey(false);
    }
  };

  const selectActionPreset = (action: PlaygroundAction) => {
    setSelectedAction(action);
    setPlaygroundResult(null);
    const today = getTodayDateString();
    if (action === 'mcp_tools_list') {
      setPlaygroundPayload(
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, null, 2),
      );
    } else if (action === 'mcp_record_transaction') {
      setPlaygroundPayload(
        JSON.stringify(
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
              name: 'record_transaction',
              arguments: {
                type: 'expense',
                amount: 58.0,
                category: '餐饮美食',
                merchant: '兰湘子湘菜',
                note: 'MCP 协议自动记录的工作日午餐',
                paymentMethod: '微信支付',
                occurredOn: today,
              },
            },
          },
          null,
          2,
        ),
      );
    } else if (action === 'mcp_summary') {
      setPlaygroundPayload(
        JSON.stringify(
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: {
              name: 'get_financial_summary',
              arguments: { month: today.slice(0, 7) },
            },
          },
          null,
          2,
        ),
      );
    } else if (action === 'rest_create_transaction') {
      setPlaygroundPayload(
        JSON.stringify(
          {
            type: 'expense',
            amount: 39.9,
            category: '数码软件',
            merchant: 'OpenAI / Cloud API',
            note: '通过 REST API 写入的 API 账单',
            paymentMethod: '信用卡',
            occurredOn: today,
          },
          null,
          2,
        ),
      );
    } else {
      setPlaygroundPayload('');
    }
  };

  const handleRunPlayground = async () => {
    const token = createdRawKey || activeTestToken || (await getPlaygroundToken());
    if (!token) {
      setPlaygroundResult({
        status: 401,
        durationMs: 0,
        body: JSON.stringify({ error: '请先生成一个 API Key 或等待会话初始化完成。' }, null, 2),
      });
      return;
    }

    setRunningPlayground(true);
    const started = performance.now();

    try {
      let url = mcpUrl;
      let method = 'POST';
      let body: string | undefined = playgroundPayload;

      if (selectedAction === 'rest_create_transaction') {
        url = `${apiBase}/transactions`;
        method = 'POST';
      } else if (selectedAction === 'rest_list_transactions') {
        url = `${apiBase}/transactions?limit=10`;
        method = 'GET';
        body = undefined;
      }

      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body } : {}),
      });

      const text = await res.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // leave plain text
      }

      setPlaygroundResult({
        status: res.status,
        durationMs: Math.round(performance.now() - started),
        body: pretty,
      });

      if (
        res.ok &&
        (selectedAction === 'mcp_record_transaction' ||
          selectedAction === 'rest_create_transaction')
      ) {
        await onAfterExternalMutation();
      }
    } catch (err) {
      setPlaygroundResult({
        status: 0,
        durationMs: Math.round(performance.now() - started),
        body: JSON.stringify(
          { error: err instanceof Error ? err.message : '网络请求失败' },
          null,
          2,
        ),
      });
    } finally {
      setRunningPlayground(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Endpoints Summary */}
      <section aria-label="接口端点信息" className="paper-sheet rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#24211E]">
              MCP Streamable HTTP 与 OpenAPI 3.1 接口
            </h2>
            <p className="text-xs text-[#6B655D] mt-1 leading-relaxed max-w-2xl">
              可直接接入 Claude Desktop、Cursor、Cherry Studio、Dify 或自定义 FastAPI / Python 脚本，由外部 AI Agent 自动记录与查询账单数据。
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-medium">
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#2F5D50] hover:text-[#244A3F] whitespace-nowrap"
            >
              <span>API 文档 (/docs)</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <span className="text-[#D6CCBC]" aria-hidden="true">
              /
            </span>
            <a
              href="/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#2F5D50] hover:text-[#244A3F] whitespace-nowrap"
            >
              <span>OpenAPI Schema</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {isPrivatePreviewHost && (
          <div className="p-3.5 bg-[#FAF3E6] border border-[#E7D3AD] rounded-lg text-xs text-[#7D5718] leading-relaxed">
            当前域名属于私有开发预览环境（需浏览器 Google 账号鉴权），本机外部 AI 客户端直接访问该域名会被鉴权网关拦截。外部调用请先在右上角发布/分享获得公开访问地址，或导出项目后在本地运行{' '}
            <code className="font-mono bg-[#F2E5CB] px-1 py-0.5 rounded">npm run dev</code>
            （连接 <code className="font-mono">http://localhost:3000/mcp</code> 或{' '}
            <code className="font-mono">/sse</code>），或直接使用下方「本地 Stdio」配置免服务直连。
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 bg-[#F7F4EC] border border-[#E5DDD0] rounded-lg flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#7A7368]">MCP Streamable HTTP</p>
              <p className="mt-1 font-mono text-xs text-[#24211E] truncate">{mcpUrl}</p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('mcp-url', mcpUrl)}
              aria-label="复制 MCP Streamable HTTP 端点地址"
              className="p-2 text-[#5C564E] hover:text-[#24211E] bg-[#FFFDF9] border border-[#DDD4C4] rounded-md shrink-0 transition-colors"
            >
              {copiedId === 'mcp-url' ? (
                <Check className="w-4 h-4 text-[#2F5D50]" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
          </div>

          <div className="p-4 bg-[#F7F4EC] border border-[#E5DDD0] rounded-lg flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#7A7368]">MCP Classic SSE</p>
              <p className="mt-1 font-mono text-xs text-[#24211E] truncate">{sseUrl}</p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('sse-url', sseUrl)}
              aria-label="复制 MCP SSE 端点地址"
              className="p-2 text-[#5C564E] hover:text-[#24211E] bg-[#FFFDF9] border border-[#DDD4C4] rounded-md shrink-0 transition-colors"
            >
              {copiedId === 'sse-url' ? (
                <Check className="w-4 h-4 text-[#2F5D50]" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
          </div>

          <div className="p-4 bg-[#F7F4EC] border border-[#E5DDD0] rounded-lg flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#7A7368]">REST API (OpenAPI 3.1)</p>
              <p className="mt-1 font-mono text-xs text-[#24211E] truncate">{apiBase}</p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('api-url', apiBase)}
              aria-label="复制 REST API 地址"
              className="p-2 text-[#5C564E] hover:text-[#24211E] bg-[#FFFDF9] border border-[#DDD4C4] rounded-md shrink-0 transition-colors"
            >
              {copiedId === 'api-url' ? (
                <Check className="w-4 h-4 text-[#2F5D50]" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Live Interactive MCP & REST Playground */}
      <section aria-label="在线 MCP 与 REST 联调沙盒" className="paper-sheet rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#24211E]">
              在线接口联调台（真实写入账本）
            </h2>
            <p className="text-xs text-[#6B655D] mt-0.5">
              直接向后端 /mcp 或 /api/v1 发送真实请求，写入成功后账单会立即同步至「账单总览」。
            </p>
          </div>
          <button
            type="button"
            disabled={runningPlayground}
            onClick={handleRunPlayground}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{runningPlayground ? '请求执行中...' : '发送真实请求'}</span>
          </button>
        </div>

        {/* Preset buttons */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#EFEAE0] border border-[#E2D9C8] rounded-lg">
          {(
            [
              ['mcp_record_transaction', 'MCP: record_transaction'],
              ['mcp_tools_list', 'MCP: tools/list'],
              ['mcp_summary', 'MCP: get_financial_summary'],
              ['rest_create_transaction', 'REST: POST /transactions'],
              ['rest_list_transactions', 'REST: GET /transactions'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => selectActionPreset(id)}
              className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                selectedAction === id
                  ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                  : 'text-[#5C564E] hover:text-[#24211E]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="playground-body" className="block text-xs font-medium text-[#5C564E]">
              请求载荷 (JSON)
            </label>
            <textarea
              id="playground-body"
              value={playgroundPayload}
              disabled={selectedAction === 'rest_list_transactions'}
              onChange={(e) => setPlaygroundPayload(e.target.value)}
              placeholder={
                selectedAction === 'rest_list_transactions'
                  ? 'GET 请求无需请求体'
                  : '输入 JSON 请求体'
              }
              className="w-full h-[280px] resize-none p-3.5 font-mono text-xs bg-[#24211E] text-[#F7F4EC] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2F5D50] disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#5C564E]">服务端实时响应</span>
              {playgroundResult && (
                <span className="font-mono tabular-nums text-[#7A7368]">
                  HTTP {playgroundResult.status} · {playgroundResult.durationMs}ms
                </span>
              )}
            </div>
            <pre
              data-testid="playground-response"
              className="h-[280px] overflow-auto p-3.5 font-mono text-xs bg-[#24211E] text-[#B8DCCB] rounded-lg m-0"
            >
              {playgroundResult
                ? playgroundResult.body
                : '点击右上角「发送真实请求」执行 MCP JSON-RPC 或 REST API 调用'}
            </pre>
          </div>
        </div>
      </section>

      {/* Bottom 2-column: API Key Management + Client Snippets */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* API Keys (5 cols) */}
        <section
          aria-label="API 密钥管理"
          className="xl:col-span-5 paper-sheet rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#2F5D50]" />
            <h2 className="font-display text-sm font-semibold text-[#24211E]">API 访问密钥</h2>
          </div>

          <form onSubmit={handleCreateKey} className="flex gap-2">
            <label htmlFor="new-api-key-label" className="sr-only">
              新密钥名称
            </label>
            <input
              id="new-api-key-label"
              type="text"
              maxLength={60}
              value={newKeyLabel}
              onChange={(e) => setNewKeyLabel(e.target.value)}
              placeholder="例如：Claude Desktop / Cursor"
              className="flex-1 px-3 py-2 text-xs bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] placeholder:text-[#9A9287] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50]"
            />
            <button
              type="submit"
              disabled={creatingKey}
              className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium text-[#FFFDF9] bg-[#24211E] hover:bg-[#3A3530] disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>生成密钥</span>
            </button>
          </form>

          {keyError && (
            <p role="alert" className="text-xs text-[#B6503B]">
              {keyError}
            </p>
          )}

          {createdRawKey && (
            <div className="p-3.5 bg-[#EAF1EE] border border-[#C5D7D0] rounded-lg space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#244A3F]">
                  新密钥已生成（仅展示这一次，请及时保存）
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('new-key', createdRawKey)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2F5D50] hover:text-[#1F4137]"
                >
                  {copiedId === 'new-key' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      复制
                    </>
                  )}
                </button>
              </div>
              <code className="block font-mono text-[11px] text-[#24211E] break-all bg-[#FFFDF9] p-2 rounded border border-[#C5D7D0]">
                {createdRawKey}
              </code>
            </div>
          )}

          <div className="divide-y divide-[#EFE9DE]">
            {apiKeys.length === 0 ? (
              <p className="text-xs text-[#8C8478] py-4">暂无已创建的长期 API 密钥。</p>
            ) : (
              apiKeys.map((k) => (
                <div key={k.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#24211E] truncate">{k.label}</p>
                    <p className="text-[11px] font-mono text-[#7A7368] mt-0.5">
                      {k.keyPrefix} · {k.status === 'active' ? '生效中' : '已吊销'}
                    </p>
                  </div>
                  {k.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => onRevokeKey(k.id)}
                      aria-label={`吊销密钥 ${k.label}`}
                      className="p-1.5 text-[#8C8478] hover:text-[#B6503B] hover:bg-[#FBF0ED] rounded-md transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Client Integration Snippets (7 cols) */}
        <section
          aria-label="客户端配置代码"
          className="xl:col-span-7 paper-sheet rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EFEAE0] border border-[#E2D9C8] rounded-lg">
              {(
                [
                  ['mcp', 'Streamable HTTP'],
                  ['sse', 'Classic SSE'],
                  ['stdio', '本地 Stdio'],
                  ['curl', 'cURL REST'],
                  ['python', 'Python'],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setSnippetTab(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    snippetTab === tab
                      ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                      : 'text-[#5C564E] hover:text-[#24211E]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => handleCopy('snippet', snippets[snippetTab])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap"
            >
              {copiedId === 'snippet' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#2F5D50]" />
                  <span>已复制配置</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>复制代码</span>
                </>
              )}
            </button>
          </div>

          <pre className="p-4 font-mono text-xs bg-[#24211E] text-[#F7F4EC] rounded-lg overflow-x-auto leading-relaxed">
            {snippets[snippetTab]}
          </pre>
        </section>
      </div>
    </div>
  );
}
