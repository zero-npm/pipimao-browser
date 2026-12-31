export const WORLD = 1313;
export function bounded<T>(
  promise: Promise<T>,
  deadline: number,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Error("脚本已停止"));
      return;
    }
    const done = (callback: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      callback();
    };
    const abort = () => done(() => reject(Error("脚本已停止")));
    const timer = setTimeout(
      () => done(() => reject(Error("网页操作超时"))),
      Math.max(1, deadline - Date.now()),
    );
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => done(() => resolve(value)),
      (error) => done(() => reject(error)),
    );
  });
}
