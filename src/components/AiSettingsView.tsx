import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  Save,
  Server,
  Sparkles,
  Wifi,
} from 'lucide-react';
import { OPENAI_COMPAT_PRESETS } from '../shared/aiSettingsLogic';
import {
  AiEnvStatus,
  AiProviderType,
  AiSttStrategy,
  AiThinkingPreset,
  PAYMENT_METHODS,
  WorkspaceAiSettings,
} from '../shared/types';

interface AiSettingsViewProps {
  settings: WorkspaceAiSettings | null;
  envStatus: AiEnvStatus | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSaveSettings: (patch: Partial<WorkspaceAiSettings>) => Promise<WorkspaceAiSettings>;
  onTestConnectivity: () => Promise<{
    ok: boolean;
    provider?: string;
    model?: string;
    latencyMs?: number;
    message: string;
  }>;
}

export function AiSettingsView({
  settings,
  envStatus,
  loading,
  onRefresh,
  onSaveSettings,
  onTestConnectivity,
}: AiSettingsViewProps) {
  const [provider, setProvider] = useState<AiProviderType>('gemini');
  const [geminiThinkingLevel, setGeminiThinkingLevel] = useState<AiThinkingPreset>('MEDIUM');
  const [openaiPreset, setOpenaiPreset] = useState('openai');
  const [openaiChatModel, setOpenaiChatModel] = useState('gpt-4o-mini');
  const [openaiVisionModel, setOpenaiVisionModel] = useState('gpt-4o-mini');
  const [openaiSttModel, setOpenaiSttModel] = useState('whisper-1');
  const [sttStrategy, setSttStrategy] = useState<AiSttStrategy>('gemini_builtin');
  const [defaultPaymentMethod, setDefaultPaymentMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [customInstruction, setCustomInstruction] = useState('');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!settings) return;
    setProvider(settings.provider);
    setGeminiThinkingLevel(settings.geminiThinkingLevel);
    setOpenaiPreset(settings.openaiPreset);
    setOpenaiChatModel(settings.openaiChatModel);
    setOpenaiVisionModel(settings.openaiVisionModel);
    setOpenaiSttModel(settings.openaiSttModel);
    setSttStrategy(settings.sttStrategy);
    setDefaultPaymentMethod(settings.defaultPaymentMethod);
    setCustomInstruction(settings.customInstruction);
  }, [settings]);

  const activePresetObj =
    OPENAI_COMPAT_PRESETS.find((p) => p.id === openaiPreset) ?? OPENAI_COMPAT_PRESETS[0];

  const handleApplyPreset = (presetId: string) => {
    const found = OPENAI_COMPAT_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setOpenaiPreset(found.id);
    setOpenaiChatModel(found.chatModel);
    setOpenaiVisionModel(found.visionModel);
    setOpenaiSttModel(found.sttModel);
    setFeedback(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setTestResult(null);
    try {
      await onSaveSettings({
        provider,
        geminiThinkingLevel,
        openaiPreset,
        openaiChatModel: openaiChatModel.trim(),
        openaiVisionModel: openaiVisionModel.trim(),
        openaiSttModel: openaiSttModel.trim(),
        sttStrategy,
        defaultPaymentMethod,
        customInstruction: customInstruction.trim(),
      });
      setFeedback({ type: 'success', text: 'AI 接口与模型配置已保存并立即生效。' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : '保存配置失败，请检查模型名称格式。',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRunTest = async () => {
    setTesting(true);
    setTestResult(null);
    setFeedback(null);
    try {
      // Save current form draft first so connectivity test probes the exact active selection
      await onSaveSettings({
        provider,
        geminiThinkingLevel,
        openaiPreset,
        openaiChatModel: openaiChatModel.trim(),
        openaiVisionModel: openaiVisionModel.trim(),
        openaiSttModel: openaiSttModel.trim(),
        sttStrategy,
        defaultPaymentMethod,
        customInstruction: customInstruction.trim(),
      });
      const res = await onTestConnectivity();
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '连通性检测失败。',
      });
    } finally {
      setTesting(false);
    }
  };

  const envSnippet = [
    `OPENAI_COMPAT_BASE_URL="${activePresetObj.exampleBaseUrl}"`,
    `OPENAI_COMPAT_API_KEY="<在服务端 .env 或 Secrets 中填写>"`,
    `OPENAI_COMPAT_CHAT_MODEL="${openaiChatModel}"`,
    `OPENAI_COMPAT_VISION_MODEL="${openaiVisionModel}"`,
    `OPENAI_COMPAT_STT_MODEL="${openaiSttModel}"`,
    ...(activePresetObj.id === 'ollama' ? ['ALLOW_LOCAL_AI_ENDPOINT="true"'] : []),
  ].join('\n');

  const handleCopyEnvSnippet = async () => {
    try {
      await navigator.clipboard.writeText(envSnippet);
      setCopiedEnv(true);
      window.setTimeout(() => setCopiedEnv(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const inputClass =
    'w-full px-3.5 py-2 text-sm bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] placeholder:text-[#9A9287] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50] focus:ring-2 focus:ring-[#2F5D50]/15';

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Top 3-column Status Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="paper-sheet rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#7A7368]">
            <span>当前记账通道</span>
            <Sparkles className="w-4 h-4 text-[#2F5D50]" />
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-[#24211E]">
            {provider === 'gemini' ? '内置多模态通道' : '外部 OpenAI 兼容接口'}
          </p>
          <p className="mt-1 text-xs text-[#7A7368] font-mono truncate">
            {provider === 'gemini'
              ? `${envStatus?.builtinChatModel ?? 'gemini-4-hydrogen'} · 视觉+语言`
              : `${openaiChatModel} / ${openaiVisionModel}`}
          </p>
        </div>

        <div className="paper-sheet rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#7A7368]">
            <span>语音转写路由</span>
            <Wifi className="w-4 h-4 text-[#8C8478]" />
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-[#24211E]">
            {provider === 'openai_compatible' && sttStrategy === 'provider'
              ? '外部 Whisper 兼容接口'
              : '内置语音转写引擎'}
          </p>
          <p className="mt-1 text-xs text-[#7A7368] font-mono truncate">
            {provider === 'openai_compatible' && sttStrategy === 'provider'
              ? openaiSttModel
              : envStatus?.builtinSttModel ?? 'gemini-3.5-transcribe'}
          </p>
        </div>

        <div className="paper-sheet rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#7A7368]">
            <span>服务端环境状态</span>
            <Server className="w-4 h-4 text-[#8C8478]" />
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-[#24211E]">
            {envStatus?.geminiConfigured ? '内置通道已就绪' : '待配置服务端密钥'}
          </p>
          <p className="mt-1 text-xs text-[#7A7368] truncate">
            {envStatus?.openaiBaseUrlConfigured
              ? `外部接口：${envStatus.openaiBaseUrlHost}`
              : '外部兼容接口尚未设置环境变量'}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-xl border flex items-center justify-between gap-4 text-xs ${
            feedback.type === 'error'
              ? 'bg-[#FBF0ED] border-[#ECCAC2] text-[#9C3F2C]'
              : 'bg-[#EAF1EE] border-[#C5D7D0] text-[#244A3F]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' && <CheckCircle2 className="w-4 h-4 text-[#2F5D50] shrink-0" />}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="font-medium underline shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {testResult && (
        <div
          role={testResult.ok ? 'status' : 'alert'}
          className={`px-4 py-3 rounded-xl border flex items-center justify-between gap-4 text-xs ${
            testResult.ok
              ? 'bg-[#EAF1EE] border-[#C5D7D0] text-[#244A3F]'
              : 'bg-[#FBF0ED] border-[#ECCAC2] text-[#9C3F2C]'
          }`}
        >
          <span>
            {testResult.message}
            {typeof testResult.latencyMs === 'number' ? `（耗时 ${testResult.latencyMs} ms）` : ''}
          </span>
          <button
            type="button"
            onClick={() => setTestResult(null)}
            className="font-medium underline shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {/* Section 1: Provider Channel Selection */}
      <section className="paper-sheet rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#24211E]">
              AI 接口通道与多模态模型
            </h2>
            <p className="text-xs text-[#6B655D] mt-0.5">
              选择用于自然语言记账、小票图片识别与语音口述转写的模型通道。所有接口密钥仅托管在服务端环境变量中。
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#5C564E] hover:text-[#24211E] bg-[#EFEAE0] hover:bg-[#E5DDD0] rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新环境状态
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => setProvider('gemini')}
            className={`text-left p-4 rounded-xl border transition-colors ${
              provider === 'gemini'
                ? 'border-[#2F5D50] bg-[#EAF1EE]/60'
                : 'border-[#E5DDD0] bg-[#FFFDF9] hover:border-[#CFC4B2]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-display text-sm font-semibold text-[#24211E]">
                内置多模态通道（推荐）
              </p>
              <span
                className={`text-xs font-medium ${
                  envStatus?.geminiConfigured ? 'text-[#2F5D50]' : 'text-[#A87424]'
                }`}
              >
                {envStatus?.geminiConfigured ? '服务端已就绪' : '待配置 Secrets'}
              </span>
            </div>
            <p className="text-xs text-[#6B655D] mt-1.5 leading-relaxed">
              开箱即用，原生支持中文自然语言拆单、小票/支付截图视觉识别（gemini-4-hydrogen）与高精度语音转写（gemini-3.5-transcribe）。
            </p>
          </button>

          <button
            type="button"
            onClick={() => setProvider('openai_compatible')}
            className={`text-left p-4 rounded-xl border transition-colors ${
              provider === 'openai_compatible'
                ? 'border-[#2F5D50] bg-[#EAF1EE]/60'
                : 'border-[#E5DDD0] bg-[#FFFDF9] hover:border-[#CFC4B2]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-display text-sm font-semibold text-[#24211E]">
                外部 OpenAI 兼容接口
              </p>
              <span
                className={`text-xs font-medium ${
                  envStatus?.openaiBaseUrlConfigured ? 'text-[#2F5D50]' : 'text-[#8C8478]'
                }`}
              >
                {envStatus?.openaiBaseUrlConfigured
                  ? `已连接 ${envStatus.openaiBaseUrlHost}`
                  : '未配置 .env'}
              </span>
            </div>
            <p className="text-xs text-[#6B655D] mt-1.5 leading-relaxed">
              通过服务端环境变量接入 DeepSeek、通义千问 DashScope、智谱 GLM、OpenAI 或本地 Ollama，自由指定文本、视觉与语音模型名。
            </p>
          </button>
        </div>

        {/* Built-in Gemini Configuration */}
        {provider === 'gemini' ? (
          <div className="pt-2 border-t border-[#EAE3D7] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#24211E]">推理深度与响应速度</p>
                <p className="text-xs text-[#7A7368] mt-0.5">
                  调整内置多模态模型（gemini-4-hydrogen）在解析复杂长账单或小票时的思考深度。
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-[#EFEAE0] border border-[#E2D9C8] rounded-lg self-start sm:self-auto">
                {(
                  [
                    { id: 'LOW', label: '极速' },
                    { id: 'MEDIUM', label: '均衡（默认）' },
                    { id: 'HIGH', label: '深度分析' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setGeminiThinkingLevel(opt.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      geminiThinkingLevel === opt.id
                        ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                        : 'text-[#5C564E] hover:text-[#24211E]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="pt-3 border-t border-[#EAE3D7] space-y-5">
            {/* Presets */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#24211E]">选择服务商模型预设</p>
              <div className="flex flex-wrap gap-2">
                {OPENAI_COMPAT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyPreset(preset.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      openaiPreset === preset.id
                        ? 'bg-[#2F5D50] text-[#FFFDF9] border-[#2F5D50]'
                        : 'bg-[#F7F4EC] text-[#46413B] border-[#DDD4C4] hover:bg-[#EFEAE0]'
                    }`}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
              <p className="text-xs text-[#7A7368]">{activePresetObj.description}</p>
            </div>

            {/* Model Names */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="openai-chat-model" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                  文本语言模型（Chat / Tools）
                </label>
                <input
                  id="openai-chat-model"
                  type="text"
                  value={openaiChatModel}
                  onChange={(e) => setOpenaiChatModel(e.target.value)}
                  maxLength={80}
                  placeholder="例如：qwen-plus / deepseek-chat"
                  className={`${inputClass} font-mono text-xs`}
                />
              </div>

              <div>
                <label htmlFor="openai-vision-model" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                  图片视觉模型（小票与截图）
                </label>
                <input
                  id="openai-vision-model"
                  type="text"
                  value={openaiVisionModel}
                  onChange={(e) => setOpenaiVisionModel(e.target.value)}
                  maxLength={80}
                  placeholder="例如：qwen-vl-max / gpt-4o-mini"
                  className={`${inputClass} font-mono text-xs`}
                />
              </div>

              <div>
                <label htmlFor="openai-stt-model" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                  语音转写模型（Whisper 兼容）
                </label>
                <input
                  id="openai-stt-model"
                  type="text"
                  value={openaiSttModel}
                  onChange={(e) => setOpenaiSttModel(e.target.value)}
                  maxLength={80}
                  placeholder="例如：whisper-1"
                  className={`${inputClass} font-mono text-xs`}
                />
              </div>
            </div>

            {/* Voice STT Routing */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#24211E]">语音口述转写通道</p>
                <p className="text-xs text-[#7A7368] mt-0.5">
                  部分外部兼容接口不提供 Whisper 语音端点，此时建议复用内置语音转写后再交由外部语言模型入账。
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-[#EFEAE0] border border-[#E2D9C8] rounded-lg self-start sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setSttStrategy('gemini_builtin')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    sttStrategy === 'gemini_builtin'
                      ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                      : 'text-[#5C564E] hover:text-[#24211E]'
                  }`}
                >
                  复用内置语音转写
                </button>
                <button
                  type="button"
                  onClick={() => setSttStrategy('provider')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    sttStrategy === 'provider'
                      ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                      : 'text-[#5C564E] hover:text-[#24211E]'
                  }`}
                >
                  外部 /audio/transcriptions
                </button>
              </div>
            </div>

            {/* Server Environment Variable Guide (no API key input fields in UI) */}
            <div className="bg-[#F7F4EC] border border-[#E2D9C8] rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[#24211E]">
                    服务端环境变量配置模板（.env 或 Settings &gt; Secrets）
                  </p>
                  <p className="text-[11px] text-[#7A7368] mt-0.5">
                    当前状态：地址{' '}
                    <span className="font-mono text-[#24211E]">
                      {envStatus?.openaiBaseUrlConfigured ? envStatus.openaiBaseUrlHost : '未配置'}
                    </span>{' '}
                    · 密钥{' '}
                    <span className="font-mono text-[#24211E]">
                      {envStatus?.openaiApiKeyConfigured ? '已注入' : '未配置'}
                    </span>
                    （配置后重启服务即生效）
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyEnvSnippet}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#46413B] bg-[#FFFDF9] hover:bg-[#EFEAE0] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap"
                >
                  {copiedEnv ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#2F5D50]" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制模板</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="text-[11px] font-mono bg-[#24211E] text-[#F7F4EC] p-3 rounded-lg overflow-x-auto leading-relaxed">
                {envSnippet}
              </pre>
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Bookkeeping Habits & Custom System Prompt */}
      <section className="paper-sheet rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-[#24211E]">
            记账偏好与自定义规则
          </h2>
          <p className="text-xs text-[#6B655D] mt-0.5">
            这些规则会自动附加给文字、小票识别与语音口述记账助手。
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="default-payment" className="block text-xs font-medium text-[#5C564E] mb-1.5">
              默认支付方式（未提及时使用）
            </label>
            <select
              id="default-payment"
              value={defaultPaymentMethod}
              onChange={(e) => setDefaultPaymentMethod(e.target.value)}
              className={inputClass}
            >
              {PAYMENT_METHODS.map((pm) => (
                <option key={pm} value={pm}>
                  {pm}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="custom-ai-prompt" className="block text-xs font-medium text-[#5C564E] mb-1.5">
              自定义记账规则提示词（可选，最多 600 字）
            </label>
            <textarea
              id="custom-ai-prompt"
              rows={3}
              maxLength={600}
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              placeholder="例如：星巴克或瑞幸统一归类为「餐饮美食」；出现「差旅」或「客户」字样时在备注末尾加上「可报销」。"
              className={`${inputClass} resize-y`}
            />
          </div>
        </div>
      </section>

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          disabled={testing || saving}
          onClick={() => void handleRunTest()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] border border-[#DDD4C4] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
        >
          <Wifi className="w-3.5 h-3.5 text-[#2F5D50]" />
          <span>{testing ? '正在检测连通性...' : '保存并测试连通性'}</span>
        </button>

        <button
          type="submit"
          disabled={saving || testing}
          className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? '正在保存...' : '保存 AI 设置'}</span>
        </button>
      </div>
    </form>
  );
}
