export class FrameQueue {
  private active = 0;
  private waiting = new Set<() => void>();

  private readonly slots: number;

  constructor(slots: number) {
    this.slots = slots;
  }

  async run<T>(
    end: number,
    signal: AbortSignal,
    capture: () => Promise<T>,
  ): Promise<T> {
    const check = () => {
      if (signal.aborted) throw Error("视觉步骤已停止");
      if (Date.now() >= end) throw Error("视觉步骤等待超时");
    };
    check();
    if (this.slots && this.active >= this.slots) {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          this.waiting.delete(grant);
        };
        const grant = () => {
          cleanup();
          this.active++;
          resolve();
        };
        const cancel = () => {
          cleanup();
          reject(Error(signal.aborted ? "视觉步骤已停止" : "视觉步骤等待超时"));
        };
        const timer = setTimeout(cancel, Math.max(1, end - Date.now()));
        this.waiting.add(grant);
        signal.addEventListener("abort", cancel, { once: true });
      });
    } else this.active++;
    try {
      check();
      return await capture();
    } finally {
      this.active--;
      this.waiting.values().next().value?.();
    }
  }
}
