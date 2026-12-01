import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const DEFAULT_API_BASE_URL = "https://api.switchrouter.dev/v1";

export interface SwitchRouterCliConfig {
  apiKey?: string;
  baseUrl?: string;
  consoleUrl?: string;
  workspaceId?: string;
  workspaceName?: string;
  updatedAt?: string;
}

export interface ResolvedCliContext {
  apiKey: string | null;
  baseUrl: string;
  anthropicBaseUrl: string;
  consoleUrl: string;
  configPath: string;
  stored: SwitchRouterCliConfig;
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_API_BASE_URL;
  return trimmed.endsWith("/v1") ? trimmed : `${trimmed}/v1`;
}

export function deriveAnthropicBaseUrl(apiBaseUrl: string): string {
  return apiBaseUrl.replace(/\/v1\/?$/, "");
}

export function deriveConsoleUrlFromApiBaseUrl(apiBaseUrl: string): string {
  const origin = deriveAnthropicBaseUrl(apiBaseUrl);
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === "switchrouter-production.up.railway.app") {
      return "https://switchrouter.up.railway.app";
    }
    if (parsed.hostname.startsWith("api.")) {
      parsed.hostname = parsed.hostname.slice(4);
      return parsed.toString().replace(/\/+$/, "");
    }
    if (
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
      parsed.port === "4000"
    ) {
      parsed.port = "3000";
      return parsed.toString().replace(/\/+$/, "");
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return "https://switchrouter.dev";
  }
}

export function getConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SWITCHROUTER_CONFIG_DIR?.trim()) {
    return env.SWITCHROUTER_CONFIG_DIR.trim();
  }
  const xdg = env.XDG_CONFIG_HOME?.trim();
  const base = xdg || path.join(os.homedir(), ".config");
  return path.join(base, "switchrouter");
}

export function getConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getConfigDir(env), "config.json");
}

export function readCliConfig(
  env: NodeJS.ProcessEnv = process.env,
): SwitchRouterCliConfig {
  const configPath = getConfigPath(env);
  if (!fs.existsSync(configPath)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : undefined,
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : undefined,
      consoleUrl:
        typeof parsed.consoleUrl === "string" ? parsed.consoleUrl : undefined,
      workspaceId:
        typeof parsed.workspaceId === "string" ? parsed.workspaceId : undefined,
      workspaceName:
        typeof parsed.workspaceName === "string"
          ? parsed.workspaceName
          : undefined,
      updatedAt:
        typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
    };
  } catch {
    return {};
  }
}

export function writeCliConfig(
  patch: Partial<SwitchRouterCliConfig>,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const dir = getConfigDir(env);
  const configPath = getConfigPath(env);
  const current = readCliConfig(env);
  const next: SwitchRouterCliConfig = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Windows / restricted FS no-op
  }

  fs.writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(configPath, 0o600);
  } catch {
    // Windows / restricted FS no-op
  }

  return configPath;
}

export function maskApiKey(apiKey: string | null | undefined): string {
  if (!apiKey) return "<unset>";
  const trimmed = apiKey.trim();
  if (trimmed.length <= 12) return "sk_sr_****";
  return `${trimmed.slice(0, 9)}...${trimmed.slice(-4)}`;
}

export function resolveCliContext(
  options: {
    key?: string;
    baseUrl?: string;
    consoleUrl?: string;
  } = {},
  env: NodeJS.ProcessEnv = process.env,
): ResolvedCliContext {
  const stored = readCliConfig(env);
  const apiKey =
    options.key?.trim() ||
    env.SWITCHROUTER_API_KEY?.trim() ||
    stored.apiKey?.trim() ||
    null;

  const rawBaseUrl =
    options.baseUrl?.trim() ||
    env.SWITCHROUTER_BASE_URL?.trim() ||
    stored.baseUrl?.trim() ||
    DEFAULT_API_BASE_URL;

  const baseUrl = normalizeBaseUrl(rawBaseUrl);
  const anthropicBaseUrl = deriveAnthropicBaseUrl(baseUrl);

  const consoleUrl = (
    options.consoleUrl?.trim() ||
    env.SWITCHROUTER_CONSOLE_URL?.trim() ||
    stored.consoleUrl?.trim() ||
    deriveConsoleUrlFromApiBaseUrl(baseUrl)
  ).replace(/\/+$/, "");

  return {
    apiKey,
    baseUrl,
    anthropicBaseUrl,
    consoleUrl,
    configPath: getConfigPath(env),
    stored,
  };
}
