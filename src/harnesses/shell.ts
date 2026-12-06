import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { deriveAnthropicBaseUrl } from "../config";
import type { ManagedHarnessEntry } from "../state";
import type { HarnessInstallOptions, HarnessInstallResult } from "./opencode";
import { backupFileIfExists, ensureGitignoreEntries } from "./utils";

const SHELL_MARKER_START = "# >>> switchrouter initialize >>>";
const SHELL_MARKER_END = "# <<< switchrouter initialize <<<";

export function getShellProfilePath(options: {
  projectDir?: string;
  homeDir?: string;
  shellEnv?: string;
}): string {
  if (options.projectDir) {
    return path.join(options.projectDir, ".env.local");
  }
  const home = options.homeDir || os.homedir();
  const shell = options.shellEnv || process.env.SHELL || "";
  if (shell.includes("bash") && !shell.includes("zsh")) {
    return path.join(home, ".bashrc");
  }
  return path.join(home, ".zshrc");
}

export function configureShellProfile(
  options: HarnessInstallOptions & {
    shellEnv?: string;
    includeGeminiEnv?: boolean;
  },
): HarnessInstallResult {
  const targetPath = getShellProfilePath(options);
  const existedBefore = fs.existsSync(targetPath);
  const existing = existedBefore ? fs.readFileSync(targetPath, "utf8") : "";
  const backupPath = backupFileIfExists(targetPath);

  const anthropicBaseUrl = deriveAnthropicBaseUrl(options.baseUrl);
  const isEnvFile = Boolean(options.projectDir);

  const blockRegex = new RegExp(
    `${SHELL_MARKER_START}[\\s\\S]*?${SHELL_MARKER_END}\\n?`,
    "g",
  );
  const cleaned = existing.replace(blockRegex, "").trimEnd();

  const geminiEnvLines = options.includeGeminiEnv
    ? isEnvFile
      ? `\nGEMINI_API_KEY="${options.apiKey}"\nGOOGLE_GEMINI_BASE_URL="${anthropicBaseUrl}"`
      : `\nexport GEMINI_API_KEY="${options.apiKey}"\nexport GOOGLE_GEMINI_BASE_URL="${anthropicBaseUrl}"`
    : "";

  const block = isEnvFile
    ? `${SHELL_MARKER_START}
SWITCHROUTER_API_KEY="${options.apiKey}"
SWITCHROUTER_BASE_URL="${options.baseUrl}"
OPENAI_BASE_URL="${options.baseUrl}"
ANTHROPIC_BASE_URL="${anthropicBaseUrl}"${geminiEnvLines}
${SHELL_MARKER_END}
`
    : `${SHELL_MARKER_START}
export SWITCHROUTER_API_KEY="${options.apiKey}"
export SWITCHROUTER_BASE_URL="${options.baseUrl}"${geminiEnvLines}
${SHELL_MARKER_END}
`;

  const finalContent = cleaned ? `${cleaned}\n\n${block}` : block;
  fs.writeFileSync(targetPath, finalContent, "utf8");

  let gitignoreUpdated = false;
  if (options.projectDir) {
    gitignoreUpdated = ensureGitignoreEntries(options.projectDir, [
      ".env",
      ".env.local",
    ]);
  }

  return {
    harness: "shell",
    label: isEnvFile ? "Project .env.local" : "Shell Profile",
    targetPath,
    backupPath,
    gitignoreUpdated,
    existedBefore,
    snapshot: {},
  };
}

export function restoreShellProfile(entry: ManagedHarnessEntry): {
  restored: boolean;
  removedFile: boolean;
} {
  const { targetPath, existedBefore } = entry;
  if (!fs.existsSync(targetPath)) {
    return { restored: false, removedFile: false };
  }

  const existing = fs.readFileSync(targetPath, "utf8");
  const blockRegex = new RegExp(
    `\\n?${SHELL_MARKER_START}[\\s\\S]*?${SHELL_MARKER_END}\\n?`,
    "g",
  );
  const cleaned = existing.replace(blockRegex, "").trimEnd();

  if (!existedBefore && cleaned.trim().length === 0) {
    fs.unlinkSync(targetPath);
    return { restored: true, removedFile: true };
  }

  fs.writeFileSync(targetPath, cleaned ? `${cleaned}\n` : "", "utf8");
  return { restored: true, removedFile: false };
}
