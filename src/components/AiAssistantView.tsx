import React, { useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  FileAudio,
  ImagePlus,
  Mic,
  Send,
  SlidersHorizontal,
  Square,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import {
  EncodedAudioFile,
  EncodedImageFile,
  encodeAudioBlobForAi,
  encodeImageFileForAi,
} from '../lib/mediaFiles';
import { AiChatMessage, AiImageAttachment } from '../shared/types';

interface AiAssistantViewProps {
  messages: AiChatMessage[];
  loading: boolean;
  activeProviderSummary: string;
  onSendMessage: (
    text: string,
    options?: {
      image?: AiImageAttachment;
      imagePreviewUrl?: string;
      transcribedFromVoice?: boolean;
    },
  ) => Promise<void>;
  onTranscribeAudio: (audio: EncodedAudioFile) => Promise<{ text: string; providerLabel: string }>;
  onOpenSettingsTab: () => void;
}

const EXAMPLE_PROMPTS = [
  '今天中午在松鹤楼吃了面 48 元，下午打车回家 26.5 元，都是微信支付',
  '帮我统计一下 2026-11 月的收支汇总和支出前三的分类',
  '收到一笔项目咨询尾款 1800 元，转入招商银行卡，分类算项目外包',
  '列出最近所有餐饮美食的支出记录',
];

export function AiAssistantView({
  messages,
  loading,
  activeProviderSummary,
  onSendMessage,
  onTranscribeAudio,
  onOpenSettingsTab,
}: AiAssistantViewProps) {
  const [input, setInput] = useState('');
  const [attachedImage, setAttachedImage] = useState<EncodedImageFile | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    });
  };

  const processAudioAndBookkeep = async (encodedAudio: EncodedAudioFile) => {
    setMediaError(null);
    setTranscribing(true);
    try {
      const result = await onTranscribeAudio(encodedAudio);
      setTranscribing(false);
      await onSendMessage(result.text, { transcribedFromVoice: true });
      scrollToBottom();
    } catch (err) {
      setTranscribing(false);
      setMediaError(err instanceof Error ? err.message : '语音转写失败，请稍后重试。');
    }
  };

  const voice = useVoiceRecorder(processAudioAndBookkeep);

  const handleImageFile = async (file: File) => {
    setMediaError(null);
    try {
      const encoded = await encodeImageFileForAi(file);
      setAttachedImage(encoded);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : '读取图片失败。');
    }
  };

  const handleImageInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      await handleImageFile(file);
    }
  };

  const handleAudioInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMediaError(null);
    try {
      const encoded = await encodeAudioBlobForAi(file, file.name);
      await processAudioAndBookkeep(encoded);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : '音频文件读取失败。');
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          await handleImageFile(file);
          return;
        }
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if ((!text && !attachedImage) || loading || transcribing) return;
    const pendingImg = attachedImage;
    setInput('');
    setAttachedImage(null);
    setMediaError(null);
    await onSendMessage(text || '请识别这张小票或支付截图并自动入账', {
      image: pendingImg?.attachment,
      imagePreviewUrl: pendingImg?.previewUrl,
    });
    scrollToBottom();
  };

  const toggleTrace = (id: string) => {
    setExpandedTraces((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const busy = loading || transcribing;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Chat Panel (8 cols) */}
      <section
        aria-label="AI 多模态记账对话窗口"
        className="xl:col-span-8 paper-sheet rounded-xl flex flex-col h-[calc(100vh-8.5rem)] min-h-[540px]"
      >
        <div className="px-5 py-4 border-b border-[#EAE3D7] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#24211E]">
              AI 多模态记账对话
            </h2>
            <p className="text-xs text-[#7A7368] mt-0.5">
              支持文字口述、粘贴或上传小票/支付截图，以及麦克风录音自动转写入账。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettingsTab}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2F5D50] hover:text-[#244A3F] whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{activeProviderSummary}</span>
          </button>
        </div>

        <div ref={listRef} className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {messages.length === 0 ? (
            <div className="max-w-lg mx-auto py-8 space-y-5">
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-semibold text-[#24211E]">
                  像写手账一样轻松记录每一笔收支
                </h3>
                <p className="text-sm text-[#5C564E] leading-relaxed">
                  你可以直接打字、按住下方按钮语音口述，或上传 / Ctrl+V 粘贴购物小票和微信支付宝账单截图。助手会自动拆单调用记账工具并保留完整调用记录。
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#7A7368]">试试这些示例指令</p>
                <div className="space-y-2">
                  {EXAMPLE_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setInput(prompt)}
                      className="w-full text-left px-3.5 py-2.5 text-xs text-[#3A3530] bg-[#F7F4EC] hover:bg-[#EFEAE0] border border-[#E5DDD0] rounded-lg transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const isTraceOpen = !!expandedTraces[msg.id];
              return (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="w-7 h-7 rounded-lg bg-[#EAF1EE] text-[#2F5D50] border border-[#D4E2DC] flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="w-4 h-4" />
                    </div>
                  )}

                  <div
                    className={`max-w-[85%] space-y-2 ${
                      isUser ? 'items-end flex flex-col' : ''
                    }`}
                  >
                    <div
                      className={`px-4 py-3 rounded-xl text-sm leading-relaxed whitespace-pre-wrap space-y-2.5 ${
                        isUser
                          ? 'bg-[#2F5D50] text-[#FFFDF9]'
                          : msg.error
                            ? 'bg-[#FBF0ED] border border-[#ECCAC2] text-[#9C3F2C]'
                            : 'bg-[#F7F4EC] border border-[#E5DDD0] text-[#24211E]'
                      }`}
                    >
                      {msg.imagePreviewUrl && (
                        <img
                          src={msg.imagePreviewUrl}
                          alt="用户上传的账单截图"
                          referrerPolicy="no-referrer"
                          className="max-h-56 w-auto rounded-lg border border-black/10 object-contain bg-[#FFFDF9]"
                        />
                      )}
                      {msg.transcribedFromVoice && (
                        <p className="text-[11px] opacity-80">语音口述转写</p>
                      )}
                      <div>{msg.content}</div>
                      {!isUser && msg.providerLabel && (
                        <p className="text-[11px] text-[#8C8478] pt-1 border-t border-[#EAE3D7]">
                          {msg.providerLabel}
                        </p>
                      )}
                    </div>

                    {msg.toolTraces && msg.toolTraces.length > 0 && (
                      <div className="w-full border border-[#E5DDD0] rounded-lg bg-[#FFFDF9] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleTrace(msg.id)}
                          aria-expanded={isTraceOpen}
                          className="w-full px-3 py-2 flex items-center justify-between text-xs text-[#5C564E] hover:bg-[#F7F4EC] transition-colors"
                        >
                          <span className="font-medium">
                            工具调用记录 · {msg.toolTraces.map((t) => t.toolName).join(' / ')}
                          </span>
                          {isTraceOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-[#8C8478]" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-[#8C8478]" />
                          )}
                        </button>
                        {isTraceOpen && (
                          <div className="border-t border-[#EAE3D7] divide-y divide-[#EAE3D7]">
                            {msg.toolTraces.map((trace, i) => (
                              <div key={`${msg.id}-${i}`} className="p-3 space-y-1.5">
                                <p className="font-mono text-xs font-medium text-[#2F5D50]">
                                  {trace.toolName}
                                </p>
                                <pre className="text-[11px] font-mono bg-[#24211E] text-[#F7F4EC] p-2.5 rounded-md overflow-x-auto">
                                  {JSON.stringify({ args: trace.args, result: trace.result }, null, 2)}
                                </pre>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {isUser && (
                    <div className="w-7 h-7 rounded-lg bg-[#EFEAE0] border border-[#DDD4C4] text-[#5C564E] flex items-center justify-center shrink-0 mt-0.5">
                      <UserIcon className="w-4 h-4" />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {busy && (
            <div className="flex gap-3 items-center text-xs text-[#666058]">
              <div className="w-7 h-7 rounded-lg bg-[#EAF1EE] text-[#2F5D50] border border-[#D4E2DC] flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <span>
                {transcribing
                  ? '正在转写语音内容，完成后将自动解析入账...'
                  : '正在识别图文指令并调用账本工具...'}
              </span>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-4 border-t border-[#EAE3D7] space-y-3 bg-[#FFFDF9] rounded-b-xl">
          {(mediaError || voice.error) && (
            <p role="alert" className="text-xs text-[#B6503B]">
              {mediaError || voice.error}
            </p>
          )}

          {attachedImage && (
            <div className="inline-flex items-center gap-2.5 p-2 pr-3 bg-[#F7F4EC] border border-[#E2D9C8] rounded-lg">
              <img
                src={attachedImage.previewUrl}
                alt="待发送小票截图"
                referrerPolicy="no-referrer"
                className="w-12 h-12 object-cover rounded-md border border-[#DDD4C4]"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#24211E] truncate max-w-[200px]">
                  {attachedImage.fileName}
                </p>
                <p className="text-[11px] text-[#7A7368]">可附带补充说明或直接发送识别</p>
              </div>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                aria-label="移除图片附件"
                className="p-1 text-[#8C8478] hover:text-[#B6503B] rounded-md"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-end gap-2.5">
            <label htmlFor="ai-chat-input" className="sr-only">
              向 AI 记账助手发送指令
            </label>
            <textarea
              id="ai-chat-input"
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit(e);
                }
              }}
              placeholder="输入消费流水、直接 Ctrl+V 粘贴小票截图，或使用下方语音按钮口述记账..."
              className="flex-1 resize-none px-3.5 py-2.5 text-sm bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] placeholder:text-[#9A9287] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50] focus:ring-2 focus:ring-[#2F5D50]/15"
            />
            <button
              type="submit"
              disabled={busy || voice.recording || (!input.trim() && !attachedImage)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>发送</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic"
                onChange={handleImageInputChange}
                className="hidden"
                aria-label="上传图片"
              />
              <button
                type="button"
                disabled={busy || voice.recording}
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#46413B] bg-[#EFEAE0] hover:bg-[#E5DDD0] border border-[#DDD4C4] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <ImagePlus className="w-3.5 h-3.5 text-[#2F5D50]" />
                <span>上传小票 / 截图</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (voice.recording) {
                    voice.stopRecording();
                  } else {
                    void voice.startRecording();
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 ${
                  voice.recording
                    ? 'bg-[#FBF0ED] text-[#B6503B] border-[#E4B8AE]'
                    : 'bg-[#EFEAE0] hover:bg-[#E5DDD0] text-[#46413B] border-[#DDD4C4]'
                }`}
              >
                {voice.recording ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span className="tabular-nums">录音中 {voice.elapsedSeconds}s · 点击停止并入账</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5 text-[#2F5D50]" />
                    <span>语音口述记账</span>
                  </>
                )}
              </button>

              <input
                ref={audioInputRef}
                type="file"
                accept="audio/webm,audio/wav,audio/mp3,audio/mpeg,audio/mp4,audio/m4a,audio/ogg"
                onChange={handleAudioInputChange}
                className="hidden"
                aria-label="上传语音音频文件"
              />
              <button
                type="button"
                disabled={busy || voice.recording}
                onClick={() => audioInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#666058] hover:text-[#24211E] bg-[#F7F4EC] hover:bg-[#EFEAE0] border border-[#E2D9C8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileAudio className="w-3.5 h-3.5" />
                <span>上传录音文件</span>
              </button>
            </div>
            <span className="text-[11px] text-[#948C80]">支持单张 ≤ 6MB 图片 · 语音 ≤ 60 秒</span>
          </div>
        </form>
      </section>

      {/* Right Reference Panel (4 cols) */}
      <aside className="xl:col-span-4 paper-sheet rounded-xl p-5 space-y-5">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#24211E]">
            多模态记账能力
          </h2>
          <p className="text-xs text-[#6B655D] mt-1 leading-relaxed">
            无论是自然语言、购物小票照片还是口述语音，均通过同一套账本工具校验并入账。
          </p>
        </div>

        <div className="divide-y divide-[#EFE9DE] text-xs">
          <div className="py-3 first:pt-0">
            <p className="font-medium text-[#24211E]">小票与账单截图识别</p>
            <p className="text-[#6B655D] mt-0.5 leading-relaxed">
              自动提取商户、实付金额、交易时间与支付渠道；长截图多笔流水会自动拆分入账。
            </p>
          </div>
          <div className="py-3">
            <p className="font-medium text-[#24211E]">语音口述转写记账</p>
            <p className="text-[#6B655D] mt-0.5 leading-relaxed">
              点击麦克风直接说「午饭 35 元微信支付」，自动转写为文字并完成入账。
            </p>
          </div>
          <div className="py-3">
            <p className="font-mono font-medium text-[#2F5D50]">record_transaction / list / summary / delete</p>
            <p className="text-[#6B655D] mt-0.5 leading-relaxed">
              支持查询统计与误记删除，与外部 MCP 客户端保持完全一致的数据规则。
            </p>
          </div>
          <div className="py-3 last:pb-0">
            <button
              type="button"
              onClick={onOpenSettingsTab}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#2F5D50] bg-[#EAF1EE] hover:bg-[#DCE9E3] border border-[#C5D7D0] rounded-lg transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>切换 AI 通道与模型设置</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
