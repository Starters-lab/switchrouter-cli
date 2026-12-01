import { execFile } from "node:child_process";
import { fetchConnectMe } from "../api";
import { resolveCliContext, writeCliConfig } from "../config";
import { ansi } from "../format";

export type DashboardSection = "overview" | "billing" | "keys" | "activity";

export interface DashboardCommandOptions {
  key?: string;
  baseUrl?: string;
  consoleUrl?: string;
  section?: DashboardSection;
  noOpen?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  openBrowser?: (url: string) => void;
  log?: (line: string) => void;
}

export function defaultOpenBrowser(url: string): void {
  const platform = process.platform;
  if (platform === "darwin") {
    execFile("open", [url]);
  } else if (platform === "win32") {
    execFile("cmd", ["/c", "start", "", url]);
  } else {
    execFile("xdg-open", [url]);
  }
}

export async function resolveDashboardUrl(
  options: DashboardCommandOptions = {},
): Promise<string> {
  const section = options.section || "overview";
  const ctx = resolveCliContext(
    {
      key: options.key,
      baseUrl: options.baseUrl,
      consoleUrl: options.consoleUrl,
    },
    options.env,
  );

  // If we have an API key, query GET /v1/connect/me for authoritative server-resolved links
  if (ctx.apiKey) {
    try {
      const me = await fetchConnectMe(
        ctx.apiKey,
        ctx.baseUrl,
        options.fetchImpl,
      );
      if (me.console_url || me.workspace?.id) {
        writeCliConfig(
          {
            consoleUrl: me.console_url || ctx.consoleUrl,
            workspaceId: me.workspace.id,
            workspaceName: me.workspace.name,
          },
          options.env,
        );
      }

      if (!options.consoleUrl && me.links?.[section]) {
        return me.links[section]!;
      }

      const origin = (
        options.consoleUrl?.trim() ||
        me.console_url ||
        ctx.consoleUrl
      ).replace(/\/+$/, "");
      const segment =
        section === "keys"
          ? "api-keys"
          : section === "activity"
            ? "usage"
            : section;
      return `${origin}/w/${me.workspace.id}/${segment}`;
    } catch {
      // Fall back to stored workspaceId + consoleUrl if offline
    }
  }

  const segment =
    section === "keys"
      ? "api-keys"
      : section === "activity"
        ? "usage"
        : section;
  if (ctx.stored.workspaceId) {
    return `${ctx.consoleUrl}/w/${ctx.stored.workspaceId}/${segment}`;
  }
  return `${ctx.consoleUrl}/workspaces`;
}

export async function runDashboardCommand(
  options: DashboardCommandOptions = {},
): Promise<string> {
  const log = options.log || ((line: string) => console.log(line));
  const targetUrl = await resolveDashboardUrl(options);

  log(`${ansi.green("✓")} Console URL: ${ansi.cyan(targetUrl)}`);
  if (!options.noOpen) {
    const opener = options.openBrowser || defaultOpenBrowser;
    try {
      opener(targetUrl);
    } catch {
      // Non-fatal if running on a headless machine
    }
  }
  return targetUrl;
}
