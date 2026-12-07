// Token de sessão mantido apenas em memória JS (nunca em localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export interface ApiError extends Error {
  status?: number;
  isTimeout?: boolean;
  isHtmlResponse?: boolean;
  isProxySessionExpired?: boolean;
  details?: any;
}

export async function probeApiHealth(): Promise<boolean> {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok || !ct.includes('application/json')) return false;
    const j = await r.json();
    return j?.status === 'ok';
  } catch {
    return false;
  }
}

function makeApiError(
  message: string,
  extra: Partial<Omit<ApiError, 'name' | 'message' | 'stack'>> = {}
): ApiError {
  const err = new Error(message) as ApiError;
  Object.assign(err, extra);
  return err;
}

export async function apiFetch<T = any>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
    });
  } catch (fetchErr: any) {
    if (fetchErr?.name === 'AbortError') {
      throw makeApiError(
        'O tempo limite da solicitação foi atingido. Verifique se o documento já aparece em Recentes ou tente novamente.',
        { isTimeout: true }
      );
    }
    throw fetchErr;
  }

  const rawText = await res.text();
  const trimmed = rawText.trimStart();
  const looksLikeHtml =
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  let parsedBody: any = null;
  if (rawText && !looksLikeHtml) {
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = null;
    }
  }

  if (!res.ok) {
    let message = parsedBody?.error;
    let isProxySessionExpired = false;
    if (!message) {
      if (looksLikeHtml) {
        const serverAlive = await probeApiHealth();
        isProxySessionExpired = !serverAlive;
        message = isProxySessionExpired
          ? 'Sua sessão no navegador expirou. Recarregue a página para continuar.'
          : 'O servidor estava reiniciando no momento do envio. Tente novamente.';
      } else if (res.status === 502 || res.status === 503 || res.status === 504) {
        message = 'O servidor estava reiniciando no momento da solicitação. Tente novamente.';
      } else {
        message = `Erro na requisição (${res.status})`;
      }
    }
    throw makeApiError(message, {
      status: res.status,
      isHtmlResponse: looksLikeHtml,
      isProxySessionExpired,
      details: parsedBody || {},
    });
  }

  if (looksLikeHtml || parsedBody === null) {
    if (looksLikeHtml) {
      const serverAlive = await probeApiHealth();
      const isProxySessionExpired = !serverAlive;
      throw makeApiError(
        isProxySessionExpired
          ? 'Sua sessão no navegador expirou. Recarregue a página para continuar.'
          : 'Conexão instável durante o envio. Tente novamente.',
        {
          status: res.status,
          isHtmlResponse: true,
          isProxySessionExpired,
        }
      );
    }
    throw makeApiError('Resposta inválida do servidor ao processar a solicitação.', {
      status: res.status,
    });
  }

  return parsedBody as T;
}

export async function downloadAuthorizedFile(url: string, filename: string): Promise<void> {
  const headers = new Headers();
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  let res = await fetch(url, { headers });
  let contentType = res.headers.get('content-type') || '';

  if (contentType.includes('text/html') || res.status === 502 || res.status === 503 || res.status === 504) {
    const alive = await probeApiHealth();
    if (alive) {
      res = await fetch(url, { headers });
      contentType = res.headers.get('content-type') || '';
    }
  }

  if (!res.ok || contentType.includes('text/html')) {
    let msg = `Erro ao baixar arquivo (${res.status})`;
    try {
      const text = await res.text();
      if (text.trimStart().startsWith('{')) {
        const j = JSON.parse(text);
        if (j.error) msg = j.error;
      } else if (contentType.includes('text/html')) {
        msg = 'Sua sessão no navegador expirou. Recarregue a página e tente baixar novamente.';
      }
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}
