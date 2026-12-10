import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { HarnessOriginalSnapshot, ManagedHarnessEntry } from "../state";
import type { HarnessInstallOptions, HarnessInstallResult } from "./opencode";
import { backupFileIfExists } from "./utils";

export function getCodexConfigPath(options: {
  projectDir?: string;
  homeDir?: string;
}): string {
  if (options.projectDir) {
    return path.join(options.projectDir, ".codex", "config.toml");
  }
  const home = options.homeDir || os.homedir();
  return path.join(home, ".codex", "config.toml");
}

const CODEX_PROVIDER_SECTION_START = "# >>> switchrouter-codex >>>";
const CODEX_PROVIDER_SECTION_END = "# <<< switchrouter-codex <<<";

function extractTopLevelTomlString(raw: string, key: string): string | null {
  // Only inspect lines before the first [section] header
  const firstSectionIdx = raw.search(/^\s*\[/m);
  const topSection = firstSectionIdx >= 0 ? raw.slice(0, firstSectionIdx) : raw;
  const re = new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m");
  const match = topSection.match(re);
  return match ? match[1] : null;
}

export function configureCodexCli(
  options: HarnessInstallOptions,
): HarnessInstallResult {
  const targetPath = getCodexConfigPath(options);
  const existedBefore = fs.existsSync(targetPath);
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });

  const existing = existedBefore ? fs.readFileSync(targetPath, "utf8") : "";
  const backupPath = backupFileIfExists(targetPath);

  // Strip any existing managed block before capturing top-level values
  const blockRegex = new RegExp(
    `${CODEX_PROVIDER_SECTION_START}[\\s\\S]*?${CODEX_PROVIDER_SECTION_END}\\n?`,
    "g",
  );
  let cleaned = existing.replace(blockRegex, "").trim();

  const snapshot: HarnessOriginalSnapshot = {
    codexTopLevel: {
      model: extractTopLevelTomlString(cleaned, "model"),
      modelProvider: extractTopLevelTomlString(cleaned, "model_provider"),
    },
  };

  const codexModel = options.defaultModel || "switchrouter/auto";
  if (/^\s*model\s*=/m.test(cleaned)) {
    cleaned = cleaned.replace(
      /^\s*model\s*=\s*"[^"]*"/m,
      `model = "${codexModel}"`,
    );
  } else {
    cleaned = `model = "${codexModel}"\n${cleaned}`.trim();
  }

  if (/^\s*model_provider\s*=/m.test(cleaned)) {
    cleaned = cleaned.replace(
      /^\s*model_provider\s*=\s*"[^"]*"/m,
      'model_provider = "switchrouter"',
    );
  } else {
    cleaned = `model_provider = "switchrouter"\n${cleaned}`.trim();
  }

  const providerBlock = `${CODEX_PROVIDER_SECTION_START}
[model_providers.switchrouter]
name = "SwitchRouter Connect"
base_url = "${options.baseUrl}"
env_key = "SWITCHROUTER_API_KEY"
wire_api = "responses"
${CODEX_PROVIDER_SECTION_END}
`;

  const finalContent = cleaned
    ? `${cleaned}\n\n${providerBlock}`
    : providerBlock;
  fs.writeFileSync(targetPath, finalContent, "utf8");

  return {
    harness: "codex",
    label: "Codex CLI",
    targetPath,
    backupPath,
    existedBefore,
    snapshot,
  };
}

export function restoreCodexCli(entry: ManagedHarnessEntry): {
  restored: boolean;
  removedFile: boolean;
} {
  const { targetPath, existedBefore, snapshot } = entry;
  if (!fs.existsSync(targetPath)) {
    return { restored: false, removedFile: false };
  }

  const raw = fs.readFileSync(targetPath, "utf8");
  const blockRegex = new RegExp(
    `${CODEX_PROVIDER_SECTION_START}[\\s\\S]*?${CODEX_PROVIDER_SECTION_END}\\n?`,
    "g",
  );
  let cleaned = raw.replace(blockRegex, "");

  const prev = snapshot.codexTopLevel;
  if (prev?.model !== null && prev?.model !== undefined) {
    cleaned = cleaned.replace(
      /^\s*model\s*=\s*"switchrouter\/[^"]*"/m,
      `model = "${prev.model}"`,
    );
  } else {
    cleaned = cleaned.replace(/^\s*model\s*=\s*"switchrouter\/[^"]*"\n?/m, "");
  }

  if (prev?.modelProvider !== null && prev?.modelProvider !== undefined) {
    cleaned = cleaned.replace(
      /^\s*model_provider\s*=\s*"switchrouter"/m,
      `model_provider = "${prev.modelProvider}"`,
    );
  } else {
    cleaned = cleaned.replace(
      /^\s*model_provider\s*=\s*"switchrouter"\n?/m,
      "",
    );
  }

  const trimmed = cleaned.trim();
  if (!existedBefore && trimmed.length === 0) {
    fs.unlinkSync(targetPath);
    const parent = path.dirname(targetPath);
    try {
      if (fs.readdirSync(parent).length === 0) {
        fs.rmdirSync(parent);
      }
    } catch {
      // Ignore
    }
    return { restored: true, removedFile: true };
  }

  fs.writeFileSync(targetPath, trimmed ? `${trimmed}\n` : "", "utf8");
  return { restored: true, removedFile: false };
}
