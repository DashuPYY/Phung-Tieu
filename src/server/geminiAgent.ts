import {
  Content,
  FunctionDeclaration,
  GoogleGenAI,
  Part,
  Type,
} from '@google/genai';
import { getTodayDateString } from '../shared/ledgerLogic';
import {
  AiToolTrace,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_METHODS,
  Transaction,
} from '../shared/types';
import { LedgerServerStore } from './store';

let cachedAi: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('服务端未配置 GEMINI_API_KEY，请在 Settings > Secrets 中配置后再使用 AI 记账功能。');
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

const BOOKKEEPING_TOOLS: FunctionDeclaration[] = [
  {
    name: 'record_transaction',
    description:
      '记录一笔支出或收入账单到数据库。若用户输入包含多笔消费或收入，请分别多次调用此函数。',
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
          description: `支付方式，例如 ${PAYMENT_METHODS.join('、')}。未提及时默认微信支付。`,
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

export interface BookkeepTurnResult {
  reply: string;
  toolTraces: AiToolTrace[];
  added: Transaction[];
  deletedIds: string[];
}

export async function runAiBookkeepingTurn(
  store: LedgerServerStore,
  workspaceId: string,
  userMessage: string,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
  todayDate: string = getTodayDateString(),
): Promise<BookkeepTurnResult> {
  const ai = getGeminiClient();

  const systemInstruction = [
    '你是「简账 LedgerMCP」的专业智能记账助手。',
    `当前日期是 ${todayDate}（格式 YYYY-MM-DD）。`,
    '你的核心职责是通过函数调用（tools）帮用户准确记录账单、查询账单、分析月度收支或删除误记账单。',
    '规则：',
    '1. 如果用户描述了消费或收入（即使一句中包含多笔），必须调用 record_transaction 逐笔入账，切勿只口头答应而不调用工具。',
    `2. 支出分类优先从 [${EXPENSE_CATEGORIES.join('、')}] 中选择；收入分类优先从 [${INCOME_CATEGORIES.join('、')}] 中选择。`,
    '3. 当用户说「昨天」「前天」「上周五」等相对日期时，基于当前日期准确推算为 YYYY-MM-DD。',
    '4. 回复简洁专业、清晰列出每笔入账金额、分类、支付方式和日期，不要输出冗余套话。',
  ].join('\n');

  const contents: Content[] = [];
  for (const item of history.slice(-8)) {
    contents.push({
      role: item.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: item.content }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: userMessage }],
  });

  const toolTraces: AiToolTrace[] = [];
  const added: Transaction[] = [];
  const deletedIds: string[] = [];

  for (let step = 0; step < 5; step += 1) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: BOOKKEEPING_TOOLS }],
      },
    });

    const modelContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      return {
        reply: (response.text ?? '已完成处理。').trim(),
        toolTraces,
        added,
        deletedIds,
      };
    }

    if (modelContent) {
      contents.push(modelContent);
    }

    const responseParts: Part[] = [];

    for (const call of functionCalls) {
      const args = (call.args ?? {}) as Record<string, unknown>;
      let toolResult: Record<string, unknown> = {};

      if (call.name === 'record_transaction') {
        const outcome = store.recordTransaction(
          workspaceId,
          {
            type: args.type as 'expense' | 'income',
            amount: Number(args.amount),
            currency: (args.currency as 'CNY' | 'USD' | 'EUR' | 'JPY' | 'HKD') || 'CNY',
            category: String(args.category ?? ''),
            merchant: args.merchant ? String(args.merchant) : '',
            note: args.note ? String(args.note) : '',
            paymentMethod: args.paymentMethod ? String(args.paymentMethod) : '微信支付',
            occurredOn: args.occurredOn ? String(args.occurredOn) : todayDate,
            source: 'ai',
          },
          false, // Frontend receives `added` directly in HTTP response
        );

        if (outcome.ok) {
          added.push(outcome.transaction);
          toolResult = { ok: true, transaction: outcome.transaction };
        } else {
          toolResult = { ok: false, errors: outcome.errors };
        }
      } else if (call.name === 'list_transactions') {
        const txs = store.listTransactions(workspaceId, {
          month: typeof args.month === 'string' ? args.month : 'all',
          type:
            args.type === 'expense' || args.type === 'income' ? args.type : 'all',
          category: typeof args.category === 'string' ? args.category : 'all',
          search: typeof args.search === 'string' ? args.search : '',
          limit: typeof args.limit === 'number' ? args.limit : 20,
        });
        toolResult = { count: txs.length, transactions: txs };
      } else if (call.name === 'get_financial_summary') {
        toolResult = store.getSummary(
          workspaceId,
          typeof args.month === 'string' ? args.month : undefined,
        );
      } else if (call.name === 'delete_transaction') {
        const txId = typeof args.id === 'string' ? args.id.trim() : '';
        const outcome = store.deleteTransaction(workspaceId, txId, false);
        if (outcome.ok) {
          deletedIds.push(outcome.deletedId);
          toolResult = { ok: true, deletedId: outcome.deletedId };
        } else {
          toolResult = { ok: false, error: outcome.error };
        }
      } else {
        toolResult = { ok: false, error: `未知工具：${call.name}` };
      }

      toolTraces.push({
        toolName: call.name ?? 'unknown',
        args,
        result: toolResult,
      });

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
  };
}
