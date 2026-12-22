import { fetchConnectMe, type ConnectMeResponse } from "../api";
import { resolveCliContext, writeCliConfig } from "../config";
import {
  ansi,
  formatMinorCurrency,
  formatRelativeReset,
  renderAsciiGauge,
} from "../format";

export interface StatusCommandOptions {
  key?: string;
  baseUrl?: string;
  json?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export async function runStatusCommand(
  options: StatusCommandOptions = {},
): Promise<ConnectMeResponse> {
  const log = options.log || ((line: string) => console.log(line));
  const ctx = resolveCliContext(
    {
      key: options.key,
      baseUrl: options.baseUrl,
    },
    options.env,
  );

  if (!ctx.apiKey) {
    throw new Error(
      "No SwitchRouter API key configured. Run `npx switchrouter connect` first or pass --key sk_sr_...",
    );
  }

  const me = await fetchConnectMe(ctx.apiKey, ctx.baseUrl, options.fetchImpl);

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

  if (options.json) {
    log(JSON.stringify(me, null, 2));
    return me;
  }

  const currency = me.workspace.currency || "NGN";
  const sub = me.subscription;
  const planName = sub?.plan?.name || "None";
  const periodEndMs = sub?.current_period_end
    ? new Date(sub.current_period_end).getTime()
    : NaN;
  const isExpired = Boolean(
    sub &&
      (sub.is_expired ??
        (Number.isFinite(periodEndMs) && periodEndMs <= Date.now())),
  );
  const daysLeft =
    sub && Number.isFinite(periodEndMs)
      ? (sub.days_remaining ??
          Math.ceil((periodEndMs - Date.now()) / (24 * 60 * 60 * 1000)))
      : null;
  const statusLabel = isExpired ? "expired" : sub?.status || "inactive";
  const credits = sub?.credits;
  const totalAvailable = formatMinorCurrency(
    credits?.total_available_minor ?? sub?.total_available_minor ?? 0,
    currency,
  );
  const includedRem = formatMinorCurrency(
    credits?.included_remaining_minor ?? sub?.period_credit_minor ?? 0,
    currency,
  );
  const rolloverRem = formatMinorCurrency(
    credits?.rollover_remaining_minor ?? sub?.rollover_credit_minor ?? 0,
    currency,
  );
  const topupRem = formatMinorCurrency(
    credits?.topup_remaining_minor ?? sub?.topup_credit_minor ?? 0,
    currency,
  );

  log("");
  log(
    `${ansi.bold(ansi.lime("✦ SwitchRouter Connect"))} · ${ansi.bold(me.workspace.name)} ${ansi.dim(`(${planName} · ${statusLabel})`)}`,
  );
  log(
    `  ${ansi.bold("Available Credits:")} ${ansi.bold(ansi.lime(totalAvailable))} ${ansi.dim(`(Included: ${includedRem} · Rollover: ${rolloverRem} · Top-up: ${topupRem})`)}`,
  );

  if (sub && isExpired) {
    const endLabel = Number.isFinite(periodEndMs)
      ? new Date(periodEndMs).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : "recently";
    log("");
    log(
      `  ${ansi.red("⚠")} ${ansi.bold(`Your ${planName} cycle ended on ${endLabel}.`)} Run ${ansi.bold("sr renew")} to restore access and carry over any unused credits.`,
    );
  } else if (sub && daysLeft !== null && daysLeft <= 5) {
    const endLabel = Number.isFinite(periodEndMs)
      ? new Date(periodEndMs).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : "";
    log("");
    log(
      `  ${ansi.yellow("⚠")} ${ansi.bold(`Your ${planName} cycle ends ${daysLeft <= 1 ? "tomorrow" : `in ${daysLeft} days`}${endLabel ? ` (${endLabel})` : ""}.`)} Run ${ansi.bold("sr renew")} to keep unused credits rolling over.`,
    );
  }

  if (me.limits) {
    const fiveHour = me.limits.five_hour;
    const sevenDay = me.limits.seven_day ?? me.limits.weekly;
    const monthly = me.limits.monthly;
    const pctOf = (b?: { percent_used?: number; pct?: number }) => {
      const val = b?.percent_used ?? b?.pct ?? 0;
      return Number.isFinite(val) ? val : 0;
    };

    log("");
    log(`  ${ansi.bold("Fair-Use Rolling Windows:")}`);
    if (fiveHour) {
      const p = pctOf(fiveHour);
      log(
        `  5-hour limit   ${renderAsciiGauge(p)}  ${p.toFixed(1).padStart(5)}%  ${ansi.dim(formatRelativeReset(fiveHour.resets_at))}`,
      );
    }
    if (sevenDay) {
      const p = pctOf(sevenDay);
      log(
        `  7-day limit    ${renderAsciiGauge(p)}  ${p.toFixed(1).padStart(5)}%  ${ansi.dim(formatRelativeReset(sevenDay.resets_at))}`,
      );
    }
    if (monthly) {
      const p = pctOf(monthly);
      log(
        `  Monthly limit  ${renderAsciiGauge(p)}  ${p.toFixed(1).padStart(5)}%  ${ansi.dim(formatRelativeReset(monthly.resets_at))}`,
      );
    }
  }

  if (me.links?.overview) {
    log("");
    log(`  ${ansi.dim(`Console: ${me.links.overview}`)}`);
  }
  log("");

  return me;
}
