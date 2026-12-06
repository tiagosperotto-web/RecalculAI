// Token de sessão mantido apenas em memória JS (nunca em localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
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
      const err = new Error(
        'O tempo limite da solicitação foi atingido. Verifique se o registro já aparece na lista ou tente novamente.'
      ) as Error & { status?: number; isTimeout?: boolean; details?: any };
      err.isTimeout = true;
      throw err;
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
    if (!message) {
      if (looksLikeHtml) {
        message =
          res.status === 502 || res.status === 503 || res.status === 504
            ? 'O servidor estava reiniciando ou indisponível no momento do envio. Aguarde alguns segundos e tente novamente.'
            : `O servidor retornou uma página HTML inesperada (HTTP ${res.status}). Recarregue a página e tente novamente.`;
      } else {
        message = `Erro na requisição (${res.status})`;
      }
    }
    const err = new Error(message) as Error & {
      status?: number;
      details?: any;
    };
    err.status = res.status;
    err.details = parsedBody || {};
    throw err;
  }

  if (looksLikeHtml || parsedBody === null) {
    const err = new Error(
      looksLikeHtml
        ? 'O servidor respondeu com uma página HTML em vez de JSON (possível reinício temporário do servidor ou sessão expirada no navegador). Recarregue a página, entre novamente e reenvie o documento.'
        : 'Resposta inválida do servidor ao processar a solicitação.'
    ) as Error & { status?: number; details?: any };
    err.status = res.status;
    throw err;
  }

  return parsedBody as T;
}

export async function downloadAuthorizedFile(url: string, filename: string): Promise<void> {
  const headers = new Headers();
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(url, { headers });
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || contentType.includes('text/html')) {
    let msg = `Erro ao baixar arquivo (${res.status})`;
    try {
      const text = await res.text();
      if (text.trimStart().startsWith('{')) {
        const j = JSON.parse(text);
        if (j.error) msg = j.error;
      } else if (contentType.includes('text/html')) {
        msg = 'O servidor retornou HTML em vez do arquivo solicitado (possível sessão expirada ou reinício).';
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
