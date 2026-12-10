import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { fetchConnectMe } from "../api";
import {
  maskApiKey,
  resolveCliContext,
  writeCliConfig,
} from "../config";
import { ansi, formatMinorCurrency } from "../format";
import {
  ALL_HARNESSES,
  detectConfiguredHarnesses,
  detectInstalledHarnesses,
  installHarnesses,
  type HarnessName,
} from "../harnesses";
import { recordManagedHarnessInstall } from "../state";

export interface ConnectCommandOptions {
  key?: string;
  baseUrl?: string;
  consoleUrl?: string;
  project?: boolean | string;
  global?: boolean;
  projectDir?: string;
  homeDir?: string;
  harness?: string;
  free?: boolean;
  yes?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  promptApiKey?: () => Promise<string>;
  promptScope?: (
    cwd: string,
    isProjectDir: boolean,
  ) => Promise<{ scope: "project" | "global"; projectDir?: string }>;
  promptHarnesses?: (detected: HarnessName[]) => Promise<HarnessName[]>;
  log?: (line: string) => void;
}

const HARNESS_DISPLAY_NAMES: Record<HarnessName, string> = {
  claude: "Claude Code",
  codex: "Codex CLI",
  opencode: "OpenCode",
  antigravity: "Antigravity CLI (agy)",
  shell: "Shell Env (~/.zshrc)",
};

export function looksLikeProjectDirectory(dir: string, homeDir = os.homedir()): boolean {
  const resolved = path.resolve(dir);
  if (resolved === path.resolve(homeDir) || resolved === path.parse(resolved).root) {
    return false;
  }
  const markers = [
    ".git",
    "package.json",
    "pnpm-workspace.yaml",
    "pyproject.toml",
    "requirements.txt",
    "Cargo.toml",
    "go.mod",
    ".claude",
    ".codex",
    "opencode.jsonc",
  ];
  return markers.some((m) => fs.existsSync(path.join(resolved, m)));
}

function formatShortPath(targetPath: string, homeDir = os.homedir()): string {
  const resolvedHome = path.resolve(homeDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget === resolvedHome) return "~";
  if (resolvedTarget.startsWith(`${resolvedHome}${path.sep}`)) {
    return `~${resolvedTarget.slice(resolvedHome.length)}`;
  }
  return resolvedTarget;
}

async function promptLine(questionText: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(questionText, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function defaultPromptApiKey(
  promptLabel = `${ansi.cyan("?")} Paste your SwitchRouter Connect API key (${ansi.dim("sk_sr_...")}): `,
): Promise<string> {
  return promptLine(promptLabel);
}

async function defaultPromptScope(
  cwd: string,
  isProjectDir: boolean,
  homeDir = os.homedir(),
): Promise<{ scope: "project" | "global"; projectDir?: string }> {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    return { scope: "global" };
  }

  const shortCwd = formatShortPath(cwd, homeDir);
  const options = isProjectDir
    ? [
        {
          kind: "cwd-project" as const,
          label: `This project only (${shortCwd})`,
          hint: "isolated — leaves other projects & global setup untouched",
        },
        {
          kind: "global" as const,
          label: "Global (all projects on this machine)",
          hint: "configures ~/.claude, ~/.codex, ~/.config/opencode",
        },
      ]
    : [
        {
          kind: "global" as const,
          label: "Global (all projects on this machine)",
          hint: "configures ~/.claude, ~/.codex, ~/.config/opencode",
        },
        {
          kind: "custom-project" as const,
          label: "Specific project folder",
          hint: "isolate SwitchRouter to a single repository path",
        },
      ];

  const picked = await new Promise<(typeof options)[number]>((resolve, reject) => {
    let cursor = 0;
    let renderedLines = 0;

    const render = () => {
      if (renderedLines > 0) {
        process.stdout.write(`\x1b[${renderedLines}A\x1b[J`);
      }
      const lines: string[] = [
        `${ansi.cyan("?")} Where do you want to configure SwitchRouter? ${ansi.dim("(↑/↓ move · Enter confirm)")}`,
      ];
      for (let i = 0; i < options.length; i++) {
        const opt = options[i];
        const pointer = i === cursor ? ansi.cyan("❯") : " ";
        const dot = i === cursor ? ansi.lime("◉") : ansi.dim("◯");
        const title = i === cursor ? ansi.bold(opt.label) : opt.label;
        lines.push(`  ${pointer} ${dot} ${title} ${ansi.dim(`— ${opt.hint}`)}`);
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
        reject(new Error("Setup cancelled."));
        return;
      }
      if (key.name === "up" || key.name === "k") {
        cursor = (cursor - 1 + options.length) % options.length;
        render();
        return;
      }
      if (key.name === "down" || key.name === "j") {
        cursor = (cursor + 1) % options.length;
        render();
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        cleanup();
        resolve(options[cursor]);
      }
    };

    process.stdin.on("keypress", onKeypress);
    render();
  });

  if (picked.kind === "cwd-project") {
    return { scope: "project", projectDir: path.resolve(cwd) };
  }
  if (picked.kind === "custom-project") {
    const rawDir = await promptLine(
      `${ansi.cyan("?")} Enter project folder path: `,
    );
    if (!rawDir) {
      throw new Error("Project folder path is required for project-scoped setup.");
    }
    const expanded = rawDir.startsWith("~/")
      ? path.join(homeDir, rawDir.slice(2))
      : path.resolve(cwd, rawDir);
    fs.mkdirSync(expanded, { recursive: true });
    return { scope: "project", projectDir: expanded };
  }
  return { scope: "global" };
}

async function defaultPromptHarnesses(
  detected: HarnessName[],
  alreadyConfigured: Set<HarnessName> = new Set(),
  isProjectScope = false,
): Promise<HarnessName[]> {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    return detected;
  }

  const items = detected.map((harness) => ({
    harness,
    label:
      harness === "shell" && isProjectScope
        ? "Project .env.local"
        : HARNESS_DISPLAY_NAMES[harness],
    configured: alreadyConfigured.has(harness),
    selected: true,
  }));

  if (items.length <= 1) {
    return detected;
  }

  return new Promise((resolve, reject) => {
    let cursor = 0;
    let renderedLines = 0;

    const render = () => {
      if (renderedLines > 0) {
        process.stdout.write(`\x1b[${renderedLines}A\x1b[J`);
      }
      const lines: string[] = [
        `${ansi.cyan("?")} Select coding tools to connect ${ansi.dim("(↑/↓ move · Space toggle · a all · Enter confirm)")}`,
      ];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const pointer = i === cursor ? ansi.cyan("❯") : " ";
        const box = item.selected ? ansi.lime("◉") : ansi.dim("◯");
        const nameText = i === cursor ? ansi.bold(item.label) : item.label;
        const badge = item.configured
          ? ansi.dim("  (already configured — will update)")
          : "";
        lines.push(`  ${pointer} ${box} ${nameText}${badge}`);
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
        reject(new Error("Setup cancelled."));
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
        const chosen = items
          .filter((it) => it.selected)
          .map((it) => it.harness);
        cleanup();
        resolve(chosen);
      }
    };

    process.stdin.on("keypress", onKeypress);
    render();
  });
}

export function parseHarnessList(raw?: string): HarnessName[] | null {
  if (!raw || !raw.trim()) return null;
  const parts = raw
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const valid = parts.filter((p): p is HarnessName =>
    (ALL_HARNESSES as string[]).includes(p),
  );
  return valid.length > 0 ? valid : null;
}

export async function runConnectCommand(
  options: ConnectCommandOptions = {},
): Promise<{
  workspaceId: string;
  workspaceName: string;
  planName: string;
  scope: "project" | "global";
  projectDir?: string;
  configuredPaths: string[];
}> {
  const log = options.log || ((line: string) => console.log(line));
  const homeDir = options.homeDir || os.homedir();
  const ctx = resolveCliContext(
    {
      key: options.key,
      baseUrl: options.baseUrl,
      consoleUrl: options.consoleUrl,
    },
    options.env,
  );

  log("");
  log(
    `${ansi.bold(ansi.lime("✦ SwitchRouter Connect"))} ${ansi.dim(`(${ctx.baseUrl})`)}`,
  );

  let apiKey = ctx.apiKey;
  if (!apiKey) {
    if (options.yes) {
      throw new Error(
        "Missing API key in non-interactive mode. Pass --key sk_sr_... or export SWITCHROUTER_API_KEY.",
      );
    }
    const prompter = options.promptApiKey || defaultPromptApiKey;
    apiKey = await prompter();
  }

  if (!apiKey || !apiKey.trim()) {
    throw new Error("A valid SwitchRouter API key (sk_sr_...) is required.");
  }

  log(`${ansi.dim("•")} Verifying key ${ansi.cyan(maskApiKey(apiKey))}...`);
  let me = await fetchConnectMe(apiKey, ctx.baseUrl, options.fetchImpl);

  if (me.workspace.kind !== "connect") {
    const consoleUrlHint =
      options.consoleUrl?.trim() || me.console_url || ctx.consoleUrl;
    log(
      `${ansi.yellow("⚠")} "${ansi.bold(me.workspace.name)}" is a ${ansi.bold("Standard PAYG API")} workspace, not a ${ansi.bold("SwitchRouter Connect")} workspace.`,
    );
    log(
      `  ${ansi.dim("SwitchRouter Connect (switchrouter/auto) requires an API key from a Connect workspace.")}`,
    );
    log(
      `  ${ansi.dim(`Get a Connect key at: ${consoleUrlHint}/workspaces  (or use \`sr init\` for PAYG API apps)`)}`,
    );

    if (options.yes || !process.stdin.isTTY) {
      throw new Error(
        `Workspace "${me.workspace.name}" is a standard PAYG workspace. Pass a SwitchRouter Connect workspace API key (or run \`sr init\` for PAYG API projects).`,
      );
    }

    const retryKey = await defaultPromptApiKey(
      `${ansi.cyan("?")} Paste a SwitchRouter Connect API key instead (${ansi.dim("or press Enter to cancel")}): `,
    );
    if (!retryKey) {
      throw new Error("Setup cancelled — run `sr connect` again with a Connect workspace key.");
    }
    apiKey = retryKey;
    log(`${ansi.dim("•")} Verifying key ${ansi.cyan(maskApiKey(apiKey))}...`);
    me = await fetchConnectMe(apiKey, ctx.baseUrl, options.fetchImpl);
    if (me.workspace.kind !== "connect") {
      throw new Error(
        `Workspace "${me.workspace.name}" is still a standard PAYG workspace. Please generate an API key inside a Connect workspace.`,
      );
    }
  }

  const currency = me.workspace.currency || "NGN";
  const planName = me.subscription?.plan?.name || "No active plan";
  const availableMinor =
    me.subscription?.credits?.total_available_minor ??
    me.subscription?.total_available_minor ??
    0;
  const availableFormatted = formatMinorCurrency(availableMinor, currency);

  const resolvedConsoleUrl =
    options.consoleUrl?.trim() || me.console_url || ctx.consoleUrl;

  const savedConfigPath = writeCliConfig(
    {
      apiKey,
      baseUrl: ctx.baseUrl,
      consoleUrl: resolvedConsoleUrl,
      workspaceId: me.workspace.id,
      workspaceName: me.workspace.name,
    },
    options.env,
  );

  log(
    `${ansi.green("✓")} Authenticated Connect workspace ${ansi.bold(me.workspace.name)} · Plan: ${ansi.bold(planName)} · Credits: ${ansi.lime(availableFormatted)}`,
  );
  log(`${ansi.green("✓")} Saved credentials (0600) to ${ansi.dim(savedConfigPath)}`);

  // Resolve target scope (Project vs Global)
  let projectDir: string | undefined;
  if (typeof options.project === "string" && options.project.trim()) {
    const raw = options.project.trim();
    projectDir = raw.startsWith("~/")
      ? path.join(homeDir, raw.slice(2))
      : path.resolve(raw);
    fs.mkdirSync(projectDir, { recursive: true });
  } else if (options.project === true || options.projectDir) {
    projectDir = path.resolve(options.projectDir || process.cwd());
  } else if (
    !options.global &&
    !options.yes &&
    (options.promptScope || process.stdin.isTTY)
  ) {
    const cwd = process.cwd();
    const isRepo = looksLikeProjectDirectory(cwd, homeDir);
    const scopePrompter =
      options.promptScope ||
      ((dir: string, repo: boolean) => defaultPromptScope(dir, repo, homeDir));
    const chosenScope = await scopePrompter(cwd, isRepo);
    if (chosenScope.scope === "project") {
      projectDir = path.resolve(chosenScope.projectDir || cwd);
    }
  }

  const scope: "project" | "global" = projectDir ? "project" : "global";

  log(
    `${ansi.dim("•")} ${ansi.dim("Existing tool settings are backed up automatically — nothing is permanently overwritten.")}`,
  );

  const explicitHarnesses = parseHarnessList(options.harness);
  const detectedHarnesses = detectInstalledHarnesses(homeDir, projectDir);
  const alreadyConfigured = detectConfiguredHarnesses(homeDir, projectDir);
  let harnesses: HarnessName[];
  if (explicitHarnesses) {
    harnesses = explicitHarnesses;
  } else if (options.yes) {
    harnesses = detectedHarnesses;
  } else if (options.promptHarnesses) {
    harnesses = await options.promptHarnesses(detectedHarnesses);
  } else {
    harnesses = await defaultPromptHarnesses(
      detectedHarnesses,
      alreadyConfigured,
      scope === "project",
    );
  }

  if (harnesses.length === 0) {
    log(
      `\n${ansi.yellow("•")} No coding tools selected — credentials were saved to ${ansi.dim(savedConfigPath)}.\n`,
    );
    return {
      workspaceId: me.workspace.id,
      workspaceName: me.workspace.name,
      planName,
      scope,
      projectDir,
      configuredPaths: [],
    };
  }

  const activeModel = options.free ? "switchrouter/free" : "switchrouter/auto";
  const activeFastModel = options.free ? "switchrouter/free" : "switchrouter/fast";

  const installResults = installHarnesses(harnesses, {
    apiKey,
    baseUrl: ctx.baseUrl,
    projectDir,
    homeDir,
    defaultModel: activeModel,
    fastModel: activeFastModel,
  });

  for (const res of installResults) {
    recordManagedHarnessInstall(
      {
        scope,
        projectDir,
        harness: res.harness,
        label: res.label,
        targetPath: res.targetPath,
        existedBefore: res.existedBefore ?? Boolean(res.backupPath),
        snapshot: res.snapshot ?? {},
      },
      options.env,
    );
  }

  log("");
  log(
    ansi.bold(
      projectDir
        ? `Configured project (${formatShortPath(projectDir, homeDir)}) with ${activeModel}:`
        : `Configured global coding tools with ${activeModel}:`,
    ),
  );
  for (const res of installResults) {
    const backupNote = res.backupPath
      ? ansi.dim(` (backup: ${res.backupPath})`)
      : "";
    const gitignoreNote = res.gitignoreUpdated
      ? ansi.dim(" (added to .gitignore)")
      : "";
    log(
      `  ${ansi.green("✓")} ${ansi.bold(res.label.padEnd(18))} → ${res.targetPath}${backupNote}${gitignoreNote}`,
    );
  }

  log("");
  log(
    `${ansi.lime("Ready!")} Launch ${ansi.cyan("claude")}, ${ansi.cyan("codex")}, ${ansi.cyan("opencode")}, or ${ansi.cyan("agy")} — or check balance with ${ansi.cyan("sr status")}.`,
  );
  log(
    `${ansi.dim("Tip:")} ${ansi.dim("Need to return to your previous provider configuration? Run")} ${ansi.cyan("npx switchrouter disconnect")} ${ansi.dim("(or")} ${ansi.cyan("sr reset")}${ansi.dim(") anytime.")}`,
  );
  log("");

  return {
    workspaceId: me.workspace.id,
    workspaceName: me.workspace.name,
    planName,
    scope,
    projectDir,
    configuredPaths: installResults.map((r) => r.targetPath),
  };
}
