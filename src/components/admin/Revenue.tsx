import { useMemo } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { AlertCircle, Info, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MetricTile, TooltipBox } from "@/components/admin/analytics/parts";
import { SERIES_COLORS } from "@/components/admin/analytics/chartStyle";
import { DateRangePicker } from "@/components/admin/DateRangePicker";
import { useAdminRevenue } from "@/hooks/useAdmin";
import { useSharedAdminDates } from "@/hooks/useSharedAdminDates";
import { todayInDublin } from "@/lib/adminAnalytics";
import { type DatePresetId, type DateRangeValue, compareRange, presetValue } from "@/lib/datePresets";
import {
  type ChartRow,
  GROUPING_NAMES,
  GROUP_LABELS,
  type RevenueResponse,
  type RevenueTotals,
  axisTicks,
  bucketTitle,
  bucketsAtTarget,
  chartRows,
  count,
  euros,
  eurosChange,
  isRevenueResponse,
  monthName,
  percentOf,
  periodStatus,
  rangeLabel,
  revenueQuery,
  revenueTone,
  samePointLabel,
  targetStatus,
} from "@/lib/adminRevenue";
import { cn } from "@/lib/utils";

/** Stripe's copy starts here, so earlier dates have no figures. */
const FIRST_DAY = "2021-03-01";
const REVENUE_PRESETS: readonly DatePresetId[] = [
  "today",
  "yesterday",
  "thisWeek",
  "lastWeek",
  "last7",
  "last30",
  "thisMonth",
  "lastMonth",
  "last90",
  "last3Months",
  "quarterToDate",
  "thisYear",
  "last12Months",
  "lastYear",
];

/** This month so far against the same dates last month, until other dates are picked. */
function defaultDates(today: string): DateRangeValue {
  const value = presetValue("thisMonth", today, FIRST_DAY);
  const previous = compareRange(value.range, "previousMonth");
  return previous ? { ...value, compare: { preset: "previousMonth", range: previous } } : value;
}

const synced = (iso: string) =>
  new Date(iso).toLocaleString("en-IE", { timeZone: "Europe/Dublin", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Admin › Revenue: net revenue for any dates, new against recurring, against the monthly target. */
export function Revenue() {
  const today = todayInDublin();
  const [sharedDates, setDates] = useSharedAdminDates({
    today,
    min: FIRST_DAY,
    presets: REVENUE_PRESETS,
    clampPresets: true,
    allowCompare: true,
  });
  const dates = sharedDates ?? defaultDates(today);
  const query = useAdminRevenue(revenueQuery(dates));
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isRevenueResponse(query.data);
  const data = outdated ? undefined : query.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Net revenue: Stripe payments less refunds and Stripe fees.
          {data && ` Updated ${synced(data.payments.lastRefreshedAt)}.`}
          {isFetching && data && (
            <span className="ml-2 inline-flex items-center gap-1" aria-live="polite">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Updating
            </span>
          )}
        </p>
        <DateRangePicker
          id="revenue-dates"
          value={dates}
          onChange={setDates}
          today={today}
          min={FIRST_DAY}
          presets={REVENUE_PRESETS}
          clampPresets
          allowCompare
        />
      </div>
      {outdated ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Net revenue isn't switched on yet</AlertTitle>
          <AlertDescription>It will show once the admin-analytics function is deployed.</AlertDescription>
        </Alert>
      ) : isPending ? (
        <div className="space-y-4" role="status" aria-label="Loading revenue">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-80 w-full" />
        </div>
      ) : error && !data ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load the revenue</AlertTitle>
          <AlertDescription className="mt-2 space-y-3">
            <p>{error.message}</p>
            {error.retryable && (
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                <RefreshCw className="mr-2 h-3 w-3" />
                Try again
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : data ? (
        <RevenueBody data={data} />
      ) : null}
    </div>
  );
}

export function RevenueBody({ data }: { data: RevenueResponse }) {
  return (
    <div className="space-y-4">
      <FeesNotice data={data} />
      <PeriodCard data={data} />
      <BucketChart data={data} />
      <ThisMonthCard data={data} />
      <HowItWorks data={data} />
    </div>
  );
}

function FeesNotice({ data }: { data: RevenueResponse }) {
  const missing = data.period.totals.feesMissing;
  if (data.payments.feesRead && missing === 0) return null;
  return (
    <Alert>
      <Info className="h-4 w-4" />
      <AlertTitle>
        {missing > 0 ? `Stripe fees aren't in yet for ${count(missing, "payment")} in these dates` : "Stripe fees couldn't be read"}
      </AlertTitle>
      <AlertDescription>
        {data.payments.feesRead
          ? "They're being copied from Stripe. Until then those payments count without their fee, so net revenue is slightly high (fees are usually 1.5 to 3%)."
          : "The last copy from Stripe couldn't read fees, so payments without one count without it. The Stripe key may need read access to balance transactions."}
      </AlertDescription>
    </Alert>
  );
}

// ---------------------------------------------------------------------------
// The picked dates
// ---------------------------------------------------------------------------

const TILES: { key: keyof Pick<RevenueTotals, "net" | "new" | "recurring" | "unmatched">; label: string }[] = [
  { key: "net", label: "Net revenue" },
  { key: "new", label: GROUP_LABELS.new },
  { key: "recurring", label: GROUP_LABELS.recurring },
  { key: "unmatched", label: GROUP_LABELS.unmatched },
];

const withLabel = (change: string | null, label: string) => (change ? `${change} vs ${label}` : null);

function PeriodCard({ data }: { data: RevenueResponse }) {
  const p = data.period;
  const c = data.compare;
  const t = p.totals;
  const before = c ? rangeLabel(c.range) : "";
  const status = periodStatus(p);
  const going = p.targetByNow < p.target;
  const detail = (key: (typeof TILES)[number]["key"]) => {
    if (key === "net") return count(t.payments, "payment");
    if (key === "new") return `${count(t.newClients, "client")} in their first month · ${percentOf(t.new, t.net)} of net`;
    if (key === "recurring") return `${count(t.returningClients, "existing client")} · ${percentOf(t.recurring, t.net)} of net`;
    return `${percentOf(t.unmatched, t.net)} of net: no email Stripe or Acuity could link to a client`;
  };
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{rangeLabel(p.range)}</CardTitle>
        <CardDescription>{c ? `Compared with ${before}.` : "Turn on a comparison in the date picker to see changes."}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {TILES.map(({ key, label }) => (
            <MetricTile
              key={key}
              label={label}
              value={euros(t[key])}
              change={c ? withLabel(eurosChange(t[key], c.totals[key]), euros(c.totals[key])) : null}
              tone={c && key !== "unmatched" ? revenueTone(t[key], c.totals[key]) : "neutral"}
              detail={detail(key)}
            />
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <MetricTile
            label="Target for these dates"
            value={euros(p.target)}
            detail={`${euros(data.target)} a month, spread over each month's days${going ? ` · ${euros(p.targetByNow)} by now` : ""}`}
          />
          <MetricTile
            label={going ? "Against the target so far" : "Against the target"}
            value={percentOf(t.net, p.targetByNow)}
            change={status.text}
            tone={status.tone}
            detail={c ? `${percentOf(c.totals.net, c.targetByNow)} for ${before}` : undefined}
          />
          <MetricTile
            label="Monthly pace"
            value={p.monthlyPace === null ? "–" : euros(p.monthlyPace)}
            change={p.monthlyPace === null ? null : `${eurosChange(p.monthlyPace, data.target)?.replace(/ \(.*\)$/, "")} vs the ${euros(data.target)} target`}
            tone={p.monthlyPace === null ? "neutral" : revenueTone(p.monthlyPace, data.target)}
            detail={
              c?.monthlyPace != null
                ? `Net a month at this pace · ${euros(c.monthlyPace)} for ${before}`
                : "Net revenue a month at the pace of these dates"
            }
          />
        </div>
        <p className="text-xs text-muted-foreground" aria-label="How net revenue adds up">
          Taken {euros(t.gross)} · refunds −{euros(t.refunds)} · Stripe fees −{euros(t.fees)} · net revenue{" "}
          <span className="font-medium text-foreground">{euros(t.net)}</span>
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// By day, week or month
// ---------------------------------------------------------------------------

const CHART_SERIES = [
  { key: "new", label: GROUP_LABELS.new, color: SERIES_COLORS[0] },
  { key: "recurring", label: GROUP_LABELS.recurring, color: SERIES_COLORS[2] },
  { key: "unmatched", label: GROUP_LABELS.unmatched, color: SERIES_COLORS[4] },
  { key: "projected", label: "Rest at this pace", color: "hsl(var(--muted-foreground) / 0.25)" },
] as const satisfies readonly { key: keyof ChartRow; label: string; color: string }[];

const chartConfig = {
  ...Object.fromEntries(CHART_SERIES.map((s) => [s.key, { label: s.label, color: s.color }])),
  target: { label: "Target", color: "hsl(var(--foreground))" },
} satisfies ChartConfig;

const UNIT: Record<RevenueResponse["grouping"], [string, string]> = {
  day: ["day", "days"],
  week: ["week", "weeks"],
  month: ["month", "months"],
};

function BucketChart({ data }: { data: RevenueResponse }) {
  const rows = useMemo(() => chartRows(data.buckets, data.grouping), [data.buckets, data.grouping]);
  const { hit, of } = bucketsAtTarget(data.buckets);
  const projecting = rows.some((r) => r.projected > 0);
  const ticks = axisTicks(Math.max(1, ...rows.map((r) => Math.max(r.net + r.projected, r.target))) * 1.05);
  const [one, many] = UNIT[data.grouping];

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{GROUPING_NAMES[data.grouping]}</CardTitle>
        <CardDescription>
          {of > 0 ? `${hit} of ${count(of, one)} reached their target` : `No complete ${many} yet`}
          {` (${euros(data.target)} a month, spread by day).`}
          {projecting && ` The ${one} still going shows so far, with the rest at this pace in grey.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-72 w-full"
          role="img"
          aria-label={`Stacked bar chart of net revenue by ${one}, new clients and recurring, against the target. The same numbers are in the table below.`}
        >
          <ComposedChart data={rows} margin={{ top: 16, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={56}
              domain={[0, ticks[ticks.length - 1]!]}
              ticks={ticks}
              tickFormatter={(v: number) => (v >= 1000 ? `€${Math.round(v / 100) / 10}k` : `€${v}`)}
            />
            <ChartTooltip
              cursor={{ fillOpacity: 0.3 }}
              content={({ active, payload }) => {
                const r = active ? (payload?.[0]?.payload as ChartRow | undefined) : undefined;
                if (!r) return null;
                const title = bucketTitle(r.bucket, data.grouping);
                return (
                  <TooltipBox title={r.complete ? title : `${title} so far`}>
                    {CHART_SERIES.filter((s) => s.key !== "projected" || r.projected > 0).map((s) => (
                      <div key={s.key} className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                          {s.label}
                        </span>
                        <span className="tabular-nums">{euros(s.key === "projected" ? r.projected : r.bucket.totals[s.key])}</span>
                      </div>
                    ))}
                    <p className="font-medium">
                      Net {euros(r.net)} · {percentOf(r.net, r.bucket.target)} of its {euros(r.bucket.target)} target
                    </p>
                  </TooltipBox>
                );
              }}
            />
            {CHART_SERIES.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId="revenue"
                fill={`var(--color-${s.key})`}
                radius={i === CHART_SERIES.length - 1 ? [3, 3, 0, 0] : 0}
                isAnimationActive={false}
              />
            ))}
            <Line
              dataKey="target"
              type="step"
              stroke="var(--color-target)"
              strokeDasharray="4 4"
              strokeWidth={1.5}
              dot={false}
              activeDot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ChartContainer>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden>
          {CHART_SERIES.filter((s) => s.key !== "projected" || projecting).map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="w-3 border-t border-dashed border-foreground" />
            Target
          </span>
        </div>
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">Show the numbers</summary>
          <div className="mt-3 overflow-x-auto">
            <Table aria-label="Net revenue by period">
              <TableHeader>
                <TableRow>
                  <TableHead>{one[0]!.toUpperCase() + one.slice(1)}</TableHead>
                  <TableHead className="text-right">{GROUP_LABELS.new}</TableHead>
                  <TableHead className="text-right">{GROUP_LABELS.recurring}</TableHead>
                  <TableHead className="text-right">Not matched</TableHead>
                  <TableHead className="text-right">Stripe fees</TableHead>
                  <TableHead className="text-right">Net revenue</TableHead>
                  <TableHead className="text-right">Target</TableHead>
                  <TableHead className="text-right">Against target</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...rows].reverse().map((r) => {
                  const b = r.bucket;
                  const gap = b.totals.net - b.target;
                  return (
                    <TableRow key={r.key}>
                      <TableCell>{r.complete ? bucketTitle(b, data.grouping) : `${bucketTitle(b, data.grouping)} so far`}</TableCell>
                      <TableCell className="text-right tabular-nums">{euros(b.totals.new)}</TableCell>
                      <TableCell className="text-right tabular-nums">{euros(b.totals.recurring)}</TableCell>
                      <TableCell className="text-right tabular-nums">{euros(b.totals.unmatched)}</TableCell>
                      <TableCell className="text-right tabular-nums">−{euros(b.totals.fees)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{euros(b.totals.net)}</TableCell>
                      <TableCell className="text-right tabular-nums">{euros(b.target)}</TableCell>
                      <TableCell
                        className={cn("text-right tabular-nums", r.complete && (gap >= 0 ? "text-green-700" : "text-red-700"))}
                      >
                        {r.complete
                          ? eurosChange(b.totals.net, b.target)?.replace(/ \(.*\)$/, "")
                          : r.projected > 0
                            ? `${euros(b.totals.net + b.projected)} at this pace`
                            : "Still going"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// This month, live
// ---------------------------------------------------------------------------

function ThisMonthCard({ data }: { data: RevenueResponse }) {
  const m = data.thisMonth;
  const name = monthName(m.month);
  const lastName = monthName(m.lastMonth.month);
  const lastSoFar = samePointLabel(m.lastMonth.month, m.today);
  const yearSoFar = samePointLabel(m.lastYear.month, m.today);
  const status = targetStatus(m);
  const reached = m.soFar.net >= m.target;
  const day = Number(m.today.slice(8, 10));

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">
          {name} against the {euros(m.target)} target
        </CardTitle>
        <CardDescription>
          Live, whatever dates are picked above: 1–{day} {name} so far and where the month ends at this pace.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MetricTile
            label="Net revenue so far"
            value={euros(m.soFar.net)}
            change={withLabel(eurosChange(m.soFar.net, m.lastMonth.soFar.net), lastSoFar)}
            tone={revenueTone(m.soFar.net, m.lastMonth.soFar.net)}
            detail={count(m.soFar.payments, "payment")}
          />
          <MetricTile
            label="Run rate"
            value={euros(m.runRate.net)}
            change={withLabel(eurosChange(m.runRate.net, m.lastMonth.full.net), `${lastName}'s ${euros(m.lastMonth.full.net)}`)}
            tone={revenueTone(m.runRate.net, m.lastMonth.full.net)}
            detail={`Where ${name} ends at this pace · ${euros(m.runRate.net * 12)} a year`}
          />
          <MetricTile
            label="Towards the target"
            value={percentOf(m.soFar.net, m.target)}
            change={status.text}
            tone={status.tone}
            detail={`At an even pace it would be ${percentOf(m.targetByNow, m.target)} by now (${euros(m.targetByNow)})`}
          />
          <MetricTile
            label="Needed a day"
            value={reached ? "Reached" : euros(m.neededPerDay)}
            detail={
              reached
                ? `${euros(m.target)} target reached`
                : `${euros(m.toGo)} to go over the ${Math.max(Math.round(m.daysLeft), 1)} days left`
            }
          />
        </div>
        <TargetBar data={data} />
        <p className="text-xs text-muted-foreground">
          New clients {euros(m.soFar.new)} (run rate {euros(m.runRate.new)}) · recurring {euros(m.soFar.recurring)} (run rate{" "}
          {euros(m.runRate.recurring)}) · not matched {euros(m.soFar.unmatched)}. Same point last year ({yearSoFar}):{" "}
          {euros(m.lastYear.soFar.net)}
          {m.lastYear.soFar.net > 0 && `; ${monthName(m.lastYear.month, true)} finished at ${euros(m.lastYear.full.net)}`}.
        </p>
      </CardContent>
    </Card>
  );
}

/** So far, the run rate on top, and the target line. */
function TargetBar({ data }: { data: RevenueResponse }) {
  const m = data.thisMonth;
  const scale = Math.max(m.target, m.runRate.net, m.soFar.net) * 1.08;
  const pct = (n: number) => `${Math.min(Math.max(n, 0) / scale, 1) * 100}%`;
  return (
    <figure className="space-y-2">
      <div
        className="relative h-6 w-full overflow-hidden rounded-md bg-muted"
        role="img"
        aria-label={`${euros(m.soFar.net)} so far, ${euros(m.runRate.net)} at this pace, against a ${euros(m.target)} target.`}
      >
        <div className="absolute inset-y-0 left-0 opacity-35" style={{ width: pct(m.runRate.net), background: SERIES_COLORS[0] }} />
        <div className="absolute inset-y-0 left-0" style={{ width: pct(m.soFar.net), background: SERIES_COLORS[0] }} />
        <div className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: pct(m.target) }} />
        <div className="absolute inset-y-0 w-px border-l border-dashed border-foreground/60" style={{ left: pct(m.targetByNow) }} />
      </div>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm" style={{ background: SERIES_COLORS[0] }} aria-hidden />
          So far {euros(m.soFar.net)}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm opacity-35" style={{ background: SERIES_COLORS[0] }} aria-hidden />
          At this pace {euros(m.runRate.net)}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-0.5 bg-foreground" aria-hidden />
          Target {euros(m.target)}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-px border-l border-dashed border-foreground/60" aria-hidden />
          Even pace to the target by today {euros(m.targetByNow)}
        </span>
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// How it's worked out
// ---------------------------------------------------------------------------

function HowItWorks({ data }: { data: RevenueResponse }) {
  const { matching } = data;
  return (
    <details className="rounded-lg border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-medium">How these figures are worked out</summary>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted-foreground">
        <li>
          Net revenue is every payment taken through Stripe (website, My Fettle and Acuity checkout), less refunds and Stripe's fees,
          on the day it was taken. Stripe keeps its fee when a payment is refunded, so a refunded payment counts as minus its fee.
          Sessions billed to insurers and anything paid outside Stripe aren't included.
        </li>
        <li>
          New clients: what a client pays in the calendar month they started, meaning their first payment or first session, whichever
          came first. Everything they pay in later months is recurring, including clients coming back after a break.
        </li>
        <li>
          Target: {euros(data.target)} of net revenue a month, spread evenly over each month's days, so any dates have a target. For
          dates still going, the target so far counts only the days (and part of today) gone.
        </li>
        <li>
          Monthly pace: net revenue for the dates divided by how many months they cover so far (each day counts as its share of its
          month), so any dates can be set against the monthly target. For this month it is the run rate: net so far, divided by the
          share of the month gone. Both move a lot early on.
        </li>
        <li>
          Not matched to a client: payments with no email. Acuity's own checkout (mostly bundles) doesn't give Stripe one, so those are
          matched to the Acuity order for the same amount made within five minutes.{" "}
          {matching.ordersRead
            ? `For these dates that matched ${count(matching.fromOrders, "payment")}; ${matching.unmatched.toLocaleString("en-IE")} of ${count(matching.payments, "payment")} still aren't matched.`
            : "Acuity's orders couldn't be read just now, so more payments than usual show as not matched."}
        </li>
        {!data.payments.refundsIncluded && <li>Refunds couldn't be read from Stripe on the last copy, so they aren't taken off.</li>}
      </ul>
    </details>
  );
}
