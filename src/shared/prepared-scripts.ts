import type { ScriptConfig, ScriptStep } from "./scripts.ts";
import { isAdvanced } from "./advanced-scripts.ts";
export interface PreparedNode {
  step: ScriptStep;
  position?: number;
  child?: PreparedGroup;
  branches?: { yes?: PreparedGroup; no?: PreparedGroup };
  plugin?: { code: string; filePath: string };
}
export interface PreparedGroup {
  config: ScriptConfig;
  nodes: PreparedNode[];
  fileName?: string;
  filePath?: string;
  cost: number;
  beforeEach?: PreparedGroup;
  afterEach?: PreparedGroup;
}
export function firstPreparedStep(group: PreparedGroup): ScriptStep {
  if(group.beforeEach)return firstPreparedStep(group.beforeEach);
  const node = group.nodes.find(node => node.step.enabled) || group.nodes[0];
  return node.child && ["run-local-script", "change-script"].includes(node.step.type) ? firstPreparedStep(node.child) : node.step;
}
export function materializedConfig(group: PreparedGroup): ScriptConfig {
  const nodes = new Map(group.nodes.map(node => [node.step.id, node]));
  const global={...group.config.global};
  for(const key of ['beforeEach','afterEach'] as const){const hook=global[key];if(hook?.kind==='file'&&group[key]?.filePath)global[key]={...hook,filePath:group[key]!.filePath!};}
  return { ...group.config, global, steps: group.config.steps.map(step => {
    const node = nodes.get(step.id);
    if (!node) return structuredClone(step);
    if (step.type === "run-local-script" && node.child?.filePath) return { ...step, filePath: node.child.filePath };
    if (isAdvanced(step)) {
      const params = { ...step.params };
      if (node.child?.filePath) params.filePath = node.child.filePath;
      if (node.plugin) params.filePath = node.plugin.filePath;
      if (node.branches?.yes?.filePath) params.thenFile = node.branches.yes.filePath;
      if (node.branches?.no?.filePath) params.elseFile = node.branches.no.filePath;
      return { ...step, params };
    }
    return structuredClone(step);
  }) };
}
