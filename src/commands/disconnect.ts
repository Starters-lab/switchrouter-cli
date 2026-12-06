import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { getConfigPath } from "../config";
import { ansi } from "../format";
import {
  detectConfiguredHarnesses,
  getAntigravitySettingsPath,
  getClaudeSettingsPath,
  getCodexConfigPath,
  getOpenCodeConfigPath,
  getShellProfilePath,
  restoreHarnessEntry,
  type HarnessName,
} from "../harnesses";
import {
  makeEntryId,
  readCliState,
  removeManagedHarnessEntries,
  writeCliState,
  type ManagedHarnessEntry,
} from "../state";
import { parseHarnessList } from "./connect";

export interface DisconnectCommandOptions {
  project?: boolean | string;
  global?: boolean;
  projectDir?: string;
  homeDir?: string;
  harness?: string;
  yes?: boolean;
  purge?: boolean;
  env?: NodeJS.ProcessEnv;
  promptEntries?: (
    available: ManagedHarnessEntry[],
  ) => Promise<ManagedHarnessEntry[]>;
  log?: (line: string) => void;
}

const HARNESS_LABELS: Record<HarnessName, string> = {
  claude: "Claude Code",
  codex: "Codex CLI",
  opencode: "OpenCode",
  antigravity: "Antigravity CLI (agy)",
  shell: "Shell Env",
};

function formatShortPath(targetPath: string, homeDir = os.homedir()): string {
  const resolvedHome = path.resolve(homeDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget === resolvedHome) return "~";
  if (resolvedTarget.startsWith(`${resolvedHome}${path.sep}`)) {
    return `~${resolvedTarget.slice(resolvedHome.length)}`;
  }
  return resolvedTarget;
}

function resolveTargetPathForHarness(
  harness: HarnessName,
  homeDir: string,
  projectDir?: string,
): string {
  if (harness === "claude") return getClaudeSettingsPath({ homeDir, projectDir });
  if (harness === "codex") return getCodexConfigPath({ homeDir, projectDir });
  if (harness === "opencode") return getOpenCodeConfigPath({ homeDir, projectDir });
  if (harness === "antigravity") return getAntigravitySettingsPath({ homeDir });
  return getShellProfilePath({ homeDir, projectDir });
}

/**
 * Discovers all active SwitchRouter harness configurations across tracked environments
 * (`state.json`) plus live detection in `$HOME` and `cwd` (for setups created before v0.1.4).
 */
export function discoverConfiguredEntries(options: {
  homeDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}): ManagedHarnessEntry[] {
  const homeDir = options.homeDir || os.homedir();
  const cwd = path.resolve(options.cwd || process.cwd());
  const state = readCliState(options.env);

  const byId = new Map<string, ManagedHarnessEntry>();
  const staleIds: string[] = [];

  for (const entry of state.entries) {
    if (fs.existsSync(entry.targetPath)) {
      byId.set(entry.id, entry);
    } else {
      staleIds.push(entry.id);
    }
  }

  if (staleIds.length > 0) {
    const cleaned = state.entries.filter((e) => !staleIds.includes(e.id));
    writeCliState({ version: 1, entries: cleaned }, options.env);
  }

  // Merge live-detected Global harnesses (backwards compatibility for pre-v0.1.4 connects)
  const liveGlobal = detectConfiguredHarnesses(homeDir, undefined);
  for (const harness of liveGlobal) {
    const id = makeEntryId("global", harness);
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        scope: "global",
        harness,
        label: HARNESS_LABELS[harness],
        targetPath: resolveTargetPathForHarness(harness, homeDir, undefined),
        existedBefore: true,
        configuredAt: new Date(0).toISOString(),
        snapshot: {},
      });
    }
  }

  // Merge live-detected Project harnesses in cwd (if cwd !== homeDir)
  if (cwd !== path.resolve(homeDir)) {
    const liveProject = detectConfiguredHarnesses(homeDir, cwd);
    for (const harness of liveProject) {
      const id = makeEntryId("project", harness, cwd);
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          scope: "project",
          projectDir: cwd,
          harness,
          label: harness === "shell" ? "Project .env.local" : HARNESS_LABELS[harness],
          targetPath: resolveTargetPathForHarness(harness, homeDir, cwd),
          existedBefore: true,
          configuredAt: new Date(0).toISOString(),
          snapshot: {},
        });
      }
    }
  }

  return Array.from(byId.values());
}

async function defaultPromptEntries(
  entries: ManagedHarnessEntry[],
  homeDir = os.homedir(),
): Promise<ManagedHarnessEntry[]> {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    return entries;
  }

  const items = entries.map((entry) => {
    const envLabel =
      entry.scope === "project" && entry.projectDir
        ? `Project (${formatShortPath(entry.projectDir, homeDir)})`
        : `Global (${formatShortPath(entry.targetPath, homeDir)})`;
    return {
      entry,
      envLabel,
      selected: true,
    };
  });

  return new Promise((resolve, reject) => {
    let cursor = 0;
    let renderedLines = 0;

    const render = () => {
      if (renderedLines > 0) {
        process.stdout.write(`\x1b[${renderedLines}A\x1b[J`);
      }
      const lines: string[] = [
        `${ansi.cyan("?")} Select coding tools & environments to reset ${ansi.dim("(↑/↓ move · Space toggle · a all · Enter confirm)")}`,
      ];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const pointer = i === cursor ? ansi.cyan("❯") : " ";
        const box = it.selected ? ansi.lime("◉") : ansi.dim("◯");
        const toolName = it.entry.label.padEnd(18);
        const formattedTool =
          i === cursor ? ansi.bold(toolName) : toolName;
        lines.push(
          `  ${pointer} ${box} ${formattedTool} ${ansi.dim("·")} ${ansi.cyan(it.envLabel)}`,
        );
      }
      process.stdout.write(`${lines.join("\n")}\n`);
      renderedLines = lines.length;
    };

    readline.emitKeypressEvents(process.stdin);
    const wasRaw = process.stdin.isRaw;
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdout.write("\x1b[?25l");

    const cleanup = () => {
      process.stdin.removeListener("keypress", onKeypress);
      process.stdin.setRawMode(Boolean(wasRaw));
      process.stdin.pause();
      process.stdout.write("\x1b[?25h");
    };

    const onKeypress = (_str: string, key: readline.Key) => {
      if (!key) return;
      if ((key.ctrl && key.name === "c") || key.name === "escape") {
        cleanup();
        reject(new Error("Reset cancelled."));
        return;
      }
      if (key.name === "up" || key.name === "k") {
        cursor = (cursor - 1 + items.length) % items.length;
        render();
        return;
      }
      if (key.name === "down" || key.name === "j") {
        cursor = (cursor + 1) % items.length;
        render();
        return;
      }
      if (key.name === "space") {
        items[cursor].selected = !items[cursor].selected;
        render();
        return;
      }
      if (key.name === "a") {
        const allSelected = items.every((it) => it.selected);
        for (const it of items) it.selected = !allSelected;
        render();
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        cleanup();
        resolve(items.filter((it) => it.selected).map((it) => it.entry));
      }
    };

    process.stdin.on("keypress", onKeypress);
    render();
  });
}

export async function runDisconnectCommand(
  options: DisconnectCommandOptions = {},
): Promise<{
  restoredPaths: string[];
  purgedCredentials: boolean;
}> {
  const log = options.log || ((line: string) => console.log(line));
  const homeDir = options.homeDir || os.homedir();

  let explicitProjectDir: string | undefined;
  if (typeof options.project === "string" && options.project.trim()) {
    const raw = options.project.trim();
    explicitProjectDir = raw.startsWith("~/")
      ? path.join(homeDir, raw.slice(2))
      : path.resolve(raw);
  } else if (options.project === true || options.projectDir) {
    explicitProjectDir = path.resolve(options.projectDir || process.cwd());
  }

  log("");
  log(`${ansi.bold(ansi.lime("✦ SwitchRouter Disconnect & Reset"))}`);

  let candidates = discoverConfiguredEntries({
    homeDir,
    cwd: explicitProjectDir || process.cwd(),
    env: options.env,
  });

  if (explicitProjectDir) {
    candidates = candidates.filter(
      (c) =>
        c.scope === "project" &&
        c.projectDir &&
        path.resolve(c.projectDir) === explicitProjectDir,
    );
  } else if (options.global) {
    candidates = candidates.filter((c) => c.scope === "global");
  }

  const harnessFilter = parseHarnessList(options.harness);
  if (harnessFilter) {
    const allowed = new Set(harnessFilter);
    candidates = candidates.filter((c) => allowed.has(c.harness));
  }

  if (candidates.length === 0) {
    if (options.purge) {
      const cfgPath = getConfigPath(options.env);
      if (fs.existsSync(cfgPath)) {
        fs.unlinkSync(cfgPath);
        log(`${ansi.green("✓")} Removed saved credentials at ${ansi.dim(cfgPath)}`);
        log("");
        return { restoredPaths: [], purgedCredentials: true };
      }
    }
    log(
      `${ansi.yellow("•")} No active SwitchRouter coding tool configurations found to reset.`,
    );
    log("");
    return { restoredPaths: [], purgedCredentials: false };
  }

  let selected: ManagedHarnessEntry[];
  if (options.yes) {
    selected = candidates;
  } else if (options.promptEntries) {
    selected = await options.promptEntries(candidates);
  } else {
    selected = await defaultPromptEntries(candidates, homeDir);
  }

  if (selected.length === 0) {
    log(`\n${ansi.yellow("•")} Nothing selected — all configurations kept as-is.\n`);
    return { restoredPaths: [], purgedCredentials: false };
  }

  const restoredPaths: string[] = [];
  const restoredIds: string[] = [];

  log("");
  for (const entry of selected) {
    const res = restoreHarnessEntry(entry);
    restoredIds.push(entry.id);
    if (res.restored) {
      restoredPaths.push(entry.targetPath);
      const envTag =
        entry.scope === "project" && entry.projectDir
          ? `Project (${formatShortPath(entry.projectDir, homeDir)})`
          : "Global";
      const actionDesc = res.removedFile
        ? ansi.dim("(removed SwitchRouter-created file)")
        : ansi.dim("(restored previous configuration)");
      log(
        `  ${ansi.green("✓")} ${ansi.bold(entry.label.padEnd(18))} · ${ansi.cyan(envTag)} → ${formatShortPath(entry.targetPath, homeDir)} ${actionDesc}`,
      );
    }
  }

  removeManagedHarnessEntries(restoredIds, options.env);

  let purgedCredentials = false;
  if (options.purge) {
    const cfgPath = getConfigPath(options.env);
    if (fs.existsSync(cfgPath)) {
      fs.unlinkSync(cfgPath);
      purgedCredentials = true;
      log(`  ${ansi.green("✓")} Removed saved credentials at ${ansi.dim(cfgPath)}`);
    }
  }

  log("");
  log(
    `${ansi.lime("Done!")} Selected tools are back on their previous configuration.${
      purgedCredentials
        ? ""
        : ` ${ansi.dim("Run")} ${ansi.cyan("npx switchrouter connect")} ${ansi.dim("anytime to reconnect.")}`
    }`,
  );
  log("");

  return { restoredPaths, purgedCredentials };
}
