import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { AiAssistantView } from './components/AiAssistantView';
import { AiSettingsView } from './components/AiSettingsView';
import { BackupsView } from './components/BackupsView';
import { BillImportView } from './components/BillImportView';
import { BudgetsView } from './components/BudgetsView';
import { McpApiView } from './components/McpApiView';
import { OverviewView } from './components/OverviewView';
import { NavTab, Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { TransactionModal } from './components/TransactionModal';
import { FormattedAuthError, formatFirebaseAuthError } from './lib/authError';
import { auth, firebaseProjectId, googleAuthProvider } from './lib/firebase';
import {
  createFirestoreTransaction,
  deleteFirestoreTransaction,
  ensureUserProfile,
  restoreFirestoreLedger,
  revokeFirestoreApiKey,
  saveFirestoreApiKey,
  subscribeUserApiKeys,
  subscribeUserBudgets,
  subscribeUserTransactions,
  updateFirestoreTransaction,
  upsertFirestoreBudget,
} from './lib/firestoreLedger';
import { EncodedAudioFile } from './lib/mediaFiles';
import { computeRestorePlan } from './shared/backupLogic';
import { AiCategorizeItemInput } from './shared/billImportLogic';
import {
  getCurrentMonthString,
  getTodayDateString,
  validateTransactionInput,
} from './shared/ledgerLogic';
import {
  AiChatMessage,
  AiEnvStatus,
  AiImageAttachment,
  AiToolTrace,
  ApiKeyMetadata,
  BackupMetadata,
  BackupPolicyInfo,
  BackupSnapshot,
  CategoryBudget,
  RestoreMode,
  SEED_BUDGETS,
  SEED_TRANSACTIONS,
  Transaction,
  TransactionInput,
  WorkspaceAiSettings,
} from './shared/types';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthString());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [bannerError, setBannerError] = useState<FormattedAuthError | null>(null);

  // Ephemeral sandbox token (in memory only, never localStorage) for unauthenticated preview/playground
  const [sandboxToken, setSandboxToken] = useState<string | null>(null);

  // Ledger state (cloud-synced when signed in, deterministic local seed when signed out)
  const [transactions, setTransactions] = useState<Transaction[]>(SEED_TRANSACTIONS);
  const [budgets, setBudgets] = useState<CategoryBudget[]>(SEED_BUDGETS);
  const [apiKeys, setApiKeys] = useState<ApiKeyMetadata[]>([]);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  // AI chat state
  const [chatMessages, setChatMessages] = useState<AiChatMessage[]>([]);
  const [aiLoading, setAiLoading] = useState(false);

  // Backups state
  const [backups, setBackups] = useState<BackupMetadata[]>([]);
  const [backupPolicy, setBackupPolicy] = useState<BackupPolicyInfo | null>(null);
  const [backupsLoading, setBackupsLoading] = useState(false);

  // AI provider & multimodal model settings state
  const [aiSettings, setAiSettings] = useState<WorkspaceAiSettings | null>(null);
  const [aiEnvStatus, setAiEnvStatus] = useState<AiEnvStatus | null>(null);
  const [aiSettingsLoading, setAiSettingsLoading] = useState(false);

  const transactionsRef = useRef<Transaction[]>(transactions);
  transactionsRef.current = transactions;

  // Initialize Firebase Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          setBannerError({
            message: err instanceof Error ? err.message : '初始化云端用户配置时发生错误。',
          });
        }
      } else {
        setTransactions(SEED_TRANSACTIONS);
        setBudgets(SEED_BUDGETS);
      }
    });
    return () => unsubscribe();
  }, []);

  // Mint ephemeral sandbox session in memory when signed out
  useEffect(() => {
    if (!authReady || user) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/sandbox/session', { method: 'POST' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          apiKey: string;
          keyMeta: ApiKeyMetadata;
        };
        if (!cancelled) {
          setSandboxToken(data.apiKey);
          setApiKeys([
            {
              ...data.keyMeta,
              userId: 'sandbox',
            },
          ]);
        }
      } catch {
        // sandbox init failure will surface on API call
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Helper to get active Bearer token (Firebase ID token when signed in, else in-memory sandbox token)
  const getAuthToken = useCallback(async (): Promise<string | null> => {
    if (user) {
      return user.getIdToken();
    }
    return sandboxToken;
  }, [user, sandboxToken]);

  // Firestore real-time subscriptions when signed in
  useEffect(() => {
    if (!authReady || !user) return;
    const unsubTx = subscribeUserTransactions(
      user.uid,
      (items) => {
        setTransactions(items);
      },
      (err) => setBannerError({ message: err.message }),
    );
    const unsubBudgets = subscribeUserBudgets(
      user.uid,
      (items) => setBudgets(items),
      (err) => setBannerError({ message: err.message }),
    );
    const unsubKeys = subscribeUserApiKeys(
      user.uid,
      (items) => setApiKeys(items),
      (err) => setBannerError({ message: err.message }),
    );
    return () => {
      unsubTx();
      unsubBudgets();
      unsubKeys();
    };
  }, [authReady, user]);

  const refreshBackups = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    setBackupsLoading(true);
    try {
      const res = await fetch('/api/backups', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        policy?: BackupPolicyInfo;
        backups?: BackupMetadata[];
      };
      if (data.policy) setBackupPolicy(data.policy);
      if (Array.isArray(data.backups)) setBackups(data.backups);
    } catch {
      // ignore transient network error
    } finally {
      setBackupsLoading(false);
    }
  }, [getAuthToken]);

  const refreshAiSettings = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    setAiSettingsLoading(true);
    try {
      const res = await fetch('/api/ai/settings', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        settings?: WorkspaceAiSettings;
        envStatus?: AiEnvStatus;
      };
      if (data.settings) setAiSettings(data.settings);
      if (data.envStatus) setAiEnvStatus(data.envStatus);
    } catch {
      // ignore transient network error
    } finally {
      setAiSettingsLoading(false);
    }
  }, [getAuthToken]);

  // Load backups when switching to Backups tab
  useEffect(() => {
    if (activeTab === 'backups') {
      void refreshBackups();
    }
  }, [activeTab, refreshBackups]);

  // Load AI settings once session is ready and when opening Settings tab
  useEffect(() => {
    if (authReady && (user || sandboxToken)) {
      void refreshAiSettings();
    }
  }, [authReady, user, sandboxToken, activeTab, refreshAiSettings]);

  // Sync client ledger snapshot (transactions + budgets) to server store for MCP/REST and boot auto-backup
  useEffect(() => {
    let active = true;
    (async () => {
      const token = await getAuthToken();
      if (!token || !active) return;
      try {
        const res = await fetch('/api/sync/snapshot', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ transactions, budgets }),
        });
        if (res.ok && active) {
          const data = (await res.json()) as { autoBackupCreated?: boolean };
          if (data.autoBackupCreated) {
            void refreshBackups();
          }
        }
      } catch {
        // ignore transient sync network hiccup
      }
    })();
    return () => {
      active = false;
    };
  }, [transactions, budgets, getAuthToken, refreshBackups]);

  // Pull inbound mutations written via external MCP / REST API clients into local / Firestore state
  const pullInboundMutations = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    try {
      const res = await fetch('/api/sync/inbound', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        events: {
          action: 'upsert' | 'delete';
          transaction?: Transaction;
          transactionId?: string;
        }[];
      };
      if (!data.events || data.events.length === 0) return;

      for (const evt of data.events) {
        if (evt.action === 'upsert' && evt.transaction) {
          const incoming = evt.transaction;
          if (user) {
            await createFirestoreTransaction(user.uid, incoming, incoming.id);
          } else {
            setTransactions((prev) => {
              const filtered = prev.filter((t) => t.id !== incoming.id);
              return [incoming, ...filtered];
            });
          }
        } else if (evt.action === 'delete' && evt.transactionId) {
          const delId = evt.transactionId;
          if (user) {
            await deleteFirestoreTransaction(delId);
          } else {
            setTransactions((prev) => prev.filter((t) => t.id !== delId));
          }
        }
      }
    } catch {
      // ignore polling hiccup
    }
  }, [getAuthToken, user]);

  // Poll inbound external MCP/API mutations every 6 seconds while tab is open
  useEffect(() => {
    const timer = window.setInterval(() => {
      void pullInboundMutations();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [pullInboundMutations]);

  // Auth handlers
  const handleSignIn = async () => {
    setAuthLoading(true);
    setBannerError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const formatted = formatFirebaseAuthError(err, window.location, firebaseProjectId);
      if (formatted) {
        setBannerError(formatted);
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  // Manual CRUD handlers
  const handleSaveTransaction = async (input: TransactionInput, editingId?: string) => {
    if (user) {
      if (editingId) {
        await updateFirestoreTransaction(editingId, input);
      } else {
        await createFirestoreTransaction(user.uid, input);
      }
      return;
    }

    const now = new Date().toISOString();
    if (editingId) {
      setTransactions((prev) =>
        prev.map((tx) =>
          tx.id === editingId
            ? {
                ...tx,
                ...input,
                currency: input.currency ?? tx.currency,
                merchant: input.merchant ?? '',
                note: input.note ?? '',
                paymentMethod: input.paymentMethod ?? tx.paymentMethod,
                occurredOn: input.occurredOn ?? tx.occurredOn,
                updatedAt: now,
              }
            : tx,
        ),
      );
    } else {
      const created: Transaction = {
        id: `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        userId: 'sandbox',
        type: input.type,
        amount: input.amount,
        currency: input.currency ?? 'CNY',
        category: input.category,
        merchant: input.merchant ?? '',
        note: input.note ?? '',
        paymentMethod: input.paymentMethod ?? '微信支付',
        occurredOn: input.occurredOn ?? getTodayDateString(),
        source: input.source ?? 'manual',
        createdAt: now,
        updatedAt: now,
      };
      setTransactions((prev) => [created, ...prev]);
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    if (user) {
      await deleteFirestoreTransaction(id);
    } else {
      setTransactions((prev) => prev.filter((t) => t.id !== id));
    }
  };

  const handleSaveBudget = async (category: string, monthlyLimit: number) => {
    const existing = budgets.find((b) => b.category === category);
    if (user) {
      await upsertFirestoreBudget(user.uid, existing?.id, category, monthlyLimit);
      return;
    }

    const now = new Date().toISOString();
    if (existing) {
      setBudgets((prev) =>
        prev.map((b) =>
          b.id === existing.id ? { ...b, monthlyLimit, updatedAt: now } : b,
        ),
      );
    } else {
      setBudgets((prev) => [
        ...prev,
        {
          id: `bgt_${Date.now().toString(36)}`,
          userId: 'sandbox',
          category,
          monthlyLimit,
          createdAt: now,
          updatedAt: now,
        },
      ]);
    }
  };

  const activeProviderSummary = useMemo(() => {
    if (!aiSettings || aiSettings.provider === 'gemini') {
      return `内置多模态 · ${aiEnvStatus?.builtinChatModel ?? 'gemini-4-hydrogen'}`;
    }
    return `外部接口 · ${aiSettings.openaiChatModel}`;
  }, [aiSettings, aiEnvStatus]);

  // AI settings & multimodal audio handlers
  const handleSaveAiSettings = async (
    patch: Partial<WorkspaceAiSettings>,
  ): Promise<WorkspaceAiSettings> => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话尚未就绪，请稍后再试。');
    }
    const res = await fetch('/api/ai/settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(patch),
    });
    const data = (await res.json()) as {
      settings?: WorkspaceAiSettings;
      envStatus?: AiEnvStatus;
      error?: string;
    };
    if (!res.ok || !data.settings) {
      throw new Error(data.error || '保存 AI 设置失败。');
    }
    setAiSettings(data.settings);
    if (data.envStatus) setAiEnvStatus(data.envStatus);
    return data.settings;
  };

  const handleTestAiConnectivity = async () => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话尚未就绪，请稍后再试。');
    }
    const res = await fetch('/api/ai/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await res.json()) as {
      ok?: boolean;
      provider?: string;
      model?: string;
      latencyMs?: number;
      message?: string;
      error?: string;
    };
    return {
      ok: Boolean(data.ok),
      provider: data.provider,
      model: data.model,
      latencyMs: data.latencyMs,
      message: data.message || data.error || '连通性测试未返回详细信息。',
    };
  };

  const handleTranscribeAudio = async (
    audio: EncodedAudioFile,
  ): Promise<{ text: string; providerLabel: string }> => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话尚未就绪，请稍后再试。');
    }
    const res = await fetch('/api/ai/transcribe', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        audioBase64: audio.audioBase64,
        mimeType: audio.mimeType,
      }),
    });
    const data = (await res.json()) as {
      text?: string;
      providerLabel?: string;
      error?: string;
    };
    if (!res.ok || !data.text) {
      throw new Error(data.error || '语音转写失败，请重试。');
    }
    return {
      text: data.text,
      providerLabel: data.providerLabel || '语音转写',
    };
  };

  // AI Bookkeeping handler (used by both Overview quick bar and AI Assistant tab)
  const executeAiBookkeeping = async (
    text: string,
    includeHistory: boolean,
    image?: AiImageAttachment,
  ): Promise<{
    reply: string;
    toolTraces: AiToolTrace[];
    addedCount: number;
    providerLabel?: string;
  }> => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话正在初始化，请稍后再试。');
    }

    const res = await fetch('/api/ai/bookkeep', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: text,
        image,
        todayDate: getTodayDateString(),
        transactions: transactionsRef.current,
        history: includeHistory
          ? chatMessages.slice(-8).map((m) => ({ role: m.role, content: m.content }))
          : [],
      }),
    });

    const data = (await res.json()) as {
      reply?: string;
      toolTraces?: AiToolTrace[];
      added?: Transaction[];
      deletedIds?: string[];
      providerLabel?: string;
      error?: string;
    };

    if (!res.ok) {
      throw new Error(data.error || 'AI 记账服务调用失败。');
    }

    const added = data.added ?? [];
    const deletedIds = data.deletedIds ?? [];

    if (added.length > 0) {
      if (user) {
        for (const tx of added) {
          await createFirestoreTransaction(user.uid, tx, tx.id);
        }
      } else {
        setTransactions((prev) => [...added, ...prev]);
      }
    }

    if (deletedIds.length > 0) {
      if (user) {
        for (const delId of deletedIds) {
          await deleteFirestoreTransaction(delId);
        }
      } else {
        const delSet = new Set(deletedIds);
        setTransactions((prev) => prev.filter((t) => !delSet.has(t.id)));
      }
    }

    return {
      reply: data.reply || '已完成处理。',
      toolTraces: data.toolTraces ?? [],
      addedCount: added.length,
      providerLabel: data.providerLabel,
    };
  };

  const handleSendChatMessage = async (
    text: string,
    options?: {
      image?: AiImageAttachment;
      imagePreviewUrl?: string;
      transcribedFromVoice?: boolean;
    },
  ) => {
    const userMsg: AiChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      imagePreviewUrl: options?.imagePreviewUrl,
      transcribedFromVoice: options?.transcribedFromVoice,
    };
    setChatMessages((prev) => [...prev, userMsg]);
    setAiLoading(true);

    try {
      const result = await executeAiBookkeeping(text, true, options?.image);
      const assistantMsg: AiChatMessage = {
        id: `msg_a_${Date.now()}`,
        role: 'assistant',
        content: result.reply,
        toolTraces: result.toolTraces,
        providerLabel: result.providerLabel,
        createdAt: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const assistantMsg: AiChatMessage = {
        id: `msg_e_${Date.now()}`,
        role: 'assistant',
        content: err instanceof Error ? err.message : 'AI 记账调用失败，请稍后重试。',
        createdAt: new Date().toISOString(),
        error: true,
      };
      setChatMessages((prev) => [...prev, assistantMsg]);
    } finally {
      setAiLoading(false);
    }
  };

  // API Key handlers
  const handleCreateApiKey = async (label: string): Promise<string> => {
    const token = await getAuthToken();
    if (!token) throw new Error('尚未获得访问会话，请刷新重试。');

    const res = await fetch('/api/keys', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label }),
    });
    const data = (await res.json()) as {
      rawKey?: string;
      key?: ApiKeyMetadata & { keyHash: string };
      error?: string;
    };
    if (!res.ok || !data.rawKey || !data.key) {
      throw new Error(data.error || '生成 API Key 失败');
    }

    if (user) {
      await saveFirestoreApiKey(user.uid, {
        id: data.key.id,
        label: data.key.label,
        keyPrefix: data.key.keyPrefix,
        keyHash: data.key.keyHash,
      });
    } else {
      const { keyHash: _omit, ...meta } = data.key;
      setApiKeys((prev) => [meta, ...prev]);
    }

    return data.rawKey;
  };

  const handleRevokeApiKey = async (keyId: string) => {
    const token = await getAuthToken();
    if (token) {
      await fetch(`/api/keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
    if (user) {
      await revokeFirestoreApiKey(keyId);
    } else {
      setApiKeys((prev) =>
        prev.map((k) => (k.id === keyId ? { ...k, status: 'revoked' } : k)),
      );
    }
  };

  // Backup & Restore handlers
  const handleCreateBackup = async (note: string): Promise<BackupMetadata> => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话尚未就绪，请稍后再试。');
    }
    const res = await fetch('/api/backups', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        trigger: 'manual',
        note,
        transactions,
        budgets,
      }),
    });
    const data = (await res.json()) as { backup?: BackupMetadata; error?: string };
    if (!res.ok || !data.backup) {
      throw new Error(data.error || '创建备份失败。');
    }
    setBackups((prev) => [data.backup!, ...prev]);
    return data.backup;
  };

  const handleFetchBackupSnapshot = async (backupId: string): Promise<BackupSnapshot> => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话尚未就绪，请稍后再试。');
    }
    const res = await fetch(`/api/backups/${encodeURIComponent(backupId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await res.json()) as { backup?: BackupSnapshot; error?: string };
    if (!res.ok || !data.backup) {
      throw new Error(data.error || '获取备份内容失败。');
    }
    return data.backup;
  };

  const handleDeleteBackup = async (backupId: string): Promise<void> => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话尚未就绪，请稍后再试。');
    }
    const res = await fetch(`/api/backups/${encodeURIComponent(backupId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || '删除备份失败。');
    }
    setBackups((prev) => prev.filter((b) => b.id !== backupId));
  };

  const handleRestoreSnapshot = async (
    snapshot: { transactions: Transaction[]; budgets: CategoryBudget[]; label: string },
    mode: RestoreMode,
  ) => {
    const token = await getAuthToken();
    // Always capture a pre-restore safety snapshot before mutating ledger data
    if (token) {
      await fetch('/api/backups', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          trigger: 'pre_restore',
          note: `恢复前自动保护（目标：${snapshot.label}）`.slice(0, 120),
          transactions,
          budgets,
        }),
      }).catch(() => {
        // continue if pre-restore backup fails only due to transient issue
      });
    }

    const plan = computeRestorePlan(
      transactions,
      budgets,
      snapshot.transactions,
      snapshot.budgets,
      mode,
    );

    if (user) {
      await restoreFirestoreLedger(user.uid, plan);
    } else {
      const now = new Date().toISOString();
      setTransactions((prev) => {
        const deleteSet = new Set(plan.transactionIdsToDelete);
        const updateMap = new Map(plan.transactionsToUpdate.map((t) => [t.id, t]));
        const next = prev
          .filter((t) => !deleteSet.has(t.id))
          .map((t) => {
            const replacement = updateMap.get(t.id);
            return replacement ? { ...replacement, userId: 'sandbox', updatedAt: now } : t;
          });
        const added = plan.transactionsToCreate.map((t) => ({
          ...t,
          userId: 'sandbox',
          updatedAt: now,
        }));
        return [...added, ...next];
      });

      setBudgets((prev) => {
        const deleteSet = new Set(plan.budgetIdsToDelete);
        const updateById = new Map(
          plan.budgetsToUpdate.map((u) => [u.existingId, u.budget]),
        );
        const next = prev
          .filter((b) => !deleteSet.has(b.id))
          .map((b) => {
            const replacement = updateById.get(b.id);
            return replacement
              ? { ...b, monthlyLimit: replacement.monthlyLimit, updatedAt: now }
              : b;
          });
        const added = plan.budgetsToCreate.map((b) => ({
          ...b,
          userId: 'sandbox',
          updatedAt: now,
        }));
        return [...next, ...added];
      });
    }

    await refreshBackups();

    return {
      createdTx: plan.transactionsToCreate.length,
      updatedTx: plan.transactionsToUpdate.length,
      deletedTx: plan.transactionIdsToDelete.length,
      createdBudgets: plan.budgetsToCreate.length,
    };
  };

  // Bill Import handlers (AI batch categorization + chunked commit)
  const handleAiCategorizeImport = async (
    items: AiCategorizeItemInput[],
  ): Promise<{ results: { id: string; category: string }[]; providerLabel: string }> => {
    const token = await getAuthToken();
    if (!token) {
      throw new Error('会话尚未就绪，请稍后再试。');
    }
    const res = await fetch('/api/ai/categorize-import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ items }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      results?: { id: string; category: string }[];
      providerLabel?: string;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'AI 批量分类请求失败，请稍后重试。');
    }
    return {
      results: Array.isArray(data.results) ? data.results : [],
      providerLabel: data.providerLabel || activeProviderSummary,
    };
  };

  const handleCommitImportedTransactions = async (
    inputs: TransactionInput[],
    options: {
      createSafetyBackup: boolean;
      fileNames: string[];
      onProgress: (done: number, total: number) => void;
    },
  ): Promise<{ importedCount: number; skippedCount: number; firstError?: string }> => {
    const total = inputs.length;
    if (total === 0) {
      return { importedCount: 0, skippedCount: 0 };
    }

    if (options.createSafetyBackup && (transactionsRef.current.length > 0 || budgets.length > 0)) {
      const token = await getAuthToken();
      if (token) {
        const fileSummary =
          options.fileNames.length > 0
            ? options.fileNames.slice(0, 2).join('、') +
              (options.fileNames.length > 2 ? ` 等 ${options.fileNames.length} 个文件` : '')
            : `${total} 笔账单`;
        await fetch('/api/backups', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            trigger: 'pre_restore',
            note: `账单导入前自动保护（${fileSummary}）`.slice(0, 120),
            transactions: transactionsRef.current,
            budgets,
          }),
        })
          .then(() => refreshBackups())
          .catch(() => {
            // Do not block import if safety snapshot fails transiently
          });
      }
    }

    let importedCount = 0;
    let skippedCount = 0;
    let firstError: string | undefined;

    if (user) {
      const batchSize = 8;
      for (let i = 0; i < total; i += batchSize) {
        const chunk = inputs.slice(i, i + batchSize);
        const settled = await Promise.allSettled(
          chunk.map((item) => createFirestoreTransaction(user.uid, { ...item, source: 'import' })),
        );
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled') {
            importedCount += 1;
          } else {
            skippedCount += 1;
            if (!firstError) {
              firstError =
                outcome.reason instanceof Error
                  ? outcome.reason.message
                  : String(outcome.reason || '云端写入被拒绝。');
            }
          }
        }
        options.onProgress(Math.min(i + chunk.length, total), total);

        // Fail fast if the very first batch is 100% rejected (e.g. Firestore rules or auth issue)
        if (i === 0 && importedCount === 0 && skippedCount === chunk.length) {
          skippedCount = total;
          break;
        }
      }
      return { importedCount, skippedCount, firstError };
    }

    const now = new Date().toISOString();
    const created: Transaction[] = [];
    for (let i = 0; i < total; i += 1) {
      const validated = validateTransactionInput({ ...inputs[i], source: 'import' });
      if (!validated.ok || !validated.data) {
        skippedCount += 1;
        if (!firstError) {
          firstError = validated.errors.join('；') || '账单字段校验未通过。';
        }
      } else {
        const clean = validated.data;
        created.push({
          id: `imp_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          userId: 'sandbox',
          ...clean,
          createdAt: now,
          updatedAt: now,
        });
        importedCount += 1;
      }
      if ((i + 1) % 25 === 0 || i + 1 === total) {
        options.onProgress(i + 1, total);
      }
    }

    if (created.length > 0) {
      setTransactions((prev) => [...created, ...prev]);
    }

    return { importedCount, skippedCount, firstError };
  };

  return (
    <div className="min-h-screen text-[#24211E] flex">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        authLoading={authLoading}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeTab={activeTab}
          selectedMonth={selectedMonth}
          onChangeMonth={setSelectedMonth}
          onOpenNewModal={() => {
            setEditingTx(null);
            setModalOpen(true);
          }}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-7xl w-full mx-auto">
          {bannerError && (
            <div
              role="alert"
              className="mb-6 px-4 py-3 bg-[#FBF0ED] border border-[#ECCAC2] rounded-xl flex items-start justify-between gap-4 text-xs text-[#9C3F2C]"
            >
              <div className="space-y-1.5">
                <p className="leading-relaxed">{bannerError.message}</p>
                {(bannerError.switchToLocalhostUrl || bannerError.consoleSettingsUrl) && (
                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    {bannerError.switchToLocalhostUrl && (
                      <a
                        href={bannerError.switchToLocalhostUrl}
                        className="font-semibold text-[#7E3122] underline hover:text-[#24211E]"
                      >
                        切换到 {bannerError.switchToLocalhostUrl}
                      </a>
                    )}
                    {bannerError.consoleSettingsUrl && (
                      <a
                        href={bannerError.consoleSettingsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#7E3122] underline hover:text-[#24211E]"
                      >
                        打开 Firebase 授权域名设置
                      </a>
                    )}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                className="font-medium text-[#7E3122] underline shrink-0"
              >
                关闭
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              transactions={transactions}
              budgets={budgets}
              selectedMonth={selectedMonth}
              activeProviderSummary={activeProviderSummary}
              onEdit={(tx) => {
                setEditingTx(tx);
                setModalOpen(true);
              }}
              onDelete={handleDeleteTransaction}
              onQuickAiSubmit={(text, image) => executeAiBookkeeping(text, false, image)}
              onTranscribeAudio={handleTranscribeAudio}
              onOpenAiTab={() => setActiveTab('ai')}
              onOpenSettingsTab={() => setActiveTab('settings')}
              onOpenNewModal={() => {
                setEditingTx(null);
                setModalOpen(true);
              }}
            />
          )}

          {activeTab === 'ai' && (
            <AiAssistantView
              messages={chatMessages}
              loading={aiLoading}
              activeProviderSummary={activeProviderSummary}
              onSendMessage={handleSendChatMessage}
              onTranscribeAudio={handleTranscribeAudio}
              onOpenSettingsTab={() => setActiveTab('settings')}
            />
          )}

          {activeTab === 'import' && (
            <BillImportView
              existingTransactions={transactions}
              selectedMonth={selectedMonth}
              activeProviderSummary={activeProviderSummary}
              isSignedIn={Boolean(user)}
              onAiCategorizeBatch={handleAiCategorizeImport}
              onCommitImport={handleCommitImportedTransactions}
              onOpenOverview={() => setActiveTab('overview')}
            />
          )}

          {activeTab === 'budgets' && (
            <BudgetsView
              transactions={transactions}
              budgets={budgets}
              selectedMonth={selectedMonth}
              onSaveBudget={handleSaveBudget}
            />
          )}

          {activeTab === 'mcp' && (
            <McpApiView
              apiKeys={apiKeys}
              activeTestToken={sandboxToken}
              getPlaygroundToken={getAuthToken}
              onCreateKey={handleCreateApiKey}
              onRevokeKey={handleRevokeApiKey}
              onAfterExternalMutation={pullInboundMutations}
            />
          )}

          {activeTab === 'backups' && (
            <BackupsView
              transactions={transactions}
              budgets={budgets}
              backups={backups}
              policy={backupPolicy}
              loading={backupsLoading}
              isSignedIn={Boolean(user)}
              onRefresh={refreshBackups}
              onCreateBackup={handleCreateBackup}
              onFetchBackupSnapshot={handleFetchBackupSnapshot}
              onDeleteBackup={handleDeleteBackup}
              onRestoreSnapshot={handleRestoreSnapshot}
            />
          )}

          {activeTab === 'settings' && (
            <AiSettingsView
              settings={aiSettings}
              envStatus={aiEnvStatus}
              loading={aiSettingsLoading}
              onRefresh={refreshAiSettings}
              onSaveSettings={handleSaveAiSettings}
              onTestConnectivity={handleTestAiConnectivity}
            />
          )}
        </main>
      </div>

      <TransactionModal
        open={modalOpen}
        editing={editingTx}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
        }}
        onSubmit={handleSaveTransaction}
      />
    </div>
  );
}
