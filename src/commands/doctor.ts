import * as fs from "node:fs";
import { fetchConnectMe, pingFastTier } from "../api";
import { maskApiKey, resolveCliContext } from "../config";
import { ansi, formatMinorCurrency } from "../format";
import { getAntigravitySettingsPath } from "../harnesses/antigravity";
import { getClaudeSettingsPath } from "../harnesses/claude";
import { getCodexConfigPath } from "../harnesses/codex";
import { getOpenCodeConfigPath } from "../harnesses/opencode";

export interface DoctorCommandOptions {
  key?: string;
  baseUrl?: string;
  homeDir?: string;
  projectDir?: string;
  skipPing?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export async function runDoctorCommand(
  options: DoctorCommandOptions = {},
): Promise<{
  ok: boolean;
  authOk: boolean;
  pingOk: boolean;
  latencyMs?: number;
}> {
  const log = options.log || ((line: string) => console.log(line));
  const ctx = resolveCliContext(
    {
      key: options.key,
      baseUrl: options.baseUrl,
    },
    options.env,
  );

  log("");
  log(`${ansi.bold(ansi.lime("✦ SwitchRouter Doctor"))}`);
  log(`  ${ansi.dim(`API Endpoint: ${ctx.baseUrl}`)}`);
  log("");

  // 1. Credentials & permissions check
  if (!ctx.apiKey) {
    log(
      `  ${ansi.red("✗")} ${ansi.bold("Credentials:")} No API key found. Run ${ansi.cyan("npx switchrouter connect")}.`,
    );
    return { ok: false, authOk: false, pingOk: false };
  }

  let permNote = "";
  if (fs.existsSync(ctx.configPath) && process.platform !== "win32") {
    try {
      const stat = fs.statSync(ctx.configPath);
      const mode = stat.mode & 0o777;
      permNote = ` · mode 0${mode.toString(8)}`;
    } catch {
      // ignore
    }
  }
  log(
    `  ${ansi.green("✓")} ${ansi.bold("Credentials:")} ${maskApiKey(ctx.apiKey)} (${ctx.configPath}${permNote})`,
  );

  // 2. Connect API & Subscription check
  let authOk = false;
  try {
    const me = await fetchConnectMe(ctx.apiKey, ctx.baseUrl, options.fetchImpl);
    authOk = true;
    const currency = me.workspace.currency || "NGN";
    const credits = formatMinorCurrency(
      me.subscription?.credits?.total_available_minor ??
        me.subscription?.total_available_minor ??
        0,
      currency,
    );
    const plan = me.subscription?.plan?.name || "None";
    log(
      `  ${ansi.green("✓")} ${ansi.bold("Workspace:")}   ${me.workspace.name} · Plan: ${plan} · Available: ${ansi.lime(credits)}`,
    );
  } catch (err) {
    log(
      `  ${ansi.red("✗")} ${ansi.bold("Workspace:")}   ${err instanceof Error ? err.message : String(err)}`,
    );
    return { ok: false, authOk: false, pingOk: false };
  }

  // 3. Harness config audit
  const openCodePath = getOpenCodeConfigPath({
    homeDir: options.homeDir,
    projectDir: options.projectDir,
  });
  const claudePath = getClaudeSettingsPath({
    homeDir: options.homeDir,
    projectDir: options.projectDir,
  });
  const codexPath = getCodexConfigPath({
    homeDir: options.homeDir,
    projectDir: options.projectDir,
  });
  const agyPath = getAntigravitySettingsPath({
    homeDir: options.homeDir,
  });

  const configuredHarnesses: string[] = [];
  if (fs.existsSync(openCodePath)) configuredHarnesses.push("OpenCode");
  if (fs.existsSync(claudePath)) configuredHarnesses.push("Claude Code");
  if (fs.existsSync(codexPath)) configuredHarnesses.push("Codex CLI");
  if (fs.existsSync(agyPath)) configuredHarnesses.push("Antigravity CLI (agy)");

  log(
    `  ${ansi.green("✓")} ${ansi.bold("Harnesses:")}   ${configuredHarnesses.length > 0 ? configuredHarnesses.join(", ") : "None detected yet (run `sr connect`)"}`,
  );

  // 4. Live inference ping
  if (options.skipPing) {
    log("");
    return { ok: authOk, authOk, pingOk: true };
  }

  const ping = await pingFastTier(ctx.apiKey, ctx.baseUrl, options.fetchImpl);
  if (ping.ok) {
    const resolvedNote = ping.resolvedModel
      ? ` → ${ping.resolvedModel}`
      : "";
    log(
      `  ${ansi.green("✓")} ${ansi.bold("Router Ping:")} switchrouter/fast${resolvedNote} responded in ${ansi.lime(`${ping.latencyMs}ms`)}`,
    );
  } else {
    log(
      `  ${ansi.yellow("!")} ${ansi.bold("Router Ping:")} ${ping.error || "Failed"} (${ping.latencyMs}ms)`,
    );
  }

  log("");
  return {
    ok: authOk && ping.ok,
    authOk,
    pingOk: ping.ok,
    latencyMs: ping.latencyMs,
  };
}
