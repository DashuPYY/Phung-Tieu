import crypto from 'node:crypto';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  ALL_CATEGORIES,
  AiImageAttachment,
  CategoryBudget,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_METHODS,
  Transaction,
} from './src/shared/types';
import { validateAiSettingsPatch } from './src/shared/aiSettingsLogic';
import { validateBackupPayload } from './src/shared/backupLogic';
import { backupManager } from './src/server/backupManager';
import { verifyFirebaseBearerToken } from './src/server/firebaseAdmin';
import {
  categorizeImportedTransactions,
  getAiEnvStatus,
  ImportCategorizeRequestItem,
  runAiBookkeepingTurn,
  testAiConnectivity,
  transcribeBookkeepingAudio,
} from './src/server/geminiAgent';
import { handleMcpRequest, MCP_PROTOCOL_VERSION, MCP_TOOLS } from './src/server/mcpHandler';
import { buildOpenApiSpec, renderDocsHtml } from './src/server/openapiSpec';
import { sandboxGuard } from './src/server/sandboxGuard';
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
  // Automatically snapshot all persisted workspaces on every server startup
  const startupBackupResult = backupManager.createStartupBackups(
    serverStore.getAllWorkspaceSnapshots(),
  );
  if (startupBackupResult.backedUpCount > 0) {
    console.log(
      `已执行启动自动备份：共保护 ${startupBackupResult.backedUpCount} 个工作区数据至 ./backups/`,
    );
  } else {
    console.log('启动自动备份已就绪：检测到新数据同步后将自动保存至 ./backups/');
  }

  const app = express();
  app.set('trust proxy', 1);
  // Larger body parser strictly for multimodal image/audio AI routes (validated to 6MB/10MB raw binary)
  app.use('/api/ai/bookkeep', express.json({ limit: '12mb' }));
  app.use('/api/ai/transcribe', express.json({ limit: '16mb' }));
  app.use(express.json({ limit: '2mb' }));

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
  app.post('/api/sandbox/session', (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const sessionCheck = sandboxGuard.checkSessionCreation(clientIp);
    if (!sessionCheck.ok) {
      if (sessionCheck.retryAfterSec) {
        res.setHeader('Retry-After', String(sessionCheck.retryAfterSec));
      }
      res.status(sessionCheck.status).json({ error: sessionCheck.message });
      return;
    }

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
    const workspaceId = req.workspaceId!;
    const transactions = Array.isArray(req.body?.transactions)
      ? (req.body.transactions as Transaction[])
      : [];
    const budgets = Array.isArray(req.body?.budgets)
      ? (req.body.budgets as CategoryBudget[])
      : undefined;
    serverStore.syncWorkspaceSnapshot(workspaceId, transactions, budgets);

    // Ensure an automatic startup snapshot is created once per server boot when data arrives
    const autoBackup = backupManager.ensureBootBackupForWorkspace(
      workspaceId,
      transactions,
      budgets ?? serverStore.getWorkspaceBudgets(workspaceId),
    );
    res.json({
      synced: transactions.length,
      autoBackupCreated: autoBackup !== null,
      autoBackupId: autoBackup?.id ?? null,
    });
  });

  app.get('/api/sync/inbound', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const events = serverStore.drainInboundEvents(req.workspaceId!);
    res.json({ events });
  });

  // --- Backup & Restore Routes (scoped strictly to authenticated workspace) ---
  app.get('/api/backups', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    res.json({
      policy: backupManager.getPolicyInfo(),
      backups: backupManager.listBackups(workspaceId),
    });
  });

  app.post('/api/backups', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const trigger = body.trigger === 'pre_restore' ? 'pre_restore' : 'manual';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 120) : undefined;

    let transactions: Transaction[];
    let budgets: CategoryBudget[];

    if (Array.isArray(body.transactions) || Array.isArray(body.budgets)) {
      const validated = validateBackupPayload({
        transactions: Array.isArray(body.transactions) ? body.transactions : [],
        budgets: Array.isArray(body.budgets) ? body.budgets : [],
      });
      if (!validated.ok) {
        // Allow pre_restore snapshot even if current workspace is empty, otherwise reject invalid payload
        if (trigger === 'pre_restore') {
          transactions = [];
          budgets = [];
        } else {
          res.status(400).json({ error: validated.errors.join('；') || '当前没有可备份的数据。' });
          return;
        }
      } else {
        transactions = validated.transactions.map((t) => ({ ...t, userId: workspaceId }));
        budgets = validated.budgets.map((b) => ({ ...b, userId: workspaceId }));
      }
    } else {
      transactions = serverStore.listTransactions(workspaceId, { limit: 1000 });
      budgets = serverStore.getWorkspaceBudgets(workspaceId);
      if (transactions.length === 0 && budgets.length === 0 && trigger !== 'pre_restore') {
        res.status(400).json({ error: '当前账本为空，暂无可备份的数据。' });
        return;
      }
    }

    const backup = backupManager.createBackup(workspaceId, {
      transactions,
      budgets,
      trigger,
      note,
    });
    res.status(201).json({ backup });
  });

  app.get('/api/backups/:id', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const backupId = String(req.params.id || '');
    const snapshot = backupManager.getBackup(workspaceId, backupId);
    if (!snapshot) {
      res.status(404).json({ error: '未找到指定备份快照。' });
      return;
    }
    res.json({ backup: snapshot });
  });

  app.delete('/api/backups/:id', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const backupId = String(req.params.id || '');
    const deleted = backupManager.deleteBackup(workspaceId, backupId);
    if (!deleted) {
      res.status(404).json({ error: '未找到指定备份快照。' });
      return;
    }
    res.json({ deleted: true, id: backupId });
  });

  // --- AI Provider & Model Settings Routes ---
  app.get('/api/ai/settings', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    res.json({
      settings: serverStore.getAiSettings(workspaceId),
      envStatus: getAiEnvStatus(),
    });
  });

  app.put('/api/ai/settings', resolveWorkspaceAuth, (req: AuthedRequest, res) => {
    const workspaceId = req.workspaceId!;
    const current = serverStore.getAiSettings(workspaceId);
    const check = validateAiSettingsPatch(req.body, current);
    if (!check.ok || !check.settings) {
      res.status(400).json({ error: check.errors.join('；') });
      return;
    }
    const saved = serverStore.saveAiSettings(workspaceId, check.settings);
    res.json({
      settings: saved,
      envStatus: getAiEnvStatus(),
    });
  });

  app.post('/api/ai/test', resolveWorkspaceAuth, async (req: AuthedRequest, res) => {
    try {
      const workspaceId = req.workspaceId!;
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const guard = sandboxGuard.checkAiAccess(workspaceId, clientIp, {
        disableSandboxAi: process.env.DISABLE_SANDBOX_AI === 'true',
      });
      if (!guard.ok) {
        res.status(guard.status).json({ ok: false, message: guard.message });
        return;
      }
      const current = serverStore.getAiSettings(workspaceId);
      const result = await testAiConnectivity(current);
      res.status(result.ok ? 200 : 502).json(result);
    } catch (error: unknown) {
      res.status(502).json({
        ok: false,
        message: error instanceof Error ? error.message : '模型连通性测试失败。',
      });
    }
  });

  // --- Multimodal Audio Transcription Endpoint ---
  app.post('/api/ai/transcribe', resolveWorkspaceAuth, async (req: AuthedRequest, res) => {
    try {
      const workspaceId = req.workspaceId!;
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const guard = sandboxGuard.checkAiAccess(workspaceId, clientIp, {
        disableSandboxAi: process.env.DISABLE_SANDBOX_AI === 'true',
      });
      if (!guard.ok) {
        res.status(guard.status).json({ error: guard.message });
        return;
      }
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : '';
      if (!audioBase64 || !mimeType) {
        res.status(400).json({ error: '缺少音频内容或音频格式信息。' });
        return;
      }
      const settings = serverStore.getAiSettings(workspaceId);
      const result = await transcribeBookkeepingAudio(settings, audioBase64, mimeType);
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : '语音转写服务暂时不可用，请稍后重试。';
      console.error('AI transcribe error:', msg);
      res.status(500).json({ error: msg });
    }
  });

  // --- Multimodal AI Natural Language & Vision Bookkeeping Endpoint ---
  app.post('/api/ai/bookkeep', resolveWorkspaceAuth, async (req: AuthedRequest, res) => {
    try {
      const workspaceId = req.workspaceId!;
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const guard = sandboxGuard.checkAiAccess(workspaceId, clientIp, {
        disableSandboxAi: process.env.DISABLE_SANDBOX_AI === 'true',
      });
      if (!guard.ok) {
        res.status(guard.status).json({ error: guard.message });
        return;
      }
      const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const rawImage = req.body?.image as Partial<AiImageAttachment> | undefined;
      const hasImage =
        Boolean(rawImage) &&
        typeof rawImage?.mimeType === 'string' &&
        typeof rawImage?.dataBase64 === 'string' &&
        rawImage.dataBase64.length > 0;

      const message =
        rawMessage ||
        (hasImage
          ? '请识别这张小票或账单截图中的消费或收入信息，并调用记账工具准确入账。'
          : '');

      if (!message || message.length > 2000) {
        res.status(400).json({ error: '请输入 1-2000 字的记账指令，或上传一张小票/支付截图。' });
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

      const imageAttachment: AiImageAttachment | undefined = hasImage
        ? {
            mimeType: rawImage!.mimeType as AiImageAttachment['mimeType'],
            dataBase64: rawImage!.dataBase64!,
          }
        : undefined;

      const result = await runAiBookkeepingTurn(
        serverStore,
        workspaceId,
        message,
        history,
        todayDate,
        imageAttachment,
      );
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'AI 记账服务暂时不可用，请稍后重试。';
      console.error('AI bookkeep error:', msg);
      res.status(500).json({ error: msg });
    }
  });

  // --- Batch AI Categorization for Imported Bills (max 40 sanitized items per request) ---
  app.post('/api/ai/categorize-import', resolveWorkspaceAuth, async (req: AuthedRequest, res) => {
    try {
      const workspaceId = req.workspaceId!;
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const guard = sandboxGuard.checkAiAccess(workspaceId, clientIp, {
        disableSandboxAi: process.env.DISABLE_SANDBOX_AI === 'true',
      });
      if (!guard.ok) {
        res.status(guard.status).json({ error: guard.message });
        return;
      }

      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0 || rawItems.length > 40) {
        res.status(400).json({ error: '每次最多提交 1 至 40 条待分类账单记录。' });
        return;
      }

      const items: ImportCategorizeRequestItem[] = [];
      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        const rec = raw as Record<string, unknown>;
        const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 64) : '';
        const type = rec.type === 'income' ? 'income' : rec.type === 'expense' ? 'expense' : null;
        const amount = Number(rec.amount);
        if (!id || !type || !Number.isFinite(amount) || amount <= 0) continue;
        items.push({
          id,
          platform: rec.platform === 'alipay' ? 'alipay' : 'wechat',
          type,
          amount,
          merchant: typeof rec.merchant === 'string' ? rec.merchant.slice(0, 80) : '',
          note: typeof rec.note === 'string' ? rec.note.slice(0, 160) : '',
          originalCategory:
            typeof rec.originalCategory === 'string' ? rec.originalCategory.slice(0, 32) : '',
        });
      }

      if (items.length === 0) {
        res.status(400).json({ error: '未检测到有效的待分类账单条目。' });
        return;
      }

      const settings = serverStore.getAiSettings(workspaceId);
      const result = await categorizeImportedTransactions(settings, items);
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'AI 批量分类服务暂时不可用，请稍后重试。';
      console.error('AI categorize-import error:', msg);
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

  const PORT = Number(process.env.PORT) || 3000;
  const HOST =
    process.env.HOST?.trim() ||
    (process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1');
  const server = app.listen(PORT, HOST, () => {
    const displayHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(`简账 LedgerMCP server running on http://${displayHost}:${PORT} (bound to ${HOST}:${PORT})`);
  });
  // Align keep-alive timeouts with Cloud Run proxy to avoid premature connection resets
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
