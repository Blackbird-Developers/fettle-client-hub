import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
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
  GROUP_LABELS,
  type RevenueResponse,
  type RevenueTotals,
  chartRows,
  count,
  euros,
  eurosChange,
  isRevenueResponse,
  monthName,
  monthsAtTarget,
  percentOf,
  revenueQuery,
  revenueTone,
  samePointLabel,
  targetStatus,
} from "@/lib/adminRevenue";
import { cn } from "@/lib/utils";

/** Stripe's copy starts here, so earlier dates have no figures. */
const FIRST_DAY = "2021-03-01";
const REVENUE_PRESETS: readonly DatePresetId[] = [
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

/** Last 30 days against the 30 before, until other dates are picked. */
function defaultDates(today: string): DateRangeValue {
  const value = presetValue("last30", today, FIRST_DAY);
  const previous = compareRange(value.range, "previous");
  return previous ? { ...value, compare: { preset: "previous", range: previous } } : value;
}

const synced = (iso: string) =>
  new Date(iso).toLocaleString("en-IE", { timeZone: "Europe/Dublin", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Admin › Revenue: Stripe revenue less refunds, new against recurring, against the monthly target. */
export function Revenue() {
  const today = todayInDublin();
  const [sharedDates, setDates] = useSharedAdminDates({ today, min: FIRST_DAY, presets: REVENUE_PRESETS, clampPresets: true });
  const dates = sharedDates ?? defaultDates(today);
  const query = useAdminRevenue(revenueQuery(dates));
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isRevenueResponse(query.data);
  const data = outdated ? undefined : query.data;

  if (outdated) {
    return (
      <Alert>
        <Info className="h-4 w-4" />
        <AlertTitle>The Revenue page isn't switched on yet</AlertTitle>
        <AlertDescription>It will show figures once the admin-analytics function is deployed.</AlertDescription>
      </Alert>
    );
  }
  if (isPending) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading revenue">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }
  if (error && !data) {
    return (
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
    );
  }
  if (!data) return null;
  return (
    <RevenueBody
      data={data}
      dates={dates}
      onDatesChange={setDates}
      today={today}
      updating={isFetching}
    />
  );
}

export function RevenueBody({
  data,
  dates,
  onDatesChange,
  today,
  updating = false,
}: {
  data: RevenueResponse;
  dates: DateRangeValue;
  onDatesChange: (value: DateRangeValue) => void;
  today: string;
  updating?: boolean;
}) {
  return (
    <div className="space-y-4">
      <ThisMonthCard data={data} />
      <MonthByMonth data={data} />
      <ComparePeriods data={data} dates={dates} onDatesChange={onDatesChange} today={today} updating={updating} />
      <HowItWorks data={data} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// This month
// ---------------------------------------------------------------------------

function ThisMonthCard({ data }: { data: RevenueResponse }) {
  const m = data.thisMonth;
  const name = monthName(m.month);
  const lastName = monthName(m.lastMonth.month);
  const lastSoFar = samePointLabel(m.lastMonth.month, m.today);
  const yearSoFar = samePointLabel(m.lastYear.month, m.today);
  const status = targetStatus(m);
  const reached = m.soFar.total >= m.target;
  const day = Number(m.today.slice(8, 10));

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{name} so far</CardTitle>
        <CardDescription>
          1–{day} {name} against the {euros(m.target)} target. Stripe revenue less refunds, updated {synced(data.payments.lastRefreshedAt)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MetricTile
            label="Revenue so far"
            value={euros(m.soFar.total)}
            change={withLabel(eurosChange(m.soFar.total, m.lastMonth.soFar.total), lastSoFar)}
            tone={revenueTone(m.soFar.total, m.lastMonth.soFar.total)}
            detail={count(m.soFar.payments, "payment")}
          />
          <MetricTile
            label="Run rate"
            value={euros(m.runRate.total)}
            change={withLabel(eurosChange(m.runRate.total, m.lastMonth.full.total), `${lastName}'s ${euros(m.lastMonth.full.total)}`)}
            tone={revenueTone(m.runRate.total, m.lastMonth.full.total)}
            detail={`Where ${name} ends at this pace · ${euros(m.runRate.total * 12)} a year`}
          />
          <MetricTile
            label="Towards the target"
            value={percentOf(m.soFar.total, m.target)}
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

        <div className="grid gap-3 md:grid-cols-3">
          <MetricTile
            label={GROUP_LABELS.new}
            value={euros(m.soFar.new)}
            change={withLabel(eurosChange(m.soFar.new, m.lastMonth.soFar.new), lastSoFar)}
            tone={revenueTone(m.soFar.new, m.lastMonth.soFar.new)}
            detail={`${count(m.soFar.newClients, "client")} in their first month · run rate ${euros(m.runRate.new)} · ${percentOf(m.soFar.new, m.soFar.total)} of revenue`}
          />
          <MetricTile
            label={GROUP_LABELS.recurring}
            value={euros(m.soFar.recurring)}
            change={withLabel(eurosChange(m.soFar.recurring, m.lastMonth.soFar.recurring), lastSoFar)}
            tone={revenueTone(m.soFar.recurring, m.lastMonth.soFar.recurring)}
            detail={`${count(m.soFar.returningClients, "existing client")} · run rate ${euros(m.runRate.recurring)} · ${percentOf(m.soFar.recurring, m.soFar.total)} of revenue`}
          />
          <MetricTile
            label={GROUP_LABELS.unmatched}
            value={euros(m.soFar.unmatched)}
            detail={`${percentOf(m.soFar.unmatched, m.soFar.total)} of revenue: paid with no email Stripe or Acuity could link to a client`}
          />
        </div>

        <p className="text-xs text-muted-foreground">
          Same point last year ({yearSoFar}): {euros(m.lastYear.soFar.total)}
          {m.lastYear.soFar.total > 0 && (
            <>
              {" "}
              ({eurosChange(m.soFar.total, m.lastYear.soFar.total)} this year). {monthName(m.lastYear.month, true)} finished at{" "}
              {euros(m.lastYear.full.total)}.
            </>
          )}
        </p>
      </CardContent>
    </Card>
  );
}

const withLabel = (change: string | null, label: string) => (change ? `${change} vs ${label}` : null);

/** So far, the run rate on top, and the target line. */
function TargetBar({ data }: { data: RevenueResponse }) {
  const m = data.thisMonth;
  const scale = Math.max(m.target, m.runRate.total, m.soFar.total) * 1.08;
  const pct = (n: number) => `${Math.min((n / scale) * 100, 100)}%`;
  return (
    <figure className="space-y-2">
      <div
        className="relative h-6 w-full overflow-hidden rounded-md bg-muted"
        role="img"
        aria-label={`${euros(m.soFar.total)} so far, ${euros(m.runRate.total)} at this pace, against a ${euros(m.target)} target.`}
      >
        <div className="absolute inset-y-0 left-0 opacity-35" style={{ width: pct(m.runRate.total), background: SERIES_COLORS[0] }} />
        <div className="absolute inset-y-0 left-0" style={{ width: pct(m.soFar.total), background: SERIES_COLORS[0] }} />
        <div className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: pct(m.target) }} />
        <div className="absolute inset-y-0 w-px border-l border-dashed border-foreground/60" style={{ left: pct(m.targetByNow) }} />
      </div>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm" style={{ background: SERIES_COLORS[0] }} aria-hidden />
          So far {euros(m.soFar.total)}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm opacity-35" style={{ background: SERIES_COLORS[0] }} aria-hidden />
          At this pace {euros(m.runRate.total)}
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
// Month by month
// ---------------------------------------------------------------------------

const CHART_SERIES = [
  { key: "new", label: GROUP_LABELS.new, color: SERIES_COLORS[0] },
  { key: "recurring", label: GROUP_LABELS.recurring, color: SERIES_COLORS[2] },
  { key: "unmatched", label: GROUP_LABELS.unmatched, color: SERIES_COLORS[4] },
  { key: "projected", label: "Rest of this month at this pace", color: "hsl(var(--muted-foreground) / 0.25)" },
] as const satisfies readonly { key: keyof ChartRow; label: string; color: string }[];

const chartConfig = Object.fromEntries(CHART_SERIES.map((s) => [s.key, { label: s.label, color: s.color }])) satisfies ChartConfig;

function MonthByMonth({ data }: { data: RevenueResponse }) {
  const rows = useMemo(() => chartRows(data.months, data.thisMonth), [data.months, data.thisMonth]);
  const { hit, of } = monthsAtTarget(data.months, data.target);
  const top = Math.max(data.target, ...rows.map((r) => r.total + r.projected)) * 1.1;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Month by month</CardTitle>
        <CardDescription>
          {hit} of the last {of} months reached {euros(data.target)}. This month shows so far, with the rest at this pace in grey.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-72 w-full"
          role="img"
          aria-label="Stacked bar chart of revenue by month, new clients and recurring, against the target line. The same numbers are in the table below."
        >
          <BarChart data={rows} margin={{ top: 16, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={56}
              domain={[0, Math.ceil(top / 10_000) * 10_000]}
              tickFormatter={(v: number) => `€${Math.round(v / 1000)}k`}
            />
            <ChartTooltip
              cursor={{ fillOpacity: 0.3 }}
              content={({ active, payload }) => {
                const r = active ? (payload?.[0]?.payload as ChartRow | undefined) : undefined;
                if (!r) return null;
                return (
                  <TooltipBox title={r.complete ? monthName(r.month, true) : `${monthName(r.month, true)} so far`}>
                    {CHART_SERIES.filter((s) => s.key !== "projected" || !r.complete).map((s) => (
                      <div key={s.key} className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                          {s.label}
                        </span>
                        <span className="tabular-nums">{euros(r[s.key])}</span>
                      </div>
                    ))}
                    <p className="font-medium">
                      Total {euros(r.total)} · {percentOf(r.total, data.target)} of target
                    </p>
                  </TooltipBox>
                );
              }}
            />
            <ReferenceLine y={data.target} stroke="hsl(var(--foreground))" strokeDasharray="4 4" ifOverflow="extendDomain" />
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
          </BarChart>
        </ChartContainer>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden>
          {CHART_SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="w-3 border-t border-dashed border-foreground" />
            Target {euros(data.target)}
          </span>
        </div>
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">Show the numbers</summary>
          <div className="mt-3 overflow-x-auto">
            <Table aria-label="Revenue by month">
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">{GROUP_LABELS.new}</TableHead>
                  <TableHead className="text-right">{GROUP_LABELS.recurring}</TableHead>
                  <TableHead className="text-right">Not matched</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Against target</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...rows].reverse().map((r) => (
                  <TableRow key={r.month}>
                    <TableCell>{r.complete ? monthName(r.month, true) : `${monthName(r.month, true)} so far`}</TableCell>
                    <TableCell className="text-right tabular-nums">{euros(r.new)}</TableCell>
                    <TableCell className="text-right tabular-nums">{euros(r.recurring)}</TableCell>
                    <TableCell className="text-right tabular-nums">{euros(r.unmatched)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{euros(r.total)}</TableCell>
                    <TableCell
                      className={cn(
                        "text-right tabular-nums",
                        r.complete && (r.total >= data.target ? "text-green-700" : "text-red-700")
                      )}
                    >
                      {r.complete
                        ? eurosChange(r.total, data.target)?.replace(/ \(.*\)$/, "")
                        : `${euros(data.thisMonth.runRate.total)} at this pace`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Compare periods
// ---------------------------------------------------------------------------

const PERIOD_TILES: { key: keyof Pick<RevenueTotals, "total" | "new" | "recurring" | "unmatched">; label: string }[] = [
  { key: "total", label: "Total revenue" },
  { key: "new", label: GROUP_LABELS.new },
  { key: "recurring", label: GROUP_LABELS.recurring },
  { key: "unmatched", label: GROUP_LABELS.unmatched },
];

function ComparePeriods({
  data,
  dates,
  onDatesChange,
  today,
  updating,
}: {
  data: RevenueResponse;
  dates: DateRangeValue;
  onDatesChange: (value: DateRangeValue) => void;
  today: string;
  updating: boolean;
}) {
  const t = data.totals;
  const c = data.compareTotals;
  const detail = (key: (typeof PERIOD_TILES)[number]["key"]) => {
    if (key === "total") return count(t.payments, "payment");
    if (key === "new") return `${count(t.newClients, "client")} · ${percentOf(t.new, t.total)} of revenue`;
    if (key === "recurring") return `${count(t.returningClients, "client")} · ${percentOf(t.recurring, t.total)} of revenue`;
    return `${percentOf(t.unmatched, t.total)} of revenue`;
  };
  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle className="text-base">Compare periods</CardTitle>
          <CardDescription>
            Any dates against another, with new and recurring revenue side by side.
            {updating && (
              <span className="ml-2 inline-flex items-center gap-1" aria-live="polite">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                Updating
              </span>
            )}
          </CardDescription>
        </div>
        <DateRangePicker
          id="revenue-dates"
          value={dates}
          onChange={onDatesChange}
          today={today}
          min={FIRST_DAY}
          presets={REVENUE_PRESETS}
          clampPresets
        />
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {PERIOD_TILES.map(({ key, label }) => (
            <MetricTile
              key={key}
              label={label}
              value={euros(t[key])}
              change={c ? withLabel(eurosChange(t[key], c[key]), `${euros(c[key])} before`) : null}
              tone={c && key !== "unmatched" ? revenueTone(t[key], c[key]) : "neutral"}
              detail={detail(key)}
            />
          ))}
        </div>
      </CardContent>
    </Card>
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
          Revenue is every payment taken through Stripe (website, My Fettle and Acuity checkout), less refunds, on the day it was
          taken. Sessions billed to insurers and anything paid outside Stripe aren't included.
        </li>
        <li>
          New clients: what a client pays in the calendar month they started, meaning their first payment or first session, whichever
          came first. Everything they pay in later months is recurring, including clients coming back after a break.
        </li>
        <li>
          Run rate: revenue so far divided by the share of the month gone, so where the month ends if it keeps the same pace. Early
          in the month it moves a lot.
        </li>
        <li>
          Not matched to a client: payments with no email. Acuity's own checkout (mostly bundles) doesn't give Stripe one, so those are
          matched to the Acuity order for the same amount made within five minutes.{" "}
          {matching.ordersRead
            ? `Over the last 13 months that matched ${count(matching.fromOrders, "payment")}; ${matching.unmatched.toLocaleString("en-IE")} of ${count(matching.payments, "payment")} still aren't matched.`
            : "Acuity's orders couldn't be read just now, so more payments than usual show as not matched."}
        </li>
        {!data.payments.refundsIncluded && <li>Refunds couldn't be read from Stripe on the last copy, so they aren't taken off.</li>}
      </ul>
    </details>
  );
}
