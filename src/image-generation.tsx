import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Language } from "./language";
import { request } from "./request";

type Settings = { endpoint: string; model: string; hasKey: boolean };
type GeneratedImage = { id: string; path: string; width?: number; height?: number; model?: string;
  apiElapsedSeconds?: number; approvedMaxCostMinor?: number; currency?: string };
type HistoryImage = GeneratedImage & { createdAt: number };
type PendingImage = { id: string; host: string; createdAt: number };
type ImageScope = { dispatchId: string; scope: Record<string, unknown>;
  selection: { model: string; reason: string; estimated_cost?: string | null; quote_evidence?: string | null;
    reference?: { project: string; path: string; stage: string; sha256: string };
    visualBaseline?: { path: string; sha256: string; kind: string };
    excluded?: Record<string, string> } };
type ApprovalStatus = { approvalId: string; status: string; reason?: string };
const approvalLabels: Record<string, string> = {
  pending: "等待人工审批", approved: "已批准，可发送", rejected: "审批已拒绝",
  consumed: "审批已消费", stale: "审批上下文已变化", mismatched: "审批与当前范围不符",
  blocked: "当前预算或输出条件阻止发送",
};
type PriceQuote = { model: string; operation: string; size: string; currency: string; amountMinor: number;
  evidence: string; recordedAt: number };
type ProviderUsage = {
  status: "ok" | "unsupported"; provider: string; reason?: string; queriedAt?: number; unit?: string | null;
  today?: { requests: number | null; actualCost: string | null };
  models?: Array<{ model: string; requests: number | null; actualCost: string | null }>;
  evidencePath?: string; evidenceSha256?: string;
};
type ImageRegistry = { discoveredAt: number | null; modelPolicy?: { blockedModelPatterns: string[] }; quotes: PriceQuote[]; models: Array<{
  id: string; status: string; userExcluded?: boolean; samples: number; reviewedSamples: number; meanApiSeconds: number | null;
  verifiedSettings: Array<{ operation: string; size: string }>;
}> };
const reviewLabels = {
  geometry: "产品结构", parts: "关键部件", cmf: "材质与 CMF",
  perspective: "透视、比例与阴影", composition: "构图与设计意图",
  defects: "生成缺陷", text: "文字、标注与信息",
};
type ReviewCriteria = Record<string, { score: number | null; note: string }>;
type BillingRow = {
  approvalId: string; model: string; currency: string; actualCostMinor: number | null;
  approvedMaxCostMinor: number; estimatedCostMinor: string | null;
  invoiceLine: string | null; invoiceSha256: string | null; dispatchStatus: string | null;
  providerRequestId: string | null;
};
type ImageBilling = {
  requests: BillingRow[]; currency: string | null; reservedMinor: number; settledMinor: number;
  projectBudgetMinor: number | null;
};
type ImageQuality = {
  technicalIssues?: string[]; sourceId: string | null; apiElapsedSeconds: number;
  billing: BillingRow | null; actualCostMinor: number | null;
  textCheck?: { status: string; language?: string; recognizedLineCount?: number;
    checks: Array<{ expected: string; matched: boolean | null }> } | null;
  reference?: { path: string; stage: string } | null;
  visualBaseline?: { path: string; sha256: string } | null;
  imageSignals?: { meanLuminance: number; nearBlackPercent: number; nearWhitePercent: number;
    edgeVariation?: number; edgeBoundsPercent?: number[] } | null;
  referenceComparison?: { status: string; meanRgbDifferencePercent?: number; protectedRgbDifferencePercent?: number;
    signals?: { edgeOverlapPercent: number | null; alphaSilhouetteOverlapPercent?: number;
      meanRgbChannelShift: number[] } } | null;
  review: { criteria: ReviewCriteria; evidence: string } | null;
  agentReview?: { criteria: ReviewCriteria; evidence: string } | null;
};
type BenchmarkCase = { id: string; revision?: number; task: keyof typeof imageTasks; operation: string; size: string; prompt: string; reference: string };
type BenchmarkResult = {
  caseId: string; caseRevision?: number; conditionSha256: string; model: string; approvalId: string; status: string;
  apiElapsedSeconds: number | null; actualCostMinor: number | null; httpStatus: number | null; currency: string;
  failureReason: string | null; imageId: string | null; size: string; dimensions: [number, number] | null;
  sizeVerified: boolean | null; estimatedCostMinor: string | null; technicalIssues: string[] | null;
  provider: string; operation: string | null; sourceSha256: string | null; maskSha256: string | null;
  designIntent: string | null;
  review: { criteria: ReviewCriteria } | null;
  agentReview: { criteria: ReviewCriteria } | null;
};
type Benchmarks = { cases: BenchmarkCase[]; results: BenchmarkResult[] };

function benchmarkGroups(results: BenchmarkResult[]) {
  const groups = new Map<string, BenchmarkResult[]>();
  for (const row of results) {
    const key = `${row.caseId}:${row.conditionSha256}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

function benchmarkScores(review: BenchmarkResult["review"]) {
  return review && Object.entries(review.criteria).filter(([, row]) => row.score !== null)
    .map(([name, row]) => `${reviewLabels[name as keyof typeof reviewLabels]} ${row.score}/5`).join("、");
}
const technicalLabels: Record<string, string> = {
  size_mismatch: "尺寸与请求不符", uniform_color: "整张图为单色", fully_transparent: "整张图完全透明",
};
const failureLabels: Record<string, string> = {
  timeout: "响应超时", dns: "域名解析失败", connection: "连接失败或中断",
  io: "读取失败", invalid_response: "响应格式不符",
};

const imageTasks = {
  concept: "概念快速探索",
  form: "产品造型探索",
  cmf: "CMF 探索",
  hero: "最终主视觉",
  geometry: "保持产品几何",
  local_edit: "精确局部编辑",
  board_asset: "展板素材",
  board_complex: "复杂展板构图",
};

function baseUrl(endpoint: string) {
  return endpoint.replace(/\/images\/generations\/?$/, "");
}

function defaultModel(ids: string[]) {
  return ids.find((id) => /(?:^|[\/:])(?:gpt-image|dall-e|imagen|flux|seedream|stable-diffusion|sdxl)(?:[-_./:]|$)/i.test(id))
    || (ids.length === 1 ? ids[0] : "");
}

export function ImageGeneration({language}: {language?:Language} = {}) {
  const en = language === "en";
  const [settings, setSettings] = useState<Settings>();
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState("auto");
  const [busy, setBusy] = useState<"save" | "generate" | "models" | "preview" | "retry" | "scope">();
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<GeneratedImage>();
  const [preview, setPreview] = useState("");
  const [history, setHistory] = useState<HistoryImage[]>([]);
  const [pending, setPending] = useState<PendingImage[]>([]);
  const historyPanel = useRef<HTMLDetailsElement>(null);
  const previewPanel = useRef<HTMLElement>(null);
  const errorPanel = useRef<HTMLParagraphElement>(null);
  const previewFailed = useRef(false);
  useEffect(() => {
    if (error && previewFailed.current) {
      errorPanel.current?.focus({ preventScroll: true });
      errorPanel.current?.scrollIntoView({ block: "center", behavior: "instant" });
      previewFailed.current = false;
    }
  }, [error]);
  const [historyError, setHistoryError] = useState("");
  const [source, setSource] = useState<GeneratedImage>();
  const [project, setProject] = useState("");
  const [approvalId, setApprovalId] = useState("");
  const [approvalCheck, setApprovalCheck] = useState<{ key: string; value: ApprovalStatus }>();
  const [currency, setCurrency] = useState("");
  const [maximum, setMaximum] = useState("");
  const [budget, setBudget] = useState("");
  const [plan, setPlan] = useState<ImageScope>();
  const [mode, setMode] = useState<"manual" | "auto">("manual");
  const [task, setTask] = useState<keyof typeof imageTasks>("board_asset");
  const [registry, setRegistry] = useState<ImageRegistry>();
  const [plannedRequest, setPlannedRequest] = useState("");
  const [quality, setQuality] = useState<ImageQuality | null>(null);
  const [criteria, setCriteria] = useState<ReviewCriteria>({});
  const [reviewing, setReviewing] = useState(false);
  const [referencePath, setReferencePath] = useState("");
  const [referenceMode, setReferenceMode] = useState<"image" | "project">("image");
  const [referenceProject, setReferenceProject] = useState("");
  const [quote, setQuote] = useState({ model: "", operation: "generate", size: "auto", currency: "", amount: "", evidence: "" });
  const [quoting, setQuoting] = useState(false);
  const [billing, setBilling] = useState<ImageBilling>();
  const [billingProject, setBillingProject] = useState("");
  const [loadingBilling, setLoadingBilling] = useState(false);
  const [providerUsage, setProviderUsage] = useState<ProviderUsage>();
  const [loadingProviderUsage, setLoadingProviderUsage] = useState(false);
  const [benchmarks, setBenchmarks] = useState<Benchmarks>();
  const [benchmarkId, setBenchmarkId] = useState("");
  const [benchmarkModel, setBenchmarkModel] = useState("");
  const [maskPath, setMaskPath] = useState("");
  const [priority, setPriority] = useState("balanced");
  const [strictGeometry, setStrictGeometry] = useState(false);
  const [modelLimits, setModelLimits] = useState("");
  const [expectedText, setExpectedText] = useState("");
  const benchmark = benchmarks?.cases.find((entry) => entry.id === benchmarkId);
  const needsMask = (benchmark?.task ?? task) === "local_edit";
  const maskSupported = settings?.endpoint === "https://api.openai.com/v1/images/generations";

  const imageRequest = {
    prompt, size, mode, task, source: source?.id, currency: currency.trim().toUpperCase(),
    referencePath: referencePath.trim() || undefined,
    referenceMode: referencePath.trim() || source ? referenceMode : undefined,
    referenceProject: referenceMode === "project" && referencePath.trim() ? referenceProject.trim() || undefined : undefined,
    maskPath: needsMask ? maskPath.trim() || undefined : undefined,
    project: referencePath.trim() ? project.trim() : undefined,
    benchmarkCase: benchmark?.id, benchmarkModel: benchmark ? benchmarkModel : undefined,
    priority: !benchmark && mode === "auto" ? priority : undefined,
    strictGeometry: !benchmark && strictGeometry ? true : undefined,
    allowedModels: !benchmark && modelLimits.trim() ? modelLimits.trim().split(/\r?\n/).map((id) => id.trim()).filter(Boolean) : undefined,
    expectedText: !benchmark && expectedText.trim() ? expectedText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : undefined,
    maxCostMinor: Number(maximum), projectBudgetMinor: Number(budget),
  };
  const requestSignature = JSON.stringify([settings, imageRequest]);
  const currentPlan = plannedRequest === requestSignature ? plan : undefined;
  const approvalKey = JSON.stringify([currentPlan?.dispatchId, project.trim(), approvalId.trim()]);
  const currentApproval = approvalCheck?.key === approvalKey ? approvalCheck.value : undefined;
  const canPlan = !!settings?.hasKey && (benchmark ? !!benchmarkModel : !!prompt.trim())
    && (!needsMask || (maskSupported && !!maskPath.trim() && (!!referencePath.trim() || !!source) && !!project.trim()))
    && /^[A-Z]{3}$/.test(imageRequest.currency)
    && Number.isSafeInteger(imageRequest.maxCostMinor) && Number.isSafeInteger(imageRequest.projectBudgetMinor)
    && imageRequest.maxCostMinor > 0 && imageRequest.projectBudgetMinor >= imageRequest.maxCostMinor;

  async function prepareApproval() {
    setBusy("scope");
    setError("");
    setNotice("");
    setPlan(undefined);
    setApprovalId("");
    setApprovalCheck(undefined);
    try {
      setPlan(await request("imageScope", imageRequest));
      setPlannedRequest(requestSignature);
      setNotice("审批范围已准备。可在此提交申请，或填写已有审批 ID。");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function checkApproval(submit: boolean) {
    if (!currentPlan || !project.trim() || (!submit && !approvalId.trim())) return;
    setBusy("scope");
    setApprovalCheck(undefined);
    setError("");
    try {
      const result: ApprovalStatus = await request(submit ? "imageApprovalRequest" : "imageApprovalStatus", {
        ...imageRequest, project: project.trim(), dispatchId: currentPlan.dispatchId,
        approvalId: approvalId.trim(), expectedScope: currentPlan.scope,
      });
      setApprovalId(result.approvalId);
      setApprovalCheck({ key: JSON.stringify([currentPlan.dispatchId, project.trim(), result.approvalId]), value: result });
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function refreshHistory() {
    try {
      const [images, waiting] = await Promise.all([request("imageHistory"), request("imagePending")]);
      setHistory(images);
      setPending(waiting);
      setHistoryError("");
      return waiting as PendingImage[];
    } catch (reason) {
      setHistoryError((reason as Error).message);
    }
  }

  useEffect(() => {
    void refreshHistory();
    let active = true;
    request("imageSettings").then((value: Settings) => {
      if (!active) return;
      setSettings(value);
      setEndpoint(baseUrl(value.endpoint));
      setModel(value.model);
    }).catch((reason: Error) => { if (active) setError(reason.message); });
    request("imageRegistry").then((value: ImageRegistry) => {
      if (active) setRegistry(value);
    }).catch((reason: Error) => { if (active) setError(reason.message); });
    request("imageBenchmarks").then((value: Benchmarks) => {
      if (active) setBenchmarks(value);
    }).catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, []);

  async function openImage(image: GeneratedImage) {
    setPreview("");
    setQuality(null);
    setCriteria({});
    setResult(image);
    setPreview(await request("imagePreview", { id: image.id }));
    const assessment: ImageQuality | null = await request("imageQuality", { id: image.id, project: project.trim() });
    setQuality(assessment);
    setCriteria(assessment?.review?.criteria ?? {});
  }

  async function submitReview() {
    if (!result || !quality) return;
    setReviewing(true);
    setError("");
    const rows = Object.fromEntries(Object.keys(reviewLabels).map((id) =>
      [id, criteria[id] ?? { score: null, note: "" }]));
    try {
      setQuality(await request("imageReview", { id: result.id, criteria: rows, project: project.trim() }));
      setRegistry(await request("imageRegistry"));
      setBenchmarks(await request("imageBenchmarks"));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setReviewing(false);
    }
  }

  async function refreshBilling() {
    const path = project.trim();
    setLoadingBilling(true);
    setError("");
    setBilling(undefined);
    try {
      setBilling(await request("imageBilling", { project: path }));
      setBillingProject(path);
      setBenchmarks(await request("imageBenchmarks"));
      if (result) setQuality(await request("imageQuality", { id: result.id, project: path }));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setLoadingBilling(false);
    }
  }

  async function refreshProviderUsage() {
    setLoadingProviderUsage(true);
    setProviderUsage(undefined);
    setError("");
    try {
      setProviderUsage(await request("imageProviderUsage"));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setLoadingProviderUsage(false);
    }
  }

  async function submitQuote() {
    setQuoting(true);
    setError("");
    setNotice("");
    try {
      const updated: ImageRegistry = await request("imageQuote", {
        model: quote.model || settings?.model, operation: quote.operation, size: quote.size,
        currency: quote.currency.trim().toUpperCase(), amountMinor: Number(quote.amount), evidence: quote.evidence,
      });
      setRegistry(updated);
      setPlan(undefined);
      setApprovalId("");
      setNotice("模型报价已保存。");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setQuoting(false);
    }
  }

  async function openHistory(id: string) {
    previewFailed.current = false;
    setBusy("preview");
    setSource(undefined);
    setError("");
    try {
      // Benchmark records can outlive the loaded history snapshot. Resolve
      // from fresh history instead of silently returning.
      const image = history.find((item) => item.id === id)
        ?? (await request("imageHistory") as HistoryImage[]).find((item) => item.id === id);
      if (!image) throw new Error("图片文件不存在或已移走，请刷新结果或检查生成图片目录。");
      await openImage(image);
    } catch (reason) {
      previewFailed.current = true;
      setError((reason as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function loadModels() {
    setBusy("models");
    setModels([]);
    setError("");
    setNotice("");
    try {
      const ids: string[] = await request("imageModels", { endpoint, key });
      setModels(ids);
      setModel((current) => current || defaultModel(ids));
      setRegistry(await request("imageRegistry"));
      setBenchmarks(await request("imageBenchmarks"));
      setNotice(ids.length ? `已读取 ${ids.length} 个模型，请选择服务商支持的生图模型。` : "服务商返回了空列表，可手动填写模型 ID。");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy("save");
    setError("");
    setNotice("");
    try {
      let selected = model.trim();
      if (!selected) {
        const ids: string[] = await request("imageModels", { endpoint, key });
        setModels(ids);
        selected = defaultModel(ids);
        if (!selected) {
          setNotice(ids.length ? "请选择一个生图模型后保存。" : "服务商返回了空列表，请手动填写模型 ID。");
          return;
        }
      }
      const value: Settings = await request("imageSave", { endpoint, model: selected, key });
      setSettings(value);
      setProviderUsage(undefined);
      setPlan(undefined);
      setRegistry(await request("imageRegistry"));
      setEndpoint(baseUrl(value.endpoint));
      setModel(value.model);
      setKey("");
      setNotice("API 配置已保存。");
    } catch (reason) {
      setError(String((reason as Error).message));
    } finally {
      setBusy(undefined);
    }
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!currentPlan || currentApproval?.status !== "approved") return;
    setBusy("generate");
    setApprovalCheck(undefined);
    setError("");
    setNotice("");
    try {
      const image: GeneratedImage = await request("imageGenerate", {
        ...imageRequest, dispatchId: currentPlan.dispatchId, project: project.trim(), approvalId: approvalId.trim(),
      });
      setSource(undefined);
      setReferencePath("");
      setMaskPath("");
      setPlan(undefined);
      setApprovalId("");
      setApprovalCheck(undefined);
      await refreshHistory();
      await openImage(image);
      setRegistry(await request("imageRegistry"));
    } catch (reason) {
      setError(String((reason as Error).message));
      if ((await refreshHistory())?.length && historyPanel.current) {
        historyPanel.current.open = true;
      }
    } finally {
      if (benchmark) void request("imageBenchmarks").then(setBenchmarks).catch(() => undefined);
      setBusy(undefined);
    }
  }

  async function retryDownload(id: string) {
    setBusy("retry");
    setError("");
    setNotice("");
    try {
      const image: GeneratedImage = await request("imageRetry", { id });
      setSource(undefined);
      await openImage(image);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      await refreshHistory();
      setBusy(undefined);
    }
  }

  return (
    <section className="image-generation">
      <div className="section-heading">
        <h2>{en ? "Image API" : "API 生图"}</h2>
        <span className="muted">{settings?.hasKey ? (en ? "API settings saved" : "已保存 API 配置") : settings ? (en ? "Setup required" : "待配置") : ""}</span>
      </div>
      {!settings?.hasKey && <p className="muted">{en ? "Enter your provider’s Base URL and API Key. Saving also loads available models." : "填写服务商的 Base URL 和 API Key，保存时会自动读取模型。"}</p>}
      <details>
        <summary>{en ? "API settings" : "生图 API 设置"}</summary>
        <form className="board-form image-form" onSubmit={save}>
          <label>Base URL
            <input type="url" required maxLength={2048} value={endpoint} disabled={!!busy}
              onChange={(e) => { setEndpoint(e.target.value); setModels([]); setModel(""); setNotice(""); }}
              placeholder="https://服务商域名/v1" />
          </label>
          <div className="board-form-grid">
            <label>{en ? "Model ID" : "模型 ID"}
              <input maxLength={256} value={model} disabled={!!busy} placeholder="自动读取，也可手动填写" onChange={(e) => setModel(e.target.value)} />
            </label>
            <label>API Key
              <input type="password" autoComplete="off" maxLength={4096} value={key} disabled={!!busy}
                required={!settings?.hasKey}
                placeholder={settings?.hasKey ? "留空保留已保存的 Key" : undefined}
                onChange={(e) => { setKey(e.target.value); setModels([]); setNotice(""); }} />
            </label>
          </div>
          {models.length > 0 && <label>从服务商列表选择
            <select disabled={!!busy} value={models.includes(model) ? model : ""} onChange={(e) => setModel(e.target.value)}>
              <option value="" disabled>选择模型 ID</option>
              {models.map((id) => {
                const excluded = registry?.models.find((entry) => entry.id === id)?.userExcluded;
                return <option key={id} value={id} disabled={excluded}>{id}{excluded ? "（已禁用）" : ""}</option>;
              })}
            </select>
          </label>}
          <div className="button-group">
            <button type="button" disabled={!!busy || !endpoint.trim()} onClick={loadModels}>
              {en ? (busy === "models" ? "Loading…" : "Load models") : (busy === "models" ? "正在读取…" : "读取模型")}
            </button>
            <button disabled={!!busy} type="submit">{en ? (busy === "save" ? "Saving…" : "Save API settings") : (busy === "save" ? "正在保存…" : "保存 API 设置")}</button>
          </div>
        </form>
      </details>
      <details>
        <summary>{en ? "Models and performance" : "模型能力与性能对比"}</summary>
        {!!registry?.modelPolicy?.blockedModelPatterns.length && <p role="note">
          已保存模型禁用规则：{registry.modelPolicy.blockedModelPatterns.join("、")}。自动选择、手动指定和基准测试均遵守此限制。
        </p>}
        {registry?.discoveredAt ? <p>目录读取于 {new Date(registry.discoveredAt * 1000).toLocaleString("zh-CN")}</p>
          : <p>请保存 API 设置后读取模型目录。</p>}
        {registry?.models.map((entry) => <div key={entry.id}>
          <strong>{entry.id}</strong>{" · "}
          {entry.userExcluded && <span>已按用户要求禁用 · </span>}
          {entry.status === "verified" ? entry.verifiedSettings.map((setting) =>
            `${setting.operation === "edit" ? "图生图" : "文生图"} ${setting.size}`).join("、")
            : entry.status === "missing" ? "模型不可用" : entry.status === "forbidden" ? "权限不足"
              : entry.status === "incompatible" ? "接口不兼容" : "能力待验证"}
          {entry.meanApiSeconds !== null && ` · ${entry.samples} 次样本 · 平均 ${entry.meanApiSeconds.toFixed(1)} 秒`}
          {entry.reviewedSamples > 0 && ` · ${entry.reviewedSamples} 次人工评审`}
        </div>)}
        {registry?.quotes.map((row) => <p key={JSON.stringify([row.model, row.operation, row.size, row.currency])}>
          {row.model} · {row.operation === "edit" ? "图生图" : "文生图"} {row.size} · {row.amountMinor} {row.currency} 最小货币单位
          <br />依据 {row.evidence} · {new Date(row.recordedAt * 1000).toLocaleDateString("zh-CN")}
        </p>)}
        {settings?.hasKey && <details>
          <summary>登记模型报价</summary>
          <div className="board-form-grid">
            <label>报价模型<select value={quote.model || settings.model}
              onChange={(e) => setQuote({ ...quote, model: e.target.value })}>
              {[...new Set([settings.model, ...(registry?.models ?? []).filter((entry) => entry.status !== "missing").map((entry) => entry.id)])]
                .map((id) => <option key={id} value={id}>{id}</option>)}
            </select></label>
            <label>报价操作<select value={quote.operation} onChange={(e) => setQuote({ ...quote, operation: e.target.value })}>
              <option value="generate">文生图</option><option value="edit">图生图</option>
            </select></label>
            <label>报价尺寸<select value={quote.size} onChange={(e) => setQuote({ ...quote, size: e.target.value })}>
              {["auto", "1024x1024", "1536x1024", "1024x1536"].map((value) =>
                <option key={value} value={value}>{value === "auto" ? "服务商默认尺寸" : value}</option>)}
            </select></label>
            <label>报价币种<input maxLength={3} value={quote.currency} onChange={(e) => setQuote({ ...quote, currency: e.target.value })} /></label>
            <label>报价金额（最小货币单位）<input type="number" min={0} value={quote.amount}
              onChange={(e) => setQuote({ ...quote, amount: e.target.value })} /></label>
            <label>报价依据<input maxLength={500} value={quote.evidence} placeholder="价目表、账单项目或报价编号"
              onChange={(e) => setQuote({ ...quote, evidence: e.target.value })} /></label>
          </div>
          <button type="button" disabled={!!busy || quoting || !quote.evidence.trim() || !quote.amount.trim()
            || !/^[a-z]{3}$/i.test(quote.currency.trim()) || !Number.isSafeInteger(Number(quote.amount))}
            onClick={() => void submitQuote()}>保存报价</button>
        </details>}
      </details>
      <form className="board-form image-form generation-request" onSubmit={generate}>
        <details>
          <summary>{en ? "Benchmark tests" : "统一基准测试"}</summary>
          <label>基准用例<select value={benchmarkId} onChange={(e) => {
            setBenchmarkId(e.target.value); setSource(undefined); setReferencePath(""); setPlan(undefined);
          }}>
            <option value="">普通生图任务</option>
            {benchmarks?.cases.map((entry) => <option key={entry.id} value={entry.id}>{imageTasks[entry.task]}</option>)}
          </select></label>
          {benchmark && <>
            <label>基准模型<select value={benchmarkModel} onChange={(e) => setBenchmarkModel(e.target.value)}>
              <option value="">选择 Provider 目录中的模型</option>
              {registry?.models.filter((entry) => entry.status !== "missing").map((entry) =>
                <option key={entry.id} value={entry.id} disabled={entry.userExcluded}>{entry.id}{entry.userExcluded ? "（已禁用）" : ""}</option>)}
            </select></label>
            <p>固定尺寸 {benchmark.size}{benchmark.revision !== undefined && ` · 修订 ${benchmark.revision}`}{benchmark.reference !== "none" && " · 需要产品参考图"}</p>
          </>}
          {benchmarks && !benchmarks.results.length && <p className="muted">获批执行的基准结果将在这里显示。</p>}
          {benchmarkGroups(benchmarks?.results ?? []).map((rows) => {
            const first = rows[0];
            return <section className="image-benchmark-group" key={first.conditionSha256}>
              <h4>{first.caseId}{first.caseRevision !== undefined ? ` · 修订 ${first.caseRevision}` : ""} · {first.size} <code title={first.conditionSha256}>{first.conditionSha256.slice(0, 12)}</code></h4>
              <details>
                <summary>测试条件</summary>
                <p>{first.provider}</p>
                {first.sourceSha256 && <p>参考 SHA-256 <code>{first.sourceSha256}</code></p>}
                {first.maskSha256 && <p>掩膜 SHA-256 <code>{first.maskSha256}</code></p>}
                {first.designIntent && <p>{first.designIntent}</p>}
              </details>
              <div className="table-wrap image-benchmark-scroll" tabIndex={0} role="region" aria-label={`${first.caseId} 基准结果`}>
                <table aria-label={`${first.caseId} 模型对比`}>
                  <thead><tr><th scope="col">模型</th><th scope="col">结果</th><th scope="col">API 耗时</th>
                    <th scope="col">费用</th><th scope="col">评审</th></tr></thead>
                  <tbody>{rows.map((row) => <tr key={row.approvalId}>
                    <th scope="row" title={row.approvalId}>{row.model}</th>
                    <td>{row.status === "verified_image"
                      ? row.sizeVerified === false ? "已出图，尺寸不符" : "已出图"
                      : row.httpStatus ? `HTTP ${row.httpStatus}`
                        : row.failureReason ? failureLabels[row.failureReason] ?? "请求失败" : "结果待核对"}
                      {row.dimensions && <div>{row.dimensions.join(" × ")}</div>}
                      {row.technicalIssues?.filter((issue) => issue !== "size_mismatch").map((issue) =>
                        <div key={issue}>{technicalLabels[issue] ?? issue}</div>)}
                      {row.imageId && history.some((entry) => entry.id === row.imageId) &&
                        <button type="button" disabled={!!busy} onClick={() => void openHistory(row.imageId!)}>查看图片</button>}
                    </td>
                    <td>{row.apiElapsedSeconds === null ? "未知" : `${row.apiElapsedSeconds.toFixed(1)} 秒`}</td>
                    <td>{row.estimatedCostMinor === null ? "估算未知" : `估算 ${row.estimatedCostMinor}`}
                      <div>{row.actualCostMinor === null ? "待对账" : `实际 ${row.actualCostMinor}`}</div>
                      <small>{row.currency} 最小货币单位</small></td>
                    <td>{benchmarkScores(row.review) || "待人工评审"}
                      {row.agentReview && <div>Agent · {benchmarkScores(row.agentReview) || "未评分"}</div>}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </section>;
          })}
        </details>
        <fieldset className="generation-group">
        <legend>{en ? "Image request" : "图像内容"}</legend>
        <div className="board-form-grid">
          <label>{en ? "Model selection" : "模型选择"}
            <select disabled={!!benchmark} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="manual">{en ? "Manual" : "手动指定"}</option>
              <option value="auto">{en ? "Automatic (recommended)" : "自动选择（推荐）"}</option>
            </select>
          </label>
          <label>{en ? "Task" : "图像任务"}
            <select disabled={!!benchmark} value={benchmark?.task ?? task} onChange={(e) => setTask(e.target.value as typeof task)}>
              {Object.entries(imageTasks).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>
        {!benchmark && <details>
          <summary>{en ? "Selection criteria" : "选型约束"}</summary>
          {mode === "auto" && <label>选型优先项<select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="balanced">按任务平衡</option>
            <option value="material">材质与 CMF</option>
            <option value="composition">构图</option>
            <option value="speed">生成速度</option>
            <option value="cost">费用</option>
          </select></label>}
          <label><input type="checkbox" checked={strictGeometry} onChange={(e) => setStrictGeometry(e.target.checked)} />
            要求保持已批准几何</label>
          <label>仅允许这些模型 ID<textarea rows={2} value={modelLimits} onChange={(e) => setModelLimits(e.target.value)}
            placeholder="每行一个精确 ID，留空使用目录范围" /></label>
        </details>}
        {source && <div className="button-group">
          <span>原图 <code>{source.id}</code></span>
          <button type="button" disabled={!!busy} onClick={() => setSource(undefined)}>取消修改</button>
        </div>}
        <label>{en ? (source ? "Edit instructions" : "Image prompt") : (source ? "修改要求" : "生图提示词")}
          <textarea rows={3} required readOnly={!!benchmark} maxLength={12000} value={benchmark?.prompt ?? prompt} onChange={(e) => setPrompt(e.target.value)}
            placeholder={source ? "描述要修改和保留的内容" : "描述主体、使用场景、构图和光线"} />
        </label>
        {!benchmark && <details>
          <summary>预期文字核验</summary>
          <label>预期文字<textarea rows={2} maxLength={6040} value={expectedText} onChange={(e) => setExpectedText(e.target.value)}
            placeholder="每行输入一条要在出图中检查的文字" /></label>
        </details>}
        </fieldset>
        <fieldset className="generation-group">
        <legend>{en ? "Reference and mask" : "参考图与掩膜"}</legend>
        <label>参考方式<select value={referenceMode} disabled={!!busy || !!source} onChange={(e) => setReferenceMode(e.target.value as "image" | "project")}>
          <option value="image">图片／草图基线（推荐）</option>
          <option value="project">已通过项目参考（高级）</option>
        </select></label>
        <label>{referenceMode === "image" ? "产品参考图绝对路径" : "项目参考图绝对路径"}
          <input value={referencePath} disabled={!!busy || !!source} onChange={(e) => setReferencePath(e.target.value)}
            placeholder={referenceMode === "image" ? "产品照片、草图或概念图；以本次审批确认图片基线" : "Launcher 已通过的形体或 CMF 阶段渲染图"} />
        </label>
        {referenceMode === "project" && !!referencePath.trim() && <label>参考图所属 Launcher 项目（可选）
          <input value={referenceProject} disabled={!!busy || !!source} onChange={(e) => setReferenceProject(e.target.value)}
            placeholder="留空使用费用项目；填写其他项目时只读核验其已通过参考图" />
        </label>}
        {needsMask && <label>PNG 掩膜绝对路径
          <input value={maskPath} disabled={!!busy || !maskSupported} onChange={(e) => setMaskPath(e.target.value)} />
          {!maskSupported && <span>当前 Provider 的掩膜接口尚无兼容证据。</span>}
        </label>}
        </fieldset>
        <fieldset className="generation-group generation-approval">
        <legend>{en ? "Budget and approval" : "费用与审批"}</legend>
        <label>{en ? "Launcher project path" : "Launcher 项目绝对路径"}
          <input value={project} onChange={(e) => setProject(e.target.value)} />
        </label>
        <div className="board-form-grid">
          <label>{en ? "Currency" : "币种"}<input value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={3} placeholder="USD" /></label>
          <label>{en ? "Per-request limit (minor units)" : "单次费用上限（最小货币单位）"}<input type="number" min={1} value={maximum} onChange={(e) => setMaximum(e.target.value)} /></label>
          <label>{en ? "Project budget (minor units)" : "项目预算（最小货币单位）"}<input type="number" min={1} value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
        </div>
        {currentPlan && <>
          <p>{imageTasks[benchmark?.task ?? task]} · {currentPlan.selection.model} · {currentPlan.selection.reason}</p>
          <p className="estimated-cost">预计费用 {currentPlan.selection.estimated_cost ?? "待确认"} · 审批上限 {maximum}（{currency.toUpperCase()} 最小货币单位）</p>
          {currentPlan.selection.reference && <p className="image-reference-evidence">
            只读参考项目 {currentPlan.selection.reference.project} · 已通过 {currentPlan.selection.reference.stage === "shape_validation" ? "形体验证" : "CMF 展示"}
            <br />参考图 {currentPlan.selection.reference.path} · SHA-256 {currentPlan.selection.reference.sha256}
          </p>}
          {currentPlan.selection.visualBaseline && <p className="image-reference-evidence">
            图像结构对照基线 {currentPlan.selection.visualBaseline.path} · SHA-256 {currentPlan.selection.visualBaseline.sha256}
            <br />仅按图片核对外观和结构，不作工程几何结论。此图片基线随本次请求审批确认。
          </p>}
          {currentPlan.selection.quote_evidence && <p>报价依据 {currentPlan.selection.quote_evidence}</p>}
          {!!Object.keys(currentPlan.selection.excluded ?? {}).length && <details>
            <summary>候选排除依据</summary>
            {Object.entries(currentPlan.selection.excluded ?? {}).map(([id, reason]) =>
              <p key={id}>{id} · {reason}</p>)}
          </details>}
          <label>Launcher 审批范围<textarea readOnly rows={4} value={JSON.stringify(currentPlan.scope, null, 2)} /></label>
          <div className="board-form-grid">
            <label>生图审批 ID<input value={approvalId} onChange={(e) => setApprovalId(e.target.value)} /></label>
          </div>
          <div className="button-group">
            <button type="button" disabled={!!busy || !project.trim()} onClick={() => void checkApproval(true)}>{en ? "Request approval from Launcher" : "向 Launcher 申请审批"}</button>
            <button type="button" disabled={!!busy || !project.trim() || !approvalId.trim()}
              onClick={() => void checkApproval(false)}>{en ? "Refresh approval" : "刷新审批状态"}</button>
          </div>
          {currentApproval && <p aria-live="polite">{approvalLabels[currentApproval.status] ?? "审批状态未知"}
            {currentApproval.reason && ` · ${currentApproval.reason}`}</p>}
        </>}
        </fieldset>
        <div className="button-group generation-actions">
          <select aria-label={en ? "Image size" : "生图尺寸"} disabled={!!benchmark} value={benchmark?.size ?? size} onChange={(e) => setSize(e.target.value)}>
            <option value="auto">{en ? "Provider default" : "服务商默认尺寸"}</option>
            <option value="1024x1024">1024 × 1024</option>
            <option value="1536x1024">1536 × 1024</option>
            <option value="1024x1536">1024 × 1536</option>
          </select>
          <button type="button" disabled={!!busy || !canPlan} onClick={() => void prepareApproval()}>
            {en ? (busy === "scope" ? "Preparing…" : "Prepare approval scope") : (busy === "scope" ? "正在准备…" : "准备审批范围")}
          </button>
          <button className="primary" type="submit" disabled={!!busy || !canPlan || !currentPlan || currentApproval?.status !== "approved"}>
            {en ? (busy === "generate" ? "Generating…" : source ? "Generate edit" : "Generate image") : (busy === "generate" ? "正在生成…" : source ? "生成修改版" : "生成图片")}
          </button>
        </div>
      </form>
      <details>
        <summary>{en ? "Project image costs" : "项目图像费用"}</summary>
        <button type="button" disabled={!!busy || loadingBilling || !project.trim()} onClick={() => void refreshBilling()}>
          {loadingBilling ? "正在读取…" : "读取项目账单"}
        </button>
        {billing && billingProject === project.trim() && (billing.requests.length ? <>
          <p>项目预算 {billing.projectBudgetMinor} · 未结算预留 {billing.reservedMinor} · 已结算 {billing.settledMinor}（{billing.currency} 最小货币单位）</p>
          {billing.requests.map((row) => <p key={row.approvalId}>
            {row.model} · {row.approvalId} · 预计 {row.estimatedCostMinor ?? "待确认"} · 上限 {row.approvedMaxCostMinor}
            {row.actualCostMinor === null ? " · 待对账" : ` · 实际费用 ${row.actualCostMinor}`}
            {row.invoiceLine && <span title={row.invoiceSha256 ?? undefined}> · 账单行 {row.invoiceLine}</span>}
            {row.providerRequestId && ` · 服务商请求 ID ${row.providerRequestId}`}
            {row.dispatchStatus === "dispatch_attempted_outcome_unknown" && " · 请求结果待核对"}
          </p>)}
        </> : <p>此项目没有图像 API 交接记录。</p>)}
      </details>
      <details>
        <summary>{en ? "Provider usage" : "服务商用量核对"}</summary>
        <button type="button" disabled={!!busy || loadingProviderUsage || !settings?.hasKey} onClick={() => void refreshProviderUsage()}>
          {loadingProviderUsage ? "正在查询用量…" : "查询服务商用量"}
        </button>
        {providerUsage?.status === "unsupported" && <p>{providerUsage.reason}</p>}
        {providerUsage?.status === "ok" && <>
          <p title={providerUsage.provider}>已保存服务商 · 查询于 {providerUsage.queriedAt ? new Date(providerUsage.queriedAt * 1000).toLocaleString("zh-CN") : "未知时间"} · 服务商声明单位 {providerUsage.unit ?? "未知"}</p>
          <p>今日请求 {providerUsage.today?.requests ?? "未知"} 次 · 实际费用原值 {providerUsage.today?.actualCost ?? "未知"}</p>
          <p>统计覆盖当前 API Key，可能包含其他项目。以下为服务商累计值，未换算币种；单次费用须结合账单证据在 Launcher 核对结算。</p>
          <div className="table-wrap image-benchmark-scroll" tabIndex={0} role="region" aria-label="服务商用量查询结果">
            <table aria-label="服务商模型用量汇总">
              <thead><tr><th scope="col">模型</th><th scope="col">累计请求</th><th scope="col">累计实际费用原值</th></tr></thead>
              <tbody>{providerUsage.models?.map((row, index) => <tr key={`${row.model}-${index}`}>
                <th scope="row">{row.model}</th><td>{row.requests ?? "未知"}</td><td>{row.actualCost ?? "未知"}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <details><summary>用量查询证据</summary>
            <p>{providerUsage.evidencePath}</p><p>SHA-256 {providerUsage.evidenceSha256}</p>
          </details>
        </>}
      </details>
      <div role="status">{busy === "generate" ? "等待服务商返回图片" : busy === "retry" ? "正在重新下载图片…" : busy === "preview" ? "正在加载图片预览…" : notice}</div>
      {error && <p className="alert error" role="alert" ref={errorPanel} tabIndex={-1}>{error}</p>}
      <details ref={historyPanel} onToggle={(event) => { if (event.currentTarget.open) void refreshHistory(); }}>
        <summary>生图历史（{history.length}）</summary>
        {historyError && <p className="alert error" role="alert">{historyError}</p>}
        {pending.map((item) => <div className="button-group" key={item.id}>
          <span>待下载 · {new Date(item.createdAt * 1000).toLocaleString("zh-CN")} · {item.host}</span>
          <button type="button" disabled={!!busy} onClick={() => void retryDownload(item.id)}>重试下载</button>
        </div>)}
        {history.length > 0 ? (
          <label className="image-form">查看历史图片
            <select disabled={!!busy} value={result?.id || ""} onChange={(e) => void openHistory(e.target.value)}>
              <option value="" disabled>选择图片</option>
              {history.map((image) => <option key={image.id} value={image.id}>
                {new Date(image.createdAt * 1000).toLocaleString("zh-CN")} · {image.id}
              </option>)}
            </select>
          </label>
        ) : <p className="muted">生成的图片会显示在这里。</p>}
      </details>
      {result && <figure className="generated-image" ref={previewPanel} tabIndex={-1} aria-label="图片预览">
        {preview && <img src={preview} alt="生图预览" onLoad={() => {
          previewPanel.current?.focus({ preventScroll: true });
          previewPanel.current?.scrollIntoView({ block: "start", behavior: "instant" });
        }} onError={() => {
          previewFailed.current = true;
          setError("图片预览加载失败，请在文件夹中检查原图后重试。");
        }} />}
        <figcaption className="button-group">
          <span title={result.path}>{result.id}</span>
          {result.width && <span>{result.width} × {result.height}</span>}
          <button type="button" disabled={!!busy || !preview}
            onClick={() => { setReferencePath(""); setReferenceMode("image"); setSource(result); setPrompt(""); }}>
            以此图继续修改
          </button>
          <button type="button" title={result.path}
            onClick={() => request("imageReveal", { id: result.id }).catch((reason: Error) => setError(reason.message))}>
            在文件夹中显示
          </button>
        </figcaption>
      </figure>}
      {quality && <details>
        <summary>技术检查与视觉评审</summary>
        <p>API 耗时 {quality.apiElapsedSeconds.toFixed(1)} 秒 · {quality.actualCostMinor === null
          ? "实际费用待对账" : `实际费用 ${quality.actualCostMinor} ${quality.billing?.currency} 最小货币单位`} · {quality.review ? "已保存人工评审" : "待人工评审"}</p>
        {quality.billing?.invoiceLine && <p title={quality.billing.invoiceSha256 ?? undefined}>账单行 {quality.billing.invoiceLine}</p>}
        {quality.technicalIssues && <p>{quality.technicalIssues.length
          ? quality.technicalIssues.map((id) => technicalLabels[id] ?? id).join("、")
          : "图像已解码，尺寸、单色和全透明检查未发现问题。"}</p>}
        {quality.imageSignals && <p>平均亮度 {quality.imageSignals.meanLuminance}/255 · 近黑 {quality.imageSignals.nearBlackPercent}%
          · 近白 {quality.imageSignals.nearWhitePercent}%
          {quality.imageSignals.edgeVariation !== undefined && ` · 边缘变化 ${quality.imageSignals.edgeVariation}`}</p>}
        {quality.imageSignals?.edgeBoundsPercent && <p>边缘范围（左、上、右、下） {quality.imageSignals.edgeBoundsPercent.join("%、")}%</p>}
        {quality.sourceId && <p>原图 {quality.sourceId}</p>}
        {quality.reference && <p title={quality.reference.path}>项目参考图 {quality.reference.path.split(/[\\/]/).at(-1)}</p>}
        {quality.visualBaseline && <p title={quality.visualBaseline.sha256}>图像结构基线 {quality.visualBaseline.path.split(/[\\/]/).at(-1)} · 按参考图片评审</p>}
        {quality.referenceComparison?.status === "measured" &&
          <p>缩略图 RGB 平均差异 {quality.referenceComparison.meanRgbDifferencePercent}%，几何保持待按参考图评审。</p>}
        {quality.referenceComparison?.protectedRgbDifferencePercent !== undefined &&
          <p>掩膜保护区域 RGB 平均差异 {quality.referenceComparison.protectedRgbDifferencePercent}%</p>}
        {quality.referenceComparison?.signals && <p>
          RGB 通道均值偏移 {quality.referenceComparison.signals.meanRgbChannelShift.join("、")}
          {quality.referenceComparison.signals.edgeOverlapPercent !== null &&
            ` · 边缘重合 ${quality.referenceComparison.signals.edgeOverlapPercent}%`}
          {quality.referenceComparison.signals.alphaSilhouetteOverlapPercent !== undefined &&
            ` · Alpha 轮廓重合 ${quality.referenceComparison.signals.alphaSilhouetteOverlapPercent}%`}
        </p>}
        {quality.textCheck && <div>
          <p>文字核验 {quality.textCheck.status === "recognized"
            ? `· Windows OCR（${quality.textCheck.language}）检测到 ${quality.textCheck.recognizedLineCount} 行`
            : quality.textCheck.status === "too_large" ? "· 图像超出 OCR 尺寸限制"
              : quality.textCheck.status === "timeout" ? "· OCR 超时" : "· OCR 不可用"}</p>
          {quality.textCheck.checks.map((line) => <p key={line.expected}>{line.expected} · {
            line.matched ? "已识别" : line.matched === false ? "未识别到，待复核" : "待复核"}</p>)}
        </div>}
        {quality.agentReview && <details>
          <summary>Agent 视觉评审</summary>
          {Object.entries(quality.agentReview.criteria).map(([id, row]) => <p key={id}>
            {reviewLabels[id as keyof typeof reviewLabels]} · {row.score === null ? "未评" : `${row.score}/5`}
            {row.note && ` · ${row.note}`}
          </p>)}
          <p title={quality.agentReview.evidence}>证据记录 {quality.agentReview.evidence.split(/[\\/]/).at(-1)}</p>
        </details>}
        <p>分数为 0 至 5 分，5 分表示充分满足要求。无法从图像或参考资料判断时选择未评。</p>
        {Object.entries(reviewLabels).map(([id, label]) => {
          const row = criteria[id] ?? { score: null, note: "" };
          return <div className="board-form-grid" key={id}>
            <label>{label}<select value={row.score ?? ""} onChange={(e) => {
              const score = e.target.value === "" ? null : Number(e.target.value);
              setCriteria((previous) => ({ ...previous, [id]: { ...row, score } }));
            }}>
              <option value="">未评</option>
              {[0, 1, 2, 3, 4, 5].map((score) => <option key={score} value={score}>{score}</option>)}
            </select></label>
            <label>{label}观察依据<input value={row.note} maxLength={500} onChange={(e) => {
              const note = e.target.value;
              setCriteria((previous) => ({ ...previous, [id]: { ...row, note } }));
            }} /></label>
          </div>;
        })}
        <button type="button" disabled={!!busy || reviewing || !Object.values(criteria).some((row) => row.score !== null)
          || Object.values(criteria).some((row) => row.score !== null && !row.note.trim())}
          onClick={() => void submitReview()}>保存视觉评审</button>
      </details>}
    </section>
  );
}
