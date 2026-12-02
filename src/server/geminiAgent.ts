import {
  Content,
  FunctionDeclaration,
  GoogleGenAI,
  Part,
  ThinkingLevel,
  Type,
} from '@google/genai';
import {
  ALLOWED_AUDIO_MIME_TYPES,
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_AUDIO_BYTES,
  MAX_IMAGE_BYTES,
  validateExternalAiBaseUrl,
} from '../shared/aiSettingsLogic';
import { getTodayDateString } from '../shared/ledgerLogic';
import {
  AiEnvStatus,
  AiImageAttachment,
  AiThinkingPreset,
  AiToolTrace,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_METHODS,
  Transaction,
  WorkspaceAiSettings,
} from '../shared/types';
import { LedgerServerStore } from './store';

const BUILTIN_CHAT_MODEL =
  process.env.GEMINI_CHAT_MODEL?.trim() || 'gemini-3.5-flash-lite';
const BUILTIN_CHAT_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash-preview',
  'gemini-3.8-flash',
];
const BUILTIN_STT_MODEL =
  process.env.GEMINI_STT_MODEL?.trim() || 'gemini-3.5-flash-lite';
const BUILTIN_STT_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash-preview',
];

function getErrorStatus(err: unknown): number {
  return typeof err === 'object' && err !== null && 'status' in err
    ? Number((err as { status?: unknown }).status)
    : NaN;
}

function isModelUnavailableError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 404) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /404|NOT_FOUND|no longer available|not found for API version/i.test(msg);
}

function isTransientGeminiError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|temporarily/i.test(msg);
}

function formatGeminiApiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (isModelUnavailableError(err)) {
    return new Error(
      '内置 Gemini 模型版本已调整或暂不可用（404），可在 .env 中设置 GEMINI_CHAT_MODEL 或在「AI 模型设置」中切换外部接口。',
    );
  }
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(raw)) {
    return new Error(
      'Google Gemini 官方模型当前请求高峰过载（503），自动重试与备用模型切换后仍繁忙，请稍等几秒再试，或在「AI 模型设置」中临时切换至外部兼容接口。',
    );
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    return new Error('Gemini API 配额或请求频率达到上限（429），请稍后再试。');
  }
  return err instanceof Error ? err : new Error(raw);
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  primaryModel: string,
  fallbackModels: string[],
  buildParams: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
) {
  const candidates = [primaryModel, ...fallbackModels.filter((m) => m !== primaryModel)];
  let lastErr: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    const maxAttempts = i === 0 ? 2 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const response = await ai.models.generateContent(buildParams(model));
        return { response, usedModel: model };
      } catch (err) {
        lastErr = err;
        if (isModelUnavailableError(err)) {
          break;
        }
        if (!isTransientGeminiError(err)) {
          throw err;
        }
        if (attempt + 1 < maxAttempts) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
    }
  }
  throw formatGeminiApiError(lastErr);
}

let cachedAi: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('服务端未配置 GEMINI_API_KEY，请在 Settings > Secrets 中配置后再使用内置 AI 通道。');
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

function mapThinkingLevel(preset: AiThinkingPreset): ThinkingLevel {
  if (preset === 'LOW') return ThinkingLevel.LOW;
  if (preset === 'HIGH') return ThinkingLevel.HIGH;
  return ThinkingLevel.MEDIUM;
}

export function getAiEnvStatus(): AiEnvStatus {
  const geminiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  const allowLocalEndpoint = process.env.ALLOW_LOCAL_AI_ENDPOINT === 'true';
  const baseUrlCheck = validateExternalAiBaseUrl(
    process.env.OPENAI_COMPAT_BASE_URL,
    allowLocalEndpoint,
  );
  const openaiKey = (process.env.OPENAI_COMPAT_API_KEY ?? '').trim();

  return {
    geminiConfigured: geminiKey.length > 0 && geminiKey !== 'MY_GEMINI_API_KEY',
    openaiBaseUrlConfigured: baseUrlCheck.ok,
    openaiBaseUrlHost: baseUrlCheck.ok ? baseUrlCheck.host : null,
    openaiApiKeyConfigured: openaiKey.length > 0,
    allowLocalEndpoint,
    builtinChatModel: BUILTIN_CHAT_MODEL,
    builtinSttModel: BUILTIN_STT_MODEL,
    envOpenaiChatModel: process.env.OPENAI_COMPAT_CHAT_MODEL?.trim() || null,
    envOpenaiVisionModel: process.env.OPENAI_COMPAT_VISION_MODEL?.trim() || null,
    envOpenaiSttModel: process.env.OPENAI_COMPAT_STT_MODEL?.trim() || null,
  };
}

const BOOKKEEPING_TOOLS: FunctionDeclaration[] = [
  {
    name: 'record_transaction',
    description:
      '记录一笔支出或收入账单到数据库。若用户输入或图片包含多笔消费或收入，请分别多次调用此函数。',
    parameters: {
      type: Type.OBJECT,
      properties: {
        type: {
          type: Type.STRING,
          description: '账单类型：expense（支出）或 income（收入）。',
          enum: ['expense', 'income'],
        },
        amount: {
          type: Type.NUMBER,
          description: '金额，必须为大于 0 的数字。',
        },
        currency: {
          type: Type.STRING,
          description: '币种代码，默认 CNY。可选：CNY, USD, EUR, JPY, HKD。',
          enum: ['CNY', 'USD', 'EUR', 'JPY', 'HKD'],
        },
        category: {
          type: Type.STRING,
          description: `账单分类。支出常用：${EXPENSE_CATEGORIES.join('、')}；收入常用：${INCOME_CATEGORIES.join('、')}。`,
        },
        merchant: {
          type: Type.STRING,
          description: '商户或来源名称，例如星巴克、滴滴出行、盒马鲜生。',
        },
        note: {
          type: Type.STRING,
          description: '简短清晰的账单备注。',
        },
        paymentMethod: {
          type: Type.STRING,
          description: `支付方式，例如 ${PAYMENT_METHODS.join('、')}。未提及时使用默认支付方式。`,
        },
        occurredOn: {
          type: Type.STRING,
          description: '消费或入账日期，格式 YYYY-MM-DD。若用户说今天/昨天，请根据当前日期换算。',
        },
      },
      required: ['type', 'amount', 'category', 'occurredOn'],
    },
  },
  {
    name: 'list_transactions',
    description: '查询用户账单记录，用于回答查询明细、核对或查找需要删除的账单 ID。',
    parameters: {
      type: Type.OBJECT,
      properties: {
        month: {
          type: Type.STRING,
          description: '月份 YYYY-MM，或 all 查询全部月份。',
        },
        type: {
          type: Type.STRING,
          enum: ['all', 'expense', 'income'],
          description: '按收支类型过滤。',
        },
        category: {
          type: Type.STRING,
          description: '按分类名称过滤。',
        },
        search: {
          type: Type.STRING,
          description: '关键词搜索商户、备注或分类。',
        },
        limit: {
          type: Type.INTEGER,
          description: '最多返回条数，默认 20。',
        },
      },
    },
  },
  {
    name: 'get_financial_summary',
    description: '汇总统计指定月份（或 all 全部时间）的总支出、总收入、结余及各分类消费排行。',
    parameters: {
      type: Type.OBJECT,
      properties: {
        month: {
          type: Type.STRING,
          description: '目标月份 YYYY-MM，或 all。',
        },
      },
    },
  },
  {
    name: 'delete_transaction',
    description: '根据账单 ID 删除一条账单记录。删除前如不确定 ID，应先调用 list_transactions 确认。',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: {
          type: Type.STRING,
          description: '要删除的账单 ID。',
        },
      },
      required: ['id'],
    },
  },
];

const OPENAI_BOOKKEEPING_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'record_transaction',
      description:
        '记录一笔支出或收入账单到数据库。若用户输入或图片包含多笔消费或收入，请分别多次调用此函数。',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['expense', 'income'] },
          amount: { type: 'number' },
          currency: { type: 'string', enum: ['CNY', 'USD', 'EUR', 'JPY', 'HKD'] },
          category: { type: 'string' },
          merchant: { type: 'string' },
          note: { type: 'string' },
          paymentMethod: { type: 'string' },
          occurredOn: { type: 'string', description: 'YYYY-MM-DD' },
        },
        required: ['type', 'amount', 'category', 'occurredOn'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_transactions',
      description: '查询用户账单记录，用于核对或查找账单 ID。',
      parameters: {
        type: 'object',
        properties: {
          month: { type: 'string' },
          type: { type: 'string', enum: ['all', 'expense', 'income'] },
          category: { type: 'string' },
          search: { type: 'string' },
          limit: { type: 'integer' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_financial_summary',
      description: '汇总统计指定月份（或 all）的收支、结余与分类排行。',
      parameters: {
        type: 'object',
        properties: {
          month: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_transaction',
      description: '根据账单 ID 删除一条账单记录。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      },
    },
  },
];

function buildSystemInstruction(todayDate: string, settings: WorkspaceAiSettings): string {
  const lines = [
    '你是「简账 LedgerMCP」的专业智能记账助手。',
    `当前日期是 ${todayDate}（格式 YYYY-MM-DD）。`,
    '你的核心职责是通过函数调用（tools）帮用户准确记录账单、识别小票/支付截图、查询账单、分析月度收支或删除误记账单。',
    '规则：',
    '1. 如果用户描述了消费或收入，或上传了购物小票、微信/支付宝支付截图、消费账单列表（即使包含多笔），必须调用 record_transaction 逐笔入账，切勿只口头答应而不调用工具。',
    `2. 支出分类优先从 [${EXPENSE_CATEGORIES.join('、')}] 中选择；收入分类优先从 [${INCOME_CATEGORIES.join('、')}] 中选择。`,
    `3. 当用户或图片未明确说明支付方式时，默认使用「${settings.defaultPaymentMethod || '微信支付'}」。`,
    '4. 当用户说「昨天」「前天」「上周五」等相对日期时，基于当前日期准确推算为 YYYY-MM-DD；如图片中未显示年份，结合当前年份合理推断。',
    '5. 识别购物小票时，优先按实付总金额（含优惠后实付）记一笔并在备注中概括核心商品；若截图中明确为多笔独立支付流水（如账单列表页），则逐笔调用 record_transaction 分别入账。',
    '6. 回复简洁温润、条理清晰，列出每笔入账金额、分类、商户、支付方式和日期，不要输出冗余套话。',
  ];
  if (settings.customInstruction.trim()) {
    lines.push(`7. 用户自定义记账规则：${settings.customInstruction.trim()}`);
  }
  return lines.join('\n');
}

function executeBookkeepingToolCall(
  store: LedgerServerStore,
  workspaceId: string,
  name: string,
  args: Record<string, unknown>,
  todayDate: string,
  defaultPaymentMethod: string,
  added: Transaction[],
  deletedIds: string[],
  toolTraces: AiToolTrace[],
): Record<string, unknown> {
  let toolResult: Record<string, unknown> = {};

  if (name === 'record_transaction') {
    const outcome = store.recordTransaction(
      workspaceId,
      {
        type: args.type as 'expense' | 'income',
        amount: Number(args.amount),
        currency: (args.currency as 'CNY' | 'USD' | 'EUR' | 'JPY' | 'HKD') || 'CNY',
        category: String(args.category ?? ''),
        merchant: args.merchant ? String(args.merchant) : '',
        note: args.note ? String(args.note) : '',
        paymentMethod: args.paymentMethod ? String(args.paymentMethod) : defaultPaymentMethod,
        occurredOn: args.occurredOn ? String(args.occurredOn) : todayDate,
        source: 'ai',
      },
      false,
    );

    if (outcome.ok) {
      added.push(outcome.transaction);
      toolResult = { ok: true, transaction: outcome.transaction };
    } else {
      toolResult = { ok: false, errors: outcome.errors };
    }
  } else if (name === 'list_transactions') {
    const txs = store.listTransactions(workspaceId, {
      month: typeof args.month === 'string' ? args.month : 'all',
      type: args.type === 'expense' || args.type === 'income' ? args.type : 'all',
      category: typeof args.category === 'string' ? args.category : 'all',
      search: typeof args.search === 'string' ? args.search : '',
      limit: typeof args.limit === 'number' ? args.limit : 20,
    });
    toolResult = { count: txs.length, transactions: txs };
  } else if (name === 'get_financial_summary') {
    toolResult = store.getSummary(
      workspaceId,
      typeof args.month === 'string' ? args.month : undefined,
    );
  } else if (name === 'delete_transaction') {
    const txId = typeof args.id === 'string' ? args.id.trim() : '';
    const outcome = store.deleteTransaction(workspaceId, txId, false);
    if (outcome.ok) {
      deletedIds.push(outcome.deletedId);
      toolResult = { ok: true, deletedId: outcome.deletedId };
    } else {
      toolResult = { ok: false, error: outcome.error };
    }
  } else {
    toolResult = { ok: false, error: `未知工具：${name}` };
  }

  toolTraces.push({
    toolName: name || 'unknown',
    args,
    result: toolResult,
  });

  return toolResult;
}

export interface BookkeepTurnResult {
  reply: string;
  toolTraces: AiToolTrace[];
  added: Transaction[];
  deletedIds: string[];
  providerLabel: string;
}

function validateImageAttachment(image?: AiImageAttachment): AiImageAttachment | undefined {
  if (!image) return undefined;
  if (!ALLOWED_IMAGE_MIME_TYPES.has(image.mimeType)) {
    throw new Error('不支持的图片格式，请上传 JPG、PNG、WebP 或 HEIC 图片。');
  }
  const cleanBase64 = image.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  const decodedBytes = Buffer.byteLength(cleanBase64, 'base64');
  if (decodedBytes === 0 || decodedBytes > MAX_IMAGE_BYTES) {
    throw new Error('图片体积超过 6 MB 上限或内容为空，请压缩后重试。');
  }
  return {
    mimeType: image.mimeType,
    dataBase64: cleanBase64,
  };
}

async function runGeminiBookkeepingTurn(
  store: LedgerServerStore,
  workspaceId: string,
  settings: WorkspaceAiSettings,
  userMessage: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  todayDate: string,
  image?: AiImageAttachment,
): Promise<BookkeepTurnResult> {
  const ai = getGeminiClient();
  const systemInstruction = buildSystemInstruction(todayDate, settings);

  const contents: Content[] = [];
  for (const item of history.slice(-8)) {
    contents.push({
      role: item.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: item.content }],
    });
  }

  const userParts: Part[] = [];
  if (image) {
    userParts.push({
      inlineData: {
        mimeType: image.mimeType,
        data: image.dataBase64,
      },
    });
  }
  userParts.push({ text: userMessage });
  contents.push({ role: 'user', parts: userParts });

  const toolTraces: AiToolTrace[] = [];
  const added: Transaction[] = [];
  const deletedIds: string[] = [];
  let activeModel = BUILTIN_CHAT_MODEL;

  for (let step = 0; step < 5; step += 1) {
    const { response, usedModel } = await generateContentWithRetry(
      ai,
      BUILTIN_CHAT_MODEL,
      BUILTIN_CHAT_FALLBACK_MODELS,
      (model) => ({
        model,
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: mapThinkingLevel(settings.geminiThinkingLevel) },
          tools: [{ functionDeclarations: BOOKKEEPING_TOOLS }],
        },
      }),
    );
    activeModel = usedModel;

    const modelContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      return {
        reply: (response.text ?? '已完成处理。').trim(),
        toolTraces,
        added,
        deletedIds,
        providerLabel: `内置多模态 · ${activeModel}`,
      };
    }

    if (modelContent) {
      contents.push(modelContent);
    }

    const responseParts: Part[] = [];
    for (const call of functionCalls) {
      const args = (call.args ?? {}) as Record<string, unknown>;
      const toolResult = executeBookkeepingToolCall(
        store,
        workspaceId,
        call.name ?? 'unknown',
        args,
        todayDate,
        settings.defaultPaymentMethod,
        added,
        deletedIds,
        toolTraces,
      );

      responseParts.push({
        functionResponse: {
          id: call.id,
          name: call.name ?? 'unknown',
          response: toolResult,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    reply:
      added.length > 0
        ? `已成功为你记录 ${added.length} 笔账单。`
        : '已执行账单操作，请在账单总览中核对最新数据。',
    toolTraces,
    added,
    deletedIds,
    providerLabel: `内置多模态 · ${activeModel}`,
  };
}

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface OpenAiChatResponse {
  choices?: {
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OpenAiToolCall[];
    };
  }[];
  error?: { message?: string };
}

async function runOpenAiCompatibleBookkeepingTurn(
  store: LedgerServerStore,
  workspaceId: string,
  settings: WorkspaceAiSettings,
  userMessage: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  todayDate: string,
  image?: AiImageAttachment,
): Promise<BookkeepTurnResult> {
  const allowLocal = process.env.ALLOW_LOCAL_AI_ENDPOINT === 'true';
  const urlCheck = validateExternalAiBaseUrl(process.env.OPENAI_COMPAT_BASE_URL, allowLocal);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }

  const apiKey = (process.env.OPENAI_COMPAT_API_KEY ?? '').trim();
  const isLocal = urlCheck.host.startsWith('localhost') || urlCheck.host.startsWith('127.0.0.1');
  if (!apiKey && !isLocal) {
    throw new Error('服务端未配置 OPENAI_COMPAT_API_KEY，请在 .env 或 Settings > Secrets 中设置后重试。');
  }

  const model = image ? settings.openaiVisionModel : settings.openaiChatModel;
  const systemInstruction = buildSystemInstruction(todayDate, settings);

  const messages: Record<string, unknown>[] = [
    { role: 'system', content: systemInstruction },
    ...history.slice(-8).map((item) => ({
      role: item.role,
      content: item.content,
    })),
  ];

  if (image) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: userMessage },
        {
          type: 'image_url',
          image_url: {
            url: `data:${image.mimeType};base64,${image.dataBase64}`,
          },
        },
      ],
    });
  } else {
    messages.push({ role: 'user', content: userMessage });
  }

  const toolTraces: AiToolTrace[] = [];
  const added: Transaction[] = [];
  const deletedIds: string[] = [];
  const providerLabel = `外部接口 · ${model}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  for (let step = 0; step < 5; step += 1) {
    const res = await fetch(`${urlCheck.normalizedUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        tools: OPENAI_BOOKKEEPING_TOOLS,
        tool_choice: 'auto',
      }),
    });

    const data = (await res.json().catch(() => ({}))) as OpenAiChatResponse;
    if (!res.ok) {
      const upstreamMsg = data.error?.message || `HTTP ${res.status}`;
      throw new Error(`外部模型接口返回错误（${model}）：${upstreamMsg}`);
    }

    const assistantMsg = data.choices?.[0]?.message;
    const toolCalls = assistantMsg?.tool_calls;

    if (!toolCalls || toolCalls.length === 0) {
      return {
        reply: (assistantMsg?.content ?? '已完成处理。').trim(),
        toolTraces,
        added,
        deletedIds,
        providerLabel,
      };
    }

    messages.push({
      role: 'assistant',
      content: assistantMsg?.content ?? null,
      tool_calls: toolCalls,
    });

    for (const call of toolCalls) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>;
      } catch {
        parsedArgs = {};
      }
      const toolResult = executeBookkeepingToolCall(
        store,
        workspaceId,
        call.function.name,
        parsedArgs,
        todayDate,
        settings.defaultPaymentMethod,
        added,
        deletedIds,
        toolTraces,
      );
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(toolResult),
      });
    }
  }

  return {
    reply:
      added.length > 0
        ? `已成功为你记录 ${added.length} 笔账单。`
        : '已执行账单操作，请在账单总览中核对最新数据。',
    toolTraces,
    added,
    deletedIds,
    providerLabel,
  };
}

export async function runAiBookkeepingTurn(
  store: LedgerServerStore,
  workspaceId: string,
  userMessage: string,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
  todayDate: string = getTodayDateString(),
  image?: AiImageAttachment,
): Promise<BookkeepTurnResult> {
  const settings = store.getAiSettings(workspaceId);
  const cleanImage = validateImageAttachment(image);

  if (settings.provider === 'openai_compatible') {
    return runOpenAiCompatibleBookkeepingTurn(
      store,
      workspaceId,
      settings,
      userMessage,
      history,
      todayDate,
      cleanImage,
    );
  }

  return runGeminiBookkeepingTurn(
    store,
    workspaceId,
    settings,
    userMessage,
    history,
    todayDate,
    cleanImage,
  );
}

export async function transcribeBookkeepingAudio(
  settings: WorkspaceAiSettings,
  rawBase64: string,
  rawMimeType: string,
): Promise<{ text: string; providerLabel: string }> {
  const mimeType = rawMimeType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIME_TYPES.has(mimeType)) {
    throw new Error('不支持的音频格式，请使用 WebM、WAV、MP3、M4A 或 OGG 音频。');
  }

  const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '').trim();
  const audioBuffer = Buffer.from(cleanBase64, 'base64');
  if (audioBuffer.length === 0 || audioBuffer.length > MAX_AUDIO_BYTES) {
    throw new Error('音频体积超过 10 MB 上限或录音为空，请重新录制。');
  }

  const useExternalStt =
    settings.provider === 'openai_compatible' && settings.sttStrategy === 'provider';

  if (useExternalStt) {
    const allowLocal = process.env.ALLOW_LOCAL_AI_ENDPOINT === 'true';
    const urlCheck = validateExternalAiBaseUrl(process.env.OPENAI_COMPAT_BASE_URL, allowLocal);
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error);
    }
    const apiKey = (process.env.OPENAI_COMPAT_API_KEY ?? '').trim();
    const isLocal = urlCheck.host.startsWith('localhost') || urlCheck.host.startsWith('127.0.0.1');
    if (!apiKey && !isLocal) {
      throw new Error('服务端未配置 OPENAI_COMPAT_API_KEY，无法调用外部语音转写接口。');
    }

    const ext = mimeType.includes('wav')
      ? 'wav'
      : mimeType.includes('mpeg') || mimeType.includes('mp3')
        ? 'mp3'
        : mimeType.includes('mp4') || mimeType.includes('m4a')
          ? 'm4a'
          : mimeType.includes('ogg')
            ? 'ogg'
            : 'webm';

    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: mimeType }), `voice.${ext}`);
    form.append('model', settings.openaiSttModel);
    form.append('language', 'zh');

    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(`${urlCheck.normalizedUrl}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
    });
    const data = (await res.json().catch(() => ({}))) as {
      text?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      throw new Error(
        `外部语音接口返回错误：${data.error?.message || `HTTP ${res.status}`}`,
      );
    }
    const text = (data.text ?? '').trim();
    if (!text) {
      throw new Error('未识别到有效语音内容，请靠近麦克风重试。');
    }
    return {
      text,
      providerLabel: `外部语音 · ${settings.openaiSttModel}`,
    };
  }

  // Built-in Gemini Audio Transcription
  const ai = getGeminiClient();
  const { response, usedModel } = await generateContentWithRetry(
    ai,
    BUILTIN_STT_MODEL,
    BUILTIN_STT_FALLBACK_MODELS,
    (model) => ({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: cleanBase64,
            },
          },
          {
            text: '请准确转写这段中文或中英混合的记账语音，完整保留金额数字、商户名称、支付方式和日期，只输出转写文本本身，不要添加前缀或解释。',
          },
        ],
      },
    }),
  );

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('未识别到清晰语音内容，请重新录制。');
  }

  return {
    text,
    providerLabel: `内置语音 · ${usedModel}`,
  };
}

export async function testAiConnectivity(settings: WorkspaceAiSettings): Promise<{
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  message: string;
}> {
  const start = Date.now();
  if (settings.provider === 'openai_compatible') {
    const allowLocal = process.env.ALLOW_LOCAL_AI_ENDPOINT === 'true';
    const urlCheck = validateExternalAiBaseUrl(process.env.OPENAI_COMPAT_BASE_URL, allowLocal);
    if (!urlCheck.ok) {
      return {
        ok: false,
        provider: 'openai_compatible',
        model: settings.openaiChatModel,
        latencyMs: Date.now() - start,
        message: urlCheck.error,
      };
    }

    const apiKey = (process.env.OPENAI_COMPAT_API_KEY ?? '').trim();
    const isLocal = urlCheck.host.startsWith('localhost') || urlCheck.host.startsWith('127.0.0.1');
    if (!apiKey && !isLocal) {
      return {
        ok: false,
        provider: 'openai_compatible',
        model: settings.openaiChatModel,
        latencyMs: Date.now() - start,
        message: '服务端未配置 OPENAI_COMPAT_API_KEY 环境变量。',
      };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(`${urlCheck.normalizedUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.openaiChatModel,
        messages: [{ role: 'user', content: '请只回复 OK' }],
        max_tokens: 8,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as OpenAiChatResponse;
    if (!res.ok) {
      return {
        ok: false,
        provider: 'openai_compatible',
        model: settings.openaiChatModel,
        latencyMs: Date.now() - start,
        message: data.error?.message || `接口返回 HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      provider: 'openai_compatible',
      model: settings.openaiChatModel,
      latencyMs: Date.now() - start,
      message: `已成功连接外部接口（${urlCheck.host} · ${settings.openaiChatModel}）。`,
    };
  }

  const ai = getGeminiClient();
  const { response, usedModel } = await generateContentWithRetry(
    ai,
    BUILTIN_CHAT_MODEL,
    BUILTIN_CHAT_FALLBACK_MODELS,
    (model) => ({
      model,
      contents: '请只回复 OK',
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    }),
  );
  return {
    ok: Boolean(response.text !== undefined),
    provider: 'gemini',
    model: usedModel,
    latencyMs: Date.now() - start,
    message: `内置多模态通道连接正常（对话模型：${usedModel}，语音模型：${BUILTIN_STT_MODEL}）。`,
  };
}

export interface ImportCategorizeRequestItem {
  id: string;
  platform: 'wechat' | 'alipay';
  type: 'expense' | 'income';
  amount: number;
  merchant: string;
  note: string;
  originalCategory: string;
}

export interface ImportCategorizeResult {
  results: { id: string; category: string }[];
  providerLabel: string;
}

const EXPENSE_CAT_SET: ReadonlySet<string> = new Set(EXPENSE_CATEGORIES);
const INCOME_CAT_SET: ReadonlySet<string> = new Set(INCOME_CATEGORIES);

function parseCategorizationJson(
  rawText: string,
  items: ImportCategorizeRequestItem[],
): { id: string; category: string }[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const startIdx = cleaned.indexOf('[');
  const endIdx = cleaned.lastIndexOf(']');
  const slice = startIdx !== -1 && endIdx > startIdx ? cleaned.slice(startIdx, endIdx + 1) : cleaned;

  let parsed: unknown;
  try {
    parsed = JSON.parse(slice);
  } catch {
    return [];
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? ((parsed as { items: unknown[] }).items)
      : [];

  const itemById = new Map(items.map((it) => [it.id, it]));
  const validated: { id: string; category: string }[] = [];
  const seen = new Set<string>();

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as { id?: unknown; category?: unknown };
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const category = typeof rec.category === 'string' ? rec.category.trim() : '';
    if (!id || !category || seen.has(id)) continue;
    const sourceItem = itemById.get(id);
    if (!sourceItem) continue;
    const allowed = sourceItem.type === 'income' ? INCOME_CAT_SET : EXPENSE_CAT_SET;
    if (!allowed.has(category)) continue;
    seen.add(id);
    validated.push({ id, category });
  }

  return validated;
}

export async function categorizeImportedTransactions(
  settings: WorkspaceAiSettings,
  items: ImportCategorizeRequestItem[],
): Promise<ImportCategorizeResult> {
  if (items.length === 0) {
    return { results: [], providerLabel: '无需分类' };
  }

  const compactItems = items.slice(0, 40).map((it) => ({
    id: it.id,
    type: it.type,
    platform: it.platform,
    amount: it.amount,
    merchant: it.merchant.slice(0, 80),
    note: it.note.replace(/\[单号:[^\]]+\]/g, '').trim().slice(0, 120),
    originalCategory: it.originalCategory.slice(0, 32),
  }));

  const prompt = [
    '你是个人记账分类专家。请根据每条脱敏账单的商户、商品备注和原平台分类，将其精准归入以下标准分类之一：',
    `- 支出 (type="expense") 仅允许从以下列表中选择：[${EXPENSE_CATEGORIES.join('、')}]`,
    `- 收入 (type="income") 仅允许从以下列表中选择：[${INCOME_CATEGORIES.join('、')}]`,
    settings.customInstruction.trim()
      ? `- 用户自定义规则：${settings.customInstruction.trim()}`
      : '',
    '请严格只输出 JSON 数组，不要输出任何额外解释或 Markdown 标记，格式如下：',
    '[{"id":"行ID","category":"标准分类名"}]',
    '',
    '待分类账单列表：',
    JSON.stringify(compactItems),
  ]
    .filter(Boolean)
    .join('\n');

  if (settings.provider === 'openai_compatible') {
    const allowLocal = process.env.ALLOW_LOCAL_AI_ENDPOINT === 'true';
    const urlCheck = validateExternalAiBaseUrl(process.env.OPENAI_COMPAT_BASE_URL, allowLocal);
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error);
    }
    const apiKey = (process.env.OPENAI_COMPAT_API_KEY ?? '').trim();
    const isLocal = urlCheck.host.startsWith('localhost') || urlCheck.host.startsWith('127.0.0.1');
    if (!apiKey && !isLocal) {
      throw new Error('服务端未配置 OPENAI_COMPAT_API_KEY 环境变量。');
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(`${urlCheck.normalizedUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.openaiChatModel,
        messages: [
          { role: 'system', content: '你只输出严格的 JSON 数组，不包含任何多余文本。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.1,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as OpenAiChatResponse;
    if (!res.ok) {
      throw new Error(
        `外部模型接口返回错误（${settings.openaiChatModel}）：${data.error?.message || `HTTP ${res.status}`}`,
      );
    }
    const text = data.choices?.[0]?.message?.content ?? '[]';
    return {
      results: parseCategorizationJson(text, compactItems),
      providerLabel: `外部接口 · ${settings.openaiChatModel}`,
    };
  }

  const ai = getGeminiClient();
  const { response, usedModel } = await generateContentWithRetry(
    ai,
    BUILTIN_CHAT_MODEL,
    BUILTIN_CHAT_FALLBACK_MODELS,
    (model) => ({
      model,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
      },
    }),
  );

  return {
    results: parseCategorizationJson(response.text ?? '[]', compactItems),
    providerLabel: `内置多模态 · ${usedModel}`,
  };
}
