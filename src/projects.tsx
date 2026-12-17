import React, { lazy, useState } from "react";
import {
  FolderOpen,
  RefreshCw,
  ChevronRight,
  AlertTriangle,
  List,
  ArrowUpDown,
  FolderInput,
} from "lucide-react";
import type { Detail, FileRecord, Project } from "./contracts";
import { ProjectDeadline } from "./project-deadline";
import { ProjectArchive } from "./project-archive";
import { ProjectQueue, type ProjectTableProps } from "./dashboard";
import { AgentMessage } from "./agent-message";
import { CompetitionProgress } from "./competition-progress";
import { Blockers, Empty, FileList, Status, Timeline, filterTab, LABELS, stamp } from "./ui";
import { uiText } from "./language";
const ExecutionActivity = lazy(() =>
  import("./task-workspace").then((m) => ({ default: m.ExecutionActivity })),
);
export const TABS = [
  "Overview",
  "Current Progress",
  "Competition Brief",
  "Requirements",
  "Concepts",
  "Engineering",
  "Rendering",
  "Presentation",
  "Deliverables",
  "History",
];

const englishStages: Record<string, string> = {
  brief_intake: "Competition rules",
  research: "Research",
  concepts: "Concept design",
  concept_approval: "Concept approval",
  detail_design: "Detailed design",
  jury_review: "Jury review",
  iteration: "Iteration",
  parametric_modeling: "Parametric modeling",
  shape_validation: "Shape validation",
  cmf_presentation: "Color, materials and finish",
  presentation: "Presentation boards",
  final_approval: "Final approval",
};
function ProjectStatus({ value, en }: { value: string; en: boolean }) {
  const labels: Record<string, string> = {
    needs_user: "Waiting for your input",
    UNKNOWN: "Unknown",
    running_or_unknown: "Running or unverified",
  };
  return (
    <Status
      value={value}
      label={
        en
          ? labels[value] || value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase())
          : undefined
      }
    />
  );
}
type ProgressProps = {
  project: Project;
  detail: Detail | null;
  error: string;
  loading: boolean;
  onRefresh: () => Promise<unknown>;
  onOpenTasks: () => void;
  en: boolean;
};
function CurrentProgress({ project, detail, error, loading, onRefresh, onOpenTasks, en }: ProgressProps) {
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  React.useEffect(() => {
    if (detail) setCheckedAt(new Date().toISOString());
  }, [detail]);
  const latest = detail?.conversation.at(-1);
  const stage = detail?.state?.current_stage;
  const workflow = detail?.state?.workflow_status;
  const approvals = Object.values(detail?.state?.approvals || {}).filter(
    (item: any) => item.status === "pending",
  );
  return (
    <div className="current-progress">
      <section aria-label={en ? "Competition progress overview" : "当前进度概览"}>
        <div className="section-heading">
          <h2>{en ? "Competition progress" : "参赛进度"}</h2>
          <button disabled={loading} onClick={() => void onRefresh().catch(() => {})}>
            <RefreshCw size={15} />
            {loading ? (en ? "Loading…" : "正在读取…") : en ? "Refresh progress" : "刷新进度"}
          </button>
        </div>
        <h3>{project.name}</h3>
        <p className="path break">{project.id}</p>
        <p className="tiny">
          {en
            ? "Stage records, pending actions and live activity are checked separately. A process may exit before the project is complete."
            : "阶段、待办与实时执行分别核验。进程退出不代表项目完成。"}
        </p>
        {error && (
          <div className="alert error" role="alert">
            <AlertTriangle size={17} />
            <div>
              <strong>{en ? "Could not load progress" : "进度概览读取失败"}</strong>
              <p>{error}</p>
              <p>
                {en
                  ? "These are the last available records. Refresh to verify the current stage and pending actions."
                  : "以下为上次读取的记录，当前阶段与待办未验证；可点击“刷新进度”重试。"}
              </p>
            </div>
          </div>
        )}
        {!detail ? (
          <Empty
            title={
              loading
                ? en
                  ? "Loading progress…"
                  : "正在读取当前进度…"
                : en
                  ? "No progress records yet"
                  : "尚无可显示的进度记录"
            }
          />
        ) : (
          <>
            <CompetitionProgress
              state={detail.state}
              stale={!!error}
              en={en}
              stageLabels={en ? englishStages : LABELS}
            />
            <dl className="progress-facts">
              <div>
                <dt>{en ? "Current stage" : "当前阶段"}</dt>
                <dd>
                  {stage
                    ? (en ? englishStages : LABELS)[stage] || stage
                    : en
                      ? "Stage unverified"
                      : "阶段尚未确认"}
                </dd>
              </div>
              <div>
                <dt>{en ? "Workflow status" : "流程状态"}</dt>
                <dd>
                  {error ? (
                    en ? (
                      "Current status unverified"
                    ) : (
                      "当前状态未验证"
                    )
                  ) : workflow ? (
                    <ProjectStatus en={en} value={workflow} />
                  ) : en ? (
                    "Unknown workflow status"
                  ) : (
                    "流程状态未知"
                  )}
                </dd>
              </div>
              <div>
                <dt>{en ? "Latest run" : "最近一次执行记录"}</dt>
                <dd>
                  {latest ? (
                    <ProjectStatus en={en} value={latest.status || "UNKNOWN"} />
                  ) : en ? (
                    "No runs recorded"
                  ) : (
                    "尚无执行记录"
                  )}
                </dd>
              </div>
              <div>
                <dt>{en ? "Pending actions" : "待处理事项"}</dt>
                <dd>
                  {en ? (
                    <>
                      Open questions · {latest?.questions.length || 0} ·{" "}
                      {detail.state?.approvals
                        ? `Approvals pending · ${approvals.length}`
                        : "Approvals unverified"}
                    </>
                  ) : (
                    <>
                      {latest?.questions.length || 0} 个待答问题 ·{" "}
                      {detail.state?.approvals ? `${approvals.length} 项待审批` : "审批状态未确认"}
                    </>
                  )}
                </dd>
              </div>
            </dl>
            {!!detail.blockers.length && (
              <div className="blockers">
                <AlertTriangle size={17} />
                <div>
                  <strong>{en ? "Current restrictions" : "当前限制"}</strong>
                  {detail.blockers.map((text, index) => (
                    <p key={index}>{text}</p>
                  ))}
                </div>
              </div>
            )}
            {!!latest?.questions.length && (
              <div className="progress-questions">
                <h3>{en ? "Open questions" : "待答问题"}</h3>
                <ol>
                  {latest.questions.map((question, index) => (
                    <li key={index}>{question}</li>
                  ))}
                </ol>
              </div>
            )}
            {latest?.response && (
              <details className="stage-explanation">
                <summary>{en ? "View latest run details" : "查看最近一次执行说明"}</summary>
                <AgentMessage language={en ? "en" : "zh-CN"} text={latest.response} />
              </details>
            )}
            <div className="progress-summary-footer">
              <span className="tiny">
                {en ? "Last checked · " : "概览最近读取："}
                {stamp(checkedAt)}
                {error ? (en ? " · Out of date" : " · 已过期") : ""}
              </span>
              <button onClick={onOpenTasks}>
                {en ? "View task and actions" : "查看任务与处理待办"}
                <ChevronRight size={15} />
              </button>
            </div>
          </>
        )}
      </section>
      <ExecutionActivity language={en ? "en" : "zh-CN"} key={project.id} project={project.id} showEmpty />
    </div>
  );
}

type Props = ProjectTableProps & {
  project?: Project;
  detail: Detail | null;
  error: string;
  loading: boolean;
  filesLoading: boolean;
  tab: string;
  setTab: (tab: string) => void;
  directory: boolean;
  showDirectory: (list: boolean) => void;
  onImport: () => void;
  onRoot: () => void;
  onHistoryView: () => void;
  onDone: () => Promise<void>;
  onOpenTasks: () => void;
  onPreview: (f: FileRecord) => void;
  onReveal: (f: FileRecord) => void;
  refreshDetail: () => Promise<unknown>;
};
export function Projects(props: Props) {
  const { project, detail, tab, setTab, language, onPreview, onReveal, error, loading, filesLoading } = props;
  const en = language === "en",
    t = (key: string) => uiText(key, language);
  const [recent, setRecent] = useState(true);
  if (props.directory || !project)
    return (
      <>
        <div className="action-line">
          {project ? (
            <button className="link" onClick={() => props.showDirectory(false)}>
              {en ? "Back to selected project" : "返回当前项目"}
              <ChevronRight size={14} />
            </button>
          ) : (
            <span />
          )}
          <button disabled={props.busy} onClick={props.onImport}>
            <FolderInput size={16} />
            {en ? "Import project" : "导入已有项目"}
          </button>
        </div>
        <ProjectQueue {...props} directory />
      </>
    );
  const files = filterTab(detail?.files || [], tab, props.search).sort((a, b) =>
    recent ? b.modified.localeCompare(a.modified) : a.name.localeCompare(b.name, "zh-CN", { numeric: true }),
  );
  const loadingFiles = filesLoading || loading;
  const stage = detail?.state?.current_stage;
  return (
    <section className="project-detail">
      <div className="project-head">
        <div className="section-heading">
          <button className="link" onClick={() => props.showDirectory(true)}>
            <List size={16} />
            {en ? "Project directory" : "项目目录"}
          </button>
          {detail?.retrospective && (
            <button className="link" onClick={props.onHistoryView}>
              {en ? "Creation history" : "创作历程"}
            </button>
          )}
          <button className="link" onClick={props.onRoot}>
            <FolderOpen size={15} />
            {t("打开项目文件夹")}
          </button>
        </div>
        <h2 className="break" title={project.id}>
          {project.name}
        </h2>
        <ProjectDeadline key={project.id} project={project} english={en} onRefresh={props.onRefresh} />
      </div>
      <div className="tabs project-tabs" role="group" aria-label={en ? "Project views" : "项目页签"}>
        {TABS.map((key) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            aria-pressed={tab === key}
            className={tab === key ? "active" : ""}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {tab === "Current Progress" ? (
        <CurrentProgress
          key={project.id}
          en={en}
          project={project}
          detail={detail}
          error={error}
          loading={loading}
          onRefresh={props.refreshDetail}
          onOpenTasks={props.onOpenTasks}
        />
      ) : !detail ? (
        <Empty
          title={
            loading
              ? en
                ? "Checking project…"
                : "正在核验项目…"
              : en
                ? "Waiting for project records"
                : "等待项目记录"
          }
        />
      ) : tab === "Overview" ? (
        <>
          <Blockers detail={detail} />
          <div className="facts">
            <div>
              <span>{t("Current stage")}</span>
              <strong>{stage ? (en ? englishStages : LABELS)[stage] || stage : "—"}</strong>
            </div>
            <div>
              <span>{en ? "Official state" : "官方状态"}</span>
              <ProjectStatus
                en={en}
                value={
                  detail.state?.workflow_status ||
                  detail.official?.value?.latest?.status ||
                  detail.official?.value?.latest?.event ||
                  "UNKNOWN"
                }
              />
            </div>
            <div>
              <span>{en ? "Source" : "来源网址"}</span>
              <strong className="break">{detail.intent?.source_url || "—"}</strong>
            </div>
            <div>
              <span>{en ? "Delivery" : "交付状态"}</span>
              <strong>
                {detail.state?.workflow_status === "completed"
                  ? en
                    ? "Workflow complete · check submission receipt"
                    : "官方流程已完成，请核对投稿回执"
                  : en
                    ? "Awaiting evidence"
                    : "尚无完整交付通过记录"}
              </strong>
            </div>
          </div>
          <p className="muted">{detail.official?.value?.latest?.message}</p>
          <div className="action-line">
            <button onClick={() => setTab("Current Progress")}>
              {t("Current Progress")}
              <ChevronRight size={15} />
            </button>
            {project.kind === "run" && (
              <button onClick={props.onOpenTasks}>
                {t("Agent Center")}
                <ChevronRight size={15} />
              </button>
            )}
          </div>
          <ProjectArchive key={project.id} project={project} english={en} onDone={props.onDone} />
        </>
      ) : tab === "History" ? (
        <Timeline history={detail.history} />
      ) : (
        <>
          <div className="section-heading">
            <h2>
              {t(tab)} <span>{loadingFiles ? "…" : files.length}</span>
            </h2>
            <button className="link" onClick={() => setRecent(!recent)}>
              <ArrowUpDown size={15} />
              {recent ? (en ? "Recent first" : "最近修改") : en ? "Name" : "按名称"}
            </button>
          </div>
          {loadingFiles && !files.length ? (
            <p role="status">{en ? "Loading files…" : "正在读取文件清单…"}</p>
          ) : (
            <FileList files={files} onPreview={onPreview} onReveal={onReveal} />
          )}
        </>
      )}
    </section>
  );
}
