import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Activity, X } from "lucide-react";
import type { Detail, Snapshot } from "./contracts";
import { request, useStartBlocked } from "./request";
import { effectiveModel } from "./model-selection";
import { QuestionAnswer } from "./question-answer";
import { AgentMessage } from "./agent-message";
import { displayMessage } from "./display-message";
import { pendingAction, actionResponse, responseIdentity, type PendingAction } from "./user-action";

type Props = {
  requested?: { project: string };
  onHandled: () => void;
  snapshot: Snapshot;
  detail: Detail | null;
  language: string;
  suspended: boolean;
  onOpen: (id: string) => void;
  onRefresh: () => Promise<unknown>;
};

const deletedNoticeKey = (key: string) => `studio.deleted-action:${key}`;
function isDeleted(action: PendingAction) {
  if (!action.blocked || action.questions.length || action.approvals.length) return false;
  try {
    return localStorage.getItem(deletedNoticeKey(action.key)) === "1";
  } catch {
    return false;
  }
}

export function UserActionCenter({
  requested,
  onHandled,
  snapshot,
  detail,
  language,
  suspended,
  onOpen,
  onRefresh,
}: Props) {
  const [actions, setActions] = useState<{ action: PendingAction; detail: Detail }[]>([]);
  const [opened, setOpened] = useState<string | null>(null);
  const [error, setError] = useState("");
  const seen = useRef(new Set<string>()),
    cache = useRef(new Map<string, { signature: string; detail: Detail }>());
  const en = language === "en";
  const needsResponse = ({ action, detail }: (typeof actions)[number]) =>
    detail.canStart && detail.nextAction === "resume" && !!(action.questions.length || action.approvals.length);
  useEffect(() => {
    let live = true;
    const entries = snapshot.projects.filter(
      (p) =>
        p.kind === "run" &&
        (p.summary?.needsAttention || p.summary?.state === "verify" || p.id === requested?.project),
    );
    const active = new Set(entries.map((p) => p.id));
    // Index rows arrive first. Keep a dialog mounted while its summary is rechecked.
    const checking = new Set(snapshot.projects.filter((p) => !p.summary).map((p) => p.id));
    for (const key of cache.current.keys()) if (!active.has(key)) cache.current.delete(key);
    const load = async (project: (typeof entries)[number]) => {
      const id = project.id;
      if (snapshot.jobs.some((j) => j.run === id && ["starting", "running"].includes(j.status))) return;
      const stableBlock =
        snapshot.workspaceVersion === 2 &&
        project.indexKey &&
        project.summary?.state === "blocked" &&
        !project.summary.approvalCount &&
        !project.summary.questionCount;
      const signature = JSON.stringify([
        project.indexKey,
        project.updatedAt,
        project.status,
        stableBlock ? project.summary?.reason : project.summary?.checkedAt,
        snapshot.jobs.filter((j) => j.run === id).map((j) => [j.id, j.status, j.workerPresence]),
      ]);
      try {
        const previous = cache.current.get(id);
        const d =
          previous?.signature === signature && requested?.project !== id
            ? previous.detail
            : await request("detail", { project: id, includeFiles: false });
        if (!live || d.id !== id) return;
        cache.current.set(id, { signature, detail: d });
        const action = pendingAction(d, snapshot.jobs);
        if (action && !isDeleted(action)) return { action, detail: d };
      } catch {
        /* Do not infer a decision from missing records. */
      }
    };
    void (async () => {
      const sorted = entries.sort(
        (a, b) =>
          Number(b.id === requested?.project) - Number(a.id === requested?.project) ||
          Number(b.summary?.state === "action") - Number(a.summary?.state === "action"),
      );
      // A single slow or broken project must not hide decisions for other runs.
      setActions((old) => old.filter((x) => active.has(x.action.project) || checking.has(x.action.project)));
      const worker = async () => {
        while (live && sorted.length) {
          const project = sorted.shift()!;
          const item = await load(project);
          if (!live) return;

          setActions((old) => [...old.filter((x) => x.action.project !== project.id), ...(item ? [item] : [])]);
          if (requested?.project === project.id) {
            if (item) {
              seen.current.add(item.action.key);
              setError("");
              setOpened(item.action.key);
            } else onOpen(project.id);
            onHandled();
          }
        }
      };
      await Promise.all([worker(), worker()]);
      if (live && requested && !active.has(requested.project)) onHandled();
    })();
    return () => {
      live = false;
    };
  }, [snapshot, requested]);
  useEffect(() => {
    if (requested || opened || suspended || document.querySelector('dialog[open], [role="dialog"]')) return;
    const next = actions.find((item) => needsResponse(item) && !seen.current.has(item.action.key));
    if (!next) return;
    seen.current.add(next.action.key);
    setOpened(next.action.key);
    request("requestAttention").catch(() => {});
  }, [actions, opened, suspended, requested]);
  const current = actions.find((item) => item.action.key === opened);
  useEffect(() => {
    if (opened && !current) setOpened(null);
  }, [opened, !!current]);
  return (
    <>
      <button
        className="notification"
        title={en ? "Pending actions and blockers" : "待处理操作与阻塞"}
        aria-label={en ? `Pending actions: ${actions.length}` : `待处理操作 ${actions.length}`}
        disabled={!actions.length}
        onClick={() => {
          const item = actions.find(needsResponse) ?? actions[0];
          if (!item) return;
          setError("");
          setOpened(item.action.key);
          seen.current.add(item.action.key);
        }}
      >
        <Activity size={16} />
        {!!actions.length && <span>{actions.length}</span>}
      </button>
      {current &&
        createPortal(
          <ActionDialog
            key={current.action.key}
            {...current}
            detail={
              snapshot.projects.find((p) => p.id === current.action.project)?.summary
                ? current.detail
                : { ...current.detail, canStart: false }
            }
            name={
              snapshot.projects.find((p) => p.id === current.action.project)?.name || current.action.project
            }
            en={en}
            error={error}
            setError={setError}
            preferences={snapshot.preferences}
            close={() => {
              setOpened(null);
              setError("");
            }}
            onOpen={() => {
              onOpen(current.action.project);
              setOpened(null);
            }}
            onDelete={
              current.action.blocked && !current.action.questions.length && !current.action.approvals.length
                ? () => {
                    try {
                      localStorage.setItem(deletedNoticeKey(current.action.key), "1");
                    } catch {
                      setError(en ? "Could not save the deletion. Try again." : "无法保存删除记录，请重试。");
                      return;
                    }
                    setActions((items) => items.filter((item) => item.action.key !== current.action.key));
                    setOpened(null);
                    setError("");
                  }
                : undefined
            }
            onRefresh={async () => {
              cache.current.delete(current.action.project);
              await onRefresh();
            }}
            onSubmitted={async () => {
              setOpened(null);
              setActions((items) => items.filter((item) => item.action.key !== current.action.key));
              await onRefresh();
            }}
          />,
          document.body,
        )}
    </>
  );
}

function BoardLayoutPreview({ project }: { project: string }) {
  const [preview, setPreview] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    request("asset", { project, path: `${project}/workspace/board-layout-review.png` })
      .then((url) => {
        if (live) setPreview(url);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [project]);
  if (failed) return <p role="alert">展板预览未能打开。请打开回复中的预览文件查看后再确认。</p>;
  if (!preview) return <p role="status">正在加载展板预览…</p>;
  return (
    <img className="board-layout-review" src={preview} alt="待审阅的展板版式" onError={() => setFailed(true)} />
  );
}

function ActionDialog({
  action,
  detail,
  name,
  en,
  error,
  setError,
  preferences,
  close,
  onOpen,
  onDelete,
  onRefresh,
  onSubmitted,
}: {
  action: PendingAction;
  detail: Detail;
  name: string;
  en: boolean;
  error: string;
  setError: (s: string) => void;
  preferences: Snapshot["preferences"];
  close: () => void;
  onOpen: () => void;
  onDelete?: () => void;
  onRefresh: () => Promise<void>;
  onSubmitted: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    title = useRef<HTMLHeadingElement>(null),
    sending = useRef(false);
  const [answers, setAnswers] = useState<Record<number, string>>({}),
    [decisions, setDecisions] = useState<Record<string, string>>({});
  const [note, setNote] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState<"submit" | "recheck" | null>(null);
  const draftKey = `studio.action-draft:${action.key}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey) || "null");
      if (saved) {
        setAnswers(saved.answers || {});
        setDecisions(saved.decisions || {});
        setNote(saved.note || "");
      }
    } catch {
      /* Optional draft cache. */
    }
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    title.current?.focus();
    return () => {
      dialog.current?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  function saveDraft(a: typeof answers, d: typeof decisions, n: string) {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ answers: a, decisions: d, note: n }));
    } catch {
      /* Input remains in memory. */
    }
    setConfirmed(false);
  }
  const complete =
    action.questions.every((_, i) => answers[i]?.trim()) &&
    action.approvals.every((a) => decisions[a.stateKey]);
  const text = actionResponse(action, answers, decisions, note);
  const blocked = useStartBlocked(action.project);
  const model = effectiveModel(preferences);
  const canSubmit =
    !blocked &&
    detail.canStart &&
    detail.nextAction === "resume" &&
    complete &&
    !!text.trim() &&
    confirmed &&
    !busy;
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || sending.current) return;
    sending.current = true;
    setBusy("submit");
    setError("");
    try {
      await request("start", {
        project: action.project,
        message: text,
        executionPolicy: "project_until_user_action",
        responseTo: responseIdentity(detail),
        ...model,
        timeout: 3600,
      });
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        /* No effect on the accepted input. */
      }
      await onSubmitted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }
  async function recheck() {
    if (sending.current) return;
    sending.current = true;
    setBusy("recheck");
    setError("");
    try {
      try {
        for (const job of action.reconciliationJobs) await request("reconcileJob", { job });
      } finally {
        await onRefresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }
  const canReconcile = action.reconciliationJobs.length > 0;
  return (
    <dialog
      ref={dialog}
      className="modal user-action-dialog"
      aria-labelledby="user-action-title"
      aria-describedby="user-action-project"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="modal-heading">
        <div>
          <h2 ref={title} tabIndex={-1} id="user-action-title">
            {action.blocked
              ? en
                ? "Task cannot continue"
                : "任务无法继续"
              : en
                ? "Your action is needed"
                : "需要你处理"}
          </h2>
          <p id="user-action-project">{name}</p>
        </div>
        <button
          className="icon-button"
          aria-label={en ? "Handle later" : "稍后处理"}
          disabled={!!busy}
          onClick={close}
        >
          <X size={20} />
        </button>
      </div>
      <div className="user-action-explanation">
        <AgentMessage text={action.explanation} error={action.blocked} />
      </div>
      {action.questions.some((question) => question.startsWith("展板版式确认：")) && (
        <BoardLayoutPreview project={detail.id} />
      )}
      {!!action.blockers.length && (
        <ul className="user-action-blockers">
          {action.blockers.map((reason) => (
            <li key={reason}>{displayMessage(reason, true)}</li>
          ))}
        </ul>
      )}
      <form onSubmit={submit}>
        {action.questions.map((question, i) => (
          <fieldset key={i}>
            <legend>
              {i + 1}. {question}
            </legend>
            <QuestionAnswer
              question={question}
              number={i + 1}
              value={answers[i] || ""}
              onChange={(value) => {
                const next = { ...answers, [i]: value };
                setAnswers(next);
                saveDraft(next, decisions, note);
              }}
            />
          </fieldset>
        ))}
        {action.approvals.map((a) => (
          <fieldset key={a.stateKey}>
            <legend>
              {en ? "Approval decision" : "审批决定"} · {a.kind}
            </legend>
            <p className="tiny break">
              请求编号：{a.id}
              <br />
              范围校验值：{a.scope_sha256}
            </p>
            <details>
              <summary>{en ? "Review complete scope" : "查看完整审批范围"}</summary>
              <pre>{JSON.stringify(a.scope, null, 2)}</pre>
            </details>
            <label>
              {en ? "Your decision" : "你的决定"}
              <select
                aria-label={`${en ? "Decision" : "审批决定"} ${a.id}`}
                value={decisions[a.stateKey] || ""}
                onChange={(e) => {
                  const next = { ...decisions, [a.stateKey]: e.target.value };
                  setDecisions(next);
                  saveDraft(answers, next, note);
                }}
              >
                <option value="">{en ? "Choose a decision" : "请选择"}</option>
                <option value="批准上述完整范围">{en ? "Approve this scope" : "批准上述范围"}</option>
                <option value="拒绝上述范围">{en ? "Reject this scope" : "拒绝上述范围"}</option>
              </select>
            </label>
          </fieldset>
        ))}
        <label className="user-action-note">
          {en ? "Additional details or operation result" : "补充说明或操作结果"}
          <textarea
            rows={3}
            maxLength={10000}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              saveDraft(answers, decisions, e.target.value);
            }}
            placeholder={
              en
                ? "For software actions, complete them and report the actual result."
                : "需要操作软件时，请按上方要求完成后填写实际结果。"
            }
          />
        </label>
        {canReconcile ? (
          <p className="tiny">
            {en
              ? "The Agent process exited. Verify its completion or interruption record to release the desktop’s startup reservation. Continuing the task requires a separate submission."
              : "原 Agent 进程已退出。核对结束或中断记录后可解除桌面端的启动预留。继续任务需要另行提交。"}
          </p>
        ) : (
          !action.questions.length &&
          !action.approvals.length && (
            <p className="tiny">
              {en
                ? "No question or approval was requested. Review the cause and recheck the task status."
                : "本轮没有待答问题或待审批事项。请查看阻塞原因。重新核对只读取状态。"}
            </p>
          )
        )}
        <p className="tiny">
          {en ? "Resume with" : "恢复模型"} · {model.model || "Codex"} /{" "}
          {model.reasoningEffort || (en ? "Default" : "默认")}
        </p>
        {blocked && (
          <p role="status">
            {en ? "Check the previous request before submitting again." : "上一请求仍待核实，请勿重复提交。"}
          </p>
        )}
        {!!text.trim() && (
          <label className="check">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            {en ? "I checked my response and authorization scope" : "我已核对回答与授权范围"}
          </label>
        )}
        {error && (
          <p role="alert" className="warning-text">
            {error}
          </p>
        )}
        <p className="tiny">
          {en
            ? "Submitting uses the existing Agent resume flow and execution budget. It continues within the confirmed scope."
            : "提交后通过现有执行引擎恢复并持续推进，计入执行预算；审批由启动器核验。"}
        </p>
        {onDelete && (
          <button type="button" disabled={!!busy} onClick={onDelete}>
            {en ? "Delete this reminder" : "删除此提醒"}
          </button>
        )}
        <div className="modal-actions">
          <button type="button" disabled={!!busy} onClick={close}>
            {en ? "Later" : "稍后处理"}
          </button>
          <button type="button" disabled={!!busy} onClick={onOpen}>
            {en ? "View task" : "查看任务"}
          </button>
          <button type="button" disabled={!!busy} onClick={recheck}>
            {busy === "recheck"
              ? en
                ? "Checking…"
                : "核对中…"
              : canReconcile
                ? en
                  ? "Verify run record"
                  : "核对运行记录"
                : en
                  ? "Recheck status"
                  : "重新核对状态"}
          </button>
          <button className="primary" type="submit" disabled={!canSubmit}>
            {busy === "submit"
              ? en
                ? "Submitting…"
                : "提交中…"
              : en
                ? "Submit and continue"
                : "提交并继续任务"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
