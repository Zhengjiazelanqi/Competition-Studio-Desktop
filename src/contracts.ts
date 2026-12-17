export type Op =
  | "creativeState" | "creativeResolve" | "creativeEdit" | "creativeMemory"
  | "creativeRemember" | "creativeImport" | "creativeDeliver"
  | "archivePreview"
  | "archiveProject"
  | "deleteProject"
  | "snapshot"
  | "projectSummary"
  | "projectFiles"
  | "projectCover"
  | "doctor"
  | "detail"
  | "prepare"
  | "start"
  | "pickTaskImage"
  | "removeTaskImage"
  | "readImageText"
  | "log"
  | "activity"
  | "experience"
  | "experienceReview"
  | "experienceMedia"
  | "inherited"
  | "reconcileJob"
  | "controlJob"
  | "steer"
  | "openProgress"
  | "requestAttention"
  | "boardLibrary"
  | "boardTraining"
  | "boardStatus"
  | "boardGenerate"
  | "boardReview"
  | "boardFeedback"
  | "boardMedia"
  | "boardOpen"
  | "imageSettings"
  | "imageSave"
  | "imageModels"
  | "imageScope"
  | "imageApprovalRequest"
  | "imageApprovalStatus"
  | "imageRegistry"
  | "imageQuote"
  | "imageQuality"
  | "imageBilling"
  | "imageProviderUsage"
  | "imageBenchmarks"
  | "imageReview"
  | "imageHistory"
  | "imagePending"
  | "imageRetry"
  | "imageGenerate"
  | "imagePreview"
  | "imageReveal"
  | "note"
  | "opinion"
  | "deadline"
  | "inspect"
  | "preferences"
  | "models"
  | "import"
  | "asset"
  | "pdfBytes"
  | "text"
  | "reveal"
  | "openRoot"
  | "export";
export type FileRecord = {
  collection?: string;
  phase?: string;
  frame?: boolean;
  cover?: boolean;
  assetDigest?: string;
  path: string;
  name: string;
  ext: string;
  bytes: number;
  modified: string;
  source: string;
};
export type LiveSteering = {
  available: boolean; reason: string; threadId?: string; turnId?: string;
  requests: {id:string;text:string;status:string;message:string;turnId:string}[];
};
export type ProjectSummary = {
  state: "ready" | "action" | "running" | "blocked" | "verify" | "completed" | "readonly" | "unknown";
  canStart: boolean;
  questionCount: number;
  approvalCount: number;
  reason: string;
  checkedAt: string;
  needsAttention: boolean;
};
export type Project = {
  mode?: "competition" | "free" | "continue";
  summary?: ProjectSummary;
  indexKey?: string;
  deadline?: string | null;
  deadlineSource?: "manual" | "official" | "draft" | null;
  deadlineTimezone?: string | null;
  manualDeadline?: string | null;
  id: string;
  kind: "run" | "launcher";
  path: string;
  name: string;
  updatedAt: string | null;
  url?: string;
  status: string;
  stage?: string;
  statusLabel?: string;
  statusReason?: string;
  error?: string;
};
export type Job = {
  versionWarning?: string;
  clientRequestId?: string;
  reconciledAt?: string;
  workerPresence?: 'alive' | 'absent' | 'exited' | 'reused' | 'unknown';
  id: string;
  run: string;
  action: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  pid: number | null;
  exitCode: number | null;
  error?: string;
  model?: string | null;
  reasoningEffort?: string | null;
  mode?: string;
  batchId?: string;
  workType?: string;
  control?: { available: boolean; status: string; reason?: string; pending?: boolean };
};
export const jobDisplayStatus = (job: Job) => job.status === 'UNKNOWN' && job.workerPresence === 'alive' ? 'supervision_lost' : job.status === "running" && job.control?.available && ["paused","control_error"].includes(job.control.status) ? job.control.status : job.status;
export type Snapshot = {
  appVersion?: string;
  workspaceVersion?: 2;
  projects: Project[];
  jobs: Job[];
  doctor: any;
  runtime: Record<string, string>;
  preferences?: {
    selected?: string;
    page?: string;
    inspector?: boolean;
    model?: string;
    reasoningEffort?: string;
    modelDefaultsVersion?: 2;
    previousModel?: string;
    previousEffort?: string;
    agentView?: "single" | "parallel" | "progress";
    theme?: "cool" | "warm";
    language?: "zh-CN" | "en";
  };
  checkedAt: string;
};
export type Detail = {
  creativeEnabled?: boolean;
  creativeResult?: {
    summary:string; review:{status:string; findings:string[]; reviewer:string};
    decisions:{id:string; title:string; recommendation:string; options:{id:string; label:string; reason:string}[]}[];
    changed:string[]; preserved:string[]; next_actions:string[];
  };
  retrospective?: {
    title: string;
    events: { id: string; at: string; role: "user" | "assistant" | "milestone"; text: string }[];
    missing: number;
    report?: string;
  };
  filesDeferred?: boolean;
  id: string;
  kind: string;
  intent: any;
  official: any;
  launcher: any;
  history: any[];
  conversation: {
    invocation: string;
    startedAt: string | null;
    message: string;
    status: string;
    response: string | null;
    questions: string[];
    error: string | null;
    model?: string | null;
    reasoningEffort?: string | null;
  }[];
  blockers: string[];
  canStart: boolean;
  nextAction: string;
  invocationUsed: number | null;
  invocationLimit: number | null;
  previewLimit: number | null;
  previewUsed: null;
  state: any;
  draft: Record<string, string>;
  notes: any[];
  files: FileRecord[];
  parallelBlocker?: string | null;
};
export type WorkspaceOperations = {
  snapshot: {payload?: {mode: "index"}; result: Snapshot};
  projectSummary: {payload: {project: string}; result: Project};
  projectCover: {payload: {project: string}; result: string | null};
  projectFiles: {payload: {project: string}; result: FileRecord[]};
  detail: {payload: {project: string; includeFiles?: boolean}; result: Detail};
  preferences: {
    payload: Omit<NonNullable<Snapshot["preferences"]>, "previousModel" | "previousEffort">;
    result: NonNullable<Snapshot["preferences"]>;
  };
};
declare global {
  interface Window {
    studio: { request: (op: Op, payload?: unknown) => Promise<any> };
  }
}
