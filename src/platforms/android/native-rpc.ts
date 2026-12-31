declare global { var PipimaoNative: { postMessage(message: string): void }; }
type Pending = { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout>; abort?: () => void; signal?: AbortSignal };
const pending = new Map<string, Pending>();
let sequence = 0;
export function receiveNative(message: { id: string; value?: any; error?: string }) {
  const item = pending.get(message.id); if (!item) return;
  pending.delete(message.id); clearTimeout(item.timer);
  if (item.abort) item.signal?.removeEventListener('abort', item.abort);
  message.error ? item.reject(Error(message.error)) : item.resolve(message.value);
}
export function native<T = any>(method: string, data: unknown = {}, signal?: AbortSignal, timeout = 30000): Promise<T> {
  if (signal?.aborted) return Promise.reject(Error('脚本已停止'));
  const id = String(++sequence);
  return new Promise((resolve, reject) => {
    const cancel = () => {
      const item = pending.get(id); if (!item) return;
      pending.delete(id); clearTimeout(item.timer); signal?.removeEventListener('abort', cancel);
      PipimaoNative.postMessage(JSON.stringify({ id: 'cancel-' + id, method: 'cancel', data: { id } }));
      reject(Error(signal?.aborted ? '脚本已停止' : '原生操作超时，结果需核对；不会重试'));
    };
    pending.set(id, { resolve, reject, timer: setTimeout(cancel, timeout), abort: cancel, signal });
    signal?.addEventListener('abort', cancel, { once: true });
    PipimaoNative.postMessage(JSON.stringify({ id, method, data }));
  });
}
