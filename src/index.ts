#!/usr/bin/env node
import { runConnectCommand } from "./commands/connect";
import { runDashboardCommand } from "./commands/dashboard";
import { runDisconnectCommand } from "./commands/disconnect";
import { runDoctorCommand } from "./commands/doctor";
import { runInitCommand, type ProjectTemplate } from "./commands/init";
import { runAgentProcess } from "./commands/run";
import { runStatusCommand } from "./commands/status";
import { ansi } from "./format";

export const CLI_VERSION = "0.1.7";

export interface ParsedArgv {
  command: string;
  flags: Record<string, string | boolean>;
  positionals: string[];
}

export function parseCliArgs(argv: string[]): ParsedArgv {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];

    // Once we see `run` and the target binary, pass all remaining args directly to the child process
    if (positionals[0] === "run" && positionals.length >= 2) {
      positionals.push(...argv.slice(i));
      break;
    }

    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx);
        const val = arg.slice(eqIdx + 1);
        flags[key] = val;
        i += 1;
        continue;
      }

      const key = arg.slice(2);
      const booleanFlags = new Set([
        "yes",
        "y",
        "global",
        "g",
        "purge",
        "json",
        "help",
        "h",
        "version",
        "v",
        "no-open",
        "skip-ping",
        "free",
      ]);

      // `--project` / `-p` can be passed bare (`--project`) or with an explicit path (`--project ~/my-app`)
      if (key === "project" || key === "p") {
        const nextArg = argv[i + 1];
        if (
          nextArg &&
          !nextArg.startsWith("-") &&
          positionals.length >= 1
        ) {
          flags.project = nextArg;
          i += 2;
        } else {
          flags.project = true;
          i += 1;
        }
        continue;
      }

      if (
        booleanFlags.has(key) ||
        i + 1 >= argv.length ||
        argv[i + 1].startsWith("-")
      ) {
        flags[key] = true;
        i += 1;
      } else {
        flags[key] = argv[i + 1];
        i += 2;
      }
      continue;
    }

    if (arg.startsWith("-") && arg.length === 2) {
      const short = arg.slice(1);
      if (short === "y") flags.yes = true;
      else if (short === "p") flags.project = true;
      else if (short === "g") flags.global = true;
      else if (short === "h") flags.help = true;
      else if (short === "v") flags.version = true;
      else if (short === "k" && i + 1 < argv.length) {
        flags.key = argv[i + 1];
        i += 2;
        continue;
      } else {
        flags[short] = true;
      }
      i += 1;
      continue;
    }

    positionals.push(arg);
    i += 1;
  }

  const command = positionals[0] || "help";
  return { command, flags, positionals: positionals.slice(1) };
}

export function renderHelpText(): string {
  return `
${ansi.bold(ansi.lime("✦ SwitchRouter CLI"))} ${ansi.dim(`v${CLI_VERSION}`)}
Connect Claude Code, OpenCode, Codex CLI, and developer projects to SwitchRouter.

${ansi.bold("USAGE")}
  npx switchrouter <command> [options]
  sr <command> [options]

${ansi.bold("COMMANDS")}
  ${ansi.cyan("connect")}              Authenticate & configure OpenCode, Claude Code, Codex CLI, and Shell
  ${ansi.cyan("disconnect")}           Restore selected coding tools & environments to your previous setup (alias: ${ansi.cyan("reset")})
  ${ansi.cyan("init")}                 Initialize a Node/TS/Next.js or Python project with .env.local & starter client
  ${ansi.cyan("run <agent> [args]")}   Launch claude, opencode, codex, agy, or aider with SwitchRouter env injected
  ${ansi.cyan("status")}               Show available Naira credits and 5h / 7d / monthly fair-use gauges
  ${ansi.cyan("doctor")}               Verify credentials, harness configs, and ping switchrouter/fast latency
  ${ansi.cyan("dashboard")}            Open your Connect Workspace Overview in the browser
  ${ansi.cyan("topup")}                Open your Connect Plan & Billing page in the browser

${ansi.bold("OPTIONS")}
  --key, -k <sk_sr_...>     SwitchRouter API key (or export SWITCHROUTER_API_KEY)
  --base-url <url>          Custom API base URL (or export SWITCHROUTER_BASE_URL)
  --console-url <url>       Custom Console URL (or export SWITCHROUTER_CONSOLE_URL)
  --project, -p [path]      Scope configuration or reset to a specific project directory
  --global, -g              Scope configuration or reset to global $HOME files
  --harness <list>          Comma-separated harnesses: opencode,claude,codex,antigravity,shell
  --free                    Configure tools or run agents with switchrouter/free (zero-cost pool)
  --purge                   With disconnect/reset: also delete cached ~/.config/switchrouter/config.json
  --template <name>         For init: openai-ts | vercel-ai | python | env-only
  --yes, -y                 Non-interactive mode for autonomous AI agents & CI
  --json                    Output machine-readable JSON (for sr status)
  --help, -h                Show this help message
  --version, -v             Print CLI version

${ansi.bold("EXAMPLES")}
  npx switchrouter connect
  npx switchrouter connect --project
  npx switchrouter disconnect
  sr reset
  sr init
  sr run claude
  sr status
  sr doctor
`;
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const parsed = parseCliArgs(argv);

  if (parsed.flags.version || parsed.command === "version") {
    console.log(CLI_VERSION);
    return;
  }

  if (parsed.flags.help || parsed.command === "help") {
    console.log(renderHelpText());
    return;
  }

  const key =
    typeof parsed.flags.key === "string" ? parsed.flags.key : undefined;
  const baseUrl =
    typeof parsed.flags["base-url"] === "string"
      ? parsed.flags["base-url"]
      : undefined;
  const consoleUrl =
    typeof parsed.flags["console-url"] === "string"
      ? parsed.flags["console-url"]
      : undefined;

  switch (parsed.command) {
    case "connect":
    case "login":
    case "setup": {
      await runConnectCommand({
        key,
        baseUrl,
        consoleUrl,
        project: parsed.flags.project,
        global: Boolean(parsed.flags.global),
        harness:
          typeof parsed.flags.harness === "string"
            ? parsed.flags.harness
            : undefined,
        free: Boolean(parsed.flags.free),
        yes: Boolean(parsed.flags.yes),
      });
      return;
    }

    case "disconnect":
    case "reset":
    case "restore": {
      await runDisconnectCommand({
        project: parsed.flags.project,
        global: Boolean(parsed.flags.global),
        harness:
          typeof parsed.flags.harness === "string"
            ? parsed.flags.harness
            : undefined,
        yes: Boolean(parsed.flags.yes),
        purge: Boolean(parsed.flags.purge),
      });
      return;
    }

    case "init": {
      const template =
        typeof parsed.flags.template === "string"
          ? (parsed.flags.template as ProjectTemplate)
          : undefined;
      await runInitCommand({
        key,
        baseUrl,
        template,
        yes: Boolean(parsed.flags.yes),
      });
      return;
    }

    case "run": {
      const targetCmd = parsed.positionals[0];
      if (!targetCmd) {
        throw new Error(
          "Usage: sr run <claude|opencode|codex|agy|aider> [args...]",
        );
      }
      const exitCode = await runAgentProcess(
        targetCmd,
        parsed.positionals.slice(1),
        {
          key,
          baseUrl,
          free: Boolean(parsed.flags.free),
          model:
            typeof parsed.flags.model === "string"
              ? parsed.flags.model
              : undefined,
        },
      );
      process.exitCode = exitCode;
      return;
    }

    case "status":
    case "usage":
    case "limits": {
      await runStatusCommand({
        key,
        baseUrl,
        json: Boolean(parsed.flags.json),
      });
      return;
    }

    case "doctor":
    case "ping": {
      const res = await runDoctorCommand({
        key,
        baseUrl,
        skipPing: Boolean(parsed.flags["skip-ping"]),
      });
      if (!res.ok) {
        process.exitCode = 1;
      }
      return;
    }

    case "dashboard":
    case "console": {
      await runDashboardCommand({
        key,
        baseUrl,
        consoleUrl,
        section: "overview",
        noOpen: Boolean(parsed.flags["no-open"]),
      });
      return;
    }

    case "renew":
    case "topup":
    case "billing": {
      await runDashboardCommand({
        key,
        baseUrl,
        consoleUrl,
        section: "billing",
        noOpen: Boolean(parsed.flags["no-open"]),
      });
      return;
    }

    default: {
      console.error(`${ansi.red("Error:")} Unknown command "${parsed.command}".`);
      console.log(renderHelpText());
      process.exitCode = 1;
    }
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(
      `\n${ansi.red("✗ Error:")} ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}

export {
  runConnectCommand,
  runDisconnectCommand,
  runInitCommand,
  runAgentProcess,
  runStatusCommand,
  runDoctorCommand,
  runDashboardCommand,
};
