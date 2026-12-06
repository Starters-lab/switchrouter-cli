import * as fs from "node:fs";
import * as path from "node:path";
import { getConfigDir } from "./config";

export type ManagedHarnessName =
  | "opencode"
  | "claude"
  | "codex"
  | "antigravity"
  | "shell";

export interface HarnessOriginalSnapshot {
  claudeEnv?: {
    ANTHROPIC_BASE_URL: string | null;
    ANTHROPIC_AUTH_TOKEN: string | null;
    ANTHROPIC_MODEL: string | null;
    ANTHROPIC_SMALL_FAST_MODEL: string | null;
    CLAUDE_AUTOCOMPACT_PCT_OVERRIDE?: string | null;
  };
  codexTopLevel?: {
    model: string | null;
    modelProvider: string | null;
  };
  openCodeTopLevel?: {
    model: string | null;
    smallModel: string | null;
    hadSchema: boolean;
  };
  antigravityTopLevel?: {
    modelProvider: string | null;
    model: string | null;
    hadCustomModelsConfig: boolean;
  };
}

export interface ManagedHarnessEntry {
  id: string;
  scope: "project" | "global";
  projectDir?: string;
  harness: ManagedHarnessName;
  label: string;
  targetPath: string;
  existedBefore: boolean;
  configuredAt: string;
  snapshot: HarnessOriginalSnapshot;
}

export interface CliStateManifest {
  version: 1;
  entries: ManagedHarnessEntry[];
}

export function makeEntryId(
  scope: "project" | "global",
  harness: ManagedHarnessName,
  projectDir?: string,
): string {
  const normDir =
    scope === "project" && projectDir ? path.resolve(projectDir) : "global";
  return `${scope}:${normDir}:${harness}`;
}

export function getStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getConfigDir(env), "state.json");
}

export function readCliState(
  env: NodeJS.ProcessEnv = process.env,
): CliStateManifest {
  const statePath = getStatePath(env);
  if (!fs.existsSync(statePath)) {
    return { version: 1, entries: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<
      CliStateManifest
    >;
    if (!Array.isArray(parsed.entries)) {
      return { version: 1, entries: [] };
    }
    return {
      version: 1,
      entries: parsed.entries,
    };
  } catch {
    return { version: 1, entries: [] };
  }
}

export function writeCliState(
  state: CliStateManifest,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const dir = getConfigDir(env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const statePath = getStatePath(env);
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(statePath, 0o600);
  } catch {
    // Ignore chmod on Windows
  }
  return statePath;
}

/**
 * Records a configured harness entry while preserving the original `existedBefore`
 * and `snapshot` if SwitchRouter was already active on that exact (scope, dir, harness),
 * so re-running `sr connect` never overwrites the user's pre-SwitchRouter configuration.
 */
export function recordManagedHarnessInstall(
  entry: Omit<ManagedHarnessEntry, "id" | "configuredAt">,
  env: NodeJS.ProcessEnv = process.env,
): ManagedHarnessEntry {
  const state = readCliState(env);
  const resolvedProjectDir =
    entry.scope === "project" && entry.projectDir
      ? path.resolve(entry.projectDir)
      : undefined;
  const id = makeEntryId(entry.scope, entry.harness, resolvedProjectDir);
  const existingIdx = state.entries.findIndex((e) => e.id === id);

  const saved: ManagedHarnessEntry =
    existingIdx >= 0
      ? {
          ...state.entries[existingIdx],
          label: entry.label,
          targetPath: entry.targetPath,
          projectDir: resolvedProjectDir,
          configuredAt: new Date().toISOString(),
        }
      : {
          ...entry,
          projectDir: resolvedProjectDir,
          id,
          configuredAt: new Date().toISOString(),
        };

  if (existingIdx >= 0) {
    state.entries[existingIdx] = saved;
  } else {
    state.entries.push(saved);
  }
  writeCliState(state, env);
  return saved;
}

export function removeManagedHarnessEntries(
  ids: string[],
  env: NodeJS.ProcessEnv = process.env,
): void {
  const removeSet = new Set(ids);
  const state = readCliState(env);
  state.entries = state.entries.filter((e) => !removeSet.has(e.id));
  writeCliState(state, env);
}
