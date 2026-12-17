import { useEffect, useRef, useState } from "react";
import { Cpu, RefreshCw, Undo2 } from "lucide-react";
import type { Snapshot } from "./contracts";
import { request } from "./request";
import {
  availableLevels,
  ASTRA,
  effectiveModel,
  modelError,
  type ExecutionModel,
  type ModelCatalog,
} from "./model-selection";

export { effectiveModel } from "./model-selection";

// Serialize preference writes so a slow reply cannot win over a newer selection.
let savingQueue: Promise<unknown> = Promise.resolve();

export function useModelSettings(
  preferences: Snapshot["preferences"],
  en: boolean,
  onRefresh?: () => Promise<unknown>,
) {
  const [choice, setChoice] = useState(() => effectiveModel(preferences));
  const [custom, setCustom] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const serial = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    request("models", {}, { fresh: refresh > 0 })
      .then((data: ModelCatalog) => {
        if (!live) return;
        setCatalog(data);
        setCatalogError("");
      })
      .catch((error) => {
        if (live) {
          setCatalog(null);
          setCatalogError(String(error));
        }
      });
    return () => {
      live = false;
    };
  }, [refresh]);
  useEffect(() => {
    if (!serial.current) setChoice(effectiveModel(preferences));
  }, [preferences?.modelDefaultsVersion, preferences?.model, preferences?.reasoningEffort]);
  const models = catalog?.models || [];
  const invalid =
    custom && !choice.model ? (en ? "Enter a model ID" : "请输入模型标识") : modelError(choice, models, en);
  function choose(next: ExecutionModel, asCustom = false, persist = true) {
    setChoice(next);
    setCustom(asCustom);
    setSaveError("");
    const id = ++serial.current;
    if (!persist || (asCustom && !next.model) || modelError(next, models, en)) {
      setSaving(false);
      return;
    }
    setSaving(true);
    savingQueue = savingQueue.catch(() => {}).then(() => request("preferences", next));
    savingQueue
      .then(async () => {
        if (id === serial.current) await onRefresh?.();
      })
      .catch((error) => {
        if (mounted.current && id === serial.current) setSaveError(String(error));
      })
      .finally(() => {
        if (mounted.current && id === serial.current) setSaving(false);
      });
  }
  const previous =
    typeof preferences?.previousModel === "string"
      ? {
          model: preferences.previousModel,
          reasoningEffort: preferences.previousEffort || "",
        }
      : null;
  return {
    choice,
    choose,
    previous,
    custom,
    catalog,
    models,
    invalid,
    saving,
    saveError,
    catalogError,
    en,
    reload: () => setRefresh((n) => n + 1),
  };
}

export function ModelSettings({
  settings: s,
  disabled = false,
  management = false,
  compact = false,
}: {
  settings: ReturnType<typeof useModelSettings>;
  disabled?: boolean;
  management?: boolean;
  compact?: boolean;
}) {
  const {
    en,
    choice: { model, reasoningEffort },
    models,
    catalog,
  } = s;
  const known = models.find((m) => m.id === model);
  const levels = availableLevels(known);
  const unsupported = Boolean(reasoningEffort && !levels.includes(reasoningEffort));
  const codex = en ? "Follow Codex" : "跟随 Codex 默认";
  const source = model ? (en ? "Desktop" : "工作台选择") : en ? "Codex settings" : "Codex 配置";
  return (
    <div className="execution-model">
      <div className="model-controls">
        <label>
          {!compact && (en ? "Execution model" : "执行模型")}
          <select
            title={
              compact
                ? (en ? "Execution model" : "执行模型") + " · " + (model || catalog?.defaultModel || codex)
                : undefined
            }
            aria-label={en ? "Execution model" : "执行模型"}
            disabled={disabled}
            value={s.custom ? "__custom__" : model}
            onChange={(event) => {
              const id = event.target.value;
              if (id === "__custom__") s.choose({ model: "", reasoningEffort }, true, false);
              else s.choose({ model: id, reasoningEffort: id ? reasoningEffort : "" });
            }}
          >
            <option value="">
              {codex}
              {catalog?.defaultModel ? " · " + catalog.defaultModel : ""}
            </option>
            {!known && model && <option value={model}>{model}</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {compact ? m.id : m.name + " · " + m.id}
              </option>
            ))}
            <option value="__custom__">{en ? "Custom model ID…" : "手动输入模型标识…"}</option>
          </select>
        </label>
        <label>
          {!compact && (en ? "Reasoning" : "推理强度")}
          <select
            title={
              compact
                ? (en ? "Reasoning" : "推理强度") +
                  " · " +
                  (reasoningEffort || (!model && catalog?.defaultEffort) || codex)
                : undefined
            }
            aria-label={en ? "Reasoning" : "推理强度"}
            value={unsupported ? "__unsupported__" : reasoningEffort}
            disabled={disabled}
            onChange={(event) => s.choose({ model, reasoningEffort: event.target.value }, s.custom)}
          >
            <option value="">
              {codex}
              {!model && catalog?.defaultEffort ? " · " + catalog.defaultEffort : ""}
            </option>
            {unsupported && (
              <option value="__unsupported__" disabled>
                {reasoningEffort} · {en ? "Unsupported" : "不可用"}
              </option>
            )}
            {levels.map((level) => (
              <option value={level} key={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        {s.custom && (
          <label className="model-custom">
            {en ? "Model ID" : "模型标识"}
            <input
              aria-label={en ? "Custom model ID" : "自定义模型标识"}
              value={model}
              placeholder={ASTRA.model}
              disabled={disabled}
              maxLength={128}
              onChange={(e) => s.choose({ model: e.target.value, reasoningEffort }, true, false)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={() => s.choose({ model, reasoningEffort }, true)}
            />
          </label>
        )}
      </div>
      <div className="execution-model-line">
        {!compact && (
          <span>
            <Cpu size={16} />
            {source} · {model || catalog?.defaultModel || codex} /{" "}
            {reasoningEffort || (!model && catalog?.defaultEffort) || codex}
          </span>
        )}
        {s.saving && <span role="status">{en ? "Saving…" : "保存中…"}</span>}
        {(management || model !== ASTRA.model || reasoningEffort !== ASTRA.reasoningEffort) && (
          <button className="link" disabled={disabled} onClick={() => s.choose({ ...ASTRA })}>
            {en ? "Use Astra / ultra" : "使用 Astra / ultra"}
          </button>
        )}
        {s.previous && (
          <button
            className="link"
            disabled={disabled}
            onClick={() => s.choose(s.previous!)}
            title={(s.previous.model || codex) + " / " + (s.previous.reasoningEffort || codex)}
          >
            <Undo2 size={15} />
            {en ? "Restore previous" : "恢复升级前设置"}
          </button>
        )}
        {management && (
          <button className="link" onClick={s.reload}>
            <RefreshCw size={15} />
            {en ? "Reload catalog" : "刷新模型目录"}
          </button>
        )}
      </div>
      <p className="tiny model-hint">
        {!compact &&
          (en
            ? "Applies to new and resumed tasks. Local model listings do not confirm account access."
            : "选择会用于新任务和恢复任务。本机目录不代表账号已获授权。")}
        {catalog?.warning || s.catalogError}
        {management &&
          catalog?.fetchedAt &&
          " · " + (en ? "Catalog updated " : "目录更新 ") + new Date(catalog.fetchedAt).toLocaleString()}
      </p>
      {s.invalid ? (
        <p className="warning-text" role="alert">
          {s.invalid}
        </p>
      ) : (
        model &&
        catalog &&
        !known && (
          <p className="tiny model-unlisted">
            {en
              ? "This model is absent from the local catalog. The requested ID will be sent unchanged."
              : "本机目录未列出此模型，将按指定标识提交。可用性以实际执行结果为准。"}
          </p>
        )
      )}
      {s.saveError && (
        <p className="warning-text" role="alert">
          {en ? "Could not confirm saved preference" : "未确认设置已保存"} · {s.saveError}
          <button className="link" onClick={() => s.choose(s.choice, s.custom)}>
            {en ? "Retry" : "重新保存"}
          </button>
        </p>
      )}
    </div>
  );
}
