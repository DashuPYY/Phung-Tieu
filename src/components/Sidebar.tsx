import { User } from 'firebase/auth';
import {
  Bot,
  LayoutDashboard,
  LogIn,
  LogOut,
  PieChart,
  Terminal,
  X,
} from 'lucide-react';

export type NavTab = 'overview' | 'ai' | 'budgets' | 'mcp';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  user: User | null;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: '账单总览', icon: LayoutDashboard },
  { id: 'ai', label: 'AI 记账助手', icon: Bot },
  { id: 'budgets', label: '预算与分类', icon: PieChart },
  { id: 'mcp', label: 'MCP & API 接入', icon: Terminal },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  user,
  authLoading,
  onSignIn,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const content = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64">
      {/* Brand Zone: single text element */}
      <div className="h-16 px-6 flex items-center justify-between border-b border-slate-200 shrink-0">
        <a
          href="#overview"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('overview');
            onCloseMobile();
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          简账 LedgerMCP
        </a>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="关闭侧边导航"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="主导航" className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-teal-700 ${
                active
                  ? 'bg-teal-50 text-teal-800'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-700' : 'text-slate-400'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Account & Cloud Sync Footer */}
      <div className="p-4 border-t border-slate-200 space-y-3 shrink-0">
        {user ? (
          <div className="space-y-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 truncate">
                {user.displayName || '已登录用户'}
              </p>
              <p className="text-xs text-slate-500 truncate">{user.email}</p>
              <p className="text-xs text-teal-700 mt-1">云端同步已启用</p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-teal-700"
            >
              <LogOut className="w-3.5 h-3.5" />
              退出登录
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <p className="text-xs font-medium text-slate-700">当前为本地体验模式</p>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                登录 Google 账号后，账单与 API 密钥将实时同步至云端。
              </p>
            </div>
            <button
              type="button"
              disabled={authLoading}
              onClick={onSignIn}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-teal-700"
            >
              <LogIn className="w-3.5 h-3.5" />
              {authLoading ? '正在登录...' : 'Google 登录同步'}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside className="relative z-50 h-full">{content}</aside>
        </div>
      )}
    </>
  );
}
