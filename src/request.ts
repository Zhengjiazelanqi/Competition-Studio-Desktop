import type { Op, WorkspaceOperations } from "./contracts";
import { useSyncExternalStore } from "react";
import { createStartGate } from "./start-receipt";
import { displayMessage } from "./display-message";

export type RequestIssue = { key: string; operation: string; message: string; observedAt: string };
const issues = new Map<string, RequestIssue>();
const listeners = new Set<() => void>();
export const isConnectionError = (message: string) =>
  /timed?\s*out|timeout|超时|网络|断网|连接.{0,12}(失败|中断|重置|拒绝)|network|\b(econn\w+|enotfound|eai_again)\b|socket hang up|stream.{0,25}(disconnect|closed|reset)|failed to fetch|fetch failed|error sending request|transport error|connection.{0,25}(refused|reset|closed|failed|lost)|reconnecting|正在重连|重连.{0,12}(失败|异常|尝试)|HTTP\s*(429|5\d\d)|TLS.{0,20}(error|failed)/i.test(
    message,
  );
export const requestIssues = () => [...issues.values()];
export const subscribeRequestIssues = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
let gate: ReturnType<typeof createStartGate> | undefined;
let gateFailure: unknown;
const changed = () => listeners.forEach((listener) => listener());
function startGate() {
  if (!gate && !gateFailure) {
    try {
      gate = createStartGate(localStorage, changed, () => crypto.randomUUID());
    } catch (error) {
      gateFailure = error;
    }
  }
  return gate;
}
export function isStartBlocked(project: string): boolean {
  return startGate()?.blocked(project) ?? true;
}
export function useStartBlocked(project: string) {
  return useSyncExternalStore(subscribeRequestIssues, () => isStartBlocked(project));
}

// Only identical, currently running reads share a Promise. Commands, preflight checks,
// and the post-start proof request always cross the bridge independently.
const shareable = new Set<Op>([
  "snapshot",
  "projectSummary",
  "projectFiles",
  "projectCover",
  "asset",
  "models",
  "activity",
  "log",
  "imageHistory",
  "imagePreview",
  "boardStatus",
  "experience",
  "inherited",
]);
const invalidating = new Set<Op>([
  "creativeEdit", "creativeImport", "creativeRemember",
  "archiveProject",
  "deleteProject",
  "prepare",
  "start",
  "import",
  "reconcileJob",
  "controlJob",
  "steer",
  "note",
  "opinion",
  "deadline",
  "boardGenerate",
  "boardReview",
  "boardFeedback",
  "experienceReview",
  "imageGenerate",
  "imageRetry",
  "imageReview",
  "imageSave",
]);
const reads = new Map<string, Promise<unknown>>();
export type RequestOptions = { fresh?: boolean };
function dispatch(op: Op, payload: unknown, fresh: boolean) {
  // A detail read may also reconcile supervision. Only merge the display form
  // while it is running, never a legacy or explicit preflight request.
  const compactDetail = op === "detail" && (payload as { includeFiles?: boolean })?.includeFiles === false;
  if (!shareable.has(op) && !compactDetail) return window.studio.request(op, payload);
  const key = JSON.stringify([op, payload]);
  const previous = reads.get(key);
  if (previous && !fresh) return previous;
  const result = window.studio.request(op, payload).finally(() => {
    if (reads.get(key) === result) reads.delete(key);
  });
  reads.set(key, result);
  return result;
}

export async function request<K extends Op>(
  op: K,
  payload?: K extends keyof WorkspaceOperations ? WorkspaceOperations[K]["payload"] : unknown,
  options: RequestOptions = {},
): Promise<K extends keyof WorkspaceOperations ? WorkspaceOperations[K]["result"] : any> {
  const project = payload && typeof payload === "object" && "project" in payload ? String(payload.project) : "";
  const key = `${op}:${project}`;
  try {
    const bridge = (operation: string, value?: unknown) =>
      window.studio.request(operation as Op, operation === "snapshot" ? { mode: "index" } : value);
    const current = startGate();
    if (op === "start" && !current) throw gateFailure || new Error("Start receipts unavailable");
    if (invalidating.has(op)) reads.clear();
    const result =
      op === "start"
        ? await current!.start((payload || {}) as Record<string, unknown>, bridge)
        : await dispatch(op, payload, !!options.fresh);
    if (op === "snapshot") {
      current?.reconcile(result);
      for (const [issueKey, issue] of issues) {
        if (current && issue.operation === "start" && !current.blocked(issueKey.slice("start:".length))) {
          issues.delete(issueKey);
          changed();
        }
      }
    }
    if (issues.delete(key)) listeners.forEach((listener) => listener());
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      (isConnectionError(message) || (op === "start" && !!startGate()?.blocked(project))) &&
      !message.includes("可在生图历史中重试下载")
    ) {
      issues.set(key, {
        key,
        operation: op,
        message: displayMessage(message, true),
        observedAt: new Date().toISOString(),
      });
      if (issues.size > 12) issues.delete(issues.keys().next().value!);
      listeners.forEach((listener) => listener());
    }
    throw new Error(displayMessage(message, true), { cause: error });
  } finally {
    if (invalidating.has(op)) reads.clear();
    if (op === "preferences") {
      reads.delete(JSON.stringify(["snapshot", undefined]));
      reads.delete(JSON.stringify(["snapshot", { mode: "index" }]));
    }
  }
}
