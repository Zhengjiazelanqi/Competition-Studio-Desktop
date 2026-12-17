import type { Detail, Job } from "./contracts";

export type PendingAction = {
  key: string;
  project: string;
  invocation?: string;
  blocked: boolean;
  questions: string[];
  explanation: string;
  blockers: string[];
  reconciliationJobs: string[];
  approvals: { id: string; kind: string; scope_sha256: string; scope: unknown; stateKey: string }[];
};

// Both response surfaces bind to the exact record that was shown to the user.
export function responseIdentity(detail: Detail) {
  const turn = detail.conversation.at(-1);
  const pending = Object.entries(detail.state?.approvals || {}).filter(
    ([, a]: [string, any]) => a.status === "pending",
  ) as [string, { id: string; scope_sha256: string }][];
  return {
    invocation: turn?.invocation,
    questions: turn?.questions || [],
    approvalIds: Object.fromEntries(pending.map(([k, a]) => [k, a.id])),
    approvalScopes: Object.fromEntries(pending.map(([k, a]) => [k, a.scope_sha256])),
  };
}

export function pendingAction(detail: Detail, jobs: Job[]): PendingAction | null {
  if (
    detail.kind !== "run" ||
    jobs.some(
      (j) =>
        j.run === detail.id &&
        (["starting", "running"].includes(j.status) ||
          (j.status === "UNKNOWN" && j.workerPresence === "alive")),
    )
  )
    return null;
  const latest = detail.conversation.at(-1);
  if (latest?.status === "completed") return null;
  const approvals = Object.entries(detail.state?.approvals || {})
    .filter(([, a]: [string, any]) => a.status === "pending")
    .map(([stateKey, a]: [string, any]) => ({ ...a, stateKey }));
  const questions = latest?.response ? latest.questions : [];
  const blocked = latest?.status === "blocked" || !!detail.blockers.length || !!latest?.error;
  if (!questions.length && !approvals.length && !blocked && latest?.status !== "needs_user") return null;
  const blockers = detail.blockers;
  const reconciliationJobs = jobs
    .filter(
      (j) =>
        j.run === detail.id &&
        j.status === "UNKNOWN" &&
        ["absent", "exited", "reused"].includes(j.workerPresence || ""),
    )
    .map((j) => j.id);
  const key = JSON.stringify([
    detail.id,
    latest?.invocation,
    latest?.status,
    questions,
    approvals.map((a) => [a.stateKey, a.id, a.scope_sha256]).sort(),
    latest?.invocation ? undefined : blockers,
  ]);
  return {
    key,
    project: detail.id,
    invocation: latest?.invocation,
    questions,
    approvals,
    blockers,
    blocked,
    reconciliationJobs,
    explanation: latest?.response || latest?.error || "当前任务无法继续，请检查执行限制。",
  };
}

export function actionResponse(
  action: PendingAction,
  answers: Record<number, string>,
  decisions: Record<string, string>,
  note: string,
) {
  return [
    ...action.questions.map((question, i) => `问题 ${i + 1}：${question}\n回答：${answers[i]?.trim() || ""}`),
    ...action.approvals.map(
      (a) => `针对审批 ${a.id}（scope SHA: ${a.scope_sha256}），我的决定：${decisions[a.stateKey] || ""}`,
    ),
    note.trim() ? `补充说明或操作结果：\n${note.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
