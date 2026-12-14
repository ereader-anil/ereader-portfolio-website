// Strictly in-memory token store (never persisted to localStorage or sessionStorage)
let memoryToken: string | null = null;

export function setAccessToken(token: string | null): void {
  memoryToken = token;
}

export function getAccessToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(path.startsWith('/api') ? path : `/api${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function connectLiveWebSocket(
  onEvent: (event: { type: string; timestamp: string; data: Record<string, unknown> }) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  const token = getAccessToken();
  if (!token) return () => {};

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/live`;

  let ws: WebSocket | null = null;
  let closed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed) return;
    // Pass bearer token via Sec-WebSocket-Protocol rather than URL query string to avoid proxy/log leakage
    ws = new WebSocket(wsUrl, [`prime-auth.${token}`]);
    ws.onopen = () => onStatusChange?.(true);
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data);
        onEvent(parsed);
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      onStatusChange?.(false);
      if (!closed) {
        reconnectTimer = setTimeout(connect, 4000);
      }
    };
    ws.onerror = () => {
      onStatusChange?.(false);
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };
}
