// Admin > Changes: the log of website and hub changes, and how key figures
// moved around each one. Pure logic shared by the admin-changes edge function
// and the page (src imports this file), so it imports nothing.
//
// Each change is judged on the 14 days before it against the 14 days after,
// leaving out the day itself (part before, part after). A figure "went up" or
// "went down" only when the difference is bigger than its normal day-to-day
// ups and downs explain (about two standard errors). That says the figure
// moved, not that the change moved it: other changes, ad spend and the season
// move figures too, so the page shows those next to it.

export const WINDOW_DAYS = 14;
/** Same weekdays a year earlier. */
export const LAST_YEAR_DAYS = 364;
/** A rate needs this many in each window before it can be judged. */
export const MIN_RATE_BASE = 20;
/** Earliest date a change can be logged for. */
export const FIRST_CHANGE_DATE = "2020-01-01";

export const CHANGE_AREAS = ["website", "hub", "email", "ads", "acuity", "prices", "tracking", "other"] as const;
export type ChangeArea = (typeof CHANGE_AREAS)[number];

export const AREA_LABELS: Record<ChangeArea, string> = {
  website: "Website",
  hub: "My Fettle",
  email: "Email",
  ads: "Ads",
  acuity: "Acuity",
  prices: "Prices",
  tracking: "Tracking",
  other: "Other",
};

export const CHANGE_SOURCES = ["manual", "history", "github", "wordpress"] as const;
export type ChangeSource = (typeof CHANGE_SOURCES)[number];

/** Figures with one number per day. */
export const BASE_METRICS = [
  "new_clients",
  "bookings",
  "free_calls",
  "website_opened",
  "website_booked",
  "hub_opened",
  "hub_booked",
  "revenue",
  "ad_spend",
] as const;
export type BaseMetricId = (typeof BASE_METRICS)[number];

export type MetricKind = "count" | "money" | "rate";

interface MetricBase {
  label: string;
  /** What it counts, for the page. */
  description: string;
}
export type MetricDef =
  | (MetricBase & { id: BaseMetricId; kind: "count" | "money" })
  | (MetricBase & { id: RateMetricId; kind: "rate"; num: BaseMetricId; den: BaseMetricId });

export const RATE_METRICS = ["website_conversion", "hub_conversion"] as const;
export type RateMetricId = (typeof RATE_METRICS)[number];
export type MetricId = BaseMetricId | RateMetricId;

export const METRICS: MetricDef[] = [
  {
    id: "new_clients",
    kind: "count",
    label: "New clients",
    description: "Clients whose first paid session was booked that day, as on the Customers board by booking date.",
  },
  {
    id: "bookings",
    kind: "count",
    label: "Sessions booked",
    description: "Paid sessions booked that day, by clients or the team. Cancelled ones are left out.",
  },
  {
    id: "free_calls",
    kind: "count",
    label: "Free calls booked",
    description: "Free care calls and introduction chats booked that day. Cancelled ones are left out.",
  },
  {
    id: "website_opened",
    kind: "count",
    label: "Website booking forms opened",
    description: "Visits that opened a booking form on fettle.ie (the site-wide tracker, from 11 Dec 2026).",
  },
  {
    id: "website_booked",
    kind: "count",
    label: "Website form bookings",
    description: "Visits on fettle.ie that went on to book in the form they opened.",
  },
  {
    id: "website_conversion",
    kind: "rate",
    num: "website_booked",
    den: "website_opened",
    label: "Website form conversion",
    description: "Of the website visits that opened a booking form, the share that booked.",
  },
  {
    id: "hub_opened",
    kind: "count",
    label: "My Fettle bookings started",
    description: "Visits that opened the booking steps in My Fettle.",
  },
  {
    id: "hub_booked",
    kind: "count",
    label: "My Fettle bookings made",
    description: "Visits in My Fettle that went on to book.",
  },
  {
    id: "hub_conversion",
    kind: "rate",
    num: "hub_booked",
    den: "hub_opened",
    label: "My Fettle booking conversion",
    description: "Of the visits that started booking in My Fettle, the share that booked.",
  },
  {
    id: "revenue",
    kind: "money",
    label: "Revenue (net)",
    description: "Stripe payments that day less refunds and Stripe's fees, as on the Revenue page.",
  },
  {
    id: "ad_spend",
    kind: "money",
    label: "Ad spend",
    description: "Google and Meta ad spend that day.",
  },
];

const METRIC_IDS = new Set<string>(METRICS.map((m) => m.id));
export const isMetricId = (value: unknown): value is MetricId => typeof value === "string" && METRIC_IDS.has(value);
export const metricDef = (id: MetricId): MetricDef => METRICS.find((m) => m.id === id)!;

// ---------------------------------------------------------------------------
// Dates (plain YYYY-MM-DD strings, counted in whole days)
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isDateString(value: unknown): value is string {
  return typeof value === "string" && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Days from `from` to `to` (0 when the same day). */
export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export interface DayRange {
  from: string;
  to: string;
}

/** The 14 days before the change and the 14 days after it; the day itself is in neither. */
export function changeWindows(changedOn: string): { before: DayRange; after: DayRange } {
  return {
    before: { from: shiftDate(changedOn, -WINDOW_DAYS), to: shiftDate(changedOn, -1) },
    after: { from: shiftDate(changedOn, 1), to: shiftDate(changedOn, WINDOW_DAYS) },
  };
}

/** True when the dates touch 20 December to 6 January, when bookings run unlike other weeks. */
export function touchesChristmas(range: DayRange): boolean {
  for (let year = Number(range.from.slice(0, 4)) - 1; year <= Number(range.to.slice(0, 4)); year++) {
    const start = `${year}-12-20`;
    const end = `${year + 1}-01-06`;
    if (range.from <= end && range.to >= start) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Daily figures, as the edge function sends them
// ---------------------------------------------------------------------------

export interface MetricSeries {
  /** First day with figures; earlier days have none (not zero). Null: no figures at all. */
  since: string | null;
  /** One value per day from `from`. */
  values: number[];
}

export interface DailySeries {
  from: string;
  /** The last whole day (yesterday in Dublin). */
  to: string;
  metrics: Record<BaseMetricId, MetricSeries>;
}

/** The day's value, or null when there are no figures for that day. */
export function valueOn(series: DailySeries, metric: BaseMetricId, date: string): number | null {
  const m = series.metrics[metric];
  if (!m || m.since === null || date < m.since || date < series.from || date > series.to) return null;
  const value = m.values[dayDiff(series.from, date)];
  return typeof value === "number" ? value : null;
}

/** Values for each day of the range, or null if any day has no figures. */
function valuesIn(series: DailySeries, metric: BaseMetricId, range: DayRange): number[] | null {
  const out: number[] = [];
  for (let d = range.from; d <= range.to; d = shiftDate(d, 1)) {
    const v = valueOn(series, metric, d);
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Readouts
// ---------------------------------------------------------------------------

export type Verdict = "up" | "down" | "no_clear_change" | "too_early" | "no_data";

export interface WindowFigures {
  range: DayRange;
  days: number;
  /** Count or euros: the total. Rate: the part (bookings). */
  total: number;
  /** Count or euros: per day. Rate: the share (0 to 1). */
  value: number;
  /** Rate only: the whole (forms opened). */
  base?: number;
}

export interface Readout {
  metric: MetricId;
  before: WindowFigures | null;
  /** So far, while the 14 days after are still running. */
  after: WindowFigures | null;
  /** Whole days after the change with figures so far (0 to 14). */
  daysAfter: number;
  /** after against before: relative (0.1 = 10% higher). Null when before is 0. */
  change: number | null;
  /** Rates only: the difference in percentage points. */
  pointsChange: number | null;
  verdict: Verdict;
  /** The same weeks a year earlier, relative change; null when there are no figures for them. */
  lastYearChange: number | null;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
}
const relative = (after: number, before: number) => (before === 0 ? null : (after - before) / before);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const daysIn = (range: DayRange) => dayDiff(range.from, range.to) + 1;

/** The figures for one window, or null when any of its days has none. */
function windowFigures(series: DailySeries, def: MetricDef, range: DayRange): (WindowFigures & { daily: number[] }) | null {
  if (def.kind === "rate") {
    const part = valuesIn(series, def.num, range);
    const whole = valuesIn(series, def.den, range);
    if (!part || !whole) return null;
    const total = sum(part);
    const base = sum(whole);
    return { range, days: daysIn(range), total, base, value: base > 0 ? total / base : 0, daily: [] };
  }
  const daily = valuesIn(series, def.id, range);
  if (!daily || daily.length === 0) return null;
  return { range, days: daily.length, total: sum(daily), value: mean(daily), daily };
}

/** Whether after differs from before by more than day-to-day noise explains. */
function isClear(def: MetricDef, before: WindowFigures & { daily: number[] }, after: WindowFigures & { daily: number[] }): boolean {
  if (def.kind === "rate") {
    const nb = before.base ?? 0;
    const na = after.base ?? 0;
    if (nb < MIN_RATE_BASE || na < MIN_RATE_BASE) return false;
    const pooled = (before.total + after.total) / (nb + na);
    const se = Math.sqrt(pooled * (1 - pooled) * (1 / nb + 1 / na));
    if (se === 0) return before.value !== after.value;
    return Math.abs(after.value - before.value) / se > 2;
  }
  const se = Math.sqrt(variance(before.daily) / before.daily.length + variance(after.daily) / after.daily.length);
  const diff = after.value - before.value;
  if (se === 0) return diff !== 0;
  return Math.abs(diff) > 2 * se;
}

const strip = (f: (WindowFigures & { daily: number[] }) | null): WindowFigures | null =>
  f ? { range: f.range, days: f.days, total: f.total, value: f.value, ...(f.base === undefined ? {} : { base: f.base }) } : null;

/** How one figure moved around a change made on `changedOn`. */
export function readout(series: DailySeries, metric: MetricId, changedOn: string): Readout {
  const def = metricDef(metric);
  const { before: beforeRange, after: afterRange } = changeWindows(changedOn);
  const daysAfter = Math.max(0, Math.min(WINDOW_DAYS, dayDiff(afterRange.from, series.to) + 1));
  const before = windowFigures(series, def, beforeRange);
  const soFar = daysAfter > 0 ? { from: afterRange.from, to: shiftDate(afterRange.from, daysAfter - 1) } : null;
  const after = soFar ? windowFigures(series, def, soFar) : null;

  const lastYear = changeWindows(shiftDate(changedOn, -LAST_YEAR_DAYS));
  const lyBefore = windowFigures(series, def, lastYear.before);
  const lyAfter = windowFigures(series, def, lastYear.after);
  const lastYearChange = lyBefore && lyAfter ? relative(lyAfter.value, lyBefore.value) : null;

  const base: Omit<Readout, "verdict"> = {
    metric,
    before: strip(before),
    after: strip(after),
    daysAfter,
    change: before && after ? relative(after.value, before.value) : null,
    pointsChange: def.kind === "rate" && before && after ? (after.value - before.value) * 100 : null,
    lastYearChange,
  };
  if (!before) return { ...base, verdict: "no_data" };
  if (!after) return { ...base, verdict: daysAfter === 0 ? "too_early" : "no_data" };
  if (daysAfter < WINDOW_DAYS) return { ...base, verdict: "too_early" };
  if (!isClear(def, before, after)) return { ...base, verdict: "no_clear_change" };
  return { ...base, verdict: after.value > before.value ? "up" : "down" };
}

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

export interface SiteChange {
  id: string;
  /** The Dublin date it went live. */
  changedOn: string;
  area: ChangeArea;
  title: string;
  details: string | null;
  /** The page or screen, e.g. "/pricing/ (page 644)". */
  page: string | null;
  /** The figure it should move. */
  metric: MetricId | null;
  link: string | null;
  source: ChangeSource;
  addedBy: string | null;
  createdAt: string;
}

export interface ChangesResponse {
  generatedAt: string;
  changes: SiteChange[];
  series: DailySeries;
}

/** The other changes made within a change's before and after weeks. */
/** Other changes in the same weeks, nearest in date first (same day, then later before earlier). */
export function overlapping(changes: SiteChange[], change: SiteChange): SiteChange[] {
  const { before, after } = changeWindows(change.changedOn);
  const gap = (c: SiteChange) => Math.abs(dayDiff(change.changedOn, c.changedOn));
  return changes
    .filter((c) => c.id !== change.id && c.changedOn >= before.from && c.changedOn <= after.to)
    .sort((a, b) => gap(a) - gap(b) || b.changedOn.localeCompare(a.changedOn));
}

const AREAS = new Set<string>(CHANGE_AREAS);
const SOURCES = new Set<string>(CHANGE_SOURCES);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** site_changes rows (snake_case) or the response's changes (camelCase); malformed ones are skipped. */
export function parseChanges(raw: unknown): SiteChange[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteChange[] = [];
  for (const r of raw) {
    if (typeof r !== "object" || r === null) continue;
    const row = r as Record<string, unknown>;
    const changedOn = row.changedOn ?? row.changed_on;
    const area = row.area;
    const title = text(row.title);
    const id = text(row.id);
    if (!id || !title || !isDateString(changedOn) || typeof area !== "string" || !AREAS.has(area)) continue;
    const source = row.source;
    const metric = row.metric;
    out.push({
      id,
      changedOn,
      area: area as ChangeArea,
      title,
      details: text(row.details),
      page: text(row.page),
      metric: isMetricId(metric) ? metric : null,
      link: text(row.link),
      source: typeof source === "string" && SOURCES.has(source) ? (source as ChangeSource) : "manual",
      addedBy: text(row.addedBy ?? row.created_by_email),
      createdAt: text(row.createdAt ?? row.created_at) ?? "",
    });
  }
  return out;
}

export function isChangesResponse(value: unknown): value is ChangesResponse {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const series = v.series as Record<string, unknown> | undefined;
  return (
    Array.isArray(v.changes) &&
    typeof series === "object" &&
    series !== null &&
    isDateString(series.from) &&
    isDateString(series.to) &&
    typeof series.metrics === "object" &&
    series.metrics !== null
  );
}

// ---------------------------------------------------------------------------
// Logging a change
// ---------------------------------------------------------------------------

export interface NewChange {
  changedOn: string;
  area: ChangeArea;
  title: string;
  details: string | null;
  page: string | null;
  metric: MetricId | null;
  link: string | null;
}

export const TITLE_MAX = 200;
export const DETAILS_MAX = 2000;
export const PAGE_MAX = 200;
export const LINK_MAX = 500;
const LINK_PATTERN = /^https:\/\/[^\s<>"]+$/;

/** Checks a change from the form. `today` is the Dublin date. Returns the message to show when it's not right. */
export function parseNewChange(body: unknown, today: string): NewChange | string {
  if (typeof body !== "object" || body === null) return "Fill in the change.";
  const b = body as Record<string, unknown>;
  const changedOn = b.changedOn;
  if (!isDateString(changedOn)) return "Pick the date it went live.";
  if (changedOn > today) return "The date can't be in the future: log it on the day it goes live.";
  if (changedOn < FIRST_CHANGE_DATE) return "That date is too long ago.";
  if (typeof b.area !== "string" || !AREAS.has(b.area)) return "Pick where the change was made.";
  const title = text(b.title);
  if (!title || title.length < 3) return "Say what changed, in a few words.";
  if (title.length > TITLE_MAX) return `Keep what changed under ${TITLE_MAX} characters; add more in the details.`;
  const details = text(b.details);
  if (details && details.length > DETAILS_MAX) return `Keep the details under ${DETAILS_MAX} characters.`;
  const page = text(b.page);
  if (page && page.length > PAGE_MAX) return `Keep the page under ${PAGE_MAX} characters.`;
  let metric: MetricId | null = null;
  if (b.metric !== null && b.metric !== undefined && b.metric !== "") {
    if (!isMetricId(b.metric)) return "Pick a figure from the list, or none.";
    metric = b.metric;
  }
  const link = text(b.link);
  if (link && (link.length > LINK_MAX || !LINK_PATTERN.test(link))) return "The link must be a full web address starting with https://.";
  return { changedOn, area: b.area as ChangeArea, title, details, page, metric, link };
}
