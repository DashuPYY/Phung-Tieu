import React, { useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronRight, Send, User as UserIcon } from 'lucide-react';
import { AiChatMessage } from '../shared/types';

interface AiAssistantViewProps {
  messages: AiChatMessage[];
  loading: boolean;
  onSendMessage: (text: string) => Promise<void>;
}

const EXAMPLE_PROMPTS = [
  '今天中午在星巴克买了拿铁 38 元，晚上打车回家 26.5 元，都是微信支付',
  '帮我统计一下 2026-11 月的收支汇总和支出前三的分类',
  '收到一笔项目咨询尾款 1800 元，转入招商银行卡，分类算项目外包',
  '列出最近所有餐饮美食的支出记录',
];

export function AiAssistantView({
  messages,
  loading,
  onSendMessage,
}: AiAssistantViewProps) {
  const [input, setInput] = useState('');
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const listRef = useRef<HTMLDivElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || loading) return;
    setInput('');
    await onSendMessage(text);
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    });
  };

  const toggleTrace = (id: string) => {
    setExpandedTraces((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Chat Panel (8 cols) */}
      <section
        aria-label="AI 记账对话窗口"
        className="xl:col-span-8 bg-white border border-slate-200 rounded-xl flex flex-col h-[calc(100vh-8.5rem)] min-h-[540px]"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              AI 智能记账对话
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              通过自然语言一次记录多笔账单、粘贴消费流水，或查询月度财务统计。
            </p>
          </div>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            已接入 4 项账本工具
          </span>
        </div>

        <div
          ref={listRef}
          className="flex-1 overflow-y-auto px-5 py-5 space-y-5"
        >
          {messages.length === 0 ? (
            <div className="max-w-lg mx-auto py-10 space-y-5">
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-semibold text-slate-900">
                  直接告诉 AI 你刚刚花了或收了什么
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  助手会自动识别金额、日期、分类、商户与支付方式，调用记账工具实时入库，并返回每一步结构化调用记录。
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500">试试这些示例指令</p>
                <div className="space-y-2">
                  {EXAMPLE_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setInput(prompt)}
                      className="w-full text-left px-3.5 py-2.5 text-xs text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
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
                    <div className="w-7 h-7 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="w-4 h-4" />
                    </div>
                  )}

                  <div
                    className={`max-w-[85%] space-y-2 ${
                      isUser ? 'items-end flex flex-col' : ''
                    }`}
                  >
                    <div
                      className={`px-4 py-3 rounded-xl text-sm leading-relaxed whitespace-pre-wrap ${
                        isUser
                          ? 'bg-slate-900 text-white'
                          : msg.error
                            ? 'bg-rose-50 border border-rose-200 text-rose-800'
                            : 'bg-slate-50 border border-slate-200 text-slate-800'
                      }`}
                    >
                      {msg.content}
                    </div>

                    {msg.toolTraces && msg.toolTraces.length > 0 && (
                      <div className="w-full border border-slate-200 rounded-lg bg-white overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleTrace(msg.id)}
                          aria-expanded={isTraceOpen}
                          className="w-full px-3 py-2 flex items-center justify-between text-xs text-slate-600 hover:bg-slate-50 transition-colors"
                        >
                          <span className="font-medium">
                            工具调用记录 · {msg.toolTraces.map((t) => t.toolName).join(' / ')}
                          </span>
                          {isTraceOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </button>
                        {isTraceOpen && (
                          <div className="border-t border-slate-100 divide-y divide-slate-100">
                            {msg.toolTraces.map((trace, i) => (
                              <div key={`${msg.id}-${i}`} className="p-3 space-y-1.5">
                                <p className="font-mono text-xs font-medium text-teal-800">
                                  {trace.toolName}
                                </p>
                                <pre className="text-[11px] font-mono bg-slate-950 text-slate-100 p-2.5 rounded-md overflow-x-auto">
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
                    <div className="w-7 h-7 rounded-lg bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                      <UserIcon className="w-4 h-4" />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {loading && (
            <div className="flex gap-3 items-center text-xs text-slate-500">
              <div className="w-7 h-7 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <span>正在分析自然语言并调用账本工具...</span>
            </div>
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-4 border-t border-slate-200 flex items-end gap-2.5"
        >
          <label htmlFor="ai-chat-input" className="sr-only">
            向 AI 记账助手发送指令
          </label>
          <textarea
            id="ai-chat-input"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            placeholder="输入消费流水、多笔开销或查询问题（Enter 发送，Shift+Enter 换行）"
            className="flex-1 resize-none px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>发送</span>
          </button>
        </form>
      </section>

      {/* Right Reference Panel (4 cols) */}
      <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900">
            支持的 AI 工具能力
          </h2>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            内置助手与外部 MCP 客户端共享同一套记账工具规范，确保入账字段与校验规则完全一致。
          </p>
        </div>

        <div className="divide-y divide-slate-100 text-xs">
          <div className="py-3 first:pt-0">
            <p className="font-mono font-medium text-slate-900">record_transaction</p>
            <p className="text-slate-500 mt-0.5">
              自动拆分多笔消费与收入，识别金额、分类、商户、支付方式与相对日期。
            </p>
          </div>
          <div className="py-3">
            <p className="font-mono font-medium text-slate-900">list_transactions</p>
            <p className="text-slate-500 mt-0.5">
              按月份、分类、关键词检索历史账单明细。
            </p>
          </div>
          <div className="py-3">
            <p className="font-mono font-medium text-slate-900">get_financial_summary</p>
            <p className="text-slate-500 mt-0.5">
              实时统计总支出、总收入、结余与分类排行。
            </p>
          </div>
          <div className="py-3 last:pb-0">
            <p className="font-mono font-medium text-slate-900">delete_transaction</p>
            <p className="text-slate-500 mt-0.5">
              根据账单 ID 删除重复或误记的条目。
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
