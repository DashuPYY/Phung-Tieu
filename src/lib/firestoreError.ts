const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export type FirestoreOpType = 'create' | 'update' | 'delete' | 'list' | 'get' | 'write';

export interface SanitizedFirestoreErrorInfo {
  error: string;
  operationType: FirestoreOpType;
  path: string | null;
  authState: {
    signedIn: boolean;
    emailVerified: boolean;
  };
}

export function sanitizeFirestorePath(path: string | null): string | null {
  if (!path) return null;
  return path
    .replace(/^users\/[^/]+/, 'users/[REDACTED_UID]')
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
}

export function sanitizeErrorText(raw: string): string {
  return raw.replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
}

export function formatFirestoreErrorMessage(
  error: unknown,
  operationType: FirestoreOpType,
): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
    return '云端账本权限校验未通过，请确认已使用已验证邮箱的 Google 账号登录后重试。';
  }
  if (raw.includes('unavailable') || raw.includes('offline')) {
    return '云端账本服务暂时不可达，请检查网络或代理连接后重试。';
  }
  const opLabels: Record<FirestoreOpType, string> = {
    create: '写入',
    update: '更新',
    delete: '删除',
    list: '查询列表',
    get: '读取',
    write: '同步',
  };
  return `云端数据${opLabels[operationType] ?? '操作'}失败，请稍后重试。`;
}

export function reportAndFormatFirestoreError(
  error: unknown,
  operationType: FirestoreOpType,
  path: string | null,
  authState: { signedIn: boolean; emailVerified: boolean },
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: SanitizedFirestoreErrorInfo = {
    error: sanitizeErrorText(rawMessage),
    operationType,
    path: sanitizeFirestorePath(path),
    authState,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(formatFirestoreErrorMessage(error, operationType));
}
