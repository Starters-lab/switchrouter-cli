import * as fs from "node:fs";
import * as path from "node:path";
import { resolveCliContext } from "../config";
import { ansi } from "../format";
import { configureShellProfile } from "../harnesses/shell";
import { ensureGitignoreEntries } from "../harnesses/utils";

export type ProjectTemplate =
  | "openai-ts"
  | "vercel-ai"
  | "python"
  | "env-only";

export interface InitCommandOptions {
  key?: string;
  baseUrl?: string;
  projectDir?: string;
  template?: ProjectTemplate;
  yes?: boolean;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

export function detectProjectTemplate(projectDir: string): ProjectTemplate {
  const pkgPath = path.join(projectDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
      };
      if (deps["ai"] || deps["@ai-sdk/openai-compatible"]) {
        return "vercel-ai";
      }
      return "openai-ts";
    } catch {
      return "openai-ts";
    }
  }

  if (
    fs.existsSync(path.join(projectDir, "pyproject.toml")) ||
    fs.existsSync(path.join(projectDir, "requirements.txt"))
  ) {
    return "python";
  }

  return "env-only";
}

function renderTypeScriptOpenAiStarter(baseUrl: string): string {
  return `import OpenAI from "openai";

/**
 * SwitchRouter OpenAI-compatible client.
 * Uses switchrouter/auto (Connect smart router) or any explicit catalogue slug (e.g. deepseek.v3.2).
 */
export const switchrouter = new OpenAI({
  apiKey: process.env.SWITCHROUTER_API_KEY,
  baseURL: process.env.SWITCHROUTER_BASE_URL || "${baseUrl}",
  defaultHeaders: {
    "X-Title": "My App",
  },
});
`;
}

function renderVercelAiStarter(baseUrl: string): string {
  return `import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/**
 * SwitchRouter provider for the Vercel AI SDK.
 * Usage: generateText({ model: switchrouter("switchrouter/auto"), prompt: "..." })
 */
export const switchrouter = createOpenAICompatible({
  name: "switchrouter",
  apiKey: process.env.SWITCHROUTER_API_KEY,
  baseURL: process.env.SWITCHROUTER_BASE_URL || "${baseUrl}",
  headers: {
    "X-Title": "My App",
  },
});
`;
}

function renderPythonStarter(baseUrl: string): string {
  return `import os
from openai import OpenAI

# SwitchRouter OpenAI-compatible client
switchrouter = OpenAI(
    api_key=os.environ.get("SWITCHROUTER_API_KEY"),
    base_url=os.environ.get("SWITCHROUTER_BASE_URL", "${baseUrl}"),
    default_headers={"X-Title": "My Python App"},
)
`;
}

export async function runInitCommand(
  options: InitCommandOptions = {},
): Promise<{
  envPath: string;
  scaffoldPath: string | null;
  template: ProjectTemplate;
  gitignoreUpdated: boolean;
}> {
  const log = options.log || ((line: string) => console.log(line));
  const projectDir = options.projectDir || process.cwd();
  const ctx = resolveCliContext(
    {
      key: options.key,
      baseUrl: options.baseUrl,
    },
    options.env,
  );

  const apiKey = ctx.apiKey || "sk_sr_your_key_here";
  const template = options.template || detectProjectTemplate(projectDir);

  const envRes = configureShellProfile({
    apiKey,
    baseUrl: ctx.baseUrl,
    projectDir,
  });

  const gitignoreUpdated =
    Boolean(envRes.gitignoreUpdated) ||
    ensureGitignoreEntries(projectDir, [".env", ".env.local"]);

  let scaffoldPath: string | null = null;
  if (template === "openai-ts" || template === "vercel-ai") {
    const targetDir = fs.existsSync(path.join(projectDir, "src"))
      ? path.join(projectDir, "src", "lib")
      : path.join(projectDir, "lib");
    scaffoldPath = path.join(targetDir, "switchrouter.ts");
    if (!fs.existsSync(scaffoldPath)) {
      fs.mkdirSync(targetDir, { recursive: true });
      const content =
        template === "vercel-ai"
          ? renderVercelAiStarter(ctx.baseUrl)
          : renderTypeScriptOpenAiStarter(ctx.baseUrl);
      fs.writeFileSync(scaffoldPath, content, "utf8");
    }
  } else if (template === "python") {
    scaffoldPath = path.join(projectDir, "switchrouter_client.py");
    if (!fs.existsSync(scaffoldPath)) {
      fs.writeFileSync(
        scaffoldPath,
        renderPythonStarter(ctx.baseUrl),
        "utf8",
      );
    }
  }

  log("");
  log(`${ansi.bold(ansi.lime("✦ SwitchRouter Project Initialized"))}`);
  log(`  ${ansi.green("✓")} Environment file → ${envRes.targetPath}`);
  if (gitignoreUpdated) {
    log(`  ${ansi.green("✓")} Protected secrets in .gitignore`);
  }
  if (scaffoldPath) {
    log(
      `  ${ansi.green("✓")} Starter client (${template}) → ${scaffoldPath}`,
    );
  }
  log("");

  return {
    envPath: envRes.targetPath,
    scaffoldPath,
    template,
    gitignoreUpdated,
  };
}
