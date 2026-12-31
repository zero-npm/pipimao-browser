import type { SubmitFormStep } from "./scripts.ts";
import {
  generateRandomInput,
  normalizeRandomSettings,
} from "./random-input.ts";
export type RuntimeValues = Record<string, string>;
function storeExtractedText(values: RuntimeValues,key:string,text:string){
  const value=text.trim();
  parseRuntimeValues({...values,[key]:value});
  values[key]=value;
  return `已保存运行变量 ${key}（${value.length} 字）`;
}
function compareRuntimeValue(values:RuntimeValues,key:string,operator:string,expected:string){
  if(!Object.hasOwn(values,key))return false;
  const value=values[key];
  if(operator==="exists")return true;
  if(operator==="eq")return value===expected;
  if(operator==="contains")return value.includes(expected);
  if(!value.trim() || !Number.isFinite(Number(value)))throw Error("运行变量不是有效数字："+key);
  if(operator==="gt")return Number(value)>Number(expected);
  if(operator==="lt")return Number(value)<Number(expected);
  throw Error("变量比较方式无效");
}
export async function runVariableStep(step:import("./advanced-scripts.ts").AdvancedStep,values:RuntimeValues,read:()=>Promise<string>,signal:AbortSignal){
  signal.throwIfAborted();
  const key=String(step.params.variable);
  if(step.type==="if-variable")return compareRuntimeValue(values,key,String(step.params.operator),String(step.params.expected));
  const text=await read();
  signal.throwIfAborted();
  return storeExtractedText(values,key,text);
}
export function parseRuntimeValues(input: unknown): RuntimeValues {
  if (input == null) return Object.create(null);
  if (
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length > 50
  )
    throw Error("运行变量无效，最多50项");
  const result: RuntimeValues = Object.create(null);
  let total = 0;
  for (const [key, value] of Object.entries(input)) {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(key) ||
      ["constructor", "prototype", "__proto__"].includes(key) ||
      typeof value !== "string" ||
      value.length > 5000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
    )
      throw Error("运行变量名称或内容无效");
    total += value.length;
    if (total > 50000) throw Error("运行变量合计超过50000字");
    result[key] = value;
  }
  return result;
}
export function bindFormValues(
  step: SubmitFormStep,
  values: RuntimeValues,
): SubmitFormStep {
  return {
    ...step,
    inputs: step.inputs.map((field) => {
      if (!field.binding) return { ...field };
      if (!Object.hasOwn(values, field.binding))
        throw Error("缺少运行变量：" + field.binding);
      return {
        ...field,
        value: values[field.binding],
        secret: field.secret || /password/i.test(field.binding),
      };
    }),
  };
}
export function resolveFormValues(
  step: SubmitFormStep,
  values: RuntimeValues,
  choose: (upper: number) => number,
): { step: SubmitFormStep; outputs: RuntimeValues } {
  const staged = parseRuntimeValues(values),
    outputs: RuntimeValues = Object.create(null);
  let size = 0;
  const inputs = step.inputs.map((field) => {
    let result = { ...field };
    if (field.mode === "keep") return result;
    if (field.mode === "random" && (field.control ?? "input") === "input") {
      const settings = normalizeRandomSettings(field.random),
        value = generateRandomInput(settings, choose);
      result = { ...field, mode: "fixed", value };
      const key = String(settings.saveAs || "");
      if (key) {
        parseRuntimeValues({ ...staged, [key]: value });
        staged[key] = value;
        outputs[key] = value;
        if (/password/i.test(key)) result.secret = true;
      }
    } else if (field.binding) {
      if (!Object.hasOwn(staged, field.binding))
        throw Error("缺少运行变量：" + field.binding);
      result = {
        ...field,
        value: staged[field.binding],
        values: undefined,
        mode: "fixed",
        secret: field.secret || /password/i.test(field.binding),
      };
    }
    size +=
      result.value.length +
      (result.values?.reduce((sum, v) => sum + v.length, 0) || 0);
    if (size > 50000) throw Error("表单运行内容合计超过50000字");
    return result;
  });
  return { step: { ...step, inputs }, outputs };
}
