import studioIcon from "../assets/icon.png";
import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Grid2X2,
  List,
  MessageSquareText,
  Maximize,
  Minimize,
  FolderOpen,
  Box,
  Images,
  Library,
  Settings2,
  Plus,
  Search,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  Sun,
  Moon,
  X,
  Layers3,
  Cpu,
  ArrowUpRight,
  FolderInput,
} from "lucide-react";
import type { FileRecord, Project } from "./contracts";
import "./themes.css";
import "./style.css";
import "./shell.css";
import "./controls.css";
import "./overlays.css";
import "./finish.css";
import { uiText, type Language } from "./language";
import { EnglishContext, ConnectionAlerts, Empty, LABELS, stamp } from "./ui";
import { request as api, isStartBlocked, subscribeRequestIssues } from "./request";
import { useWorkspaceData, useProjectDetail } from "./workspace-data";
import { UserActionCenter } from "./user-action-center";
import { ConversationReferences } from "./conversation-references";
import { effectiveModel } from "./model-selection";
import { ProjectQueue, RecentJobs } from "./dashboard";
import { nextAction, draftNextStep, type NextAction } from "./project-actions";
import { Projects } from "./projects";
import { Inspector } from "./inspector";
import { WorkspaceProgress } from "./results";
import { NewProject, Preview } from "./dialogs";
import { StudioBoard, projectImages } from "./studio-board";
import "./studio.css";

const AgentCenter = lazy(() => import("./task-workspace").then((m) => ({ default: m.AgentCenter })));
const ProgressWindow = lazy(() => import("./task-workspace").then((m) => ({ default: m.ProgressWindow })));
const System = lazy(() => import("./task-workspace").then((m) => ({ default: m.System })));
const ParallelWorkbench = lazy(() => import("./parallel").then((m) => ({ default: m.ParallelWorkbench })));
const DesignWorkspace = lazy(() =>
  import("./creative-workspaces").then((m) => ({ default: m.DesignWorkspace })),
);
const VisualWorkspace = lazy(() =>
  import("./creative-workspaces").then((m) => ({ default: m.VisualWorkspace })),
);
const Experience = lazy(() => import("./creative-workspaces").then((m) => ({ default: m.Experience })));
const NAV = [
  ["Dashboard", Grid2X2],
  ["Projects", FolderOpen],
  ["Agent Center", MessageSquareText],
  ["Design Workspace", Box],
  ["Visual Studio", Images],
  ["Experience Library", Library],
  ["System Center", Settings2],
] as const;
type Page = (typeof NAV)[number][0];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
function initial(key: string) {
  try {
    return localStorage.getItem("studio." + key);
  } catch {
    return null;
  }
}
function App() {
  const { snapshot, checking, refresh, error: indexError } = useWorkspaceData();
  const [page, setPage] = useState<Page>("Dashboard"),
    [selected, setSelected] = useState(""),
    [tab, setTab] = useState("Overview");
  const [directory, setDirectory] = useState(false),
    [parallel, setParallel] = useState(false),
    [visitedParallel, setVisitedParallel] = useState(false);
  const [newProject, setNewProject] = useState(false),
    [results, setResults] = useState(false);
  const [preview, setPreview] = useState<{ file: FileRecord; project: string } | null>(null);
  const [search, setSearch] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<{ id: number; project: string; text: string }>();
  const [actionRequest, setActionRequest] = useState<{ project: string }>();
  const [language, setLanguage] = useState<Language>(() => (initial("language") === "en" ? "en" : "zh-CN"));
  const [theme, setTheme] = useState<"cool" | "warm">(() => (initial("theme") === "warm" ? "warm" : "cool"));
  const [homeView, setHomeView] = useState<"auto" | "canvas" | "queue">("auto");
  const [fullTask, setFullTask] = useState(false);
  const [canvasInspector, setCanvasInspector] = useState(true);
  const [inspector, setInspector] = useState(true);
  const [narrow, setNarrow] = useState(() => innerWidth < 1240),
    [drawer, setDrawer] = useState(false);
  const showInspector = narrow ? drawer : inspector;
  const [ready, setReady] = useState(false);
  const selection = useRef(""),
    searchInput = useRef<HTMLInputElement>(null),
    main = useRef<HTMLElement>(null);
  const en = language === "en",
    t = (key: string) => uiText(key, language);
  const jobs = snapshot?.jobs || [],
    project = snapshot?.projects.find((p) => p.id === selected);
  const agentView =
    page === "Dashboard" && parallel
      ? "parallel"
      : page === "Projects" && !directory && tab === "Current Progress"
        ? "progress"
        : "single";
  const taskPage = page === "Agent Center" && !!project;
  const home = page === "Dashboard" && !parallel;
  const includeFiles =
    home ||
    taskPage ||
    showInspector ||
    results ||
    page === "Visual Studio" ||
    page === "Design Workspace" ||
    (page === "Projects" && !directory && !["Overview", "Current Progress", "History"].includes(tab));
  const needDetail =
    includeFiles ||
    page === "Agent Center" ||
    page === "System Center" ||
    (page === "Projects" && !directory);
  const {
    detail,
    loading,
    filesLoading,
    error: detailError,
    refresh: refreshDetail,
  } = useProjectDetail(project && needDetail ? project.id : "", includeFiles);
  const files = React.useMemo(() => projectImages(detail?.files), [detail?.files]);
  // Keep the canvas and its library mounted when switching between projects, including text-only ones.
  const board =
    taskPage || (home && !!project &&
      (homeView === "canvas" || (homeView === "auto" && (project.mode==="free" || project.mode==="continue" || !!detail?.retrospective || files.length > 0))));
  function selectFromWorkspace(id: string) {
    if (home) setHomeView(board ? "canvas" : "queue");
    select(id);
  }
  const [, syncReceipts] = useState(0);
  useEffect(() => subscribeRequestIssues(() => syncReceipts((n) => n + 1)), []);
  const receipts = new Set(snapshot?.projects.filter((p) => isStartBlocked(p.id)).map((p) => p.id));
  const choice = effectiveModel(snapshot?.preferences);
  useLayoutEffect(() => {
    document.documentElement.lang = en ? "en" : "zh-Hans";
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("studio.theme", theme);
      localStorage.setItem("studio.language", language);
    } catch {}
  }, [language, theme]);
  useEffect(() => {
    function resize() {
      setNarrow(innerWidth < 1240);
      setDrawer(false);
    }
    function keyboard(e: KeyboardEvent) {
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFullTask(false);
        requestAnimationFrame(() => searchInput.current?.select());
      }
      if (e.key === "Escape") {
        setDrawer(false);
        setResults(false);
        if (e.target === searchInput.current) setSearch("");
      }
    }
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", keyboard);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", keyboard);
    };
  }, []);
  function select(id: string) {
    selection.current = id;
    setSelected(id);
    setDrawer(false);
    setDraft((current) => (current?.project === id ? current : undefined));
  }
  useEffect(() => {
    if (!snapshot) return;
    const p = snapshot.preferences;
    if (!ready) {
      const initialPage = NAV.find(([k]) => k === p?.page)?.[0] || "Dashboard";
      setPage(initialPage);
      if (p?.agentView === "parallel" && ["Agent Center", "Dashboard"].includes(initialPage)) {
        setParallel(true);
        setVisitedParallel(true);
        setPage("Dashboard");
      }
      if (p?.agentView === "progress" && ["Agent Center", "Projects"].includes(initialPage)) {
        setTab("Current Progress");
        setPage("Projects");
      }
      if (typeof p?.inspector === "boolean") setInspector(p.inspector);
      if (p?.theme) setTheme(p.theme);
      if (p?.language) setLanguage(p.language);
      setReady(true);
    }
    const current = ready ? selection.current : p?.selected;
    if (current && snapshot.projects.some((row) => row.id === current)) {
      if (!ready) select(current);
    } else {
      const first = [...snapshot.projects].sort((a, b) =>
        (b.updatedAt || "").localeCompare(a.updatedAt || ""),
      )[0];
      if (selection.current !== first?.id) select(first?.id || "");
    }
  }, [snapshot, ready]);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      api("preferences", { selected, page, inspector, agentView, theme, language }).catch((e) =>
        setError(message(e)),
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [ready, selected, page, inspector, agentView, theme, language]);
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [page, directory, tab, parallel]);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(""), 7000);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  const refreshAll = useCallback(async () => {
    await Promise.all([refresh(), refreshDetail()]);
  }, [refresh, refreshDetail]);
  async function act(fn?: () => Promise<any>, success?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await fn?.();
      if (success) setNotice(success);
      try {
        await refreshAll();
      } catch (e) {
        setError((en ? "Refresh failed · " : "刷新失败 · ") + message(e));
      }
      return result;
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function navigate(name: Page) {
    if (name === "Dashboard") setHomeView("auto");
    if (name === "Agent Center") setFullTask(false);
    setPage(name);
    setSearch("");
    setDrawer(false);
    setParallel(false);
    if (name === "Projects") {
      setTab("Overview");
      setDirectory(!selection.current);
    }
  }
  function openProject(id: string, nextTab = "Overview") {
    select(id);
    navigate("Projects");
    setTab(nextTab);
    setDirectory(false);
  }
  function tasks(id: string) {
    select(id);
    navigate("Agent Center");
  }
  function handleAction(p: Project, action: NextAction) {
    if (action === "view" || action === "checking" || action === "results")
      return openProject(p.id, action === "results" ? "Deliverables" : "Overview");
    if (action === "review" || action === "blocked" || action === "verify") {
      setActionRequest({ project: p.id });
      return;
    }
    tasks(p.id);
    if (action !== "draft" || isStartBlocked(p.id)) return;
    setBusy(true);
    setError("");
    api("detail", { project: p.id }, { fresh: true })
      .then((fresh) => {
        if (selection.current !== p.id) return;
        const stage = fresh.state?.current_stage;
        const text = draftNextStep(p, fresh, LABELS[stage] || stage);
        setDraft({ project: p.id, id: Date.now(), text });
      })
      .catch((e) => setError(message(e)))
      .finally(() => setBusy(false));
  }
  const showFile = (file: FileRecord) => setPreview({ file, project: selected });
  const reveal = (file: FileRecord) =>
    void api("reveal", { project: selected, path: file.path }).catch((e) => setError(message(e)));
  const exportText = (text: string) =>
    void api("export", { text })
      .then((path) => {
        if (path) setNotice((en ? "Saved to " : "已导出至 ") + path);
      })
      .catch((e) => setError(message(e)));
  const importProject = () =>
    void act(() => api("import")).then((id) => {
      if (id) openProject(id);
    });
  const remove = (p: Project) =>
    void act(async () => {
      const result = await api("deleteProject", { project: p.id, language });
      if (result?.deleted) {
        if (selection.current === p.id) select("");
        setNotice(
          result.filesPreserved === false
            ? en
              ? "Local files moved to the recycle bin."
              : "项目已删除，本地文件已移入回收站。"
            : en
              ? "Project removed from list. Files preserved."
              : "项目已从列表删除，原始文件已保留。",
        );
      }
    });
  const listProps = {
    snapshot: snapshot!,
    language,
    search,
    selected,
    checking,
    busy,
    receipts,
    onSelect: selectFromWorkspace,
    onOpen: (p: Project) => openProject(p.id),
    onDelete: remove,
    onRefresh: refresh,
    onAction: handleAction,
  };
  const mediaProps = { search, preview: showFile, reveal, act, language };
  const waiting = (
    <p className="loading" role="status">
      <RefreshCw size={16} className="spin" />
      {en ? "Loading…" : "正在读取…"}
    </p>
  );
  const missing = loading ? waiting : <Empty title={en ? "Select a workspace" : "选择一个工作区"} />;
  const refreshLabel = en ? "Refresh status" : "刷新真实状态";
  const toggleInspector = () => {
    if (taskPage) return setFullTask(!fullTask);
    if (board) return setCanvasInspector(!canvasInspector);
    return narrow ? setDrawer(!drawer) : setInspector(!inspector);
  };
  const detailsOpen = taskPage ? !fullTask : board ? canvasInspector : showInspector;
  const toggleLabel = taskPage
    ? fullTask
      ? en
        ? "Show canvas"
        : "显示画布"
      : en
        ? "Expand tasks"
        : "展开任务区"
    : detailsOpen
      ? en
        ? "Hide details"
        : "收起详情"
      : en
        ? "Show details"
        : "展开详情";
  const hasIssue = error || indexError || (agentView !== "progress" && detailError);
  const actualTitle = page === "Dashboard" && parallel ? t("多项目任务台") : t(page);
  const searchBox = (
    <div className="top-search">
      <Search size={15} />
      <input
        ref={searchInput}
        type="search"
        aria-label="全局搜索"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && search.trim()) {
            setPage("Projects");
            setDirectory(true);
            setParallel(false);
          }
        }}
        placeholder={en ? "Search workspace" : "搜索工作区"}
      />
      {!search && <kbd>Ctrl K</kbd>}
    </div>
  );
  return (
    <EnglishContext.Provider value={en}>
      <ConversationReferences project={selected} onQuote={() => tasks(selected)}>
        <div className="app-shell" data-board={board} data-page={page}>
          <aside className="sidebar">
            <button
              className="studio-brand"
              title="Competition Studio"
              aria-label="Competition Studio"
              onClick={() => navigate("Dashboard")}
            >
              <img width="32" height="32" src={studioIcon} alt="" />
            </button>
            <nav aria-label={en ? "Work areas" : "工作区"}>
              {NAV.map(([name, Icon]) => (
                <React.Fragment key={name}>
                  <button
                    disabled={!ready && !indexError}
                    data-label={t(name)}
                    aria-label={t(name)}
                    className={"nav-item" + (page === name ? " selected" : "")}
                    aria-current={page === name ? "page" : undefined}
                    onClick={() => navigate(name)}
                  >
                    <Icon size={19} />
                    <span className="nav-label">{t(name)}</span>
                  </button>
                </React.Fragment>
              ))}
            </nav>
            <div className="sidebar-bottom">
              <WorkspaceProgress
                open={results}
                setOpen={setResults}
                english={en}
                project={selected}
                files={detail?.files}
                onPreview={showFile}
              />
              <button
                disabled={!ready}
                className="model-entry"
                title={
                  (en ? "Execution model settings" : "执行模型设置") +
                  " · " +
                  (choice.model || "Codex") +
                  " " +
                  (choice.reasoningEffort || "")
                }
                onClick={() => navigate("System Center")}
              >
                <Cpu size={17} />
                <span>
                  {choice.model === "gpt-6.3-astra"
                    ? "GPT-6.3-Astra"
                    : choice.model || (en ? "Codex default" : "跟随 Codex")}
                  <small>{choice.reasoningEffort || (en ? "Default effort" : "默认推理强度")}</small>
                </span>
              </button>
            </div>
          </aside>
          <div className="workspace">
            <header className="toolbar">
              <div
                className="studio-wordmark"
                title={"Competition Studio v" + (snapshot?.appVersion || "3.0.0")}
              >
                Competition <b>Studio</b>
              </div>
              <div className="project-picker">
                <FolderOpen size={16} />
                <select
                  aria-label="当前项目"
                  title={project?.name}
                  value={selected}
                  onChange={(e) => {
                    selectFromWorkspace(e.target.value);
                    setDirectory(false);
                  }}
                >
                  <option value="">{t("选择工作区")}</option>
                  {snapshot?.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {(!board || (taskPage && fullTask)) && searchBox}
              {(home || taskPage) && (
                <div className="studio-modes" role="group" aria-label={en ? "View" : "工作视图"}>
                  <button
                    aria-pressed={home && board}
                    disabled={!project}
                    title={en ? "Artwork canvas" : "作品画布"}
                    onClick={() => {
                      navigate("Dashboard");
                      setHomeView("canvas");
                    }}
                  >
                    <Grid2X2 size={14} />
                    {en ? "Canvas" : "画布"}
                  </button>
                  <button
                    aria-pressed={home && !board}
                    onClick={() => {
                      navigate("Dashboard");
                      setHomeView("queue");
                    }}
                  >
                    <List size={15} />
                    {en ? "Queue" : "队列"}
                  </button>
                  <button disabled={!project} aria-pressed={taskPage} onClick={() => tasks(selected)}>
                    <MessageSquareText size={14} />
                    {en ? "Tasks" : "任务"}
                  </button>
                </div>
              )}
              {board && (
                <div className="page-heading">
                  {!taskPage && <h1 className="visually-hidden">{actualTitle}</h1>}
                  {home && (
                    <button
                      className="icon-button"
                      title={t("多项目任务台")}
                      aria-label={t("多项目任务台")}
                      onClick={() => {
                        setParallel(true);
                        setVisitedParallel(true);
                        setSearch("");
                      }}
                    >
                      <Layers3 size={16} />
                    </button>
                  )}
                  <button
                    className="primary"
                    title={t("新建竞赛")}
                    aria-label={t("新建竞赛")}
                    onClick={() => setNewProject(true)}
                  >
                    <Plus size={16} />
                  </button>
                </div>
              )}
              <button
                className="icon-button"
                disabled={busy}
                title={refreshLabel}
                aria-label={refreshLabel}
                onClick={() => void act()}
              >
                <RefreshCw size={16} />
              </button>
              {snapshot && (
                <UserActionCenter
                  snapshot={snapshot}
                  detail={detail}
                  language={language}
                  suspended={newProject || !!preview}
                  requested={actionRequest}
                  onHandled={() => setActionRequest(undefined)}
                  onOpen={tasks}
                  onRefresh={refreshAll}
                />
              )}
              <div className="bar-rule" />
              <button
                disabled={!ready}
                className="theme-toggle"
                title={t("暖色调")}
                aria-label="暖色调"
                aria-pressed={theme === "warm"}
                onClick={() => setTheme(theme === "warm" ? "cool" : "warm")}
              >
                {theme === "warm" ? <Sun size={16} /> : <Moon size={16} />}
                <span>{theme === "warm" ? t("暖色调") : en ? "Graphite" : "石墨色"}</span>
              </button>
              <button
                disabled={!ready}
                className="language-toggle"
                aria-label="切换界面语言"
                title={en ? "切换为中文" : "Switch to English"}
                onClick={() => setLanguage(en ? "zh-CN" : "en")}
              >
                {en ? "EN / 中文" : "中文 / EN"}
              </button>
              <button
                className="icon-button"
                aria-pressed={detailsOpen}
                aria-label={toggleLabel}
                title={toggleLabel}
                onClick={toggleInspector}
              >
                {taskPage ? (
                  fullTask ? (
                    <Minimize size={16} />
                  ) : (
                    <Maximize size={16} />
                  )
                ) : detailsOpen ? (
                  <PanelRightClose size={17} />
                ) : (
                  <PanelRightOpen size={17} />
                )}
              </button>
            </header>
            <div className="work-body">
              <main ref={main} className={board ? "studio-main" : undefined}>
                {!board && (
                  <div className="page-heading">
                    <div>
                      <h1>{actualTitle}</h1>
                    </div>
                    <div className="heading-actions">
                      {page === "Dashboard" && (
                        <button
                          disabled={!ready}
                          aria-pressed={parallel}
                          onClick={() => {
                            setParallel(!parallel);
                            setVisitedParallel(true);
                            setSearch("");
                          }}
                        >
                          <Layers3 size={15} />
                          {parallel ? t("Dashboard") : t("多项目任务台")}
                        </button>
                      )}
                      {page === "Projects" && project && !directory && (
                        <button onClick={importProject} disabled={busy}>
                          <FolderInput size={15} />
                          {en ? "Import project" : "导入已有项目"}
                        </button>
                      )}
                      <button className="primary" onClick={() => setNewProject(true)}>
                        <Plus size={16} />
                        {t("新建竞赛")}
                      </button>
                    </div>
                  </div>
                )}
                <ConnectionAlerts />
                {hasIssue && (
                  <div className="alert error" role="alert">
                    <AlertTriangle size={16} />
                    <p>{hasIssue}</p>
                    {error ? (
                      <button className="icon-button" aria-label="关闭错误" onClick={() => setError("")}>
                        <X size={16} />
                      </button>
                    ) : (
                      <button onClick={() => void act()}>{en ? "Retry" : "重试"}</button>
                    )}
                  </div>
                )}
                {notice && (
                  <div className="alert success" role="status">
                    <CheckCircle2 size={16} />
                    <p>{notice}</p>
                    <button className="icon-button" aria-label="关闭通知" onClick={() => setNotice("")}>
                      <X size={16} />
                    </button>
                  </div>
                )}
                {!snapshot || !ready ? (
                  !indexError && waiting
                ) : (
                  <Suspense fallback={waiting}>
                    {visitedParallel && (
                      <div hidden={agentView !== "parallel"}>
                        <ParallelWorkbench
                          language={language}
                          active={agentView === "parallel"}
                          projects={snapshot.projects}
                          jobs={jobs}
                          preferences={snapshot.preferences}
                          search={search}
                          onOpen={tasks}
                          onRefresh={refreshAll}
                        />
                      </div>
                    )}
                    {board && project && (
                      <StudioBoard
                        {...listProps}
                        onRefresh={refreshAll}
                        project={project}
                        detail={detail}
                        files={files}
                        filesLoading={loading || filesLoading}
                        onPreview={showFile}
                        onReveal={reveal}
                        onBrowse={() => navigate("Visual Studio")}
                        onTask={() => tasks(selected)}
                        onHistory={() => openProject(selected, "History")}
                        right={canvasInspector}
                        fullTask={fullTask}
                        searchBox={taskPage && fullTask ? null : searchBox}
                      >
                        {taskPage &&
                          (detail ? (
                            <AgentCenter
                              key={detail.id}
                              detail={detail}
                              jobs={jobs.filter((j) => j.run === selected)}
                              preferences={snapshot.preferences}
                              busy={busy}
                              act={act}
                              exportText={exportText}
                              onRefresh={refreshAll}
                              draftRequest={draft}
                              onDraftUsed={() => setDraft(undefined)}
                              language={language}
                            />
                          ) : (
                            missing
                          ))}
                      </StudioBoard>
                    )}
                    {page === "Agent Center" && !project && missing}
                    {home && !board && (
                      <>
                        <ProjectQueue {...listProps} />
                        <RecentJobs
                          en={en}
                          jobs={jobs.filter((j) => snapshot.projects.some((p) => p.id === j.run))}
                          open={tasks}
                        />
                        <div className="environment-strip">
                          <ShieldCheck size={16} />
                          <span>
                            {snapshot.doctor?.ok
                              ? en
                                ? "Configuration checked · live connections unverified"
                                : "配置已检查 · 实时连接尚未验证"
                              : en
                                ? "Local environment check"
                                : "本地环境检查"}
                          </span>
                          <button
                            className="link"
                            onClick={() => void act(() => api("doctor"))}
                            disabled={busy}
                          >
                            {en ? "Run Doctor" : "运行 Doctor"}
                          </button>
                          <button className="link" onClick={() => navigate("System Center")}>
                            {en ? "Diagnostics" : "诊断详情"}
                            <ArrowUpRight size={14} />
                          </button>
                        </div>
                      </>
                    )}
                    {page === "Projects" && (
                      <Projects
                        {...listProps}
                        project={project}
                        detail={detail}
                        error={detailError}
                        loading={loading}
                        filesLoading={filesLoading}
                        tab={tab}
                        setTab={setTab}
                        directory={directory}
                        showDirectory={setDirectory}
                        onImport={importProject}
                        onHistoryView={() => {
                          setHomeView("canvas");
                          navigate("Dashboard");
                        }}
                        onRoot={() =>
                          void api("openRoot", { project: selected }).catch((e) => setError(message(e)))
                        }
                        onDone={async () => {
                          select("");
                          setDirectory(true);
                          await refresh();
                        }}
                        onOpenTasks={() => tasks(selected)}
                        onPreview={showFile}
                        onReveal={reveal}
                        refreshDetail={refreshDetail}
                      />
                    )}
                    {page === "Design Workspace" &&
                      (detail ? (
                        <DesignWorkspace key={detail.id} detail={detail} {...mediaProps} />
                      ) : (
                        missing
                      ))}
                    {page === "Visual Studio" &&
                      (!detail && project && loading ? (
                        waiting
                      ) : (
                        <VisualWorkspace detail={detail} {...mediaProps} />
                      ))}
                    {page === "Experience Library" && <Experience search={search} language={language} />}
                    {page === "System Center" && (
                      <System
                        snapshot={snapshot}
                        detail={detail}
                        busy={busy}
                        act={act}
                        exportText={exportText}
                        language={language}
                        onRefresh={refresh}
                      />
                    )}
                  </Suspense>
                )}
                {snapshot && !board && (
                  <footer>
                    <div className="runtime-note">
                      <ShieldCheck size={14} />
                      {snapshot?.doctor?.ok
                        ? en
                          ? "Config checked"
                          : "配置已检查"
                        : en
                          ? "Local Agent"
                          : "本地 Agent"}{" "}
                      <span>v{snapshot?.appVersion || "3.0.0"}</span>
                    </div>
                    <span>{en ? "Local workspace" : "本地工作台"}</span>
                    <span>
                      {en ? "Last read " : "最近读取 "}
                      {stamp(snapshot.checkedAt)}
                    </span>
                  </footer>
                )}
              </main>
              {!board && narrow && showInspector && (
                <button className="drawer-scrim" aria-label="关闭详情面板" onClick={() => setDrawer(false)} />
              )}
              {!board && showInspector && (
                <Inspector
                  project={project}
                  detail={detail}
                  jobs={jobs}
                  action={project ? nextAction(project, jobs, receipts.has(project.id)) : "checking"}
                  en={en}
                  filesLoading={filesLoading}
                  close={toggleInspector}
                  open={() => openProject(selected)}
                  review={() => {
                    setActionRequest({ project: selected });
                    setDrawer(false);
                  }}
                  preview={showFile}
                />
              )}
            </div>
          </div>
          {newProject && (
            <NewProject
              en={en}
              error={error}
              busy={busy}
              close={() => setNewProject(false)}
              create={(form) =>
                void act(
                  () => api("prepare", form),
                  en ? "Workspace prepared. No model started." : "工作区已准备，尚未启动模型。",
                ).then((r) => {
                  if (r) {
                    if(form.mode==="competition") openProject(r.run);
                    else {select(r.run); navigate("Dashboard"); setHomeView("canvas");}
                    setNewProject(false);
                  }
                })
              }
            />
          )}
          {preview && (
            <Preview
              en={en}
              file={preview.file}
              project={preview.project}
              close={() => setPreview(null)}
              exportText={exportText}
            />
          )}
        </div>
      </ConversationReferences>
    </EnglishContext.Provider>
  );
}
const progressProject = new URLSearchParams(location.search).get("progress");
createRoot(document.getElementById("root")!).render(
  progressProject ? (
    <Suspense fallback={null}>
      <ProgressWindow project={progressProject} />
    </Suspense>
  ) : (
    <App />
  ),
);
