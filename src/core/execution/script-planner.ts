import { parseScriptConfig, scriptPlan } from "../../shared/scripts.ts";
import type { ScriptConfig, ScriptStep } from "../../shared/scripts.ts";
import { isAdvanced, controlledPositions } from "../../shared/advanced-scripts.ts";
import type { PreparedGroup, PreparedNode } from "../../shared/prepared-scripts.ts";
export const localScriptLimits = { fileBytes: 1024 * 1024, totalBytes: 4 * 1024 * 1024, files: 32, depth: 8, visits: 10000 };
export interface ScriptFiles {
  load(file: string, parent: string | undefined, timeout: number, signal: AbortSignal): Promise<{key: string; config: ScriptConfig; filePath: string; name?: string; bytes?: number}>;
  plugin(file: string, parent: string | undefined, signal: AbortSignal, timeout: number): Promise<{code: string; filePath: string}>;
}
const abortCheck = (signal: AbortSignal) => { if (signal.aborted) throw Error("脚本已停止"); };
export async function preparePortableScript(config: ScriptConfig, stepId: string | undefined, signal: AbortSignal, files: ScriptFiles): Promise<PreparedGroup> {
  const checked = parseScriptConfig(config), selected = scriptPlan(checked, stepId),
    hasLocal = !!checked.global.beforeEach || !!checked.global.afterEach || selected.some(step => step.type === "run-local-script" || isAdvanced(step));
  const plugins = new Map<string, {code: string; filePath: string}>();
  const loaded = new Map<string, {key: string; config: ScriptConfig; filePath: string; name?: string; bytes?: number}>();
  let totalBytes = 0, positions = 0;
  async function load(file: string, parent: string | undefined, timeout: number) {
    const result = await files.load(file, parent, timeout, signal);
    if (!loaded.has(result.key)) {
      if (loaded.size + plugins.size >= localScriptLimits.files) throw Error("单次运行最多引用32个脚本文件");
      totalBytes += result.bytes ?? new TextEncoder().encode(JSON.stringify(result.config)).length;
      if (totalBytes > localScriptLimits.totalBytes) throw Error("引用文件总大小不能超过4 MiB");
      loaded.set(result.key, result);
    }
    return loaded.get(result.key)!;
  }
  async function group(
    current: ScriptConfig,
    nodes: ScriptStep[],
    depth: number,
    parent: string | undefined,
    ancestors: Set<string>,
    suppressHooks = false,
  ): Promise<PreparedGroup> {
    abortCheck(signal);
    const hooks: Pick<PreparedGroup,'beforeEach'|'afterEach'> = {};
    if(!suppressHooks)for(const key of ['beforeEach','afterEach'] as const){
      const hook=current.global[key];
      if(!hook)continue;
      if(depth>=localScriptLimits.depth)throw Error('前后置脚本嵌套不能超过8层');
      if(hook.kind==='step'){
        const selected=current.steps.find(s=>s.id===hook.stepId);
        if(!selected)throw Error((key==='beforeEach'?'每项执行前':'每项执行后')+'：引用的列表脚本项已删除');
        const item={...selected,enabled:true};
        scriptPlan({...current,steps:[item]});
        hooks[key]=await group({...current,global:{...current.global,cycles:1,startDelayMs:undefined,cycleDelayMs:undefined}},[item],depth+1,parent,ancestors,true);
        hooks[key]!.fileName=key==='beforeEach'?'前置脚本项':'后置脚本项';
      }else{
        const file=await load(hook.filePath,parent,current.global.timeoutMs);
        if(ancestors.has(file.key))throw Error('前后置脚本存在循环文件引用');
        const chain=new Set(ancestors);chain.add(file.key);
        const child=await group(file.config,candidates(file.config),depth+1,file.filePath,chain,true);
        child.fileName=file.name||file.filePath.split(/[\\/]/).pop()||file.filePath;
        child.filePath=file.filePath;hooks[key]=child;
      }
    }
    const prepared: PreparedNode[] = [];
    let cost = 0;
    for (const step of nodes) {
      if (hasLocal && ++positions > localScriptLimits.visits)
        throw Error("本地脚本展开超过10000项限制");
      const node: PreparedNode = {
        step,
        position: current.steps.findIndex((s) => s.id === step.id) + 1,
      };
      const reference =
        step.type === "run-local-script"
          ? step.filePath
          : isAdvanced(step) &&
              ["change-script", "new-window"].includes(step.type)
            ? String(step.params.filePath)
            : "";
      async function linked(reference: string) {
        if (depth >= localScriptLimits.depth)
          throw Error("本地脚本嵌套不能超过8层");
        const file = await load(reference, parent, step.timeoutMs ?? current.global.timeoutMs);
        if (ancestors.has(file.key)) throw Error("本地脚本存在循环引用");
        const chain = new Set(ancestors);
        chain.add(file.key);
        const child = await group(
          file.config,
          candidates(file.config),
          depth + 1,
          file.filePath,
          chain,
          suppressHooks,
        );
        child.fileName = file.name || file.filePath.split(/[\\/]/).pop() || file.filePath;
        child.filePath = file.filePath;
        return child;
      }
      if (reference) node.child = await linked(reference);
      if (
        isAdvanced(step) &&
        ["if-text", "if-number", "if-time", "if-variable", "if-visual"].includes(step.type)
      ) {
        node.branches = {};
        if (step.params.thenFile)
          node.branches.yes = await linked(String(step.params.thenFile));
        if (step.params.elseFile)
          node.branches.no = await linked(String(step.params.elseFile));
      }
      if (isAdvanced(step) && step.type === "run-plugin") {
        const plugin = await files.plugin(String(step.params.filePath), parent, signal, step.timeoutMs ?? current.global.timeoutMs),
          key = plugin.filePath.toLowerCase();
        if (!plugins.has(key)) {
          if (loaded.size + plugins.size >= localScriptLimits.files)
            throw Error("单次运行最多引用32个脚本文件");
          totalBytes += new TextEncoder().encode(plugin.code).length;
          if (totalBytes > localScriptLimits.totalBytes)
            throw Error("引用文件总大小不能超过4 MiB");
          plugins.set(key, plugin);
        }
        node.plugin = plugins.get(key);
      }
      cost +=
        (1 + (hooks.beforeEach?.cost || 0) + (hooks.afterEach?.cost || 0) +
          (node.child?.cost || 0) +
          Math.max(
            node.branches?.yes?.cost || 0,
            node.branches?.no?.cost || 0,
          )) *
        (step.repeat ?? 1);
      prepared.push(node);
      if (hasLocal && cost > localScriptLimits.visits)
        throw Error("本地脚本展开超过10000项限制");
    }
    const perRootCycle = depth === 0 ? cost : cost * current.global.cycles;
    if (perRootCycle > 100000) throw Error("单轮展开超过100000项限制");
    if (hasLocal && perRootCycle > localScriptLimits.visits)
      throw Error("含本地脚本的单轮运行最多展开10000项（含嵌套循环）");
    return { config: current, nodes: prepared, cost: cost * current.global.cycles, ...hooks };
  }
  function candidates(current: ScriptConfig) {
    scriptPlan(current);
    const positions = controlledPositions(current.steps);
    const nodes = current.steps.filter((s, i) => s.enabled || positions.has(i));
    for (const s of nodes)
      scriptPlan({ ...current, steps: [{ ...s, enabled: true }] });
    return nodes;
  }
  return group(
    {
      ...checked,
      global: { ...checked.global, cycles: stepId ? 1 : checked.global.cycles },
    },
    stepId ? selected : candidates(checked),
    0,
    undefined,
    new Set(),
  );
}
