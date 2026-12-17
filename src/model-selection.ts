import type { Snapshot } from "./contracts";

export interface ExecutionModel {
  model: string;
  reasoningEffort: string;
}

export interface CatalogModel {
  id: string;
  name: string;
  efforts: string[];
}

export interface ModelCatalog {
  models: CatalogModel[];
  defaultModel: string | null;
  defaultEffort: string | null;
  fetchedAt?: string | null;
  warning?: string | null;
}

export const ASTRA: Readonly<ExecutionModel> = {
  model: "gpt-6.3-astra",
  reasoningEffort: "ultra",
};
export const AGENT_LEVELS = ["low", "medium", "high", "xhigh", "max", "ultra"];

// The pre-2.0 preference is a restore point, not the user's current selection.
// Empty strings are meaningful after migration: let Codex make that choice.
export function effectiveModel(preferences: Snapshot["preferences"]): ExecutionModel {
  if (preferences?.modelDefaultsVersion !== 2) return { ...ASTRA };
  return {
    model: preferences.model ?? ASTRA.model,
    reasoningEffort:
      preferences.reasoningEffort ?? (preferences.model === undefined ? ASTRA.reasoningEffort : ""),
  };
}

export function availableLevels(model: CatalogModel | undefined) {
  return model?.efforts.length ? AGENT_LEVELS.filter((level) => model.efforts.includes(level)) : AGENT_LEVELS;
}

export function modelError(choice: ExecutionModel, models: CatalogModel[], en = false) {
  const { model, reasoningEffort } = choice;
  if (model && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model))
    return en ? "Invalid model ID" : "模型标识格式无效";
  if (reasoningEffort && !AGENT_LEVELS.includes(reasoningEffort))
    return en ? "The installed Agent does not support this effort" : "当前 Agent 不支持此推理强度";
  const known = models.find((m) => m.id === model);
  if (known?.efforts.length && reasoningEffort && !known.efforts.includes(reasoningEffort))
    return en ? "Choose a supported reasoning level for this model" : "模型目录未列出该推理强度，请调整";
  return "";
}
