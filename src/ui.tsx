import React, { useState, useEffect } from "react";
import { Folder, AlertTriangle, Check, FileText, ExternalLink, Activity } from "lucide-react";
import { jobDisplayStatus, type Detail, type Job, type FileRecord } from "./contracts";
import { requestIssues, subscribeRequestIssues, type RequestIssue } from "./request";
import { AgentMessage } from "./agent-message";

export const LABELS: Record<string, string> = {
  prepared: "工作区已准备",
  invocation_started: "执行中",
  needs_user: "等待用户",
  blocked: "受阻",
  progress: "阶段执行结束",
  completed: "已完成",
  invocation_blocked: "执行受阻",
  UNKNOWN: "状态未知",
  supervision_lost: "Agent 进程仍在运行 · 监督已断开",
  starting: "正在启动",
  running: "执行中",
  paused: "已暂停",
  control_error: "暂停控制异常",
  finished: "进程已退出",
  failed: "进程失败",
  reconciled: "正式结果已核对 · 退出码未知",
  interrupted: "中断已核对 · 退出码未知",
  pending: "待审批",
  approved: "已批准",
  rejected: "已拒绝",
  consumed: "已消耗",
  brief_intake: "竞赛规则整理",
  research: "研究",
  concepts: "概念设计",
  concept_approval: "概念审批",
  parametric_modeling: "参数化建模",
  detail_design: "细节设计",
  shape_validation: "形态验证",
  cmf_presentation: "CMF 表现",
  jury_review: "评审",
  iteration: "迭代",
  presentation: "展板",
  final_approval: "最终审批",
};
export const stamp = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("zh-CN", { hour12: false }) : "未记录";
export const short = (s: string) => s.replaceAll("\\", "/").split("/").pop() || s;
export const size = (n: number) =>
  n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : (n / 1024).toFixed(1) + " KB";
export function Status({ value, label }: { value: string; label?: string }) {
  const en = React.useContext(EnglishContext);
  const tone = ["completed", "passed", "finished", "approved", "verified"].includes(value)
    ? "good"
    : /blocked|failed|UNKNOWN|error/.test(value)
      ? "bad"
      : /needs_user|pending|starting|prepared/.test(value)
        ? "warn"
        : "neutral";
  return (
    <span className={"status " + tone}>
      <i />
      {label || (en ? value.replaceAll("_", " ") : LABELS[value] || value)}
    </span>
  );
}
export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <Folder size={32} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function Json({ value }: { value: unknown }) {
  return <pre className="json">{JSON.stringify(value, null, 2)}</pre>;
}
export const EnglishContext = React.createContext(false);
export function ConnectionAlerts() {
  const en = React.useContext(EnglishContext);
  const [issues, setIssues] = useState<RequestIssue[]>(requestIssues);
  useEffect(() => {
    const unsubscribe = subscribeRequestIssues(() => setIssues(requestIssues()));
    setIssues(requestIssues());
    return unsubscribe;
  }, []);
  return issues.length ? (
    <section
      className="connection-alert alert error"
      role="alert"
      aria-label={en ? "Workspace connection errors" : "工作台连接异常"}
    >
      <AlertTriangle size={18} />
      <div>
        <strong>{en ? "Workspace request failed" : "工作台请求异常"}</strong>
        {issues.map((issue) => (
          <div key={issue.key}>
            <p>{issue.message}</p>
            <small>
              {en ? "Source · " : "来源："}
              {issue.operation} {en ? "· Detected " : "· 检测时间："}
              {stamp(issue.observedAt)}
            </small>
          </div>
        ))}
        <p className="tiny">
          {en
            ? "This notice clears after a successful request. Check the process and official records for the current task state."
            : "同一请求成功后此提示自动清除；任务是否仍在执行以真实进程和官方记录为准。"}
        </p>
      </div>
    </section>
  ) : null;
}
export function useModalFocus() {
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const modal = document.querySelector('[role="dialog"]');
      const targets = Array.from(
        modal?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]',
        ) || [],
      ).filter((el) => el.offsetParent !== null);
      const first = targets[0],
        last = targets[targets.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
}
export function FileList({
  files,
  onPreview,
  onReveal,
}: {
  files: FileRecord[];
  onPreview: (f: FileRecord) => void;
  onReveal: (f: FileRecord) => void;
}) {
  const en = React.useContext(EnglishContext);
  return files.length ? (
    <div className="file-list">
      {files.map((f) => (
        <div className="file-row" key={f.path}>
          <FileText size={17} />
          <button className="file-name" onClick={() => onPreview(f)} title={f.path}>
            <strong>{f.name}</strong>
            <small>
              {f.source} · {size(f.bytes)} · {stamp(f.modified)}
            </small>
          </button>
          <button
            className="icon-button"
            title={en ? "Show in folder" : "在文件夹中显示"}
            onClick={() => onReveal(f)}
          >
            <ExternalLink size={15} />
          </button>
        </div>
      ))}
    </div>
  ) : (
    <Empty title={en ? "No files in this view" : "尚无相关文件"} />
  );
}

export function filterTab(files: FileRecord[], tab: string, search: string) {
  const patterns: Record<string, RegExp> = {
    "Competition Brief": /brief|source-index|intake|project.yaml|赛事资料|项目入口|项目复盘/i,
    Requirements: /requirement|submission.spec|参赛|邀请函|竞赛要求/i,
    Concepts: /concept|概念方案|概念设计|交互展示/i,
    Engineering: /cad|development|engineering|\.3dm|\.gh|qa|工程样机|建模|打印|\.step|\.stl|\.3mf/i,
    Rendering: /render|\.bip|\.ksp|\.png|\.jpg|渲染|KeyShot/i,
    Presentation: /presentation|\.pdf|\.pptx|展板|宣传片|介绍视频|\.mp4/i,
    Deliverables: /submission|delivery|final|\.zip|交付|投稿|参赛文件/i,
  };
  return files.filter(
    (f) =>
      (!f.frame || !!search) && (patterns[tab]?.test(f.path + " " + (f.phase || "")) ?? true) &&
      (f.name + " " + f.path).toLowerCase().includes(search.toLowerCase()),
  );
}
export function Blockers({ detail }: { detail: Detail }) {
  const en = React.useContext(EnglishContext);
  const latestTurn = detail.conversation?.at(-1);
  const questions = latestTurn?.questions || [];
  const latest = detail.official?.value?.latest;
  const explanation = latestTurn?.response || latest?.message;
  return detail.blockers.length ? (
    <div className="blockers">
      <AlertTriangle size={17} />
      <div>
        <strong>{en ? "Execution restrictions" : "执行保护"}</strong>
        {detail.blockers.map((b) => (
          <p key={b}>{b}</p>
        ))}
      </div>
    </div>
  ) : latest?.status === "blocked" || latest?.status === "needs_user" ? (
    <div className="blockers">
      <AlertTriangle size={17} />
      <div>
        <strong>
          {questions.length
            ? en
              ? "Questions from the Agent"
              : "Agent 提出了待答问题"
            : en
              ? "Pending stage requirements"
              : "官方阶段仍有待处理事项"}
        </strong>
        <p>
          {questions.length
            ? en
              ? `Answer the ${questions.length} pending question(s) in Agent Center.`
              : `本轮有 ${questions.length} 项问题，可在任务与审批的“待答问题”中填写回答。`
            : latestTurn?.response
              ? en
                ? "This stage is blocked. The Agent has no questions. Check the requirements before resuming."
                : "当前无需你回答。本轮 Agent 未提出问题，流程仍受阶段限制；重复发送“继续”可能仍停在同一关卡。"
              : en
                ? "No recorded questions. Check the latest run."
                : "当前尚无正式待答问题，请查看最新执行记录。"}
        </p>
        {typeof explanation === "string" && explanation.trim() && (
          <details className="stage-explanation">
            <summary>{en ? "Read the Agent response" : "查看本轮 Agent 说明"}</summary>
            <AgentMessage language={en ? "en" : "zh-CN"} text={explanation} />
          </details>
        )}
      </div>
    </div>
  ) : !detail.canStart || !detail.official?.ok ? (
    <p className="muted">
      {en ? "Not available for launch. Check project status." : "当前不可启动，请核对项目状态。"}
    </p>
  ) : (
    <div className="inline-ok">
      <Check size={16} />
      {en
        ? "Official state checked. Ready for the desktop preflight."
        : "官方状态已读取，满足当前桌面启动前置检查。"}
    </div>
  );
}
export function Timeline({ history }: { history: any[] }) {
  const en = React.useContext(EnglishContext);
  return history.length ? (
    <div className="timeline">
      {history.map((e, i) => (
        <div className="timeline-event" key={e.revision || i}>
          <i />
          <div>
            <div className="section-heading">
              <strong>{e.event}</strong>
              <span className="time">{stamp(e.time)}</span>
            </div>
            {e.status && <Status value={e.status} />}
            <p>{e.message || (en ? "Run recorded." : "运行记录已保留。")}</p>
            {e.directory && <small className="path break">Invocation · {short(e.directory)}</small>}
            {e.execution_may_have_partial_effects && (
              <p className="warning-text">
                {en
                  ? "Some operations may have taken effect. Automatic replay is disabled."
                  : "可能存在部分副作用；不允许自动重放。"}
              </p>
            )}
          </div>
        </div>
      ))}
    </div>
  ) : (
    <Empty title={en ? "No run history" : "没有 run 历史记录"} />
  );
}
export function JobList({ jobs }: { jobs: Job[] }) {
  const en = React.useContext(EnglishContext);
  return (
    <div className="job-list">
      {jobs.map((j) => (
        <div key={j.id}>
          <Activity size={17} />
          <div>
            <strong>
              {j.action} <span className="mono">{j.id.slice(0, 10)}</span>
            </strong>
            <small>
              PID {j.pid ?? (en ? "Unknown" : "待确认")} · {stamp(j.startedAt)}
              {en ? " · Exit code" : " · 退出码"} {j.exitCode ?? (en ? "Not recorded" : "未记录")}
            </small>
            <small>
              {en ? "Requested model · " : "请求模型："}
              {j.model || (en ? "Codex default" : "跟随 Codex 默认")}
              {en ? " · Reasoning effort · " : " · 推理强度："}
              {j.reasoningEffort || (en ? "Codex default" : "跟随 Codex 默认")}
            </small>
          </div>
          <Status value={jobDisplayStatus(j)} />
        </div>
      ))}
    </div>
  );
}
export type Act = (fn: () => Promise<any>, success?: string) => Promise<any>;
