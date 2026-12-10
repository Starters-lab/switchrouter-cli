import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ConnectMeResponse } from "../api";
import { runConnectCommand } from "../commands/connect";
import { resolveDashboardUrl, runDashboardCommand } from "../commands/dashboard";
import {
  discoverConfiguredEntries,
  runDisconnectCommand,
} from "../commands/disconnect";
import { runDoctorCommand } from "../commands/doctor";
import { runInitCommand } from "../commands/init";
import { buildRunnerEnv } from "../commands/run";
import { runStatusCommand } from "../commands/status";
import {
  deriveAnthropicBaseUrl,
  deriveConsoleUrlFromApiBaseUrl,
  maskApiKey,
  normalizeBaseUrl,
  readCliConfig,
  resolveCliContext,
  writeCliConfig,
} from "../config";
import { formatMinorCurrency, renderAsciiGauge } from "../format";
import { configureClaudeCode } from "../harnesses/claude";
import {
  configureAntigravityCli,
  restoreAntigravityCli,
} from "../harnesses/antigravity";
import { configureCodexCli } from "../harnesses/codex";
import { configureOpenCode } from "../harnesses/opencode";
import { configureShellProfile } from "../harnesses/shell";
import { parseJsoncObject } from "../harnesses/utils";
import { parseCliArgs } from "../index";

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "switchrouter-cli-test-"));
}

const MOCK_CONNECT_ME: ConnectMeResponse = {
  workspace: {
    id: "ws-connect-123",
    name: "Lagos Builder Workspace",
    slug: "lagos-builder",
    kind: "connect",
    currency: "NGN",
  },
  subscription: {
    id: "sub-123",
    status: "active",
    plan: {
      slug: "builder",
      name: "Builder",
      price_minor: 1500_000,
      monthly_credit_minor: 1500_000,
    },
    credits: {
      included_remaining_minor: 1490_931,
      rollover_remaining_minor: 333_416,
      topup_remaining_minor: 0,
      total_available_minor: 1824_347,
    },
    current_period_start: "2026-11-19T00:00:00.000Z",
    current_period_end: "2026-12-19T00:00:00.000Z",
    auto_renew: true,
  },
  limits: {
    five_hour: {
      used_minor: 75_000,
      limit_minor: 150_000,
      remaining_minor: 75_000,
      percent_used: 50,
      resets_at: new Date(Date.now() + 45 * 60_000).toISOString(),
    },
    seven_day: {
      used_minor: 111_000,
      limit_minor: 500_000,
      remaining_minor: 389_000,
      percent_used: 22.2,
      resets_at: new Date(Date.now() + 6 * 24 * 3600_000).toISOString(),
    },
    monthly: {
      used_minor: 9_069,
      limit_minor: 1833_416,
      remaining_minor: 1824_347,
      percent_used: 0.5,
      resets_at: "2026-12-19T00:00:00.000Z",
    },
  },
  models: [
    "switchrouter/auto",
    "switchrouter/code",
    "switchrouter/fast",
    "switchrouter/deep",
  ],
  console_url: "https://switchrouter.ai",
  links: {
    overview: "https://switchrouter.ai/w/ws-connect-123/overview",
    billing: "https://switchrouter.ai/w/ws-connect-123/billing",
    keys: "https://switchrouter.ai/w/ws-connect-123/api-keys",
    activity: "https://switchrouter.ai/w/ws-connect-123/usage",
  },
};

function createMockFetch(
  overrideMe?: Partial<ConnectMeResponse>,
): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/connect/me")) {
      return new Response(
        JSON.stringify({ ...MOCK_CONNECT_ME, ...overrideMe }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    if (url.endsWith("/chat/completions")) {
      return new Response(
        JSON.stringify({
          id: "chatcmpl-ping",
          model: "anthropic.claude-haiku-4-5",
          choices: [{ message: { role: "assistant", content: "ok" } }],
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "x-switchrouter-model": "anthropic.claude-haiku-4-5",
            "x-switchrouter-connect-tier": "fast",
          },
        },
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;
}

describe("SwitchRouter CLI (packages/cli)", () => {
  it("formats integer minor units (kobo/cents) with BigInt arithmetic and never floats", () => {
    expect(formatMinorCurrency(1824347, "NGN")).toBe("₦18,243.47");
    expect(formatMinorCurrency("1500000", "NGN")).toBe("₦15,000.00");
    expect(formatMinorCurrency(3333n, "NGN")).toBe("₦33.33");
    expect(formatMinorCurrency(1200, "USD")).toBe("$12.00");
    expect(formatMinorCurrency(0, "NGN")).toBe("₦0.00");
  });

  it("renders a 20-segment ASCII progress gauge accurately", () => {
    expect(renderAsciiGauge(0, 20, false)).toBe("[░░░░░░░░░░░░░░░░░░░░]");
    expect(renderAsciiGauge(50, 20, false)).toBe("[██████████░░░░░░░░░░]");
    expect(renderAsciiGauge(100, 20, false)).toBe("[████████████████████]");
  });

  it("normalizes API and Console URLs dynamically without hardcoding", () => {
    expect(normalizeBaseUrl("https://api.switchrouter.ai")).toBe(
      "https://api.switchrouter.ai/v1",
    );
    expect(normalizeBaseUrl("http://localhost:4000/v1/")).toBe(
      "http://localhost:4000/v1",
    );
    expect(deriveAnthropicBaseUrl("https://api.switchrouter.ai/v1")).toBe(
      "https://api.switchrouter.ai",
    );
    expect(
      deriveConsoleUrlFromApiBaseUrl("https://api.switchrouter.ai/v1"),
    ).toBe("https://switchrouter.ai");
    expect(deriveConsoleUrlFromApiBaseUrl("http://localhost:4000/v1")).toBe(
      "http://localhost:3000",
    );
  });

  it("writes ~/.config/switchrouter/config.json with 0600 permissions and masks keys", () => {
    const tempDir = createTempDir();
    const env = { SWITCHROUTER_CONFIG_DIR: tempDir };
    const configPath = writeCliConfig(
      {
        apiKey: "sk_sr_live_1234567890abcdef",
        baseUrl: "https://staging-api.switchrouter.ai/v1",
        consoleUrl: "https://staging.switchrouter.ai",
        workspaceId: "ws-999",
      },
      env,
    );

    expect(fs.existsSync(configPath)).toBe(true);
    if (process.platform !== "win32") {
      const mode = fs.statSync(configPath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    const stored = readCliConfig(env);
    expect(stored.apiKey).toBe("sk_sr_live_1234567890abcdef");
    expect(stored.baseUrl).toBe("https://staging-api.switchrouter.ai/v1");
    expect(maskApiKey(stored.apiKey)).toBe("sk_sr_liv...cdef");

    const ctx = resolveCliContext({}, env);
    expect(ctx.baseUrl).toBe("https://staging-api.switchrouter.ai/v1");
    expect(ctx.consoleUrl).toBe("https://staging.switchrouter.ai");
  });

  it("non-destructively merges OpenCode opencode.jsonc while preserving header comments and existing providers", () => {
    const tempDir = createTempDir();
    const openCodeDir = path.join(tempDir, ".config", "opencode");
    fs.mkdirSync(openCodeDir, { recursive: true });
    const configPath = path.join(openCodeDir, "opencode.jsonc");

    fs.writeFileSync(
      configPath,
      `// My personal OpenCode config
{
  "$schema": "https://opencode.ai/config.json",
  // Existing custom provider
  "provider": {
    "my-other-provider": {
      "name": "Other",
    },
  },
}
`,
      "utf8",
    );

    const res = configureOpenCode({
      apiKey: "sk_sr_test_key_12345",
      baseUrl: "https://api.switchrouter.ai/v1",
      homeDir: tempDir,
    });

    expect(res.backupPath).toBe(`${configPath}.bak`);
    expect(fs.existsSync(res.backupPath!)).toBe(true);

    const updatedRaw = fs.readFileSync(configPath, "utf8");
    expect(updatedRaw.startsWith("// My personal OpenCode config")).toBe(true);

    const parsed = parseJsoncObject(updatedRaw);
    expect(parsed.model).toBe("switchrouter-connect/switchrouter/auto");
    const providers = parsed.provider as Record<string, unknown>;
    expect(providers["my-other-provider"]).toEqual({ name: "Other" });
    expect(providers["switchrouter-connect"]).toBeDefined();
  });

  it("configures Claude Code in project mode and adds .claude/settings.local.json to .gitignore", () => {
    const projectDir = createTempDir();
    const res = configureClaudeCode({
      apiKey: "sk_sr_test_claude_key",
      baseUrl: "https://api.switchrouter.ai/v1",
      projectDir,
    });

    expect(res.targetPath).toBe(
      path.join(projectDir, ".claude", "settings.local.json"),
    );
    expect(res.gitignoreUpdated).toBe(true);

    const parsed = JSON.parse(fs.readFileSync(res.targetPath, "utf8"));
    expect(parsed.env).toEqual({
      ANTHROPIC_BASE_URL: "https://api.switchrouter.ai",
      ANTHROPIC_AUTH_TOKEN: "sk_sr_test_claude_key",
      ANTHROPIC_MODEL: "switchrouter/auto",
      ANTHROPIC_SMALL_FAST_MODEL: "switchrouter/fast",
      CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "65",
    });

    const gitignore = fs.readFileSync(
      path.join(projectDir, ".gitignore"),
      "utf8",
    );
    expect(gitignore).toContain(".claude/settings.local.json");
  });

  it("configures Codex CLI config.toml idempotently with wire_api = responses", () => {
    const homeDir = createTempDir();
    const res1 = configureCodexCli({
      apiKey: "sk_sr_codex",
      baseUrl: "https://api.switchrouter.ai/v1",
      homeDir,
    });
    const res2 = configureCodexCli({
      apiKey: "sk_sr_codex",
      baseUrl: "https://staging-api.switchrouter.ai/v1",
      homeDir,
    });

    expect(res2.backupPath).toBe(`${res1.targetPath}.bak`);
    const toml = fs.readFileSync(res2.targetPath, "utf8");
    expect(toml).toContain('model = "switchrouter/auto"');
    expect(toml).toContain('model_provider = "switchrouter"');
    expect(toml).toContain('base_url = "https://staging-api.switchrouter.ai/v1"');
    expect(toml).toContain('wire_api = "responses"');
    expect(toml.match(/\[model_providers\.switchrouter\]/g)?.length).toBe(1);
  });

  it("updates shell profile idempotently between markers", () => {
    const homeDir = createTempDir();
    const zshrc = path.join(homeDir, ".zshrc");
    fs.writeFileSync(zshrc, 'export PATH="$HOME/bin:$PATH"\n', "utf8");

    configureShellProfile({
      apiKey: "sk_sr_first",
      baseUrl: "https://api.switchrouter.ai/v1",
      homeDir,
      shellEnv: "/bin/zsh",
    });
    configureShellProfile({
      apiKey: "sk_sr_second",
      baseUrl: "https://api.switchrouter.ai/v1",
      homeDir,
      shellEnv: "/bin/zsh",
    });

    const content = fs.readFileSync(zshrc, "utf8");
    expect(content).toContain('export PATH="$HOME/bin:$PATH"');
    expect(content).toContain('export SWITCHROUTER_API_KEY="sk_sr_second"');
    expect(content).not.toContain("sk_sr_first");
  });

  it("runs `sr connect --key ... --yes` end-to-end and configures harnesses", async () => {
    const tempHome = createTempDir();
    const tempConfig = createTempDir();
    const logs: string[] = [];

    const result = await runConnectCommand({
      key: "sk_sr_live_connect_test_9999",
      baseUrl: "https://api.switchrouter.ai/v1",
      homeDir: tempHome,
      harness: "opencode,claude,codex,shell",
      yes: true,
      env: { SWITCHROUTER_CONFIG_DIR: tempConfig },
      fetchImpl: createMockFetch(),
      log: (line) => logs.push(line),
    });

    expect(result.workspaceId).toBe("ws-connect-123");
    expect(result.planName).toBe("Builder");
    expect(result.configuredPaths.length).toBe(4);
    expect(logs.join("\n")).toContain("₦18,243.47");
  });

  it("initializes a TypeScript/Vercel-AI project with `sr init`", async () => {
    const projectDir = createTempDir();
    const tempConfig = createTempDir();
    fs.writeFileSync(
      path.join(projectDir, "package.json"),
      JSON.stringify({
        name: "my-next-app",
        dependencies: { ai: "^4.0.0" },
      }),
      "utf8",
    );

    const res = await runInitCommand({
      key: "sk_sr_project_init_key",
      baseUrl: "https://api.switchrouter.ai/v1",
      projectDir,
      env: { SWITCHROUTER_CONFIG_DIR: tempConfig },
      log: () => {},
    });

    expect(res.template).toBe("vercel-ai");
    expect(fs.existsSync(res.envPath)).toBe(true);
    expect(res.scaffoldPath).toBe(
      path.join(projectDir, "lib", "switchrouter.ts"),
    );
    expect(fs.readFileSync(res.scaffoldPath!, "utf8")).toContain(
      "createOpenAICompatible",
    );
    expect(
      fs.readFileSync(path.join(projectDir, ".gitignore"), "utf8"),
    ).toContain(".env.local");
  });

  it("injects ephemeral environment variables for `sr run`", () => {
    const tempConfig = createTempDir();
    writeCliConfig(
      {
        apiKey: "sk_sr_runner_key_123",
        baseUrl: "https://api.switchrouter.ai/v1",
      },
      { SWITCHROUTER_CONFIG_DIR: tempConfig },
    );

    const env = buildRunnerEnv({
      env: { SWITCHROUTER_CONFIG_DIR: tempConfig },
    });

    expect(env.SWITCHROUTER_API_KEY).toBe("sk_sr_runner_key_123");
    expect(env.OPENAI_BASE_URL).toBe("https://api.switchrouter.ai/v1");
    expect(env.ANTHROPIC_BASE_URL).toBe("https://api.switchrouter.ai");
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("sk_sr_runner_key_123");
    expect(env.ANTHROPIC_MODEL).toBe("switchrouter/auto");
    expect(env.ANTHROPIC_SMALL_FAST_MODEL).toBe("switchrouter/fast");
  });

  it("runs `sr status`, `sr doctor`, and dynamic `sr dashboard` / `sr topup` without hardcoded URLs", async () => {
    const tempConfig = createTempDir();
    const env = { SWITCHROUTER_CONFIG_DIR: tempConfig };
    writeCliConfig(
      {
        apiKey: "sk_sr_status_key_123",
        baseUrl: "https://custom-api.example.com/v1",
      },
      env,
    );

    const statusLogs: string[] = [];
    await runStatusCommand({
      env,
      fetchImpl: createMockFetch({
        console_url: "https://console.example.com",
        links: {
          overview: "https://console.example.com/w/ws-connect-123/overview",
          billing: "https://console.example.com/w/ws-connect-123/billing",
        },
      }),
      log: (l) => statusLogs.push(l),
    });
    const statusOutput = statusLogs.join("\n");
    expect(statusOutput).toContain("Lagos Builder Workspace");
    expect(statusOutput).toContain("₦18,243.47");
    expect(statusOutput).toContain("5-hour limit");

    const docRes = await runDoctorCommand({
      env,
      fetchImpl: createMockFetch(),
      log: () => {},
    });
    expect(docRes.ok).toBe(true);
    expect(docRes.pingOk).toBe(true);

    const overviewUrl = await resolveDashboardUrl({
      env,
      section: "overview",
      fetchImpl: createMockFetch({
        console_url: "https://console.example.com",
        links: {
          overview: "https://console.example.com/w/ws-connect-123/overview",
          billing: "https://console.example.com/w/ws-connect-123/billing",
        },
      }),
    });
    expect(overviewUrl).toBe(
      "https://console.example.com/w/ws-connect-123/overview",
    );

    let openedUrl = "";
    await runDashboardCommand({
      env,
      section: "billing",
      fetchImpl: createMockFetch({
        console_url: "https://console.example.com",
        links: {
          overview: "https://console.example.com/w/ws-connect-123/overview",
          billing: "https://console.example.com/w/ws-connect-123/billing",
        },
      }),
      openBrowser: (u) => {
        openedUrl = u;
      },
      log: () => {},
    });
    expect(openedUrl).toBe(
      "https://console.example.com/w/ws-connect-123/billing",
    );
  });

  it("parses CLI arguments and pass-through arguments for `sr run`", () => {
    const parsedConnect = parseCliArgs([
      "connect",
      "--key",
      "sk_sr_123",
      "--project",
      "--yes",
    ]);
    expect(parsedConnect.command).toBe("connect");
    expect(parsedConnect.flags.key).toBe("sk_sr_123");
    expect(parsedConnect.flags.project).toBe(true);
    expect(parsedConnect.flags.yes).toBe(true);

    const parsedRun = parseCliArgs([
      "run",
      "claude",
      "--dangerously-skip-permissions",
      "-p",
      "fix tests",
    ]);
    expect(parsedRun.command).toBe("run");
    expect(parsedRun.positionals).toEqual([
      "claude",
      "--dangerously-skip-permissions",
      "-p",
      "fix tests",
    ]);

    const parsedProjectPath = parseCliArgs([
      "connect",
      "--project",
      "./apps/payments",
    ]);
    expect(parsedProjectPath.flags.project).toBe("./apps/payments");
  });

  it("isolates project-scoped `sr connect`, preserves original settings across re-runs, and selectively resets tool+environment pairs via `sr disconnect`", async () => {
    const tempHome = createTempDir();
    const tempConfig = createTempDir();
    const projectA = createTempDir();
    const env = { SWITCHROUTER_CONFIG_DIR: tempConfig };

    // 1. Seed pre-existing developer configs in Project A (Claude with MCPs + Codex with OpenAI)
    //    and in Global $HOME (OpenCode with custom provider & default model)
    fs.mkdirSync(path.join(projectA, ".claude"), { recursive: true });
    fs.writeFileSync(
      path.join(projectA, ".claude", "settings.local.json"),
      JSON.stringify(
        {
          mcpServers: { notion: { command: "npx", args: ["notion-mcp"] } },
          env: {
            ANTHROPIC_MODEL: "claude-opus-4-6",
            MY_CUSTOM_FLAG: "keep-me",
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    fs.mkdirSync(path.join(projectA, ".codex"), { recursive: true });
    fs.writeFileSync(
      path.join(projectA, ".codex", "config.toml"),
      `model = "gpt-5-codex"\nmodel_provider = "openai"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\n`,
      "utf8",
    );

    fs.mkdirSync(path.join(tempHome, ".config", "opencode"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(tempHome, ".config", "opencode", "opencode.jsonc"),
      `{\n  "model": "anthropic/claude-sonnet-4-5",\n  "provider": {\n    "keep-provider": { "name": "Keep" }\n  }\n}\n`,
      "utf8",
    );

    // 2. Connect Project A TWICE (verifying idempotency & that 2nd run never overwrites original snapshot)
    const connectLogs: string[] = [];
    await runConnectCommand({
      key: "sk_sr_proj_first",
      baseUrl: "https://api.switchrouter.dev/v1",
      homeDir: tempHome,
      project: projectA,
      harness: "claude,codex",
      yes: true,
      env,
      fetchImpl: createMockFetch(),
      log: (l) => connectLogs.push(l),
    });
    await runConnectCommand({
      key: "sk_sr_proj_second",
      baseUrl: "https://api.switchrouter.dev/v1",
      homeDir: tempHome,
      project: projectA,
      harness: "claude,codex",
      yes: true,
      env,
      fetchImpl: createMockFetch(),
      log: () => {},
    });

    // Global Claude/Codex must remain completely untouched by project-scoped connect
    expect(
      fs.existsSync(path.join(tempHome, ".claude", "settings.json")),
    ).toBe(false);
    expect(connectLogs.join("\n")).toContain("npx switchrouter disconnect");

    // Also connect Global OpenCode
    await runConnectCommand({
      key: "sk_sr_global_key",
      baseUrl: "https://api.switchrouter.dev/v1",
      homeDir: tempHome,
      global: true,
      harness: "opencode",
      yes: true,
      env,
      fetchImpl: createMockFetch(),
      log: () => {},
    });

    // Add a new MCP server AFTER connecting SwitchRouter to verify surgical restore keeps user additions
    const midClaude = JSON.parse(
      fs.readFileSync(
        path.join(projectA, ".claude", "settings.local.json"),
        "utf8",
      ),
    );
    midClaude.mcpServers.linear = { command: "npx", args: ["linear-mcp"] };
    fs.writeFileSync(
      path.join(projectA, ".claude", "settings.local.json"),
      JSON.stringify(midClaude, null, 2),
      "utf8",
    );

    // 3. Discover entries from ANY directory: should see Project A (claude, codex) + Global (opencode)
    const discovered = discoverConfiguredEntries({
      homeDir: tempHome,
      cwd: tempHome,
      env,
    });
    expect(discovered.length).toBe(3);

    // 4. Selectively reset ONLY Project A (claude + codex), leaving Global OpenCode active!
    const disRes = await runDisconnectCommand({
      homeDir: tempHome,
      env,
      promptEntries: async (available) =>
        available.filter((e) => e.scope === "project"),
      log: () => {},
    });
    expect(disRes.restoredPaths.length).toBe(2);

    // Verify Claude Code in Project A restored original ANTHROPIC_MODEL, removed SwitchRouter keys, AND kept both MCPs!
    const restoredClaude = JSON.parse(
      fs.readFileSync(
        path.join(projectA, ".claude", "settings.local.json"),
        "utf8",
      ),
    );
    expect(restoredClaude.env).toEqual({
      ANTHROPIC_MODEL: "claude-opus-4-6",
      MY_CUSTOM_FLAG: "keep-me",
    });
    expect(restoredClaude.mcpServers.notion).toBeDefined();
    expect(restoredClaude.mcpServers.linear).toBeDefined();

    // Verify Codex CLI in Project A restored model & model_provider AND kept [mcp_servers.github]
    const restoredCodex = fs.readFileSync(
      path.join(projectA, ".codex", "config.toml"),
      "utf8",
    );
    expect(restoredCodex).toContain('model = "gpt-5-codex"');
    expect(restoredCodex).toContain('model_provider = "openai"');
    expect(restoredCodex).not.toContain("switchrouter");
    expect(restoredCodex).toContain("[mcp_servers.github]");

    // Verify Global OpenCode is STILL active on SwitchRouter
    const stillActiveOpenCode = parseJsoncObject(
      fs.readFileSync(
        path.join(tempHome, ".config", "opencode", "opencode.jsonc"),
        "utf8",
      ),
    );
    expect(stillActiveOpenCode.model).toBe(
      "switchrouter-connect/switchrouter/auto",
    );

    // 5. Now reset Global OpenCode too -> restores original model & keeps `keep-provider`
    await runDisconnectCommand({
      homeDir: tempHome,
      global: true,
      yes: true,
      env,
      log: () => {},
    });
    const restoredOpenCode = parseJsoncObject(
      fs.readFileSync(
        path.join(tempHome, ".config", "opencode", "opencode.jsonc"),
        "utf8",
      ),
    );
    expect(restoredOpenCode.model).toBe("anthropic/claude-sonnet-4-5");
    expect(
      (restoredOpenCode.provider as Record<string, unknown>)[
        "switchrouter-connect"
      ],
    ).toBeUndefined();
    expect(
      (restoredOpenCode.provider as Record<string, unknown>)["keep-provider"],
    ).toEqual({ name: "Keep" });
  });

  it("removes SwitchRouter-created files cleanly when disconnecting a fresh project", async () => {
    const tempHome = createTempDir();
    const tempConfig = createTempDir();
    const freshProject = createTempDir();
    const env = { SWITCHROUTER_CONFIG_DIR: tempConfig };

    await runConnectCommand({
      key: "sk_sr_fresh_proj",
      baseUrl: "https://api.switchrouter.dev/v1",
      homeDir: tempHome,
      project: freshProject,
      harness: "claude,codex,shell",
      yes: true,
      env,
      fetchImpl: createMockFetch(),
      log: () => {},
    });

    expect(
      fs.existsSync(path.join(freshProject, ".claude", "settings.local.json")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(freshProject, ".codex", "config.toml")),
    ).toBe(true);
    expect(fs.existsSync(path.join(freshProject, ".env.local"))).toBe(true);

    await runDisconnectCommand({
      homeDir: tempHome,
      project: freshProject,
      yes: true,
      env,
      log: () => {},
    });

    expect(
      fs.existsSync(path.join(freshProject, ".claude", "settings.local.json")),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(freshProject, ".codex", "config.toml")),
    ).toBe(false);
    expect(fs.existsSync(path.join(freshProject, ".env.local"))).toBe(false);
  });

  it("configures and cleanly restores Antigravity CLI (agy) settings", () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "sr-agy-"));
    const agyDir = path.join(tempHome, ".gemini", "antigravity-cli");
    fs.mkdirSync(agyDir, { recursive: true });
    const settingsPath = path.join(agyDir, "settings.json");
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ colorScheme: "tokyo night", model: "Gemini 4 Neon" }, null, 2),
      "utf8",
    );

    const installed = configureAntigravityCli({
      apiKey: "sk_sr_agy_test",
      baseUrl: "https://api.switchrouter.dev/v1",
      homeDir: tempHome,
    });

    const configured = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    expect(configured.colorScheme).toBe("tokyo night");
    expect(configured.modelProvider).toBe("gemini");
    expect(configured.model).toBe("Gemini 4 Neon");
    expect(configured.customModelsConfig).toBeUndefined();

    const restored = restoreAntigravityCli({
      id: "global:global:antigravity",
      scope: "global",
      harness: "antigravity",
      label: installed.label,
      targetPath: installed.targetPath,
      existedBefore: installed.existedBefore ?? false,
      configuredAt: new Date().toISOString(),
      snapshot: installed.snapshot ?? {},
    });
    expect(restored.restored).toBe(true);
    expect(restored.removedFile).toBe(false);

    const after = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    expect(after.colorScheme).toBe("tokyo night");
    expect(after.model).toBe("Gemini 4 Neon");
    expect(after.modelProvider).toBeUndefined();
    expect(after.customModelsConfig).toBeUndefined();
  });

  it("supports --free mode for connect and sr run (switchrouter/free)", async () => {
    const tempHome = createTempDir();
    const tempConfig = createTempDir();
    const projectDir = createTempDir();
    const env = { SWITCHROUTER_CONFIG_DIR: tempConfig };

    const parsed = parseCliArgs(["connect", "--free", "--project", "--yes"]);
    expect(parsed.flags.free).toBe(true);

    await runConnectCommand({
      key: "sk_sr_free_mode_test",
      baseUrl: "https://api.switchrouter.dev/v1",
      homeDir: tempHome,
      project: projectDir,
      harness: "claude,codex,opencode",
      free: true,
      yes: true,
      env,
      fetchImpl: createMockFetch(),
      log: () => {},
    });

    const claudeCfg = JSON.parse(
      fs.readFileSync(path.join(projectDir, ".claude", "settings.local.json"), "utf8"),
    );
    expect(claudeCfg.env.ANTHROPIC_MODEL).toBe("switchrouter/free");
    expect(claudeCfg.env.ANTHROPIC_SMALL_FAST_MODEL).toBe("switchrouter/free");

    const codexCfg = fs.readFileSync(
      path.join(projectDir, ".codex", "config.toml"),
      "utf8",
    );
    expect(codexCfg).toContain('model = "switchrouter/free"');

    const openCodeCfg = parseJsoncObject(
      fs.readFileSync(path.join(projectDir, "opencode.jsonc"), "utf8"),
    );
    expect(openCodeCfg.model).toBe("switchrouter-connect/switchrouter/free");
    expect(openCodeCfg.small_model).toBe("switchrouter-connect/switchrouter/free");

    const runnerEnv = buildRunnerEnv({
      key: "sk_sr_free_mode_test",
      baseUrl: "https://api.switchrouter.dev/v1",
      free: true,
    });
    expect(runnerEnv.ANTHROPIC_MODEL).toBe("switchrouter/free");
    expect(runnerEnv.ANTHROPIC_SMALL_FAST_MODEL).toBe("switchrouter/free");
  });
});
