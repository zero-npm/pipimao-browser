import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createFormInput, maxScriptCycles, stepName } from "../../shared/scripts";
import type {
  ClickTextStep,
  ReloadPageStep,
  NavigateUrlStep,
  RunLocalScriptStep,
  SubmitFormStep,
  FormInput,
  ScriptConfig,
  ScriptStep,
  ScriptItemHook,
} from "../../shared/scripts";
import { Icon } from "./Icon";
import { VisionPicker } from "./VisionPicker";
import { isVision } from "../../shared/vision";
import {
  advancedCatalog,
  isAdvanced,
  advancedFieldVisible,
} from "../../shared/advanced-scripts";
import type { AdvancedStep } from "../../shared/advanced-scripts";
import { normalizeRandomSettings } from "../../shared/random-input";

export type GlobalDraft = Omit<
  ScriptConfig["global"],
  "intervalMs" | "timeoutMs" | "cycles" | "startDelayMs" | "cycleDelayMs" | "failureLimit"
> & { intervalMs: string; timeoutMs: string; cycles: string; startDelayMs:string; cycleDelayMs:string; failureLimit:string };
export type FormInputDraft = Omit<FormInput, "index"> & { index: string };
export type SubmitDraft = Omit<SubmitFormStep, "index" | "inputs"> & {
  index: string;
  inputs: FormInputDraft[];
};
export type StepDraft =
  | (Omit<ClickTextStep, "index"> & { index: string })
  | SubmitDraft
  | (Omit<ReloadPageStep, "delayMs"> & { delayMs: string })
  | (Omit<NavigateUrlStep, "delayMs"> & { delayMs: string })
  | (Omit<RunLocalScriptStep, "delayMs"> & { delayMs: string })
  | (Omit<AdvancedStep, "delayMs"> & { delayMs: string });
export type StepPatch = Partial<Omit<SubmitDraft, "type">> & {
  alternatives?:boolean;linksOnly?:boolean;
  delayMs?: string;
  url?: string;
  filePath?: string;
  params?: AdvancedStep["params"];
};

export function ScriptEditor({
  title,
  returnFocus,
  busy,
  error,
  onCancel,
  onSave,
  children,
}: {
  title: string;
  returnFocus: HTMLElement | null;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSave: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.show();
    return () => {
      dialog.close();
      if (returnFocus?.isConnected) returnFocus.focus();
    };
  }, [returnFocus]);
  return (
    <dialog
      ref={ref}
      className="script-editor"
      aria-labelledby="script-editor-title"
      data-testid="script-editor"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          if (!busy) onCancel();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onSave();
        }}
      >
        <header className="script-editor-heading">
          <Icon name="script" size={19} />
          <h2 id="script-editor-title">{title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="取消编辑"
            disabled={busy}
            onClick={onCancel}
          >
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="script-editor-body">{children}</div>
        <footer className="script-editor-footer">
          {error && (
            <p role="alert" className="automation-error">
              {error}
            </p>
          )}
          <div>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={onCancel}
            >
              取消
            </button>
            <button
              type="submit"
              className="primary-button"
              data-testid="script-editor-save"
              disabled={busy}
            >
              {busy ? "正在保存…" : "保存"}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
export function GlobalFields({
  value,
  change,
  busy,
  steps,
}: {
  value: GlobalDraft;
  change: <K extends keyof GlobalDraft>(key: K, value: GlobalDraft[K]) => void;
  busy: boolean;
  steps: Pick<ScriptStep,'id'|'type'>[];
}) {
  return (
    <fieldset disabled={busy} className="automation-fields">
      <label>
        步骤间隔 <em>ms</em>
        <input
          autoFocus
          data-testid="script-interval"
          aria-label="步骤间隔"
          type="number"
          min="0"
          max="60000"
          step="100"
          value={value.intervalMs}
          onChange={(e) => change("intervalMs", e.target.value)}
        />
      </label>
      <label>
        查找超时 <em>ms</em>
        <input
          data-testid="script-timeout"
          aria-label="查找超时"
          type="number"
          min="100"
          max="60000"
          step="100"
          value={value.timeoutMs}
          onChange={(e) => change("timeoutMs", e.target.value)}
        />
      </label>
      <label>
        循环次数
        <input
          data-testid="script-cycles"
          aria-label="循环次数"
          type="number"
          min="1"
          max={maxScriptCycles}
          value={value.cycles}
          onChange={(e) => change("cycles", e.target.value)}
        />
      </label>
      <label>
        出错时
        <select
          data-testid="script-on-error"
          aria-label="出错时"
          value={value.onError}
          onChange={(e) => change("onError", e.target.value as GlobalDraft['onError'])}
        >
          <option value="stop">停止运行</option>
          <option value="continue">继续下一项</option>
          <option value="pause">暂停，继续时跳过本次</option>
        </select>
      </label>
      <ItemHookField label="执行每个脚本之前" name="beforeEach" value={value.beforeEach} steps={steps} busy={busy} change={v=>change('beforeEach',v)} />
      <ItemHookField label="执行每个脚本之后" name="afterEach" value={value.afterEach} steps={steps} busy={busy} change={v=>change('afterEach',v)} />
      <span className="automation-field-hint script-hook-hint">每次执行本列表的脚本项时调用，包括重复执行；未启用或已达次数限制的项不调用。前后置内容不再触发前后置配置，手动停止后不执行后置。</span>
      <details>
        <summary>启动、循环与失败上限</summary>
        <label>启动等待（毫秒）<input type="number" min="0" max="86400000" placeholder="立即开始" value={value.startDelayMs} onChange={e=>change("startDelayMs",e.target.value)} /></label>
        <label>轮间额外等待（毫秒）<input type="number" min="0" max="86400000" placeholder="0" value={value.cycleDelayMs} onChange={e=>change("cycleDelayMs",e.target.value)} /></label>
        <label>本组失败上限（次）<input type="number" min="1" max="100000" placeholder="不限" value={value.failureLimit} onChange={e=>change("failureLimit",e.target.value)} /></label>
      </details>
    </fieldset>
  );
}
function ItemHookField({label,name,value,steps,busy,change}:{label:string;name:string;value:ScriptItemHook|undefined;steps:Pick<ScriptStep,'id'|'type'>[];busy:boolean;change:(value:ScriptItemHook|undefined)=>void}){
  const [choosing,setChoosing]=useState(false),[error,setError]=useState(''),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  return <fieldset className="script-hook-field" disabled={busy||choosing}>
    <label>{label}<select aria-label={label} data-testid={'script-'+name+'-kind'} value={value?.kind||''} onChange={e=>change(e.target.value==='step'?{kind:'step',stepId:steps[0]?.id||''}:e.target.value==='file'?{kind:'file',filePath:''}:undefined)}>
      <option value="">不执行</option><option value="step">列表中的脚本项</option><option value="file">本地脚本集文件</option>
    </select></label>
    {value?.kind==='step'&&<label>选择脚本项<select aria-label={label+'的脚本项'} data-testid={'script-'+name+'-step'} value={value.stepId} onChange={e=>change({kind:'step',stepId:e.target.value})}>
      {!steps.some(s=>s.id===value.stepId)&&<option value={value.stepId}>请选择有效脚本项</option>}
      {steps.map((s,i)=><option key={s.id} value={s.id}>{i+1}. {stepName(s)}</option>)}
    </select></label>}
    {value?.kind==='file'&&<><label>脚本集<input readOnly aria-label={label+'的文件'} value={value.filePath} placeholder="请选择皮皮猫 JSON 脚本集" /></label>
      <button type="button" className="secondary-button" data-testid={'script-'+name+'-choose'} onClick={async()=>{setError('');setChoosing(true);try{const file=await window.pipimao.chooseScriptFile();if(file&&alive.current)change({kind:'file',filePath:file.filePath});}catch(e){if(alive.current)setError((e as Error).message);}finally{if(alive.current)setChoosing(false);}}}>{choosing?'正在校验文件…':'选择文件'}</button></>}
    {error&&<p role="alert" className="automation-error">{error}</p>}
  </fieldset>;
}
export function StepFields({
  s,
  index,
  change,
  busy,
}: {
  s: StepDraft;
  index: number;
  change: (patch: StepPatch) => void;
  busy: boolean;
}) {
  if (isAdvanced(s))
    return <AdvancedFields s={s} index={index} change={change} busy={busy} />;
  if (s.type === "run-local-script")
    return (
      <LocalScriptFields s={s} index={index} change={change} busy={busy} />
    );
  if (s.type === "navigate-url")
    return (
      <fieldset disabled={busy} className="automation-step-fields">
        <label>
          目标网址（选填）
          <textarea
            autoFocus
            rows={3}
            maxLength={8192}
            aria-label={`目标网址 ${index + 1}`}
            placeholder="留空打开当前搜索引擎首页，例如 https://www.baidu.com/"
            value={s.url}
            onChange={(e) => change({ url: e.target.value })}
          />
        </label>
        <span className="automation-field-hint">
          支持 HTTP/HTTPS、域名，以及
          /路径、./、../、?参数、#锚点形式的相对网址。
        </span>
        <label>
          跳转前等待（选填）<em>ms</em>
          <input
            type="number"
            min="0"
            max="60000"
            step="100"
            aria-label={`跳转前等待 ${index + 1}`}
            placeholder="留空沿用全局步骤间隔"
            value={s.delayMs}
            onChange={(e) => change({ delayMs: e.target.value })}
          />
        </label>
        <p className="automation-hint">
          留空沿用全局间隔，作为第一项时立即开始；0
          表示立即跳转。网址留空打开当前搜索引擎首页，默认百度。
        </p>
        <p className="automation-hint">
          在绑定标签内打开，保留账号空间。页面导航完成后继续，加载超时使用全局“查找超时”。可作为第一项从浏览器首页开始。
        </p>
      </fieldset>
    );
  if (s.type === "reload-page")
    return (
      <fieldset disabled={busy} className="automation-step-fields">
        <label>
          刷新前等待（选填）<em>ms</em>
          <input
            autoFocus
            type="number"
            min="0"
            max="60000"
            step="100"
            aria-label={`刷新前等待 ${index + 1}`}
            placeholder="留空沿用全局步骤间隔"
            value={s.delayMs}
            onChange={(e) => change({ delayMs: e.target.value })}
          />
        </label>
        <p className="automation-hint">
          留空使用全局步骤间隔，作为第一项时立即开始；填写后覆盖该项前的间隔，0
          表示立即刷新。最多 60,000 ms。
        </p>
        <p className="automation-hint">
          刷新绑定的网页标签，保留其账号空间。等待主页面加载完成后继续，加载超时使用全局“查找超时”；停止会取消本项启动的加载。
        </p>
      </fieldset>
    );
  return (
    <fieldset disabled={busy} className="automation-step-fields">
      <label>
        {s.type === "submit-form" ? "提交按钮文字（选填）" : "要点击的文字"}
        <textarea
          autoFocus
          data-testid={`script-text-${s.id}`}
          aria-label={`${s.type === "submit-form" ? "提交按钮文字" : "点击文字内容"} ${index + 1}`}
          rows={2}
          maxLength={500}
          placeholder={
            s.type === "submit-form"
              ? "例如：登录游戏；留空自动确定按钮"
              : "例如：登录、下一页、确认"
          }
          value={s.text}
          onChange={(e) => change({ text: e.target.value })}
        />
      </label>
      {s.type === "click-text" && (
        <>
          <label>
            点击后验证文字（选填）
            <input
              aria-label={`点击后验证文字 ${index + 1}`}
              maxLength={500}
              value={s.verifyText || ""}
              placeholder="点击后出现任一文字才继续；分号分隔"
              onChange={(e) => change({ verifyText: e.target.value })}
            />
          </label>
        </>
      )}
      <div className="automation-fields">
        <label>
          匹配方式
          <select
            data-testid={`script-match-${s.id}`}
            aria-label={`匹配方式 ${index + 1}`}
            value={s.match}
            onChange={(e) =>
              change({
                match: e.target.value as "exact" | "contains",
              })
            }
          >
            <option value="exact">精确匹配</option>
            <option value="contains">包含文字</option>
          </select>
        </label>
        <div>
          <label>
            {s.type === "submit-form"
              ? "表单序号（0 自动）"
              : "第几个匹配（0 随机，负数倒数）"}
            <input
              data-testid={`script-index-${s.id}`}
              aria-label={`${s.type === "submit-form" ? "表单序号" : "匹配序号"} ${index + 1}`}
              type="number"
              min={-1000}
              max="1000"
              value={s.index}
              disabled={s.type === "click-text" && s.index === "0"}
              onChange={(e) => change({ index: e.target.value })}
            />
          </label>
          {s.type === "click-text" && (
            <label className="automation-checkbox" style={{ marginTop: 6 }}>
              <input
                type="checkbox"
                aria-label={`随机匹配 ${index + 1}`}
                checked={s.index === "0"}
                onChange={(e) =>
                  change({ index: e.target.checked ? "0" : "1" })
                }
              />
              随机匹配
            </label>
          )}
        </div>
      </div>
      {s.type==='click-text'&&<><label className="automation-checkbox"><input type="checkbox" checked={!!s.alternatives} onChange={e=>change({alternatives:e.target.checked})}/>分号分隔备选文字</label><label className="automation-checkbox"><input type="checkbox" checked={!!s.linksOnly} onChange={e=>change({linksOnly:e.target.checked})}/>仅匹配网页链接（文字留空匹配全部链接）</label></>}
      {s.type === "submit-form" && (
        <FormFields s={s} change={change} index={index} />
      )}
      <label className="automation-checkbox">
        <input
          type="checkbox"
          aria-label={`区分大小写 ${index + 1}`}
          checked={s.caseSensitive}
          onChange={(e) => change({ caseSensitive: e.target.checked })}
        />
        区分大小写
      </label>
      <label>
        出现文字（选填）
        <input
          aria-label={`出现文字 ${index + 1}`}
          maxLength={500}
          placeholder="可选，例如：加载完成;提交成功"
          value={s.appearText}
          onChange={(e) => change({ appearText: e.target.value })}
        />
        <span className="automation-field-hint">
          页面出现任一关键词后才执行；用 ; 分隔，留空不限制。
        </span>
      </label>
      <div className="automation-range">
        <span className="automation-field-hint">检索范围（选填）</span>
        <label>
          在此文字之后（选填）
          <input
            aria-label={`范围起点文字 ${index + 1}`}
            maxLength={500}
            placeholder="留空则不限制起点"
            value={s.range.after}
            onChange={(e) =>
              change({
                range: {
                  ...s.range,
                  mode: "between",
                  after: e.target.value,
                },
              })
            }
          />
        </label>
        <label>
          在此文字之前（选填）
          <input
            aria-label={`范围终点文字 ${index + 1}`}
            maxLength={500}
            placeholder="留空则不限制终点"
            value={s.range.before}
            onChange={(e) =>
              change({
                range: {
                  ...s.range,
                  mode: "between",
                  before: e.target.value,
                },
              })
            }
          />
        </label>
        <p className="automation-hint">
          只填写一端时按单边界检索，两端都填则检索两者之间；都留空则检索整个页面。已填文字未出现时等待至超时。
        </p>
      </div>
    </fieldset>
  );
}

function AdvancedFields({
  s,
  index,
  change,
  busy,
}: {
  s: Extract<StepDraft, { params: unknown }>;
  index: number;
  change: (patch: StepPatch) => void;
  busy: boolean;
}) {
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const def = advancedCatalog[s.type],
    set = (key: string, value: string | number | boolean | null) =>
      change({ params: { ...s.params, [key]: value } });
  return (
    <fieldset disabled={busy} className="automation-step-fields">
      <p className="automation-hint">{def.hint}</p>
      {isVision(s.type) && <VisionPicker key={s.id} type={s.type} p={s.params} update={patch=>change({params:{...s.params,...patch}})} />}
      <label>
        执行前等待（选填）<em>ms</em>
        <input
          type="number"
          aria-label={`执行前等待 ${index + 1}`}
          min={0}
          max={60000}
          value={s.delayMs}
          onChange={(e) => change({ delayMs: e.target.value })}
          placeholder="留空沿用全局间隔"
        />
      </label>
      {def.fields
        .filter((f) => f.key!=="template" && advancedFieldVisible(s.type, f.key, s.params))
        .map((f) => (
          <label key={f.key}>
            {f.label}
            {f.kind === "boolean" ? (
              <input
                type="checkbox"
                aria-label={f.label}
                checked={!!s.params[f.key]}
                onChange={(e) => set(f.key, e.target.checked)}
              />
            ) : f.options ? (
              <select
                aria-label={f.label}
                value={String(s.params[f.key])}
                onChange={(e) => set(f.key, e.target.value)}
              >
                {f.options.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            ) : f.kind === "script" || f.kind === "plugin" ? (
              <>
                <input
                  readOnly
                  aria-label={f.label}
                  value={String(s.params[f.key] || "")}
                  title={String(s.params[f.key] || "")}
                  placeholder="未选择文件"
                />
                <span>
                  <button
                    type="button"
                    className="secondary-button"
                    aria-label={`选择${f.label}`}
                    onClick={async () => {
                      setError("");
                      try {
                        const file =
                          f.kind === "script"
                            ? await window.pipimao.chooseScriptFile()
                            : await window.pipimao.choosePluginFile();
                        if (file && alive.current) set(f.key, file.filePath);
                      } catch (e) {
                        if (alive.current) setError((e as Error).message);
                      }
                    }}
                  >
                    选择文件
                  </button>
                  {!f.required && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => set(f.key, "")}
                    >
                      清除
                    </button>
                  )}
                </span>
              </>
            ) : f.kind === "textarea" ? (
              <textarea
                aria-label={f.label}
                rows={4}
                value={String(s.params[f.key] ?? "")}
                onChange={(e) => set(f.key, e.target.value)}
              />
            ) : (
              <input
                type={f.kind === "number" ? "number" : "text"}
                aria-label={f.label}
                min={f.min}
                max={f.max}
                value={String(s.params[f.key] ?? "")}
                onChange={(e) =>
                  set(
                    f.key,
                    f.kind === "number"
                      ? e.target.value === ""
                        ? null
                        : Number(e.target.value)
                      : e.target.value,
                  )
                }
              />
            )}
          </label>
        ))}
      {error && (
        <p role="alert" className="automation-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}
export function ExecutionFields({
  s,
  change,
}: {
  s: StepDraft;
  change: (p: StepPatch) => void;
}) {
  return (
    <>
    <details>
      <summary>超时与出错处理</summary>
      <label>本项操作超时（毫秒）<input type="number" min="100" max="60000" placeholder="沿用全局超时" value={s.timeoutMs ?? ""} onChange={e=>change({timeoutMs:e.target.value===""?undefined:Number(e.target.value)})} /></label>
      <label>本项出错时
        <select aria-label="本项出错时" value={s.onError ?? ""} onChange={e=>change({onError:e.target.value===""?undefined:e.target.value as ScriptStep["onError"]})}>
          <option value="">沿用全局设置</option><option value="stop">停止运行</option><option value="continue">继续下一项</option><option value="pause">暂停，继续时跳过本次</option>
        </select>
      </label>
    </details>
    <details>
      <summary>重复与次数限制</summary>
      {(s.type === "click-text" || s.type === "submit-form") && (
        <label>
          本项执行前等待（选填，毫秒）
          <input
            aria-label="本项执行前等待"
            type="number"
            min={0}
            max={60000}
            value={s.waitMs ?? ""}
            placeholder="沿用全局间隔"
            onChange={(e) =>
              change({
                waitMs: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
        </label>
      )}
      <label>
        每次执行重复次数
        <input
          aria-label="每次执行重复次数"
          type="number"
          min={1}
          max={1000}
          value={s.repeat ?? 1}
          onChange={(e) =>
            change({
              repeat:
                e.target.value === "" ? undefined : Number(e.target.value),
            })
          }
        />
      </label>
      <label>
        本次运行最多执行次数（选填）
        <input
          aria-label="本次运行最多执行次数"
          type="number"
          min={1}
          max={1000000}
          placeholder="不限"
          value={s.limit ?? ""}
          onChange={(e) =>
            change({
              limit: e.target.value === "" ? null : Number(e.target.value),
            })
          }
        />
      </label>
    </details>
    </>
  );
}

function FormFields({
  s,
  change,
  index,
}: {
  s: SubmitDraft;
  change: (patch: StepPatch) => void;
  index: number;
}) {
  const field = (i: number, patch: Partial<FormInputDraft>) =>
    change({
      inputs: s.inputs.map((f, j) => (j === i ? { ...f, ...patch } : f)),
    });
  return (
    <section className="form-input-config">
      <label className="automation-checkbox">
        <input
          type="checkbox"
          aria-label="填写后提交表单"
          checked={s.submit !== false}
          onChange={(e) => change({ submit: e.target.checked })}
        />
        填写后提交表单
      </label>
      <p className="automation-hint">
        表单序号按页面顺序，负数从末尾计数；0
        自动按按钮文字确定唯一表单。多个匹配时请补充条件。
      </p>
      <label className="automation-checkbox">
        <input
          type="checkbox"
          aria-label={`空内容保留当前值 ${index + 1}`}
          checked={s.keepEmpty}
          onChange={(e) => change({ keepEmpty: e.target.checked })}
        />
        空内容保留页面当前值
      </label>
      <div className="automation-heading">
        <h3>
          有序字段列表 <span>{s.inputs.length}</span>
        </h3>
        <button
          type="button"
          className="text-button"
          data-testid="form-input-add"
          disabled={s.inputs.length >= 50}
          onClick={() =>
            change({
              inputs: [
                ...s.inputs,
                {
                  ...createFormInput(s.inputs.length + 1),
                  index: String(s.inputs.length + 1),
                },
              ],
            })
          }
        >
          ＋ 字段
        </button>
      </div>
      {s.inputs.map((f, i) => (
        <div className="form-input-row" key={i}>
          <div className="form-input-heading">
            <strong>字段 {i + 1}</strong>
            <label>
              第
              <input
                type="number"
                min="-1000"
                max="1000"
                aria-label={`输入框序号 ${i + 1}`}
                value={f.index}
                onChange={(e) => field(i, { index: e.target.value })}
              />
              个
            </label>
            <button
              type="button"
              className="text-button"
              aria-label={`上移字段 ${i + 1}`}
              disabled={i === 0}
              onClick={() => {
                const inputs = [...s.inputs];
                [inputs[i - 1], inputs[i]] = [inputs[i], inputs[i - 1]];
                change({ inputs });
              }}
            >
              ↑
            </button>
            <button
              type="button"
              className="text-button"
              aria-label={`下移字段 ${i + 1}`}
              disabled={i === s.inputs.length - 1}
              onClick={() => {
                const inputs = [...s.inputs];
                [inputs[i + 1], inputs[i]] = [inputs[i], inputs[i + 1]];
                change({ inputs });
              }}
            >
              ↓
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={`移除输入框 ${i + 1}`}
              onClick={() =>
                change({ inputs: s.inputs.filter((_, j) => j !== i) })
              }
            >
              <Icon name="close" size={14} />
            </button>
          </div>
          <div className="automation-fields">
            <label>
              控件类型
              <select
                aria-label={`字段控件 ${i + 1}`}
                value={f.control || "input"}
                onChange={(e) =>
                  field(i, {
                    control: e.target.value as FormInput["control"],
                    index: "1",
                    value: "",
                    values: undefined,
                    binding: undefined,
                    mode: "fixed",
                    random: undefined,
                  })
                }
              >
                <option value="input">输入框 / 文本域</option>
                <option value="radio">单选按钮组</option>
                <option value="checkbox">复选框组</option>
                <option value="select">下拉选择</option>
              </select>
            </label>
            <label>
              填写方式
              <select
                aria-label={`字段填写方式 ${i + 1}`}
                value={f.mode || (f.binding ? "variable" : "fixed")}
                onChange={(e) =>
                  field(i, {
                    mode: e.target.value as FormInput["mode"],
                    binding: undefined,
                    ...(e.target.value === "random" &&
                    (!f.control || f.control === "input")
                      ? {
                          random:
                            f.random || normalizeRandomSettings(undefined),
                        }
                      : {}),
                  })
                }
              >
                <option value="fixed">
                  {!f.control || f.control === "input"
                    ? "固定内容"
                    : "指定选项"}
                </option>
                <option value="variable">运行变量</option>
                <option value="random">
                  {!f.control || f.control === "input"
                    ? "随机内容"
                    : "随机选择"}
                </option>
                <option value="keep">保留当前值</option>
              </select>
            </label>
          </div>
          {f.mode === "random" && (!f.control || f.control === "input") && (
            <FormRandomFields
              value={f.random}
              index={i}
              change={(random) => field(i, { random })}
            />
          )}
          {f.mode === "random" &&
            (f.control === "checkbox" || f.control === "select") && (
              <div className="automation-fields">
                <label>
                  最少选择数
                  <input
                    aria-label={`最少选择数 ${i + 1}`}
                    type="number"
                    min="0"
                    max="100"
                    value={f.minChoices ?? 1}
                    onChange={(e) =>
                      field(i, { minChoices: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  最多选择数
                  <input
                    aria-label={`最多选择数 ${i + 1}`}
                    type="number"
                    min="0"
                    max="100"
                    value={f.maxChoices ?? 1}
                    onChange={(e) =>
                      field(i, { maxChoices: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
            )}
          {f.mode !== "random" &&
            f.mode !== "keep" &&
            (f.control === "radio" ||
              f.control === "checkbox" ||
              f.control === "select") && (
              <>
                <label>
                  选项匹配方式
                  <select
                    aria-label={`选项匹配方式 ${i + 1}`}
                    value={f.matchBy || "value"}
                    onChange={(e) =>
                      field(i, {
                        matchBy: e.target.value as FormInput["matchBy"],
                      })
                    }
                  >
                    <option value="value">选项值 value</option>
                    <option value="text">显示文字</option>
                    <option value="index">选项序号（负数倒数）</option>
                  </select>
                </label>
                {f.mode !== "variable" && (
                  <label>
                    指定选项（每行一个）
                    <textarea
                      aria-label={`选项内容 ${i + 1}`}
                      rows={2}
                      value={f.values?.join("\n") ?? f.value}
                      onChange={(e) =>
                        field(i, {
                          values: e.target.value.split(/\r?\n/).filter(Boolean),
                          value: "",
                        })
                      }
                    />
                  </label>
                )}
              </>
            )}
          {f.mode !== "random" &&
            f.mode !== "keep" &&
            f.mode !== "variable" &&
            (!f.control || f.control === "input") && (
              <label>
                填入内容
                {f.secret ? (
                  <input
                    type="password"
                    autoComplete="off"
                    maxLength={5000}
                    aria-label={`输入框内容 ${i + 1}`}
                    value={f.value}
                    onChange={(e) => field(i, { value: e.target.value })}
                  />
                ) : (
                  <textarea
                    rows={2}
                    maxLength={5000}
                    aria-label={`输入框内容 ${i + 1}`}
                    placeholder="留空可保留当前值"
                    value={f.value}
                    onChange={(e) => field(i, { value: e.target.value })}
                  />
                )}
              </label>
            )}
          {f.mode !== "random" && f.mode !== "keep" && (
            <label>
              运行变量（选填）
              <input
                aria-label={`输入框运行变量 ${i + 1}`}
                value={f.binding || ""}
                placeholder="例如 account.password；运行时提供"
                onChange={(e) =>
                  field(i, { binding: e.target.value || undefined })
                }
              />
              {f.binding && (
                <span className="automation-field-hint">
                  运行时使用变量值，模板中的固定内容不参与填写。
                </span>
              )}
            </label>
          )}
          <div className="automation-fields">
            <label>
              在文字之后（选填）
              <input
                maxLength={500}
                aria-label={`输入框起点 ${i + 1}`}
                value={f.range.after}
                onChange={(e) =>
                  field(i, {
                    range: {
                      ...f.range,
                      mode: "between",
                      after: e.target.value,
                    },
                  })
                }
              />
            </label>
            <label>
              在文字之前（选填）
              <input
                maxLength={500}
                aria-label={`输入框终点 ${i + 1}`}
                value={f.range.before}
                onChange={(e) =>
                  field(i, {
                    range: {
                      ...f.range,
                      mode: "between",
                      before: e.target.value,
                    },
                  })
                }
              />
            </label>
          </div>
          <label className="automation-checkbox">
            <input
              type="checkbox"
              aria-label={`隐藏输入内容 ${i + 1}`}
              checked={f.secret}
              onChange={(e) => field(i, { secret: e.target.checked })}
            />
            隐藏显示内容
          </label>
        </div>
      ))}
      <p className="automation-hint">
        从上到下填写，全部回查通过后只提交一次。序号在所选类型和范围内计数，负数倒数；同名单选、复选按一组计数。下拉框支持单选与多选，单选随机时始终选一个。复选固定选项留空会清空该组。旧配置仍按输入框、文本域和单选下拉框计数。隐藏显示不等于加密保存。
      </p>
    </section>
  );
}

function FormRandomFields({
  value,
  index,
  change,
}: {
  value: FormInput["random"];
  index: number;
  change: (value: NonNullable<FormInput["random"]>) => void;
}) {
  // Use catalog defaults while editing; validation belongs to Save, so incomplete formats remain editable.
  const defaults = Object.fromEntries(
    advancedCatalog["fill-random"].fields.map((f) => [f.key, f.value]),
  );
  const settings = { ...defaults, ...value };
  return (
    <div className="automation-step-fields">
      {advancedCatalog["fill-random"].fields
        .filter(
          (f) =>
            !["inputIndex", "after", "before"].includes(f.key) &&
            advancedFieldVisible("fill-random", f.key, settings),
        )
        .map((f) => (
          <label key={f.key}>
            {f.label}
            {f.options ? (
              <select
                aria-label={`随机字段 ${index + 1} ${f.label}`}
                value={String(settings[f.key])}
                onChange={(e) =>
                  change({ ...settings, [f.key]: e.target.value })
                }
              >
                {f.options.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            ) : f.kind === "boolean" ? (
              <input
                type="checkbox"
                aria-label={`随机字段 ${index + 1} ${f.label}`}
                checked={!!settings[f.key]}
                onChange={(e) =>
                  change({ ...settings, [f.key]: e.target.checked })
                }
              />
            ) : f.kind === "textarea" ? (
              <textarea
                rows={2}
                aria-label={`随机字段 ${index + 1} ${f.label}`}
                value={String(settings[f.key] ?? "")}
                onChange={(e) =>
                  change({ ...settings, [f.key]: e.target.value })
                }
              />
            ) : (
              <input
                type={f.kind === "number" ? "number" : "text"}
                min={f.min}
                max={f.max}
                aria-label={`随机字段 ${index + 1} ${f.label}`}
                value={String(settings[f.key] ?? "")}
                onChange={(e) =>
                  change({
                    ...settings,
                    [f.key]:
                      f.kind === "number"
                        ? e.target.value === ""
                          ? null
                          : Number(e.target.value)
                        : e.target.value,
                  })
                }
              />
            )}
          </label>
        ))}
    </div>
  );
}

function LocalScriptFields({
  s,
  index,
  change,
  busy,
}: {
  s: Extract<StepDraft, { type: "run-local-script" }>;
  index: number;
  change: (patch: StepPatch) => void;
  busy: boolean;
}) {
  const [choosing, setChoosing] = useState(false),
    [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return (
    <fieldset disabled={busy || choosing} className="automation-step-fields">
      <label>
        本地脚本集文件
        <input
          readOnly
          aria-label={`本地脚本文件 ${index + 1}`}
          value={s.filePath}
          placeholder="请选择皮皮猫 JSON 脚本集"
        />
      </label>
      <button
        type="button"
        className="secondary-button"
        data-testid="local-script-choose"
        onClick={async () => {
          setError("");
          setChoosing(true);
          try {
            const file = await window.pipimao.chooseScriptFile();
            if (file && alive.current) change({ filePath: file.filePath });
          } catch (e) {
            if (alive.current) setError((e as Error).message);
          } finally {
            if (alive.current) setChoosing(false);
          }
        }}
      >
        {choosing ? "正在校验文件…" : "选择文件"}
      </button>
      {error && (
        <p role="alert" className="automation-error">
          {error}
        </p>
      )}
      <span className="automation-field-hint">
        支持皮皮猫 JSON 脚本集。可先从抽屉右上角导出当前配置作为文件。旧版
        zds/zdpk 暂不支持。
      </span>
      <label>
        调用前等待（选填）<em>ms</em>
        <input
          type="number"
          min="0"
          max="60000"
          step="100"
          aria-label={`调用前等待 ${index + 1}`}
          value={s.delayMs}
          placeholder="留空沿用全局步骤间隔"
          onChange={(e) => change({ delayMs: e.target.value })}
        />
      </label>
      <p className="automation-hint">
        子脚本使用自己的全局配置，执行完返回父列表；停止会同时中断父子脚本。每次运行前重新读取并校验全部引用，运行中使用本次快照。
      </p>
    </fieldset>
  );
}
