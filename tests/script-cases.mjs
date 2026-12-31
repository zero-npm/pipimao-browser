import { localFileCases } from "./local-file-ui.mjs";
import { advancedCases } from "./advanced-ui.mjs";
import { randomInputCases } from "./random-input-ui.mjs";
import { formControlCases } from "./form-controls-ui.mjs";
import {
  advancedCatalog,
  createAdvancedStep,
} from "../src/shared/advanced-scripts.ts";
import { navigateCases } from "./navigate-ui.mjs";
import { reloadCases } from "./reload-ui.mjs";
import {
  createClickTextStep,
  createSubmitFormStep,
  createFormInput,
  createDefaultScriptConfig,
  createReloadPageStep,
  createNavigateUrlStep,
  createRunLocalScriptStep,
} from "../src/shared/scripts.ts";
const range = (after = "", before = "") => ({ mode: "between", after, before });
const click = (patch = {}) => ({
  ...createClickTextStep("click"),
  text: "执行目标",
  ...patch,
});
const form = (patch = {}) => ({
  ...createSubmitFormStep("form"),
  text: "确认提交",
  inputs: [{ ...createFormInput(1), value: "新账号" }],
  ...patch,
});
const config = (steps) => ({
  ...createDefaultScriptConfig(),
  global: { intervalMs: 0, timeoutMs: 650, cycles: 1, onError: "stop" },
  steps: Array.isArray(steps) ? steps : [steps],
});
export const scriptCases = [];
function add(id, title, step, expected = {}, setup = {}, extra = {}) {
  scriptCases.push({
    id,
    title,
    phase: "runtime",
    config: config(step),
    setup,
    expected: { status: "completed", ...expected },
    ...extra,
  });
}
function c(id, title, patch = {}, expected = {}, setup = {}, extra = {}) {
  add(
    "CK-" + id,
    title,
    click(patch),
    { clicks: ["top"], submits: [], ...expected },
    setup,
    extra,
  );
}
function f(id, title, patch = {}, expected = {}, setup = {}, extra = {}) {
  add(
    "FM-" + id,
    title,
    form(patch),
    {
      clicks: [],
      submits: ["main"],
      values: expected.status === "failed" ? undefined : { user: "新账号" },
      ...expected,
    },
    setup,
    extra,
  );
}
for (const [id, patch, value, hits, status] of [
  ["first", {}, 0, ["top"], "completed"],
  ["last", {}, 0.999, ["bottom"], "completed"],
  [
    "scope",
    { range: range("区域起点", "区域终点") },
    0.999,
    ["middle"],
    "completed",
  ],
  ["one", { text: "Case Target" }, 0.999, ["case"], "completed"],
  ["missing-range", { range: range("不存在") }, 0, [], "failed"],
  ["missing-appear", { appearText: "不存在" }, 0, [], "failed"],
  ["empty-candidates", { text: "不存在" }, 0, [], "failed"],
])
  c(
    "RANDOM-" + id,
    "随机匹配 " + id,
    { index: 0, ...patch },
    { clicks: hits, status },
    {},
    { randomValue: value },
  );
f(
  "BINDING-success",
  "运行时密码变量不写入模板",
  {
    inputs: [
      {
        ...createFormInput(1),
        binding: "account.password",
        value: "",
        secret: true,
      },
    ],
  },
  { values: { user: "fixture-runtime" } },
  {},
  { values: { "account.password": "fixture-runtime" } },
);
f(
  "BINDING-missing",
  "缺少运行变量阻止填写和提交",
  {
    inputs: [
      {
        ...createFormInput(1),
        binding: "account.password",
        value: "",
        secret: true,
      },
    ],
  },
  { status: "failed", submits: [], inputEvents: 0 },
);
// All 2^3 optional combinations for click, all 2^7 for form/field optional parameters.
for (let bits = 0; bits < 8; bits++) {
  const [appear, after, before] = [0, 1, 2].map((n) => !!(bits & (1 << n)));
  c(
    "COMB-" + bits.toString(2).padStart(3, "0"),
    `选填组合：出现=${+appear}，之后=${+after}，之前=${+before}`,
    {
      appearText: appear ? "页面准备好了" : "",
      range: range(after ? "区域起点" : "", before ? "区域终点" : ""),
    },
    { clicks: [after ? "middle" : "top"] },
  );
}
for (let bits = 0; bits < 128; bits++) {
  const flags = Array.from({ length: 7 }, (_, n) => !!(bits & (1 << n)));
  const [button, index, appear, after, before, fieldAfter, fieldBefore] = flags;
  const patch = {
    text: button ? "确认提交" : "",
    index: index ? 1 : 0,
    appearText: appear ? "页面准备好了" : "",
    range: range(after ? "表单开始" : "", before ? "表单结束" : ""),
    inputs: [
      {
        ...createFormInput(1),
        value: "新账号",
        range: range(
          fieldAfter ? "账号开始" : "",
          fieldBefore ? "账号结束" : "",
        ),
      },
    ],
  };
  f(
    "COMB-" + bits.toString(2).padStart(7, "0"),
    `选填组合：按钮/序号/出现/表单后/表单前/输入后/输入前=${flags.map(Number).join("")}`,
    patch,
  );
}
const fail = { status: "failed", clicks: [], submits: [] };
c("001", "选填全为空白忽略", { appearText: " \t ", range: range("  ", "\t") });
c("002", "只有中英文分号忽略", { appearText: " ; ； ; " });
c("003", "中文分号 OR 命中", { appearText: "不在页面；页面准备好了" });
c("004", "英文分号 OR 命中", { appearText: "不在页面;页面准备好了" });
c("005", "已填写但缺失出现文字阻止点击", { appearText: "缺失前置" }, fail);
c("006", "隐藏前置文字不满足条件", { appearText: "隐藏就绪" }, fail);
c(
  "007",
  "前置文字延迟出现后点击",
  { appearText: "延迟就绪" },
  {},
  { delayedAppear: true },
);
c("008", "出现文字忽略大小写", { appearText: "mixed ready" });
c(
  "009",
  "出现文字区分大小写不命中",
  { appearText: "mixed ready", caseSensitive: true },
  fail,
);
c("010", "目标精确匹配不接受部分文字", { text: "执行" }, fail);
c("011", "目标包含匹配", { text: "执行", match: "contains" });
c("012", "目标忽略大小写", { text: "case target" }, { clicks: ["case"] });
c("013", "目标区分大小写", { text: "case target", caseSensitive: true }, fail);
c(
  "014",
  "目标大小写一致",
  { text: "Case Target", caseSensitive: true },
  { clicks: ["case"] },
);
c("015", "选择第2个可见启用匹配", { index: 2 }, { clicks: ["middle"] });
c("016", "选择最后一个实际匹配", { index: 3 }, { clicks: ["bottom"] });
c("017", "序号超出不回退", { index: 4 }, fail);
c(
  "018",
  "只在起点之后选第2个",
  { range: range("区域起点", ""), index: 2 },
  { clicks: ["bottom"] },
);
c(
  "019",
  "只在终点之前选第2个",
  { range: range("", "区域终点"), index: 2 },
  { clicks: ["middle"] },
);
c("020", "起点缺失不退回整页", { range: range("缺失起点", "") }, fail);
c("021", "终点缺失不退回整页", { range: range("", "缺失终点") }, fail);
c("022", "两端填写但终点缺失", { range: range("区域起点", "缺失终点") }, fail);
c("023", "边界顺序反转", { range: range("区域终点", "区域起点") }, fail);
c("024", "隐藏边界不参与", { range: range("隐藏边界", "") }, fail);
c(
  "025",
  "范围限制后没有第二目标",
  { range: range("区域起点", "区域终点"), index: 2 },
  fail,
);
c(
  "026",
  "前置满足但范围缺失仍不能点",
  { appearText: "页面准备好了", range: range("缺失起点", "") },
  fail,
);
c(
  "027",
  "范围满足但前置缺失仍不能点",
  { appearText: "缺失前置", range: range("区域起点", "区域终点") },
  fail,
);
c(
  "028",
  "范围边界忽略大小写",
  { text: "Case Target", range: range("start edge", "end edge") },
  { clicks: ["case"] },
);
c(
  "029",
  "范围边界区分大小写",
  {
    text: "Case Target",
    range: range("start edge", "end edge"),
    caseSensitive: true,
  },
  fail,
);
c(
  "030",
  "引号反斜杠作为文字匹配",
  { text: '引号" \\ <文字>' },
  { clicks: ["literal"] },
);
c(
  "031",
  "直接文本节点范围",
  { text: "裸目标", range: range("裸开始", "裸结束") },
  { clicks: ["bare"] },
);
c(
  "032",
  "一个文本节点内的前后范围",
  { text: "同节点目标", range: range("同段开始", "同段结束") },
  { clicks: ["inline"] },
);
c(
  "033",
  "跨行内元素的边界文字",
  { text: "嵌套目标", range: range("跨元素开始", "跨元素结束") },
  { clicks: ["nested"] },
);
c("034", "只有隐藏或禁用目标不点击", { text: "不可点" }, fail);
c(
  "035",
  "动态目标出现后点击",
  { text: "延迟按钮" },
  { clicks: ["delayed"] },
  { delayedTarget: true },
);
for (const [id, title, patch, expected, setup] of [
  ["001", "按钮留空且表单唯一自动确定", { text: "" }, {}, {}],
  [
    "002",
    "按钮和表单序号为空白通过归一化省略",
    { text: " \t ", index: 0 },
    {},
    {},
  ],
  ["003", "多个表单按钮唯一自动确定", {}, {}, { multipleForms: true }],
  ["004", "多个表单无条件不猜测", { text: "" }, fail, { multipleForms: true }],
  ["005", "显式正序优先", { index: 2 }, {}, { multipleForms: true }],
  ["006", "显式倒序选择主表单", { index: -2 }, {}, { multipleForms: true }],
  [
    "007",
    "指定错误表单不回退按钮",
    { index: 1 },
    { ...fail, values: { user: "原账号" } },
    { multipleForms: true },
  ],
  ["008", "表单序号越界", { index: 4 }, fail, { multipleForms: true }],
  ["009", "按钮包含匹配", { text: "确认", match: "contains" }, {}, {}],
  ["010", "按钮精确匹配拒绝部分文字", { text: "确认" }, fail, {}],
  [
    "011",
    "按钮区分大小写",
    { text: "submit main", caseSensitive: true },
    fail,
    { latinButton: true },
  ],
  ["012", "按钮忽略大小写", { text: "submit main" }, {}, { latinButton: true }],
  [
    "013",
    "多个表单同名按钮有歧义",
    {},
    fail,
    { multipleForms: true, duplicateFormButton: true },
  ],
  ["014", "多个按钮无文字有歧义", { text: "" }, fail, { extraButton: true }],
  ["015", "多个按钮使用文字指定", {}, {}, { extraButton: true }],
  ["016", "没有form不填不提交", {}, fail, { noForms: true }],
  ["017", "没有提交按钮的原生表单", { text: "" }, {}, { noButton: true }],
  [
    "018",
    "空按钮配置不能绕过禁用按钮",
    { text: "" },
    fail,
    { disabledButton: true },
  ],
  ["019", "已填按钮文字遇禁用按钮等待", {}, fail, { disabledButton: true }],
  [
    "020",
    "空按钮配置不能绕过隐藏按钮",
    { text: "" },
    fail,
    { hiddenButton: true },
  ],
  [
    "021",
    "输入列表为空提交当前值",
    { inputs: [] },
    { values: { user: "原账号" } },
    {},
  ],
  [
    "022",
    "输入为空并保留当前值",
    { inputs: [{ ...createFormInput(1), value: "" }] },
    { values: { user: "原账号" } },
    {},
  ],
  [
    "023",
    "输入为空并清空可选输入",
    { keepEmpty: false, inputs: [createFormInput(1)] },
    { values: { user: "" } },
    { userOptional: true },
  ],
  [
    "024",
    "清空必填项拒绝提交",
    { keepEmpty: false, inputs: [createFormInput(1)] },
    { ...fail, values: { user: "" } },
    {},
  ],
  [
    "025",
    "输入空白是实际值不当作留空",
    { inputs: [{ ...createFormInput(1), value: "  " }] },
    { values: { user: "  " } },
    {},
  ],
  [
    "026",
    "负输入框序号定位末尾",
    { inputs: [{ ...createFormInput(-1), value: "备注新值" }] },
    { values: { user: "原账号", note: "备注新值" } },
    {},
  ],
  [
    "027",
    "输入框序号越界不改任何值",
    { inputs: [{ ...createFormInput(5), value: "不能填" }] },
    { ...fail, values: { user: "原账号" } },
    {},
  ],
  [
    "028",
    "重复定位同一输入框拒绝执行",
    { inputs: [createFormInput(1), createFormInput(1)] },
    { ...fail, values: { user: "原账号" } },
    {},
  ],
  [
    "029",
    "下拉框按value选择",
    { inputs: [{ ...createFormInput(3), value: "b" }] },
    { values: { user: "原账号", zone: "b" } },
    {},
  ],
  [
    "030",
    "非法下拉值在填其他字段前拒绝",
    {
      inputs: [
        { ...createFormInput(1), value: "不能写" },
        { ...createFormInput(3), value: "missing" },
      ],
    },
    { ...fail, values: { user: "原账号" } },
    {},
  ],
  [
    "031",
    "禁用下拉值拒绝提交",
    { inputs: [{ ...createFormInput(3), value: "blocked" }] },
    fail,
    {},
  ],
  [
    "032",
    "文字和多行原样填写",
    { inputs: [{ ...createFormInput(4), value: '一行\n"二行"\\<b>原样</b>' }] },
    { values: { user: "原账号", note: '一行\n"二行"\\<b>原样</b>' } },
    {},
  ],
  [
    "033",
    "密码隐藏开关不改变填入值",
    {
      inputs: [
        { ...createFormInput(2), value: "fixture-secret", secret: true },
      ],
    },
    { values: { user: "原账号", pass: "fixture-secret" } },
    {},
  ],
  [
    "034",
    "输入框范围为空白忽略",
    {
      inputs: [
        { ...createFormInput(1), value: "新账号", range: range(" \t ", "  ") },
      ],
    },
    {},
    {},
  ],
  [
    "035",
    "单起点选择密码",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "新密码",
          range: range("密码开始", ""),
        },
      ],
    },
    { values: { user: "原账号", pass: "新密码" } },
    {},
  ],
  [
    "036",
    "单终点选择账号",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "新账号",
          range: range("", "账号结束"),
        },
      ],
    },
    {},
    {},
  ],
  [
    "037",
    "两端范围选择密码",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "新密码",
          range: range("密码开始", "密码结束"),
        },
      ],
    },
    { values: { user: "原账号", pass: "新密码" } },
    {},
  ],
  [
    "038",
    "输入框起点缺失阻止整项",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "不能写",
          range: range("缺失起点", ""),
        },
      ],
    },
    { ...fail, values: { user: "原账号" } },
    {},
  ],
  [
    "039",
    "输入框终点缺失阻止整项",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "不能写",
          range: range("", "缺失终点"),
        },
      ],
    },
    { ...fail, values: { user: "原账号" } },
    {},
  ],
  [
    "040",
    "输入框范围反转阻止整项",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "不能写",
          range: range("密码结束", "账号开始"),
        },
      ],
    },
    fail,
    {},
  ],
  [
    "041",
    "输入框序号在范围内计数",
    {
      inputs: [
        {
          ...createFormInput(-1),
          value: "新密码",
          range: range("账号开始", "密码结束"),
        },
      ],
    },
    { values: { user: "原账号", pass: "新密码" } },
    {},
  ],
  [
    "042",
    "输入框范围不能跨到其他表单",
    {
      index: 2,
      inputs: [
        {
          ...createFormInput(1),
          value: "不能写",
          range: range("外部输入开始", "外部输入结束"),
        },
      ],
    },
    fail,
    { multipleForms: true },
  ],
  [
    "043",
    "直接文本标签之间定位账号",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "新账号",
          range: range("账 号：", "密 码："),
        },
      ],
    },
    {},
    { bareLabels: true },
  ],
  [
    "044",
    "直接文本标签后定位密码",
    {
      inputs: [
        {
          ...createFormInput(1),
          value: "新密码",
          range: range("密 码：", "控件结束"),
        },
      ],
    },
    { values: { user: "原账号", pass: "新密码" } },
    { bareLabels: true },
  ],
  [
    "045",
    "前置条件缺失不填值",
    { appearText: "缺失前置" },
    { ...fail, values: { user: "原账号" } },
    {},
  ],
  ["046", "前置条件中英文分号忽略", { appearText: " ;； " }, {}, {}],
  ["047", "前置条件全空白忽略", { appearText: " \t " }, {}, {}],
  ["048", "前置条件OR命中", { appearText: "不存在；页面准备好了" }, {}, {}],
  ["049", "前置文字只有隐藏内容", { appearText: "隐藏就绪" }, fail, {}],
  [
    "050",
    "前置条件延迟出现",
    { appearText: "延迟就绪" },
    {},
    { delayedAppear: true },
  ],
  [
    "051",
    "前置条件区分大小写",
    { appearText: "mixed ready", caseSensitive: true },
    fail,
    {},
  ],
  ["052", "表单范围起点缺失", { range: range("缺失起点", "") }, fail, {}],
  ["053", "表单范围终点缺失", { range: range("", "缺失终点") }, fail, {}],
  ["054", "表单范围反转", { range: range("表单结束", "表单开始") }, fail, {}],
  ["055", "表单范围为空白忽略", { range: range("  ", " \t ") }, {}, {}],
  [
    "056",
    "不能使用表单内部起点选择整个表单",
    { range: range("账号开始", "表单结束") },
    fail,
    {},
  ],
  ["057", "网站取消beforeinput后不提交", {}, fail, { cancelInput: true }],
  [
    "058",
    "网站异步回滚输入不重填",
    {},
    { ...fail, inputEvents: 1 },
    { resetInput: true },
  ],
  ["059", "网站移除控件不提交", {}, fail, { removeInput: true }],
  ["060", "网站原生校验失败不提交", {}, fail, { invalidEmail: true }],
  [
    "061",
    "网站novalidate按页面规则提交",
    {},
    {},
    { invalidEmail: true, noValidate: true },
  ],
  [
    "062",
    "外部form关联输入框按页面顺序填入",
    { inputs: [{ ...createFormInput(-1), value: "外部新值" }] },
    { values: { user: "原账号", external: "外部新值" } },
    { externalInput: true },
  ],
  [
    "063",
    "提交按钮有名为requestSubmit的控件仍可提交",
    {},
    {},
    { shadowMethod: true },
  ],
])
  f(id, title, patch, expected, setup);
for (const type of ["click", "form"]) {
  const base = type === "click" ? click() : form();
  const prefix = type === "click" ? "GC" : "GF";
  add(
    prefix + "-001",
    "循环2轮按配置执行",
    base,
    {
      clicks: type === "click" ? ["top", "top"] : [],
      submits: type === "form" ? ["main", "main"] : [],
    },
    {},
    { global: { cycles: 2 } },
  );
  add(
    prefix + "-002",
    "禁用首项跳过并执行下一项",
    [{ ...base, enabled: false }, click({ id: "next", text: "Case Target" })],
    { clicks: ["case"], submits: [] },
  );
  add(
    prefix + "-003",
    "出错停止不执行后续",
    [
      { ...base, appearText: "缺失前置" },
      click({ id: "next", text: "Case Target" }),
    ],
    { status: "failed", clicks: [], submits: [], failures: 1 },
    {},
    { global: { onError: "stop" } },
  );
  add(
    prefix + "-004",
    "出错继续执行下一项并保留失败状态",
    [
      { ...base, appearText: "缺失前置" },
      click({ id: "next", text: "Case Target" }),
    ],
    { status: "failed", clicks: ["case"], submits: [], failures: 1 },
    {},
    { global: { onError: "continue" } },
  );
  add(
    prefix + "-005",
    "单项测试不执行全局多轮",
    base,
    {
      clicks: type === "click" ? ["top"] : [],
      submits: type === "form" ? ["main"] : [],
    },
    {},
    { global: { cycles: 3 }, stepId: base.id },
  );
  add(
    prefix + "-006",
    "等待前置时停止不执行后续",
    [
      { ...base, appearText: "缺失前置" },
      click({ id: "next", text: "Case Target" }),
    ],
    { status: "stopped", clicks: [], submits: [] },
    {},
    { stop: "waiting" },
  );
}
add(
  "GL-001",
  "步骤间隔达到配置值",
  [click(), click({ id: "next", text: "Case Target" })],
  { clicks: ["top", "case"], submits: [], minGapMs: 170 },
  {},
  { global: { intervalMs: 200 } },
);
add(
  "GL-002",
  "步骤间隔中停止",
  [click(), click({ id: "next", text: "Case Target" })],
  { status: "stopped", clicks: ["top"], submits: [] },
  {},
  { global: { intervalMs: 800 }, stop: "interval" },
);
add("GL-003", "先提交后点击顺序稳定", [form(), click()], {
  clicks: ["top"],
  submits: ["main"],
  order: ["submit:main", "click:top"],
});
add("GL-004", "先点击后提交顺序稳定", [click(), form()], {
  clicks: ["top"],
  submits: ["main"],
  order: ["click:top", "submit:main"],
});
// Declarative schema validation cases: accepted boundaries are not executed as long-running jobs.
function schema(id, title, cfg, accept = true, expected = {}) {
  scriptCases.push({
    id: "SC-" + id,
    title,
    phase: "schema",
    config: cfg,
    accept,
    expected,
  });
}
let sn = 1;
const sc = (title, mutate, accept = true, expected = {}) => {
  const cfg = config(form());
  mutate(cfg);
  schema(String(sn++).padStart(3, "0"), title, cfg, accept, expected);
};
for (const [field, min, max] of [
  ["intervalMs", 0, 60000],
  ["timeoutMs", 100, 60000],
  ["cycles", 1, 999999],
])
  for (const [value, ok, label] of [
    [min, true, "下界"],
    [max, true, "上界"],
    [min - 1, false, "小于下界"],
    [max + 1, false, "大于上界"],
    [1.5, false, "小数"],
    ["1", false, "字符串"],
  ])
    sc(`全局${field} ${label}`, (c) => (c.global[field] = value), ok);
for (const [field, valid, invalid] of [["onError", "continue", "ignore"]]) {
  sc(`${field}允许选项`, (c) => (c.global[field] = valid));
  sc(`${field}未知选项`, (c) => (c.global[field] = invalid), false);
}
for (const [field, values] of [
  ["index", [-1000, 0, 1000]],
  ["text", ["", "x".repeat(500)]],
  ["appearText", ["", "x".repeat(500)]],
  ["match", ["exact", "contains"]],
  ["caseSensitive", [true, false]],
  ["keepEmpty", [true, false]],
  ["enabled", [true, false]],
])
  for (const value of values)
    sc(
      `表单${field}允许值${typeof value === "string" && value.length > 40 ? "长度" + value.length : JSON.stringify(value)}`,
      (c) => (c.steps[0][field] = value),
    );
for (const [field, value] of [
  ["index", 1001],
  ["index", -1001],
  ["index", 0.5],
  ["text", "x".repeat(501)],
  ["text", "bad\u0000"],
  ["appearText", "x".repeat(501)],
  ["appearText", Array(51).fill("词").join(";")],
  ["match", "regex"],
  ["caseSensitive", "true"],
  ["enabled", 1],
  ["keepEmpty", "false"],
  ["type", "javascript"],
])
  sc(
    `表单${field}拒绝非法${typeof value === "string" && value.length > 40 ? "长度" + value.length : JSON.stringify(value)}`,
    (c) => (c.steps[0][field] = value),
    false,
  );
for (const n of [0, 50, 51])
  sc(
    `输入框数量${n}`,
    (c) =>
      (c.steps[0].inputs = Array.from({ length: n }, (_, i) =>
        createFormInput(i + 1),
      )),
    n <= 50,
  );
for (const [field, values] of [
  ["index", [-1000, -1, 1, 1000]],
  ["value", ["", " ", "多行\n文字", "x".repeat(5000)]],
  ["secret", [true, false]],
])
  for (const value of values)
    sc(
      `输入框${field}允许值${typeof value === "string" && value.length > 40 ? "长度" + value.length : JSON.stringify(value)}`,
      (c) => (c.steps[0].inputs[0][field] = value),
    );
for (const [field, value] of [
  ["index", 0],
  ["index", 1001],
  ["index", -1001],
  ["value", "x".repeat(5001)],
  ["value", 12],
  ["value", "\u0000"],
  ["secret", "true"],
])
  sc(
    `输入框${field}拒绝非法值`,
    (c) => (c.steps[0].inputs[0][field] = value),
    false,
  );
sc(
  "单表单总输入50000字允许",
  (c) =>
    (c.steps[0].inputs = Array.from({ length: 10 }, (_, i) => ({
      ...createFormInput(i + 1),
      value: "x".repeat(5000),
    }))),
);
sc(
  "单表单总输入50001字拒绝",
  (c) =>
    (c.steps[0].inputs = [
      ...Array.from({ length: 10 }, (_, i) => ({
        ...createFormInput(i + 1),
        value: "x".repeat(5000),
      })),
      { ...createFormInput(11), value: "x" },
    ]),
  false,
);
for (const owner of ["step", "field"])
  for (const [name, r, ok] of [
    ["空范围", undefined, true],
    ["后边界", range("开始", ""), true],
    ["前边界", range("", "结束"), true],
    ["两边界", range("开始", "结束"), true],
    ["空白边界", range("  ", "\t"), true],
    ["500字", range("x".repeat(500), ""), true],
    ["501字", range("x".repeat(501), ""), false],
    ["非法模式", { mode: "bad", after: "", before: "" }, false],
    ["非文字边界", range(1, ""), false],
    ["旧版page隐藏值", { mode: "page", after: "旧", before: "旧" }, true],
  ])
    sc(
      `${owner}范围${name}`,
      (c) => ((owner === "step" ? c.steps[0] : c.steps[0].inputs[0]).range = r),
      ok,
    );
for (const n of [0, 100, 101])
  sc(
    `脚本项数量${n}`,
    (c) =>
      (c.steps = Array.from({ length: n }, (_, i) => click({ id: "s" + i }))),
    n <= 100,
  );
sc("重复脚本ID拒绝", (c) => (c.steps = [click(), click()]), false);
sc("未知配置版本拒绝", (c) => (c.version = 2), false);
sc("旧点击项缺少选填字段兼容", (c) => {
  c.steps = [click()];
  delete c.steps[0].range;
  delete c.steps[0].appearText;
});
sc("旧输入项省略secret兼容", (c) => delete c.steps[0].inputs[0].secret);
for (const [value, accept] of [
  [1, true],
  [1000, true],
  [0, true],
  [-1, true],
  [-1001, false],
  [1001, false],
  [1.5, false],
]) {
  const cfg = config(click({ index: value }));
  schema("CK-INDEX-" + value, `点击匹配序号${value}`, cfg, accept);
}
for (const type of ["click-text", "submit-form"])
  for (const cancel of [false, true]) {
    const step = type === "click-text" ? click() : form();
    const edits = [
      { label: "出现文字 1", value: "页面准备好了" },
      {
        label: "范围起点文字 1",
        value: type === "click-text" ? "区域起点" : "表单开始",
      },
      {
        label: "范围终点文字 1",
        value: type === "click-text" ? "区域终点" : "表单结束",
      },
    ];
    scriptCases.push({
      id: `UI-${type}-${cancel ? "cancel" : "save"}`,
      title: `${type} 三个选填字段${cancel ? "取消放弃" : "保存并重开保持"}`,
      phase: "ui",
      config: config(step),
      edits,
      cancel,
      expected: {},
    });
  }
for (const mode of ["empty", "after", "before", "both", "whitespace"]) {
  const after = ["after", "both"].includes(mode)
    ? "区域起点"
    : mode === "whitespace"
      ? "  "
      : "";
  const before = ["before", "both"].includes(mode)
    ? "区域终点"
    : mode === "whitespace"
      ? " \t "
      : "";
  scriptCases.push({
    id: "UI-range-" + mode,
    title: `弹窗范围${mode}保存后自动确定类型`,
    phase: "ui",
    config: config(click()),
    edits: [
      { label: "范围起点文字 1", value: after },
      { label: "范围终点文字 1", value: before },
    ],
    expected: {
      rangeMode: {
        empty: "page",
        after: "after",
        before: "before",
        both: "between",
        whitespace: "page",
      }[mode],
    },
  });
}
for (const secret of [false, true])
  for (const keep of [false, true])
    scriptCases.push({
      id: `UI-form-options-${+secret}${+keep}`,
      title: `表单隐藏显示=${+secret}、保留空值=${+keep}`,
      phase: "ui",
      config: config(form()),
      edits: [
        { label: "隐藏输入内容 1", checked: secret },
        { label: "空内容保留当前值 1", checked: keep },
      ],
      expected: { secret, keepEmpty: keep },
    });

for (const type of ["click-text", "submit-form"]) {
  const step = type === "click-text" ? click() : form();
  const targetLabel =
    type === "click-text" ? "点击文字内容 1" : "提交按钮文字 1";
  for (const match of ["exact", "contains"])
    scriptCases.push({
      id: `UI-${type}-match-${match}`,
      title: `${type} 匹配方式${match}保存`,
      phase: "ui",
      config: config(step),
      edits: [{ label: "匹配方式 1", option: match, path: "steps.0.match" }],
      expected: { paths: { "steps.0.match": match } },
    });
  for (const sensitive of [true, false])
    scriptCases.push({
      id: `UI-${type}-case-${+sensitive}`,
      title: `${type} 区分大小写${sensitive}保存`,
      phase: "ui",
      config: config(step),
      edits: [
        {
          label: "区分大小写 1",
          checked: sensitive,
          path: "steps.0.caseSensitive",
        },
      ],
      expected: { paths: { "steps.0.caseSensitive": sensitive } },
    });
  scriptCases.push({
    id: `UI-${type}-target`,
    title: `${type} 目标文字编辑保存`,
    phase: "ui",
    config: config(step),
    edits: [{ label: targetLabel, value: "更改文字", path: "steps.0.text" }],
    expected: { paths: { "steps.0.text": "更改文字" } },
  });
  scriptCases.push({
    id: `UI-${type}-index`,
    title: `${type} 序号编辑保存`,
    phase: "ui",
    config: config(step),
    edits: [
      {
        label: type === "click-text" ? "匹配序号 1" : "表单序号 1",
        value: type === "click-text" ? "2" : "-1",
        path: "steps.0.index",
      },
    ],
    expected: { paths: { "steps.0.index": type === "click-text" ? 2 : -1 } },
  });
}
for (const [key, label, value] of [
  ["intervalMs", "步骤间隔", 200],
  ["timeoutMs", "查找超时", 1200],
  ["cycles", "循环次数", 3],
  ["startDelayMs", "启动等待（毫秒）", 200],
  ["cycleDelayMs", "轮间额外等待（毫秒）", 350],
  ["failureLimit", "本组失败上限（次）", 2],
  ["onError", "出错时", "continue"],
]) {
  scriptCases.push({
    id: `UI-global-${key}`,
    title: `全局${label}保存`,
    phase: "ui",
    globalEditor: true,
    config: config(click()),
    edits: [
      {
        label,
        [key === "onError" ? "option" : "value"]: String(value),
        numeric: key !== "onError",
        path: "global." + key,
      },
    ],
    expected: { paths: { ["global." + key]: value } },
  });
}
scriptCases.push({id:"UI-step-timeout-and-policy",title:"单项覆盖超时和失败处理",phase:"ui",config:config(click()),
  edits:[{label:"本项操作超时（毫秒）",value:"700",path:"steps.0.timeoutMs"},{label:"本项出错时",option:"pause",path:"steps.0.onError"}],
  expected:{paths:{"steps.0.timeoutMs":700,"steps.0.onError":"pause"}}});
scriptCases.push({
  id: "UI-global-cancel",
  title: "全局配置取消保留原值",
  phase: "ui",
  globalEditor: true,
  cancel: true,
  config: config(click()),
  edits: [{ label: "步骤间隔", value: "300", path: "global.intervalMs" }],
  expected: {},
});
for (const [id, step, edits, paths] of [
  [
    "field-value",
    form(),
    [
      {
        label: "输入框内容 1",
        value: "另一账号",
        path: "steps.0.inputs.0.value",
      },
    ],
    { "steps.0.inputs.0.value": "另一账号" },
  ],
  [
    "field-index",
    form(),
    [{ label: "输入框序号 1", value: "-1", path: "steps.0.inputs.0.index" }],
    { "steps.0.inputs.0.index": -1 },
  ],
  [
    "field-range",
    form(),
    [
      {
        label: "输入框起点 1",
        value: "账号开始",
        path: "steps.0.inputs.0.range.after",
      },
      {
        label: "输入框终点 1",
        value: "账号结束",
        path: "steps.0.inputs.0.range.before",
      },
    ],
    { "steps.0.inputs.0.range.mode": "between" },
  ],
  [
    "field-range-blank",
    form(),
    [
      {
        label: "输入框起点 1",
        value: "  ",
        path: "steps.0.inputs.0.range.after",
      },
      {
        label: "输入框终点 1",
        value: "  ",
        path: "steps.0.inputs.0.range.before",
      },
    ],
    { "steps.0.inputs.0.range.mode": "page" },
  ],
  [
    "appear-delimiters",
    click(),
    [{ label: "出现文字 1", value: " ;； ", path: "steps.0.appearText" }],
    { "steps.0.appearText": " ;； " },
  ],
])
  scriptCases.push({
    id: "UI-" + id,
    title: `弹窗${id}保存重开`,
    phase: "ui",
    config: config(step),
    edits,
    expected: { paths },
  });
for (const [id, step, edits, message, globalEditor] of [
  [
    "click-empty",
    click(),
    [{ label: "点击文字内容 1", value: "" }],
    "请输入要点击的文字",
  ],
  ["click-index", click(), [{ label: "匹配序号 1", value: "-1001" }], "匹配序号"],
  ["form-index", form(), [{ label: "表单序号 1", value: "" }], "表单序号"],
  [
    "field-index",
    form(),
    [{ label: "输入框序号 1", value: "0" }],
    "输入框序号",
  ],
  ["interval", click(), [{ label: "步骤间隔", value: "-1" }], "步骤间隔", true],
  ["timeout", click(), [{ label: "查找超时", value: "99" }], "查找超时", true],
  ["cycles", click(), [{ label: "循环次数", value: "0" }], "循环次数", true],
])
  scriptCases.push({
    id: "UI-invalid-" + id,
    title: `无效${id}不能保存且保留原值`,
    phase: "ui",
    invalid: true,
    globalEditor,
    config: config(step),
    edits,
    expected: { message },
  });
for (const [id, step, extra] of [
  ["empty-text", click({ text: "" }), {}],
  ["space-text", click({ text: "  " }), {}],
  ["disabled-click", click({ enabled: false }), {}],
  ["disabled-form", form({ enabled: false }), {}],
  ["unknown-single", click(), { stepId: "not-exist" }],
  ["disabled-single", form({ enabled: false }), { stepId: "form" }],
])
  scriptCases.push({
    id: "START-" + id,
    title: `启动拒绝${id}且无动作`,
    phase: "reject-start",
    config: config(step),
    expected: { status: "rejected" },
    ...extra,
  });
for (const [title, patch, ok] of [
  ["文字500字", { text: "x".repeat(500) }, true],
  ["文字501字", { text: "x".repeat(501) }, false],
  ["空文字可保存待编辑", { text: "" }, true],
  ["出现文字50词", { appearText: Array(50).fill("词").join(";") }, true],
  ["出现文字51词", { appearText: Array(51).fill("词").join(";") }, false],
  ["精确", { match: "exact" }, true],
  ["包含", { match: "contains" }, true],
  ["未知匹配", { match: "regex" }, false],
  ["区分大小写", { caseSensitive: true }, true],
])
  schema(
    "CLICK-" + scriptCases.length,
    "点击" + title,
    config(click(patch)),
    ok,
  );
for (const [size, ok] of [
  [1, true],
  [80, true],
  [81, false],
])
  schema(
    "ID-" + size,
    `脚本ID长度${size}`,
    config(click({ id: "x".repeat(size) })),
    ok,
  );

for (const [name, value, accept] of [
  ["empty", null, true],
  ["omitted", undefined, true],
  ["zero", 0, true],
  ["positive", 120, true],
  ["max", 60000, true],
  ["negative", -1, false],
  ["too-big", 60001, false],
  ["decimal", 0.5, false],
  ["string", "0", false],
  ["boolean", false, false],
])
  schema(
    "RELOAD-" + name,
    `刷新前等待 ${name}`,
    config({ ...createReloadPageStep("reload"), delayMs: value }),
    accept,
  );
for (const [name, value, expected] of [
  ["empty", "", null],
  ["zero", "0", 0],
  ["positive", "150", 150],
  ["max", "60000", 60000],
])
  scriptCases.push({
    id: "UI-reload-" + name,
    title: `刷新前等待${name}保存重开`,
    phase: "ui",
    config: config(createReloadPageStep("reload")),
    edits: [{ label: "刷新前等待 1", value, path: "steps.0.delayMs" }],
    expected: { paths: { "steps.0.delayMs": expected } },
  });
scriptCases.push({
  id: "UI-reload-cancel",
  title: "刷新等待编辑取消保留原值",
  phase: "ui",
  cancel: true,
  config: config(createReloadPageStep("reload")),
  edits: [{ label: "刷新前等待 1", value: "200", path: "steps.0.delayMs" }],
  expected: {},
});
for (const value of ["-1", "60001", "0.5"])
  scriptCases.push({
    id: "UI-reload-invalid-" + value,
    title: `刷新等待${value}拒绝保存`,
    phase: "ui",
    invalid: true,
    config: config(createReloadPageStep("reload")),
    edits: [{ label: "刷新前等待 1", value }],
    expected: { message: "刷新前等待" },
  });
scriptCases.push(...reloadCases);

for (const [name, value, accept] of [
  ["empty", "", true],
  ["space", "  ", true],
  ["http", "http://example.com/path", true],
  ["https", "https://example.com/", true],
  ["domain", "example.com", true],
  ["root", "/next", true],
  ["dot", "./next", true],
  ["parent", "../next", true],
  ["query", "?x=1", true],
  ["hash", "#part", true],
  ["protocol-relative", "//example.com/", true],
  ["javascript", "javascript:alert(1)", false],
  ["file", "file:///C:/a", false],
  ["data", "data:text/html,x", false],
  ["credentials", "https://u:p@example.com", false],
  ["keywords", "这是搜索词", false],
  ["control", "https://exa\nmple.com", false],
  ["nontext", 3, false],
  ["too-long", "https://example.com/" + "x".repeat(8192), false],
])
  schema(
    "NAV-URL-" + name,
    `进入网址目标${name}`,
    config({ ...createNavigateUrlStep("navigate"), url: value }),
    accept,
  );
for (const [name, value, accept] of [
  ["null", null, true],
  ["zero", 0, true],
  ["positive", 120, true],
  ["max", 60000, true],
  ["negative", -1, false],
  ["overflow", 60001, false],
  ["decimal", 0.5, false],
  ["string", "0", false],
])
  schema(
    "NAV-DELAY-" + name,
    `跳转前等待${name}`,
    config({ ...createNavigateUrlStep("navigate"), delayMs: value }),
    accept,
  );
for (const [name, value] of [
  ["blank", ""],
  ["space", "  "],
  ["relative", " /next "],
  ["absolute", "https://example.com/path"],
])
  scriptCases.push({
    id: "UI-nav-url-" + name,
    title: `进入网址${name}保存重开`,
    phase: "ui",
    config: config(createNavigateUrlStep("navigate")),
    edits: [{ label: "目标网址 1", value, path: "steps.0.url" }],
    expected: { paths: { "steps.0.url": value.trim() } },
  });
for (const [name, value, expected] of [
  ["blank", "", null],
  ["zero", "0", 0],
  ["positive", "150", 150],
  ["max", "60000", 60000],
])
  scriptCases.push({
    id: "UI-nav-delay-" + name,
    title: `跳转前等待${name}保存重开`,
    phase: "ui",
    config: config(createNavigateUrlStep("navigate")),
    edits: [{ label: "跳转前等待 1", value, path: "steps.0.delayMs" }],
    expected: { paths: { "steps.0.delayMs": expected } },
  });
scriptCases.push({
  id: "UI-nav-cancel",
  title: "进入网址编辑取消",
  phase: "ui",
  cancel: true,
  config: config(createNavigateUrlStep("navigate")),
  edits: [
    { label: "目标网址 1", value: "/discard", path: "steps.0.url" },
    { label: "跳转前等待 1", value: "120", path: "steps.0.delayMs" },
  ],
  expected: {},
});
for (const [id, label, value, message] of [
  ["scheme", "目标网址 1", "javascript:alert(1)", "HTTP"],
  ["text", "目标网址 1", "搜索词", "HTTP"],
  ["delay", "跳转前等待 1", "-1", "跳转前等待"],
])
  scriptCases.push({
    id: "UI-nav-invalid-" + id,
    title: `进入网址非法${id}不可保存`,
    phase: "ui",
    invalid: true,
    config: config(createNavigateUrlStep("navigate")),
    edits: [{ label, value }],
    expected: { message },
  });
schema(
  "NAV-URL-max8192",
  "目标网址8192字接受",
  config({
    ...createNavigateUrlStep("navigate"),
    url: "https://example.com/" + "x".repeat(8172),
  }),
  true,
);
schema(
  "NAV-enabled-invalid",
  "进入网址非法启用状态拒绝",
  config({ ...createNavigateUrlStep("navigate"), enabled: "yes" }),
  false,
);
schema(
  "NAV-delay-omitted",
  "进入网址省略等待字段归一化为空",
  config({ ...createNavigateUrlStep("navigate"), delayMs: undefined }),
  true,
);
scriptCases.push(...navigateCases);
const localStep = (patch = {}) => ({
  ...createRunLocalScriptStep("local"),
  filePath: "C:/fixtures/child.json",
  ...patch,
});
for (const [name, value, accept] of [
  ["empty", "", true],
  ["space", "  ", true],
  ["path", "C:/fixtures/child.json", true],
  ["relative", "./child.json", true],
  ["legacy", "old.zds", true],
  ["max", "x".repeat(4096), true],
  ["long", "x".repeat(4097), false],
  ["number", 1, false],
  ["null", null, false],
  ["control", "C:/bad\nfile.json", false],
])
  schema(
    "LOCAL-path-" + name,
    "本地文件路径 " + name,
    config(localStep({ filePath: value })),
    accept,
  );
for (const [name, value, accept] of [
  ["empty", null, true],
  ["omitted", undefined, true],
  ["zero", 0, true],
  ["positive", 120, true],
  ["max", 60000, true],
  ["negative", -1, false],
  ["overflow", 60001, false],
  ["decimal", 0.5, false],
  ["string", "120", false],
])
  schema(
    "LOCAL-delay-" + name,
    "调用前等待 " + name,
    config(localStep({ delayMs: value })),
    accept,
  );
schema(
  "LOCAL-enabled-invalid",
  "本地文件启用状态非法",
  config(localStep({ enabled: "yes" })),
  false,
);
for (const [name, value, expected] of [
  ["empty", "", null],
  ["zero", "0", 0],
  ["positive", "150", 150],
  ["max", "60000", 60000],
])
  scriptCases.push({
    id: "UI-local-" + name,
    title: "调用前等待保存重开 " + name,
    phase: "ui",
    config: config(localStep()),
    edits: [{ label: "调用前等待 1", value, path: "steps.0.delayMs" }],
    expected: { paths: { "steps.0.delayMs": expected } },
  });
scriptCases.push({
  id: "UI-local-cancel",
  title: "本地脚本编辑取消保留原值",
  phase: "ui",
  cancel: true,
  config: config(localStep()),
  edits: [{ label: "调用前等待 1", value: "200", path: "steps.0.delayMs" }],
  expected: {},
});
for (const value of ["-1", "60001", "0.5"])
  scriptCases.push({
    id: "UI-local-invalid-" + value,
    title: "调用前等待非法值 " + value,
    phase: "ui",
    invalid: true,
    config: config(localStep()),
    edits: [{ label: "调用前等待 1", value }],
    expected: { message: "调用前等待" },
  });
for (const [name, step] of [
  ["empty", localStep({ filePath: " " })],
  ["disabled", localStep({ enabled: false })],
])
  scriptCases.push({
    id: "START-local-" + name,
    title: "本地脚本启动拒绝 " + name,
    phase: "reject-start",
    config: config(step),
    expected: { status: "rejected" },
  });
scriptCases.push(...localFileCases);
for (const [type, def] of Object.entries(advancedCatalog)) {
  if (type === "fill-random") continue;
  const base = createAdvancedStep(type, "advanced");
  const valid = {
    ...base,
    params: {
      ...base.params,
      ...(type==="ai-page-operation"?{goal:"点击ready按钮"}:{}),
      ...(type==="if-variable"?{variable:"coins",operator:"eq",expected:"10"}:{}),
      ...(type==="capture-text"?{variable:"coins"}:{}),
      ...(base.params.source==="color"?{template:"1x1:I2qx/w=="}:{}),
      text: "ready",
      time: "00:00:00",
      oldText: "原文",
      trueText: "成立",
      filePath: "C:/fixtures/child.json",
    },
  };
  schema(
    "ADV-" + type + "-default",
    def.name + "默认参数接受",
    config(base),
    true,
  );
  for (const [key, value] of [
    ["repeat", 0],
    ["repeat", 1001],
    ["limit", 0],
    ["limit", 1000001],
    ["delayMs", -1],
    ["delayMs", 60001],
    ["enabled", "true"],
  ])
    schema(
      "ADV-" + type + "-" + key + "-" + value,
      def.name + key + "边界拒绝",
      config({ ...base, [key]: value }),
      false,
    );
  for (const f of def.fields) {
    const values =
      f.kind === "boolean"
        ? [
            [false, true],
            [true, true],
            ["true", false],
          ]
        : f.options
          ? [...f.options.map(([v]) => [v, true]), ["invalid-option", false]]
          : f.kind === "number"
            ? [
                [f.min, true],
                [f.max, true],
                [f.min - 1, false],
                [f.max + 1, false],
                ...(f.integer ? [[0.5, false]] : []),
                ["1", false],
              ]
            : [
                ["", true],
                [" ", true],
                [23, false],
                [
                  "x".repeat(
                    (f.maxLength ??
                      (f.kind === "textarea"
                        ? 10000
                        : f.kind === "script" || f.kind === "plugin"
                          ? 4096
                          : 500)) + 1,
                  ),
                  false,
                ],
              ];
    for (let n = 0; n < values.length; n++) {
      const [value, accept] = values[n];
      if (type === "captcha" && f.key === "inputIndex" && value === 0) continue;
      schema(
        "ADV-" + type + "-" + f.key + "-" + n,
        def.name + " " + f.label + " " + String(value).slice(0, 40),
        config({ ...base, params: { ...base.params, [f.key]: value } }),
        accept,
      );
    }
    if (!["script", "plugin"].includes(f.kind) && f.key!=="template")
      scriptCases.push({
        id: "UI-ADV-" + type + "-" + f.key,
        title: def.name + " " + f.label + " 保存重开",
        phase: "ui",
        config: config(
          type === "captcha" &&
            ["textAfter", "textBefore", "codeLength"].includes(f.key)
            ? {
                ...valid,
                params: { ...valid.params, recognition: "text-auto" },
              }
            : ["scale","scaleEnd","referenceWidth","relativeScale"].includes(f.key)
              ? {...valid,params:{...valid.params,source:"template",template:"1x1:I2qx/w==",referenceWidth:420}}
              : f.key==="stableMs"?{...valid,params:{...valid.params,state:"stable"}}:valid,
        ),
        edits: [
          {
            label: f.label,
            path: "steps.0.params." + f.key,
            numeric: f.kind === "number",
            ...(f.kind === "boolean"
              ? { checked: !f.value }
              : f.options
                ? { option: f.options.at(-1)[0] }
                : {
                    value:
                      f.kind === "number"
                        ? String(f.value ?? (f.key==="scaleEnd"?120:f.min??1))
                        : f.key === "variable"
                          ? "fixtureValue"
                        : f.key === "time"
                          ? "00:00:00"
                          : f.key === "url"
                            ? "https://example.com/"
                            : f.key === "targets"
                              ? "1"
                              : f.key === "proxy"
                                ? "http://127.0.0.1:8888"
                                : ({color:"#123456",confirmColor:"#ABCDEF",region:"0,10,80,70",offsets:"1,0,#345678"})[f.key] ?? "测试值",
                  }),
          },
        ],
        expected: {},
      });
  }
}
scriptCases.push(...advancedCases);
scriptCases.push(...randomInputCases);
scriptCases.push(...formControlCases);
for (const [name, patch, accept] of [
  ["default", {}, true],
  ["digits", { mode: "digits" }, true],
  ["text", { mode: "text", characters: "清风明月" }, true],
  ["mixed", { mode: "mixed" }, true],
  ["one", { minLength: 1, maxLength: 1 }, true],
  ["max", { minLength: 1000, maxLength: 1000 }, true],
  ["zero", { minLength: 0 }, false],
  ["overflow", { maxLength: 1001 }, false],
  ["reversed", { minLength: 7, maxLength: 6 }, false],
  ["decimal", { minLength: 1.5 }, false],
  ["prefix", { prefix: "角色_", suffix: "_尾" }, true],
  ["format", { mode: "format", pattern: "角色_[a-z]{4}[0-9]{3}" }, true],
  ["format-empty-draft", { mode: "format", pattern: "" }, true],
  ["format-invalid", { mode: "format", pattern: "[" }, false],
  ["format-reversed", { mode: "format", pattern: "[a-z]{4,2}" }, false],
  ["format-overflow", { mode: "format", pattern: "[a-z]{1001}" }, false],
  ["format-unbounded", { mode: "format", pattern: "[a-z]*" }, false],
  ["index-negative", { inputIndex: -1 }, true],
  ["index-zero", { inputIndex: 0 }, false],
  ["var", { saveAs: "role.name" }, true],
  ["var-bad", { saveAs: "constructor" }, false],
]) {
  const step = createAdvancedStep("fill-random", "fill");
  schema(
    "RI-" + name,
    "随机填写配置 " + name,
    config({ ...step, params: { ...step.params, ...patch } }),
    accept,
  );
}
for (const [type, step] of [
  ["click", click()],
  ["form", form()],
]) {
  for (const [name, value, accept] of [
    ["empty", null, true],
    ["zero", 0, true],
    ["positive", 120, true],
    ["negative", -1, false],
    ["overflow", 60001, false],
  ])
    schema(
      "WAIT-" + type + "-" + name,
      "旧类型独立等待 " + type + " " + name,
      config({ ...step, waitMs: value }),
      accept,
    );
  for (const [name, value] of [
    ["empty", ""],
    ["zero", "0"],
    ["positive", "120"],
  ])
    scriptCases.push({
      id: "UI-WAIT-" + type + "-" + name,
      title: "旧类型独立等待弹窗 " + type + " " + name,
      phase: "ui",
      config: config({ ...step, waitMs: 100 }),
      edits: [
        {
          label: "本项执行前等待",
          value,
          path: "steps.0.waitMs",
          numeric: true,
        },
      ],
      expected: {},
    });
}
export const matrixFixtureHtml = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>脚本配置矩阵</title><style>body{font:14px sans-serif}button,input,textarea,select{margin:3px}form{border:1px solid #ddd;margin:4px;padding:4px}</style><body><script>
window.resetMatrix = s => {
  clearTimeout(window.delayedMatrixTimer);
  window.events=[];window.inputEvents=0;
  let text='<p>页面准备好了</p><p>Mixed Ready</p><p style="display:none">隐藏就绪 隐藏边界</p><button style="display:none" data-hit="hidden">执行目标</button><button disabled data-hit="disabled">执行目标</button><button data-hit="top">执行目标</button><h3>区域起点</h3><button data-hit="middle">执行目标</button><h3>区域终点</h3><button data-hit="bottom">执行目标</button><h3>START EDGE</h3><button data-hit="case">Case Target</button><h3>END EDGE</h3><button data-hit="literal">引号&quot; \\\\ &lt;文字&gt;</button><button style="display:none" data-hit="hidden">不可点</button><button disabled data-hit="disabled">不可点</button><div>裸开始<br><button data-hit="bare">裸目标</button><br>裸结束</div><div>同段开始<button data-hit="inline">同节点目标</button>同段结束</div><div><h3>跨元素<span>开始</span></h3><button data-hit="nested">嵌套目标</button><h3>跨元素<span>结束</span></h3></div>';
  const decoy = (id,btn) => '<form id="'+id+'"><p>外部输入开始</p><input name="decoy" value="外部旧值"><p>外部输入结束</p><button>'+btn+'</button></form>';
  const user='<input name="user" value="原账号" '+(s.userOptional?'':'required')+'>';
  const pass='<input type="password" name="pass" value="原密码" required>';
  const labels=s.bareLabels?'账 号：<br>'+user+'<br>密 码：<br>'+pass+'<br>控件结束':'<h3>账号开始</h3>'+user+'<h3>账号结束</h3><h3>密码开始</h3>'+pass+'<h3>密码结束</h3>';
  if(!s.noForms) {
    if(s.multipleForms) text+=decoy('decoyA',s.duplicateFormButton?'确认提交':'其他A');
    text+='<h3>表单开始</h3><form id="main" '+(s.noValidate?'novalidate':'')+'><input type="hidden" name="token" value="token-kept"><input disabled><input readonly value="只读"><input style="display:none"><fieldset disabled><input></fieldset>'+labels+'<select name="zone"><option value="a">一区</option><option value="b">二区</option><option value="blocked" disabled>禁用</option></select><textarea name="note">原备注</textarea>'+(s.invalidEmail?'<input type="email" value="invalid" required>':'')+(s.shadowMethod?'<input type="hidden" name="requestSubmit" value="shadow">':'')+(s.noButton?'':'<button name="choice" value="confirm" '+(s.disabledButton?'disabled':'')+' '+(s.hiddenButton?'style="display:none"':'')+'>'+(s.latinButton?'Submit Main':'确认提交')+'</button>')+(s.extraButton?'<button name="choice" value="other">其他提交</button>':'')+'</form><h3>表单结束</h3>';
    if(s.externalInput)text+='<input form="main" name="external" value="外部旧值">';
    if(s.multipleForms) text+=decoy('decoyB','其他B');
  }
  document.getElementById('fixture').innerHTML=text;
  window.matrixSetup=s;
  if(s.delayedAppear || s.delayedTarget) window.delayedMatrixTimer=setTimeout(()=>{const el=document.createElement(s.delayedTarget?'button':'p');el.textContent=s.delayedTarget?'延迟按钮':'延迟就绪';if(s.delayedTarget)el.dataset.hit='delayed';document.getElementById('fixture').append(el)},160);
};
document.addEventListener('click',e=>{const b=e.target.closest('[data-hit]');if(b)events.push({kind:'click',id:b.dataset.hit,time:performance.now()})});
document.addEventListener('beforeinput',e=>{if(matrixSetup.cancelInput)e.preventDefault()});
document.addEventListener('input',e=>{inputEvents++;if(matrixSetup.resetInput)setTimeout(()=>e.target.value='被网站回滚',20);if(matrixSetup.removeInput)e.target.remove()});
document.addEventListener('submit',e=>{e.preventDefault();events.push({kind:'submit',id:e.target.id,time:performance.now(),values:Object.fromEntries(new FormData(e.target,e.submitter))})});
window.matrixSnapshot=()=>({events,inputEvents,values:Object.fromEntries([...document.querySelectorAll('#main input[name],#main textarea,#main select,input[form=main]')].map(e=>[e.name,e.value]))});
</script><main id="fixture"></main></body>`;
