import React, { useEffect, useState } from "react";
import { ChevronRight, Image as ImageIcon, PanelRightClose, ShieldCheck } from "lucide-react";
import { type Detail, type FileRecord, type Project, type Job, jobDisplayStatus } from "./contracts";
import { request } from "./request";
import { stamp, Status } from "./ui";
import { ActionState, StageRail } from "./dashboard";
import type { NextAction } from "./project-actions";

function Cover({
  file,
  project,
  preview,
}: {
  file: FileRecord;
  project: string;
  preview: (file: FileRecord) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    request("asset", { project, path: file.path })
      .then((r) => {
        if (live) setUrl(r);
      })
      .catch(() => {
        if (live) setUrl("");
      });
    return () => {
      live = false;
    };
  }, [project, file.path]);
  if (!url) return <p className="tiny">{url === null ? "正在读取预览…" : "预览无法读取"}</p>;
  return (
    <button className="project-cover" onClick={() => preview(file)}>
      <img src={url} alt={file.name} onError={() => setUrl("")} />
      <span>
        <ImageIcon size={14} />
        <span>{file.name}</span>
      </span>
    </button>
  );
}

export function Inspector({
  project,
  detail,
  action,
  jobs,
  open,
  close,
  review,
  preview,
  en,
  filesLoading,
}: {
  project?: Project;
  detail: Detail | null;
  action: NextAction;
  jobs: Job[];
  open: () => void;
  close: () => void;
  review: () => void;
  preview: (f: FileRecord) => void;
  en: boolean;
  filesLoading: boolean;
}) {
  const approvalData = detail?.state?.approvals;
  const pending = approvalData
    ? (Object.values(approvalData).filter((a: any) => a.status === "pending") as { id: string; kind: string }[])
    : null;
  const latest = jobs.find((job) => job.run === project?.id);
  const image = detail?.files
    .filter((f) => [".png", ".jpg", ".jpeg"].includes(f.ext))
    .sort((a, b) => b.modified.localeCompare(a.modified))[0];
  const unknown = en ? "Unknown" : "未知";
  return (
    <aside className="inspector" aria-label={en ? "Project details" : "项目详情"}>
      <div className="inspector-title">
        <h2>{en ? "Project details" : "项目详情"}</h2>
        <button className="icon-button" title={en ? "Collapse details" : "收起项目详情"} onClick={close}>
          <PanelRightClose size={16} />
        </button>
      </div>
      {!project ? (
        <p className="muted">{en ? "Select a project to view details." : "选择项目后查看详情。"}</p>
      ) : (
        <>
          <div className="inspector-section">
            <ActionState project={project} action={action} en={en} />
            <button className="inspect-project" onClick={open} title={project.id}>
              <span>{project.name}</span>
              <ChevronRight size={16} />
            </button>
            <StageRail stage={detail?.state?.current_stage || project.stage} en={en} />
          </div>
          {image && (
            <div className="inspector-section">
              <label>{en ? "Latest image" : "近期作品"}</label>
              <Cover
                key={JSON.stringify([project.id, image.path, image.modified])}
                project={project.id}
                file={image}
                preview={preview}
              />
            </div>
          )}
          {!image && filesLoading && <p className="tiny">{en ? "Looking for images…" : "正在查找作品…"}</p>}
          <div className="inspector-section">
            <label>{en ? "Latest run" : "最近执行"}</label>
            {latest ? (
              <>
                <Status value={jobDisplayStatus(latest)} />
                <p className="mono break">
                  {latest.model || (en ? "Codex default" : "跟随 Codex")} · {latest.reasoningEffort || "—"}
                </p>
                <small>{stamp(latest.startedAt)}</small>
              </>
            ) : (
              <p>{en ? "No desktop run on record" : "暂无桌面执行记录"}</p>
            )}
          </div>
          <div className="inspector-section">
            <label>
              {en ? "Pending approvals" : "待处理审批"} <b>{pending?.length ?? "—"}</b>
            </label>
            {pending?.length ? (
              pending.map((a) => (
                <button key={a.id} className="approval-mini" onClick={review}>
                  <ShieldCheck size={16} />
                  <span>
                    {a.kind}
                    <small>{a.id}</small>
                  </span>
                  <ChevronRight size={14} />
                </button>
              ))
            ) : (
              <p>
                {pending
                  ? en
                    ? "No pending approvals"
                    : "暂无待处理审批"
                  : en
                    ? "Awaiting official record"
                    : "尚未确认审批状态"}
              </p>
            )}
          </div>
          <div className="inspector-section">
            <label>{en ? "Execution budget" : "执行预算"}</label>
            <dl>
              <dt>{en ? "Invocations" : "执行次数"}</dt>
              <dd>
                {detail?.invocationUsed ?? unknown} / {detail?.invocationLimit ?? unknown}
              </dd>
              <dt>{en ? "Preview limit" : "预览上限"}</dt>
              <dd>{detail?.previewLimit ?? unknown}</dd>
              <dt>{en ? "Previews used" : "预览实际消耗"}</dt>
              <dd>{detail?.previewUsed ?? unknown}</dd>
            </dl>
          </div>
          {!!detail?.history?.length && (
            <div className="inspector-section">
              <label>{en ? "Recent events" : "最近操作"}</label>
              {detail.history.slice(0, 3).map((evt, index) => (
                <div key={index} className="mini-event">
                  <i />
                  <div className="break">
                    {evt.event}
                    <small>{stamp(evt.time)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
          <details className="inspector-section">
            <summary className="tiny">{en ? "Project location" : "项目位置"}</summary>
            <p className="mono break">{project.id}</p>
          </details>
        </>
      )}
    </aside>
  );
}
