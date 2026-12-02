import { User } from 'firebase/auth';
import {
  ArchiveRestore,
  Bot,
  FileSpreadsheet,
  LayoutDashboard,
  LogIn,
  LogOut,
  PieChart,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';

export type NavTab = 'overview' | 'ai' | 'import' | 'budgets' | 'mcp' | 'backups' | 'settings';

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
  { id: 'import', label: '账单导入', icon: FileSpreadsheet },
  { id: 'budgets', label: '预算与分类', icon: PieChart },
  { id: 'mcp', label: 'MCP & API 接入', icon: Terminal },
  { id: 'backups', label: '数据备份', icon: ArchiveRestore },
  { id: 'settings', label: 'AI 模型设置', icon: SlidersHorizontal },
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
    <div className="flex flex-col h-full bg-[#EFEAE0] border-r border-[#E2D9C8] w-64">
      {/* Brand Zone: single editorial wordmark */}
      <div className="h-16 px-6 flex items-center justify-between border-b border-[#E2D9C8] shrink-0">
        <a
          href="#overview"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('overview');
            onCloseMobile();
          }}
          className="font-display text-lg font-bold tracking-tight text-[#24211E] whitespace-nowrap shrink-0"
        >
          简账 LedgerMCP
        </a>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="关闭侧边导航"
          className="lg:hidden p-1.5 text-[#5C564E] hover:text-[#24211E] rounded-md focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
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
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#2F5D50] ${
                active
                  ? 'bg-[#FFFDF9] text-[#2F5D50] border border-[#DDD4C4] shadow-[0_1px_2px_rgba(36,33,30,0.04)]'
                  : 'text-[#5C564E] hover:bg-[#E7E0D3]/70 hover:text-[#24211E] border border-transparent'
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${active ? 'text-[#2F5D50]' : 'text-[#8C8478]'}`}
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Account & Cloud Sync Footer */}
      <div className="p-4 border-t border-[#E2D9C8] space-y-3 shrink-0 bg-[#EAE3D6]/50">
        {user ? (
          <div className="space-y-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#24211E] truncate">
                {user.displayName || '已登录用户'}
              </p>
              <p className="text-xs text-[#666058] truncate">{user.email}</p>
              <p className="text-xs text-[#2F5D50] mt-1 font-medium">云端手账已同步</p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#46413B] bg-[#FFFDF9] hover:bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
            >
              <LogOut className="w-3.5 h-3.5" />
              退出登录
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <p className="text-xs font-medium text-[#3A3530]">当前为本地体验手账</p>
              <p className="text-xs text-[#6B655D] mt-0.5 leading-relaxed">
                登录 Google 账号后，账单、预算与 API 密钥将实时同步至云端。
              </p>
            </div>
            <button
              type="button"
              disabled={authLoading}
              onClick={onSignIn}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#FFFDF9] bg-[#24211E] hover:bg-[#3A3530] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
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
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#24211E]/35"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside className="relative z-50 h-full">{content}</aside>
        </div>
      )}
    </>
  );
}
