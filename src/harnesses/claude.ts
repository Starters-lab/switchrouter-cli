import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { deriveAnthropicBaseUrl } from "../config";
import type { HarnessOriginalSnapshot, ManagedHarnessEntry } from "../state";
import type { HarnessInstallOptions, HarnessInstallResult } from "./opencode";
import {
  backupFileIfExists,
  ensureGitignoreEntries,
  parseJsoncObject,
} from "./utils";

export function getClaudeSettingsPath(options: {
  projectDir?: string;
  homeDir?: string;
}): string {
  if (options.projectDir) {
    return path.join(options.projectDir, ".claude", "settings.local.json");
  }
  const home = options.homeDir || os.homedir();
  return path.join(home, ".claude", "settings.json");
}

function strOrNull(val: unknown): string | null {
  return typeof val === "string" ? val : null;
}

export function configureClaudeCode(
  options: HarnessInstallOptions,
): HarnessInstallResult {
  const targetPath = getClaudeSettingsPath(options);
  const existedBefore = fs.existsSync(targetPath);
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });

  let root: Record<string, unknown> = {};
  if (existedBefore) {
    try {
      root = parseJsoncObject(fs.readFileSync(targetPath, "utf8"));
    } catch {
      root = {};
    }
  }

  const existingEnv =
    root.env && typeof root.env === "object" && !Array.isArray(root.env)
      ? (root.env as Record<string, unknown>)
      : {};

  const snapshot: HarnessOriginalSnapshot = {
    claudeEnv: {
      ANTHROPIC_BASE_URL: strOrNull(existingEnv.ANTHROPIC_BASE_URL),
      ANTHROPIC_AUTH_TOKEN: strOrNull(existingEnv.ANTHROPIC_AUTH_TOKEN),
      ANTHROPIC_MODEL: strOrNull(existingEnv.ANTHROPIC_MODEL),
      ANTHROPIC_SMALL_FAST_MODEL: strOrNull(
        existingEnv.ANTHROPIC_SMALL_FAST_MODEL,
      ),
      CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: strOrNull(
        existingEnv.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE,
      ),
    },
  };

  const backupPath = backupFileIfExists(targetPath);
  const anthropicBaseUrl = deriveAnthropicBaseUrl(options.baseUrl);

  root.env = {
    ...existingEnv,
    ANTHROPIC_BASE_URL: anthropicBaseUrl,
    ANTHROPIC_AUTH_TOKEN: options.apiKey,
    ANTHROPIC_MODEL: options.defaultModel || "switchrouter/auto",
    ANTHROPIC_SMALL_FAST_MODEL: options.fastModel || "switchrouter/fast",
    // Trigger Claude Code auto-compaction earlier (~65%) so long agent threads
    // stay comfortably inside fast/cached coding-model context windows.
    CLAUDE_AUTOCOMPACT_PCT_OVERRIDE:
      strOrNull(existingEnv.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE) ?? "65",
  };

  fs.writeFileSync(targetPath, `${JSON.stringify(root, null, 2)}\n`, "utf8");

  let gitignoreUpdated = false;
  if (options.projectDir) {
    gitignoreUpdated = ensureGitignoreEntries(options.projectDir, [
      ".claude/settings.local.json",
    ]);
  }

  return {
    harness: "claude",
    label: "Claude Code",
    targetPath,
    backupPath,
    gitignoreUpdated,
    existedBefore,
    snapshot,
  };
}

export function restoreClaudeCode(entry: ManagedHarnessEntry): {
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

  const envObj =
    root.env && typeof root.env === "object" && !Array.isArray(root.env)
      ? { ...(root.env as Record<string, unknown>) }
      : {};

  const prev = snapshot.claudeEnv;
  const keys = [
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_SMALL_FAST_MODEL",
    "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
  ] as const;

  for (const key of keys) {
    const origVal = prev ? prev[key] : null;
    if (origVal !== null && origVal !== undefined) {
      envObj[key] = origVal;
    } else {
      delete envObj[key];
    }
  }

  if (Object.keys(envObj).length > 0) {
    root.env = envObj;
  } else {
    delete root.env;
  }

  if (!existedBefore && Object.keys(root).length === 0) {
    fs.unlinkSync(targetPath);
    const parent = path.dirname(targetPath);
    try {
      if (fs.readdirSync(parent).length === 0) {
        fs.rmdirSync(parent);
      }
    } catch {
      // Ignore non-empty or permission issues
    }
    return { restored: true, removedFile: true };
  }

  fs.writeFileSync(targetPath, `${JSON.stringify(root, null, 2)}\n`, "utf8");
  return { restored: true, removedFile: false };
}
