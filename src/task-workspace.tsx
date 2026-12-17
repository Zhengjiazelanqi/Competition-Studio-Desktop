import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Search,
  RefreshCw,
  Play,
  RotateCcw,
  AlertTriangle,
  Check,
  Activity,
  ExternalLink,
  Download,
  Copy,
  Image as ImageIcon,
  Pause,
  MessageSquare,
  ClipboardCheck,
  FileClock,
  Send,
  Cpu,
  MonitorCheck,
  Server,
  ListChecks,
  CircleHelp,
  Info,
  Timer,
  MessagesSquare,
} from "lucide-react";
import type { Detail, Job, Snapshot, LiveSteering } from "./contracts";
import { responseIdentity } from "./user-action";
import { type Language, uiText } from "./language";
import { Status, Empty, Json, stamp, short, LABELS, type Act, JobList, Blockers, Timeline } from "./ui";
import { request as api, useStartBlocked } from "./request";
import { pollAfter } from "./poll";
import { QuestionAnswer } from "./question-answer";
import { AgentMessage } from "./agent-message";
import { displayMessage } from "./display-message";
import { AgentOpinions } from "./agent-opinions";
import { CreativeReview } from "./creative-tools";
import { QuoteCards, useConversationReferences } from "./conversation-references";
import { withConversationQuotes } from "./conversation-quotes";
import { ModelSettings, useModelSettings } from "./model-settings";
import { questionKey, useTaskDraft } from "./task-drafts";
import "./tasks.css";
import "./studio-tasks.css";

type LiveActivity = {
  workerPresence?: Job["workerPresence"];
  steering?: LiveSteering;
  invocation: string | null;
  status: string;
  startedAt?: string;
  endedAt?: string | null;
  updatedAt?: string | null;
  checkedAt?: string;
  truncated: boolean;
  endTimeSource?: string;
  usage?: { input_tokens?: number; output_tokens?: number } | null;
  networkIssues?: { id: string; category: string; title: string; source: string; message: string }[];
  jobId?: string;
  control?: {
    available: boolean;
    status: string;
    pending?: boolean;
    requestedAction?: string;
    reason?: string;
    error?: string;
  };
  items: {
    id: string;
    kind: string;
    label: string;
    text: string;
    output: string;
    status: string;
    exitCode?: number | null;
  }[];
};

export function ExecutionActivity({
  language,
  project,
  showEmpty = false,
  onState,
  pauseRequest = 0,
}: {
  language?: Language;
  project: string;
  showEmpty?: boolean;
  onState?: (data: LiveActivity | null) => void;
  pauseRequest?: number;
}) {
  const en = language === "en";
  const [data, setData] = useState<LiveActivity | null>(null);
  const [error, setError] = useState("");
  const [following, setFollowing] = useState(true);
  const [showPause, setShowPause] = useState(false);
  const [pauseConfirmed, setPauseConfirmed] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlError, setControlError] = useState("");
  const [clock, setClock] = useState(Date.now());
  const controlVersion = useRef(0);
  const stream = useRef<HTMLDivElement>(null);
  const pauseDialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onState?.(error ? null : data);
  }, [data, error, onState]);
  useEffect(() => {
    if (
      pauseRequest &&
      data?.status === "running" &&
      data.control?.available &&
      data.control.status === "running" &&
      !data.control.pending &&
      !error
    ) {
      setPauseConfirmed(false);
      setShowPause(true);
    }
  }, [pauseRequest]);
  useEffect(() => {
    if (showPause) pauseDialog.current?.scrollIntoView({ block: "nearest" });
  }, [showPause]);
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setShowPause(false);
    setPauseConfirmed(false);
    setControlError("");
    const poll = async () => {
      const version = controlVersion.current;
      try {
        const result = await api("activity", { project });
        if (live && version === controlVersion.current) {
          setData(result);
          setError("");
        }
      } catch (e) {
        if (live && version === controlVersion.current) setError(String(e));
      }
    };
    const stop = pollAfter(poll, 2000);
    return () => {
      live = false;
      stop();
    };
  }, [project]);
  useEffect(() => {
    setShowPause(false);
    setPauseConfirmed(false);
  }, [data?.jobId, data?.invocation]);
  useEffect(() => {
    if (!data?.startedAt || data.endedAt || data.status !== "running") return;
    const tick = setInterval(() => {
      if (!document.hidden) setClock(Date.now());
    }, 1000);
    return () => clearInterval(tick);
  }, [data?.startedAt, data?.endedAt, data?.status]);
  useEffect(() => {
    if (following && stream.current) stream.current.scrollTop = stream.current.scrollHeight;
  }, [data, following]);
  if (!data?.invocation && !error)
    return showEmpty ? (
      <section aria-label={en ? "Live execution" : "实时执行进度"}>
        <Empty
          title={
            data ? (en ? "No activity yet" : "尚无执行活动") : en ? "Reading activity…" : "正在读取执行活动…"
          }
        >
          {en
            ? "Events will appear here after a task starts."
            : "启动后会在这里展示执行事件。启动条件可在任务与审批中查看。"}
        </Empty>
      </section>
    ) : null;
  const paused =
    data?.status === "running" && data?.control?.available && data.control.status === "paused" && !error;
  const running =
    data?.status === "running" && !paused && !error && data?.control?.status !== "control_error";
  const control = async (action: "pause" | "continue") => {
    if (
      (action === "pause" && !pauseConfirmed) ||
      error ||
      controlBusy ||
      data?.control?.pending ||
      !data?.invocation ||
      !data?.jobId ||
      data.status !== "running" ||
      !data.control?.available
    )
      return;
    ++controlVersion.current;
    setControlBusy(true);
    setControlError("");
    try {
      await api("controlJob", {
        project,
        job: data.jobId,
        action,
        confirmed: action === "pause" && pauseConfirmed,
      });
      ++controlVersion.current;
      setData((current) =>
        current && current.jobId === data.jobId
          ? {
              ...current,
              control: current.control
                ? { ...current.control, pending: true, requestedAction: action }
                : undefined,
            }
          : current,
      );
      setShowPause(false);
      setPauseConfirmed(false);
    } catch (e) {
      setControlError(String(e));
    } finally {
      setControlBusy(false);
    }
  };
  const elapsed = data?.startedAt
    ? Math.max(
        0,
        Math.floor(((data.endedAt ? Date.parse(data.endedAt) : clock) - Date.parse(data.startedAt)) / 1000),
      )
    : null;
  const duration =
    elapsed === null || !Number.isFinite(elapsed)
      ? en
        ? "Start time unknown"
        : "启动时间未知"
      : en
        ? `${data?.endedAt ? (data.endTimeSource === "agent_event" ? "Agent duration" : "Run duration") : "Elapsed"} ${Math.floor(elapsed / 60)}m ${elapsed % 60}s`
        : `${data?.endedAt ? (data.endTimeSource === "agent_event" ? "Agent事件记录用时" : "运行用时") : "自启动"} ${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒`;
  const current = running ? data?.items.filter((i) => i.status === "in_progress").at(-1) : null;
  return (
    <section className="execution-panel" aria-label={en ? "Live execution" : "实时执行进度"}>
      <div className="section-heading">
        <h2>
          <Activity size={17} />{" "}
          {paused
            ? en
              ? "Agent paused"
              : "Agent 已暂停"
            : running
              ? en
                ? "Agent running"
                : "Agent 正在执行"
              : en
                ? "Last execution"
                : "最近一次执行"}
        </h2>
        {!new URLSearchParams(location.search).has("progress") && (
          <button onClick={() => api("openProgress", { project }).catch((e) => setControlError(String(e)))}>
            <ExternalLink size={15} />
            {en ? "Open live window" : "实时进度窗口"}
          </button>
        )}
        <span className={`execution-state ${error ? "connection-error-text" : ""}`}>
          {error ? (
            en ? (
              "Read failed"
            ) : (
              "读取失败"
            )
          ) : paused ? (
            en ? (
              "Paused · Process retained"
            ) : (
              "已暂停 · 原进程保留"
            )
          ) : data?.control?.status === "control_error" ? (
            en ? (
              "Pause control error"
            ) : (
              "暂停控制异常"
            )
          ) : data?.status === "UNKNOWN" ? (
            data.workerPresence === "alive" ? (
              en ? (
                "Agent running · supervision lost"
              ) : (
                "Agent 进程仍在运行 · 监督已断开"
              )
            ) : data.workerPresence && data.workerPresence !== "unknown" ? (
              en ? (
                "Agent exited · verify supervision"
              ) : (
                "Agent 进程已退出 · 监督记录待核对"
              )
            ) : en ? (
              "Process unverified"
            ) : (
              "进程状态未确认"
            )
          ) : data?.status === "idle" ? (
            en ? (
              "Idle"
            ) : (
              "尚未执行"
            )
          ) : (
            <Status value={data?.status || "UNKNOWN"} />
          )}
        </span>
      </div>
      {data?.status === "running" && (
        <div className="execution-controls" aria-label={en ? "Pause controls" : "执行暂停控制"}>
          {data.control?.available ? (
            <>
              {paused || data.control.status === "control_error" ? (
                <button
                  disabled={controlBusy || data.control.pending || !!error}
                  onClick={() => control("continue")}
                >
                  <Play size={15} />
                  {en ? "Resume process" : "继续当前执行"}
                </button>
              ) : (
                <button
                  disabled={controlBusy || data.control.pending || !!error}
                  onClick={() => {
                    setPauseConfirmed(false);
                    setShowPause((value) => !value);
                  }}
                  aria-expanded={showPause}
                >
                  <Pause size={15} />
                  {en ? "Pause" : "暂停执行"}
                </button>
              )}
              <span className="tiny" role="status">
                {controlBusy || data.control.pending
                  ? en
                    ? "Waiting for Agent confirmation…"
                    : `正在请求${data.control?.requestedAction === "continue" ? "继续" : "暂停"}，等待 Agent 确认…`
                  : paused
                    ? en
                      ? "Resuming uses the same process and invocation."
                      : "继续会恢复原 Codex 进程，不创建新 worker，不新增 invocation。"
                    : en
                      ? "This process supports pause and resume."
                      : "支持暂停后继续当前进程。"}
              </span>
            </>
          ) : (
            <>
              <button disabled>
                <Pause size={15} />
                {en ? "Pause unavailable" : "暂停不可用"}
              </button>
              <span className="tiny">
                {data.control?.reason ||
                  (en ? "Pause unavailable for this process." : "此轮未建立暂停通道，不能安全接管旧进程。")}
              </span>
            </>
          )}
          {showPause &&
            data.control?.available &&
            !paused &&
            data.control.status === "running" &&
            !data.control.pending && (
              <div className="pause-confirmation" ref={pauseDialog}>
                <strong>
                  {en ? "Resuming requires the original process" : "暂停后可以继续，但需要保留原进程"}
                </strong>
                <p>
                  {en
                    ? "Pauses Codex and its script runners, retaining context and the run lock. Paused time is excluded from the timeout. Resume continues this turn."
                    : "暂停 Codex 及本轮派生脚本运行器；保留上下文与运行锁，暂停时间不计入单次超时。点“继续当前执行”恢复同一轮，不会重新提交任务。"}
                </p>
                <p>
                  {en
                    ? "Rhino, KeyShot and remote operations may continue. Network connections may expire. Pausing does not save or cancel work. Leave the computer and Agent running to preserve the process."
                    : "已发送给 Rhino、KeyShot 或远端服务的操作可能仍在进行；网络连接可能在暂停期间失效。暂停不等于撤销、保存或取消。请勿结束 Agent 进程或关机；进程丢失后不能保证继续。"}
                </p>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={pauseConfirmed}
                    onChange={(e) => setPauseConfirmed(e.target.checked)}
                  />
                  {en
                    ? "I understand the requirements and external tool limitations"
                    : "我了解继续条件及外部工具限制"}
                </label>
                <div className="button-row">
                  <button disabled={!pauseConfirmed || controlBusy} onClick={() => control("pause")}>
                    <Pause size={15} />
                    {en ? "Confirm pause" : "确认暂停"}
                  </button>
                  <button
                    onClick={() => {
                      setShowPause(false);
                      setPauseConfirmed(false);
                    }}
                  >
                    {en ? "Keep running" : "暂不暂停"}
                  </button>
                </div>
              </div>
            )}
          {(controlError || data.control?.error) && (
            <p className="connection-error-text" role="alert">
              {controlError || data.control?.error}
              {en
                ? " · Unconfirmed. Check status before retrying."
                : "。未确认成功，请读取状态，不要重复启动任务。"}
            </p>
          )}
        </div>
      )}
      <div className="execution-caption">
        <span>{duration}</span>
        <span className="mono" title={data?.invocation || ""}>
          {short(data?.invocation || "")}
        </span>
        {data?.usage && (
          <span className="mono">
            {en ? "Input" : "输入"} {data.usage.input_tokens ?? "—"} · {en ? "Output" : "输出"}{" "}
            {data.usage.output_tokens ?? "—"} tokens
          </span>
        )}
        <label className="check">
          <input type="checkbox" checked={following} onChange={(e) => setFollowing(e.target.checked)} />
          {en ? "Follow activity" : "跟随最新活动"}
        </label>
      </div>
      {running && (
        <div className="execution-current">
          <span className="execution-dot" />
          <strong>{current?.label || (en ? "Waiting for activity" : "等待新的执行事件")}</strong>
          <span>
            {current?.text ||
              (en
                ? "Codex is running. Events will appear as they arrive."
                : "Codex 仍在运行，正在等待新事件。")}
          </span>
        </div>
      )}
      {error && (
        <div className="connection-alert alert error" role="alert">
          <AlertTriangle size={18} />
          <div>
            <strong>{en ? "Could not read activity" : "实时活动读取失败"}</strong>
            <p>{error}</p>
            <p>
              {en
                ? "Showing the last successful read. Current status unverified."
                : "当前显示的是上次成功读取的记录，当前执行状态未验证。"}
            </p>
          </div>
        </div>
      )}
      {!!data?.networkIssues?.length && (
        <section
          className="connection-alert alert error"
          role="alert"
          aria-label={en ? "Connection issues" : "本轮网络异常记录"}
        >
          <AlertTriangle size={18} />
          <div>
            <strong>{en ? "Connection or request issues detected" : "本轮检测到连接或请求异常"}</strong>
            <p className="tiny">
              {en
                ? "Recorded errors may have resolved. Last checked · "
                : "以下来自真实错误记录；不代表网络当前仍中断。最近读取："}
              {stamp(data.checkedAt)}
            </p>
            {data.networkIssues.map((issue) => (
              <details key={issue.id}>
                <summary>
                  {issue.title} · {issue.source}
                </summary>
                <p>{displayMessage(issue.message, true)}</p>
              </details>
            ))}
          </div>
        </section>
      )}
      <div
        className="execution-stream"
        ref={stream}
        role="log"
        aria-label={en ? "Codex activity" : "Codex 活动记录"}
        aria-live="off"
      >
        {data?.items.map((item) => (
          <article
            className={`execution-item ${item.kind === "agent_message" ? "execution-message" : ""} ${item.status === "failed" || item.kind === "error" ? "execution-failed" : ""}`}
            key={`${data.invocation}:${item.id}`}
          >
            <span className="execution-marker">
              {item.status === "in_progress" ? (
                <Activity size={14} />
              ) : item.status === "failed" || item.kind === "error" ? (
                <AlertTriangle size={14} />
              ) : (
                <Check size={14} />
              )}
            </span>
            <div>
              {item.kind === "agent_message" ? (
                <>
                  <strong>Agent</strong>
                  <AgentMessage
                    language={language}
                    text={item.text}
                    source={`${data?.invocation}:${item.id}`}
                    invocation={data?.invocation || undefined}
                  />
                </>
              ) : (
                <details>
                  <summary>
                    <strong>{item.label}</strong>
                    <span>
                      {displayMessage(item.text || "", item.kind === "error").split("\n")[0] ||
                        (en ? "Activity details" : "查看活动详情")}
                    </span>
                    <small>
                      {en
                        ? item.status === "in_progress"
                          ? running
                            ? "In progress"
                            : "End not recorded"
                          : item.status === "failed"
                            ? "Failed"
                            : item.kind === "error"
                              ? "Notice"
                              : "Ended"
                        : item.status === "in_progress"
                          ? running
                            ? "进行中"
                            : "未记录结束"
                          : item.status === "failed"
                            ? "失败"
                            : item.kind === "error"
                              ? "提示"
                              : "已结束"}
                    </small>
                  </summary>
                  {item.text && <pre>{displayMessage(item.text, item.kind === "error")}</pre>}
                  {item.output && <pre>{displayMessage(item.output, item.kind === "error")}</pre>}
                  {item.exitCode != null && (
                    <p className="tiny">
                      {en ? "Exit code · " : "退出码："}
                      {item.exitCode}
                    </p>
                  )}
                </details>
              )}
            </div>
          </article>
        ))}
        {!data?.items.length && (
          <p className="muted">
            {en
              ? "Waiting for Codex activity. The task log contains full details."
              : "等待首条可展示的 Codex 活动。可在下方原始日志检查完整证据。"}
          </p>
        )}
      </div>
      <div className="execution-footer">
        <span>
          {en ? "Latest event · " : "最新事件 · "}
          {stamp(data?.updatedAt)}
        </span>
        <span>
          {data?.truncated ? (en ? "Latest 1 MB · " : "显示最近 1 MB 内的活动 · ") : ""}
          {en ? "Checks active events every 2 s" : "每 2 秒读取真实事件"}
        </span>
      </div>
    </section>
  );
}

function ConversationTurn({
  turn,
  language,
  latest = false,
}: {
  turn: Detail["conversation"][number];
  language?: Language;
  latest?: boolean;
}) {
  const en = language === "en";
  return (
    <article className={latest ? "conversation-turn current-turn" : "conversation-turn"}>
      {!latest && (
        <div className="conversation-meta">
          <span>Invocation · {short(turn.invocation)}</span>
          <span>
            {turn.model && (
              <>
                {turn.model} / {turn.reasoningEffort || "—"} ·{" "}
              </>
            )}
            {stamp(turn.startedAt)}
          </span>
        </div>
      )}
      {turn.message && (
        <div className="chat-message user-message">
          {!latest && <strong>{en ? "You" : "你"}</strong>}
          <p
            data-cite-source={`${turn.invocation}:user`}
            data-cite-invocation={turn.invocation}
            data-cite-role="你"
          >
            {turn.message}
          </p>
        </div>
      )}
      {turn.response ? (
        <div className="chat-message agent-message">
          <div className="conversation-meta">
            <strong>
              <Cpu size={16} />
              Studio Agent
            </strong>
            {latest && <time title={turn.invocation}>{stamp(turn.startedAt)}</time>}
            <Status value={turn.status} />
          </div>
          <AgentMessage
            language={language}
            text={turn.response}
            source={`${turn.invocation}:agent`}
            invocation={turn.invocation}
            error={turn.status === "blocked"}
          />
          {!latest && !!turn.questions?.length && (
            <details className="historical-questions">
              <summary>
                {en ? "Previous questions (read only)" : "该轮问题记录（只读）"} · {turn.questions.length}
              </summary>
              <ol>
                {turn.questions.map((question, index) => (
                  <li key={index}>{question}</li>
                ))}
              </ol>
            </details>
          )}
        </div>
      ) : (
        <div className="chat-message agent-message">
          <div className="conversation-meta">
            <strong>
              <Cpu size={16} />
              Studio Agent
            </strong>
            {latest && <time title={turn.invocation}>{stamp(turn.startedAt)}</time>}
            <Status value={turn.status} />
          </div>
          <p>
            {turn.error
              ? displayMessage(turn.error, true)
              : turn.status === "running_or_unknown"
                ? en
                  ? "Check the live status and logs for this run."
                  : "尚无正式回复，请查看实时状态和日志。"
                : en
                  ? "No reply was recorded for this run."
                  : "本轮执行未生成正式回复。"}
          </p>
        </div>
      )}
    </article>
  );
}

export function AgentCenter({
  language,
  draftRequest,
  onDraftUsed,
  detail,
  preferences,
  jobs,
  busy,
  act,
  exportText,
  onRefresh,
}: {
  language?: Language;
  draftRequest?: { project: string; text: string; id: number };
  onDraftUsed?: () => void;
  detail: Detail;
  preferences?: Snapshot["preferences"];
  jobs: Job[];
  busy: boolean;
  act: Act;
  exportText: (t: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const references = useConversationReferences();
  const en = language === "en";
  const { draft, patch } = useTaskDraft(detail.id);
  const { message, answers: questionAnswers, images: taskImages, timeout } = draft;
  const settings = useModelSettings(preferences, en, onRefresh);
  const { model, reasoningEffort: effort } = settings.choice;
  const input = useRef<HTMLTextAreaElement>(null);
  const composer = useRef<HTMLElement>(null);
  const approvalsPanel = useRef<HTMLElement>(null);
  const questionsPanel = useRef<HTMLElement>(null);
  const conversation = useRef<HTMLDetailsElement>(null);
  const opinion = useRef<HTMLDetailsElement>(null);
  const [guidance, setGuidance] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const taskHistory = useRef<HTMLElement>(null);
  const rawLogs = useRef<HTMLDetailsElement>(null);
  const lastDraft = useRef<number | null>(null);
  const [imageError, setImageError] = useState("");
  const [pickingImages, setPickingImages] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const hasTaskImages = taskImages.length > 0;
  const [confirmed, setConfirmed] = useState(false),
    [logSource, setLogSource] = useState(""),
    [sources, setSources] = useState<any[]>([]),
    [log, setLog] = useState(""),
    [logQuery, setLogQuery] = useState(""),
    [follow, setFollow] = useState(true),
    [logError, setLogError] = useState("");
  const [taskActivity, setTaskActivity] = useState<LiveActivity | null>(null);
  const [pauseRequest, setPauseRequest] = useState(0);
  useEffect(() => {
    setTaskActivity(null);
    setPauseRequest(0);
  }, [detail.id]);
  const logRef = useRef<HTMLPreElement>(null),
    cursor = useRef({ source: "", offset: 0 }),
    inflight = useRef(false);
  const referenceKey = references.quotes.map((quote) => quote.id).join("|");
  const scope = JSON.stringify([
    detail.id,
    detail.nextAction,
    detail.canStart,
    detail.conversation.at(-1)?.invocation,
    detail.conversation.at(-1)?.questions,
    detail.state?.approvals,
    detail.notes.filter((n) => n.kind === "agent_opinion" && n.status === "pending").map((n) => n.id),
  ]);
  useEffect(() => {
    setConfirmed(false);
  }, [referenceKey, scope, model, effort, timeout,draft.creative]);
  function jump(target: HTMLElement | null) {
    if (!target) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    target.scrollIntoView({ block: "start" });
    if (target === composer.current) input.current?.focus({ preventScroll: true });
    else if (target === opinion.current) target.querySelector("textarea")?.focus();
    else
      (target.querySelector<HTMLElement>("summary, button:not(:disabled), textarea") || target).focus({
        preventScroll: true,
      });
  }
  function addSuggestion(text: string) {
    if (!message.trim()) patch({ message: text, suggestion: "" });
    else if (!message.includes(text)) patch({ suggestion: text });
    setConfirmed(false);
    jump(composer.current);
  }
  useLayoutEffect(() => {
    if (!draftRequest || draftRequest.project !== detail.id || lastDraft.current === draftRequest.id) return;
    lastDraft.current = draftRequest.id;
    addSuggestion(draftRequest.text);
    onDraftUsed?.();
  }, [draftRequest?.id, detail.id]);
  useEffect(() => {
    cursor.current = { source: logSource, offset: 0 };
    setSources([]);
    setLog("");
  }, [detail.id, logSource]);
  useEffect(() => {
    let live = true;
    if (!logsOpen) return;
    const poll = async () => {
      if (inflight.current) return;
      inflight.current = true;
      try {
        const c = cursor.current;
        const r = await api("log", {
          project: detail.id,
          source: c.source || undefined,
          offset: c.offset,
        });
        if (!live) return;
        setSources(r.sources);
        cursor.current = { source: r.source || "", offset: r.offset };
        setLog(
          (old) => (r.truncated ? "[日志已截断，显示最近内容]\n" : "") + (r.truncated ? "" : old) + r.text,
        );
        setLogError("");
      } catch (e) {
        if (live) setLogError(String(e));
      } finally {
        inflight.current = false;
      }
    };
    const stop = pollAfter(poll, 2000);
    return () => {
      live = false;
      stop();
    };
  }, [detail.id, logSource, logsOpen]);
  useEffect(() => {
    if (follow && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log, follow]);
  const approvals = Object.values(detail.state?.approvals || {}) as any[];
  const invalidModel = !!settings.invalid || settings.saving;
  const invalidTimeout = !Number.isInteger(timeout) || timeout < 30 || timeout > 7200;
  const visibleLog = logQuery
    ? log
        .split("\n")
        .filter((l) => l.toLowerCase().includes(logQuery.toLowerCase()))
        .join("\n")
    : log;
  const latestTurn = detail.conversation.at(-1);
  const questionTurns = latestTurn ? [latestTurn] : [];
  const pendingOpinions = detail.notes.filter((n) => n.kind === "agent_opinion" && n.status === "pending");
  // Open the secondary editor for a live turn, quoted text or outstanding feedback.
  // Leave manual disclosure changes alone across ordinary polling refreshes.
  const hasFeedback = Boolean(
    draft.opinion || pendingOpinions.length || taskActivity?.steering?.requests?.length,
  );
  useLayoutEffect(() => {
    if (opinion.current && (taskActivity?.status === "running" || referenceKey || hasFeedback)) {
      opinion.current.open = true;
    }
  }, [taskActivity?.status, referenceKey, hasFeedback]);
  const answeredQuestions = questionTurns.flatMap((turn) =>
    (turn.questions || []).flatMap((question, index) => {
      const key = questionKey(turn.invocation, index, question);
      const answer = questionAnswers[key]?.trim();
      return answer ? [{ question, answer, index: index + 1 }] : [];
    }),
  );
  const submittedMessage = withConversationQuotes(
    [
      answeredQuestions.length
        ? `对 Agent 问题的回答：\n${answeredQuestions.map(({ question, answer, index }) => `${index}. ${question}\n回答：${answer}`).join("\n\n")}`
        : "",
      message.trim(),
    ]
      .filter(Boolean)
      .join("\n\n"),
    references.quotes,
  );
  const continuing = useRef(false);
  const receiptBlocked = useStartBlocked(detail.id);
  const canPause =
    !!taskActivity?.invocation &&
    !!taskActivity?.jobId &&
    taskActivity.status === "running" &&
    taskActivity.control?.available &&
    taskActivity.control.status === "running" &&
    !taskActivity.control.pending;
  const pauseReason = !taskActivity
    ? en
      ? "Checking execution status before enabling pause."
      : "正在核对执行状态，确认前不能暂停。"
    : taskActivity.status !== "running"
      ? en
        ? "No running task to pause."
        : "当前没有可暂停的运行任务。"
      : !taskActivity.jobId || !taskActivity.invocation
        ? en
          ? "Awaiting process identity before enabling pause."
          : "执行身份尚未确认，不能暂停。"
        : taskActivity.control?.pending
          ? en
            ? "Waiting for Agent confirmation."
            : "控制请求处理中，等待 Agent 确认。"
          : taskActivity.control?.status === "paused"
            ? en
              ? "Paused. Resume in Live execution."
              : "任务已暂停，可在实时活动面板继续当前执行。"
            : !taskActivity.control?.available
              ? taskActivity.control?.reason ||
                (en ? "This run does not support pause." : "此轮没有暂停通道，不能安全暂停旧进程。")
              : taskActivity.control.status !== "running"
                ? en
                  ? "Check Live execution before pausing."
                  : "暂停控制状态未确认，请先检查实时活动。"
                : en
                  ? "Pause preserves context. Review before confirming."
                  : "暂停当前进程并保留上下文；点击后查看暂停说明并确认。";
  const unanswered = (latestTurn?.questions.length || 0) > 0;
  const pendingApproval = approvals.some((a) => a.status === "pending");
  const continueReason = receiptBlocked
    ? en
      ? "Unconfirmed launch. Check the original task before retrying."
      : "启动结果待核对，请查看原任务记录，勿重复发送。"
    : invalidModel
      ? settings.invalid || (en ? "Saving model settings…" : "正在保存模型设置…")
      : invalidTimeout
        ? en
          ? "Use a timeout of 30–7200 seconds"
          : "单次超时应为 30–7200 秒"
        : draft.creative ? (en ? "Review the artwork attached below." : "请先核对下方引用的作品。")
        : hasTaskImages
          ? en
            ? "Review the attached images first"
            : "请先核对下方未发送的图片"
          : detail.nextAction !== "resume"
            ? en
              ? "Enter instructions and start the Agent first."
              : "尚未开始任务，请先填写要求并启动 Agent。"
            : !detail.canStart
              ? en
                ? "Resolve the restrictions below. If paused, use Resume process."
                : "当前任务不能恢复，请先处理下方执行限制；暂停中的任务请使用“继续当前执行”。"
              : unanswered
                ? en
                  ? "Answer the questions below before resuming."
                  : "请先回答下方待答问题，再发送并恢复。"
                : pendingApproval
                  ? en
                    ? "Provide a decision before resuming."
                    : "请先填写明确的审批决定，再发送并恢复。"
                  : submittedMessage.trim()
                    ? en
                      ? "Review unsent content below before resuming."
                      : "已有未发送内容，请在下方核对后发送并恢复。"
                    : en
                      ? `Uses the current authorization until completion, a decision, a blocker, timeout or the budget limit. Counts as a new run. Saved notes · ${pendingOpinions.length}`
                      : `沿用已有任务与授权范围持续推进，直到项目完成或需要你操作；实际阻塞、超时或预算限制也会停止。将开启新一轮并计入执行预算。${pendingOpinions.length ? `将附带 ${pendingOpinions.length} 条已保存意见。` : ""}`;
  const continueTask = async () => {
    if (continuing.current || busy || receiptBlocked || invalidModel || invalidTimeout) return;
    continuing.current = true;
    try {
      await act(async () => {
        const fresh: Detail = await api(
          "detail",
          { project: detail.id, includeFiles: false },
          { fresh: true },
        );
        if (fresh.id !== detail.id || !fresh.canStart || fresh.nextAction !== "resume")
          throw new Error("任务状态已变化，当前不能继续。请刷新并处理执行限制。");
        if (
          fresh.conversation.at(-1)?.questions.length ||
          Object.values(fresh.state?.approvals || {}).some((a: any) => a.status === "pending")
        )
          throw new Error("当前有待答问题或待审批事项，请填写后发送并恢复。");
        return api("start", {
          project: detail.id,
          executionPolicy: "project_until_user_action",
          creative: detail.creativeEnabled ? {} : undefined,
          timeout,
          model,
          reasoningEffort: effort,
          opinionIds: pendingOpinions.map((n) => n.id),
        });
      }, "持续执行请求已交给现有 Agent；将连续推进至项目完成或需要你操作，请查看实时进度与停止原因。");
    } finally {
      continuing.current = false;
    }
  };
  const submit = () =>
    act(async () => {
      const r = await api("start", {
        project: detail.id,
        responseTo: detail.nextAction === "resume" ? responseIdentity(detail) : undefined,
        message: submittedMessage || (hasTaskImages ? "请识别我附上的图片并说明主要内容。" : ""),
        creative: draft.creative ?? (detail.creativeEnabled ? {} : undefined),
        imageIds: hasTaskImages ? taskImages.map((image) => image.id) : undefined,
        opinionIds: pendingOpinions.map((n) => n.id),
        timeout,
        model,
        reasoningEffort: effort,
      });
      patch({ message: "", images: [], answers: {}, creative:undefined });
      setConfirmed(false);
      references.clear();
      return r;
    }, "请求已交给现有 Agent；请以官方运行结果和审批状态为准。");
  return (
    <div className="task-surface task-desk">
      <section className="task-continue" aria-label={en ? "Task controls" : "继续任务操作"}>
        <div className="section-heading">
          <div className="task-heading">
            <h1>{uiText("Agent Center", language || "zh-CN")}</h1>
            <button
              className="link task-history-jump"
              title={en ? "Invocation history" : "执行历史"}
              onClick={() => jump(taskHistory.current)}
            >
              <FileClock size={14} />
              {en ? "Runs" : "已执行"} {detail.invocationUsed ?? "—"} / {detail.invocationLimit ?? "—"}
            </button>
          </div>
          <div className="button-row">
            <button
              onClick={() => setPauseRequest((value) => value + 1)}
              disabled={busy || !canPause}
              aria-describedby="task-pause-reason"
              title={pauseReason}
            >
              <Pause size={15} />
              {en ? "Pause task" : "暂停任务"}
            </button>
            <button
              className="resume-button"
              onClick={continueTask}
              disabled={
                busy ||
                receiptBlocked ||
                pickingImages ||
                !detail.canStart ||
                detail.nextAction !== "resume" ||
                unanswered ||
                pendingApproval ||
                !!submittedMessage.trim() ||
                hasTaskImages ||
                invalidModel ||
                invalidTimeout
              }
              aria-describedby="task-continue-reason"
              title={continueReason}
            >
              <Play size={15} />
              {en ? "Continue task" : "继续任务"}
            </button>
          </div>
        </div>

        <div role="group" aria-label={en ? "Quick access" : "任务快捷操作"} className="task-jumps">
          <button
            aria-label={en ? "Conversation" : "查看对话"}
            title={en ? "Conversation" : "查看对话"}
            onClick={() => jump(conversation.current)}
          >
            <MessageSquare size={16} />
            {en ? "Chat" : "对话"}
          </button>
          <button onClick={() => jump(questionsPanel.current)} className={unanswered ? "task-pending" : ""}>
            <CircleHelp size={16} />
            {en ? "Questions" : "问题"} <b>{latestTurn?.questions.length || 0}</b>
          </button>
          <button
            onClick={() => jump(approvalsPanel.current)}
            className={pendingApproval ? "task-pending" : ""}
          >
            <ClipboardCheck size={16} />
            {en ? "Review" : "审批"} <b>{approvals.filter((a) => a.status === "pending").length}</b>
          </button>
          <button
            title={en ? "Feedback for Agent" : "给 Agent 的意见"}
            aria-label={en ? "Feedback for Agent" : "给 Agent 的意见"}
            onClick={() => jump(opinion.current)}
          >
            <MessagesSquare size={16} />
          </button>
          <button
            title={en ? "Logs" : "查看日志"}
            aria-label={en ? "Logs" : "查看日志"}
            onClick={() => jump(rawLogs.current)}
          >
            <FileClock size={16} />
          </button>
          <button
            aria-expanded={guidance}
            aria-controls="task-guidance"
            title={en ? "Run settings and limits" : "执行设置与限制"}
            aria-label={en ? "Run settings and limits" : "执行设置与限制"}
            onClick={() => setGuidance(!guidance)}
          >
            <Info size={16} />
          </button>
        </div>
        <div id="task-guidance" hidden={!guidance}>
          <div className="task-model-summary">
            <button className="link" onClick={() => jump(composer.current)}>
              <Cpu size={16} />
              {en ? "Next run" : "下次执行"} · {model || settings.catalog?.defaultModel || "Codex"} /{" "}
              {effort || (en ? "Default" : "默认")}
            </button>
            {latestTurn?.model && (
              <span>
                {en ? "Last requested" : "最近请求"} · {latestTurn.model} /{" "}
                {latestTurn.reasoningEffort || (en ? "Default" : "默认")}
              </span>
            )}
          </div>
          <div className="task-guidance">
            <p id="task-continue-reason" className="tiny">
              {continueReason}
            </p>
            <p id="task-pause-reason" className="tiny">
              {pauseReason}
            </p>
          </div>

          <p className="tiny">
            {en
              ? "Closing the window does not end an active run. Model settings apply to new and resumed tasks. A listing does not confirm access."
              : "关闭窗口不会终止正在执行的任务。模型选择适用于新任务和恢复任务，本机目录不代表账号已获授权。"}
          </p>
        </div>
      </section>
      <div className={"task-stream" + (taskActivity?.status === "running" ? " active-run" : "")}>
        {jobs[0]?.versionWarning && <p role="alert">{en?"Create a version manually":"请从产物手动建版"} · {jobs[0].versionWarning}</p>}
        {detail.creativeResult && <CreativeReview result={detail.creativeResult} en={en} onDraft={addSuggestion}/>}
        <ExecutionActivity
          language={language}
          project={detail.id}
          onState={setTaskActivity}
          pauseRequest={pauseRequest}
        />

        <details className="conversation-panel" ref={conversation}>
          <summary>
            {en ? "Earlier messages" : "历史对话"} · {Math.max(0, detail.conversation.length - 1)}
          </summary>
          {detail.conversation.length > 1 ? (
            <div className="conversation-list">
              {detail.conversation.slice(0, -1).map((turn) => (
                <ConversationTurn key={turn.invocation} turn={turn} language={language} />
              ))}
            </div>
          ) : (
            <p className="muted">{en ? "No earlier messages." : "暂无更早的对话。"}</p>
          )}
        </details>
        {latestTurn ? (
          <ConversationTurn key={latestTurn.invocation} turn={latestTurn} language={language} latest />
        ) : (
          <div className="task-welcome">
            <h3>
              <Cpu size={16} /> Studio Agent
            </h3>
            <p>
              {en
                ? "Describe what you want to do in this project. Your input and the Agent’s reply will appear here."
                : "在下方写下这个项目的设计要求。发送后，你的消息和 Agent 的回复会显示在这里。"}
            </p>
          </div>
        )}
        <section
          ref={questionsPanel}
          tabIndex={-1}
          className={"pending-questions" + (unanswered ? " task-pending" : " task-clear")}
          aria-label={en ? "Open questions" : "待答问题"}
        >
          <div className="section-heading">
            <h2>{en ? "Open questions" : "待答问题"}</h2>
            <span className="tiny">
              {latestTurn?.questions.length || 0}
              {en ? "" : " 项"} · {en ? "Latest Agent response" : "最新一轮 Agent 回复"}
            </span>
          </div>
          {latestTurn?.questions.length ? (
            <>
              <p className="tiny">
                Invocation · {short(latestTurn.invocation)} · {stamp(latestTurn.startedAt)}
                {en ? " · Sent with your message below." : "。填写后与下方消息一起发送。"}
              </p>
              <table className="question-table">
                <thead>
                  <tr>
                    <th>{en ? "Question" : "需要确认的问题"}</th>
                    <th>{en ? "Your answer" : "你的回答"}</th>
                  </tr>
                </thead>
                <tbody>
                  {latestTurn.questions.map((question, index) => (
                    <tr key={`${latestTurn.invocation}:${index}`}>
                      <td>
                        {index + 1}. {question}
                      </td>
                      <td>
                        <QuestionAnswer
                          question={question}
                          number={index + 1}
                          value={questionAnswers[questionKey(latestTurn.invocation, index, question)] || ""}
                          onChange={(value) => {
                            patch({
                              answers: {
                                ...questionAnswers,
                                [questionKey(latestTurn.invocation, index, question)]: value,
                              },
                            });
                            setConfirmed(false);
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="muted">
              {!latestTurn
                ? en
                  ? "No conversation yet."
                  : "暂无 Agent 对话记录。"
                : !latestTurn.response
                  ? en
                    ? "No formal questions yet. Check Live execution."
                    : "当前一轮尚无正式问题回复，请查看实时执行状态。"
                  : en
                    ? "No questions in the latest response. See earlier questions in Conversation."
                    : "当前无需你回答。本轮 Agent 返回 0 项问题；历史问题保留在项目对话中。"}
            </p>
          )}
        </section>
        <section
          ref={approvalsPanel}
          tabIndex={-1}
          className={"task-approvals" + (pendingApproval ? " task-pending" : " task-clear")}
        >
          <div className="section-heading">
            <h2>
              {en ? "Approvals" : "人工审批"}{" "}
              <span>
                {approvals.filter((a) => a.status === "pending").length} {en ? "pending" : "待处理"}
              </span>
            </h2>
            <button className="link" onClick={() => act(onRefresh)}>
              {en ? "Refresh status" : "读取官方状态"} <RefreshCw size={14} />
            </button>
          </div>
          {approvals.length ? (
            <div className="approval-list">
              {approvals.map((a) => (
                <article className="approval" key={a.id}>
                  <div className="section-heading">
                    <h3>{LABELS[a.kind] || a.kind}</h3>
                    <Status value={a.status} />
                  </div>
                  <dl>
                    <dt>Request ID</dt>
                    <dd className="mono break">{a.id}</dd>
                    <dt>Canonical Scope SHA</dt>
                    <dd className="mono break">{a.scope_sha256}</dd>
                    <dt>{en ? "Requested" : "请求时间"}</dt>
                    <dd>{stamp(a.requested_at)}</dd>
                    <dt>{en ? "Reasons and risks" : "原因与风险"}</dt>
                    <dd>
                      {a.scope?.reason ||
                        (en
                          ? "Review the full scope for details."
                          : "请求中没有独立风险说明；请检查完整授权范围。")}
                    </dd>
                    <dt>{en ? "Budget limit" : "预算上限"}</dt>
                    <dd>
                      {a.scope?.max_images ?? (en ? "Unknown" : "此请求未记录")}
                      {en
                        ? " · Usage and remaining limits unavailable"
                        : "；当前消耗及剩余额度未提供统一计量接口"}
                    </dd>
                  </dl>
                  <Json value={a.scope} />
                  {a.response && <Json value={a.response} />}
                  <p className="tiny">
                    {en
                      ? "The Agent submits scope and context to Launcher for validation. Approval records are unchanged until validation."
                      : "提交输入不会直接修改审批。由 Agent 调用官方 Launcher 验证 scope 与上下文。"}
                  </p>
                  {a.status === "pending" && (
                    <button
                      disabled={!detail.canStart || busy}
                      onClick={() => {
                        addSuggestion(
                          `针对审批 ${a.id}（scope SHA: ${a.scope_sha256}），我的决定：\n\n请填写明确的批准或拒绝，以及授权范围。`,
                        );
                      }}
                    >
                      {en ? "Draft decision" : "填写此审批的用户决定"}
                    </button>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <Empty title={en ? "No approval requests" : "没有可读取的审批请求"}>
              {en
                ? "Official requests appear here when the Agent reaches an approval step."
                : "Agent 到达人工关卡后，官方 pending 请求会显示在这里。"}
            </Empty>
          )}
        </section>
        <Blockers detail={detail} />
        {detail.official?.ok &&
          detail.official?.value?.latest?.status === "blocked" &&
          !detail.blockers.length && (
            <p className="task-block-notice">
              {en
                ? "The official stage still needs attention. Check the latest response before resuming."
                : "官方阶段仍有待处理事项，请查看最近回复后再继续。"}
            </p>
          )}
        {jobs.some((job) => job.status === "UNKNOWN" && job.workerPresence !== "alive") && (
          <section className="pending-questions">
            <h2>{en ? "Task supervision requires review" : "监督记录待核对"}</h2>
            <p className="muted">
              {en
                ? "After the original process exits, verify its records before releasing the desktop launch lock."
                : "原进程退出后，核对 Agent 的结束或中断记录。记录与本轮执行一致且完整性校验通过后，解除桌面端的启动预留。"}
            </p>
            <button
              disabled={busy}
              onClick={() =>
                act(async () => {
                  for (const job of jobs.filter(
                    (j) => j.status === "UNKNOWN" && j.workerPresence !== "alive",
                  ))
                    await api("reconcileJob", { job: job.id });
                  await onRefresh();
                }, "已核对运行记录，退出码保留未知。")
              }
            >
              <RefreshCw size={14} />
              {en ? "Reconcile tasks" : "核对运行记录"}
            </button>
          </section>
        )}

        <details ref={opinion} className="task-feedback">
          <summary>
            {taskActivity?.status === "running"
              ? en
                ? "Feedback for this run"
                : "本轮意见"
              : en
                ? "Feedback for next run"
                : "补充下一轮意见"}
            {pendingOpinions.length > 0 && <span> · {pendingOpinions.length}</span>}
          </summary>
          <AgentOpinions
            language={language}
            detail={detail}
            busy={busy}
            act={act}
            steering={taskActivity?.steering}
            jobId={taskActivity?.jobId}
          />
        </details>
        <details ref={rawLogs} className="logs-section" onToggle={(e) => setLogsOpen(e.currentTarget.open)}>
          <summary>{en ? "Execution logs" : "原始执行日志"}</summary>
          <div className="section-heading">
            <h2>{en ? "Execution logs" : "执行日志"}</h2>
            <div className="button-group">
              <button
                onClick={() => {
                  navigator.clipboard.writeText(visibleLog).catch((e) => setLogError(String(e)));
                }}
              >
                <Copy size={14} />
                {en ? "Copy" : "复制"}
              </button>
              <button onClick={() => exportText(visibleLog)}>
                <Download size={14} />
                {en ? "Export logs" : "导出当前日志"}
              </button>
            </div>
          </div>
          <div className="log-tools">
            <select
              aria-label={en ? "Log source" : "日志来源"}
              value={logSource || cursor.current.source}
              onChange={(e) => setLogSource(e.target.value)}
            >
              {!sources.length && <option value="">{en ? "No logs available" : "尚无日志文件"}</option>}
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <div className="search-field">
              <Search size={14} />
              <input
                aria-label={en ? "Search logs" : "搜索日志"}
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
                placeholder={en ? "Search logs" : "搜索日志"}
              />
            </div>
            <label className="check">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
              {en ? "Auto-scroll" : "自动滚动"}
            </label>
          </div>
          {logError && (
            <p role="alert" className="warning-text">
              {logError}
            </p>
          )}
          <pre className="log" ref={logRef}>
            {visibleLog || (en ? "Waiting for log output." : "等待真实日志。当前没有可显示的输出。")}
          </pre>
          <p className="tiny">
            {en
              ? "Tool events, errors and results. Pausing scrolling leaves the task running. Initial view shows up to 1 MB."
              : "显示 Codex JSONL 工具事件、原始错误及结果文件。读取实时进行，暂停滚动不会暂停任务；大文件首次读取最多保留最近 1 MB。"}
          </p>
        </details>
        {jobs.length > 0 && (
          <section className="task-processes">
            <h2>{en ? "Supervised tasks" : "桌面监督进程"}</h2>
            <JobList jobs={jobs} />
          </section>
        )}
        <section className="task-history" ref={taskHistory} tabIndex={-1}>
          <h2>{en ? "Invocation history" : "执行历史"}</h2>
          <Timeline history={detail.history} />
        </section>
      </div>
      <section ref={composer} className="task-composer">
        <div className="section-heading">
          <h2>
            {detail.nextAction === "run"
              ? en
                ? "First message"
                : "发送第一条消息"
              : en
                ? "Continue conversation"
                : "继续对话"}
          </h2>
          <span className="mono" title={detail.id}>
            {detail.nextAction} / {short(detail.id)}
          </span>
        </div>

        <div className="draft-materials">
          {draft.creative && <div className="creative-ticket">
            <div><strong>{draft.creative.reviewMode==="blind"?(en?"Blind review":"盲评"):draft.creative.reviewMode==="review"?(en?"Independent review":"独立评审"):(en?"Artwork":"作品引用")}</strong>
            {draft.creative.reviewMode!=="blind" && draft.creative.label && <span> · {draft.creative.label}</span>}
            <button type="button" disabled={busy} onClick={()=>patch({creative:undefined})}>{en?"Detach":"取消引用"}</button></div>
            {draft.creative.references.map((ref,i)=><div key={ref.path} title={draft.creative?.reviewMode==="blind"?undefined:ref.path}>
              {draft.creative?.reviewMode==="blind"?String.fromCharCode(65+i):ref.name}
              {ref.region && " · "+(en?"Region ":"选区 ")+[ref.region.x,ref.region.y,ref.region.w,ref.region.h].map(x=>Math.round(x*100)+"%").join(" / ")}
            </div>)}
          </div>}
          <QuoteCards busy={busy} />
          {hasTaskImages && (
            <ul aria-label={en ? "Attachments" : "待发送图片"}>
              {taskImages.map((image) => (
                <li key={image.id} className="button-row">
                  <span className="tiny break">{image.name}</span>
                  <button
                    disabled={busy || pickingImages}
                    aria-label={`${en ? "Remove image" : "移除图片"} ${image.name}`}
                    onClick={() => {
                      patch({ images: taskImages.filter((item) => item.id !== image.id) });
                      setConfirmed(false);
                      void api("removeTaskImage", { project: detail.id, id: image.id }).catch(() => {});
                    }}
                  >
                    {en ? "Remove" : "移除"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {imageError && (
            <p role="alert" className="warning-text">
              {imageError}
            </p>
          )}
          {draft.suggestion && (
            <aside className="task-suggestion">
              <h3>{en ? "Suggestion · Your current draft is kept" : "建议内容 · 已保留原草稿"}</h3>
              <p>{draft.suggestion}</p>
              <div className="button-row">
                <button
                  disabled={busy}
                  onClick={() => {
                    patch({
                      message: [message, draft.suggestion].filter(Boolean).join("\n\n"),
                      suggestion: "",
                    });
                    setConfirmed(false);
                    input.current?.focus();
                  }}
                >
                  {en ? "Append to draft" : "追加到草稿"}
                </button>
                <button disabled={busy} onClick={() => patch({ suggestion: "" })}>
                  {en ? "Dismiss" : "保留原草稿"}
                </button>
              </div>
            </aside>
          )}
        </div>
        <textarea
          ref={input}
          disabled={busy}
          aria-label={en ? "Task instructions or approval response" : "任务要求或审批原文"}
          value={message}
          onChange={(e) => {
            patch({ message: e.target.value });
            setConfirmed(false);
          }}
          placeholder={
            en
              ? "Describe the next task. Do not include passwords or API keys."
              : "输入下一步要求或补充说明，请勿输入密码或 API 密钥。"
          }
          rows={4}
        />
        <div className="task-settings">
          <div className="attachment-action">
            <button
              aria-label={en ? "Attach images" : "添加图片"}
              title={en ? "Attach images" : "添加图片"}
              disabled={busy || pickingImages || taskImages.length >= 10}
              onClick={async () => {
                setImageError("");
                setPickingImages(true);
                try {
                  const picked: { id: string; name: string }[] | null = await api("pickTaskImage", {
                    project: detail.id,
                    imageIds: taskImages.map((image) => image.id),
                  });
                  if (picked?.length) {
                    patch({ images: [...taskImages, ...picked] });
                    setConfirmed(false);
                  }
                } catch (error) {
                  setImageError(error instanceof Error ? error.message : String(error));
                } finally {
                  setPickingImages(false);
                }
              }}
            >
              <ImageIcon size={15} />
            </button>
            {hasTaskImages && (
              <span className="tiny">
                {taskImages.length} / 10{en ? "" : " 张"}
              </span>
            )}
          </div>

          {detail.creativeEnabled && <button type="button" className="settings-toggle"
            aria-expanded={advanced || invalidModel || invalidTimeout}
            onClick={() => setAdvanced(!advanced)}>
            {en ? "Run settings" : "执行设置"} · {model || settings.catalog?.defaultModel || "Codex"}
          </button>}
          {(!detail.creativeEnabled || advanced || invalidModel || invalidTimeout) && <>
          <ModelSettings settings={settings} disabled={busy} compact />
          <label className="task-timeout" title={en ? "Timeout (seconds)" : "单次超时秒数"}>
            <Timer size={15} />
            <input
              aria-label={en ? "Timeout in seconds" : "单次超时秒数"}
              type="number"
              aria-invalid={invalidTimeout}
              min="30"
              max="7200"
              value={timeout}
              onChange={(e) => patch({ timeout: Number(e.target.value) })}
            />{" "}
            {en ? "s" : "秒"}
          </label>
          </>}
        </div>
        {invalidTimeout && (
          <p className="warning-text" role="alert">
            {en ? "Use a timeout of 30–7200 seconds" : "单次超时应为 30–7200 秒"}
          </p>
        )}
        <div className="composer-bottom">
          <label className="check">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            {en ? "I reviewed the input and authorization scope" : "我已核对输入与授权范围"}
          </label>
          <button
            className="primary"
            disabled={
              busy ||
              receiptBlocked ||
              pickingImages ||
              !detail.canStart ||
              !confirmed ||
              (!!draft.creative && !submittedMessage.trim()) ||
              invalidTimeout ||
              invalidModel ||
              (detail.nextAction === "resume" &&
                !submittedMessage.trim() &&
                !hasTaskImages &&
                !pendingOpinions.length)
            }
            onClick={submit}
          >
            {detail.nextAction === "run" ? <Play size={15} /> : <RotateCcw size={15} />}{" "}
            {detail.nextAction === "run"
              ? en
                ? "Start Agent"
                : "启动 Agent"
              : en
                ? "Send and resume"
                : "发送并恢复"}
          </button>
        </div>

        <p className="tiny task-budget">
          {en ? "Starting or resuming counts as a new run." : "启动或恢复任务会消耗一次执行预算。"}
        </p>
      </section>
    </div>
  );
}

export function System({
  language,
  onRefresh,
  snapshot,
  detail,
  busy,
  act,
  exportText,
}: {
  language?: Language;
  onRefresh?: () => Promise<unknown>;
  snapshot: Snapshot;
  detail: Detail | null;
  busy: boolean;
  act: Act;
  exportText: (s: string) => void;
}) {
  const en = language === "en";
  const settings = useModelSettings(snapshot.preferences, en, onRefresh);
  const latest = snapshot.doctor?.ok ? snapshot.doctor.value : null;
  const services: { name: string; enabled?: boolean }[] =
    snapshot.doctor?.ok && Array.isArray(snapshot.doctor.value?.configured_mcp_servers)
      ? snapshot.doctor.value.configured_mcp_servers
      : [];
  return (
    <div className="task-surface system-desk">
      <div className="system-banner">
        <div>
          <h2>
            <MonitorCheck size={18} />
            {en ? "Local environment" : "本地运行环境"}
          </h2>
          <p>
            {en
              ? "Doctor checks local configuration without launching models or design tools."
              : "Doctor 仅核对本地配置和资源，不启动模型或设计软件。"}
            {snapshot.appVersion && <span className="mono"> · v{snapshot.appVersion}</span>}
          </p>
        </div>
        <button
          className="primary"
          disabled={busy}
          onClick={() => act(() => api("doctor"), "Doctor 已完成；仅验证配置和资源。")}
        >
          <RefreshCw size={15} />
          {en ? "Run Doctor" : "运行 Doctor"}
        </button>
      </div>
      <dl className="diagnostic-strip">
        <div>
          <dt>{en ? "Configuration" : "配置检查"}</dt>
          <dd>
            {!snapshot.doctor
              ? en
                ? "Not checked"
                : "未检查"
              : snapshot.doctor.ok
                ? en
                  ? "Checked"
                  : "已检查"
                : en
                  ? "Check failed"
                  : "检查未通过"}
          </dd>
        </div>
        <div>
          <dt>{en ? "Missing resources" : "缺少资源"}</dt>
          <dd>{Array.isArray(latest?.missing_resources) ? latest.missing_resources.length : "—"}</dd>
        </div>
        <div>
          <dt>{en ? "Configured services" : "已配置服务"}</dt>
          <dd>{Array.isArray(latest?.configured_mcp_servers) ? services.length : "—"}</dd>
        </div>
        <div>
          <dt>{en ? "Live connection" : "实时连接"}</dt>
          <dd>{en ? "Unverified" : "未验证"}</dd>
        </div>
      </dl>
      <section className="model-management">
        <div className="section-heading">
          <h2>
            <Cpu size={17} />
            {en ? "Execution model" : "执行模型管理"}
          </h2>
          <span className="tiny">{en ? "Image models are configured separately" : "生图模型单独设置"}</span>
        </div>
        <ModelSettings settings={settings} disabled={busy} management />
      </section>
      <section>
        <div className="section-heading">
          <h2>
            <Server size={17} />
            {en ? "Runtime paths" : "运行环境"}
          </h2>
          <button
            onClick={() =>
              exportText(
                JSON.stringify(
                  {
                    generatedAt: new Date().toISOString(),
                    snapshot,
                    detail,
                    warning: "配置检查不代表实时连接或竞赛端到端成功。",
                  },
                  null,
                  2,
                ),
              )
            }
          >
            <Download size={14} />
            {en ? "Export diagnostics" : "导出诊断报告"}
          </button>
        </div>
        <dl className="runtime-facts">
          {Object.entries(snapshot.runtime).map(([key, value]) => (
            <React.Fragment key={key}>
              <dt>{key}</dt>
              <dd className="mono break">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
        {snapshot.doctor && !snapshot.doctor.ok && (
          <p role="alert" className="warning-text">
            {snapshot.doctor.error}
          </p>
        )}
        {Array.isArray(latest?.missing_resources) && latest.missing_resources.length > 0 && (
          <Json value={latest.missing_resources} />
        )}
      </section>
      <section>
        <div className="section-heading">
          <h2>
            <ListChecks size={17} />
            MCP
          </h2>
          <span className="tiny">
            {en ? "Last check" : "最近检查"} {stamp(snapshot.doctor?.checkedAt)}
          </span>
        </div>
        {snapshot.doctor?.ok && services.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{en ? "Service" : "服务"}</th>
                  <th>{en ? "Configuration" : "配置状态"}</th>
                  <th>{en ? "Connection" : "实际连接"}</th>
                  <th>{en ? "Details" : "说明"}</th>
                </tr>
              </thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.name}>
                    <td className="mono">{s.name}</td>
                    <td>
                      {s.enabled === true
                        ? en
                          ? "Enabled"
                          : "已启用"
                        : s.enabled === false
                          ? en
                            ? "Disabled"
                            : "已停用"
                          : en
                            ? "Unknown"
                            : "未知"}
                    </td>
                    <td>
                      <Status value={en ? "Unverified" : "未验证"} />
                    </td>
                    <td className="muted">
                      {s.name === "codex_app"
                        ? en
                          ? "Optional service"
                          : "非工作台运行依赖"
                        : en
                          ? "No live connection evidence"
                          : "没有独立实时连接证据"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={en ? "No MCP configuration available" : "尚未取得 MCP 配置"}>
            {en ? "Run Doctor to read the configured services." : "点击运行 Doctor 读取实际启用状态。"}
          </Empty>
        )}
      </section>
      <section>
        <h2>Launcher</h2>
        {detail?.state ? (
          <>
            <div className="facts">
              <div>
                <span>{en ? "Stage" : "当前阶段"}</span>
                <strong>{detail.state.current_stage}</strong>
              </div>
              <div>
                <span>{en ? "Status" : "状态"}</span>
                <strong>{detail.state.workflow_status}</strong>
              </div>
              <div>
                <span>{en ? "Revision" : "版本记录"}</span>
                <strong>{detail.state.revision}</strong>
              </div>
              <div>
                <span>{en ? "Mode" : "模式"}</span>
                <strong>{detail.state.mode}</strong>
              </div>
            </div>
            <Blockers detail={detail} />
            <details>
              <summary>{en ? "Full status, approvals and history" : "查看官方完整状态、审批与历史"}</summary>
              <Json value={detail.state} />
            </details>
          </>
        ) : (
          <Empty title={en ? "Launcher status unavailable" : "当前没有可读取的 Launcher 状态"} />
        )}
        <p className="tiny">
          {en
            ? "Launcher retry records a stage retry. It does not rerun software. Only supported jobs can be paused in the task view."
            : "Launcher 重试仅记录阶段重试，不会重新执行软件。支持暂停的任务可在任务页操作。工作台不提供预算重置或取消任务。"}
        </p>
      </section>
      <section>
        <h2>{en ? "Diagnostic scope" : "诊断范围"}</h2>
        <ul className="plain-list">
          <li>
            {en
              ? "Agent Doctor reports missing resources."
              : "资源检查：Agent doctor 返回实际 missing_resources。"}
          </li>
          <li>
            {en
              ? "Agent checks evidence hashes before execution."
              : "Agent 历史：status 校验运行证据哈希；失败时阻止执行。"}
          </li>
          <li>
            {en
              ? "Launcher checks directories and opens incompatible data as read-only."
              : "Launcher：通过官方 CLI 校验，发现目录不兼容时只读展示。"}
          </li>
          <li>
            {en
              ? "The supervisor records process ID, start time and exit code. Unconfirmed tasks are never replayed."
              : "进程：独立监督程序记录 PID、创建时间与退出码；不明状态不重放。"}
          </li>
          <li>
            {en
              ? "Global settings remain unchanged. MCP environment variables stay private."
              : "配置与凭据：不编辑全局 config.toml，不展示 MCP 环境变量。"}
          </li>
        </ul>
      </section>
    </div>
  );
}

export function ProgressWindow({ project, language }: { project: string; language?: Language }) {
  const [theme, setTheme] = useState(() =>
    localStorage.getItem("studio.theme") === "warm" ? "warm" : "cool",
  );
  const [locale, setLocale] = useState<Language>(
    () => language || (localStorage.getItem("studio.language") === "en" ? "en" : "zh-CN"),
  );
  const en = locale === "en";
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = locale;
    document.title = en ? "Competition Studio · Live execution" : "Competition Studio · 实时执行";
  }, [theme, locale]);
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === "studio.theme") setTheme(event.newValue === "warm" ? "warm" : "cool");
      if (event.key === "studio.language") setLocale(event.newValue === "en" ? "en" : "zh-CN");
    };
    addEventListener("storage", update);
    return () => removeEventListener("storage", update);
  }, []);
  return (
    <main className="progress-window task-surface">
      <header>
        <div>
          <h1>{en ? "Live execution" : "实时执行进度"}</h1>
          <p className="path break">{project}</p>
        </div>
        <span className="tiny">{en ? "Checks active events every 2 s" : "每 2 秒读取真实事件"}</span>
      </header>
      <p className="muted">
        {en
          ? "Closing this window leaves the task running. Some tools may take a while to respond."
          : "关闭此窗口不影响任务。等待工具返回时可能暂时没有新事件。"}
      </p>
      <ExecutionActivity project={project} language={locale} showEmpty />
    </main>
  );
}
