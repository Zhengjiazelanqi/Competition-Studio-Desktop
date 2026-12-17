import { useSyncExternalStore } from "react";

export type Region = { x: number; y: number; w: number; h: number };
export type ArtRef = { name: string; path: string; sha256: string; category: string; region?: Region };
export type CreativeInput = {
  versionId: string;
  label: string;
  references: ArtRef[];
  reviewMode: "create" | "review" | "blind";
};
type Draft = {
  creative?: CreativeInput;
  message: string;
  opinion: string;
  answers: Record<string, string>;
  images: { id: string; name: string }[];
  suggestion: string;
  timeout: number;
};

// Persist editable text and verified project references. Attachment handles,
// approvals, question choices and confirmations stay in this session.
const empty: Draft = { message: "", opinion: "", answers: {}, images: [], suggestion: "", timeout: 3600 };
const session = new Map<string, Draft>();
const listeners = new Set<() => void>();
const draftKey = (project: string) => "studio.designDraft.v1:" + project;
function loadDraft(project: string): Draft {
  try {
    const stored = localStorage.getItem(draftKey(project));
    if (stored) {
      const { message, opinion, creative } = JSON.parse(stored);
      if (
        typeof message === "string" &&
        typeof opinion === "string" &&
        (!creative ||
          (Array.isArray(creative.references) &&
            creative.references.every(
              (r: ArtRef) =>
                r && typeof r.name === "string" && typeof r.path === "string" && typeof r.sha256 === "string",
            )))
      )
        return { ...empty, message, opinion, creative };
    }
  } catch {
    /* Storage may be unavailable. */
  }
  return empty;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useTaskDraft(project: string) {
  if (!session.has(project)) session.set(project, loadDraft(project));
  const current = () => session.get(project) ?? empty;
  const draft = useSyncExternalStore(subscribe, current);
  function patch(update: Partial<Draft>) {
    const next = { ...current(), ...update };
    if (
      !next.message &&
      !next.creative &&
      !next.opinion &&
      !next.images.length &&
      !next.suggestion &&
      next.timeout === 3600 &&
      !Object.keys(next.answers).length
    )
      session.delete(project);
    else session.set(project, next);
    try {
      const { message, opinion, creative } = next;
      if (message || opinion || creative)
        localStorage.setItem(draftKey(project), JSON.stringify({ message, opinion, creative }));
      else localStorage.removeItem(draftKey(project));
    } catch {
      /* The window still keeps the current draft. */
    }
    for (const notify of listeners) notify();
  }
  return { draft, patch };
}

export function questionKey(invocation: string, index: number, question: string) {
  return JSON.stringify([invocation, index, question]);
}
