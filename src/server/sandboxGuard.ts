export interface SandboxGuardOptions {
  maxSessionsPerIpPerHour?: number;
  maxAiCallsPerSession?: number;
  maxAiCallsPerIpPerHour?: number;
  windowMs?: number;
}

export type SandboxCheckResult =
  | { ok: true }
  | { ok: false; status: 403 | 429; message: string; retryAfterSec?: number };

const DEFAULT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_MAX_SESSIONS_PER_IP = 10;
const DEFAULT_MAX_AI_CALLS_PER_SESSION = 6;
const DEFAULT_MAX_AI_CALLS_PER_IP = 12;

export class SandboxGuard {
  private readonly windowMs: number;
  private readonly maxSessionsPerIp: number;
  private readonly maxAiCallsPerSession: number;
  private readonly maxAiCallsPerIp: number;

  private sessionCreationsByIp = new Map<string, number[]>();
  private aiCallsByWorkspace = new Map<string, number>();
  private aiCallsByIp = new Map<string, number[]>();

  constructor(options?: SandboxGuardOptions) {
    this.windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS;
    this.maxSessionsPerIp = options?.maxSessionsPerIpPerHour ?? DEFAULT_MAX_SESSIONS_PER_IP;
    this.maxAiCallsPerSession = options?.maxAiCallsPerSession ?? DEFAULT_MAX_AI_CALLS_PER_SESSION;
    this.maxAiCallsPerIp = options?.maxAiCallsPerIpPerHour ?? DEFAULT_MAX_AI_CALLS_PER_IP;
  }

  private pruneTimestamps(list: number[], now: number): number[] {
    const cutoff = now - this.windowMs;
    return list.filter((ts) => ts > cutoff);
  }

  private normalizeIp(rawIp: string | undefined): string {
    const trimmed = (rawIp ?? '').trim();
    return trimmed || 'unknown';
  }

  checkSessionCreation(rawIp: string | undefined, now: number = Date.now()): SandboxCheckResult {
    const ip = this.normalizeIp(rawIp);
    const recent = this.pruneTimestamps(this.sessionCreationsByIp.get(ip) ?? [], now);

    if (recent.length >= this.maxSessionsPerIp) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.sessionCreationsByIp.set(ip, recent);
      return {
        ok: false,
        status: 429,
        retryAfterSec,
        message: '体验沙盒会话创建过于频繁，请稍后再试或使用 Google 账号登录。',
      };
    }

    recent.push(now);
    this.sessionCreationsByIp.set(ip, recent);
    return { ok: true };
  }

  checkAiAccess(
    workspaceId: string,
    rawIp: string | undefined,
    options?: { disableSandboxAi?: boolean; now?: number },
  ): SandboxCheckResult {
    // Authenticated Firebase users and formal API keys bypass sandbox caps
    if (!workspaceId.startsWith('sandbox_')) {
      return { ok: true };
    }

    if (options?.disableSandboxAi) {
      return {
        ok: false,
        status: 403,
        message: '当前服务已禁用体验沙盒的 AI 调用，请先登录 Google 账号或使用正式 API Key。',
      };
    }

    const now = options?.now ?? Date.now();
    const ip = this.normalizeIp(rawIp);

    const sessionCount = this.aiCallsByWorkspace.get(workspaceId) ?? 0;
    if (sessionCount >= this.maxAiCallsPerSession) {
      return {
        ok: false,
        status: 429,
        message: `当前体验沙盒最多支持 ${this.maxAiCallsPerSession} 次 AI 试用，请点击左下角「Google 登录同步」后继续使用。`,
      };
    }

    const recentIpCalls = this.pruneTimestamps(this.aiCallsByIp.get(ip) ?? [], now);
    if (recentIpCalls.length >= this.maxAiCallsPerIp) {
      const oldest = recentIpCalls[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.aiCallsByIp.set(ip, recentIpCalls);
      return {
        ok: false,
        status: 429,
        retryAfterSec,
        message: '当前网络体验沙盒 AI 调用次数已达每小时上限，请登录 Google 账号后继续使用。',
      };
    }

    this.aiCallsByWorkspace.set(workspaceId, sessionCount + 1);
    recentIpCalls.push(now);
    this.aiCallsByIp.set(ip, recentIpCalls);
    return { ok: true };
  }
}

export const sandboxGuard = new SandboxGuard();
