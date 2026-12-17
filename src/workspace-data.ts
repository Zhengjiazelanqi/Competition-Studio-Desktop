import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Detail, Job, Project, ProjectSummary, Snapshot } from "./contracts";
import { request } from "./request";
import { pollAfter } from "./poll";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const hidden = () => typeof document !== "undefined" && document.hidden;
const busy = (job: Job) => ["running", "starting", "UNKNOWN"].includes(job.status);

type Entry = {
  key: string;
  row: Project;
  shown: Project;
  refreshed: number;
  fresh: boolean;
};

function unknown(row: Project, reason: string): Project {
  return {
    ...row,
    status: "UNKNOWN",
    error: reason,
    summary: {
      state: "unknown",
      canStart: false,
      questionCount: 0,
      approvalCount: 0,
      reason,
      checkedAt: new Date().toISOString(),
      needsAttention: false,
    },
  };
}

// Older bridges return full details and don't advertise indexed reads.
async function legacySummary(row: Project, jobs: Job[], fresh: boolean): Promise<Project> {
  const detail = await request("detail", { project: row.id, includeFiles: false }, { fresh });
  if (detail.id !== row.id) throw new Error("项目详情与当前请求不符");
  const latest = detail.conversation?.at(-1);
  const official = detail.official?.value?.latest;
  const status = latest?.status || official?.status || official?.event || row.status;
  const approvalCount = Object.values(detail.state?.approvals || {}).filter(
    (a) => (a as { status?: string })?.status === "pending",
  ).length;
  const questionCount = latest?.response ? latest.questions?.length || 0 : 0;
  const job = jobs.find((j) => j.run === row.id && busy(j));
  const state: ProjectSummary["state"] =
    job?.status === "UNKNOWN"
      ? "verify"
      : job
        ? "running"
        : row.kind === "launcher"
          ? "readonly"
          : detail.official?.ok === false
            ? "unknown"
            : status === "completed"
              ? "completed"
              : status === "invocation_started"
                ? "verify"
                : questionCount || approvalCount || status === "needs_user"
                  ? "action"
                  : status === "blocked" ||
                      status === "invocation_blocked" ||
                      detail.blockers?.length ||
                      latest?.error
                    ? "blocked"
                    : detail.canStart
                      ? "ready"
                      : "unknown";
  return {
    ...row,
    stage: detail.state?.current_stage || row.stage,
    summary: {
      state,
      questionCount,
      approvalCount,
      canStart: !!detail.canStart && ["ready", "action"].includes(state),
      reason:
        detail.blockers?.[0] ||
        latest?.error ||
        row.statusReason ||
        (state === "action" ? latest?.response : "") ||
        official?.message ||
        "",
      checkedAt: new Date().toISOString(),
      needsAttention: ["action", "blocked", "verify"].includes(state),
    },
  };
}

// Each project has an independent in-flight verification. A slow official check
// cannot hold up the local index, or publish after a newer revision or deletion.
export function createWorkspaceReader(show: (value: Snapshot) => void, checking: (busy: boolean) => void) {
  let index: Snapshot | null = null;
  let entries = new Map<string, Entry>();
  let queue: Entry[] = [];
  const active = new Set<Entry>();
  let generation = 0;
  let closed = false;
  function publish() {
    const view = { ...index!, projects: Array.from(entries.values(), (item) => item.shown) };
    show(view);
    return view;
  }
  async function verify(item: Entry) {
    const { row, fresh } = item;
    let project: Project;
    try {
      project =
        index!.workspaceVersion === 2
          ? await request("projectSummary", { project: row.id }, { fresh })
          : await legacySummary(row, index!.jobs, fresh);
      if (project.id !== row.id || !project.summary) throw new Error("未收到对应项目的核验结果");
    } catch (e) {
      project = unknown(row, message(e));
    }
    if (closed || entries.get(row.id) !== item) return;
    item.shown = project;
    item.refreshed = Date.now();
    item.fresh = false;
    publish();
  }
  function pump() {
    if (closed) return;
    while (queue.length && active.size < 3) {
      const item = queue.shift()!;
      active.add(item);
      void verify(item).finally(() => {
        active.delete(item);
        pump();
      });
    }
    checking(queue.length > 0 || active.size > 0);
  }
  async function refresh(fresh = true): Promise<Snapshot> {
    const run = ++generation;
    let snapshot = await request("snapshot", { mode: "index" }, { fresh });
    if (closed || run !== generation) return snapshot;
    if (snapshot.workspaceVersion === 2 && !snapshot.preferences?.modelDefaultsVersion) {
      const preferences = await request("preferences", { modelDefaultsVersion: 2 });
      snapshot = { ...snapshot, preferences };
    }
    if (closed || run !== generation) return snapshot;
    index = snapshot;
    const next = new Map<string, Entry>();
    queue = [];
    for (const row of snapshot.projects) {
      const recent = snapshot.jobs.filter((job) => job.run === row.id);
      const key = JSON.stringify([
        row.indexKey,
        row.status,
        row.updatedAt,
        row.name,
        row.deadline,
        row.deadlineSource,
        recent.map((j) => [j.id, j.status, j.control?.status, j.workerPresence]),
      ]);
      const previous = entries.get(row.id);
      const same = previous?.key === key;
      // A changed revision may arrive while a request for the same id is pending.
      // That request belongs to an older revision even if its IPC payload matches.
      const pendingRevision = Array.from(active).some((entry) => entry.row.id === row.id);
      const item: Entry =
        same && !fresh
          ? previous
          : { key, row, shown: same ? previous.shown : row, refreshed: 0, fresh: fresh || pendingRevision };
      next.set(row.id, item);
      const delay =
        recent.some(busy) || item.shown.summary?.needsAttention || item.shown.summary?.state === "unknown"
          ? 8000
          : 60000;
      if (!active.has(item) && (!item.refreshed || Date.now() - item.refreshed >= delay)) queue.push(item);
    }
    entries = next;
    const selected = snapshot.preferences?.selected;
    queue.sort(
      (a, b) =>
        Number(b.row.id === selected) - Number(a.row.id === selected) ||
        (b.row.updatedAt || "").localeCompare(a.row.updatedAt || ""),
    );
    const view = publish();
    pump();
    return view;
  }
  return {
    refresh,
    close: () => {
      closed = true;
      generation++;
      queue = [];
    },
  };
}

type WorkspaceState = { snapshot: Snapshot | null; loading: boolean; error: string; checking: boolean };
export function useWorkspaceData() {
  const [state, setState] = useState<WorkspaceState>({
    snapshot: null,
    loading: true,
    error: "",
    checking: false,
  });
  const reader = useRef<ReturnType<typeof createWorkspaceReader> | null>(null);
  const attempt = useRef(0);
  const read = useCallback(async (fresh: boolean) => {
    const seq = ++attempt.current;
    try {
      const snapshot = await reader.current!.refresh(fresh);
      if (seq === attempt.current) setState((s) => ({ ...s, loading: false, error: "" }));
      return snapshot;
    } catch (e) {
      if (seq === attempt.current) setState((s) => ({ ...s, loading: false, error: message(e) }));
      throw e;
    }
  }, []);
  const refresh = useCallback(() => read(true), [read]);
  useEffect(() => {
    reader.current = createWorkspaceReader(
      (snapshot) => setState((s) => ({ ...s, snapshot, loading: false })),
      (checking) => setState((s) => (s.checking === checking ? s : { ...s, checking })),
    );
    const poll = () => read(false).catch(() => undefined);
    const stop = pollAfter(poll, () => (hidden() ? 45000 : 8000));
    const visible = () => {
      if (!hidden()) void poll();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      attempt.current++;
      reader.current?.close();
      stop();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [read]);
  return { ...state, refresh };
}

type DetailState = { detail: Detail | null; loading: boolean; filesLoading: boolean; error: string };
const emptyDetail: DetailState = { detail: null, loading: false, filesLoading: false, error: "" };

export function useProjectDetail(key: string, includeFiles: boolean) {
  const [state, setState] = useState<DetailState>(emptyDetail);
  const latest = useRef<Detail | null>(null);
  const generation = useRef(0);
  const read = useCallback(
    async (fresh: boolean): Promise<Detail | null> => {
      if (!key) return null;
      const run = ++generation.current;
      try {
        const detail = await request("detail", { project: key, includeFiles: false }, { fresh });
        if (run !== generation.current) return null;
        if (detail.id !== key) throw new Error("项目详情与当前请求不符");
        if (includeFiles && detail.filesDeferred) {
          const previous = latest.current;
          const pending = { ...detail, files: previous?.id === key ? previous.files : [] };
          latest.current = pending;
          setState({ detail: pending, loading: false, filesLoading: true, error: "" });
          const files = await request("projectFiles", { project: key }, { fresh });
          if (run !== generation.current) return null;
          latest.current = { ...detail, files, filesDeferred: false };
        } else {
          latest.current = detail;
        }
        setState({ detail: latest.current, loading: false, filesLoading: false, error: "" });
        return latest.current;
      } catch (e) {
        if (run !== generation.current) return null;
        setState((s) => ({ ...s, loading: false, filesLoading: false, error: message(e) }));
        throw e;
      }
    },
    [key, includeFiles],
  );
  // A command can finish after its originating tab or project was closed.
  // A retained refresh callback must never invalidate the new project's read.
  const currentRead = useRef<typeof read | null>(null);
  useLayoutEffect(() => {
    currentRead.current = read;
    return () => {
      currentRead.current = null;
      generation.current++;
    };
  }, [read]);
  const refresh = useCallback(() => currentRead.current?.(true) ?? Promise.resolve(null), []);
  useEffect(() => {
    if (latest.current?.id !== key) {
      latest.current = null;
      setState({ ...emptyDetail, loading: !!key, filesLoading: !!key && includeFiles });
    }
    if (!key) return;
    const poll = () => read(false).catch(() => undefined);
    const stop = pollAfter(poll, () => (hidden() ? 60000 : 16000));
    const visible = () => {
      if (!hidden()) void poll();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [key, includeFiles, read]);
  const current =
    state.detail && state.detail.id !== key
      ? { ...emptyDetail, loading: !!key, filesLoading: !!key && includeFiles }
      : state;
  return { ...current, refresh };
}
