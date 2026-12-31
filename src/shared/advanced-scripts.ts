import type { ScriptStep } from "./scripts.ts";
import { normalizeScriptUrl } from "./navigation.ts";
import { compileRandomInput } from "./random-input.ts";
import { isVision, unpackTemplate, validateVision, type VisionType } from "./vision.ts";
export type AdvancedType =
  | "ai-page-operation"
  | VisionType
  | "change-script"
  | "run-plugin"
  | "if-text"
  | "wait-text"
  | "capture-text"
  | "if-variable"
  | "if-time"
  | "if-number"
  | "captcha"
  | "compare-click"
  | "replace-text"
  | "pause-script"
  | "stop-script"
  | "new-window"
  | "delay"
  | "go-back"
  | "go-forward"
  | "click-image"
  | "script-info"
  | "script-notice"
  | "control-enable"
  | "reset-limit"
  | "fill-random";
export interface ExecutionOptions {
  timeoutMs?: number;
  onError?: "stop" | "continue" | "pause";
  waitMs?: number | null;
  repeat?: number;
  limit?: number | null;
}
export interface AdvancedStep extends ExecutionOptions {
  id: string;
  type: AdvancedType;
  enabled: boolean;
  delayMs: number | null;
  params: Record<string, string | number | boolean | null>;
}
export interface AdvancedField {
  key: string;
  label: string;
  kind:
    "text" | "textarea" | "number" | "boolean" | "select" | "script" | "plugin";
  value: string | number | boolean | null;
  required?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  options?: [string, string][];
  maxLength?: number;
}
const text = (
  key: string,
  label: string,
  required = false,
  kind: AdvancedField["kind"] = "text",
): AdvancedField => ({ key, label, kind, value: "", required });
const num = (
  key: string,
  label: string,
  value: number,
  min = -1000,
  max = 1000,
  integer = true,
): AdvancedField => ({ key, label, kind: "number", value, min, max, integer });
const bool = (key: string, label: string, value = false): AdvancedField => ({
  key,
  label,
  kind: "boolean",
  value,
});
const range = [
  text("after", "范围起点文字（之后，选填）"),
  text("before", "范围终点文字（之前，选填）"),
];
const branches = [
  text("thenFile", "条件成立时执行（选填）", false, "script"),
  text("elseFile", "条件不成立时执行（选填）", false, "script"),
];
const region = {...text("region", "网页选区（左、上、宽、高，百分比）"),value:"0,0,100,100"};
const tolerance = num("tolerance","RGB 各通道允许色差",4,0,255);
const poll = num("pollMs","截图间隔（毫秒）",1000,250,60000);
const recognition: AdvancedField[] = [
  {key:"source",label:"识别目标",kind:"select",value:"color",options:[["color","颜色或多点颜色"],["template","图像模板"]]},
  region,{...text("color","目标颜色"),value:"#FF0000"},text("offsets","辅助色点（dx,dy,#RRGGBB；多点用英文分号分隔）"),
  {...text("template","图像模板"),maxLength:22000}, num("scale","模板起始缩放（%）",100,25,300),
  {...num("scaleEnd","模板截止缩放（%，选填）",100,25,300),value:null},
  num("referenceWidth","模板取样时视口宽度（像素，0 使用固定像素）",0,0,16384),bool("relativeScale","随视口宽度缩放模板"),
  tolerance,
];
const comparison: AdvancedField[] = [
  ...range,
  num("index", "数值序号（0随机，负数倒数）", 1),
  {
    key: "operator",
    label: "比较方式",
    kind: "select",
    value: "gt",
    options: [
      ["lt", "小于"],
      ["eq", "等于"],
      ["gt", "大于"],
    ],
  },
  num("value", "比较数值", 0, -1e15, 1e15, false),
];
export const advancedCatalog: Record<
  AdvancedType,
  { name: string; hint: string; fields: AdvancedField[] }
> = {
  "ai-page-operation":{name:"AI 页面操作",hint:"按目标读取当前页面并逐步操作，使用设置中的 AI API。截图模式需视觉模型。部分操作后出错会停止供核对。",fields:[
    {...text("goal","让 AI 完成的操作目标",true,"textarea"),maxLength:6000},
    text("successText","完成时应出现的页面文字（选填）"),
    num("maxActions","最多操作步数",8,1,30),
    num("settleMs","操作后等待（毫秒）",700,100,10000),
    bool("screenshot","发送网页截图并允许坐标点击（需视觉模型）")
  ]},

  "read-color":{name:"读取像素颜色",hint:"从当前网页取色，保存为 #RRGGBB，可供后续变量判断使用。",fields:[num("x","横坐标（%）",50,0,100,false),num("y","纵坐标（%）",50,0,100,false),{...text("variable","变量名",true),value:"pixelColor"}]},
  "if-visual":{name:"判断颜色或图片",hint:"检查指定区域，按是否存在匹配目标选择子脚本。",fields:[...recognition,...branches]},
  "wait-visual":{name:"等待颜色或图片",hint:"按设定间隔重新取帧，直到目标出现或消失。",fields:[...recognition,{key:"state",label:"等待条件",kind:"select",value:"present",options:[["present","出现"],["absent","消失"]]},poll]},
  "click-visual":{name:"识别颜色或图片并点击",hint:"默认只点击唯一目标。连续两帧复核位置，每次执行最多派发一次点击。",fields:[...recognition,num("index","匹配序号（0 要求唯一）",0,0,100),bool("confirmGone","点击后等待目标消失"),text("confirmColor","点击后选区应出现的颜色（选填）"),text("confirmText","点击后应出现的网页文字（选填）"),poll]},
  "wait-region":{name:"等待画面变化或稳定",hint:"只比较选区内像素，忽略容差以内的变化。",fields:[region,tolerance,{key:"state",label:"等待条件",kind:"select",value:"changed",options:[["changed","画面变化"],["stable","画面连续稳定"]]},num("stableMs","需稳定时长（毫秒）",1500,250,60000),poll]},
  "read-region":{name:"读取画面文字或数值",hint:"用本机 OCR 读取选区到变量。数值模式要求选区内恰有一个数字。",fields:[region,bool("numeric","只取数值"),{...text("variable","变量名",true),value:"regionText"}]},
  "change-script": {
    name: "脚本替换",
    hint: "执行选定 JSON 脚本集，替换当前组剩余步骤及轮次；结束后返回上一级。",
    fields: [text("filePath", "替换脚本集", true, "script")],
  },
  "run-plugin": {
    name: "执行插件",
    hint: "明文JS在独立沙箱运行。参考兼容模式调用main(...参数)，提供zd页面快照、表单回写与脚本接口；不解密插件包，不支持退出整个应用或整页HTML替换。",
    fields: [
      text("filePath", "插件文件", true, "plugin"),
      text("argument", "插件参数（选填）", false, "textarea"),
      {key:'compatibility',label:'插件接口',kind:'select',value:'pipimao',options:[['pipimao','皮皮猫 api（现有插件）'],['zd','参考 zd/main 接口（明文插件）']]},
      bool('allowNetwork','允许兼容插件通过当前窗口会话及代理发起HTTP请求'),
      bool('allowWindows','允许兼容插件管理本应用窗口（含关闭和代理设置）'),
    ],
  },
  "if-text": {
    name: "判断文字出现",
    hint: "立即判断可见文字；分号分隔多个关键词，满足任一个即可。留空的分支不执行动作。",
    fields: [
      text("text", "判断文字", true),
      ...range,
      bool("caseSensitive", "区分大小写"),
      ...branches,
    ],
  },
  "wait-text": {
    name: "等待页面文字",
    hint: "检查当前页的可见文字，分号分隔多个关键词。可等待任一个出现，或等所有关键词消失。需要重新获取静态网页时，请添加刷新步骤。",
    fields: [
      text("text", "等待文字", true), ...range, bool("caseSensitive", "区分大小写"),
      {key:"state",label:"等待条件",kind:"select",value:"present",options:[["present","文字出现"],["absent","文字消失"]]},
      num("pollMs","检查间隔（毫秒）",500,100,60000),
    ],
  },
  "capture-text": {
    name:"提取文字到变量",
    hint:"将指定范围的可见文字存入本次运行的变量，可用于表单或条件分支。留空边界会读取整页，单个变量最多 5000 字。",
    fields:[...range,text("variable","变量名",true)],
  },
  "if-variable": {
    name:"判断运行变量",
    hint:"按运行变量选择子脚本。数值比较需要双方都是有效数字。",
    fields:[text("variable","变量名",true),
      {key:"operator",label:"变量比较",kind:"select",value:"exists",options:[["exists","已设置"],["eq","文字等于"],["contains","包含文字"],["gt","数值大于"],["lt","数值小于"]]},
      text("expected","比较值"),...branches],
  },
  "if-time": {
    name: "判断本地时间",
    hint: "达到指定时间执行成立分支；支持 YYYY-MM-DD HH:mm:ss、HH:mm:ss 和 +HH:mm:ss（相对本次运行开始）。",
    fields: [text("time", "比较时间", true), ...branches],
  },
  "if-number": {
    name: "判断数值",
    hint: "在可见文字范围内提取数值；没有数值走不成立分支，边界缺失报错。",
    fields: [...comparison, ...branches],
  },
  captcha: {
    name: "验证码识别",
    hint: "图片采用 OCR 候选加人工确认；可见文字可按范围读取、校验唯一数字串后自动填写。不读取隐藏字段，不自动提交。",
    fields: [
      {
        key: "recognition",
        label: "验证码来源与处理",
        kind: "select",
        value: "image-review",
        options: [
          ["image-review", "图片识别后确认"],
          ["text-auto", "可见文字自动填写"],
          ["text-review", "可见文字确认后填写"],
        ],
      },
      { ...text("textAfter", "验证码文字起点（之后）"), value: "验证码：" },
      text("textBefore", "验证码文字终点（之前，选填）"),
      num("codeLength", "验证码数字位数", 4, 3, 8),
      num("imageIndex", "图片序号（0随机，负数倒数）", 1),
      text("imageAfter", "图片之后起点（选填）"),
      text("imageBefore", "图片之前终点（选填）"),
      num("inputIndex", "输入框序号（负数倒数）", 1),
      text("inputAfter", "输入框之后起点（选填）"),
      text("inputBefore", "输入框之前终点（选填）"),
      bool("ocr", "使用本机 OCR 提供候选（仍需确认）"),
    ],
  },
  "fill-random": {
    name: "填写随机内容",
    hint: "定位可编辑输入框，只填写不提交。普通模式按随机部分长度生成；自定义格式可用 [a-z]{4}、[0-9]{2,4}、{文字:3}。填写回查成功后才继续。",
    fields: [
      num("inputIndex", "输入框序号（负数倒数）", 1),
      ...range,
      {
        key: "mode",
        label: "随机内容类型",
        kind: "select",
        value: "letters",
        options: [
          ["text", "随机文字"],
          ["digits", "随机数字"],
          ["letters", "随机字母"],
          ["mixed", "字母和数字"],
          ["format", "自定义格式"],
        ],
      },
      num("minLength", "随机部分最短长度", 6, 1, 1000),
      num("maxLength", "随机部分最长长度", 6, 1, 1000),
      {
        key: "letterCase",
        label: "字母大小写",
        kind: "select",
        value: "lower",
        options: [
          ["lower", "小写字母"],
          ["upper", "大写字母"],
          ["mixed", "大小写混合"],
        ],
      },
      text("characters", "自定义文字字符集（选填）"),
      bool("nonzero", "首位不为0（数字模式）"),
      {
        ...text("pattern", "自定义格式", false, "textarea"),
        value: "pp_[a-z]{6}[0-9]{4}",
        maxLength: 1000,
      },
      text("prefix", "固定前缀（选填）"),
      text("suffix", "固定后缀（选填）"),
      { ...text("saveAs", "保存到运行变量（选填）"), maxLength: 64 },
    ],
  },
  "compare-click": {
    name: "数值判断点击",
    hint: "根据数值比较结果点击对应文字；空分支不点击。",
    fields: [
      ...comparison,
      text("trueText", "成立时点击文字", true),
      text("falseText", "不成立时点击文字（选填）"),
    ],
  },
  "replace-text": {
    name: "文字替换",
    hint: "替换可见 DOM 文本，保留节点、事件和表单；不向网页源码注入 HTML。序号留空替换所有，0随机，负数倒数。",
    fields: [
      text("oldText", "原文字", true),
      text("newText", "替换为（可留空）"),
      { ...num("index", "替换序号（选填）", 1), value: null },
    ],
  },
  "pause-script": {
    name: "暂停脚本",
    hint: "暂停在本项之后，点击继续后执行下一项；停止或关闭标签会取消。",
    fields: [bool("notify", "暂停时通知")],
  },
  "stop-script": {
    name: "停止脚本",
    hint: "结束本标签的整个父子执行链，后续步骤不再执行。",
    fields: [bool("notify", "停止时通知")],
  },
  "new-window": {
    name: "新建窗口",
    hint: "新建独立账号标签，父列表继续。可配置 UA、代理与绑定脚本；开启立即运行后在新标签独立执行。",
    fields: [
      text("name", "窗口名称（选填）"),
      text("ua", "User Agent（选填）"),
      text("proxy", "代理地址（选填）"),
      text("url", "打开网址（留空搜索首页）"),
      text("filePath", "绑定脚本集（选填）", false, "script"),
      bool("runNow", "立即运行绑定脚本", true),
      bool("background", "后台打开", true),
    ],
  },
  delay: {
    name: "延时",
    hint: "等待指定时长后继续；等待中可以停止。",
    fields: [num("durationMs", "延时时长（毫秒）", 1000, 0, 86400000)],
  },
  "go-back": {
    name: "后退",
    hint: "回到上一条浏览记录并等待完成；无记录时报错。",
    fields: [],
  },
  "go-forward": {
    name: "前进",
    hint: "进入下一条浏览记录并等待完成；无记录时报错。",
    fields: [],
  },
  "click-image": {
    name: "点击图片",
    hint: "按可见图片顺序选择并点击图片链接；范围边界只有填写后才参与定位。",
    fields: [...range, num("index", "图片序号（0随机，负数倒数）", 1)],
  },
  "script-info": {
    name: "脚本说明",
    hint: "在列表和运行记录中展示说明，不修改网页。",
    fields: [text("text", "说明内容", false, "textarea")],
  },
  "script-notice": {
    name: "脚本通知",
    hint: "显示应用内通知，并尝试发送桌面通知；系统未授予通知权限时仍有应用内记录。",
    fields: [text("text", "通知内容（选填）", false, "textarea")],
  },
  "control-enable": {
    name: "启用禁用脚本",
    hint: "影响当前组的后续执行和轮次；序号从1开始，以空格分隔，留空影响整组；不修改已保存配置。",
    fields: [
      text("targets", "脚本序号（选填）"),
      {
        key: "mode",
        label: "更改为",
        kind: "select",
        value: "disable",
        options: [
          ["disable", "禁用"],
          ["enable", "启用"],
          ["toggle", "反转状态"],
        ],
      },
    ],
  },
  "reset-limit": {
    name: "重置限制次数",
    hint: "清除当前组本次运行的各项累计执行次数，使达到限制的步骤可以再次执行；不重置循环轮次。",
    fields: [],
  },
};
export function isAdvanced<T extends { type: string }>(
  step: T,
): step is T & { type: AdvancedType; params: AdvancedStep["params"] } {
  return Object.hasOwn(advancedCatalog, step.type);
}
export function createAdvancedStep(
  type: AdvancedType,
  id: string,
): AdvancedStep {
  return {
    id,
    type,
    enabled: true,
    delayMs: null,
    ...(type==="ai-page-operation"?{timeoutMs:60000,onError:"stop" as const}:{}),
    params: Object.fromEntries(
      advancedCatalog[type].fields.map((f) => [f.key, f.value]),
    ),
  };
}
export function parseAdvancedStep(raw: any): AdvancedStep {
  const def = advancedCatalog[raw.type as AdvancedType];
  if (
    !def ||
    !raw.params ||
    typeof raw.params !== "object" ||
    Array.isArray(raw.params)
  )
    throw Error("脚本参数无效");
  const step = createAdvancedStep(raw.type, raw.id);
  step.enabled = raw.enabled;
  if (typeof step.enabled !== "boolean") throw Error("启用状态无效");
  const delay = raw.delayMs ?? null;
  if (
    delay !== null &&
    (!Number.isInteger(delay) || delay < 0 || delay > 60000)
  )
    throw Error("执行前等待需为0–60000整数");
  step.delayMs = delay;
  for (const f of def.fields) {
    const value = raw.params[f.key] === undefined ? f.value : raw.params[f.key];
    if (f.kind === "boolean") {
      if (typeof value !== "boolean") throw Error(f.label + "无效");
    } else if (f.kind === "number") {
      if (value === null && f.value === null) {
      } else if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        (f.integer && !Number.isInteger(value)) ||
        value < (f.min ?? -Infinity) ||
        value > (f.max ?? Infinity)
      )
        throw Error(f.label + "超出允许范围");
    } else if (
      typeof value !== "string" ||
      value.length >
        (f.maxLength ??
          (f.kind === "textarea"
            ? 10000
            : f.kind === "script" || f.kind === "plugin"
              ? 4096
              : 500)) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
    )
      throw Error(f.label + "无效或过长");
    if (f.options && !f.options.some(([key]) => key === value))
      throw Error(f.label + "选项无效");
    step.params[f.key] =
      typeof value === "string" && f.kind !== "textarea" ? value.trim() : value;
  }
  if(isVision(step.type) && step.params.template)unpackTemplate(String(step.params.template));
  if (step.type === "captcha" && step.params.inputIndex === 0)
    throw Error("输入框序号不能为0");
  if (step.type === "fill-random") {
    if (step.params.inputIndex === 0) throw Error("输入框序号不能为0");
    if (
      step.params.saveAs &&
      (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(String(step.params.saveAs)) ||
        ["constructor", "prototype", "__proto__"].includes(
          String(step.params.saveAs),
        ))
    )
      throw Error("运行变量名称无效");
    if (step.params.mode !== "format" || step.params.pattern)
      compileRandomInput(step.params);
  }
  if (
    step.type === "control-enable" &&
    step.params.targets &&
    !/^\d+(?:\s+\d+)*$/.test(String(step.params.targets))
  )
    throw Error("脚本序号需以空格分隔");
  if (step.type === "new-window") {
    normalizeScriptUrl(String(step.params.url), "https://validation.invalid/");
    if (/[\r\n\u0000]/.test(String(step.params.ua) + String(step.params.proxy)))
      throw Error("UA 或代理地址含控制字符");
    if (step.params.proxy) {
      let proxy: URL;
      try {
        proxy = new URL(
          String(step.params.proxy).includes("://")
            ? String(step.params.proxy)
            : "http://" + step.params.proxy,
        );
      } catch {
        throw Error("代理地址无效");
      }
      if (
        !["http:", "https:", "socks4:", "socks5:"].includes(proxy.protocol) ||
        proxy.username ||
        proxy.password ||
        proxy.pathname !== "/" ||
        proxy.search ||
        proxy.hash
      )
        throw Error(
          "代理需为HTTP/HTTPS/SOCKS服务地址，认证信息请在账号空间设置",
        );
    }
  }
  return step;
}
export function validateAdvancedRun(step: AdvancedStep) {
  if(isVision(step.type))validateVision(step.type,step.params);
  if(["capture-text","if-variable","read-color","read-region"].includes(step.type)){
    const name=String(step.params.variable);
    if(!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(name) || ["constructor","prototype","__proto__"].includes(name))
      throw Error("变量名需以英文字母开头，最多 64 个字符");
    if(step.type==="if-variable" && ["gt","lt"].includes(String(step.params.operator)) &&
       (!String(step.params.expected).trim() || !Number.isFinite(Number(step.params.expected))))throw Error("比较值需要有效数字");
  }
  if (step.type === "fill-random") compileRandomInput(step.params);
  if (
    step.type === "captcha" &&
    step.params.recognition !== "image-review" &&
    !String(step.params.textAfter).trim()
  )
    throw Error("请填写验证码文字起点，防止误取页面数字");
  for (const f of advancedCatalog[step.type].fields)
    if (f.required && !String(step.params[f.key] ?? "").trim())
      throw Error(`请填写${f.label}`);
  if (step.type === "if-time")
    parseLocalTime(String(step.params.time), Date.now());
}
export function advancedFieldVisible(
  type: AdvancedType,
  key: string,
  p: AdvancedStep["params"],
): boolean {
  if(isVision(type)){
    if(["color","offsets"].includes(key))return p.source==="color";
    if(["template","scale","scaleEnd","relativeScale","referenceWidth"].includes(key))return p.source==="template";
    if(key==="stableMs")return p.state==="stable";
  }
  if(type==="if-variable" && key==="expected")return p.operator!=="exists";
  if (type === "fill-random") {
    if (["minLength", "maxLength"].includes(key)) return p.mode !== "format";
    if (key === "letterCase")
      return ["letters", "mixed", "format"].includes(String(p.mode));
    if (key === "characters")
      return ["text", "format"].includes(String(p.mode));
    if (key === "nonzero") return p.mode === "digits";
    if (key === "pattern") return p.mode === "format";
  }
  if (type === "captcha") {
    const image = (p.recognition || "image-review") === "image-review";
    if (["imageIndex", "imageAfter", "imageBefore", "ocr"].includes(key))
      return image;
    if (["textAfter", "textBefore", "codeLength"].includes(key)) return !image;
  }
  return true;
}
export function parseLocalTime(text: string, start: number): number {
  const relative = /^\+(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(text);
  if (relative)
    return (
      start +
      (Number(relative[1]) * 3600 +
        Number(relative[2]) * 60 +
        Number(relative[3])) *
        1000
    );
  const m =
    /^(?:(\d{4})-(\d{2})-(\d{2})[ T])?([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/.exec(
      text,
    );
  if (!m) throw Error("时间格式无效");
  const base = new Date(start),
    year = m[1] ? Number(m[1]) : base.getFullYear(),
    month = m[2] ? Number(m[2]) - 1 : base.getMonth(),
    day = m[3] ? Number(m[3]) : base.getDate();
  const result = new Date(
    year,
    month,
    day,
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
  );
  if (
    result.getFullYear() !== year ||
    result.getMonth() !== month ||
    result.getDate() !== day
  )
    throw Error("日期无效");
  return result.getTime();
}
export function advancedSummary(step: AdvancedStep): string {
  const p = step.params;
  return String(
    p.filePath ||
      p.goal ||
      p.text ||
      p.oldText ||
      p.url ||
      (step.type === "delay"
        ? `${p.durationMs} ms`
        : step.type === "if-time"
          ? p.time
          : step.type === "if-number" || step.type === "compare-click"
            ? `${p.operator} ${p.value}`
            : step.type === "control-enable"
              ? `${p.targets || "全部"} · ${p.mode}`
              : advancedCatalog[step.type].name),
  );
}
export function controlledPositions(steps: ScriptStep[]): Set<number> {
  const set = new Set<number>();
  for (const step of steps)
    if (isAdvanced(step) && step.type === "control-enable") {
      const targets = String(step.params.targets).trim();
      for (const n of targets
        ? targets.split(/\s+/).map(Number)
        : steps.map((_, i) => i + 1)) {
        if (n < 1 || n > steps.length) throw Error("控制脚本序号超出当前列表");
        if (step.params.mode !== "disable") set.add(n - 1);
      }
    }
  return set;
}
