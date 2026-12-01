import crypto from 'node:crypto';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  ALL_CATEGORIES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_METHODS,
  Transaction,
} from './src/shared/types';
import { verifyFirebaseBearerToken } from './src/server/firebaseAdmin';
import { runAiBookkeepingTurn } from './src/server/geminiAgent';
import { handleMcpRequest, MCP_PROTOCOL_VERSION, MCP_TOOLS } from './src/server/mcpHandler';
import { buildOpenApiSpec, renderDocsHtml } from './src/server/openapiSpec';
import { serverStore } from './src/server/store';

dotenv.config();

interface AuthedRequest extends Request {
  workspaceId?: string;
  authMode?: 'firebase' | 'apikey';
}

function extractBearerOrApiKey(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
    return apiKeyHeader.trim();
  }
  if (typeof req.query.api_key === 'string' && req.query.api_key.trim()) {
    return req.query.api_key.trim();
  }
  return null;
}

async function resolveWorkspaceAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerOrApiKey(req);
  if (!token) {
    res.status(401).json({
      error: '未授权访问：请在请求头中提供 Authorization: Bearer <token> 或 X-API-Key。',
    });
    return;
  }

  // 1. Check API key first (lmcp_... or lmcp_sbx_...)
  if (token.startsWith('lmcp_')) {
    const record = serverStore.verifyApiKey(token);
    if (!record) {
      res.status(401).json({ error: '无效或已吊销的 API Key。' });
      return;
    }
    req.workspaceId = record.workspaceId;
    req.authMode = 'apikey';
    next();
    return;
  }

  // 2. Otherwise verify Firebase ID Token (from signed-in web client)
  const decoded = await verifyFirebaseBearerToken(token);
  if (decoded?.uid) {
    req.workspaceId = decoded.uid;
    req.authMode = 'firebase';
    next();
    return;
  }

  res.status(401).json({ error: '认证令牌无效或已过期。' });
}

function getBaseUrl(req: Request): string {
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    return process.env.APP_URL.replace(/\/$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

function getAllowedHosts(): string[] {
  const hosts = ['.run.app', 'localhost', '127.0.0.1'];
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    try {
      const hostname = new URL(process.env.APP_URL).hostname;
      if (hostname && !hosts.includes(hostname)) {
        hosts.push(hostname);
      }
    } catch {
      // ignore invalid APP_URL
    }
  }
  return hosts;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // --- Health Check ---
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // --- Public Documentation & Discovery Routes ---
  app.get('/openapi.json', (req, res) => {
    res.json(buildOpenApiSpec(getBaseUrl(req)));
  });

  app.get('/docs', (req, res) => {
    res.type('html').send(renderDocsHtml(getBaseUrl(req)));
  });

  app.use('/mcp', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-API-Key, Mcp-Session-Id, Accept',
    );
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/mcp', (req, res) => {
    res.json({
      name: 'ledger-mcp-server',
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: 'streamable-http',
      endpoint: `${getBaseUrl(req)}/mcp`,
      authentication: 'Authorization: Bearer <API_KEY>',
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  // --- Ephemeral Sandbox Session (for preview / unauthenticated interactive playground) ---
  app.post('/api/sandbox/session', (_req, res) => {
    const workspaceId = `sandbox_${crypto.randomBytes(8).toString('hex')}`;
    serverStore.ensureWorkspace(workspaceId, true);
    const { record, rawKey } = serverStore.createApiKey(
      workspaceId,
      '体验沙盒密钥 (当前会话)',
      'lmcp_sbx_',
    );
    res.status(201).json({
      workspaceId,
      apiKey: rawKey,
      keyMeta: {
        id: record.id,
        label: record.label,
        keyPrefix: record.keyPrefix,
        status: record.status,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      },
    });
  });

  // --- MCP Streamable HTTP JSON-RPC 2.0 Endpoint ---
  app.post('/mcp', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const rpcResponse = handleMcpRequest(serverStore, workspaceId, req.body);
    if (rpcResponse === null) {
      res.status(202).end();
      return;
    }
    res.json(rpcResponse);
  });

  // --- FastAPI-Compatible REST API v1 ---
  app.get('/api/v1/categories', resolveWorkspaceAuth, (_req, res) => {
    res.json({
      expense: EXPENSE_CATEGORIES,
      income: INCOME_CATEGORIES,
      all: ALL_CATEGORIES,
      paymentMethods: PAYMENT_METHODS,
    });
  });

  app.get('/api/v1/transactions', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const month = typeof req.query.month === 'string' ? req.query.month : 'all';
    const type =
      req.query.type === 'expense' || req.query.type === 'income'
        ? req.query.type
        : 'all';
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const limit = Number(req.query.limit) || 50;

    const transactions = serverStore.listTransactions(workspaceId, {
      month,
      type,
      category,
      search,
      limit,
    });
    res.json({ count: transactions.length, transactions });
  });

  app.post('/api/v1/transactions', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const body = req.body as Record<string, unknown>;
    const outcome = serverStore.recordTransaction(workspaceId, {
      type: body.type as 'expense' | 'income',
      amount: Number(body.amount),
      currency: (body.currency as 'CNY' | 'USD' | 'EUR' | 'JPY' | 'HKD') || 'CNY',
      category: String(body.category ?? ''),
      merchant: body.merchant ? String(body.merchant) : '',
      note: body.note ? String(body.note) : '',
      paymentMethod: body.paymentMethod ? String(body.paymentMethod) : '微信支付',
      occurredOn: body.occurredOn ? String(body.occurredOn) : undefined,
      source: 'api',
    });

    if (!outcome.ok) {
      res.status(422).json({ detail: outcome.errors });
      return;
    }
    res.status(201).json({ transaction: outcome.transaction });
  });

  app.patch('/api/v1/transactions/:id', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const txId = String(req.params.id || '');
    const body = req.body as Record<string, unknown>;
    const outcome = serverStore.updateTransaction(workspaceId, txId, {
      type: body.type as 'expense' | 'income' | undefined,
      amount: body.amount !== undefined ? Number(body.amount) : undefined,
      currency: body.currency as 'CNY' | 'USD' | 'EUR' | 'JPY' | 'HKD' | undefined,
      category: body.category !== undefined ? String(body.category) : undefined,
      merchant: body.merchant !== undefined ? String(body.merchant) : undefined,
      note: body.note !== undefined ? String(body.note) : undefined,
      paymentMethod: body.paymentMethod !== undefined ? String(body.paymentMethod) : undefined,
      occurredOn: body.occurredOn !== undefined ? String(body.occurredOn) : undefined,
    });
    if (!outcome.ok) {
      res.status(outcome.notFound ? 404 : 422).json({ detail: outcome.errors });
      return;
    }
    res.json({ transaction: outcome.transaction });
  });

  app.delete('/api/v1/transactions/:id', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const txId = String(req.params.id || '');
    const outcome = serverStore.deleteTransaction(workspaceId, txId);
    if (!outcome.ok) {
      res.status(404).json({ detail: outcome.error });
      return;
    }
    res.json({ deletedId: outcome.deletedId });
  });

  app.get('/api/v1/summary', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    res.json(serverStore.getSummary(workspaceId, month));
  });

  // --- API Key Management Routes ---
  app.get('/api/keys', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    res.json({ keys: serverStore.listApiKeys(req.workspaceId!) });
  });

  app.post('/api/keys', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!label || label.length > 60) {
      res.status(400).json({ error: '请输入 1-60 字的密钥名称（例如 Claude Desktop）。' });
      return;
    }
    const { record, rawKey } = serverStore.createApiKey(req.workspaceId!, label, 'lmcp_');
    res.status(201).json({
      rawKey,
      key: {
        id: record.id,
        userId: record.workspaceId,
        label: record.label,
        keyPrefix: record.keyPrefix,
        keyHash: record.keyHash,
        status: record.status,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      },
    });
  });

  app.delete('/api/keys/:id', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const ok = serverStore.revokeApiKey(req.workspaceId!, String(req.params.id || ''));
    if (!ok) {
      res.status(404).json({ error: '未找到指定密钥。' });
      return;
    }
    res.json({ revoked: true, id: req.params.id });
  });

  // --- Client <-> Server Ledger Bridge Sync Routes ---
  app.post('/api/sync/snapshot', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const transactions = Array.isArray(req.body?.transactions)
      ? (req.body.transactions as Transaction[])
      : [];
    serverStore.syncWorkspaceSnapshot(req.workspaceId!, transactions);
    res.json({ synced: transactions.length });
  });

  app.get('/api/sync/inbound', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const events = serverStore.drainInboundEvents(req.workspaceId!);
    res.json({ events });
  });

  // --- Gemini AI Natural Language Bookkeeping Endpoint ---
  app.post('/api/ai/bookkeep', resolveWorkspaceAuth, async (req: AuthedRequest, res) => {
    try {
      const workspaceId = req.workspaceId!;
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!message || message.length > 2000) {
        res.status(400).json({ error: '请输入 1-2000 字的记账或查询指令。' });
        return;
      }

      if (Array.isArray(req.body?.transactions)) {
        serverStore.syncWorkspaceSnapshot(workspaceId, req.body.transactions as Transaction[]);
      }

      const history = Array.isArray(req.body?.history)
        ? (req.body.history as { role: 'user' | 'assistant'; content: string }[])
        : [];
      const todayDate =
        typeof req.body?.todayDate === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(req.body.todayDate)
          ? req.body.todayDate
          : undefined;

      const result = await runAiBookkeepingTurn(
        serverStore,
        workspaceId,
        message,
        history,
        todayDate,
      );
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'AI 记账服务暂时不可用，请稍后重试。';
      console.error('AI bookkeep error:', error);
      res.status(500).json({ error: msg });
    }
  });

  // --- Vite Middleware (Dev) or Static Assets (Production) ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: getAllowedHosts(),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // --- Global Error Handler (prevents malformed JSON or uncaught errors from dropping connections) ---
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: number }).status === 400
    ) {
      res.status(400).json({ error: '请求体不是有效的 JSON 格式。' });
      return;
    }
    console.error('Unhandled Express error:', err);
    res.status(500).json({ error: '服务端处理请求时发生错误，请稍后重试。' });
  });

  const PORT = 3000;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`简账 LedgerMCP server running on http://localhost:${PORT} (bound to 0.0.0.0:${PORT})`);
  });
  // Align keep-alive timeouts with Cloud Run proxy to avoid premature connection resets
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
