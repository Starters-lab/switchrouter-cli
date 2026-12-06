import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { deriveAnthropicBaseUrl } from "../config";
import type { HarnessOriginalSnapshot, ManagedHarnessEntry } from "../state";
import type { HarnessInstallOptions, HarnessInstallResult } from "./opencode";
import { backupFileIfExists, parseJsoncObject } from "./utils";

interface AntigravityCustomModelEntry {
  modelName: string;
  label?: string;
  maxTokens?: number;
  toolFormatterType?:
    | "TOOL_FORMATTER_TYPE_NONE"
    | "TOOL_FORMATTER_TYPE_XML"
    | "TOOL_FORMATTER_TYPE_HERMES"
    | "TOOL_FORMATTER_TYPE_LLAMA_3"
    | "TOOL_FORMATTER_TYPE_CHAT_TRANSCRIPT"
    | "TOOL_FORMATTER_TYPE_UNSPECIFIED";
}

const SWITCHROUTER_AGY_MODELS: Array<{
  key: string;
  slug: string;
  label: string;
  maxTokens: number;
}> = [
  {
    key: "switchrouter-auto",
    slug: "switchrouter-auto",
    label: "SwitchRouter Auto",
    maxTokens: 200000,
  },
  {
    key: "switchrouter-code",
    slug: "switchrouter-code",
    label: "SwitchRouter Code",
    maxTokens: 200000,
  },
  {
    key: "switchrouter-deep",
    slug: "switchrouter-deep",
    label: "SwitchRouter Deep",
    maxTokens: 200000,
  },
  {
    key: "switchrouter-fast",
    slug: "switchrouter-fast",
    label: "SwitchRouter Fast",
    maxTokens: 200000,
  },
  {
    key: "switchrouter-free",
    slug: "switchrouter-free",
    label: "SwitchRouter Free",
    maxTokens: 128000,
  },
];

export function getAntigravitySettingsPath(options: {
  homeDir?: string;
}): string {
  const home = options.homeDir || os.homedir();
  return path.join(home, ".gemini", "antigravity-cli", "settings.json");
}

function deriveGeminiApiHost(baseUrl: string): string {
  const root = deriveAnthropicBaseUrl(baseUrl);
  return root.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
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
  const apiHost = deriveGeminiApiHost(options.baseUrl);

  const existingCustomConfig =
    root.customModelsConfig &&
    typeof root.customModelsConfig === "object" &&
    !Array.isArray(root.customModelsConfig)
      ? { ...(root.customModelsConfig as Record<string, unknown>) }
      : {};

  // Antigravity CLI schema: customModelsConfig.customModels is a keyed object
  // (Record<string, CustomModel>), not an array.
  const preservedModels: Record<string, unknown> = {};
  if (
    existingCustomConfig.customModels &&
    typeof existingCustomConfig.customModels === "object" &&
    !Array.isArray(existingCustomConfig.customModels)
  ) {
    for (const [k, v] of Object.entries(
      existingCustomConfig.customModels as Record<string, unknown>,
    )) {
      if (!isSwitchRouterAgyModel(k, v)) {
        preservedModels[k] = v;
      }
    }
  }

  const switchRouterModels: Record<string, AntigravityCustomModelEntry> = {};
  for (const m of SWITCHROUTER_AGY_MODELS) {
    switchRouterModels[m.key] = {
      modelName: `gemini-api://${apiHost}/models/${m.slug}`,
      label: m.label,
      maxTokens: m.maxTokens,
      toolFormatterType: "TOOL_FORMATTER_TYPE_NONE",
    };
  }

  root.modelProvider = "gemini";
  root.model = "SwitchRouter Auto";
  root.customModelsConfig = {
    ...existingCustomConfig,
    customModels: {
      ...switchRouterModels,
      ...preservedModels,
    },
  };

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
        if (!isSwitchRouterAgyModel(k, v)) {
          remaining[k] = v;
        }
      }
      if (Object.keys(remaining).length > 0) {
        cfg.customModels = remaining;
      } else {
        delete cfg.customModels;
      }
    } else if (Array.isArray(cfg.customModels)) {
      delete cfg.customModels;
    }

    if (Object.keys(cfg).length > 0) {
      root.customModelsConfig = cfg;
    } else {
      delete root.customModelsConfig;
    }
  }

  if (!existedBefore && Object.keys(root).length === 0) {
    fs.unlinkSync(targetPath);
    return { restored: true, removedFile: true };
  }

  fs.writeFileSync(targetPath, `${JSON.stringify(root, null, 2)}\n`, "utf8");
  return { restored: true, removedFile: false };
}
