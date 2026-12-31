import {AiAssistant} from "./AiAssistant";
import {LegacyImport} from './LegacyImport';
import { useEffect, useRef, useState } from "react";
import type { BrowserState } from "../../shared/types";
import {
  createClickTextStep,
  createSubmitFormStep,
  createReloadPageStep,
  createNavigateUrlStep,
  createRunLocalScriptStep,
  stepName,
  parseScriptConfig,
  normalizeTextRange,
} from "../../shared/scripts";
import type { ScriptConfig } from "../../shared/scripts";
import { Icon } from "./Icon";
import { ScriptEditor, GlobalFields, StepFields } from "./ScriptEditor";
import type { GlobalDraft, StepDraft, StepPatch } from "./ScriptEditor";
import { ExecutionFields } from "./ScriptEditor";
import { RecordingPanel } from "./RecordingPanel";
import type { UiTreeSnapshot } from "../../shared/ui-tree";
import {
  advancedCatalog,
  advancedSummary,
  createAdvancedStep,
  isAdvanced,
  validateAdvancedRun,
} from "../../shared/advanced-scripts";

type Draft = { global: GlobalDraft; steps: StepDraft[] };
type Editing =
  | { kind: "global"; value: GlobalDraft }
  | { kind: "step"; value: StepDraft; isNew: boolean };
function rangeSummary(s: StepDraft) {
  if (isAdvanced(s)) return "";
  if (
    s.type === "reload-page" ||
    s.type === "navigate-url" ||
    s.type === "run-local-script"
  )
    return "";
  const r = normalizeTextRange(s.range);
  if (r.after && r.before) return `“${r.after}”之后 · “${r.before}”之前`;
  if (r.after) return `“${r.after}”之后`;
  if (r.before) return `“${r.before}”之前`;
  return "整个页面";
}
function toDraft(config: ScriptConfig): Draft {
  return {
    global: {
      intervalMs: String(config.global.intervalMs),
      timeoutMs: String(config.global.timeoutMs),
      cycles: String(config.global.cycles),
      onError: config.global.onError,
      startDelayMs:String(config.global.startDelayMs ?? ""),
      cycleDelayMs:String(config.global.cycleDelayMs ?? ""),
      failureLimit:String(config.global.failureLimit ?? ""),
      beforeEach:config.global.beforeEach,
      afterEach:config.global.afterEach,
    },
    steps: config.steps.map((s) =>
      isAdvanced(s)
        ? {
            ...s,
            params: { ...s.params },
            delayMs: s.delayMs == null ? "" : String(s.delayMs),
          }
        : s.type === "reload-page" ||
            s.type === "navigate-url" ||
            s.type === "run-local-script"
          ? { ...s, delayMs: s.delayMs == null ? "" : String(s.delayMs) }
          : s.type === "submit-form"
            ? {
                ...s,
                index: String(s.index),
                inputs: s.inputs.map((f) => ({ ...f, index: String(f.index) })),
              }
            : { ...s, index: String(s.index) },
    ),
  };
}
function parseDraft(draft: Draft) {
  const number = (text: string) => (text.trim() ? Number(text) : NaN);
  return parseScriptConfig({
    version: 1,
    global: {
      ...draft.global,
      intervalMs: number(draft.global.intervalMs),
      timeoutMs: number(draft.global.timeoutMs),
      cycles: number(draft.global.cycles),
      startDelayMs:draft.global.startDelayMs===""?undefined:number(draft.global.startDelayMs),
      cycleDelayMs:draft.global.cycleDelayMs===""?undefined:number(draft.global.cycleDelayMs),
      failureLimit:draft.global.failureLimit===""?undefined:number(draft.global.failureLimit),
    },
    steps: draft.steps.map((s) =>
      isAdvanced(s)
        ? { ...s, delayMs: s.delayMs.trim() ? Number(s.delayMs) : null }
        : s.type === "reload-page" ||
            s.type === "navigate-url" ||
            s.type === "run-local-script"
          ? { ...s, delayMs: s.delayMs.trim() ? Number(s.delayMs) : null }
          : s.type === "submit-form"
            ? {
                ...s,
                index: number(s.index),
                inputs: s.inputs.map((f) => ({ ...f, index: number(f.index) })),
              }
            : { ...s, index: number(s.index) },
    ),
  });
}
export function ScriptDrawer({
  state,
  onClose,
  onStart,
  width,
  onWidth,
}: {
  state: BrowserState;
  onClose: () => void;
  onStart: (config: ScriptConfig, stepId?: string) => Promise<void>;
  width: number;
  onWidth: (width: number) => void;
}) {
  const [draft, setDraft] = useState(() => toDraft(state.script.config)),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [starting, setStarting] = useState(false),
    [controlBusy, setControlBusy] = useState(false),
    [fileMessage, setFileMessage] = useState(""),
    [clearConfirm, setClearConfirm] = useState(false),
    [legacyBase,setLegacyBase]=useState<ScriptConfig|null>(null),
    [uiTree, setUiTree] = useState<UiTreeSnapshot | null>(null),
    [editing, setEditing] = useState<Editing | null>(null),
    [editorError, setEditorError] = useState(""),
    [editorSaving, setEditorSaving] = useState(false),
    [addType, setAddType] = useState<StepDraft["type"]>("click-text");
  const editorTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => setUiTree(null), [state.activeId, state.url]);
  const running = ["running", "paused"].includes(
      state.script.run?.status || "",
    ),
    result = state.script.run;
  const startsWithNavigation =
    ["navigate-url", "run-local-script"].includes(
      draft.steps.find((s) => s.enabled)?.type || "",
    ) || isAdvanced(draft.steps.find((s) => s.enabled) || { type: "" });
  const canRun =
    !legacyBase &&
    !state.script.recording &&
    !running &&
    !starting &&
    !editing &&
    !controlBusy &&
    draft.steps.some((s) => s.enabled) &&
    (startsWithNavigation || (state.mode === "web" && !state.error));
  const locked =
    running ||
    starting ||
    controlBusy ||
    !!editing ||
    !!legacyBase ||
    editorSaving ||
    !!state.script.recording;
  let validation = "";
  try {
    parseDraft(draft);
  } catch (e) {
    validation = (e as Error).message;
  }
  function update(next: Draft) {
    setDraft(next);
    setError("");
    setFileMessage("");
    let config: ScriptConfig;
    try {
      config = parseDraft(next);
    } catch {
      return;
    }
    setSaving(true);
    void window.pipimao
      .saveScript(config)
      .catch((e) => setError(e.message))
      .finally(() => setSaving(false));
  }
  function edit(value: Editing) {
    editorTrigger.current = document.activeElement as HTMLElement;
    setEditorError("");
    setEditing(value);
  }
  async function saveEditor() {
    if (!editing || editorSaving) return;
    setEditorError("");
    try {
      if (editing.kind === "step" && isAdvanced(editing.value))
        validateAdvancedRun({ ...editing.value, delayMs: null });
      if (
        editing.kind === "step" &&
        editing.value.type === "click-text" &&
        !editing.value.text.trim()
      )
        throw Error("请输入要点击的文字");
      if (
        editing.kind === "step" &&
        editing.value.type === "run-local-script" &&
        !editing.value.filePath.trim()
      )
        throw Error("请选择本地脚本集文件");
      const next: Draft =
        editing.kind === "global"
          ? { ...draft, global: editing.value }
          : {
              ...draft,
              steps: editing.isNew
                ? [...draft.steps, editing.value]
                : draft.steps.map((s) =>
                    s.id === editing.value.id ? editing.value : s,
                  ),
            };
      const config = parseDraft(next);
      setEditorSaving(true);
      await window.pipimao.saveScript(config);
      setDraft(toDraft(config));
      setError("");
      setEditing(null);
    } catch (e) {
      setEditorError((e as Error).message);
    } finally {
      setEditorSaving(false);
    }
  }
  function step(id: string, value: StepPatch) {
    update({
      ...draft,
      steps: draft.steps.map((s) => (s.id === id ? { ...s, ...value } : s)),
    });
  }
  function move(index: number, direction: number) {
    const steps = [...draft.steps];
    [steps[index], steps[index + direction]] = [
      steps[index + direction],
      steps[index],
    ];
    update({ ...draft, steps });
  }
  async function start(stepId?: string) {
    setError("");
    setClearConfirm(false);
    try {
      const config = parseDraft(draft);
      setStarting(true);
      await onStart(config, stepId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }
  async function control(action: () => Promise<unknown>) {
    setError("");
    setControlBusy(true);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setControlBusy(false);
    }
  }
  const resume = () =>
    result &&
    control(() =>
      window.pipimao.resumeScript(
        state.activeId,
        result.id,
        result.review
          ? (
              document.querySelector(
                '[data-testid="script-review-value"]',
              ) as HTMLInputElement
            )?.value
          : undefined,
      ),
    );
  return (
    <section
      id="script-panel"
      className="script-drawer automation-drawer"
      data-testid="script-panel"
      aria-label="脚本配置"
    >
      <div
        role="separator"
        tabIndex={0}
        aria-label="调整脚本侧栏宽度"
        aria-orientation="vertical"
        aria-valuemin={220}
        aria-valuemax={380}
        aria-valuenow={width}
        className="script-resizer"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId) && e.buttons === 1)
            onWidth(
              Math.max(
                220,
                Math.min(380, Math.round(window.innerWidth - e.clientX)),
              ),
            );
        }}
        onKeyDown={(e) => {
          if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
            e.preventDefault();
            onWidth(
              Math.max(
                220,
                Math.min(380, width + (e.key === "ArrowLeft" ? 10 : -10)),
              ),
            );
          }
        }}
      />
      <div className="drawer-heading">
        <Icon name="script" size={20} />
        <h2>脚本配置</h2>
        <button
          className="icon-button"
          data-testid="script-ui-inspect"
          title="读取可见Egret控件树"
          aria-label="读取可见Egret控件树"
          disabled={controlBusy || state.mode !== "web"}
          onClick={() =>
            void control(async () =>
              setUiTree(await window.pipimao.inspectUiTree()),
            )
          }
        >
          <Icon name="cursor" size={17} />
        </button>
        {!state.script.recording && (
          <button
            type="button"
            className="text-button record-start"
            data-testid="script-record"
            disabled={
              running ||
              starting ||
              state.mode !== "web" ||
              state.loading ||
              !!state.error
            }
            onClick={() =>
              void window.pipimao
                .recording("start")
                .catch((e) => setError(e.message))
            }
          >
            ● 录制
          </button>
        )}
        <AiAssistant key={state.activeId} state={state} locked={locked} getConfig={()=>parseDraft(draft)} apply={async config=>{setDraft(toDraft(config));setError("");}} />
        <button
          className="icon-button"
          aria-label="收起脚本配置面板"
          onClick={onClose}
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="automation-scroll">
        {uiTree && (
          <section className="ui-tree-preview" data-testid="ui-tree-preview">
            <div className="automation-heading">
              <h3>Egret控件树</h3>
              <button
                type="button"
                className="icon-button"
                aria-label="关闭控件树预览"
                onClick={() => setUiTree(null)}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <p>
              {uiTree.status === "ready"
                ? `${uiTree.nodes.length}个可见文字 · ${Math.round(uiTree.elapsedMs)}ms`
                : uiTree.reason}
              {uiTree.truncated ? " · 结果不完整，禁止执行" : ""}
            </p>
            <ol>
              {uiTree.nodes.slice(0, 100).map((n) => (
                <li key={n.id}>
                  <span>{n.clickable ? "可点击" : "文字"}</span> {n.text}
                </li>
              ))}
            </ol>
            <p>只读快照；需要时重新点击上方图标刷新。</p>
          </section>
        )}
        {state.script.recording && <RecordingPanel state={state} />}
        <section className="automation-global">
          <div className="automation-heading">
            <h3>全局配置</h3>
            <span>点击摘要编辑</span>
          </div>
          <button
            className="automation-global-summary"
            data-testid="script-global-edit"
            aria-label="编辑全局配置"
            disabled={locked}
            onClick={() => edit({ kind: "global", value: { ...draft.global } })}
          >
            <dl>
              <div>
                <dt>步骤间隔</dt>
                <dd>{draft.global.intervalMs} ms</dd>
              </div>
              <div>
                <dt>查找超时</dt>
                <dd>{draft.global.timeoutMs} ms</dd>
              </div>
              <div>
                <dt>循环次数</dt>
                <dd>{draft.global.cycles} 次</dd>
              </div>
              <div>
                <dt>出错时</dt>
                <dd>
                  {draft.global.onError === "stop" ? "停止运行" : draft.global.onError === "pause" ? "暂停" : "继续下一项"}
                </dd>
              </div>
            </dl>
          </button>
        </section>
        <div className="automation-heading steps-heading">
          <h3>
            脚本项 <span>{draft.steps.length}</span>
          </h3>
          <div className="script-add-controls">
            <select
              aria-label="新增脚本类型"
              data-testid="script-add-type"
              value={addType}
              disabled={locked}
              onChange={(e) => setAddType(e.target.value as StepDraft["type"])}
            >
              <option value="click-text">点击文字</option>
              <option value="submit-form">表单提交</option>
              <option value="reload-page">刷新网页</option>
              <option value="navigate-url">进入网址</option>
              <option value="run-local-script">执行本地脚本集</option>
              {Object.entries(advancedCatalog).map(([type, def]) => (
                <option key={type} value={type}>
                  {def.name}
                </option>
              ))}
            </select>
            <button
              className="text-button"
              data-testid="script-add"
              disabled={locked || draft.steps.length >= 100}
              onClick={() => {
                const s = isAdvanced({ type: addType })
                  ? createAdvancedStep(
                      addType as import("../../shared/advanced-scripts").AdvancedType,
                      crypto.randomUUID(),
                    )
                  : addType === "run-local-script"
                    ? createRunLocalScriptStep(crypto.randomUUID())
                    : addType === "navigate-url"
                      ? createNavigateUrlStep(crypto.randomUUID())
                      : addType === "reload-page"
                        ? createReloadPageStep(crypto.randomUUID())
                        : addType === "submit-form"
                          ? createSubmitFormStep(crypto.randomUUID())
                          : createClickTextStep(crypto.randomUUID());
                const value = toDraft({ ...state.script.config, steps: [s] })
                  .steps[0];
                edit({ kind: "step", isNew: true, value });
              }}
            >
              <Icon name="plus" size={14} />
              添加
            </button>
          </div>
        </div>
        {!draft.steps.length && (
          <p className="automation-empty">
            选择脚本类型并添加，开始配置网页操作。
          </p>
        )}
        <div className="automation-step-list">
          {draft.steps.map((s, index) => (
            <article
              key={s.id}
              className={`automation-step ${!s.enabled ? "is-disabled" : ""} ${running && result?.stepId === s.id ? "is-running" : ""}`}
              data-testid={`script-step-${s.id}`}
            >
              <button
                type="button"
                className={`switch ${s.enabled ? "is-on" : ""}`}
                role="switch"
                aria-label={`启用脚本项 ${index + 1}`}
                aria-checked={s.enabled}
                disabled={locked}
                onClick={() => step(s.id, { enabled: !s.enabled })}
              >
                <i />
              </button>
              <button
                className="automation-step-summary"
                data-testid={`script-edit-${s.id}`}
                aria-label={`编辑脚本项 ${index + 1}`}
                title={
                  isAdvanced(s)
                    ? `${stepName(s)}：${advancedSummary({ ...s, delayMs: null })}`
                    : s.type === "reload-page" ||
                        s.type === "navigate-url" ||
                        s.type === "run-local-script"
                      ? `${s.type === "run-local-script" ? s.filePath || "未选择文件" : s.type === "navigate-url" ? s.url.trim() || "搜索引擎首页" : "刷新当前网页"} · ${s.delayMs === "" ? "间隔跟随全局" : `等待${s.delayMs}ms`} · ${s.type === "run-local-script" ? "执行完成后返回父列表" : "等待主页面加载完成"}`
                      : `${stepName(s)}：${s.text || (s.type === "submit-form" ? "自动定位" : "未设置")}\n${s.match === "exact" ? "精确匹配" : "包含文字"} · 第${s.index}个${s.caseSensitive ? " · 区分大小写" : ""}\n范围：${rangeSummary(s)}${s.appearText.split(/[;；]/).some((v) => v.trim()) ? `\n出现后执行：${s.appearText}` : ""}`
                }

                disabled={locked}
                onClick={() =>
                  edit({
                    kind: "step",
                    value: isAdvanced(s)
                      ? { ...s, params: { ...s.params } }
                      : s.type === "reload-page" ||
                          s.type === "navigate-url" ||
                          s.type === "run-local-script"
                        ? { ...s }
                        : { ...s, range: { ...s.range } },
                    isNew: false,
                  })
                }
              >
                <span className="automation-summary-title">
                  <span className="step-order">{index + 1}</span>
                  <span className="step-kind">
                    {isAdvanced(s)
                      ? stepName(s)
                      : s.type === "reload-page" ||
                          s.type === "navigate-url" ||
                          s.type === "run-local-script"
                        ? s.type === "run-local-script"
                          ? "本地"
                          : s.type === "navigate-url"
                            ? "网址"
                            : "刷新"
                        : s.type === "submit-form"
                          ? "表单"
                          : "点击"}
                  </span>
                  <strong
                    className={
                      !isAdvanced(s) &&
                      s.type !== "reload-page" &&
                      s.type !== "navigate-url" &&
                      s.type !== "run-local-script" &&
                      !s.text.trim()
                        ? "is-placeholder"
                        : ""
                    }
                  >
                    {isAdvanced(s)
                      ? advancedSummary({ ...s, delayMs: null })
                      : s.type === "reload-page" ||
                          s.type === "navigate-url" ||
                          s.type === "run-local-script"
                        ? s.type === "run-local-script"
                          ? s.filePath.split(/[\\/]/).pop() || "未选择脚本集"
                          : s.type === "navigate-url"
                            ? s.url.trim() || "搜索引擎首页"
                            : "刷新当前网页"
                        : s.text.trim() ||
                          (s.type === "submit-form"
                            ? "自动定位表单"
                            : "未设置点击文字")}
                  </strong>
                </span>
                <span className="automation-summary-meta">
                  {isAdvanced(s) ? (
                    <>
                      {s.delayMs === ""
                        ? "间隔跟随全局"
                        : `等待 ${s.delayMs} ms`}
                      {s.repeat ? ` · 重复${s.repeat}` : ""}
                      {s.limit ? ` · 限${s.limit}次` : ""}
                    </>
                  ) : s.type === "reload-page" ||
                    s.type === "navigate-url" ||
                    s.type === "run-local-script" ? (
                    <>
                      {s.delayMs === ""
                        ? "间隔跟随全局"
                        : `等待 ${s.delayMs} ms`}{" "}
                      ·{" "}
                      {s.type === "run-local-script"
                        ? "执行后返回"
                        : "加载完成后继续"}
                    </>
                  ) : (
                    <>
                      {s.type === "submit-form"
                        ? `${s.index === "0" ? "自动定位" : `第${s.index}个表单`} · ${s.inputs.length}个字段`
                        : `${s.match === "exact" ? "精确" : "包含"} · ${s.index === "0" ? "随机匹配" : `第${s.index}个`}`}
                      {s.caseSensitive ? " · 区分大小写" : ""} ·{" "}
                      {rangeSummary(s)}
                      {s.appearText.split(/[;；]/).some((v) => v.trim())
                        ? ` · 等待：${s.appearText}`
                        : ""}
                    </>
                  )}
                </span>
              </button>
              <div className="automation-step-actions">
                <button
                  className="icon-button"
                  aria-label={`测试脚本项 ${index + 1}`}
                  title="测试此项"
                  data-testid={`script-test-${s.id}`}
                  disabled={
                    locked ||
                    (!canRun &&
                      s.type !== "navigate-url" &&
                      s.type !== "run-local-script") ||
                    !s.enabled ||
                    !!validation
                  }
                  onClick={() => void start(s.id)}
                >
                  <Icon name="play" size={12} />
                </button>
                <button
                  className="icon-button move-up"
                  aria-label={`上移脚本项 ${index + 1}`}
                  disabled={index === 0 || locked}
                  onClick={() => move(index, -1)}
                >
                  <Icon name="back" size={15} />
                </button>
                <button
                  className="icon-button move-down"
                  aria-label={`下移脚本项 ${index + 1}`}
                  disabled={index === draft.steps.length - 1 || locked}
                  onClick={() => move(index, 1)}
                >
                  <Icon name="forward" size={15} />
                </button>
                <button
                  className="icon-button"
                  aria-label={`删除脚本项 ${index + 1}`}
                  disabled={locked}
                  onClick={() =>
                    update({
                      ...draft,
                      steps: draft.steps.filter((v) => v.id !== s.id),
                    })
                  }
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </article>
          ))}
        </div>
        {result && (
          <section
            className={`automation-result status-${result.status}`}
            data-testid="script-result"
          >
            <div className="automation-heading">
              <h3>运行记录</h3>
              <span>
                {result.completedSteps}/{result.totalSteps}
              </span>
            </div>
            <strong>{result.message}</strong>
            {result.status === "paused" && (
              <div className="automation-step-fields">
                {result.review && (
                  <>
                    <img
                      src={result.review.image}
                      alt="待确认的验证码图片"
                      style={{ maxWidth: "100%" }}
                    />
                    <p>{result.review.message}</p>
                    <input
                      data-testid="script-review-value"
                      aria-label="确认验证码"
                      defaultValue={result.review.candidate}
                    />
                  </>
                )}
              </div>
            )}
            <ol>
              {result.logs.slice(-8).map((l, i) => (
                <li key={i} className={`log-${l.level}`}>
                  <time>
                    {new Date(l.time).toLocaleTimeString("zh-CN", {
                      hour12: false,
                    })}
                  </time>
                  <span>{l.message}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
      <div className="automation-footer">
        {(error || validation) && (
          <p role="alert" className="automation-error">
            {error || validation}
          </p>
        )}
        <div className="automation-save-status">
          {state.mode !== "web" && !startsWithNavigation
            ? "先打开一个网页，再运行脚本"
            : running
              ? result?.subStep
                ? `${result.subStep.file} · 第 ${result.subStep.stepIndex}/${result.subStep.totalSteps} 项 · 第 ${result.subStep.cycle}/${result.subStep.cycles} 轮`
                : `第 ${result?.cycle}/${result?.cycles} 轮 · 第 ${result?.stepIndex || 1} 项`
              : saving
                ? "正在保存配置…"
                : validation
                  ? "请完善配置"
                  : fileMessage || "点击项目编辑 · 运行绑定当前标签"}
        </div>
        {clearConfirm && !locked && (
          <div
            className="script-clear-confirm"
            role="group"
            aria-label="确认清空脚本"
          >
            <p>清空当前窗口的 {draft.steps.length} 项脚本？</p>
            <button
              type="button"
              className="text-button"
              onClick={() => setClearConfirm(false)}
            >
              取消清空
            </button>
            <button
              type="button"
              className="text-button"
              data-testid="script-clear-confirm"
              onClick={() =>
                void control(async () => {
                  const config = await window.pipimao.clearScript();
                  setDraft(toDraft(config));
                  setClearConfirm(false);
                  setFileMessage("已清空当前窗口脚本");
                })
              }
            >
              确认清空
            </button>
          </div>
        )}
        <div className="automation-run-buttons">
          {!running ? (
            <>
              <button
                className="primary-button"
                data-testid="script-run"
                aria-label={starting ? "正在启动" : "开始运行"}
                title="开始运行"
                disabled={!canRun || !!validation}
                onClick={() => void start()}
              >
                <Icon name="play" size={15} />
              </button>
              <button
                type="button"
                className="secondary-button"
                data-testid="script-import"
                aria-label="读取本地脚本"
                title="读取本地脚本"
                disabled={locked}
                onClick={() =>
                  void control(async () => {
                    const loaded = await window.pipimao.importScript();
                    if (loaded) {
                      setDraft(toDraft(loaded.config));
                      setFileMessage(`已读取：${loaded.name}`);
                      setClearConfirm(false);
                    }
                  })
                }
              >
                <Icon name="folder" size={18} />
              </button>
              <button type="button" className="secondary-button" aria-label="导入参考格式并转换" title="导入参考格式并转换" data-testid="script-import-legacy" disabled={locked||saving} onClick={()=>{try{setLegacyBase(parseDraft(draft));setError('');}catch(e){setError((e as Error).message);}}}>转</button>
              <button
                type="button"
                className="secondary-button"
                data-testid="script-export"
                aria-label="保存脚本到本地"
                title="保存脚本到本地"
                disabled={locked || !!validation}
                onClick={() =>
                  void control(async () => {
                    const file = await window.pipimao.exportScript(
                      parseDraft(draft),
                    );
                    if (file) setFileMessage(`已保存：${file.name}`);
                  })
                }
              >
                <Icon name="save" size={18} />
              </button>
              <button
                type="button"
                className="secondary-button"
                data-testid="script-clear"
                aria-label="清空脚本"
                title="清空当前窗口脚本"
                disabled={locked || !draft.steps.length}
                onClick={() => setClearConfirm(true)}
              >
                <Icon name="clear" size={18} />
              </button>
            </>
          ) : (
            <>
              {result?.status === "paused" ? (
                <button
                  type="button"
                  className="primary-button"
                  data-testid="script-resume"
                  aria-label={result.review ? "确认并继续" : "继续执行"}
                  title={result.review ? "确认并继续" : "继续执行"}
                  disabled={controlBusy}
                  onClick={() => void resume()}
                >
                  <Icon name="play" size={18} />
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-button"
                  data-testid="script-pause"
                  aria-label={result?.pauseRequested ? "正在暂停" : "暂停脚本"}
                  title={
                    result?.pauseRequested ? "当前动作结束后暂停" : "暂停脚本"
                  }
                  disabled={controlBusy || !!result?.pauseRequested}
                  onClick={() =>
                    void control(() =>
                      window.pipimao.pauseScript(state.activeId, result!.id),
                    )
                  }
                >
                  <Icon
                    name={result?.pauseRequested ? "clock" : "pause"}
                    size={18}
                  />
                </button>
              )}
              <button
                className="secondary-button"
                data-testid="script-stop"
                aria-label="停止脚本"
                title="停止脚本"
                onClick={() =>
                  void window.pipimao
                    .stopScript(state.activeId)
                    .catch((e) => setError(e.message))
                }
              >
                <Icon name="stop" size={18} />
              </button>
            </>
          )}
        </div>
      </div>
      {legacyBase&&<LegacyImport tabId={state.activeId} base={legacyBase} onClose={()=>setLegacyBase(null)} onApplied={(config,name)=>{setDraft(toDraft(config));setFileMessage('已转换并导入：'+name);setError('');}} />}
      {editing && (
        <ScriptEditor
          returnFocus={editorTrigger.current}
          title={
            editing.kind === "global"
              ? "全局配置"
              : editing.isNew
                ? `添加${stepName(editing.value)}`
                : `编辑${stepName(editing.value)}`
          }
          busy={editorSaving}
          error={editorError}
          onCancel={() => setEditing(null)}
          onSave={() => void saveEditor()}
        >
          {editing.kind === "global" ? (
            <GlobalFields
              value={editing.value}
              steps={draft.steps}
              busy={editorSaving}
              change={(key, value) => {
                setEditorError("");
                setEditing({
                  ...editing,
                  value: { ...editing.value, [key]: value },
                } as Editing);
              }}
            />
          ) : (
            <>
              <StepFields
                s={editing.value}
                index={
                  editing.isNew
                    ? draft.steps.length
                    : draft.steps.findIndex((s) => s.id === editing.value.id)
                }
                busy={editorSaving}
                change={(patch) => {
                  setEditorError("");
                  setEditing({
                    ...editing,
                    value: { ...editing.value, ...patch },
                  });
                }}
              />
              <ExecutionFields
                s={editing.value}
                change={(patch) =>
                  setEditing({
                    ...editing,
                    value: { ...editing.value, ...patch },
                  })
                }
              />
            </>
          )}
        </ScriptEditor>
      )}
    </section>
  );
}
