import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpenCheck,
  Box,
  ClipboardCheck,
  FileText,
  GitCompareArrows,
  Image as ImageIcon,
  Images,
  LayoutTemplate,
  NotebookPen,
  ScanText,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import type { Detail, FileRecord } from "./contracts";
import type { Language } from "./language";
import { request as api } from "./request";
import { FileList, Status, Empty, Json, stamp, size, filterTab, type Act } from "./ui";
import { ExperienceLibrary, InheritedRules } from "./experience";
import "./creative.css";

const BoardCenter = lazy(() => import("./boards").then((m) => ({ default: m.BoardCenter })));
const ImageGeneration = lazy(() => import("./image-generation").then((m) => ({ default: m.ImageGeneration })));
type WorkspaceProps = {
  detail: Detail;
  search: string;
  preview: (file: FileRecord) => void;
  reveal: (file: FileRecord) => void;
  act: Act;
  language?: Language;
};
type Tool<K extends string> = readonly [K, LucideIcon, string, string];
const designTools = [
  ["concepts", GitCompareArrows, "概念对照", "Concepts"],
  ["native", Box, "原生文件与工程", "Native files"],
  ["rules", BookOpenCheck, "继承规则", "Project rules"],
] as const;
const visualTools = [
  ["gallery", Images, "项目图库", "Gallery"],
  ["boards", LayoutTemplate, "展板中心", "Boards"],
  ["generate", SlidersHorizontal, "API 生图", "Image API"],
  ["ocr", ScanText, "文字识别", "OCR"],
  ["checks", ClipboardCheck, "质量检查", "Quality checks"],
  ["rules", BookOpenCheck, "继承规则", "Project rules"],
] as const;
type VisualTool = (typeof visualTools)[number][0];

function ToolPicker<K extends string>({
  tools,
  active,
  onChange,
  label,
  language,
}: {
  tools: readonly Tool<K>[];
  active: K;
  onChange: (key: K) => void;
  label: string;
  language?: Language;
}) {
  return (
    <div className="creative-tools" role="group" aria-label={label}>
      {tools.map(([key, Icon, cn, en]) => (
        <button key={key} type="button" aria-pressed={active === key} onClick={() => onChange(key)}>
          <Icon size={16} aria-hidden="true" />
          {language === "en" ? en : cn}
        </button>
      ))}
    </div>
  );
}

// Defer each expensive tool until opened. Keep its form and in-flight result
// in this window while switching tools, without writing prompts or keys to disk.
function ToolPane({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(visible);
  useEffect(() => {
    if (visible) setVisited(true);
  }, [visible]);
  if (!visited && !visible) return null;
  return (
    <div hidden={!visible} className="creative-pane">
      <Suspense
        fallback={
          <p role="status" className="muted">
            正在加载工具…
          </p>
        }
      >
        {children}
      </Suspense>
    </div>
  );
}

const matches = (file: FileRecord, query: string) =>
  (file.name + " " + file.path).toLowerCase().includes(query.trim().toLowerCase());
const fileKey = (file: FileRecord) => JSON.stringify([file.path, file.modified, file.bytes]);

export function DesignWorkspace(props: WorkspaceProps) {
  return <ProjectDesign key={props.detail.id} {...props} />;
}

function ProjectDesign({ detail, search, preview, reveal, act, language }: WorkspaceProps) {
  const [tool, setTool] = useState<(typeof designTools)[number][0]>("concepts");
  const [note, setNote] = useState("");
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [comparison, setComparison] = useState<{ id: string; texts: string[] }>();
  const [comparing, setComparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const t = (cn: string, en: string) => (language === "en" ? en : cn);
  const concepts = filterTab(detail.files, "Concepts", search);
  const versions = concepts.filter((file) => [".md", ".txt", ".json"].includes(file.ext));
  const pair = [left, right].map((path) => versions.find((file) => file.path === path));
  const comparisonId = JSON.stringify(pair.map((file) => file && fileKey(file)));
  const native = detail.files.filter(
    (file) => [".3dm", ".gh", ".ghx", ".bip", ".ksp", ".obj", ".step", ".stl", ".3mf", ".blend"].includes(file.ext) && matches(file, search),
  );
  const engineering = detail.files.filter(
    (file) => /qa|validation|parametric|engineering|render.*record/i.test(file.name) && matches(file, search),
  );
  async function compare() {
    if (comparing || !pair[0] || !pair[1] || left === right) return;
    setComparing(true);
    try {
      await act(async () => {
        const result = await Promise.all(
          [left, right].map((path) => api("text", { project: detail.id, path })),
        );
        setComparison({ id: comparisonId, texts: result.map((row) => row.text) });
      });
    } finally {
      setComparing(false);
    }
  }
  async function saveNote() {
    if (!note.trim() || saving) return;
    setSaving(true);
    try {
      await act(async () => {
        await api("note", { project: detail.id, text: note, kind: "direction" });
        setNote((current) => (current === note ? "" : current));
      }, "已保存项目方向记录。");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="creative-workspace">
      <ToolPicker
        tools={designTools}
        active={tool}
        onChange={setTool}
        label={t("设计工具", "Design tools")}
        language={language}
      />
      {tool === "concepts" && (
        <>
          <section className="creative-panel">
            <div className="section-heading">
              <h2>{t("概念与设计版本", "Concepts and versions")}</h2>
              <span className="tiny">
                {concepts.length} {t("个文件", "files")}
              </span>
            </div>
            {versions.length >= 2 && (
              <>
                <div className="creative-compare-picker">
                  {[setLeft, setRight].map((select, i) => {
                    const code = i === 0 ? "A" : "B";
                    return (
                      <select
                        key={code}
                        aria-label={t("对比概念 ", "Compare concept ") + code}
                        value={pair[i]?.path ?? ""}
                        onChange={(event) => select(event.target.value)}
                      >
                        <option value="">{t("选择概念 / 版本 ", "Choose concept / version ") + code}</option>
                        {versions.map((file) => (
                          <option
                            key={file.path}
                            value={file.path}
                            title={file.path}
                            disabled={file.path === pair[1 - i]?.path}
                          >
                            {file.name}
                          </option>
                        ))}
                      </select>
                    );
                  })}
                  <button disabled={comparing || !pair[0] || !pair[1] || left === right} onClick={compare}>
                    <GitCompareArrows size={16} />
                    {comparing ? t("读取中…", "Loading…") : t("并排比较", "Compare")}
                  </button>
                </div>
                {comparison?.id === comparisonId && (
                  <div className="compare-text">
                    {comparison.texts.map((text, i) => (
                      <div key={i}>
                        <strong title={pair[i]?.path}>{pair[i]?.name}</strong>
                        <pre>{text}</pre>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            <FileList files={concepts} onPreview={preview} onReveal={reveal} />
          </section>
          <section className="creative-panel">
            <div className="section-heading">
              <h2>
                <NotebookPen size={17} />
                {t("用户方向记录", "Design notes")}
              </h2>
              <span className="tiny">
                {t("仅保存在桌面索引，不会授予审批", "Desktop notes cannot grant approval")}
              </span>
            </div>
            <textarea
              aria-label={t("用户方向记录", "Design notes")}
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t(
                "记录本项目选择的方向、版本或设计反馈",
                "Record a design decision, version or feedback",
              )}
            />
            <div className="action-line">
              <span className="tiny">{t("只适用于当前项目", "Only applies to this project")}</span>
              <button disabled={!note.trim() || saving} onClick={saveNote}>
                {t("保存记录", "Save note")}
              </button>
            </div>
            {detail.notes
              .filter((entry) => !entry.kind || entry.kind === "direction")
              .map((entry, i) => (
                <div className="note" key={i}>
                  <p>{entry.text}</p>
                  <small>
                    {stamp(entry.time)} · {t("用户输入", "User note")}
                  </small>
                </div>
              ))}
          </section>
        </>
      )}
      {tool === "native" && (
        <>
          <section className="creative-panel">
            <div className="section-heading">
              <h2>{t("原生文件与工程记录", "Native files and engineering")}</h2>
              <span className="muted">Rhino / Grasshopper / KeyShot</span>
            </div>
            <div className="software-strip">
              <span>
                Rhino MCP <Status value="未验证" />
              </span>
              <span>
                KeyShot MCP <Status value="未验证" />
              </span>
            </div>
            <p className="muted">
              {t(
                "仅浏览文件。结构、参数化与重开验证以 QA 记录为准。",
                "Read-only files. Refer to QA records for verification.",
              )}
            </p>
            <FileList files={native} onPreview={preview} onReveal={reveal} />
          </section>
          <section className="creative-panel">
            <h2>{t("工程验证记录", "Engineering evidence")}</h2>
            <FileList files={engineering} onPreview={preview} onReveal={reveal} />
          </section>
        </>
      )}
      {tool === "rules" && <InheritedRules project={detail.id} domain="modeling" language={language} />}
    </div>
  );
}
function ImageTile({
  file,
  project,
  onPreview,
}: {
  file: FileRecord;
  project: string;
  onPreview: (f: FileRecord) => void;
}) {
  const tile = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState(""),
    [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    const target = tile.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!live || !entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        api("asset", { project, path: file.path })
          .then((r) => {
            if (live) setUrl(r);
          })
          .catch((e) => {
            if (live) setErr(String(e));
          });
      },
      { rootMargin: "220px" },
    );
    observer.observe(target);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [file.path, file.modified, file.bytes, project]);
  return (
    <button ref={tile} className="image-tile" onClick={() => onPreview(file)}>
      <div className="thumbnail">
        {url ? (
          <img src={url} alt={file.name} decoding="async" onError={() => setErr("图像无法解码")} />
        ) : (
          <ImageIcon size={26} />
        )}{" "}
        {err && <span className="tile-error">{err}</span>}
      </div>
      <strong title={file.path}>{file.name}</strong>
      <small>
        {size(file.bytes)} · {file.source}
      </small>
    </button>
  );
}
export function Gallery({
  files,
  project,
  onPreview,
}: {
  files: FileRecord[];
  project: string;
  onPreview: (f: FileRecord) => void;
}) {
  return files.length ? (
    <div className="gallery">
      {files.map((f) => (
        <ImageTile key={project + fileKey(f)} file={f} project={project} onPreview={onPreview} />
      ))}
    </div>
  ) : (
    <Empty title="还没有可预览的图像">项目里已有的渲染图和展板会显示在这里。</Empty>
  );
}
function ImageTextRecognition({ language }: { language?: Language }) {
  const en = language === "en";
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [notice, setNotice] = useState("");
  async function recognize() {
    setBusy(true);
    try {
      const value = await api("readImageText");
      if (!value) return;
      const content = value.status === "recognized" ? value.lines.join("\n") : "";
      setResult(content);
      setNotice(
        value.status === "too_large"
          ? "图片尺寸超过 Windows OCR 上限，请缩小后重试。"
          : value.status === "timeout"
            ? "识别超时，请缩小图片后重试。"
            : value.status !== "recognized"
              ? "Windows OCR 不可用，请检查系统是否已安装相应语言包。"
              : content
                ? `识别语言：${value.language}`
                : "未检测到文字。",
      );
    } catch (error) {
      setResult("");
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="creative-panel creative-ocr">
      <div className="section-heading">
        <h2>{en ? "Extract text from an image" : "图片文字识别"}</h2>
        <button disabled={busy} onClick={recognize}>
          <FileText size={15} />
          {busy ? (en ? "Reading…" : "识别中…") : en ? "Choose image" : "选择图片提取文字"}
        </button>
      </div>
      <p className="muted">
        {en
          ? "Windows OCR uses the language packs installed on this computer."
          : "使用本机 Windows OCR。可识别的语言取决于已安装的系统语言包。"}
      </p>
      {notice && (
        <p role="status" className="tiny">
          {notice}
        </p>
      )}
      {result && <textarea aria-label="图片识别文字" readOnly rows={14} value={result} />}
    </section>
  );
}

function VisualStudio({
  detail,
  search,
  preview,
  reveal,
  act,
  language,
  tool,
}: WorkspaceProps & { tool: VisualTool }) {
  const t = (cn: string, en: string) => (language === "en" ? en : cn);
  const [category, setCategory] = useState("all");
  const [chosen, setChosen] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const [image, setImage] = useState("");
  const [width, setWidth] = useState(420);
  const [height, setHeight] = useState(297);
  const [dpi, setDpi] = useState(300);
  const [maxBytes, setMaxBytes] = useState(20000000);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ key: string; value: unknown }>();
  const candidates = detail.files.filter((file) => !file.frame && [".png", ".jpg", ".jpeg"].includes(file.ext));
  const selected = candidates.filter((file) => chosen.includes(fileKey(file)));
  const visible = candidates.filter(
    (file) =>
      matches(file, search) &&
      (category === "all" || (category === "board" ? /presentation|board|展板/i : /render|KeyShot|渲染/i).test(file.path + " " + (file.phase || ""))),
  );
  const inspected = candidates.find((file) => fileKey(file) === image);
  const spec = {
    format: inspected?.ext === ".png" ? "PNG" : "JPEG",
    width_mm: width,
    height_mm: height,
    dpi,
    max_bytes: maxBytes,
  };
  const inspectionKey = JSON.stringify([image, spec]);
  const canCheck = inspected && [width, height, dpi, maxBytes].every((n) => Number.isFinite(n) && n > 0);
  async function inspect() {
    if (!canCheck || !inspected || checking) return;
    setChecking(true);
    setResult(undefined);
    try {
      await act(async () => {
        const value = await api("inspect", { project: detail.id, path: inspected.path, spec });
        setResult({ key: inspectionKey, value });
        if (!value.ok) throw new Error(value.error);
      }, "已完成技术检查。视觉评审需另行核对。");
    } finally {
      setChecking(false);
    }
  }

  if (tool === "checks")
    return (
      <>
        <section className="creative-panel">
          <div className="section-heading">
            <h2>{t("图片技术检查", "Image checks")}</h2>
            <span className="tiny">{t("仅检查规格", "Specifications only")}</span>
          </div>
          <div className="inspection-form">
            <label className="wide">
              {t("检查图像", "Source image")}
              <select
                aria-label={t("检查图像", "Source image")}
                value={inspected?.path ?? ""}
                onChange={(event) => {
                  const file = candidates.find((item) => item.path === event.target.value);
                  setImage(file ? fileKey(file) : "");
                }}
              >
                <option value="">{t("选择 PNG / JPEG", "Select PNG / JPEG")}</option>
                {candidates.map((file) => (
                  <option key={file.path} value={file.path} title={file.path}>
                    {file.name}
                  </option>
                ))}
              </select>
            </label>
            {inspected && (
              <div className="wide creative-check-image">
                <ImageTile key={image} file={inspected} project={detail.id} onPreview={preview} />
              </div>
            )}
            <label>
              {t("宽度 mm", "Width mm")}
              <input type="number" min="1" value={width} onChange={(e) => setWidth(Number(e.target.value))} />
            </label>
            <label>
              {t("高度 mm", "Height mm")}
              <input type="number" min="1" value={height} onChange={(e) => setHeight(Number(e.target.value))} />
            </label>
            <label>
              DPI
              <input type="number" min="1" value={dpi} onChange={(e) => setDpi(Number(e.target.value))} />
            </label>
            <label>
              {t("最大字节", "Maximum bytes")}
              <input
                type="number"
                min="1"
                value={maxBytes}
                onChange={(e) => setMaxBytes(Number(e.target.value))}
              />
            </label>
            <button disabled={!canCheck || checking} onClick={inspect}>
              {checking ? t("检查中…", "Checking…") : t("调用 inspect-image", "Run inspect-image")}
            </button>
          </div>
          <p className="tiny">
            {t(
              "请按赛事要求填写检查参数。报告另存，原图和 DPI 保持不变。",
              "Enter the competition requirements. Reports are stored separately and the source remains unchanged.",
            )}
          </p>
          {inspected && result?.key === inspectionKey && <Json value={result.value} />}
        </section>
        <section className="creative-panel">
          <h2>{t("质量评审证据", "Review evidence")}</h2>
          <p className="muted">
            {t(
              "构图、材质、清晰度和工程真实性应结合实际评审记录核对。",
              "Review composition, materials, resolution and engineering evidence using the recorded assessments.",
            )}
          </p>
          <FileList
            files={detail.files.filter(
              (file) => /quality|review|preflight|delivery/i.test(file.name) && matches(file, search),
            )}
            onPreview={preview}
            onReveal={reveal}
          />
        </section>
      </>
    );
  if (tool !== "gallery") return null;
  return (
    <>
      <section className="creative-panel">
        <div className="section-heading">
          <h2>
            {t("渲染与展板图库", "Renders and boards")} <span>{visible.length}</span>
          </h2>
          <div className="button-group">
            <select
              aria-label={t("图像分类", "Image category")}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="all">{t("全部图像", "All images")}</option>
              <option value="render">{t("渲染目录", "Renders")}</option>
              <option value="board">{t("展板目录", "Boards")}</option>
            </select>
            <button
              disabled={selected.length !== 2}
              aria-pressed={compare && selected.length === 2}
              onClick={() => setCompare(!compare)}
            >
              <GitCompareArrows size={16} />
              {compare && selected.length === 2
                ? t("收起比较", "Close comparison")
                : t("对比两张图像", "Compare two")}
            </button>
            {!!selected.length && (
              <button
                onClick={() => {
                  setCompare(false);
                  setChosen([]);
                }}
              >
                {t("清空选择", "Clear")} ({selected.length})
              </button>
            )}
          </div>
        </div>
        {compare && selected.length === 2 && (
          <div className="compare-images">
            {selected.map((file) => (
              <ImageTile key={fileKey(file)} file={file} project={detail.id} onPreview={preview} />
            ))}
          </div>
        )}
        {visible.length ? (
          <div className="gallery creative-gallery">
            {visible.map((file) => {
              const key = fileKey(file);
              const checked = chosen.includes(key);
              return (
                <div key={key} className={checked ? "is-selected" : ""}>
                  <ImageTile file={file} project={detail.id} onPreview={preview} />
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && selected.length === 2}
                      aria-label={t("加入比较", "Compare") + " · " + file.name}
                      onChange={() => {
                        const other = selected.map(fileKey).filter((id) => id !== key);
                        setChosen(checked ? other : [...other, key]);
                        setCompare(false);
                      }}
                    />
                    {t("加入比较", "Compare")}
                  </label>
                </div>
              );
            })}
          </div>
        ) : (
          <Empty title={t("当前分类没有图像", "No matching images")}>
            {t(
              "可切换分类、清空搜索，或在展板中心查看参考。",
              "Change the category, clear the search, or browse board references.",
            )}
          </Empty>
        )}
        <p className="tiny">
          {t(
            "来源取自项目路径和 Launcher 记录。镜头与版本以原始文件为准。",
            "File locations and Launcher records determine the source.",
          )}
        </p>
      </section>
      <section className="creative-panel">
        <h2>{t("展板与最终文件", "Boards and deliverables")}</h2>
        <FileList
          files={detail.files.filter(
            (file) => [".pdf", ".pptx", ".zip"].includes(file.ext) && matches(file, search),
          )}
          onPreview={preview}
          onReveal={reveal}
        />
      </section>
    </>
  );
}

export function VisualWorkspace({
  detail,
  ...props
}: Omit<WorkspaceProps, "detail"> & { detail: Detail | null }) {
  const { language } = props;
  const [choice, setChoice] = useState<VisualTool>();
  const tool = choice ?? (detail ? "gallery" : "boards");
  const needsProject = tool === "gallery" || tool === "checks" || tool === "rules";
  const en = language === "en";
  return (
    <div className="creative-workspace">
      <ToolPicker
        tools={visualTools}
        active={tool}
        onChange={setChoice}
        label={en ? "Image tools" : "图像工具"}
        language={language}
      />
      {!detail && needsProject && (
        <Empty title={en ? "Choose a project" : "请先选择一个项目"}>
          {en
            ? "Boards, Image API and OCR are available without an active project."
            : "无需选择项目也可使用展板参考、生图设置和文字识别。"}
        </Empty>
      )}
      {detail && <VisualStudio key={detail.id} detail={detail} {...props} tool={tool} />}
      {detail && tool === "rules" && (
        <InheritedRules key={"rules:" + detail.id} project={detail.id} domain="visual" language={language} />
      )}
      <ToolPane visible={tool === "boards"}>
        <BoardCenter
          key={detail?.id || "no-project"}
          project={detail?.id}
          files={detail?.files ?? []}
          language={language}
        />
      </ToolPane>
      <ToolPane visible={tool === "generate"}>
        <ImageGeneration language={language} />
      </ToolPane>
      <ToolPane visible={tool === "ocr"}>
        <ImageTextRecognition language={language} />
      </ToolPane>
    </div>
  );
}

export function Experience({ search, language }: { search: string; language?: Language }) {
  return (
    <div className="creative-workspace experience-list">
      <ExperienceLibrary search={search} language={language} />
    </div>
  );
}
