import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { getTodayDateString, validateTransactionInput } from '../shared/ledgerLogic';
import {
  CURRENCIES,
  CurrencyCode,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_METHODS,
  Transaction,
  TransactionInput,
  TransactionType,
} from '../shared/types';

interface TransactionModalProps {
  open: boolean;
  editing: Transaction | null;
  onClose: () => void;
  onSubmit: (input: TransactionInput, editingId?: string) => Promise<void>;
}

export function TransactionModal({
  open,
  editing,
  onClose,
  onSubmit,
}: TransactionModalProps) {
  const [type, setType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('CNY');
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [merchant, setMerchant] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [occurredOn, setOccurredOn] = useState(getTodayDateString());
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setType(editing.type);
      setAmount(String(editing.amount));
      setCurrency(editing.currency);
      setCategory(editing.category);
      setMerchant(editing.merchant);
      setPaymentMethod(editing.paymentMethod);
      setOccurredOn(editing.occurredOn);
      setNote(editing.note);
    } else {
      setType('expense');
      setAmount('');
      setCurrency('CNY');
      setCategory(EXPENSE_CATEGORIES[0]);
      setMerchant('');
      setPaymentMethod(PAYMENT_METHODS[0]);
      setOccurredOn(getTodayDateString());
      setNote('');
    }
    setErrors([]);
  }, [open, editing]);

  if (!open) return null;

  const categories = type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;

  const handleTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    const nextList = nextType === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
    if (!nextList.includes(category as never)) {
      setCategory(nextList[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = amount.trim() === '' ? NaN : Number(amount);
    const check = validateTransactionInput({
      type,
      amount: numericAmount,
      currency,
      category,
      merchant,
      note,
      paymentMethod,
      occurredOn,
      source: editing?.source ?? 'manual',
    });

    if (!check.ok || !check.data) {
      setErrors(check.errors);
      return;
    }

    setErrors([]);
    setSubmitting(true);
    try {
      await onSubmit(check.data, editing?.id);
      onClose();
    } catch (err) {
      setErrors([err instanceof Error ? err.message : '保存账单失败，请重试。']);
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 text-sm bg-[#F7F4EC] border border-[#DDD4C4] rounded-lg text-[#24211E] focus:bg-[#FFFDF9] focus:outline-none focus:border-[#2F5D50] focus:ring-2 focus:ring-[#2F5D50]/15';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#24211E]/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-modal-title"
    >
      <div className="bg-[#FFFDF9] border border-[#E5DDD0] rounded-xl w-full max-w-lg overflow-hidden shadow-[0_12px_36px_rgba(36,33,30,0.14)]">
        <div className="px-6 py-4 border-b border-[#EAE3D7] flex items-center justify-between">
          <h2 id="tx-modal-title" className="font-display text-base font-semibold text-[#24211E]">
            {editing ? '编辑手账记录' : '记一笔新账单'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="p-1.5 text-[#8C8478] hover:text-[#24211E] rounded-md focus-visible:outline-2 focus-visible:outline-[#2F5D50]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-6 space-y-4">
          {/* Type segmented control */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#EFEAE0] border border-[#E2D9C8] rounded-lg">
            <button
              type="button"
              onClick={() => handleTypeChange('expense')}
              className={`py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                type === 'expense'
                  ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                  : 'text-[#5C564E] hover:text-[#24211E]'
              }`}
            >
              支出
            </button>
            <button
              type="button"
              onClick={() => handleTypeChange('income')}
              className={`py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                type === 'income'
                  ? 'bg-[#FFFDF9] text-[#24211E] shadow-xs'
                  : 'text-[#5C564E] hover:text-[#24211E]'
              }`}
            >
              收入
            </button>
          </div>

          {errors.length > 0 && (
            <div
              role="alert"
              className="p-3 bg-[#FBF0ED] border border-[#ECCAC2] rounded-lg text-xs text-[#9C3F2C] space-y-1"
            >
              {errors.map((msg) => (
                <p key={msg}>{msg}</p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="tx-amount" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                金额
              </label>
              <input
                id="tx-amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label htmlFor="tx-currency" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                币种
              </label>
              <select
                id="tx-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className={inputClass}
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tx-category" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                分类
              </label>
              <select
                id="tx-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={inputClass}
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="tx-date" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                日期
              </label>
              <input
                id="tx-date"
                type="date"
                required
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tx-merchant" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                商户 / 对方名称
              </label>
              <input
                id="tx-merchant"
                type="text"
                maxLength={80}
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="例如：星巴克、盒马鲜生"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="tx-payment" className="block text-xs font-medium text-[#5C564E] mb-1.5">
                支付方式
              </label>
              <select
                id="tx-payment"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className={inputClass}
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="tx-note" className="block text-xs font-medium text-[#5C564E] mb-1.5">
              备注
            </label>
            <input
              id="tx-note"
              type="text"
              maxLength={240}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="补充说明消费内容或报销信息"
              className={inputClass}
            />
          </div>

          <div className="pt-3 flex items-center justify-end gap-3 border-t border-[#EAE3D7]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#5C564E] hover:text-[#24211E] bg-[#EFEAE0] hover:bg-[#E5DDD0] rounded-lg transition-colors whitespace-nowrap"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-sm font-medium text-[#FFFDF9] bg-[#2F5D50] hover:bg-[#244A3F] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {submitting ? '正在保存...' : editing ? '保存修改' : '确认入账'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
