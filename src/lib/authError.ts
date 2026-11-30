export interface FormattedAuthError {
  message: string;
  switchToLocalhostUrl?: string;
  consoleSettingsUrl?: string;
}

export interface BrowserLocationLike {
  protocol: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  hash: string;
}

function extractAuthErrorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) {
      return code;
    }
  }
  if (error instanceof Error) {
    const match = error.message.match(/\((auth\/[a-z0-9-]+)\)/i);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

/**
 * Formats Firebase Auth sign-in errors into actionable Simplified Chinese messages.
 * Returns null when the user intentionally closed or cancelled the popup.
 */
export function formatFirebaseAuthError(
  error: unknown,
  location: BrowserLocationLike,
  projectId: string,
): FormattedAuthError | null {
  const code = extractAuthErrorCode(error);

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return null;
  }

  if (code === 'auth/popup-blocked') {
    return {
      message: '浏览器拦截了 Google 登录弹窗，请允许当前站点弹出窗口后重试。',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      message: '连接 Google 登录服务失败，请检查网络连接或代理设置后重试。',
    };
  }

  if (code === 'auth/unauthorized-domain') {
    const host = location.hostname || '当前域名';
    const consoleSettingsUrl = projectId
      ? `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/authentication/settings`
      : undefined;

    if (host === '127.0.0.1' || host === '0.0.0.0') {
      const protocol = location.protocol === 'https:' ? 'https:' : 'http:';
      const portPart = location.port ? `:${location.port}` : '';
      const switchToLocalhostUrl = `${protocol}//localhost${portPart}${location.pathname}${location.search}${location.hash}`;
      return {
        message: `当前访问地址（${host}）未在 Firebase 授权域名白名单中。本地运行请改用 http://localhost${portPart} 访问，或在 Firebase Console 的 Authentication → Settings → Authorized domains 中添加 ${host}。`,
        switchToLocalhostUrl,
        consoleSettingsUrl,
      };
    }

    return {
      message: `当前域名（${host}）未在 Firebase 授权域名白名单中。请前往 Firebase Console → Authentication → Settings → Authorized domains 添加「${host}」后重试。`,
      consoleSettingsUrl,
    };
  }

  return {
    message: error instanceof Error && error.message ? error.message : 'Google 登录失败，请稍后重试。',
  };
}
