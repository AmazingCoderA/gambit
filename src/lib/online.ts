import { io, type Socket } from 'socket.io-client';

let socket: Socket | null = null;

/** Shared Socket.IO connection. In development Vite proxies /socket.io to the Node server. */
export function getSocket(): Socket {
  if (!socket) {
    socket = io({
      autoConnect: true,
      reconnection: true,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
    });
  }
  return socket;
}

export class OnlineError extends Error {}

interface AckResponse<T> {
  ok: boolean;
  error?: string;
  data?: T;
  room?: T;
}

/** Promise wrapper around Socket.IO acknowledgements with a friendly timeout. */
export function request<T = unknown>(event: string, payload?: unknown, timeoutMs = 8000): Promise<T> {
  const s = getSocket();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new OnlineError('Сервер не отвечает. Проверьте подключение.')), timeoutMs);
    const callback = (response: AckResponse<T> | T | undefined) => {
      clearTimeout(timer);
      if (response && typeof response === 'object' && 'ok' in (response as Record<string, unknown>)) {
        const res = response as AckResponse<T>;
        if (!res.ok) {
          reject(new OnlineError(res.error || 'Не удалось выполнить действие'));
          return;
        }
        resolve((res.data ?? res.room ?? res) as T);
      } else {
        resolve(response as T);
      }
    };
    try {
      s.timeout(timeoutMs + 500).emit(event, payload, (err: Error | null, response: AckResponse<T> | T) => {
        if (err) {
          clearTimeout(timer);
          reject(new OnlineError('Сервер не отвечает. Проверьте подключение.'));
          return;
        }
        callback(response);
      });
    } catch {
      clearTimeout(timer);
      reject(new OnlineError('Нет соединения с сервером'));
    }
  });
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Что-то пошло не так';
}
