import { spawn } from "node:child_process";
import { resolveCliContext } from "../config";

export interface RunCommandOptions {
  key?: string;
  baseUrl?: string;
  model?: string;
  fastModel?: string;
  free?: boolean;
  env?: NodeJS.ProcessEnv;
}

export function buildRunnerEnv(
  options: RunCommandOptions = {},
): NodeJS.ProcessEnv {
  const baseEnv = options.env || process.env;
  const ctx = resolveCliContext(
    {
      key: options.key,
      baseUrl: options.baseUrl,
    },
    baseEnv,
  );

  if (!ctx.apiKey) {
    throw new Error(
      "No SwitchRouter API key configured. Run `npx switchrouter connect` first or pass --key sk_sr_...",
    );
  }

  const model =
    options.model?.trim() ||
    (options.free ? "switchrouter/free" : "switchrouter/auto");
  const fastModel =
    options.fastModel?.trim() ||
    (options.free ? "switchrouter/free" : "switchrouter/fast");

  return {
    ...baseEnv,
    SWITCHROUTER_API_KEY: ctx.apiKey,
    SWITCHROUTER_BASE_URL: ctx.baseUrl,
    OPENAI_API_KEY: ctx.apiKey,
    OPENAI_BASE_URL: ctx.baseUrl,
    OPENAI_API_BASE: ctx.baseUrl,
    ANTHROPIC_BASE_URL: ctx.anthropicBaseUrl,
    ANTHROPIC_AUTH_TOKEN: ctx.apiKey,
    ANTHROPIC_MODEL: model,
    ANTHROPIC_SMALL_FAST_MODEL: fastModel,
    GEMINI_API_KEY: ctx.apiKey,
    GOOGLE_GEMINI_BASE_URL: ctx.anthropicBaseUrl,
  };
}

export async function runAgentProcess(
  command: string,
  args: string[],
  options: RunCommandOptions = {},
): Promise<number> {
  const childEnv = buildRunnerEnv(options);

  return new Promise<number>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      env: childEnv,
      shell: process.platform === "win32",
    });

    child.on("error", (err) => {
      reject(
        new Error(
          `Failed to launch "${command}": ${err.message}. Is "${command}" installed on your PATH?`,
        ),
      );
    });

    child.on("close", (code) => {
      resolve(code ?? 0);
    });
  });
}
