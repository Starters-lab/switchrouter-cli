import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ManagedHarnessEntry } from "../state";
import {
  configureAntigravityCli,
  getAntigravitySettingsPath,
  restoreAntigravityCli,
} from "./antigravity";
import {
  configureClaudeCode,
  getClaudeSettingsPath,
  restoreClaudeCode,
} from "./claude";
import {
  configureCodexCli,
  getCodexConfigPath,
  restoreCodexCli,
} from "./codex";
import {
  configureOpenCode,
  getOpenCodeConfigPath,
  restoreOpenCode,
  type HarnessInstallOptions,
  type HarnessInstallResult,
} from "./opencode";
import {
  configureShellProfile,
  getShellProfilePath,
  restoreShellProfile,
} from "./shell";

export type HarnessName =
  | "opencode"
  | "claude"
  | "codex"
  | "antigravity"
  | "shell";

export const ALL_HARNESSES: HarnessName[] = [
  "opencode",
  "claude",
  "codex",
  "antigravity",
  "shell",
];

function commandExists(binary: string): boolean {
  try {
    const cmd =
      process.platform === "win32" ? `where ${binary}` : `command -v ${binary}`;
    execSync(cmd, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function detectInstalledHarnesses(
  homeDir = os.homedir(),
  projectDir?: string,
): HarnessName[] {
  const detected: HarnessName[] = [];

  const hasOpenCode =
    fs.existsSync(path.join(homeDir, ".config", "opencode")) ||
    (projectDir && fs.existsSync(path.join(projectDir, "opencode.jsonc"))) ||
    commandExists("opencode");
  if (hasOpenCode) detected.push("opencode");

  const hasClaude =
    fs.existsSync(path.join(homeDir, ".claude")) ||
    (projectDir && fs.existsSync(path.join(projectDir, ".claude"))) ||
    commandExists("claude");
  if (hasClaude) detected.push("claude");

  const hasCodex =
    fs.existsSync(path.join(homeDir, ".codex")) ||
    (projectDir && fs.existsSync(path.join(projectDir, ".codex"))) ||
    commandExists("codex");
  if (hasCodex) detected.push("codex");

  const hasAntigravity =
    fs.existsSync(path.join(homeDir, ".gemini", "antigravity-cli")) ||
    commandExists("agy");
  if (hasAntigravity) detected.push("antigravity");

  // Always include shell / .env.local so env vars are available
  detected.push("shell");

  // If no coding harness directory/binary was found yet, default to configuring OpenCode + Claude Code + Shell
  if (detected.length === 1) {
    return ["opencode", "claude", "shell"];
  }
  return detected;
}

function fileContains(filePath: string, needle: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    return fs.readFileSync(filePath, "utf8").includes(needle);
  } catch {
    return false;
  }
}

export function detectConfiguredHarnesses(
  homeDir = os.homedir(),
  projectDir?: string,
): Set<HarnessName> {
  const configured = new Set<HarnessName>();

  const openCodePath = projectDir
    ? path.join(projectDir, "opencode.jsonc")
    : path.join(homeDir, ".config", "opencode", "opencode.jsonc");
  if (fileContains(openCodePath, "switchrouter-connect")) {
    configured.add("opencode");
  }

  const claudePath = projectDir
    ? path.join(projectDir, ".claude", "settings.local.json")
    : path.join(homeDir, ".claude", "settings.json");
  if (fileContains(claudePath, "switchrouter")) {
    configured.add("claude");
  }

  const codexPath = projectDir
    ? path.join(projectDir, ".codex", "config.toml")
    : path.join(homeDir, ".codex", "config.toml");
  if (fileContains(codexPath, "switchrouter")) {
    configured.add("codex");
  }

  const agyPath = path.join(homeDir, ".gemini", "antigravity-cli", "settings.json");
  if (fileContains(agyPath, "switchrouter")) {
    configured.add("antigravity");
  }

  const shellPaths = projectDir
    ? [path.join(projectDir, ".env.local")]
    : [path.join(homeDir, ".zshrc"), path.join(homeDir, ".bashrc")];
  if (shellPaths.some((p) => fileContains(p, "SWITCHROUTER_API_KEY"))) {
    configured.add("shell");
  }

  return configured;
}

export function installHarnesses(
  harnesses: HarnessName[],
  options: HarnessInstallOptions,
): HarnessInstallResult[] {
  const results: HarnessInstallResult[] = [];
  const includeGeminiEnv = harnesses.includes("antigravity");
  for (const harness of harnesses) {
    if (harness === "opencode") {
      results.push(configureOpenCode(options));
    } else if (harness === "claude") {
      results.push(configureClaudeCode(options));
    } else if (harness === "codex") {
      results.push(configureCodexCli(options));
    } else if (harness === "antigravity") {
      results.push(configureAntigravityCli(options));
    } else if (harness === "shell") {
      results.push(configureShellProfile({ ...options, includeGeminiEnv }));
    }
  }
  return results;
}

export function restoreHarnessEntry(entry: ManagedHarnessEntry): {
  restored: boolean;
  removedFile: boolean;
} {
  if (entry.harness === "claude") return restoreClaudeCode(entry);
  if (entry.harness === "codex") return restoreCodexCli(entry);
  if (entry.harness === "opencode") return restoreOpenCode(entry);
  if (entry.harness === "antigravity") return restoreAntigravityCli(entry);
  if (entry.harness === "shell") return restoreShellProfile(entry);
  return { restored: false, removedFile: false };
}

export {
  configureAntigravityCli,
  configureOpenCode,
  configureClaudeCode,
  configureCodexCli,
  configureShellProfile,
  restoreAntigravityCli,
  restoreOpenCode,
  restoreClaudeCode,
  restoreCodexCli,
  restoreShellProfile,
  getAntigravitySettingsPath,
  getOpenCodeConfigPath,
  getClaudeSettingsPath,
  getCodexConfigPath,
  getShellProfilePath,
  type HarnessInstallOptions,
  type HarnessInstallResult,
};
