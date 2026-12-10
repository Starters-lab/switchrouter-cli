import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { HarnessOriginalSnapshot, ManagedHarnessEntry } from "../state";
import {
  backupFileIfExists,
  ensureGitignoreEntries,
  extractLeadingJsoncHeader,
  parseJsoncObject,
} from "./utils";

export interface HarnessInstallOptions {
  apiKey: string;
  baseUrl: string;
  projectDir?: string;
  homeDir?: string;
  defaultModel?: string;
  fastModel?: string;
}

export interface HarnessInstallResult {
  harness: "opencode" | "claude" | "codex" | "antigravity" | "shell";
  label: string;
  targetPath: string;
  backupPath: string | null;
  gitignoreUpdated?: boolean;
  existedBefore?: boolean;
  snapshot?: HarnessOriginalSnapshot;
}

export function getOpenCodeConfigPath(options: {
  projectDir?: string;
  homeDir?: string;
}): string {
  if (options.projectDir) {
    return path.join(options.projectDir, "opencode.jsonc");
  }
  const home = options.homeDir || os.homedir();
  return path.join(home, ".config", "opencode", "opencode.jsonc");
}

export function buildOpenCodeProviderBlock(
  apiKey: string,
  baseUrl: string,
): Record<string, unknown> {
  return {
    npm: "@ai-sdk/openai-compatible",
    name: "SwitchRouter Connect",
    options: {
      baseURL: baseUrl,
      apiKey,
      headers: {
        "X-Title": "OpenCode",
      },
    },
    models: {
      "switchrouter/auto": {
        name: "SwitchRouter Auto (Smart Router)",
        tool_call: true,
        attachment: true,
        limit: {
          context: 200000,
          output: 64000,
        },
      },
      "switchrouter/code": {
        name: "SwitchRouter Code (Workhorse Pool)",
        tool_call: true,
        limit: {
          context: 200000,
          output: 64000,
        },
      },
      "switchrouter/fast": {
        name: "SwitchRouter Fast (Search & Light Edits)",
        tool_call: true,
        limit: {
          context: 200000,
          output: 32000,
        },
      },
      "switchrouter/deep": {
        name: "SwitchRouter Deep (Frontier Architecture)",
        tool_call: true,
        attachment: true,
        limit: {
          context: 200000,
          output: 64000,
        },
      },
      "switchrouter/free": {
        name: "SwitchRouter Free (Zero-Cost Multi-Provider Pool)",
        tool_call: true,
        limit: {
          context: 128000,
          output: 8192,
        },
      },
    },
  };
}

export function configureOpenCode(
  options: HarnessInstallOptions,
): HarnessInstallResult {
  const targetPath = getOpenCodeConfigPath(options);
  const existedBefore = fs.existsSync(targetPath);
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });

  let existingRaw = "";
  let root: Record<string, unknown> = {};
  if (existedBefore) {
    existingRaw = fs.readFileSync(targetPath, "utf8");
    try {
      root = parseJsoncObject(existingRaw);
    } catch {
      root = {};
    }
  }

  const snapshot: HarnessOriginalSnapshot = {
    openCodeTopLevel: {
      model: typeof root.model === "string" ? root.model : null,
      smallModel: typeof root.small_model === "string" ? root.small_model : null,
      hadSchema: Boolean(root.$schema),
    },
  };

  const backupPath = backupFileIfExists(targetPath);
  const leadingHeader = extractLeadingJsoncHeader(existingRaw);

  if (!root.$schema) {
    root.$schema = "https://opencode.ai/config.json";
  }

  const existingProviders =
    root.provider &&
    typeof root.provider === "object" &&
    !Array.isArray(root.provider)
      ? (root.provider as Record<string, unknown>)
      : {};

  root.provider = {
    ...existingProviders,
    "switchrouter-connect": buildOpenCodeProviderBlock(
      options.apiKey,
      options.baseUrl,
    ),
  };

  const defaultModel = options.defaultModel || "switchrouter/auto";
  const fastModel = options.fastModel || "switchrouter/fast";
  root.model = `switchrouter-connect/${defaultModel}`;
  root.small_model = `switchrouter-connect/${fastModel}`;

  const serialized = `${leadingHeader}${JSON.stringify(root, null, 2)}\n`;
  fs.writeFileSync(targetPath, serialized, "utf8");

  let gitignoreUpdated = false;
  if (options.projectDir) {
    gitignoreUpdated = ensureGitignoreEntries(options.projectDir, [
      "opencode.jsonc",
    ]);
  }

  return {
    harness: "opencode",
    label: "OpenCode",
    targetPath,
    backupPath,
    gitignoreUpdated,
    existedBefore,
    snapshot,
  };
}

export function restoreOpenCode(entry: ManagedHarnessEntry): {
  restored: boolean;
  removedFile: boolean;
} {
  const { targetPath, existedBefore, snapshot } = entry;
  if (!fs.existsSync(targetPath)) {
    return { restored: false, removedFile: false };
  }

  const existingRaw = fs.readFileSync(targetPath, "utf8");
  let root: Record<string, unknown> = {};
  try {
    root = parseJsoncObject(existingRaw);
  } catch {
    return { restored: false, removedFile: false };
  }

  const leadingHeader = extractLeadingJsoncHeader(existingRaw);
  const providers =
    root.provider &&
    typeof root.provider === "object" &&
    !Array.isArray(root.provider)
      ? { ...(root.provider as Record<string, unknown>) }
      : {};

  delete providers["switchrouter-connect"];
  if (Object.keys(providers).length > 0) {
    root.provider = providers;
  } else {
    delete root.provider;
  }

  const prev = snapshot.openCodeTopLevel;
  if (prev?.model !== null && prev?.model !== undefined) {
    root.model = prev.model;
  } else if (
    typeof root.model === "string" &&
    root.model.startsWith("switchrouter-connect/")
  ) {
    delete root.model;
  }

  if (prev?.smallModel !== null && prev?.smallModel !== undefined) {
    root.small_model = prev.smallModel;
  } else if (
    typeof root.small_model === "string" &&
    root.small_model.startsWith("switchrouter-connect/")
  ) {
    delete root.small_model;
  }

  if (prev && !prev.hadSchema && Object.keys(providers).length === 0) {
    delete root.$schema;
  }

  const remainingKeys = Object.keys(root).filter((k) => k !== "$schema");
  if (!existedBefore && remainingKeys.length === 0 && !leadingHeader.trim()) {
    fs.unlinkSync(targetPath);
    return { restored: true, removedFile: true };
  }

  const serialized = `${leadingHeader}${JSON.stringify(root, null, 2)}\n`;
  fs.writeFileSync(targetPath, serialized, "utf8");
  return { restored: true, removedFile: false };
}
