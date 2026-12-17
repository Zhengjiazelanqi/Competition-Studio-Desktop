import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  FileImage,
  FolderClosed,
  FolderOpen,
  History,
  Images,
  Layers,
  ListFilter,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
} from "lucide-react";
import { type Project, type FileRecord, type Detail, jobDisplayStatus } from "./contracts";
import { projectQueue, nextAction, type Filter } from "./project-actions";
import { actions, ActionState, type ProjectTableProps } from "./dashboard";
import { LABELS, stamp, size, Status, Timeline } from "./ui";
import { request } from "./request";
import { StudioCanvas } from "./studio-canvas";
import { CreationHistory } from "./creation-history";
import { CreativeTools, type Pair } from "./creative-tools";
import { useTaskDraft, type Region } from "./task-drafts";
import "./studio-board.css";

export function projectImages(files?: FileRecord[]) {
  const hero = (f: FileRecord) => /主视|主图|封面|hero|cover/i.test(f.name);
  const seen = new Set<string>();
  return (files || [])
    .filter((f) => !f.frame && /^(?:\.png|\.jpe?g)$/i.test(f.ext))
    .sort((a, b) =>
      Number(!!b.cover) - Number(!!a.cover) ||
      Number(hero(b)) - Number(hero(a)) ||
      (b.modified || "").localeCompare(a.modified || ""),
    )
    .filter((file) => {
      // The history still lists every original path, including repeated exports.
      if (!file.assetDigest) return true;
      if (seen.has(file.assetDigest)) return false;
      seen.add(file.assetDigest);
      return true;
    });
}

type BoardProps = ProjectTableProps & {
  project: Project;
  detail: Detail | null;
  files: FileRecord[];
  filesLoading: boolean;
  onPreview: (file: FileRecord) => void;
  onReveal: (file: FileRecord) => void;
  onBrowse: () => void;
  onTask: () => void;
  onHistory: () => void;
  children?: React.ReactNode;
  searchBox: React.ReactNode;
  right: boolean;
  fullTask: boolean;
};

const filters = [
  ["all", "全部项目", "All"],
  ["review", "待我处理", "Review"],
  ["running", "执行与暂停", "In progress"],
  ["soon", "七日内截止", "Due in 7 days"],
  ["blocked", "受阻与待核对", "Blocked or unverified"],
] as const;
function stageName(p: Project, en: boolean) {
  if (p.mode === "free") return en ? "Free design" : "自由设计";
  if (p.mode === "continue") return en ? "Continue design" : "继续创作";
  return p.stage
    ? en
      ? p.stage.replaceAll("_", " ")
      : LABELS[p.stage] || p.stage
    : en
      ? "Unconfirmed"
      : "阶段待确认";
}

type Cover = { key: string; url: string | null };
const coverKey = (p: Project) => JSON.stringify([p.id, p.indexKey, p.updatedAt]);
const artworkKey = (id: string, file?: FileRecord) =>
  JSON.stringify([id, file?.path, file?.modified, file?.bytes, file?.assetDigest]);
// Only request thumbnails for visible rows, one at a time. Never fan out full file inventories.
function useCovers(selected: Project, fileKey: string, includeSelected: boolean) {
  const [covers, setCovers] = useState<Map<string, Cover>>(() => new Map());
  const [visible, setVisible] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const key = coverKey(selected);
  const save = useCallback((id: string, stamp: string, url: string | null) => {
    setCovers((prev) => {
      if (prev.get(id)?.key === stamp && prev.get(id)?.url === url) return prev;
      const next = new Map(prev);
      next.delete(id);
      next.set(id, { key: stamp, url });
      if (next.size > 80) next.delete(next.keys().next().value!);
      return next;
    });
  }, []);
  const [preview, setPreview] = useState<{ file: string; url: string }>();
  const onCover = useCallback(
    (url: string) => {
      setPreview({ file: fileKey, url });
      save(selected.id, key, url);
    },
    [fileKey, save, selected.id, key],
  );
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const rows = new Set<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) rows.add(entry.target);
          else rows.delete(entry.target);
        }
        setVisible(
          Array.from(rows)
            .map((el) => el.getAttribute("data-cover")!)
            .filter(Boolean),
        );
      },
      { root: node },
    );
    const watch = () => {
      rows.clear();
      observer.disconnect();
      node.querySelectorAll("[data-cover]").forEach((el) => observer.observe(el));
    };
    const changes = new MutationObserver(watch);
    changes.observe(node, { childList: true });
    watch();
    return () => {
      observer.disconnect();
      changes.disconnect();
    };
  }, []);
  const pending = visible.find((stamp) => {
    const [id] = JSON.parse(stamp);
    return (includeSelected || id !== selected.id) && covers.get(id)?.key !== stamp;
  });
  useEffect(() => {
    if (!pending) return;
    let live = true;
    const [id] = JSON.parse(pending);
    const timer = setTimeout(async () => {
      const url = await request("projectCover", { project: id }).catch(() => null);
      if (live) save(id, pending, url);
    }, 140);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pending, save]);
  return { list, covers, onCover, current: preview?.file === fileKey ? preview.url : null };
}

function Palette({ colors, en }: { colors: string[]; en: boolean }) {
  const [picked, setPicked] = useState("");
  const [failed, setFailed] = useState(false);
  const copy = async (color: string) => {
    try {
      await navigator.clipboard.writeText(color);
      setFailed(false);
    } catch {
      setFailed(true);
    }
    setPicked(color);
  };
  if (!colors.length) return null;
  return (
    <section className="studio-palette">
      <h3>
        {en ? "Image palette" : "画面取色"}{" "}
        <output>
          {picked && colors.includes(picked) && (
            <>
              {!failed && <Check size={13} />} {picked}
            </>
          )}
        </output>
      </h3>
      <div>
        {colors.map((color) => (
          <button
            key={color}
            style={{ backgroundColor: color }}
            title={(en ? "Copy " : "复制色值 ") + color}
            aria-label={(en ? "Copy " : "复制色值 ") + color}
            onClick={() => void copy(color)}
          >
            <Copy size={14} />
          </button>
        ))}
      </div>
    </section>
  );
}

function Properties({
  settings: b,
  colors,
  active,
}: {
  settings: BoardProps;
  colors: string[];
  active?: FileRecord;
}) {
  const [log, setLog] = useState(false);
  const { project: p, detail: d, snapshot, language } = b;
  const en = language === "en";
  const action = nextAction(p, snapshot.jobs, b.receipts.has(p.id));
  const latest = snapshot.jobs.find((j) => j.run === p.id);
  const description = d?.draft?.goal || d?.draft?.target;
  const reason = p.summary?.reason || p.statusReason || d?.blockers?.[0];
  const date = [p.deadline, p.deadlineTimezone].filter(Boolean).join(" ");
  const facts = [
    [en ? "Stage" : "当前阶段", stageName(p, en)],
    [en ? "Deadline" : "截止日期", date || (en ? "Unset" : "未设置")],
    [en ? "Invocations" : "执行次数", (d?.invocationUsed ?? "—") + " / " + (d?.invocationLimit ?? "—")],
    [en ? "Image" : "当前素材", active?.name],
    [en ? "File size" : "文件大小", active && size(active.bytes)],
  ];
  return (
    <aside className="studio-properties" aria-label={en ? "Project inspector" : "项目属性"}>
      <div className="studio-property-tabs">
        <button aria-pressed={!log} onClick={() => setLog(false)}>
          {en ? "Properties" : "项目属性"}
        </button>
        <button aria-pressed={log} onClick={() => setLog(true)}>
          {en ? "Activity" : "操作记录"}
        </button>
      </div>
      <div className="studio-properties-body">
        <section>
          <span className="studio-category">
            <FolderOpen size={15} />
            {d?.draft?.category || (p.mode==="free"||p.mode==="continue" ? stageName(p,en) : p.kind === "run" ? (en ? "Competition" : "竞赛项目") : "Launcher")}
          </span>
          <button className="studio-project-name" title={p.id} onClick={() => b.onOpen(p)}>
            {p.name}
            <ArrowUpRight size={16} />
          </button>
          {description && <p title={description}>{description}</p>}
        </section>
        {log ? (
          <>
            <section>
              <h3>{en ? "Last task" : "最近任务"}</h3>
              {latest ? (
                <>
                  <Status value={jobDisplayStatus(latest)} />
                  <p>{stamp(latest.startedAt)}</p>
                  <p>
                    {latest.model} {latest.reasoningEffort}
                  </p>
                </>
              ) : (
                <p>{en ? "No desktop tasks recorded" : "暂无桌面执行记录"}</p>
              )}
            </section>
            <section>
              <h3>{en ? "Recent events" : "近期操作"}</h3>
              <Timeline history={d?.history?.slice(0, 6) || []} />
              <button className="link" onClick={b.onHistory}>
                {en ? "Full history" : "完整历史"}
                <ArrowUpRight size={14} />
              </button>
            </section>
          </>
        ) : (
          <>
            <section>
              <h3>{en ? "Project details" : "项目信息"}</h3>
              <dl>
                {facts.map(
                  ([label, value]) =>
                    value && (
                      <React.Fragment key={label}>
                        <dt>{label}</dt>
                        <dd title={value}>{value}</dd>
                      </React.Fragment>
                    ),
                )}
              </dl>
            </section>
            <Palette colors={colors} en={en} key={active?.path} />
            <section className="studio-next">
              <ActionState action={action} project={p} en={en} />
              {reason && <p title={reason}>{reason}</p>}
              {action === "review" && (
                <p>
                  {en ? "Questions" : "待答问题"} {p.summary?.questionCount ?? "—"}　
                  {en ? "Approvals" : "待审批"} {p.summary?.approvalCount ?? "—"}
                </p>
              )}
              <button className="link" disabled={b.busy} onClick={() => b.onAction(p, action)}>
                {actions[action][en ? 3 : 1]}
                <ChevronRight size={14} />
              </button>
            </section>
          </>
        )}
      </div>
      <div className="studio-enter">
        <button className="primary" onClick={b.onTask}>
          {en ? "Open tasks" : "进入任务"}
          <ArrowRight size={16} />
        </button>
      </div>
    </aside>
  );
}

function ProjectJournal({ settings: b }: { settings: BoardProps }) {
  const en = b.language === "en";
  const docs = (b.detail?.files || []).filter((f) => /\.(pdf|md|txt|json|csv)$/i.test(f.name));
  return (
    <section className="studio-journal">
      <span className="studio-category">
        <FolderOpen size={16} />
        {stageName(b.project, en)}
      </span>
      <h2>{b.project.name}</h2>
      {b.detail?.draft?.goal && <p>{b.detail.draft.goal}</p>}
      {b.filesLoading ? (
        <p>{en ? "Loading project files…" : "正在读取项目文件…"}</p>
      ) : (
        <p>{en ? "No project images yet." : "项目暂无可预览图片。"}</p>
      )}
      {docs.length > 0 && (
        <div className="studio-docs">
          {docs.slice(0, 5).map((f) => (
            <button key={f.path} title={f.path} onClick={() => b.onPreview(f)}>
              <ScrollText size={16} />
              <span>{f.name}</span>
              <ArrowUpRight size={14} />
            </button>
          ))}
        </div>
      )}
      <button className="link" onClick={() => b.onOpen(b.project)}>
        {en ? "View project" : "查看项目"}
        <ChevronRight size={14} />
      </button>
      {!!b.detail?.history?.length && (
        <>
          <h3>
            <Clock3 size={15} />
            {en ? "Recent activity" : "最近操作"}
          </h3>
          <Timeline history={b.detail.history.slice(0, 5)} />
        </>
      )}
    </section>
  );
}

export function StudioBoard(props: BoardProps) {
  const {
    project,
    files:library,
    filesLoading,
    language,
    snapshot,
    search,
    searchBox,
    receipts,
    onSelect,
    onBrowse,
    onPreview,
    children,
    right,
    fullTask,
  } = props;
  const en = language === "en";
  const [collapsed, setCollapsed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [selection, setSelection] = useState<{ id: string; path: string; saved?:FileRecord }>();
  const [comparison,setComparison]=useState<Pair>();
  const [selectionBox,setBox]=useState<{key:string;region?:Region}>();
  const pick = selection?.id===project.id?selection:undefined;
  const files=React.useMemo(()=>pick?.saved && !library.some(f=>f.path===pick.path) ? [pick.saved,...library] : library,[library,pick]);
  const [canvasFor, setCanvasFor] = useState("");
  const { draft, patch } = useTaskDraft(project.id);
  const restored = useRef(false);
  useEffect(() => {
    restored.current = false;
    setCanvasFor("");
    setSelection(undefined);
    setBox(undefined);
    setComparison(undefined);
  }, [project.id]);
  // A draft may refer to a non-cover image, a deduplicated path or a version snapshot.
  // Check its bytes before restoring the mark, and never displace a newer selection.
  useEffect(() => {
    const detail = props.detail;
    if (restored.current || detail?.id !== project.id || !detail.creativeEnabled || detail.filesDeferred) return;
    const ref = draft.creative?.references[0];
    const ext = ref?.path.match(/\.(png|jpe?g)$/i)?.[0];
    if (!ref || !ext || draft.creative?.reviewMode === "blind") {
      restored.current = true;
      return;
    }
    const listed = detail.files.find(f => f.path === ref.path);
    if (listed?.frame || (listed?.assetDigest && listed.assetDigest !== ref.sha256)) {
      restored.current = true;
      return;
    }
    let live = true;
    request("creativeResolve", { project: project.id, paths: [ref.path] }).then(([checked]) => {
      if (!live || restored.current) return;
      restored.current = true;
      if (checked?.path !== ref.path || checked.sha256 !== ref.sha256) return;
      const file: FileRecord = listed ?? {
        name: ref.name, path: ref.path, ext, bytes: checked.bytes, source: checked.category,
        modified: checked.sha256, assetDigest: checked.sha256,
      };
      setSelection({ id: project.id, path: file.path, saved: file });
      setCanvasFor(project.id);
      const r = ref.region;
      if (r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.x >= 0 && r.y >= 0 &&
          r.w > 0 && r.h > 0 && r.x + r.w <= 1 && r.y + r.h <= 1)
        setBox({ key: artworkKey(project.id, file), region: r });
    }).catch(() => {
      // Keep the draft for inspection even when its source can no longer be verified.
      if (live) restored.current = true;
    });
    return () => { live = false; };
  }, [project.id, props.detail, draft.creative]);
  const imported = !children && props.detail?.id === project.id && props.detail.retrospective;
  const inHistory = !!imported && canvasFor !== project.id;
  const [palette, setPalette] = useState<{ file: string; colors: string[] }>();
  const selected = files.find((f) => f.path === pick?.path) || files[0];
  const pair = !inHistory && comparison?.project===project.id && comparison.a.path===selected?.path ? comparison:undefined;
  const blind = !!pair?.blind;
  const active = pair?.swap ? files.find(f => f.path === pair.b.path) ?? pair.b : selected;
  const compare = pair?.swap ? selected : pair?.b;
  const fileKey = artworkKey(project.id, active);
  const { list, covers, onCover, current } = useCovers(project, fileKey, inHistory);
  const batch = 40;
  const start = active ? Math.max(0, Math.floor(files.indexOf(active) / batch)) * batch : 0;
  const onPalette = useCallback((colors: string[]) => setPalette({ file: fileKey, colors }), [fileKey]);
  const choose = (f: FileRecord) => {
    restored.current = true;
    setComparison(undefined);
    setBox(undefined);
    setSelection({id:project.id,path:f.path,saved:f});
    if (imported) setCanvasFor(project.id);
  };
  function mark(region?: Region) {
    restored.current = true;
    setBox({ key: fileKey, region });
    const creative = draft.creative;
    if (!region && creative && creative.references.some(r => r.path === active?.path && r.region)) {
      patch({ creative: {
        ...creative,
        references: creative.references.map(r => r.path === active?.path ? { ...r, region: undefined } : r),
      } });
    }
  }
  const rows = projectQueue(snapshot.projects, snapshot.jobs, search, "updated", receipts);
  const visible = rows.filter((row) => row.tags.includes(filter));
  const tasks = Boolean(children);
  const full = tasks && fullTask;
  const left = (!collapsed || !!search) && !full && !blind;
  const control = left ? (en ? "Hide library" : "收起素材栏") : en ? "Show library" : "展开素材栏";
  useEffect(() => {
    const open = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "k" && !document.querySelector('dialog[open],[role="dialog"]'))
        setCollapsed(false);
    };
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, []);
  const assetList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    assetList.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest" });
  }, [fileKey]);
  return (
    <div className="studio-board" data-view={tasks ? "task" : "home"}>
      <aside className="studio-library" hidden={!left}>
        {searchBox}
        <div className="studio-library-heading">
          <strong>
            {en ? "Projects" : project.mode==="free"||project.mode==="continue" ? "项目" : "竞赛项目"} <small>{visible.length}</small>
          </strong>
          <button title={control} aria-label={control} onClick={() => setCollapsed(true)} disabled={!!search}>
            <PanelLeftClose size={15} />
          </button>
        </div>
        <label className="studio-filter">
          <ListFilter size={14} />
          <select
            aria-label={en ? "Filter projects" : "快速筛选"}
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
          >
            {filters.map(([id, zh, english]) => (
              <option value={id} key={id}>
                {en ? english : zh} · {rows.filter((row) => row.tags.includes(id)).length}
              </option>
            ))}
          </select>
        </label>
        <div ref={list} className="studio-files">
          {visible.map(({ project: p, action }) => {
            const key = coverKey(p);
            const cover = covers.get(p.id);
            const url = p.id === project.id && !inHistory ? current : cover?.key === key ? cover.url : null;
            const label = actions[action][en ? 2 : 0];
            return (
              <button
                className="studio-project"
                data-project={p.id}
                data-cover={key}
                key={key}
                title={p.name + " · " + label + "\n" + p.id}
                aria-pressed={p.id === project.id}
                onClick={() => onSelect(p.id)}
              >
                <span className="studio-thumb">
                  {url ? <img alt="" src={url} /> : <FolderClosed size={18} />}
                </span>
                <span className="studio-name">
                  {p.name}
                  <small>{stageName(p, en)}</small>
                </span>
                {["review", "monitor", "paused", "blocked", "verify"].includes(action) ? (
                  <span className={"studio-dot is-" + action} role="img" aria-label={label} title={label} />
                ) : (
                  p.id === project.id && <ChevronRight size={14} />
                )}
              </button>
            );
          })}
          {!visible.length && <p>{en ? "No matching projects" : "没有符合条件的项目"}</p>}
        </div>
        <div className="studio-library-heading">
          <strong>
            {en ? "Project images" : "项目素材"} <small>{files.length}</small>
          </strong>
          <button title={en ? "Browse gallery" : "浏览图库"} onClick={onBrowse}>
            <Layers size={15} />
          </button>
        </div>
        <div className="studio-assets" ref={assetList}>
          {start > 0 && (
            <button className="file-pager" onClick={() => choose(files[start - 1])}>
              {en ? "Previous images" : "上一组素材"} · {start}
            </button>
          )}
          {files.slice(start, start + batch).map((f) => (
            <button key={f.path} title={f.path} aria-pressed={!inHistory && active === f} onClick={() => choose(f)}>
              <FileImage size={15} />
              <span>{f.name}</span>
            </button>
          ))}
          {start + batch < files.length && (
            <button className="file-pager" onClick={() => choose(files[start + batch])}>
              {en ? "Next images" : "下一组素材"} · {files.length - start - batch}
            </button>
          )}
          {!files.length && (
            <p>{filesLoading ? (en ? "Loading…" : "正在读取…") : en ? "No images" : "暂无图片"}</p>
          )}
        </div>
        <div className="studio-library-base">
          <button onClick={() => props.onOpen(project)} title={project.id}>
            <FolderOpen size={15} />
            {en ? "Project details" : "项目资料"}
            <ArrowUpRight size={13} />
          </button>
        </div>
      </aside>
      {!left && !full && !blind && (
        <button
          className="studio-unfold"
          title={control}
          aria-label={control}
          onClick={() => setCollapsed(false)}
        >
          <PanelLeftOpen size={16} />
        </button>
      )}
      <div className="studio-stage" hidden={full} data-imported={!!imported}>
        <CreativeTools key={project.id} project={project} detail={props.detail} en={en}
          files={props.detail?.id===project.id?props.detail.files:[]} active={inHistory?undefined:active}
          compare={compare} pair={pair} setPair={p=>{restored.current=true;setBox(undefined);setComparison(p)}}
          region={selectionBox?.key===fileKey?selectionBox.region:undefined}
          onSelect={choose} onTask={props.onTask} refresh={props.onRefresh} onReveal={props.onReveal}/>
        {imported && props.detail && (
          <>
            <div className="creation-views" role="group" aria-label={en ? "Project view" : "项目视图"}>
              <button aria-pressed={inHistory} onClick={() => {
                restored.current = true;
                setComparison(undefined);
                setCanvasFor("");
              }}>
                <History size={16} />{en ? "Creation history" : "创作历程"}
              </button>
              <button aria-pressed={!inHistory} onClick={() => setCanvasFor(project.id)}>
                <Images size={16} />{en ? "Artwork" : "作品画布"}
              </button>
              <span>{en ? "Imported history" : "历史导入"}</span>
            </div>
            <CreationHistory
              key={project.id}
              project={project.id}
              history={imported}
              files={props.detail.files}
              loading={filesLoading}
              hidden={!inHistory}
              en={en}
              onPreview={onPreview}
              onReveal={props.onReveal}
              onCanvas={choose}
              onReference={(file)=>window.dispatchEvent(new CustomEvent("studio-reference",{detail:{project:project.id,file}}))}
            />
          </>
        )}
        {!inHistory && (active ? (
          <StudioCanvas
            key={project.id}
            project={project.id}
            files={files}
            active={active}
            compare={compare}
            blind={blind}
            region={selectionBox?.key===fileKey?selectionBox.region:undefined}
            onRegion={mark}
            onSelect={choose}
            onPreview={onPreview}
            onBrowse={onBrowse}
            en={en}
            onPalette={onPalette}
            onCover={onCover}
          />
        ) : (
          <ProjectJournal settings={props} />
        ))}
      </div>
      {tasks ? (
        <div className={"studio-task-pane" + (full ? " expanded" : "")}>{children}</div>
      ) : (
        right && !blind && (
          <Properties
            key={project.id}
            settings={props}
            colors={!inHistory && palette?.file === fileKey ? palette.colors : []}
            active={inHistory ? undefined : active}
          />
        )
      )}
    </div>
  );
}
