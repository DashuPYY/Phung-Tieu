import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || '应用出现未预期的异常。';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed.error) {
        readable = `数据服务权限或同步异常（${parsed.operationType ?? 'operation'}）：${parsed.error}`;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F7F4EC] flex items-center justify-center p-6">
          <div className="max-w-md w-full paper-sheet rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-[#B6503B]">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="font-display text-base font-semibold text-[#24211E]">页面渲染遇到问题</h1>
            </div>
            <p className="text-sm text-[#5C564E] leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] rounded-lg transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              重新加载页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
