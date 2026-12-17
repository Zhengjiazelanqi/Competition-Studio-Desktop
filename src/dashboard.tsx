import React, { useState } from "react";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  CalendarClock,
  ChevronRight,
  ClipboardCheck,
  FileSearch,
  FolderOpen,
  Inbox,
  Layers3,
  Pause,
  PenLine,
  ShieldAlert,
  Trash2,
  ArrowDownWideNarrow,
  Clock3,
} from "lucide-react";
import type { Project, Snapshot, Job } from "./contracts";
import type { Language } from "./language";
import { Empty, LABELS, JobList, stamp } from "./ui";
import { ProjectDeadline } from "./project-deadline";
import { projectQueue, stageNumber, type NextAction, type Filter, type SortOrder } from "./project-actions";
import "./dashboard.css";

export const actions = {
  review: ["等待决定", "处理待办", "Needs review", "Review", ClipboardCheck],
  monitor: ["执行中", "实时执行", "Running", "Monitor", Activity],
  paused: ["已暂停", "查看暂停任务", "Paused", "Resume options", Pause],
  blocked: ["受阻", "查看原因", "Blocked", "Inspect", ShieldAlert],
  verify: ["待核对", "核对记录", "Unverified", "Verify", FileSearch],
  draft: ["可启动", "起草下一步", "Ready", "Draft next step", PenLine],
  results: ["已完成", "查看成果", "Completed", "Deliverables", CheckCircle2],
  view: ["只读", "查看项目", "Read only", "View project", FolderOpen],
  checking: ["核验中", "查看项目", "Checking", "View project", Clock3],
} as const;
const metrics = [
  ["review", "待我处理", "Review", Inbox],
  ["running", "执行与暂停", "Active & paused", Activity],
  ["soon", "七日内截止", "Due in 7 days", CalendarClock],
  ["blocked", "受阻与待核对", "Blocked & unverified", ShieldAlert],
] as const;
export function StageRail({ stage, en }: { stage?: string | null; en: boolean }) {
  const pos = stageNumber(stage);
  return (
    <div className="stage-rail" title={stage || undefined}>
      <span>
        {stage ? (en ? stage.replaceAll("_", " ") : LABELS[stage] || stage) : en ? "Unconfirmed" : "阶段待确认"}
      </span>
      <span className="stage-marks" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <i className={pos === i ? "current" : ""} key={i} />
        ))}
      </span>
    </div>
  );
}
export function ActionState({ action, project, en }: { action: NextAction; project: Project; en: boolean }) {
  const entry = actions[action],
    Icon = entry[4];
  return (
    <span
      className={"queue-state is-" + action}
      title={project.statusReason || project.summary?.reason || project.error || project.status}
    >
      <Icon size={14} />
      {!en && project.statusLabel && ["blocked", "verify"].includes(action)
        ? project.statusLabel
        : action === "draft" && project.status !== "prepared"
          ? en
            ? "Resumable"
            : "可继续"
          : entry[en ? 2 : 0]}
    </span>
  );
}
export type ProjectTableProps = {
  snapshot: Snapshot;
  language: Language;
  search: string;
  selected: string;
  checking: boolean;
  busy: boolean;
  receipts: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onOpen: (p: Project) => void;
  onDelete: (p: Project) => void;
  onRefresh: () => Promise<unknown>;
  onAction: (p: Project, action: NextAction) => void;
};
export function ProjectQueue({
  snapshot,
  language,
  search,
  selected,
  checking,
  busy,
  receipts,
  onSelect,
  onOpen,
  onDelete,
  onRefresh,
  onAction,
  directory = false,
}: ProjectTableProps & { directory?: boolean }) {
  const en = language === "en";
  const [filter, setFilter] = useState<Filter>("all");
  const [order, setOrder] = useState<SortOrder>(directory ? "updated" : "priority");
  const rows = projectQueue(snapshot.projects, snapshot.jobs, search, order, receipts);
  const shown = rows.filter((r) => r.tags.includes(filter));
  const count = rows.filter((r) => r.action === "checking").length;
  const toggle = (f: Filter) => setFilter((x) => (x === f ? "all" : f));
  return (
    <div className="queue">
      {!directory && (
        <div className="queue-metrics" role="group" aria-label={en ? "Filter projects" : "筛选项目"}>
          {metrics.map(([key, zh, eng, Icon]) => (
            <button key={key} data-filter={key} aria-pressed={filter === key} onClick={() => toggle(key)}>
              <span className="metric-label">
                <Icon size={17} />
                {en ? eng : zh}
              </span>
              <strong>{rows.filter((r) => r.tags.includes(key)).length}</strong>
            </button>
          ))}
        </div>
      )}
      <section className="queue-section">
        <div className="section-heading queue-heading">
          <h2>
            {directory ? (en ? "All projects" : "全部项目") : en ? "Project queue" : "项目队列"}
            <span>
              {shown.length} / {snapshot.projects.length}
            </span>
          </h2>
          {!directory && filter !== "all" && (
            <button className="link" onClick={() => setFilter("all")}>
              {en ? "Show all" : "显示全部"}
            </button>
          )}
          <span className="queue-verification" role="status">
            {count
              ? en
                ? count + " pending checks"
                : count + " 项待核验"
              : checking
                ? en
                  ? "Checking…"
                  : "正在核验…"
                : ""}
          </span>
          <label className="queue-order">
            <ArrowDownWideNarrow size={15} />
            <select
              aria-label={en ? "Sort projects" : "项目排序"}
              value={order}
              onChange={(e) => setOrder(e.target.value as SortOrder)}
            >
              <option value="priority">{en ? "Priority" : "优先处理"}</option>
              <option value="deadline">{en ? "Deadline" : "截止日期"}</option>
              <option value="updated">{en ? "Last update" : "最近更新"}</option>
              <option value="name">{en ? "Name" : "项目名称"}</option>
            </select>
          </label>
        </div>
        {shown.length ? (
          <div className="table-wrap">
            <table className={"project-rows" + (directory ? " directory" : "")}>
              <thead>
                <tr>
                  <th>{en ? "Competition / workspace" : "比赛名称 / 工作区"}</th>
                  <th>{en ? "Stage" : "当前阶段"}</th>
                  <th>{en ? "Status" : "任务状态"}</th>
                  <th>{en ? "Deadline" : "截止日期"}</th>
                  <th>{directory ? (en ? "Updated" : "更新时间") : en ? "Next step" : "下一步"}</th>
                  <th aria-label={en ? "Manage" : "管理"} />
                </tr>
              </thead>
              <tbody>
                {shown.map(({ project: p, action, remaining }) => {
                  const current = selected === p.id;
                  const activate = () => (directory ? onOpen(p) : onSelect(p.id));
                  const label = actions[action][en ? 3 : 1];
                  return (
                    <tr
                      key={p.id}
                      tabIndex={0}
                      onClick={activate}
                      aria-selected={current}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && e.key === "Enter") activate();
                      }}
                    >
                      <td>
                        <div className="queue-identity">
                          <button
                            className="project-name"
                            title={p.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpen(p);
                            }}
                          >
                            <span>{p.name}</span>
                            <ChevronRight size={13} />
                          </button>
                          <small>
                            {p.kind === "run" ? "Agent" : "Launcher"}
                            <i /> <span title={p.id}>{p.id.split(/[\\/]/).pop()}</span>
                          </small>
                        </div>
                      </td>
                      <td>
                        <StageRail stage={p.stage} en={en} />
                      </td>
                      <td>
                        <ActionState action={action} project={p} en={en} />
                      </td>
                      <td className={remaining != null && remaining >= 0 && remaining <= 7 ? "is-due" : ""}>
                        <ProjectDeadline project={p} onRefresh={onRefresh} english={en} compact />
                      </td>
                      <td>
                        {directory ? (
                          <time title={stamp(p.updatedAt)}>
                            {p.updatedAt ? stamp(p.updatedAt).split(" ")[0] : "—"}
                          </time>
                        ) : (
                          <button
                            className="next-action"
                            title={p.summary?.reason}
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              onAction(p, action);
                            }}
                          >
                            {label}
                            <ArrowRight size={13} />
                          </button>
                        )}
                      </td>
                      <td>
                        <button
                          className="icon-button remove-project"
                          aria-label={(en ? "Delete project: " : "删除项目：") + p.name}
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDelete(p);
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={
              snapshot.projects.length
                ? en
                  ? "No matching projects"
                  : "没有匹配的项目"
                : en
                  ? "Create your first workspace"
                  : "创建第一个竞赛工作区"
            }
          >
            {snapshot.projects.length
              ? en
                ? "Change the search or filter."
                : "更改搜索内容或筛选条件。"
              : en
                ? "Start with the competition URL or import an existing workspace."
                : "用比赛网址新建竞赛，或在竞赛项目中导入已有工作区。"}
          </Empty>
        )}
      </section>
    </div>
  );
}
export function RecentJobs({ jobs, en, open }: { jobs: Job[]; en: boolean; open: (id: string) => void }) {
  if (!jobs.length) return null;
  return (
    <section className="recent-jobs">
      <div className="section-heading">
        <h2>{en ? "Latest runs" : "最近执行"}</h2>
        <Layers3 size={16} />
      </div>
      {jobs.slice(0, 4).map((job) => (
        <details key={job.id}>
          <summary>
            <span>{job.run.split(/[\\/]/).pop()}</span>
            <time>{stamp(job.startedAt)}</time>
            <span>{en ? job.status : LABELS[job.status] || job.status}</span>
          </summary>
          <JobList jobs={[job]} />
          <button className="link" onClick={() => open(job.run)}>
            {en ? "View task" : "查看任务"}
            <ChevronRight size={14} />
          </button>
        </details>
      ))}
    </section>
  );
}
