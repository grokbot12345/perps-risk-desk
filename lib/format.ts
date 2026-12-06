export function formatUsd(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function formatPx(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value >= 1000) {
    return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (value >= 1) {
    return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }
  return value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

export function formatBps(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)} bps`;
}

export function formatPctFromFraction(fraction: number | null | undefined, digits = 2): string {
  if (fraction == null || !Number.isFinite(fraction)) return "—";
  const pct = fraction * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(digits)}%`;
}

/** Annualize an hourly funding fraction and print it as a percent. */
export function formatApr(hourlyFraction: number | null | undefined, digits = 2): string {
  if (hourlyFraction == null || !Number.isFinite(hourlyFraction)) return "—";
  const apr = hourlyFraction * 24 * 365 * 100;
  const sign = apr > 0 ? "+" : "";
  return `${sign}${apr.toFixed(digits)}%`;
}

export function formatBase(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 4 : 6;
  return value.toLocaleString("en-US", { maximumFractionDigits: digits });
}

/** Round a price for the calculator without moving it enough to matter. */
export function roundPrice(price: number): number {
  if (!Number.isFinite(price)) return price;
  if (price >= 100) return Number(price.toFixed(2));
  if (price >= 1) return Number(price.toFixed(4));
  return Number(price.toFixed(6));
}

export function floorToStep(size: number, step: number): number {
  if (!(size > 0) || !(step > 0)) return 0;
  const floored = Math.floor((size + 1e-12) / step) * step;
  return Number(floored.toFixed(8));
}

export function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatTime(tsMs: number): string {
  if (!Number.isFinite(tsMs)) return "—";
  return new Date(tsMs).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function formatHourlyBps(hourlyFraction: number | null | undefined): string {
  if (hourlyFraction == null || !Number.isFinite(hourlyFraction)) return "—";
  const bps = hourlyFraction * 10_000;
  const sign = bps > 0 ? "+" : "";
  return `${sign}${bps.toFixed(2)} bps/h`;
}
