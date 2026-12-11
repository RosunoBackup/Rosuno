// The Earnings page's period choice and chart buckets. Pure functions of the
// ledger lines the database answered; nothing here decides an amount.

export const EARNINGS_PERIODS = Object.freeze([
  ["30d", "Last 30 days"],
  ["90d", "Last 90 days"],
  ["year", "Last 12 months"],
  ["all", "All time"],
] as const);

export type EarningsPeriod = (typeof EARNINGS_PERIODS)[number][0];

export function earningsPeriodOf(
  value: string | string[] | undefined,
): EarningsPeriod {
  return EARNINGS_PERIODS.find(([key]) => key === value)?.[0] ?? "90d";
}

const DAY = 86400000;

export function periodStart(period: EarningsPeriod, now: number): number {
  switch (period) {
    case "30d":
      return now - 30 * DAY;
    case "90d":
      return now - 90 * DAY;
    case "year":
      return now - 365 * DAY;
    default:
      return Number.NEGATIVE_INFINITY;
  }
}

export type EarningsBar = {
  readonly key: string;
  readonly label: string;
  readonly netMinor: number;
};

type Line = { readonly capturedAt: string | null; readonly netMinor: number };

// Days for 30 days, weeks for 90 days, months otherwise (UTC buckets).
export function earningsBars(
  lines: readonly Line[],
  period: EarningsPeriod,
  now: number,
): readonly EarningsBar[] {
  const stamps = lines
    .filter((line) => line.capturedAt !== null)
    .map((line) => ({ at: Date.parse(line.capturedAt as string), line }))
    .filter((entry) => Number.isFinite(entry.at));
  const buckets = new Map<string, EarningsBar>();
  const put = (key: string, label: string, minor: number) => {
    const found = buckets.get(key);
    buckets.set(key, {
      key,
      label,
      netMinor: (found?.netMinor ?? 0) + minor,
    });
  };
  const keyOf = (at: number): [string, string] => {
    const d = new Date(at);
    if (period === "30d") {
      const day = d.toISOString().slice(0, 10);
      return [day, day.slice(5)];
    }
    if (period === "90d") {
      const start = new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
      );
      start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
      const day = start.toISOString().slice(0, 10);
      return [day, day.slice(5)];
    }
    const month = d.toISOString().slice(0, 7);
    return [month, month];
  };
  // Empty buckets between the first and the last keep the time axis honest.
  const from = Math.min(
    ...stamps.map((entry) => entry.at),
    period === "all" ? now : periodStart(period, now),
  );
  const step = period === "30d" ? DAY : period === "90d" ? 7 * DAY : 28 * DAY;
  for (let at = from; at <= now + step; at += step) {
    const [key, label] = keyOf(at);
    if (!buckets.has(key)) {
      buckets.set(key, { key, label, netMinor: 0 });
    }
  }
  for (const { at, line } of stamps) {
    const [key, label] = keyOf(at);
    put(key, label, line.netMinor);
  }
  return [...buckets.values()]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .filter((bar) => bar.key <= keyOf(now)[0]);
}
