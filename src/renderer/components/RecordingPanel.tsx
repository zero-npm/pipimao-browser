import { useState } from "react";
import type { BrowserState } from "../../shared/types";
import { stepName } from "../../shared/scripts";
export function RecordingPanel({ state }: { state: BrowserState }) {
  const session = state.script.recording!;
  const [mode, setMode] = useState<"new" | "merge">("merge"),
    [position, setPosition] = useState(
      String(state.script.config.steps.length),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const perform = async (operation: () => Promise<unknown>) => {
    setError("");
    setBusy(true);
    try {
      await operation();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const sameTab = state.activeId === session.tabId;
  return (
    <section className="recording-panel" data-testid="recording-panel">
      <div className="automation-heading">
        <h3>{session.status === "recording" ? "● 正在录制" : "录制预览"}</h3>
        <span>{session.steps.length} 项</span>
      </div>
      {!sameTab ? (
        <button
          className="secondary-button"
          disabled={busy}
          onClick={() =>
            void perform(() => window.pipimao.tab("activate", session.tabId))
          }
        >
          切回录制标签
        </button>
      ) : (
        <>
          {session.status === "recording" ? (
            <>
              <p>在左侧网页操作，动作会转换成脚本项。</p>
              <button
                className="primary-button"
                data-testid="recording-finish"
                disabled={busy}
                onClick={() =>
                  void perform(() =>
                    window.pipimao.recording("finish", { id: session.id }),
                  )
                }
              >
                结束录制并预览
              </button>
            </>
          ) : (
            <>
              <ol className="recorded-steps">
                {session.steps.map((step, index) => (
                  <li key={step.id}>
                    {index + 1}.{" "}
                    {step.type === "submit-form" && step.submit === false
                      ? "表单填写"
                      : stepName(step)}{" "}
                    <span>
                      {"text" in step
                        ? step.text
                        : "url" in step
                          ? step.url
                          : ""}
                    </span>
                  </li>
                ))}
              </ol>
              <label>
                保存方式
                <select
                  aria-label="录制保存方式"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as "new" | "merge")}
                >
                  <option value="merge">合并当前窗口脚本</option>
                  <option value="new">新建当前窗口脚本</option>
                </select>
              </label>
              {mode === "merge" ? (
                <label>
                  插入位置
                  <select
                    aria-label="录制插入位置"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                  >
                    {Array.from(
                      { length: state.script.config.steps.length + 1 },
                      (_, index) => (
                        <option key={index} value={String(index)}>
                          {index === 0
                            ? "列表开头"
                            : `第 ${index} 项之后${index === state.script.config.steps.length ? "（末尾）" : ""}`}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              ) : (
                <p>用录制内容新建并绑定当前窗口；可先导出原脚本备份。</p>
              )}
              <button
                className="primary-button"
                data-testid="recording-apply"
                disabled={busy || !session.steps.length}
                onClick={() =>
                  void perform(() =>
                    window.pipimao.recording("apply", {
                      id: session.id,
                      mode,
                      position: mode === "new" ? 0 : Number(position),
                    }),
                  )
                }
              >
                保存录制
              </button>
              <button
                className="text-button"
                disabled={busy || !session.steps.length}
                onClick={() =>
                  void perform(() =>
                    window.pipimao.exportScript({
                      ...state.script.config,
                      steps: session.steps,
                    }),
                  )
                }
              >
                导出录制为新文件
              </button>
            </>
          )}
        </>
      )}
      {session.warnings.length > 0 && (
        <ul className="recording-warnings">
          {session.warnings.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      <button
        className="text-button"
        data-testid="recording-discard"
        disabled={busy}
        onClick={() =>
          void perform(() =>
            window.pipimao.recording("discard", { id: session.id }),
          )
        }
      >
        丢弃录制
      </button>
      {error && (
        <p role="alert" className="automation-error">
          {error}
        </p>
      )}
    </section>
  );
}
