import {windowDefaults} from './window-defaults.mjs';
export const remoteWindowLimit = windowDefaults.remote;
export const windowLimitMessage = (limit: number) =>
  `当前最多可同时打开 ${limit} 个窗口`;

// Keep the last active window in the initial set. Excess definitions stay on
// this device until an open window closes; restoring a definition starts no job.
export function partitionSavedWindows<T extends { id: string }>(
  saved: T[],
  activeId: string,
  limit: number,
) {
  const open = saved.slice(0, limit);
  const active = saved.find((t) => t.id === activeId);
  if (active && !open.includes(active)) open[open.length - 1] = active;
  const selected = new Set(open);
  return { open, parked: saved.filter((t) => !selected.has(t)) };
}
export const parkedWindowNotice = (count: number) =>
  `另有 ${count} 个原窗口已保留，关闭窗口后可依次恢复。`;
