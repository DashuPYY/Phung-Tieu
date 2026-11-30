import readline from 'node:readline';
import { handleMcpPayload } from './src/server/mcpHandler';
import { LedgerServerStore } from './src/server/store';

/**
 * 简账 LedgerMCP 独立本地 Stdio MCP 服务入口。
 *
 * 两种使用模式：
 * 1. 本地直连模式（默认）：直接读写项目目录下的 .ledger-server-state.json，无需先启动 HTTP 服务。
 * 2. 远程 HTTP 代理模式：设置环境变量 LEDGER_MCP_URL 与 LEDGER_API_KEY 后，自动把 Stdio JSON-RPC 转发至远端 /mcp 服务。
 */

const remoteUrl = process.env.LEDGER_MCP_URL?.trim();
const remoteApiKey = process.env.LEDGER_API_KEY?.trim();
const workspaceId = process.env.LEDGER_WORKSPACE_ID?.trim() || 'local_default';

const localStore = remoteUrl ? null : new LedgerServerStore({ persistToDisk: true });
if (localStore) {
  localStore.ensureWorkspace(workspaceId, false);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

function writeMessage(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function handleLine(line: string): Promise<void> {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeMessage({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON' },
    });
    return;
  }

  if (remoteUrl) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      };
      if (remoteApiKey) {
        headers.Authorization = `Bearer ${remoteApiKey}`;
      }
      const res = await fetch(remoteUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(parsed),
      });
      if (res.status === 202 || res.status === 204) {
        return;
      }
      const text = await res.text();
      if (!res.ok) {
        const reqId =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'id' in parsed
            ? (parsed as { id?: string | number | null }).id ?? null
            : null;
        writeMessage({
          jsonrpc: '2.0',
          id: reqId,
          error: {
            code: -32000,
            message: `Remote MCP HTTP ${res.status}: ${text.slice(0, 300)}`,
          },
        });
        return;
      }
      if (text.trim()) {
        process.stdout.write(`${text.trim()}\n`);
      }
    } catch (err) {
      const reqId =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'id' in parsed
          ? (parsed as { id?: string | number | null }).id ?? null
          : null;
      writeMessage({
        jsonrpc: '2.0',
        id: reqId,
        error: {
          code: -32000,
          message: err instanceof Error ? err.message : 'Failed to reach remote MCP server',
        },
      });
    }
    return;
  }

  const response = handleMcpPayload(localStore!, workspaceId, parsed);
  if (response !== null) {
    writeMessage(response);
  }
}

rl.on('line', (line) => {
  void handleLine(line);
});
