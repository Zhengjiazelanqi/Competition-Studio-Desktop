import React, { useState, useRef, useEffect, lazy, Suspense } from "react";
import { ChevronRight, X, ExternalLink, Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";
import type { FileRecord } from "./contracts";
import { request as api } from "./request";
import { useModalFocus, size } from "./ui";
const DocumentCanvas = lazy(() => import("./pdf-preview"));
export function PdfPreview({ url }: { url: string }) {
  return (
    <Suspense fallback={<p role="status">正在载入 PDF 阅读器…</p>}>
      <DocumentCanvas url={url} />
    </Suspense>
  );
}
export function NewProject({
  en,
  error,
  busy,
  close,
  create,
}: {
  en: boolean;
  error: string;
  busy: boolean;
  close: () => void;
  create: (p: Record<string, string>) => void;
}) {
  useModalFocus();
  const [form, setForm] = useState<Record<string, string>>({
    mode: "competition",
    url: "",
    name: "",
    category: "",
    goal: "",
    target: "",
    deadline: "",
    deliverables: "",
    constraints: "",
    projectType: "industrial_product",
  });
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  return (
    <div
      className="modal-backdrop"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) close();
      }}
    >
      <div className="modal new-project" role="dialog" aria-modal="true" aria-labelledby="new-title">
        <div className="modal-heading">
          <div>
            <h2 id="new-title">{form.mode==="competition" ? (en ? "New competition workspace" : "新建竞赛工作区") : (en ? "New design project" : "新建设计项目")}</h2>
            <p>
              {form.mode==="continue" ? (en ? "Import source copies once the workspace opens." : "创建后导入模型、渲染图或展板副本，原文件保持不变。") :
              form.mode==="free" ? (en ? "Start from a design idea or brief." : "从一个设计想法开始，随时添加参考图或模型。") : en
                ? "Start with the competition URL and keep a record of each step."
                : "从比赛网址开始，保留每一步的真实证据。"}
            </p>
          </div>
          <button
            className="icon-button"
            aria-label={en ? "Close new workspace" : "关闭新建竞赛"}
            disabled={busy}
            onClick={close}
          >
            <X size={20} />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create({...form,url:form.mode==="competition"?form.url:""});
          }}
        >
          <div className="creative-mode" role="group" aria-label={en?"Project mode":"工作模式"}>
            {[["competition","竞赛模式","Competition"],["free","自由设计","Free design"],["continue","继续创作","Continue design"]].map(([mode,zh,english])=>
              <button type="button" key={mode} aria-pressed={form.mode===mode} onClick={()=>setForm({...form,mode})}>{en?english:zh}</button>)}
          </div>
          {form.mode==="competition" && <label>
            {en ? "Competition URL " : "比赛网址 "}
            <span className="required">{en ? "Required" : "必填"}</span>
            <input
              ref={first}
              type="url"
              required
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              placeholder="https://…"
            />
          </label>}
          <label>
            {en ? "Product type for relevant design references" : "产品类型（用于筛选适用经验）"}
            <select
              aria-label={en ? "Product type" : "产品经验类型"}
              value={form.projectType}
              onChange={(e) => setForm({ ...form, projectType: e.target.value })}
            >
              <option value="industrial_product">{en ? "Physical product" : "工业实体产品"}</option>
              <option value="child_product">{en ? "Product for children" : "儿童实体产品"}</option>
              <option value="digital_product">{en ? "Digital product" : "数字产品"}</option>
              <option value="service">{en ? "Service or system" : "服务与系统"}</option>
            </select>
          </label>
          <div className="form-grid">
            {[
              ["name", form.mode==="competition" ? (en ? "Competition name" : "比赛名称") : (en ? "Project name" : "项目名称")],
              ["category", en ? "Category" : "产品类别"],
              ["target", en ? "Target audience" : "目标用户"],
              ["deadline", en ? "Submission deadline" : "截止时间"],
            ].map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  value={form[k]}
                  required={k==="name" && form.mode!=="competition"}
                  onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                  placeholder={k==="name" && form.mode!=="competition" ? (en?"Required":"必填") : (en ? "Optional" : "可稍后补充")}
                />
              </label>
            ))}
          </div>
          {[
            ["goal", en ? "Design objective" : "设计目标"],
            ["deliverables", en ? "Deliverables" : "交付要求"],
            ["constraints", en ? "Constraints" : "项目约束"],
          ].map(([k, label]) => (
            <label key={k}>
              {label}
              <textarea rows={2} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            </label>
          ))}
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <p className="tiny">
              {en ? "Preparing a workspace does not start a model." : "准备工作区不会启动模型。"}
              <br />
              {en
                ? "The official rules, authorizations and budgets remain unchanged."
                : "表单内容不会变更官方规则、授权或预算。"}
            </p>
            <button type="button" disabled={busy} onClick={close}>
              {en ? "Cancel" : "取消"}
            </button>
            <button className="primary" disabled={busy} type="submit">
              {busy ? (en ? "Preparing…" : "正在准备…") : en ? "Prepare workspace" : "准备工作区"}
              <ChevronRight size={15} />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
export function Preview({
  en,
  file,
  project,
  close,
  exportText,
}: {
  en: boolean;
  file: FileRecord;
  project: string;
  close: () => void;
  exportText: (s: string) => void;
}) {
  useModalFocus();
  const [url, setUrl] = useState(""),
    [text, setText] = useState(""),
    [error, setError] = useState(""),
    [dimensions, setDimensions] = useState("");
  const [focused, setFocused] = useState(false),
    [actual, setActual] = useState(false);
  const heading = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    heading.current?.focus();
    let live = true;
    async function load() {
      try {
        if ([".png", ".jpg", ".jpeg", ".pdf"].includes(file.ext)) {
          const r = await api("asset", { project, path: file.path });
          if (live) setUrl(r);
        } else if ([".md", ".txt", ".json", ".jsonl", ".yaml", ".log", ".csv"].includes(file.ext)) {
          const r = await api("text", { project, path: file.path });
          if (live)
            setText(
              r.text +
                (r.truncated ? (en ? "\n[Preview truncated at 2 MB]" : "\n[文件超过 2 MB，预览已截断]") : ""),
            );
        } else if (live)
          setText(
            en
              ? "Use Show in folder to open this file with its native application."
              : "此格式保留为原生文件。请使用“在文件夹中显示”，然后选择对应软件打开；工作台不会自动修改模型或启动渲染。",
          );
      } catch (e) {
        if (live) setError(String(e));
      }
    }
    load();
    return () => {
      live = false;
    };
  }, [file.path, project]);
  return (
    <div
      className="modal-backdrop"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div
        className={"modal preview-modal" + (focused ? " focus-mode" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={en ? "File preview" : "文件预览"}
      >
        <div className="modal-heading">
          <div>
            <h2>{file.name}</h2>
            <p className="mono break">{file.path}</p>
          </div>
          <div className="preview-actions">
            {dimensions && (
              <button onClick={() => setActual(!actual)}>
                {actual ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
                {actual ? (en ? "Fit to window" : "适应窗口") : en ? "Actual size" : "原始尺寸"}
              </button>
            )}
            <button onClick={() => setFocused(!focused)}>
              {focused ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              {focused ? (en ? "Exit focus" : "退出专注") : en ? "Focus" : "专注查看"}
            </button>
            <button
              ref={heading}
              className="icon-button"
              aria-label={en ? "Close file preview" : "关闭文件预览"}
              onClick={close}
            >
              <X size={20} />
            </button>
          </div>
        </div>
        <div className="preview-body">
          {error ? (
            <p role="alert" className="warning-text">
              {error}
            </p>
          ) : file.ext === ".pdf" && url ? (
            <PdfPreview url={url} />
          ) : [".png", ".jpg", ".jpeg"].includes(file.ext) && url ? (
            <>
              <div className={actual ? "preview-image actual-size" : "preview-image"}>
                <img
                  src={url}
                  alt={file.name}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    setDimensions(el.naturalWidth + " × " + el.naturalHeight + " px");
                  }}
                  onError={() => setError(en ? "Unable to decode this image" : "文件无法作为图像解码")}
                />
              </div>
              <p>
                {dimensions} · {size(file.bytes)} · {en ? "Source · " : "来源："}
                {file.source}
              </p>
            </>
          ) : text ? (
            <pre className="document-text">{text}</pre>
          ) : (
            <p>{en ? "Loading file…" : "正在读取文件…"}</p>
          )}
        </div>
        <div className="modal-actions">
          <span className="tiny">{en ? "Read-only preview" : "只读预览 · 不更改源文件"}</span>
          {text && (
            <button onClick={() => exportText(text)}>{en ? "Export preview text" : "导出预览文本"}</button>
          )}
          <button onClick={() => api("reveal", { project, path: file.path }).catch((e) => setError(String(e)))}>
            <ExternalLink size={14} />
            {en ? "Show in folder" : "在文件夹中显示"}
          </button>
        </div>
      </div>
    </div>
  );
}
