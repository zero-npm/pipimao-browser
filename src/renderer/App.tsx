import {AiSettings} from "./components/AiSettings";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode, CSSProperties } from "react";
import type {
  BrowserState,
  BrowserAction,
  Library,
  PageRecord,
  ProxySettings,
} from "../shared/types";
import {PromotionHome} from "./components/PromotionHome";
import { Cat, Icon } from "./components/Icon";
import { contacts, copyContact } from "../shared/contact.mjs";
import type { IconName } from "./components/Icon";
import { ScriptDrawer } from "./components/ScriptDrawer";
import { AccountPreferences } from "./components/AccountPreferences";
import { createDefaultScriptConfig } from "../shared/scripts";
import type { ScriptConfig } from "../shared/scripts";

const initial: BrowserState = {
  mode: "home",
  url: "",
  title: "皮皮猫浏览器",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  notice: null,
  recent: [],
  version: "0.4.10",
  tabs: [],
  activeId: "",
  bookmarked: false,
  settings: {
    search: "baidu",
    restoreTabs: true,
    askDownload: true,
    downloadPath: "",
  },
  downloads: [],
  libraryRevision: 0,
  find: { active: false, matches: 0, ordinal: 0 },
  auth: null,
  script: { config: createDefaultScriptConfig(), run: null },
};
type Route =
  "browser" | "windows" | "settings" | "history" | "bookmarks" | "downloads" | "author" | "feedback";
const bridge = () => window.pipimao;
export function App() {
  const [state, setState] = useState(initial),
    [route, setRoute] = useState<Route>("browser"),
    [menu, setMenu] = useState(false),
    [scripts, setScripts] = useState(false),
    [preview, setPreview] = useState<string | null>(null);
  const [scriptWidth, setScriptWidth] = useState(() => {
    const width = Number(localStorage.getItem("pipimao-script-width"));
    return Number.isInteger(width) && width >= 220 && width <= 380
      ? width
      : 240;
  });
  const [draft, setDraft] = useState(""),
    [homeVisits, setHomeVisits] = useState(0),
    [editing, setEditing] = useState(false),
    [error, setError] = useState(""),
    [finding, setFinding] = useState(false),
    [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null),
    stage = useRef<HTMLDivElement>(null),
    findInput = useRef<HTMLInputElement>(null),
    token = useRef(0);
  const tab = state.tabs.find((t) => t.id === state.activeId);
  useEffect(() => {
    if (state.script.run?.status === "paused") {
      setMenu(false);
      setRoute("browser");
      setScripts(true);
    }
  }, [state.script.run?.id, state.script.run?.status]);
  const showWeb =
    route === "browser" &&
    state.mode === "web" &&
    !state.error &&
    !menu &&
    !state.auth;
  useEffect(() => {
    localStorage.setItem("pipimao-script-width", String(scriptWidth));
    run(bridge().scriptPanel(scripts, scriptWidth));
  }, [scripts, scriptWidth]);
  const run = (p: Promise<unknown>) =>
    void p.catch((e) => setError(e.message || "操作未完成"));
  function closeMenu() {
    token.current++;
    setMenu(false);
    setScripts(false);
    setPreview(null);
  }
  function changeRoute(next: Route) {
    closeMenu();
    setRoute(next);
    setFinding(false);
    run(bridge().action("find-close"));
  }
  function startFind() {
    closeMenu();
    setRoute("browser");
    setFinding(true);
    setTimeout(() => findInput.current?.focus(), 0);
  }
  useEffect(() => {
    if (!window.pipimao) {
      setError("请通过桌面应用打开皮皮猫浏览器");
      return;
    }
    const a = bridge().onState(setState),
      b = bridge().onFocusAddress(() => {
        input.current?.focus();
        input.current?.select();
      }),
      c = bridge().onCommand((command) => {
        if (command === "find") startFind();
        else if (command === "scripts") run(toggleScripts());
        else if (
          command === "history" ||
          command === "bookmarks" ||
          command === "downloads"
        )
          changeRoute(command);
        else {
          closeMenu();
          setRoute("browser");
          setFinding(false);
        }
      });
    run(bridge().getState().then(setState));
    return () => {
      a();
      b();
      c();
    };
  }, []);
  useEffect(() => {
    if (!editing) setDraft(state.mode === "home" ? "" : state.url);
  }, [state.url, state.mode, state.activeId, editing]);
  useEffect(() => {
    setFinding(false);
    setQuery("");
  }, [state.activeId]);
  useEffect(() => {
    if (!state.find.active && state.find.matches === 0 && !finding)
      setQuery("");
  }, [state.find.active]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(""), 6000);
    return () => clearTimeout(timer);
  }, [error]);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || !window.pipimao) return;
    const sync = () => {
      const r = element.getBoundingClientRect();
      run(
        bridge().setLayout({
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          visible: showWeb,
        }),
      );
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    window.addEventListener("resize", sync);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [showWeb, finding, error, state.notice]);
  async function open(value: string) {
    setError("");
    const result = await bridge().navigate(value);
    if (!result.ok) {
      setError(result.message);
      input.current?.focus();
      return;
    }
    closeMenu();
    setRoute("browser");
    setEditing(false);
    input.current?.blur();
  }
  const act = (value: BrowserAction) => {
    setError("");
    run(bridge().action(value));
  };
  const home = () => {
    setHomeVisits(n=>n+1);
    changeRoute("browser");
    act("home");
  };
  async function toggleMenu() {
    if (menu) {
      closeMenu();
      return;
    }
    const id = ++token.current;
    const image = route === "browser" && state.mode === "web" ? preview || (await bridge().capturePreview()) : null;
    if (id !== token.current) return;
    setPreview(image);
    setScripts(false);
    setMenu(true);
  }
  async function toggleScripts() {
    ++token.current;
    setMenu(false);
    setPreview(null);
    setScripts((open) => !open);
  }
  async function startScript(config: ScriptConfig, stepId?: string) {
    await bridge().startScript(config, stepId);
    ++token.current;
    setMenu(false);
    setPreview(null);
    setScripts(true);
    setRoute("browser");
  }
  function back() {
    if (menu || scripts) closeMenu();
    else if (route !== "browser") changeRoute("browser");
    else act("back");
  }
  const canBack = menu || scripts || route !== "browser" || state.canGoBack;
  const notify = error || state.notice;
  function menuAction(value: BrowserAction) {
    closeMenu();
    if (["new-tab", "private-tab", "reopen-tab"].includes(value))
      changeRoute("browser");
    act(value);
  }
  return (
    <div
      className={`app-shell ${tab?.private ? "private-mode" : ""} ${scripts ? "scripts-open" : ""}`}
      style={{ "--script-width": `${scriptWidth}px` } as CSSProperties}
    >
      <header className="app-header">
        <div className="address-row">
          <form
            className={`address-box ${editing ? "is-editing" : ""}`}
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              run(open(draft));
            }}
          >
            <span
              className="address-symbol"
              title={
                state.url.startsWith("https:")
                  ? "HTTPS 加密连接"
                  : "搜索或普通 HTTP 连接"
              }
            >
              <Icon
                name={
                  state.mode === "home" || editing
                    ? "search"
                    : state.url.startsWith("https:")
                      ? "lock"
                      : "globe"
                }
                size={17}
              />
            </span>
            <input
              ref={input}
              data-testid="address-input"
              aria-label="搜索或输入网址"
              placeholder="搜索或输入网址"
              value={draft}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onFocus={() => setEditing(true)}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setEditing(false);
                  input.current?.blur();
                }
              }}
            />
            {editing && draft ? (
              <button
                type="submit"
                className="address-submit"
                data-testid="address-submit"
                aria-label="打开网址"
                onMouseDown={(e) => e.preventDefault()}
              >
                <Icon name="arrow" size={18} />
              </button>
            ) : (
              <span className="key-hint">Ctrl L</span>
            )}
          </form>
          <button
            className="icon-button"
            data-testid="reload-button"
            aria-label={state.loading ? "停止加载" : "刷新网页"}
            disabled={state.mode === "home"}
            onClick={() => act(state.loading ? "stop" : "reload")}
          >
            <Icon name={state.loading ? "close" : "reload"} size={19} />
          </button>
        </div>
        {!scripts && state.script.recording && (
          <div className="recording-bar">
            <span>
              {state.script.recording.status === "recording"
                ? "● 正在录制"
                : "录制待保存"}{" "}
              · {state.script.recording.steps.length} 项
            </span>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                run(
                  (async () => {
                    if (state.script.recording?.status === "recording")
                      await bridge().recording("finish", {
                        id: state.script.recording.id,
                      });
                    setMenu(false);
                    setRoute("browser");
                    setScripts(true);
                  })(),
                )
              }
            >
              {state.script.recording.status === "recording"
                ? "结束录制"
                : "查看预览"}
            </button>
          </div>
        )}
        {finding && (
          <div className="find-bar" data-testid="find-bar">
            <Icon name="search" size={16} />
            <input
              ref={findInput}
              aria-label="在页面中查找"
              placeholder="在页面中查找"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                run(bridge().find(e.target.value));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  run(bridge().find(query, !e.shiftKey, true));
                }
                if (e.key === "Escape") {
                  setFinding(false);
                  act("find-close");
                }
              }}
            />
            <small aria-live="polite">
              {state.find.ordinal}/{state.find.matches}
            </small>
            <button
              className="icon-button"
              aria-label="上一个匹配"
              onClick={() => run(bridge().find(query, false, true))}
            >
              <Icon name="back" size={17} />
            </button>
            <button
              className="icon-button"
              aria-label="下一个匹配"
              onClick={() => run(bridge().find(query, true, true))}
            >
              <Icon name="forward" size={17} />
            </button>
            <button
              className="icon-button"
              aria-label="关闭查找"
              onClick={() => {
                setFinding(false);
                act("find-close");
              }}
            >
              <Icon name="close" size={17} />
            </button>
          </div>
        )}
        {notify && (
          <div className="notice" role="alert">
            <Icon name="info" size={15} />
            <span>{notify}</span>
            <button
              aria-label="关闭提示"
              onClick={() => {
                setError("");
                act("dismiss-notice");
              }}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
        <div
          className={`load-progress ${state.loading && state.mode === "web" ? "is-loading" : ""}`}
          aria-hidden="true"
        />
      </header>
      <main
        className={`content-area browser-content full-browser script-tools ${scripts ? "has-script-panel" : ""}`}
        data-testid="content-area"
      >
        <div ref={stage} className="browser-stage" data-testid="browser-stage">
          {route === "browser" && state.mode === "home" && (
            <PromotionHome key={state.activeId} activation={(state.homeActivation??0)+homeVisits} privateMode={!!tab?.private} open={(v)=>run(open(v))}/>
          )}
          {route === "browser" && state.mode === "web" && !state.error && (
            <div
              className="web-surface"
              data-testid="web-surface"
              aria-label="网页内容"
            />
          )}
          {route === "browser" && state.error && (
            <div className="error-page" data-testid="error-page">
              <Icon name="globe" size={36} />
              <h1>{state.error}</h1>
              <p>请检查网址、网络或当前空间的代理设置。</p>
              <span className="failed-url">{state.url}</span>
              <button className="primary-button" onClick={() => act("reload")}>
                <Icon name="reload" size={17} />
                重新加载
              </button>
              <button className="text-button" onClick={home}>
                返回首页
              </button>
            </div>
          )}
          {route === "windows" && (
            <Tabs
              state={state}
              run={run}
              onSelect={() => changeRoute("browser")}
            />
          )}
          {(route === "history" || route === "bookmarks") && (
            <LibraryPage
              kind={route}
              revision={state.libraryRevision}
              run={run}
              open={(v) => run(open(v))}
            />
          )}
          {route === "downloads" && <Downloads state={state} run={run} />}
          {route === "settings" && <Settings state={state} run={run} />}
          {(route === "author" || route === "feedback") && <ContactPage key={route} kind={route} />}
          {menu && preview && route === "browser" && state.mode === "web" && (
            <img className="page-preview" src={preview} alt="当前网页预览" />
          )}
        </div>
        <aside
          className="script-rail"
          aria-label="脚本工具"
          hidden={menu || !!state.auth}
        >
          <button
            data-testid="script-toggle"
            className={`script-toggle ${scripts ? "is-open" : ""} ${state.script.run?.status === "running" ? "is-running" : ""}`}
            aria-label={scripts ? "收起脚本配置" : "展开脚本配置"}
            aria-expanded={scripts}
            aria-controls="script-panel"
            onClick={() => run(toggleScripts())}
          >
            <Icon name="script" size={17} />
            <span>脚本</span>
            <Icon name={scripts ? "forward" : "back"} size={13} />
          </button>
        </aside>
        {scripts && (
          <>
            <ScriptDrawer
              key={`${state.activeId}-${state.script.recording?.id || "idle"}`}
              state={state}
              onClose={closeMenu}
              onStart={startScript}
              width={scriptWidth}
              onWidth={setScriptWidth}
            />
          </>
        )}
        {menu && (
          <>
            <button
              className="overlay-backdrop"
              aria-label="关闭菜单"
              onClick={closeMenu}
            />
            <section
              className="menu-sheet"
              data-testid="menu-sheet"
              aria-label="浏览器菜单"
            >
              <div className="menu-sheet-header">
                <span>
                  {state.mode === "home" ? "网站推荐" : state.title}
                </span>
                <button
                  className="icon-button"
                  aria-label="收起菜单"
                  onClick={closeMenu}
                >
                  <Icon name="close" size={17} />
                </button>
              </div>
              <div className="menu-grid">
                <MenuButton
                  icon="bookmark"
                  label={state.bookmarked ? "取消书签" : "添加书签"}
                  disabled={state.mode !== "web"}
                  onClick={() => menuAction("bookmark")}
                  active={state.bookmarked}
                />
                <MenuButton
                  icon="bookmark"
                  label="书签"
                  onClick={() => changeRoute("bookmarks")}
                />
                <MenuButton
                  icon="clock"
                  label="历史"
                  onClick={() => changeRoute("history")}
                />
                <MenuButton
                  icon="download"
                  label="下载"
                  onClick={() => changeRoute("downloads")}
                />
                <MenuButton
                  icon="plus"
                  label="新建标签"
                  onClick={() => menuAction("new-tab")}
                />
                <MenuButton
                  icon="shield"
                  label="无痕标签"
                  onClick={() => menuAction("private-tab")}
                />
                <MenuButton
                  icon="search"
                  label="页面查找"
                  disabled={state.mode !== "web"}
                  onClick={startFind}
                />
                <MenuButton
                  icon="settings"
                  label="设置"
                  onClick={() => changeRoute("settings")}
                />
                <MenuButton
                  icon="globe"
                  label={tab?.mobile ? "电脑网页" : "手机网页"}
                  onClick={() => menuAction("mobile")}
                  active={tab?.mobile}
                />
                <MenuButton
                  icon="windows"
                  label="全屏"
                  onClick={() => menuAction("fullscreen")}
                />
                <MenuButton
                  icon="download"
                  label="打印 / PDF"
                  disabled={state.mode !== "web"}
                  onClick={() => menuAction("print")}
                />
                <MenuButton
                  icon="reload"
                  label="恢复标签"
                  onClick={() => menuAction("reopen-tab")}
                />
                <MenuButton icon="user" label="联系作者" onClick={()=>changeRoute("author")} />
                <MenuButton icon="info" label="Bug 反馈" onClick={()=>changeRoute("feedback")} />
              </div>
              <div className="zoom-row">
                <span>页面缩放</span>
                <button aria-label="缩小页面" onClick={() => act("zoom-out")}>
                  −
                </button>
                <button aria-label="重置缩放" onClick={() => act("zoom-reset")}>
                  {Math.round((tab?.zoom || 1) * 100)}%
                </button>
                <button aria-label="放大页面" onClick={() => act("zoom-in")}>
                  ＋
                </button>
              </div>
            </section>
          </>
        )}
        {state.auth && (
          <AuthDialog key={state.auth.id} request={state.auth} run={run} />
        )}
      </main>
      <footer
        className="browser-toolbar"
        role="toolbar"
        aria-label="浏览器工具栏"
      >
        <Toolbar
          id="back"
          icon="back"
          label="后退"
          disabled={!canBack}
          onClick={back}
        />
        <Toolbar
          id="forward"
          icon="forward"
          label="前进"
          disabled={
            !state.canGoForward || route !== "browser" || menu || scripts
          }
          onClick={() => act("forward")}
        />
        <Toolbar
          id="home"
          icon="home"
          label="首页"
          active={
            route === "browser" && state.mode === "home" && !menu && !scripts
          }
          onClick={home}
        />
        <button
          className={`toolbar-button ${route === "windows" ? "is-active" : ""}`}
          data-testid="toolbar-windows"
          aria-label={`标签页，${state.tabs.length} 个`}
          onClick={() =>
            changeRoute(route === "windows" ? "browser" : "windows")
          }
        >
          <span className="tab-counter">{state.tabs.length}</span>
          <span>标签页</span>
        </button>
        <Toolbar
          id="menu"
          icon="menu"
          label="菜单"
          active={menu}
          onClick={() => run(toggleMenu())}
        />
      </footer>
    </div>
  );
}
function ContactPage({kind}:{kind:"author"|"feedback"}) {
  const contact=contacts[kind], [copied,setCopied]=useState(false);
  return <section className="page-scroll contact-page">
    <Cat size={48}/><h1>{contact.title}</h1><p>{contact.label}</p><strong>{contact.number}</strong>
    <button data-copy-contact={kind} onClick={async()=>setCopied(await copyContact(kind))}>
      {copied?"已复制":kind==="author"?"复制 QQ 号":"复制群号"}
    </button>
  </section>;
}
function Toolbar({
  id,
  icon,
  label,
  disabled,
  active,
  onClick,
}: {
  id: string;
  icon: IconName;
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      data-testid={`toolbar-${id}`}
      className={`toolbar-button ${active ? "is-active" : ""}`}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={23} />
      <span>{label}</span>
    </button>
  );
}
function MenuButton({
  icon,
  label,
  disabled,
  active,
  onClick,
}: {
  icon: IconName;
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      disabled={disabled}
      className={`menu-item ${active ? "is-active" : ""}`}
      onClick={onClick}
    >
      <Icon name={icon} size={22} />
      <span>{label}</span>
    </button>
  );
}
type Run = (promise: Promise<unknown>) => void;
function PageTitle({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-title">
      <span className="eyebrow">{eyebrow}</span>
      <div className="title-actions">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}
function Tabs({
  state,
  run,
  onSelect,
}: {
  state: BrowserState;
  run: Run;
  onSelect: () => void;
}) {
  return (
    <div className="page-scroll windows-page" data-testid="windows-page">
      <PageTitle
        eyebrow="每一页，各有天地"
        title={`我的标签 · ${state.tabs.length}`}
      />
      <div className="tab-actions">
        <button
          className="primary-button"
          onClick={() => {
            run(bridge().action("new-tab"));
            onSelect();
          }}
        >
          <Icon name="plus" size={17} />
          新建标签
        </button>
        <button
          className="secondary-button"
          onClick={() => {
            run(bridge().action("private-tab"));
            onSelect();
          }}
        >
          <Icon name="shield" size={16} />
          无痕标签
        </button>
      </div>
      <p className="muted-copy">
        新建标签使用独立账号空间；网页打开的新标签、复制标签共享原空间。
      </p>
      <div className="tab-list">
        {state.tabs.map((t, i) => (
          <article
            className={`tab-card ${t.id === state.activeId ? "is-current" : ""}`}
            key={t.id}
            data-testid={`tab-${t.id}`}
          >
            <div className="tab-card-top">
              <span>
                {t.private
                  ? "无痕"
                  : `空间 ${state.tabs.findIndex((s) => s.profile === t.profile) + 1}`}
                {t.loading ? " · 加载中" : ""}
              </span>
              <div>
                <button
                  className="icon-button"
                  aria-label={`复制标签 ${i + 1}`}
                  onClick={() => {
                    run(bridge().tab("duplicate", t.id));
                    onSelect();
                  }}
                >
                  <Icon name="windows" size={16} />
                </button>
                <button
                  className="icon-button"
                  aria-label={`关闭标签 ${i + 1}`}
                  onClick={() => run(bridge().tab("close", t.id))}
                >
                  <Icon name="close" size={17} />
                </button>
              </div>
            </div>
            <button
              className="tab-card-main"
              aria-label={`切换到标签 ${i + 1}`}
              onClick={() => {
                run(bridge().tab("activate", t.id));
                onSelect();
              }}
            >
              <TabPreview tab={t} />
              <span className="tab-card-caption">
                <strong>
                  {t.name || (t.mode === "home" ? "皮皮猫首页" : t.title)}
                </strong>
                <small>{t.mode === "home" ? "网站推荐" : t.url}</small>
                {t.id === state.activeId && (
                  <span className="active-badge">正在浏览</span>
                )}
              </span>
            </button>
          </article>
        ))}
      </div>
      <button
        className="text-button"
        onClick={() => {
          run(bridge().action("reopen-tab"));
          onSelect();
        }}
      >
        恢复最近关闭的标签 · Ctrl Shift T
      </button>
    </div>
  );
}
function TabPreview({ tab }: { tab: BrowserState["tabs"][number] }) {
  const [image, setImage] = useState<string | null>(null),
    [visible, setVisible] = useState(false),
    [pending, setPending] = useState(false);
  const element = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setImage(null);
    if (!visible || tab.mode !== "web" || tab.loading || tab.error) {
      setPending(false);
      return;
    }
    let alive = true;
    setPending(true);
    void bridge()
      .captureTabPreview(tab.id)
      .then((value) => {
        if (alive) setImage(value);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
    };
  }, [visible, tab.id, tab.url, tab.mode, tab.loading, tab.error]);
  return (
    <span ref={element} className="tab-preview-surface">
      {image ? (
        <img
          className="tab-preview-image"
          data-testid={`tab-preview-${tab.id}`}
          src={image}
          alt={`${tab.title}的网页预览`}
          draggable={false}
        />
      ) : tab.mode === "home" ? (
        <span className="tab-home-preview">
          <Cat size={62} />
          <strong>网站推荐</strong>
          <small>皮皮猫首页</small>
        </span>
      ) : (
        <span className="tab-preview-status">
          {tab.error
            ? "网页加载失败"
            : pending || tab.loading
              ? "正在生成网页预览…"
              : "打开标签后显示网页预览"}
        </span>
      )}
    </span>
  );
}
function LibraryPage({
  kind,
  revision,
  run,
  open,
}: {
  kind: Library;
  revision: number;
  run: Run;
  open: (url: string) => void;
}) {
  const [items, setItems] = useState<PageRecord[]>([]),
    [query, setQuery] = useState(""),
    [edit, setEdit] = useState<PageRecord | null>(null);
  useEffect(() => {
    let alive = true;
    run(
      bridge()
        .library(kind, "list", { query })
        .then((v) => {
          if (alive) setItems(v);
        }),
    );
    return () => {
      alive = false;
    };
  }, [kind, revision, query]);
  const change = (op: "remove" | "clear" | "import" | "export", id?: string) =>
    run(bridge().library(kind, op, { id, query }).then(setItems));
  return (
    <div className="page-scroll library-page" data-testid={`${kind}-page`}>
      <PageTitle
        eyebrow={kind === "bookmarks" ? "把喜欢的，好好收藏" : "找回每一次发现"}
        title={kind === "bookmarks" ? "我的书签" : "浏览历史"}
      />
      <label className="library-search">
        <Icon name="search" size={17} />
        <input
          aria-label={`搜索${kind === "bookmarks" ? "书签" : "历史"}`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索标题或网址"
        />
      </label>
      <div className="library-actions">
        {kind === "bookmarks" && (
          <>
            <button onClick={() => change("import")}>导入 JSON</button>
            <button onClick={() => change("export")}>导出 JSON</button>
          </>
        )}
        <button onClick={() => change("clear")}>
          清空{kind === "bookmarks" ? "书签" : "历史"}
        </button>
      </div>
      <p className="muted-copy">
        {items.length
          ? `显示 ${items.length} 条${items.length === 500 ? "（最多显示 500 条，请搜索定位）" : ""}`
          : "还没有记录，去发现喜欢的网页吧。"}
      </p>
      <div className="library-list">
        {items.map((p) => (
          <article className="library-item" key={p.id}>
            <button className="record-open" onClick={() => open(p.url)}>
              <Icon
                name={kind === "bookmarks" ? "bookmark" : "clock"}
                size={18}
              />
              <span className="record-text">
                <strong>{p.title}</strong>
                <small>{p.url}</small>
                <time>{new Date(p.time).toLocaleString("zh-CN")}</time>
              </span>
            </button>
            <div>
              {kind === "bookmarks" && (
                <button
                  className="text-button"
                  aria-label={`编辑 ${p.title}`}
                  onClick={() => setEdit({ ...p })}
                >
                  编辑
                </button>
              )}
              <button
                className="icon-button"
                aria-label={`删除 ${p.title}`}
                onClick={() => change("remove", p.id)}
              >
                <Icon name="close" size={15} />
              </button>
            </div>
          </article>
        ))}
      </div>
      {edit && (
        <form
          className="edit-bookmark"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              bridge()
                .library("bookmarks", "edit", edit)
                .then(() => setEdit(null)),
            );
          }}
        >
          <h2>编辑书签</h2>
          <label>
            标题
            <input
              aria-label="书签标题"
              value={edit.title}
              onChange={(e) => setEdit({ ...edit, title: e.target.value })}
            />
          </label>
          <label>
            网址
            <input
              aria-label="书签网址"
              value={edit.url}
              onChange={(e) => setEdit({ ...edit, url: e.target.value })}
            />
          </label>
          <div className="tab-actions">
            <button className="primary-button" type="submit">
              保存
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() => setEdit(null)}
            >
              取消
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
function bytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
function Downloads({ state, run }: { state: BrowserState; run: Run }) {
  const labels = {
    progressing: "下载中",
    paused: "已暂停",
    completed: "已完成",
    cancelled: "已取消",
    interrupted: "已中断",
  };
  return (
    <div className="page-scroll downloads-page" data-testid="downloads-page">
      <PageTitle eyebrow="把需要的，带到身边" title="下载管理" />
      <p className="muted-copy">下载位置：{state.settings.downloadPath}</p>
      {!state.downloads.length && (
        <div className="empty-history">
          <Icon name="download" />
          <span>还没有下载文件</span>
        </div>
      )}
      {state.downloads.map((d) => (
        <article className="download-card" key={d.id}>
          <div className="download-heading">
            <Icon name="download" size={23} />
            <span className="record-text">
              <strong>{d.name}</strong>
              <small>
                {d.private ? "无痕 · " : ""}
                {labels[d.status]} · {bytes(d.received)}
                {d.total > 0 ? ` / ${bytes(d.total)}` : ""}
              </small>
            </span>
          </div>
          {["progressing", "paused"].includes(d.status) && (
            <progress
              max={d.total || undefined}
              value={d.total ? d.received : undefined}
            />
          )}
          <p title={d.path}>{d.path}</p>
          {d.storageNotice&&<p className="download-storage-notice" role="note">{d.storageNotice}</p>}
          <div className="download-actions">
            {d.status === "progressing" && (
              <button onClick={() => run(bridge().download(d.id, "pause"))}>
                暂停
              </button>
            )}
            {d.status === "paused" && (
              <button onClick={() => run(bridge().download(d.id, "resume"))}>
                继续
              </button>
            )}
            {d.status === "interrupted" && (
              <button onClick={() => run(bridge().download(d.id, "retry"))}>
                重新下载
              </button>
            )}
            {["progressing", "paused"].includes(d.status) && (
              <button onClick={() => run(bridge().download(d.id, "cancel"))}>
                取消
              </button>
            )}
            {d.status === "completed" && (
              <>
                <button onClick={() => run(bridge().download(d.id, "open"))}>
                  打开文件
                </button>
                <button onClick={() => run(bridge().download(d.id, "show"))}>
                  打开所在位置
                </button>
              </>
            )}
            {["completed", "cancelled", "interrupted"].includes(d.status) && (
              <button onClick={() => run(bridge().download(d.id, "remove"))}>
                移除记录
              </button>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      className={`switch ${checked ? "is-on" : ""}`}
      onClick={onChange}
    >
      <i />
    </button>
  );
}
function Settings({ state, run }: { state: BrowserState; run: Run }) {
  const [proxy, setProxy] = useState<ProxySettings>({
      server: "",
      bypass: "",
      username: "",
      hasPassword: false,
    }),
    [password, setPassword] = useState<string | undefined>(undefined),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    run(bridge().proxy().then(setProxy));
    setPassword(undefined);
  }, [state.activeId]);
  const setting = (value: Parameters<typeof window.pipimao.settings>[0]) =>
    run(bridge().settings(value));
  return (
    <div className="page-scroll profile-page" data-testid="settings-page">
      <PageTitle eyebrow="按照自己的习惯浏览" title="浏览设置" />
      <AccountPreferences />
      <section className="settings-section">
        <h2>浏览偏好</h2>
        <label className="setting-row">
          <span>默认搜索引擎</span>
          <select
            aria-label="默认搜索引擎"
            value={state.settings.search}
            onChange={(e) =>
              setting({
                search: e.target.value as BrowserState["settings"]["search"],
              })
            }
          >
            <option value="baidu">百度</option>
            <option value="bing">必应</option>
            <option value="google">Google</option>
          </select>
        </label>
        <div className="setting-row">
          <span>
            启动时恢复标签<small>网页在切换到该标签时加载</small>
          </span>
          <Switch
            label="启动时恢复标签"
            checked={state.settings.restoreTabs}
            onChange={() =>
              setting({ restoreTabs: !state.settings.restoreTabs })
            }
          />
        </div>
        <div className="setting-row">
          <span>
            OCR 识别
            <small>
              DOM、Egret 未命中后使用本机识别；图片点击需配置点击后验证
            </small>
          </span>
          <Switch
            label="OCR 识别"
            checked={state.settings.ocrEnabled === true}
            onChange={() => setting({ ocrEnabled: !state.settings.ocrEnabled })}
          />
        </div>
        <div className="setting-row">
          <span>AI 识别<small>网页识别兜底接口尚未接入服务，脚本配置与调试请使用下方 AI 脚本助手</small></span>
          <Switch label="AI 识别" checked={state.settings.aiEnabled===true} onChange={()=>setting({aiEnabled:!state.settings.aiEnabled})}/>
        </div>
        <AiSettings />
        <div className="setting-row">
          <span>下载前询问保存位置</span>
          <Switch
            label="下载前询问保存位置"
            checked={state.settings.askDownload}
            onChange={() =>
              setting({ askDownload: !state.settings.askDownload })
            }
          />
        </div>
        <button
          className="setting-row setting-button"
          onClick={() => run(bridge().chooseDownloadPath())}
        >
          <span>
            下载目录<small>{state.settings.downloadPath}</small>
          </span>
          <Icon name="chevron" size={16} />
        </button>
      </section>
      <section className="settings-section">
        <h2>当前空间 · 网络代理</h2>
        <p className="muted-copy">
          新建标签的账号与代理相互独立；从链接打开和复制的标签共享原空间。留空使用系统代理。
        </p>
        <form
          className="proxy-form"
          onSubmit={(e) => {
            e.preventDefault();
            setSaving(true);
            run(
              bridge()
                .proxy({ ...proxy, password })
                .then((value) => {
                  setProxy(value);
                  setPassword(undefined);
                })
                .finally(() => setSaving(false)),
            );
          }}
        >
          <label>
            代理地址
            <input
              aria-label="代理地址"
              placeholder="http://127.0.0.1:7890"
              value={proxy.server}
              onChange={(e) => setProxy({ ...proxy, server: e.target.value })}
            />
          </label>
          <label>
            绕过地址
            <input
              aria-label="代理绕过地址"
              placeholder="例如 localhost;*.example.com"
              value={proxy.bypass}
              onChange={(e) => setProxy({ ...proxy, bypass: e.target.value })}
            />
          </label>
          <div className="credential-row">
            <label>
              用户名
              <input
                aria-label="代理用户名"
                autoComplete="off"
                value={proxy.username}
                onChange={(e) =>
                  setProxy({ ...proxy, username: e.target.value })
                }
              />
            </label>
            <label>
              密码
              <input
                aria-label="代理密码"
                type="password"
                autoComplete="new-password"
                placeholder={proxy.hasPassword ? "已保存，留空不修改" : "可选"}
                value={password || ""}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </div>
          <div className="tab-actions">
            <button className="primary-button" type="submit" disabled={saving}>
              {saving ? "正在保存…" : "保存代理"}
            </button>
            {proxy.hasPassword && (
              <button
                type="button"
                className="text-button"
                onClick={() => setPassword("")}
              >
                清除已存密码
              </button>
            )}
          </div>
        </form>
        <p className="muted-copy">
          支持 HTTP / HTTPS / SOCKS 代理。SOCKS 用户名密码认证不受 Chromium
          支持。
        </p>
      </section>
      <section className="settings-section">
        <h2>当前空间 · 隐私与安全</h2>
        <button
          className="setting-row setting-button"
          onClick={() => run(bridge().clearData("cache"))}
        >
          <span>清除网页缓存</span>
          <Icon name="chevron" size={16} />
        </button>
        <button
          className="setting-row setting-button"
          onClick={() => run(bridge().clearData("cookies"))}
        >
          <span>
            清除 Cookie 与网站存储<small>会退出当前空间中的网站登录</small>
          </span>
          <Icon name="chevron" size={16} />
        </button>
        <button
          className="setting-row setting-button"
          onClick={() => run(bridge().clearData("permissions"))}
        >
          <span>
            重置网站权限<small>位置、通知、摄像头与麦克风等</small>
          </span>
          <Icon name="chevron" size={16} />
        </button>
      </section>
      <section className="settings-section shortcut-help">
        <h2>常用快捷键</h2>
        <p>
          地址栏 <kbd>Ctrl L</kbd>　新标签 <kbd>Ctrl T</kbd>
        </p>
        <p>
          关闭标签 <kbd>Ctrl W</kbd>　恢复 <kbd>Ctrl Shift T</kbd>
        </p>
        <p>
          切换标签 <kbd>Ctrl Tab</kbd>　书签 <kbd>Ctrl D</kbd>
        </p>
        <p>
          页面查找 <kbd>Ctrl F</kbd>　打印 <kbd>Ctrl P</kbd>
        </p>
        <p>
          缩放 <kbd>Ctrl + / − / 0</kbd>　全屏 <kbd>F11</kbd>
        </p>
      </section>
      <div className="about-card">
        <Cat size={29} />
        <span>皮皮猫浏览器</span>
        <small>v{state.version}</small>
      </div>
    </div>
  );
}
function AuthDialog({
  request,
  run,
}: {
  request: NonNullable<BrowserState["auth"]>;
  run: Run;
}) {
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState("");
  return (
    <div className="auth-backdrop">
      <form
        className="auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="网站登录"
        onSubmit={(e) => {
          e.preventDefault();
          run(bridge().auth(request.id, { username, password }));
        }}
        key={request.id}
      >
        <Icon name="lock" size={25} />
        <h2>{request.proxy ? "代理需要验证" : "网站需要验证"}</h2>
        <p>{request.host}</p>
        <small>{request.realm}</small>
        <label>
          用户名
          <input
            aria-label="验证用户名"
            autoFocus
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label>
          密码
          <input
            aria-label="验证密码"
            autoComplete="current-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <div className="tab-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => run(bridge().auth(request.id, null))}
          >
            取消
          </button>
          <button type="submit" className="primary-button">
            登录
          </button>
        </div>
      </form>
    </div>
  );
}
