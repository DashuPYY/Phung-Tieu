import { ChevronLeft, ChevronRight, Menu, Plus } from 'lucide-react';
import { formatMonthLabel, shiftMonth } from '../shared/ledgerLogic';
import { NavTab } from './Sidebar';

interface TopBarProps {
  activeTab: NavTab;
  selectedMonth: string;
  onChangeMonth: (month: string) => void;
  onOpenNewModal: () => void;
  onOpenMobileMenu: () => void;
}

const TAB_TITLES: Record<NavTab, string> = {
  overview: '账单总览',
  ai: 'AI 记账助手',
  import: '账单导入',
  budgets: '预算与分类',
  mcp: 'MCP & API 接入',
  backups: '数据备份',
  settings: 'AI 模型设置',
};

export function TopBar({
  activeTab,
  selectedMonth,
  onChangeMonth,
  onOpenNewModal,
  onOpenMobileMenu,
}: TopBarProps) {
  const isAll = selectedMonth === 'all';

  return (
    <header className="h-16 bg-[#FFFDF9]/95 backdrop-blur-xs border-b border-[#E5DDD0] px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-8 sticky top-0 z-30">
      {/* Zone 1: Breadcrumb */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="打开导航菜单"
          className="lg:hidden p-1.5 -ml-1 text-[#5C564E] hover:text-[#24211E] rounded-lg focus-visible:outline-2 focus-visible:outline-[#2F5D50] shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline text-[#948C80] whitespace-nowrap">手账本</span>
          <span className="hidden sm:inline text-[#D6CCBC]" aria-hidden="true">
            /
          </span>
          <h1 className="font-display text-sm sm:text-base font-semibold text-[#24211E] whitespace-nowrap truncate">
            {TAB_TITLES[activeTab]}
          </h1>
        </div>
      </div>

      {/* Zone 2: Month Selector */}
      <div className="flex items-center gap-0.5 sm:gap-1 bg-[#EFEAE0] border border-[#E2D9C8] p-0.5 sm:p-1 rounded-lg shrink-0">
        <button
          type="button"
          onClick={() => onChangeMonth(shiftMonth(isAll ? '2026-11' : selectedMonth, -1))}
          aria-label="上一个月"
          className="p-1 sm:p-1.5 text-[#5C564E] hover:text-[#24211E] hover:bg-[#FFFDF9] rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onChangeMonth(isAll ? '2026-11' : 'all')}
          className="px-1.5 sm:px-2.5 py-1 text-xs font-medium text-[#24211E] hover:bg-[#FFFDF9] rounded-md transition-colors whitespace-nowrap tabular-nums focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
          title="点击切换当月与全部时间"
        >
          {formatMonthLabel(selectedMonth)}
        </button>
        <button
          type="button"
          onClick={() => onChangeMonth(shiftMonth(isAll ? '2026-11' : selectedMonth, 1))}
          aria-label="下一个月"
          className="p-1 sm:p-1.5 text-[#5C564E] hover:text-[#24211E] hover:bg-[#FFFDF9] rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Zone 3: Single Primary Action */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={onOpenNewModal}
          className="inline-flex items-center gap-1 sm:gap-1.5 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5D50]"
        >
          <Plus className="w-4 h-4" />
          <span>记一笔</span>
        </button>
      </div>
    </header>
  );
}
