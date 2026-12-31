import type { PreparedGroup } from '../../shared/prepared-scripts.ts';
import type { ScriptStep } from '../../shared/scripts.ts';
import { stepName } from '../../shared/scripts.ts';
import { scriptEngine } from '../../shared/script-routing.ts';
import { ScriptHaltError } from '../../shared/script-errors.ts';

export interface AndroidCapabilities {
  browser: boolean;
  isolated: boolean;
  profiles: boolean;
  plugins: boolean;
  legacyDom?: boolean;
  webViewVersion?: string;
}

export function webViewNotice(capabilities: AndroidCapabilities): string | null {
  if (capabilities.isolated || capabilities.legacyDom) return null;
  const provider = ['WebView', capabilities.webViewVersion].filter(Boolean).join(' ');
  return `当前 ${provider} 缺少脚本隔离接口。可以浏览网页、运行网址导航脚本。录制、自动点击和填写表单需要更新 Android 系统 WebView 后重启应用。`;
}

// Ordinary native navigation is available independently of isolated DOM execution.
export function validateAndroidBrowserStep(step: ScriptStep, capabilities: AndroidCapabilities) {
  if (scriptEngine(step) !== 'browser') return;
  if (['new-window','navigate-url','reload-page','go-back','go-forward'].includes(step.type)) return;
  if (capabilities.legacyDom && (step.type === 'click-text' || step.type === 'submit-form')) return;
  if (!capabilities.isolated)
    throw new ScriptHaltError(`“${stepName(step)}”需要 WebView 隔离执行接口。请更新 Android 系统 WebView 后重启应用。`);
  if (step.type === 'run-plugin' && !capabilities.plugins)
    throw new ScriptHaltError('当前 WebView 不支持独立插件环境，请更新内核；未开始任务');
}

export function validateAndroidPlan(plan: PreparedGroup, capabilities: AndroidCapabilities) {
  const seen = new Set<PreparedGroup>();
  function visit(group?: PreparedGroup) {
    if (!group || seen.has(group)) return;
    seen.add(group);
    visit(group.beforeEach);
    visit(group.afterEach);
    for (const node of group.nodes) {
      validateAndroidBrowserStep(node.step, capabilities);
      visit(node.child);
      visit(node.branches?.yes);
      visit(node.branches?.no);
    }
  }
  visit(plan);
}
