import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown, ChevronLeft, ChevronRight, FileImage, FolderOpen, Images, Search,
} from "lucide-react";
import type { Detail, FileRecord } from "./contracts";
import { request } from "./request";
import { size } from "./ui";
import "./creation-history.css";

type History = NonNullable<Detail["retrospective"]>;
type Controls = {
  project: string;
  en: boolean;
  onPreview: (file: FileRecord) => void;
  onReveal: (file: FileRecord) => void;
  onCanvas: (file: FileRecord) => void;
  onReference: (file: FileRecord) => void;
};
type Props = Controls & {
  history: History;
  files: FileRecord[];
  loading: boolean;
  hidden: boolean;
};
type Version = { kind: "files"; phase: string; title: string; files: FileRecord[] };
type Entry = { id: string; day: string; time: string; at: number } & (
  | Version
  | { kind: "conversation" | "milestone"; event: History["events"][number] }
);
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function stamp(value: string) {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return { at: Infinity, day: "?", time: "—" };
  const s = clock.format(at);
  return { at, day: s.slice(0, 10), time: s.slice(11, 19) };
}

// Imported messages and assets stay separate from the signed run history.
// A version can span several days. Each day starts at its first known file time.
function chronology(events: History["events"], files: FileRecord[]) {
  const entries: Entry[] = events.map((event) => ({
    id: event.id, ...stamp(event.at), event,
    kind: event.role === "milestone" ? "milestone" : "conversation",
  }));
  const groups = new Map<string, Entry & Version>();
  for (const file of files) {
    if (!file.collection && !file.phase) continue;
    const when = stamp(file.modified);
    const id = JSON.stringify([when.day, file.phase, file.collection]);
    let group = groups.get(id);
    if (!group) {
      group = { id, ...when, kind: "files", phase: file.phase || "", title: file.collection || file.name, files: [] };
      groups.set(id, group);
    }
    if (group.at > when.at) Object.assign(group, when);
    group.files.push(file);
  }
  for (const group of groups.values()) {
    group.files.sort((a, b) => Date.parse(a.modified) - Date.parse(b.modified) || a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
    entries.push(group);
  }
  entries.sort((a, b) => a.at - b.at);
  const days = Array.from(new Set(entries.map((item) => item.day)));
  return { entries, days };
}

const image = (file: FileRecord) => /^(?:\.png|\.jpe?g)$/i.test(file.ext) && file.bytes > 0 && file.bytes <= 80 * 1024 * 1024;
const inCanvas = (file: FileRecord) => !file.frame && image(file);
const previewable = (file: FileRecord) => image(file) ||
  (file.ext === ".pdf" && file.bytes <= 80 * 1024 * 1024) ||
  /^\.(?:md|txt|json|jsonl|yaml|log|csv)$/i.test(file.ext);
const label = (text: string) => ({ title: text, "aria-label": text });

// One small preview per visible version. Scrolling past a queued preview cancels it.
let pending = Promise.resolve();
function VersionPreview({ file, controls }: { file: FileRecord; controls: Controls }) {
  const { project, en, onPreview } = controls;
  const button = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    let visible = false;
    const obs = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) return;
      pending = pending.then(async () => {
        if (!visible) return;
        const source = await request("asset", { project, path: file.path });
        if (!visible) return;
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = source;
        await img.decode();
        if (!visible) return;
        const scale = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
        setUrl(canvas.toDataURL("image/webp", 0.86));
        obs.disconnect();
        visible = false;
      }).catch(() => {}); // The preview button still opens the standard viewer with its own error state.
    });
    obs.observe(button.current!);
    return () => {
      visible = false;
      obs.disconnect();
    };
  }, [project, file.path, file.modified, file.bytes]);
  return (
    <button ref={button} className="creation-thumb" {...label((en ? "Preview " : "预览 ") + file.name)}
      onClick={() => onPreview(file)}>
      {url ? <img alt="" src={url} /> : <FileImage size={20} />}
    </button>
  );
}

function Pages({ count, perPage, index, change, en }: {
  count: number; perPage: number; index: number; change: (index: number) => void; en: boolean;
}) {
  const pages = Math.ceil(count / perPage);
  if (pages < 2) return null;
  return (
    <div className="creation-pages">
      <button {...label(en ? "Previous page" : "上一页")} disabled={!index} onClick={() => change(index - 1)}>
        <ChevronLeft size={16} />
      </button>
      <select aria-label={en ? "Go to page" : "跳转到页"} value={index} onChange={(e) => change(Number(e.target.value))}>
        {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1} / {pages}</option>)}
      </select>
      <button {...label(en ? "Next page" : "下一页")} disabled={index + 1 >= pages} onClick={() => change(index + 1)}>
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

const filesPerPage = 12;
function VersionFiles({ version, controls, query }: { version: Version; controls: Controls; query: string }) {
  const { en, onPreview, onReveal, onCanvas } = controls;
  const { files, title, phase } = version;
  const [expanded, setExpanded] = useState(false);
  const [index, setIndex] = useState(0);
  const first = index * filesPerPage;
  const main = files.find((f) => f.cover && inCanvas(f)) || files.find(inCanvas);
  const preview = main || files.find(previewable);
  const toggle = useRef<HTMLButtonElement>(null);
  const showPage = (next: number) => {
    setIndex(next);
    toggle.current?.scrollIntoView({ block: "start" });
  };
  return (
    <>
      <div className="creation-version">
        {main && <VersionPreview key={main.path} file={main} controls={controls} />}
        <div>
          <strong>{title}</strong>
          <div className="creation-actions">
            <button className="creation-version-toggle" aria-expanded={expanded} ref={toggle}
              onClick={() => setExpanded(!expanded)}>
              {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              {files.length} {en ? "files" : "个文件"}
            </button>
            {preview && <button title={preview.name} onClick={() => onPreview(preview)}>{en ? "Preview" : "预览"}</button>}
            {main && <button title={main.name} onClick={() => onCanvas(main)}>{en ? "View on canvas" : "在画布查看"}</button>}
            <button {...label(en ? "Show in folder" : "在文件夹中显示")} onClick={() => onReveal(files[0])}>
              <FolderOpen size={16} />
            </button>
          </div>
        </div>
      </div>
      {query && !expanded && ![phase, title].some((s) => s.toLowerCase().includes(query)) && (
        <button className="creation-hit" onClick={() => setExpanded(true)}>
          {files[0].name}
        </button>
      )}
      {expanded && (
        <div className="creation-file-list">
          {files.slice(first, first + filesPerPage).map((file) => (
            <div className="creation-file" key={file.path}>
              <time dateTime={file.modified}>{stamp(file.modified).time}</time>
              <button className="creation-filename" title={file.path} onClick={() => previewable(file) ? onPreview(file) : onReveal(file)}>
                <span>{file.name}</span>
              </button>
              <small>{size(file.bytes)}</small>
              {inCanvas(file) && <button {...label(en ? "View on canvas" : "在画布查看")} onClick={() => onCanvas(file)}>
                <Images size={16} />
              </button>}
              {file.ext && ![".json",".jsonl",".log",".zip"].includes(file.ext) &&
                <button onClick={()=>controls.onReference(file)}>{en?"Attach":"引用"}</button>}
              <button {...label(en ? "Show in folder" : "在文件夹中显示")} onClick={() => onReveal(file)}>
                <FolderOpen size={16} />
              </button>
            </div>
          ))}
          <Pages count={files.length} perPage={filesPerPage} index={index} change={showPage} en={en} />
        </div>
      )}
    </>
  );
}

function Message({ text, query, en }: { text: string; query: string; en: boolean }) {
  const [open, setOpen] = useState(false);
  const start = Math.max(0, text.toLowerCase().indexOf(query) - 80);
  const limit = Math.max(280, query.length + 100);
  const long = text.length > limit;
  return (
    <>
      <p>{open || !long ? text : (start ? "…" : "") + text.slice(start, start + limit) + (start + limit < text.length ? "…" : "")}</p>
      {long && <button className="creation-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? (en ? "Collapse" : "收起") : (en ? "Read more" : "展开全文")}
      </button>}
    </>
  );
}

const pageSize = 36;
export function CreationHistory(props: Props) {
  const { history, files, en, hidden, loading } = props;
  const { entries, days } = useMemo(() => chronology(history.events, files), [history.events, files]);
  const [date, setDate] = useState("");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();
  const report = files.find((f) => f.path === history.report);
  const visible = useMemo(() => {
    const result: Entry[] = [];
    for (const entry of entries) {
      if ((date && entry.day !== date) || (kind && entry.kind !== kind)) continue;
      if (!query) result.push(entry);
      else if (entry.kind !== "files") {
        if (entry.event.text.toLowerCase().includes(query)) result.push(entry);
      } else if ([entry.phase, entry.title].some((s) => s.toLowerCase().includes(query))) {
        result.push(entry);
      } else {
        const matches = entry.files.filter((f) => f.name.toLowerCase().includes(query));
        if (matches.length) result.push({ ...entry, files: matches });
      }
    }
    return result;
  }, [entries, date, kind, query]);
  const index = Math.min(page, Math.max(0, Math.ceil(visible.length / pageSize) - 1));
  const rows = visible.slice(index * pageSize, (index + 1) * pageSize);
  const change = (next = 0) => {
    setPage(next);
    body.current?.scrollTo(0, 0);
  };
  const dayName = (day: string) => day === "?" ? (en ? "Unknown date" : "日期未确认") : day;
  return (
    <section className="creation-history" hidden={hidden} aria-label={en ? "Creation history" : "创作历程"}>
      <div className="creation-tools">
        <select value={date} aria-label={en ? "Filter date" : "按日期查看"} onChange={(e) => { setDate(e.target.value); change(); }}>
          <option value="">{en ? "All dates" : "全部日期"}</option>
          {days.map((day) => <option key={day} value={day}>{dayName(day)}</option>)}
        </select>
        <select value={kind} aria-label={en ? "Record type" : "记录类型"} onChange={(e) => { setKind(e.target.value); change(); }}>
          <option value="">{en ? "All records" : "全部记录"}</option>
          <option value="conversation">{en ? "Messages" : "历史对话"}</option>
          <option value="files">{en ? "Versions" : "素材版本"}</option>
          <option value="milestone">{en ? "Milestones" : "过程节点"}</option>
        </select>
        <label>
          <Search size={16} />
          <input type="search" value={search} aria-label={en ? "Search history" : "检索创作历程"}
            placeholder={en ? "Messages, versions, files" : "搜索对话、版本或文件名"}
            onChange={(e) => { setSearch(e.target.value); change(); }} />
        </label>
      </div>
      <div className="creation-summary">
        <span title={history.title} aria-live="polite">
          {visible.length} {en ? "records · Beijing time" : "条记录 · 北京时间"}
        </span>
        {history.missing > 0 && <span>{en ? "Unavailable" : "缺失"} {history.missing}</span>}
        {report && <button onClick={() => props.onPreview(report)}>{en ? "Import report" : "导入报告"}</button>}
        {report && <button onClick={() => props.onReveal(report)}>{en ? "Source files" : "素材目录"}</button>}
        <Pages count={visible.length} perPage={pageSize} index={index} change={change} en={en} />
      </div>
      <div className="creation-scroll" ref={body} tabIndex={0}>
        {!rows.length && <p className="creation-empty">
          {loading ? en ? "Reading project files…" : "正在读取项目文件…" : en ? "No matching records" : "没有符合条件的记录"}
          {!!(date || kind || search) && <button onClick={() => { setDate(""); setKind(""); setSearch(""); change(); }}>
            {en ? "Reset filters" : "清除筛选"}
          </button>}
        </p>}
        {rows.map((row, i) => (
          <Fragment key={row.id}>
            {rows[i - 1]?.day !== row.day && <h3 className="creation-day">{dayName(row.day)}</h3>}
            <article className="creation-entry" data-kind={row.kind}>
              <time>{row.time}</time>
              <div>
                <div className="creation-caption">
                  {row.kind === "files" ? row.phase || (en ? "Files" : "项目文件") :
                    row.kind === "milestone" ? en ? "Milestone" : "过程节点" :
                    row.event.role === "user" ? en ? "User" : "用户" : en ? "Assistant" : "助手"}
                </div>
                {row.kind === "files" ?
                  <VersionFiles key={query} version={row} controls={props} query={query} /> :
                  <Message key={query} text={row.event.text} query={query} en={en} />}
              </div>
            </article>
          </Fragment>
        ))}
      </div>
    </section>
  );
}
