import {
  AiProviderType,
  AiSttStrategy,
  AiThinkingPreset,
  PAYMENT_METHODS,
  WorkspaceAiSettings,
} from './types';

export interface OpenAiCompatiblePreset {
  id: string;
  name: string;
  description: string;
  exampleBaseUrl: string;
  chatModel: string;
  visionModel: string;
  sttModel: string;
}

export const OPENAI_COMPAT_PRESETS: OpenAiCompatiblePreset[] = [
  {
    id: 'openai',
    name: 'OpenAI 兼容标准',
    description: '适用于 OpenAI 官方或标准兼容网关，文本、图片与 Whisper 语音均完整支持。',
    exampleBaseUrl: 'https://api.openai.com/v1',
    chatModel: 'gpt-4o-mini',
    visionModel: 'gpt-4o-mini',
    sttModel: 'whisper-1',
  },
  {
    id: 'qwen',
    name: '通义千问 DashScope',
    description: '阿里云百炼 OpenAI 兼容模式，推荐使用 qwen-plus 记账与 qwen-vl-max 识图。',
    exampleBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    chatModel: 'qwen-plus',
    visionModel: 'qwen-vl-max',
    sttModel: 'whisper-1',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek 深度求索',
    description: '高性价比中文文本记账；图片与语音可搭配内置多模态或兼容视觉模型。',
    exampleBaseUrl: 'https://api.deepseek.com/v1',
    chatModel: 'deepseek-chat',
    visionModel: 'deepseek-chat',
    sttModel: 'whisper-1',
  },
  {
    id: 'zhipu',
    name: '智谱清言 GLM',
    description: '支持 glm-4-flash 快速文本记账与 glm-4v-flash 小票图片识别。',
    exampleBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    chatModel: 'glm-4-flash',
    visionModel: 'glm-4v-flash',
    sttModel: 'whisper-1',
  },
  {
    id: 'ollama',
    name: '本地 Ollama（私有部署）',
    description: '需在服务端 .env 设置 ALLOW_LOCAL_AI_ENDPOINT=true 与本地 Ollama 地址。',
    exampleBaseUrl: 'http://localhost:11434/v1',
    chatModel: 'qwen2.5:7b',
    visionModel: 'qwen2.5vl:7b',
    sttModel: 'whisper-1',
  },
];

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
]);

export const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
const MODEL_NAME_RE = /^[a-zA-Z0-9._:/-]{1,80}$/;

export function createDefaultAiSettings(overrides?: {
  openaiChatModel?: string | null;
  openaiVisionModel?: string | null;
  openaiSttModel?: string | null;
}): WorkspaceAiSettings {
  return {
    provider: 'gemini',
    geminiThinkingLevel: 'MEDIUM',
    openaiPreset: 'openai',
    openaiChatModel: overrides?.openaiChatModel?.trim() || 'gpt-4o-mini',
    openaiVisionModel: overrides?.openaiVisionModel?.trim() || 'gpt-4o-mini',
    openaiSttModel: overrides?.openaiSttModel?.trim() || 'whisper-1',
    sttStrategy: 'gemini_builtin',
    defaultPaymentMethod: PAYMENT_METHODS[0],
    customInstruction: '',
    updatedAt: new Date().toISOString(),
  };
}

export function validateAiSettingsPatch(
  raw: unknown,
  current: WorkspaceAiSettings,
): { ok: boolean; settings?: WorkspaceAiSettings; errors: string[] } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['无效的配置请求体。'] };
  }
  const body = raw as Record<string, unknown>;
  const errors: string[] = [];

  const provider: AiProviderType =
    body.provider === 'gemini' || body.provider === 'openai_compatible'
      ? body.provider
      : current.provider;

  const geminiThinkingLevel: AiThinkingPreset =
    body.geminiThinkingLevel === 'LOW' ||
    body.geminiThinkingLevel === 'MEDIUM' ||
    body.geminiThinkingLevel === 'HIGH'
      ? body.geminiThinkingLevel
      : current.geminiThinkingLevel;

  const sttStrategy: AiSttStrategy =
    body.sttStrategy === 'gemini_builtin' || body.sttStrategy === 'provider'
      ? body.sttStrategy
      : current.sttStrategy;

  const openaiPreset =
    typeof body.openaiPreset === 'string' && body.openaiPreset.trim().length > 0
      ? body.openaiPreset.trim().slice(0, 32)
      : current.openaiPreset;

  const openaiChatModel =
    typeof body.openaiChatModel === 'string'
      ? body.openaiChatModel.trim()
      : current.openaiChatModel;
  if (!MODEL_NAME_RE.test(openaiChatModel)) {
    errors.push('外部语言模型名称格式无效（仅支持字母、数字及 . _ : / -，最多 80 字符）。');
  }

  const openaiVisionModel =
    typeof body.openaiVisionModel === 'string'
      ? body.openaiVisionModel.trim()
      : current.openaiVisionModel;
  if (!MODEL_NAME_RE.test(openaiVisionModel)) {
    errors.push('外部图片模型名称格式无效（仅支持字母、数字及 . _ : / -，最多 80 字符）。');
  }

  const openaiSttModel =
    typeof body.openaiSttModel === 'string'
      ? body.openaiSttModel.trim()
      : current.openaiSttModel;
  if (!MODEL_NAME_RE.test(openaiSttModel)) {
    errors.push('外部语音模型名称格式无效（仅支持字母、数字及 . _ : / -，最多 80 字符）。');
  }

  const defaultPaymentMethod =
    typeof body.defaultPaymentMethod === 'string' && body.defaultPaymentMethod.trim().length > 0
      ? body.defaultPaymentMethod.trim().slice(0, 32)
      : current.defaultPaymentMethod;

  const customInstruction =
    typeof body.customInstruction === 'string'
      ? body.customInstruction.trim().slice(0, 600)
      : current.customInstruction;

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    settings: {
      provider,
      geminiThinkingLevel,
      openaiPreset,
      openaiChatModel,
      openaiVisionModel,
      openaiSttModel,
      sttStrategy,
      defaultPaymentMethod,
      customInstruction,
      updatedAt: new Date().toISOString(),
    },
  };
}

/**
 * Validates an external OpenAI-compatible Base URL against SSRF risks.
 * - Requires https: for remote endpoints.
 * - Allows http://localhost or http://127.0.0.1 ONLY when allowLocalEndpoint is explicitly true.
 * - Blocks private RFC1918 networks, link-local metadata IPs (169.254.x.x), and 0.0.0.0.
 */
export function validateExternalAiBaseUrl(
  rawUrl: string | undefined,
  allowLocalEndpoint: boolean,
): { ok: true; normalizedUrl: string; host: string } | { ok: false; error: string } {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: '服务端尚未配置 OPENAI_COMPAT_BASE_URL 环境变量。' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'OPENAI_COMPAT_BASE_URL 不是有效的 URL 格式。' };
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLoopback =
    hostname === 'localhost' || hostname === '127.0.0.1' || hostname.startsWith('127.');
  const isAllowedLocal =
    allowLocalEndpoint && (hostname === 'localhost' || hostname === '127.0.0.1');

  if (isLoopback && !isAllowedLocal) {
    return {
      ok: false,
      error: '访问本地模型接口需在服务端显式设置 ALLOW_LOCAL_AI_ENDPOINT=true。',
    };
  }

  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isAllowedLocal)) {
    return {
      ok: false,
      error: '外部 AI 接口地址必须使用 HTTPS 协议。',
    };
  }

  if (
    hostname === '0.0.0.0' ||
    hostname === '::1' ||
    hostname === '[::1]' ||
    hostname.startsWith('[fc') ||
    hostname.startsWith('[fd') ||
    hostname.startsWith('[fe80:') ||
    hostname.startsWith('[::ffff:') ||
    hostname.startsWith('169.254.') ||
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname) ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local')
  ) {
    return { ok: false, error: '出于安全限制，不允许将外部 AI 接口指向内网或元数据 IP 地址。' };
  }

  const normalizedUrl = parsed.toString().replace(/\/+$/, '');
  return { ok: true, normalizedUrl, host: parsed.host };
}
