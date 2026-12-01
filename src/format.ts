/**
 * Integer-kobo / minor-unit formatting and terminal styling utilities.
 * Never uses floating-point arithmetic for monetary amounts.
 */

export const ansi = {
  bold: (s: string) => `\x1b[1m${s}\x1b[22m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[22m`,
  green: (s: string) => `\x1b[32m${s}\x1b[39m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[39m`,
  red: (s: string) => `\x1b[31m${s}\x1b[39m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[39m`,
  lime: (s: string) => `\x1b[92m${s}\x1b[39m`,
};

export function currencySymbol(currency = "NGN"): string {
  const upper = currency.toUpperCase();
  if (upper === "NGN") return "₦";
  if (upper === "USD") return "$";
  if (upper === "EUR") return "€";
  if (upper === "GBP") return "£";
  return `${upper} `;
}

function addThousandsSeparators(integerDigits: string): string {
  return integerDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Formats integer minor units (kobo/cents) into a human-readable currency string
 * using pure BigInt arithmetic (never floating-point math).
 */
export function formatMinorCurrency(
  minorInput: string | number | bigint | null | undefined,
  currency = "NGN",
  options: { showDecimals?: boolean } = {},
): string {
  const showDecimals = options.showDecimals ?? true;
  let minor = 0n;
  if (typeof minorInput === "bigint") {
    minor = minorInput;
  } else if (typeof minorInput === "number" && Number.isFinite(minorInput)) {
    minor = BigInt(Math.trunc(minorInput));
  } else if (typeof minorInput === "string" && minorInput.trim()) {
    try {
      minor = BigInt(minorInput.trim());
    } catch {
      minor = 0n;
    }
  }

  const isNegative = minor < 0n;
  const abs = isNegative ? -minor : minor;
  const whole = abs / 100n;
  const fraction = abs % 100n;

  const symbol = currencySymbol(currency);
  const wholeFormatted = addThousandsSeparators(whole.toString());
  const sign = isNegative ? "-" : "";

  if (!showDecimals && fraction === 0n) {
    return `${sign}${symbol}${wholeFormatted}`;
  }
  const fractionFormatted = fraction.toString().padStart(2, "0");
  return `${sign}${symbol}${wholeFormatted}.${fractionFormatted}`;
}

/**
 * Renders a 20-segment ASCII progress bar matching the Connect Console UI's 20-tick gauge.
 */
export function renderAsciiGauge(
  percentUsed: number,
  segments = 20,
  colorize = true,
): string {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percentUsed) ? percentUsed : 0));
  const filled =
    clamped > 0
      ? Math.max(1, Math.min(segments, Math.round((clamped / 100) * segments)))
      : 0;
  const empty = Math.max(0, segments - filled);
  const filledStr = "█".repeat(filled);
  const emptyStr = "░".repeat(empty);

  if (!colorize) {
    return `[${filledStr}${emptyStr}]`;
  }

  const colorFn =
    clamped >= 90 ? ansi.red : clamped >= 75 ? ansi.yellow : ansi.green;
  return `${colorFn(filledStr)}${ansi.dim(emptyStr)}`;
}

export function formatRelativeReset(isoDate: string | null | undefined): string {
  if (!isoDate) return "Rolling window";
  const target = new Date(isoDate).getTime();
  if (!Number.isFinite(target)) return "Rolling window";
  const diffMs = target - Date.now();
  if (diffMs <= 0) return "Ready to reset";
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) {
    return `Resets in ${totalMinutes}m`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes > 0
      ? `Resets in ${hours}h ${minutes}m`
      : `Resets in ${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0
    ? `Resets in ${days}d ${remHours}h`
    : `Resets in ${days}d`;
}
