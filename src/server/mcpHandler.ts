import {
  ALL_CATEGORIES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_METHODS,
} from '../shared/types';
import { LedgerServerStore } from './store';

export interface McpJsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

export const MCP_TOOLS = [
  {
    name: 'record_transaction',
    description:
      '记录一笔新的支出或收入账单。当用户说花了多少钱、买了什么或收到一笔收入时调用此工具。',
    inputSchema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['expense', 'income'],
          description: '账单类型：expense 表示支出，income 表示收入。',
        },
        amount: {
          type: 'number',
          description: '金额，必须为正数，例如 48.5。',
        },
        currency: {
          type: 'string',
          enum: ['CNY', 'USD', 'EUR', 'JPY', 'HKD'],
          default: 'CNY',
          description: '币种，默认 CNY。',
        },
        category: {
          type: 'string',
          description: `分类名称，常用支出分类：${EXPENSE_CATEGORIES.join('、')}；收入分类：${INCOME_CATEGORIES.join('、')}。`,
        },
        merchant: {
          type: 'string',
          description: '商户或交易对手方，例如 星巴克、盒马鲜生、滴滴出行。',
        },
        note: {
          type: 'string',
          description: '账单备注说明。',
        },
        paymentMethod: {
          type: 'string',
          description: `支付方式，例如 ${PAYMENT_METHODS.join('、')}。默认微信支付。`,
        },
        occurredOn: {
          type: 'string',
          description: '消费或入账日期，格式 YYYY-MM-DD。不传则默认为当天。',
        },
      },
      required: ['type', 'amount', 'category'],
    },
  },
  {
    name: 'list_transactions',
    description:
      '查询账单明细列表，支持按月份 (YYYY-MM)、类型、分类、来源或关键词筛选。',
    inputSchema: {
      type: 'object',
      properties: {
        month: {
          type: 'string',
          description: '月份过滤，如 2026-11，或传入 all 查看全部月份。',
        },
        type: {
          type: 'string',
          enum: ['all', 'expense', 'income'],
          description: '按支出或收入过滤。',
        },
        category: {
          type: 'string',
          description: '按分类过滤，如 餐饮美食。',
        },
        search: {
          type: 'string',
          description: '关键词模糊搜索（匹配商户、备注、分类、支付方式）。',
        },
        limit: {
          type: 'number',
          description: '返回最大条数，默认 20，最大 100。',
        },
      },
    },
  },
  {
    name: 'get_financial_summary',
    description:
      '获取指定月份（或全部时间）的收支汇总统计，包括总支出、总收入、净结余、储蓄率及分类支出排行。',
    inputSchema: {
      type: 'object',
      properties: {
        month: {
          type: 'string',
          description: '目标月份，格式 YYYY-MM，或 all 表示全部时间。默认当前月份。',
        },
      },
    },
  },
  {
    name: 'update_transaction',
    description: '根据账单 ID 修改已有账单的金额、分类、商户、备注或日期。',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '需要修改的账单 ID。',
        },
        type: { type: 'string', enum: ['expense', 'income'] },
        amount: { type: 'number' },
        category: { type: 'string' },
        merchant: { type: 'string' },
        note: { type: 'string' },
        paymentMethod: { type: 'string' },
        occurredOn: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_transaction',
    description: '根据账单 ID 删除指定账单记录。',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '需要删除的账单 ID。',
        },
      },
      required: ['id'],
    },
  },
] as const;

export const MCP_RESOURCES = [
  {
    uri: 'ledger://summary/current',
    name: 'Current Month Financial Summary',
    description: '当前月份的实时收支统计摘要 JSON。',
    mimeType: 'application/json',
  },
  {
    uri: 'ledger://categories',
    name: 'Supported Ledger Categories',
    description: '记账本支持的标准支出、收入分类与支付方式目录。',
    mimeType: 'application/json',
  },
] as const;

export function handleMcpPayload(
  store: LedgerServerStore,
  workspaceId: string,
  body: unknown,
): McpJsonRpcResponse | McpJsonRpcResponse[] | null {
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request: empty JSON-RPC batch' },
      };
    }
    const responses: McpJsonRpcResponse[] = [];
    for (const item of body) {
      const res = handleMcpRequest(store, workspaceId, item);
      if (res !== null) {
        responses.push(res);
      }
    }
    return responses.length > 0 ? responses : null;
  }
  return handleMcpRequest(store, workspaceId, body);
}

export function handleMcpRequest(
  store: LedgerServerStore,
  workspaceId: string,
  body: unknown,
): McpJsonRpcResponse | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid JSON-RPC request body' },
    };
  }

  const req = body as Partial<McpJsonRpcRequest>;
  const hasId = req.id !== undefined && req.id !== null;
  const id = req.id !== undefined ? req.id : null;

  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid Request: expected jsonrpc 2.0 and method' },
    };
  }

  // JSON-RPC notifications (notifications/* or messages without an id) do not expect a response body
  if (req.method.startsWith('notifications/') || (!hasId && req.method === 'initialized')) {
    return null;
  }

  switch (req.method) {
    case 'initialize': {
      const requestedVersion =
        typeof req.params?.protocolVersion === 'string'
          ? req.params.protocolVersion
          : '';
      const negotiatedVersion = (
        SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]
      ).includes(requestedVersion)
        ? requestedVersion
        : MCP_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiatedVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: 'ledger-mcp-server',
            version: '1.1.0',
          },
          instructions:
            '简账 LedgerMCP 服务器：可通过 record_transaction、list_transactions、get_financial_summary、update_transaction、delete_transaction 工具直接记录与查询个人账单。',
        },
      };
    }

    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };

    case 'logging/setLevel':
      return { jsonrpc: '2.0', id, result: {} };

    case 'prompts/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          prompts: [],
        },
      };

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };

    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: MCP_RESOURCES,
        },
      };

    case 'resources/templates/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resourceTemplates: [],
        },
      };

    case 'resources/read': {
      const uri = typeof req.params?.uri === 'string' ? req.params.uri : '';
      if (uri === 'ledger://summary/current') {
        const data = store.getSummary(workspaceId);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(data, null, 2),
              },
            ],
          },
        };
      }
      if (uri === 'ledger://categories') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(
                  {
                    expense: EXPENSE_CATEGORIES,
                    income: INCOME_CATEGORIES,
                    all: ALL_CATEGORIES,
                    paymentMethods: PAYMENT_METHODS,
                  },
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown resource URI: ${uri}` },
      };
    }

    case 'tools/call': {
      const params = req.params as
        | { name?: string; arguments?: Record<string, unknown> }
        | undefined;
      const toolName = params?.name;
      const args = (params?.arguments ?? {}) as Record<string, unknown>;

      if (!toolName || typeof toolName !== 'string') {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing required parameter: name' },
        };
      }

      if (toolName === 'record_transaction') {
        const outcome = store.recordTransaction(workspaceId, {
          type: args.type as 'expense' | 'income',
          amount: Number(args.amount),
          currency: (args.currency as 'CNY' | 'USD' | 'EUR' | 'JPY' | 'HKD') || 'CNY',
          category: String(args.category ?? ''),
          merchant: args.merchant ? String(args.merchant) : '',
          note: args.note ? String(args.note) : '',
          paymentMethod: args.paymentMethod ? String(args.paymentMethod) : '微信支付',
          occurredOn: args.occurredOn ? String(args.occurredOn) : undefined,
          source: 'mcp',
        });

        if (!outcome.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: `记账参数校验失败：${outcome.errors.join('；')}`,
                },
              ],
            },
          };
        }

        const tx = outcome.transaction;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `已通过 MCP 记录${tx.type === 'expense' ? '支出' : '收入'} ${tx.currency} ${tx.amount.toFixed(2)}（分类：${tx.category}${tx.merchant ? `，商户：${tx.merchant}` : ''}，日期：${tx.occurredOn}，ID：${tx.id}）。`,
              },
            ],
            structuredContent: { transaction: tx },
          },
        };
      }

      if (toolName === 'list_transactions') {
        const txs = store.listTransactions(workspaceId, {
          month: typeof args.month === 'string' ? args.month : 'all',
          type:
            args.type === 'expense' || args.type === 'income' ? args.type : 'all',
          category: typeof args.category === 'string' ? args.category : 'all',
          search: typeof args.search === 'string' ? args.search : '',
          limit: typeof args.limit === 'number' ? args.limit : 20,
        });

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ count: txs.length, transactions: txs }, null, 2),
              },
            ],
            structuredContent: { count: txs.length, transactions: txs },
          },
        };
      }

      if (toolName === 'get_financial_summary') {
        const data = store.getSummary(
          workspaceId,
          typeof args.month === 'string' ? args.month : undefined,
        );
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(data, null, 2),
              },
            ],
            structuredContent: data,
          },
        };
      }

      if (toolName === 'update_transaction') {
        const txId = typeof args.id === 'string' ? args.id.trim() : '';
        if (!txId) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: '缺少必填参数 id' }],
            },
          };
        }
        const outcome = store.updateTransaction(workspaceId, txId, {
          type: args.type as 'expense' | 'income' | undefined,
          amount: args.amount !== undefined ? Number(args.amount) : undefined,
          category: args.category !== undefined ? String(args.category) : undefined,
          merchant: args.merchant !== undefined ? String(args.merchant) : undefined,
          note: args.note !== undefined ? String(args.note) : undefined,
          paymentMethod:
            args.paymentMethod !== undefined ? String(args.paymentMethod) : undefined,
          occurredOn: args.occurredOn !== undefined ? String(args.occurredOn) : undefined,
        });
        if (!outcome.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: outcome.errors.join('；') }],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `已更新账单 ${outcome.transaction.id}。`,
              },
            ],
            structuredContent: { transaction: outcome.transaction },
          },
        };
      }

      if (toolName === 'delete_transaction') {
        const txId = typeof args.id === 'string' ? args.id.trim() : '';
        if (!txId) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: '缺少必填参数 id' }],
            },
          };
        }
        const outcome = store.deleteTransaction(workspaceId, txId);
        if (!outcome.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: outcome.error }],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `已删除账单 ${outcome.deletedId}。`,
              },
            ],
            structuredContent: { deletedId: outcome.deletedId },
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` },
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      };
  }
}
