import { normalizeBaseUrl } from "./config";

export interface ConnectLimitBucket {
  used_minor?: number | string;
  limit_minor?: number | string;
  remaining_minor?: number | string;
  percent_used?: number;
  pct?: number;
  resets_at?: string | null;
}

export interface ConnectMeResponse {
  workspace: {
    id: string;
    name: string;
    slug?: string;
    kind: string;
    currency?: string;
  };
  subscription: {
    id: string;
    status: string;
    plan: {
      slug: string;
      name: string;
      price_minor?: number;
      monthly_credit_minor?: number;
    } | null;
    credits?: {
      included_remaining_minor: number | string;
      rollover_remaining_minor: number | string;
      topup_remaining_minor: number | string;
      total_available_minor: number | string;
    };
    period_credit_minor?: number | string;
    rollover_credit_minor?: number | string;
    topup_credit_minor?: number | string;
    total_available_minor?: number | string;
    current_period_start?: string | null;
    current_period_end?: string | null;
    is_expired?: boolean;
    days_remaining?: number;
    auto_renew?: boolean;
  } | null;
  limits: {
    five_hour?: ConnectLimitBucket;
    seven_day?: ConnectLimitBucket;
    weekly?: ConnectLimitBucket;
    monthly?: ConnectLimitBucket;
    frontier_share?: {
      used_minor: number;
      cap_minor: number;
      percent_used: number;
    };
  } | null;
  models: readonly string[];
  console_url?: string;
  links?: {
    overview?: string;
    billing?: string;
    keys?: string;
    activity?: string;
  };
}

export interface PingResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  resolvedModel?: string;
  tier?: string;
  error?: string;
}

export async function fetchConnectMe(
  apiKey: string,
  rawBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ConnectMeResponse> {
  const baseUrl = normalizeBaseUrl(rawBaseUrl);
  const response = await fetchImpl(`${baseUrl}/connect/me`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      Accept: "application/json",
      "User-Agent": "switchrouter-cli/0.1.0",
    },
  });

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as {
        error?: { message?: string };
        message?: string;
      };
      message = errBody?.error?.message || errBody?.message || message;
    } catch {
      // ignore json parse error
    }
    throw new Error(`Authentication failed (${response.status}): ${message}`);
  }

  return (await response.json()) as ConnectMeResponse;
}

export async function pingFastTier(
  apiKey: string,
  rawBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PingResult> {
  const baseUrl = normalizeBaseUrl(rawBaseUrl);
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
        "X-Title": "SwitchRouter CLI Doctor",
        "User-Agent": "switchrouter-cli/0.1.0",
      },
      body: JSON.stringify({
        model: "switchrouter/fast",
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        temperature: 0,
      }),
    });

    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const errBody = (await response.json()) as {
          error?: { message?: string };
          message?: string;
        };
        message = errBody?.error?.message || errBody?.message || message;
      } catch {
        // ignore
      }
      return {
        ok: false,
        latencyMs,
        error: message,
      };
    }

    const resolvedModel =
      response.headers.get("x-switchrouter-model") || undefined;
    const tier =
      response.headers.get("x-switchrouter-connect-tier") || undefined;
    const payload = (await response.json()) as { model?: string };

    return {
      ok: true,
      latencyMs,
      model: payload.model || "switchrouter/fast",
      resolvedModel: resolvedModel || payload.model,
      tier: tier || "fast",
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
