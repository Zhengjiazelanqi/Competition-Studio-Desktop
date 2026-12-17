import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Columns2,
  EyeOff,
  FolderInput,
  GitBranch,
  MessageSquarePlus,
  Package,
  Star,
  X,
} from "lucide-react";
import { request } from "./request";
import type { Detail, FileRecord, Project } from "./contracts";
import { useTaskDraft, type CreativeInput, type Region, type ArtRef } from "./task-drafts";
import { useModalFocus } from "./ui";
import "./creative-tools.css";

export type Pair = { project: string; a: FileRecord; b: FileRecord; blind: boolean; swap: boolean };
type Props = {
  project: Project;
  detail: Detail | null;
  files: FileRecord[];
  en: boolean;
  active?: FileRecord;
  region?: Region;
  pair?: Pair;
  compare?: FileRecord;
  setPair: (pair?: Pair) => void;
  onSelect: (f: FileRecord) => void;
  onTask: () => void;
  refresh: () => Promise<unknown>;
  onReveal: (f: FileRecord) => void;
};
type VersionFile = ArtRef & { snapshot?: string; bytes: number };
type Version = {
  id: string;
  parent: string;
  label: string;
  status: string;
  favorite: boolean;
  createdAt: string;
  files: VersionFile[];
  references?: ArtRef[];
  reason?: string;
  review?: NonNullable<Detail["creativeResult"]>["review"];
  feedback: { text: string; status: string; at: string }[];
};
type Book = { versions: Version[]; current: string };
type Note = { id: string; text: string; status: string; superseded?: string };
type Memories = {
  history: { id: string; claim: string; action: string }[];
  excluded: { id: string; reason: string }[];
  preferences: Note[];
  project: Note[];
};
type Bundle = {
  path: string;
  files: number;
  missing: string[];
  recovered: string[];
  sha256: string;
  verified: boolean;
};
type Panel = "compare" | "versions" | "memory" | "delivery" | "assets";
const titles = {
  compare: ["对比", "Compare"],
  versions: ["版本", "Versions"],
  memory: ["记忆", "Memory"],
  delivery: ["交付", "Delivery"],
  assets: ["素材", "Assets"],
};
const statuses: Record<string, string[]> = {
  candidate: ["候选", "Candidate"],
  adopted: ["采用此版", "Adopt"],
  preserve: ["保留方向", "Keep direction"],
  revise: ["继续优化", "Revise"],
  rejected: ["否定此版", "Reject"],
};
const facts: Record<string, string[]> = {
  confirmed: ["已确认", "Confirmed"],
  target: ["设计目标", "Target"],
  measured: ["实测结果", "Measured"],
  rejected: ["已否定", "Rejected"],
  unverified: ["待验证", "Unverified"],
};
const isImage = (f: FileRecord) => !f.frame && /^\.(png|jpe?g)$/i.test(f.ext);
const designFile = (f: FileRecord) =>
  !f.frame &&
  !/\.(jsonl?|log|ya?ml|zip|py|ps1|exe|dll|js|cjs)$/i.test(f.ext) &&
  !/^(agents\.md|prompt\.txt|readme\.md)$/i.test(f.name);
const labelOf = (f: FileRecord) => f.collection || f.phase || f.source;
const asFile = (f: VersionFile): FileRecord => ({
  name: f.name,
  path: f.snapshot || f.path,
  source: f.category,
  bytes: f.bytes,
  ext: "." + f.name.split(".").at(-1)?.toLowerCase(),
  modified: f.sha256,
  assetDigest: f.sha256,
});
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function CreativeReview({
  result,
  en,
  onDraft,
}: {
  result: NonNullable<Detail["creativeResult"]>;
  en: boolean;
  onDraft: (s: string) => void;
}) {
  if (!result.review || !Array.isArray(result.decisions)) return <p>{result.summary}</p>;
  return (
    <section className="creative-review">
      <h2>
        {en ? "Design review" : "设计复核"} · {result.review.reviewer}
      </h2>
      <p>{result.summary}</p>
      {[
        [en ? "Observations" : "观察", result.review.findings],
        [en ? "Kept" : "保留", result.preserved],
        [en ? "Changes" : "变化", result.changed],
        [en ? "Next" : "下一步", result.next_actions],
      ].map(
        ([key, list]) =>
          Array.isArray(list) &&
          list.length > 0 && (
            <div key={String(key)}>
              <strong>{key}</strong>
              <ul>
                {list.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
          ),
      )}
      {result.decisions.map((d) => (
        <fieldset key={d.id}>
          <legend>{d.title}</legend>
          {d.options.map((o) => (
            <button key={o.id} type="button" onClick={() => onDraft(d.title + " · " + o.label)}>
              {o.label} · {o.reason}
            </button>
          ))}
          <small>
            {en ? "Recommendation" : "建议"} · {d.recommendation}
          </small>
        </fieldset>
      ))}
      <small>
        {en ? "Choices only fill a draft. Approval is separate." : "点击选项只起草答复，正式审批需另行确认。"}
      </small>
    </section>
  );
}

function Dialog({
  label,
  close,
  busy,
  children,
}: {
  label: string;
  close: () => void;
  busy: boolean;
  children: React.ReactNode;
}) {
  useModalFocus();
  return createPortal(
    <div
      className="modal-backdrop creative-shade"
      onKeyDown={(e) => {
        if (!busy && e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={label} className="creative-dialog">
        <header>
          <h2>{label}</h2>
          <button onClick={close} disabled={busy} aria-label="关闭 / Close" autoFocus>
            <X size={17} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}
export function CreativeTools(p: Props) {
  const { project, detail, active, compare, pair, region, en } = p;
  const key = project.id;
  const t = (zh: string, eg: string) => (en ? eg : zh);
  const i = Number(en);
  const [panel, setPanel] = useState<Panel>();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(48);
  const [book, setBook] = useState<Book>({ versions: [], current: "" });
  const [selected, setSelected] = useState<string[]>([]);
  const [label, setLabel] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [memory, setMemory] = useState<Memories>();
  const [record, setRecord] = useState({ scope: "project", status: "target", text: "", replaces: "" });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [bundle, setBundle] = useState<Bundle>();
  const [busy, setBusy] = useState(false);
  const { draft, patch } = useTaskDraft(key);
  const alive = useRef(true);
  const epoch = useRef(0);
  const current = book.versions.find((v) => v.id === book.current);
  const branchImage = (v: Version) => v.files.map(asFile).find(isImage);
  const ready = detail?.id === key && detail.creativeEnabled;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const id = ++epoch.current;
    request("creativeState", { project: key })
      .then((state) => {
        if (id === epoch.current) setBook(state);
      })
      .catch((e) => setError(err(e)));
    return () => {
      epoch.current++;
    };
  }, [ready, detail?.history?.[0]?.time, detail?.invocationUsed, detail?.conversation.at(-1)?.status]);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  async function edit(payload: Record<string, unknown>) {
    ++epoch.current;
    const state: Book = await request("creativeEdit", { project: key, id: book.current, ...payload });
    setBook(state);
    setBundle(undefined);
    return state;
  }
  function open(page: Panel) {
    setError("");
    setNotice("");
    setQuery("");
    setLimit(48);
    setCategory("");
    setPanel(page);
    setSelected(active ? [active.path] : []);
    if (page === "memory") void run(async () => setMemory(await request("creativeMemory", { project: key })));
  }
  function chooseVersion(v: Version, show = false) {
    void run(async () => {
      await edit({ op: "select", id: v.id });
      setNote("");
      setLabel("");
      setReason("");
      const image = branchImage(v);
      if (alive.current && image) {
        p.onSelect(image);
        if (show) setPanel(undefined);
      }
      setSelected(v.files.map((f) => f.snapshot || f.path));
    });
  }
  async function attach(
    files: FileRecord[],
    reviewMode: CreativeInput["reviewMode"] = "create",
    version = current,
  ) {
    const paths = files.map((f) => f.path);
    const resolved: ArtRef[] = await request("creativeResolve", { project: key, paths });
    const references = resolved.map((r, j) => {
      if (files[j]?.assetDigest && files[j].assetDigest !== r.sha256)
        throw Error(t("作品已变化，请刷新。", "Artwork changed. Refresh first."));
      return {
        ...r,
        name: files[j].name,
        region: !j && r.path === active?.path && reviewMode !== "blind" ? region : undefined,
      };
    });
    if (!alive.current) return;
    const suggestion =
      reviewMode === "blind"
        ? t("仅按画面比较 A、B，说明各自优缺点、推荐及理由。", "Compare A and B using visual evidence only.")
        : reviewMode === "review"
          ? t(
              "独立评审引用的设计，指出优点、退步和首要改进。只读评审。",
              "Review the attached work independently. Identify regressions and the top priority.",
            )
          : references[0]?.region
            ? t(
                "只调整框选区域，其余部分保持不变。修改要求为 ",
                "Edit only the marked region. Keep the rest unchanged. ",
              )
            : "";
    const same =
      reviewMode === "create" &&
      draft.creative?.reviewMode === "create" &&
      draft.creative.versionId === (version?.id || "");
    const prior = same ? draft.creative!.references.filter((r) => !paths.includes(r.path)) : [];
    if (references.length + prior.length > 16)
      throw Error(t("每次最多引用 16 份作品。", "Attach up to 16 files."));
    patch({
      creative: {
        versionId: version?.id || "",
        label: version?.label || "",
        references: [...references, ...prior],
        reviewMode,
      },
      ...(suggestion ? (draft.message.trim() ? { suggestion } : { message: suggestion }) : {}),
    });
    setPanel(undefined);
    p.onTask();
  }
  useEffect(() => {
    function receive(e: Event) {
      const { project, file } = (e as CustomEvent).detail;
      if (project === key) void run(() => attach([file]));
    }
    window.addEventListener("studio-reference", receive);
    return () => window.removeEventListener("studio-reference", receive);
  });
  if (!ready) return null;
  const picks = panel === "compare" || panel === "versions" || panel === "assets";
  const visible = picks
    ? p.files.filter((f) => (panel === "compare" ? isImage(f) && f.path !== active?.path : designFile(f)))
    : [];
  if (panel === "versions" && current) {
    const catalog = new Set(visible.map((f) => f.path));
    visible.unshift(...current.files.map(asFile).filter((f) => !catalog.has(f.path)));
  }
  const groups = Array.from(new Set(visible.map((f) => f.phase || f.source)));
  const filtered = visible.filter(
    (f) =>
      (!category || category === (f.phase || f.source)) &&
      [f.name, f.phase, f.collection, f.path].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  function compareWith(file: FileRecord) {
    if (active && file.path !== active.path) {
      p.setPair({ project: key, a: active, b: file, blind: false, swap: false });
      setPanel(undefined);
    }
  }
  function save() {
    void run(async () => {
      const state = await edit({ op: "branch", label, text: reason, paths: selected });
      setLabel("");
      setNote("");
      setReason("");
      setNotice(t("已保存新版本", "Saved a new version"));
      const v = state.versions.find((v) => v.id === state.current);
      if (v && alive.current) {
        const file = branchImage(v);
        if (file) p.onSelect(file);
      }
    });
  }
  function importFiles() {
    void run(async () => {
      const rows: FileRecord[] = await request("creativeImport", { project: key });
      if (!rows.length || !alive.current) return;
      setSelected(rows.map((r) => r.path));
      setCategory("创作导入");
      setQuery("");
      setPanel("versions");
      setNotice(t("副本已导入，核对后保存新版本。", "Copies imported. Review and save a new version."));
      await p.refresh();
    });
  }
  const ribbon = (
    <div className="creative-actions">
      <button disabled={busy} onClick={importFiles}>
        <FolderInput size={14} />
        {t("导入副本", "Import copies")}
      </button>
      <input
        type="search"
        value={query}
        placeholder={t("搜索名称、版本或文件夹", "Search files and versions")}
        onChange={(e) => {
          setQuery(e.target.value);
          setLimit(48);
        }}
      />
      <select
        value={category}
        aria-label={t("筛选分类", "Category")}
        onChange={(e) => {
          setCategory(e.target.value);
          setLimit(48);
        }}
      >
        <option value="">{t("全部分类", "All categories")}</option>
        {groups.map((g) => (
          <option key={g}>{g}</option>
        ))}
      </select>
    </div>
  );
  const messages = (
    <>
      {error && (
        <p className="creative-problem" role="alert">
          {error}
          <button onClick={() => setError("")}>
            <X size={12} />
          </button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  );
  const button = (id: Panel, icon: React.ReactNode) => (
    <button disabled={busy} onClick={() => open(id)} title={titles[id][i]}>
      {icon}
      <span>{titles[id][i]}</span>
    </button>
  );
  return (
    <>
      <div className="creative-bar" role="group" aria-label={t("作品操作", "Artwork actions")}>
        {!pair?.blind && (
          <>
            {button("versions", <GitBranch size={15} />)}
            {button("assets", <FolderInput size={15} />)}
            {button("memory", <BookOpen size={15} />)}
            {button("delivery", <Package size={15} />)}
            {active && !compare && button("compare", <Columns2 size={15} />)}
          </>
        )}
        {compare && pair && (
          <>
            <button
              onClick={() =>
                p.setPair({
                  ...pair,
                  blind: !pair.blind,
                  swap: pair.blind ? pair.swap : crypto.getRandomValues(new Uint8Array(1))[0] < 128,
                })
              }
            >
              <EyeOff size={15} />
              {pair.blind ? t("退出盲评", "Reveal") : t("盲评", "Blind review")}
            </button>
            <button onClick={() => p.setPair()}>{t("结束对比", "End comparison")}</button>
          </>
        )}
        {active && project.kind === "run" && (
          <>
            <button
              disabled={busy}
              onClick={() =>
                void run(() =>
                  attach(compare ? [active, compare] : [active], pair?.blind ? "blind" : "review"),
                )
              }
            >
              {t("独立评审", "Review")}
            </button>
            {!pair?.blind && (
              <button
                disabled={busy}
                className="creative-attach"
                onClick={() => void run(() => attach([active]))}
              >
                <MessageSquarePlus size={15} />
                {region ? t("局部修改", "Edit region") : t("引用作品", "Attach")}
              </button>
            )}
          </>
        )}
      </div>
      {!panel && messages}
      {!pair?.blind && book.versions.length > 0 && (
        <div className="creative-strip">
          {book.versions.map((v) => (
            <button
              key={v.id}
              aria-pressed={v.id === book.current}
              title={v.reason || v.label}
              disabled={busy}
              onClick={() => chooseVersion(v, true)}
            >
              {v.favorite ? "★ " : ""}
              {v.label} · {statuses[v.status]?.[i]}
            </button>
          ))}
        </div>
      )}
      {panel && (
        <Dialog
          label={project.name + " · " + titles[panel][i]}
          close={() => {
            setPanel(undefined);
            setNotice("");
          }}
          busy={busy}
        >
          {messages}
          <div className="creative-body">
            {panel === "memory" && (
              <>
                <p>
                  {t(
                    "只保存明确记录。设计目标、实测结果和历史选择分开使用。",
                    "Goals, measurements and historical choices remain distinct.",
                  )}
                </p>
                {detail?.draft?.goal && <p>{detail.draft.goal}</p>}
                <div className="creative-actions">
                  <select
                    aria-label={t("记忆范围", "Scope")}
                    value={record.scope}
                    disabled={!!record.replaces}
                    onChange={(e) => setRecord({ ...record, scope: e.target.value })}
                  >
                    <option value="project">{t("本项目", "Project")}</option>
                    <option value="preference">{t("跨项目偏好", "All projects")}</option>
                  </select>
                  <select
                    aria-label={t("记录类型", "Record type")}
                    value={record.status}
                    onChange={(e) => setRecord({ ...record, status: e.target.value })}
                  >
                    {Object.entries(facts).map(([id, text]) => (
                      <option key={id} value={id}>
                        {text[i]}
                      </option>
                    ))}
                  </select>
                  <input
                    maxLength={1200}
                    placeholder={t("填写一条明确的设计决定", "Record a decision")}
                    value={record.text}
                    onChange={(e) => setRecord({ ...record, text: e.target.value })}
                  />
                  <button
                    disabled={!record.text.trim() || busy}
                    onClick={() =>
                      void run(async () => {
                        setMemory(await request("creativeRemember", { project: key, ...record }));
                        setRecord({ ...record, text: "", replaces: "" });
                      })
                    }
                  >
                    {record.replaces ? t("保存修订", "Save revision") : t("添加", "Add")}
                  </button>
                  {record.replaces && (
                    <button onClick={() => setRecord({ ...record, replaces: "", text: "" })}>
                      {t("取消", "Cancel")}
                    </button>
                  )}
                </div>
                {memory && (
                  <>
                    {(["project", "preferences"] as const).map((scope) =>
                      memory[scope].map((n) => (
                        <div key={n.id} className="creative-row">
                          <small>
                            {scope === "project" ? t("项目", "Project") : t("偏好", "Preference")} ·{" "}
                            {facts[n.status]?.[i]}
                          </small>
                          {n.superseded ? (
                            <del>{n.text}</del>
                          ) : (
                            <>
                              <span>{n.text}</span>
                              <button
                                onClick={() =>
                                  setRecord({
                                    scope: scope === "project" ? "project" : "preference",
                                    status: n.status,
                                    text: n.text,
                                    replaces: n.id,
                                  })
                                }
                              >
                                {t("修订", "Revise")}
                              </button>
                            </>
                          )}
                        </div>
                      )),
                    )}
                    <h3>
                      {t("已核对的专属历史记录", "Verified historical records")} · {memory.history.length}
                    </h3>
                    {memory.history.map((r) => (
                      <div className="creative-record" key={r.id}>
                        <strong>
                          {r.id} · {r.claim}
                        </strong>
                        <p>{r.action}</p>
                      </div>
                    ))}
                    {!!memory.excluded.length && (
                      <details>
                        <summary>
                          {t("未纳入本轮", "Excluded")} · {memory.excluded.length}
                        </summary>
                        {memory.excluded.map((r) => (
                          <p key={r.id}>
                            {r.id} ·{" "}
                            {r.reason === "historical_only"
                              ? t("仅作历史记录", "Historical record only")
                              : r.reason === "official_policy_and_provenance_override"
                                ? t("需重新核对赛事政策和来源", "Check current policy and provenance")
                                : r.reason}
                          </p>
                        ))}
                      </details>
                    )}
                  </>
                )}
              </>
            )}

            {(panel === "versions" || panel === "delivery") && (
              <>
                <div className="creative-actions">
                  <h3>{t("当前版本", "Current version")}</h3>
                  <select
                    disabled={busy || !current}
                    aria-label={t("切换版本", "Switch version")}
                    value={book.current}
                    onChange={(e) => chooseVersion(book.versions.find((v) => v.id === e.target.value)!)}
                  >
                    {!current && <option value="">{t("尚无版本", "No versions")}</option>}
                    {book.versions.map((v, j) => (
                      <option key={v.id} value={v.id}>
                        {j + 1}. {v.label} · {statuses[v.status]?.[i]}
                      </option>
                    ))}
                  </select>
                  {current && (
                    <button
                      aria-pressed={current.favorite}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await edit({ op: "favorite" });
                        })
                      }
                    >
                      <Star size={15} fill={current.favorite ? "currentColor" : "none"} />
                      {t("收藏", "Favorite")}
                    </button>
                  )}
                </div>
                {current && (
                  <>
                    <p>
                      {t("上级版本", "Parent")} ·{" "}
                      {book.versions.find((v) => v.id === current.parent)?.label || t("独立起点", "Root")}　
                      {new Date(current.createdAt).toLocaleString()}　{current.reason}
                    </p>
                    {current.review && (
                      <details>
                        <summary>
                          {t("本版复核", "Version review")} · {current.review.reviewer}
                        </summary>
                        {current.review.findings.map((finding, j) => (
                          <p key={j}>{finding}</p>
                        ))}
                      </details>
                    )}
                    <details open={panel === "delivery"}>
                      <summary>
                        {t("版本文件", "Version files")} · {current.files.length}
                      </summary>
                      {current.files.map((f) => (
                        <div className="creative-row" key={f.path}>
                          <small>{f.category}</small>
                          <span title={f.path}>{f.name}</span>
                          {isImage(asFile(f)) && (
                            <button
                              onClick={() => {
                                p.onSelect(asFile(f));
                                setPanel(undefined);
                              }}
                            >
                              {t("查看", "View")}
                            </button>
                          )}
                          <button disabled={busy} onClick={() => p.onReveal(asFile(f))}>
                            {t("定位", "Reveal")}
                          </button>
                        </div>
                      ))}
                      {current.references?.map((f) => (
                        <p key={f.path}>
                          {t("引用", "Reference")} · {f.name} · {f.sha256.slice(0, 10)}
                        </p>
                      ))}
                    </details>
                  </>
                )}
                {panel === "delivery" && (
                  <>
                    <p>
                      {t(
                        "按所选版本分类导出副本，核对文件内容、缺件及快照恢复情况。赛事规格和投稿资格需单独核验。",
                        "Export the selected version with a file integrity report. Competition eligibility is checked separately.",
                      )}
                    </p>
                    {detail?.retrospective?.missing ? (
                      <p>
                        {t("历史资料库仍缺", "Historical archive missing")} {detail.retrospective.missing}{" "}
                        {t("份原件，以下仅检查本版。", "originals. Only this version is checked.")}
                      </p>
                    ) : null}
                    <button
                      className="primary"
                      disabled={busy || !current?.files.length}
                      onClick={() =>
                        void run(async () => {
                          setBundle(undefined);
                          setBundle(await request("creativeDeliver", { project: key, id: book.current }));
                        })
                      }
                    >
                      <Package size={15} />
                      {t("导出交付包", "Export package")}
                    </button>
                    {bundle && (
                      <div role="status" className="creative-record">
                        <strong>
                          {bundle.verified
                            ? t("文件校验通过", "Files verified")
                            : t("存在缺件", "Missing files")}{" "}
                          · {bundle.files}
                        </strong>
                        {bundle.missing.map((m) => (
                          <p key={m}>
                            {t("缺件", "Missing")} · {m}
                          </p>
                        ))}
                        {bundle.recovered.map((m) => (
                          <p key={m}>
                            {t("已从快照恢复", "Recovered")} · {m}
                          </p>
                        ))}
                        <p>{bundle.path}</p>
                        <p>SHA-256 · {bundle.sha256}</p>
                        <button
                          onClick={() =>
                            p.onReveal({
                              path: bundle.path,
                              name: "ZIP",
                              ext: ".zip",
                              bytes: 0,
                              source: "delivery",
                              modified: "",
                            })
                          }
                        >
                          {t("打开所在文件夹", "Show in folder")}
                          <ArrowUpRight size={14} />
                        </button>
                      </div>
                    )}
                    {!current && (
                      <button onClick={() => open("versions")}>
                        {t("先保存一个版本", "Save a version")}
                      </button>
                    )}
                  </>
                )}
                {panel === "versions" && current && (
                  <>
                    <div className="creative-actions">
                      {["adopted", "preserve", "revise", "rejected"].map((id) => (
                        <button
                          key={id}
                          disabled={busy || (current.status === id && !note.trim())}
                          aria-pressed={current.status === id}
                          onClick={() =>
                            void run(async () => {
                              await edit({ op: "feedback", status: id, text: note });
                              setNote("");
                              setNotice(
                                t(
                                  "已记录设计意见，正式审批保持不变。",
                                  "Design feedback saved separately from approval.",
                                ),
                              );
                            })
                          }
                        >
                          {statuses[id][i]}
                        </button>
                      ))}
                      <button
                        disabled={busy || !current.files.length || project.kind !== "run"}
                        onClick={() =>
                          void run(() => attach(current.files.slice(0, 16).map(asFile), "create", current))
                        }
                      >
                        {t("从此版重做", "Rework this version")}
                        {current.files.length > 16 ? t(" · 前 16 份", " · first 16") : ""}
                      </button>
                    </div>
                    <input
                      maxLength={4000}
                      placeholder={t("填写该版反馈，再选择上方决定", "Feedback on this version")}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    {current.feedback.map((n, j) => (
                      <p key={j}>
                        {statuses[n.status]?.[i]} · {n.text || new Date(n.at).toLocaleString()}
                      </p>
                    ))}
                    <button onClick={() => open("delivery")}>
                      {t("交付中心", "Delivery center")}
                      <ArrowUpRight size={14} />
                    </button>
                  </>
                )}
              </>
            )}
            {picks && (
              <>
                {panel === "versions" && (
                  <>
                    <h3>
                      {current
                        ? t("从当前版本另存分支", "Branch from this version")
                        : t("保存创作起点", "Save a starting point")}
                    </h3>
                    <p>
                      {t(
                        "仅收录勾选的文件。工程、预览和交付图可放在同一版本内。",
                        "Select the source, preview and delivery files to include.",
                      )}
                    </p>
                    <input
                      maxLength={4000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t("这一版改了什么，为什么改（可选）", "What changed and why (optional)")}
                    />
                  </>
                )}
                {panel === "compare" && (
                  <p>{t("选择作品 B，与画布中的 A 并排查看。", "Select artwork B to compare with A.")}</p>
                )}
                {ribbon}
                {panel === "compare" &&
                  book.versions.map((v) => {
                    const pic = branchImage(v);
                    return pic && pic.path !== active?.path ? (
                      <button key={v.id} onClick={() => compareWith(pic)}>
                        {v.label} · {pic.name}
                      </button>
                    ) : null;
                  })}
                <div className="creative-picks">
                  {filtered.slice(0, limit).map((f) => (
                    <div key={f.path} className="creative-row">
                      {panel === "versions" && (
                        <input
                          type="checkbox"
                          aria-label={f.name}
                          checked={selected.includes(f.path)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked ? [...selected, f.path] : selected.filter((x) => x !== f.path),
                            )
                          }
                        />
                      )}
                      <button
                        className="creative-pick"
                        title={f.path}
                        onClick={() => {
                          if (panel === "compare") compareWith(f);
                          else if (panel === "versions")
                            setSelected(
                              selected.includes(f.path)
                                ? selected.filter((x) => x !== f.path)
                                : [...selected, f.path],
                            );
                          else if (isImage(f)) {
                            p.onSelect(f);
                            setPanel(undefined);
                          } else p.onReveal(f);
                        }}
                      >
                        <span>{f.name}</span>
                        <small>{labelOf(f)}</small>
                      </button>
                      {panel !== "compare" && project.kind === "run" && (
                        <button disabled={busy} onClick={() => void run(() => attach([f]))}>
                          {t("引用", "Attach")}
                        </button>
                      )}
                    </div>
                  ))}
                  {!filtered.length && (
                    <p>
                      {t(
                        "没有匹配的素材，可导入本地文件副本。",
                        "No matching files. Import local copies to begin.",
                      )}
                    </p>
                  )}
                  {filtered.length > limit && (
                    <button onClick={() => setLimit(limit + 48)}>
                      {t("加载更多", "More")} · {filtered.length - limit}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          {panel === "versions" && (
            <footer className="creative-actions">
              <input
                aria-label={t("版本名称", "Version name")}
                value={label}
                maxLength={128}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={t("版本名称（可选）", "Version name")}
              />
              <button disabled={busy} onClick={() => setSelected([])}>
                {t("清空选择", "Clear")} · {selected.length}
              </button>
              <button
                disabled={busy || !selected.length || selected.length > 256}
                className="primary"
                onClick={save}
              >
                <Check size={15} />
                {t("保存新版本", "Save version")}
              </button>
            </footer>
          )}
        </Dialog>
      )}
    </>
  );
}
