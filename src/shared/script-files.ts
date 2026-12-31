import { parseScriptConfig } from "./scripts.ts";
import type { ScriptConfig } from "./scripts.ts";
import { isAdvanced } from './advanced-scripts.ts';
import { isVision } from './vision.ts';

function portableConfig(raw:unknown) {
  const config=parseScriptConfig(raw);
  for(const [i,step] of config.steps.entries()){
    if(isAdvanced(step) && isVision(step.type) && step.params.source==="template" && !step.params.template)
      throw Error(`第 ${i+1} 项缺少图像模板，请先截取或导入 PNG`);
  }
  return config;
}

export function mapScriptReferences(config: ScriptConfig, resolve: (value: string) => string): ScriptConfig {
  const global={...config.global};
  for(const key of ['beforeEach','afterEach'] as const){const hook=global[key];if(hook?.kind==='file')global[key]={...hook,filePath:resolve(hook.filePath)};}
  return parseScriptConfig({...config,global,steps:config.steps.map(step=>{
    if(step.type==='run-local-script')return {...step,filePath:resolve(step.filePath)};
    if(!isAdvanced(step))return step;
    return {...step,params:Object.fromEntries(Object.entries(step.params).map(([key,value])=>[
      key,['filePath','thenFile','elseFile'].includes(key)&&typeof value==='string'?resolve(value):value,
    ]))};
  })});
}
export function parseScriptFileText(text: string): ScriptConfig {
  let raw: any;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("脚本文件不是有效的 JSON");
  }
  if (raw?.format != null) {
    if (raw.format !== "pipimao-script-set" || raw.version !== 1)
      throw Error("不支持的本地脚本文件格式或版本");
    raw = raw.config;
  }
  return portableConfig(raw);
}
export function serializeScriptFile(
  config: ScriptConfig,
  name: string,
): string {
  const checked = portableConfig(config);
  const text =
    JSON.stringify(
      {
        format: "pipimao-script-set",
        version: 1,
        name: name.slice(0, 100),
        config: checked,
      },
      null,
      2,
    ) + "\n";
  if (new TextEncoder().encode(text).length > 1024 * 1024)
    throw Error("导出脚本超过1 MiB限制");
  return text;
}
