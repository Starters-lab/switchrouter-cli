import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { HarnessOriginalSnapshot, ManagedHarnessEntry } from "../state";
import type { HarnessInstallOptions, HarnessInstallResult } from "./opencode";
import { backupFileIfExists, parseJsoncObject } from "./utils";

export function getAntigravitySettingsPath(options: {
  homeDir?: string;
}): string {
  const home = options.homeDir || os.homedir();
  return path.join(home, ".gemini", "antigravity-cli", "settings.json");
}

function isSwitchRouterAgyModel(key: string, entry: unknown): boolean {
  if (key.startsWith("switchrouter-")) return true;
  if (!entry || typeof entry !== "object") return false;
  const modelName = (entry as Record<string, unknown>).modelName;
  if (typeof modelName !== "string") return false;
  return (
    modelName.includes("/models/switchrouter-") ||
    modelName.includes("/models/switchrouter/")
  );
}

/**
 * Configures Antigravity CLI (`agy`) to route through SwitchRouter via
 * `modelProvider: "gemini"` + `GEMINI_API_KEY` + `GOOGLE_GEMINI_BASE_URL`.
 *
 * Note: We intentionally avoid writing `customModelsConfig` because Antigravity
 * CLI's executor fails to resolve `MODEL_GOOGLE_GEMINI_INTERNAL_BYOM` for custom
 * entries; built-in Gemini slots route cleanly to `GOOGLE_GEMINI_BASE_URL`.
 */
export function configureAntigravityCli(
  options: HarnessInstallOptions,
): HarnessInstallResult {
  const targetPath = getAntigravitySettingsPath(options);
  const existedBefore = fs.existsSync(targetPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });

  let root: Record<string, unknown> = {};
  if (existedBefore) {
    try {
      root = parseJsoncObject(fs.readFileSync(targetPath, "utf8"));
    } catch {
      root = {};
    }
  }

  const snapshot: HarnessOriginalSnapshot = {
    antigravityTopLevel: {
      modelProvider:
        typeof root.modelProvider === "string" ? root.modelProvider : null,
      model: typeof root.model === "string" ? root.model : null,
      hadCustomModelsConfig: root.customModelsConfig !== undefined,
    },
  };

  const backupPath = backupFileIfExists(targetPath);

  // Clean up any legacy SwitchRouter customModelsConfig entries if present
  if (
    root.customModelsConfig &&
    typeof root.customModelsConfig === "object" &&
    !Array.isArray(root.customModelsConfig)
  ) {
    const cfg = { ...(root.customModelsConfig as Record<string, unknown>) };
    if (
      cfg.customModels &&
      typeof cfg.customModels === "object" &&
      !Array.isArray(cfg.customModels)
    ) {
      const remaining: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(
        cfg.customModels as Record<string, unknown>,
      )) {
        if (!isSwitchRouterAgyModel(k, v)) remaining[k] = v;
      }
      if (Object.keys(remaining).length > 0) {
        cfg.customModels = remaining;
      } else {
        delete cfg.customModels;
      }
    }
    if (Object.keys(cfg).length > 0) {
      root.customModelsConfig = cfg;
    } else {
      delete root.customModelsConfig;
    }
  }

  root.modelProvider = "gemini";
  if (
    typeof root.model !== "string" ||
    root.model.startsWith("SwitchRouter ")
  ) {
    root.model = "Gemini 3.1 Pro (Low)";
  }

  fs.writeFileSync(targetPath, `${JSON.stringify(root, null, 2)}\n`, "utf8");

  return {
    harness: "antigravity",
    label: "Antigravity CLI (agy)",
    targetPath,
    backupPath,
    gitignoreUpdated: false,
    existedBefore,
    snapshot,
  };
}

export function restoreAntigravityCli(entry: ManagedHarnessEntry): {
  restored: boolean;
  removedFile: boolean;
} {
  const { targetPath, existedBefore, snapshot } = entry;
  if (!fs.existsSync(targetPath)) {
    return { restored: false, removedFile: false };
  }

  let root: Record<string, unknown> = {};
  try {
    root = parseJsoncObject(fs.readFileSync(targetPath, "utf8"));
  } catch {
    return { restored: false, removedFile: false };
  }

  const prev = snapshot.antigravityTopLevel;
  if (prev?.modelProvider) {
    root.modelProvider = prev.modelProvider;
  } else {
    delete root.modelProvider;
  }

  if (prev?.model) {
    root.model = prev.model;
  } else {
    delete root.model;
  }

  if (!existedBefore && Object.keys(root).length === 0) {
    fs.unlinkSync(targetPath);
    return { restored: true, removedFile: true };
  }

  fs.writeFileSync(targetPath, `${JSON.stringify(root, null, 2)}\n`, "utf8");
  return { restored: true, removedFile: false };
}
