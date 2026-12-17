import path from "node:path";
import fs from "node:fs";

export function smokeConfig(env: NodeJS.ProcessEnv, packaged: boolean) {
  const flag = env.COMPETITION_STUDIO_THEME_SMOKE;
  if (flag === undefined) return null;
  if (flag !== "1" || packaged) throw new Error("Theme smoke is development-only");
  const root = env.COMPETITION_STUDIO_THEME_SMOKE_ROOT;
  const theme = env.COMPETITION_STUDIO_THEME_SMOKE_THEME;
  if (!root || !path.isAbsolute(root) || !/^competition-theme-smoke-[a-z0-9-]+$/i.test(path.basename(root)))
    throw new Error("An explicit fresh smoke root is required");
  if (theme !== undefined && theme !== "warm" && theme !== "cool") throw new Error("Invalid fixture theme");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
      fs.realpathSync(root).toLowerCase() !== path.resolve(root).toLowerCase() ||
      fs.readdirSync(root).length) throw new Error("Smoke root must be empty and unredirected");
  return { root: path.resolve(root), theme };
}

export function themeFixture(theme?: string) {
  if (theme !== undefined && theme !== "warm" && theme !== "cool") throw new Error("Invalid fixture theme");
  const prefs: Record<string, unknown> = theme === undefined ? {} : {theme};
  return (op: string, payload: unknown = {}) => {
    if (op === "snapshot") return structuredClone({
      projects: [], jobs: [], doctor: null, runtime: {}, preferences: prefs,
      checkedAt: "2000-01-01T00:00:00Z"
    });
    if (op !== "preferences") throw new Error("Theme smoke rejects " + op);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid fixture payload");
    const values = payload as Record<string, unknown>;
    for (const [key, value] of Object.entries(values)) {
      const valid = key === "theme" ? value === "cool" || value === "warm"
        : key === "selected" ? value === ""
        : key === "page" ? value === "Dashboard"
        : key === "inspector" ? typeof value === "boolean"
        : key === "agentView" ? value === "single"
        : key === "language" ? value === "en" || value === "zh-CN" : false;
      if (!valid) throw new Error("Invalid fixture preference: " + key);
    }
    Object.assign(prefs, values);
    return structuredClone(prefs);
  };
}
