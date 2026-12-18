import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { AlertCircle, CalendarClock, Download, History, Info, Loader2, RefreshCw, Search } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MetricTile, TooltipBox } from "@/components/admin/analytics/parts";
import { SERIES_COLORS } from "@/components/admin/analytics/chartStyle";
import { DateRangePicker } from "@/components/admin/DateRangePicker";
import { useReconciliation } from "@/hooks/useAdmin";
import { useNow } from "@/hooks/useNow";
import { useSharedAdminDates } from "@/hooks/useSharedAdminDates";
import { LIST_PRESETS, presetValue } from "@/lib/datePresets";
import {
  type ChartMonth,
  type ReconFilter,
  type ReconRow,
  type ReconciliationResponse,
  RECON_FILTERS,
  chartMonths,
  dublinDay,
  euros,
  matchesFilter,
  matchesQuery,
  paidLine,
  pastRows,
  percent,
  statusLabel,
  reconciliationCsv,
  sessionWhen,
  totalsOf,
  upcomingRows,
} from "@/lib/adminReconciliation";
import { cn } from "@/lib/utils";

const COLOUR_CLASSES: Record<ReconRow["colour"], string> = {
  green: "border-green-200 bg-green-50 text-green-700",
  orange: "border-amber-200 bg-amber-50 text-amber-700",
  red: "border-red-200 bg-red-50 text-red-700",
  grey: "border-border bg-muted text-muted-foreground",
};

const DOT_CLASSES: Record<ReconRow["colour"], string> = {
  green: "bg-green-600",
  orange: "bg-amber-500",
  red: "bg-red-600",
  grey: "bg-muted-foreground/50",
};

/** Rows shown at once; the CSV has them all. */
const ROW_LIMIT = 200;
/** "Coming up" lists sessions not paid in the next week; its tiles count every upcoming one. */
const CHASE_DAYS = 7;

const clockTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IE", {
        timeZone: "Europe/Dublin",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "not yet";

function downloadCsv(name: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Admin › Reconciliation: every booked session checked against Stripe. */
export function Reconciliation() {
  const { data, error, isPending, isFetching, refetch } = useReconciliation();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-foreground">
          Every booked session checked against Stripe. Fettle's terms ask clients to pay 48 hours before a session.
        </p>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          {isFetching ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
          Refresh
        </Button>
      </div>

      {error && !data ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load the reconciliation</AlertTitle>
          <AlertDescription>{error.message || "Try again shortly."}</AlertDescription>
        </Alert>
      ) : isPending || !data ? (
        <div className="space-y-4" role="status" aria-label="Loading the reconciliation">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <ReconciliationBody data={data} />
      )}
    </div>
  );
}

export function ReconciliationBody({ data }: { data: ReconciliationResponse }) {
  const now = useNow(60_000);
  const { freshness } = data;
  const filling = freshness.acuityFilledFrom ?? freshness.stripeFilledFrom;

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Stripe payments copied up to {clockTime(freshness.stripeAt)} · Acuity bookings up to {clockTime(freshness.acuityAt)}
        {data.paymentsWithoutEmail > 0 &&
          ` · ${data.paymentsWithoutEmail} Stripe payment${data.paymentsWithoutEmail === 1 ? " has" : "s have"} no email, so can't be matched to a client`}
      </p>
      {filling && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Older months are still being checked</AlertTitle>
          <AlertDescription>
            Payment details are filled in from {filling} onwards so far. Sessions before then show as "Not checked yet" until
            the copy catches up, usually within a day.
          </AlertDescription>
        </Alert>
      )}
      <ComingUp rows={data.rows} now={now} />
      <YearOverview data={data} now={now} />
      <PastSessions rows={data.rows} now={now} firstDay={data.from} />
    </>
  );
}

export function StatusBadge({ row }: { row: Pick<ReconRow, "colour" | "status" | "check" | "paidBy"> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant="outline" className={cn("gap-1.5 font-normal", COLOUR_CLASSES[row.colour])}>
        <span className={cn("h-1.5 w-1.5 rounded-full", DOT_CLASSES[row.colour])} aria-hidden />
        {statusLabel(row)}
      </Badge>
      {row.check && (
        <Badge variant="outline" className="font-normal border-amber-200 bg-amber-50 text-amber-700">
          Check
        </Badge>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Coming up
// ---------------------------------------------------------------------------

function ComingUp({ rows, now }: { rows: ReconRow[]; now: number }) {
  const upcoming = useMemo(() => upcomingRows(rows, now), [rows, now]);
  const totals = useMemo(() => totalsOf(upcoming), [upcoming]);
  const overdue = upcoming.filter((r) => r.status === "overdue");
  const inTime = upcoming.filter((r) => r.status === "in_time");
  const toChase = upcoming.filter(
    (r) => (r.status === "overdue" || r.status === "in_time") && r.at - now <= CHASE_DAYS * 86_400_000
  );
  const priced = totals.sessions - totals.noCharge - totals.insurer - totals.unknown;

  return (
    <Card className="border-border/50">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4 text-primary" aria-hidden />
          Coming up
        </CardTitle>
        <CardDescription>
          The tiles count every booked session from now on. The list shows the next {CHASE_DAYS} days not paid yet: red is
          past the 48-hour deadline, orange still has time.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <MetricTile
            label="Past the 48-hour deadline"
            value={String(totals.overdue)}
            detail={totals.overdue > 0 ? `${euros(overdue.reduce((s, r) => s + (r.priceCents ?? 0), 0))} not paid` : "None"}
          />
          <MetricTile
            label="Still in time to pay"
            value={String(totals.inTime)}
            detail={totals.inTime > 0 ? `${euros(inTime.reduce((s, r) => s + (r.priceCents ?? 0), 0))} due` : "None"}
          />
          <MetricTile
            label="Paid already"
            value={String(totals.paid)}
            detail={`Of ${priced} upcoming session${priced === 1 ? "" : "s"} with a price`}
          />
        </div>
        {toChase.length === 0 ? (
          <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            Every session in the next {CHASE_DAYS} days is paid or has nothing to pay.
          </p>
        ) : (
          <SessionTable rows={toChase.slice(0, ROW_LIMIT)} label="Upcoming sessions not paid" showDeadline />
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Year overview
// ---------------------------------------------------------------------------

const CHART_SERIES = [
  { key: "paidOnTime", label: "Paid on time", color: SERIES_COLORS[2] },
  { key: "paidLate", label: "Paid late", color: SERIES_COLORS[3] },
  { key: "paidOther", label: "Bundle, credit or noted in Acuity", color: SERIES_COLORS[0] },
  { key: "neverPaid", label: "Held, never paid", color: "hsl(var(--destructive))" },
  { key: "notPaidYet", label: "Not paid yet", color: SERIES_COLORS[1] },
] as const satisfies readonly { key: keyof ChartMonth; label: string; color: string }[];

const chartConfig = Object.fromEntries(CHART_SERIES.map((s) => [s.key, { label: s.label, color: s.color }])) satisfies ChartConfig;

function YearOverview({ data, now }: { data: ReconciliationResponse; now: number }) {
  const months = useMemo(() => chartMonths(data.months), [data.months]);
  // Sessions already held in the overview's months; upcoming ones can still be paid.
  const held = useMemo(() => {
    const first = data.months[0]?.month ?? "";
    return totalsOf(data.rows.filter((r) => r.at <= now && dublinDay(r.at).slice(0, 7) >= first));
  }, [data.rows, data.months, now]);
  const priced = held.sessions - held.noCharge - held.insurer - held.unknown;
  const first = months[0]?.label;
  const last = months[months.length - 1]?.label;

  return (
    <Card className="border-border/50">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="h-4 w-4 text-primary" aria-hidden />
          Year overview
        </CardTitle>
        <CardDescription>
          Sessions by month, {first} to {last}, by how they were paid. Free and insurer-billed sessions are left out.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <MetricTile
            label="Held, never paid"
            value={String(held.heldUnpaid)}
            detail={`${euros(held.heldUnpaidCents)} · ${percent(held.heldUnpaid, priced)} of sessions held`}
          />
          <MetricTile
            label="Paid late"
            value={String(held.paidLate)}
            detail={`After the 48-hour deadline · ${percent(held.paidLate, priced)}`}
          />
          <MetricTile label="Sessions held with a price" value={String(priced)} detail="Not cancelled, not free or insurer-billed" />
        </div>
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-72 w-full"
          role="img"
          aria-label="Stacked bar chart of sessions by month and how they were paid. The same numbers are in the table below."
        >
          <BarChart data={months} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={48} />
            <ChartTooltip
              cursor={{ fillOpacity: 0.3 }}
              content={({ active, payload }) => {
                const m = active ? (payload?.[0]?.payload as ChartMonth | undefined) : undefined;
                if (!m) return null;
                return (
                  <TooltipBox title={m.label}>
                    {CHART_SERIES.map((s) => (
                      <div key={s.key} className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                          {s.label}
                        </span>
                        <span className="tabular-nums">{m[s.key]}</span>
                      </div>
                    ))}
                    {m.neverPaidCents > 0 && <p className="text-muted-foreground">{euros(m.neverPaidCents)} never paid</p>}
                  </TooltipBox>
                );
              }}
            />
            {CHART_SERIES.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId="sessions"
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
        </div>
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
            Show the numbers
          </summary>
          <div className="mt-3 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  {CHART_SERIES.map((s) => (
                    <TableHead key={s.key} className="whitespace-nowrap text-right">
                      {s.label}
                    </TableHead>
                  ))}
                  <TableHead className="whitespace-nowrap text-right">Never paid (€)</TableHead>
                  <TableHead className="whitespace-nowrap text-right">Not checked yet</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {months.map((m) => (
                  <TableRow key={m.month}>
                    <TableCell>{m.label}</TableCell>
                    {CHART_SERIES.map((s) => (
                      <TableCell key={s.key} className="text-right tabular-nums">
                        {m[s.key]}
                      </TableCell>
                    ))}
                    <TableCell className="text-right tabular-nums">{euros(m.neverPaidCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.unknown}</TableCell>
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
// Past sessions
// ---------------------------------------------------------------------------

function PastSessions({ rows, now, firstDay }: { rows: ReconRow[]; now: number; firstDay: string }) {
  const today = dublinDay(now);
  const min = firstDay < today ? firstDay : today;
  const [sharedDates, setDates] = useSharedAdminDates({ today, min, presets: LIST_PRESETS, clampPresets: true });
  const dates = sharedDates ?? presetValue("last90", today, min);
  const [filter, setFilter] = useState<ReconFilter>("not_paid");
  const [query, setQuery] = useState("");

  const inRange = useMemo(() => pastRows(rows, dates.range, now), [rows, dates.range, now]);
  const counts = useMemo(
    () => Object.fromEntries(RECON_FILTERS.map((f) => [f.id, inRange.filter((r) => matchesFilter(r, f.id)).length])),
    [inRange]
  ) as Record<ReconFilter, number>;
  const shown = useMemo(
    () => inRange.filter((r) => matchesFilter(r, filter) && matchesQuery(r, query)),
    [inRange, filter, query]
  );
  const totals = useMemo(() => totalsOf(inRange), [inRange]);
  const priced = totals.sessions - totals.noCharge - totals.insurer - totals.unknown;

  return (
    <Card className="border-border/50">
      <CardHeader className="space-y-3 pb-4">
        <div>
          <CardTitle className="text-base">Past sessions</CardTitle>
          <CardDescription>
            {priced > 0
              ? `${totals.heldUnpaid} of ${priced} sessions with a price never paid (${percent(totals.heldUnpaid, priced)}, ${euros(
                  totals.heldUnpaidCents
                )}) · ${totals.paidLate} paid late`
              : "No sessions with a price in these dates."}
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker
            id="reconciliation-dates"
            value={dates}
            onChange={setDates}
            today={today}
            min={min}
            presets={LIST_PRESETS}
            clampPresets
            allowCompare={false}
          />
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Client, email or therapist"
              aria-label="Search sessions"
              className="h-9 w-64 pl-8"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadCsv(`reconciliation-${dates.range.from}-to-${dates.range.to}.csv`, reconciliationCsv(shown))}
            disabled={shown.length === 0}
          >
            <Download className="mr-1.5 h-4 w-4" aria-hidden />
            CSV
          </Button>
        </div>
        <ToggleGroup
          type="single"
          value={filter}
          onValueChange={(v) => v && setFilter(v as ReconFilter)}
          aria-label="Which sessions to show"
          className="flex-wrap justify-start"
        >
          {RECON_FILTERS.map((f) => (
            <ToggleGroupItem key={f.id} value={f.id} className="h-8 px-3 text-xs">
              {f.label} ({counts[f.id]})
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            {query.trim() ? "No sessions match that search." : RECON_FILTERS.find((f) => f.id === filter)?.empty}
          </p>
        ) : (
          <>
            <SessionTable rows={shown.slice(0, ROW_LIMIT)} label="Past sessions" />
            {shown.length > ROW_LIMIT && (
              <p className="mt-3 text-xs text-muted-foreground">
                Showing the latest {ROW_LIMIT} of {shown.length}. The CSV has them all.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SessionTable({ rows, label, showDeadline = false }: { rows: ReconRow[]; label: string; showDeadline?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            <TableHead>Session</TableHead>
            <TableHead>Client</TableHead>
            <TableHead>Therapist</TableHead>
            <TableHead className="text-right">Price</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="whitespace-nowrap align-top">
                {sessionWhen(row.at)}
                {showDeadline && row.status === "in_time" && (
                  <span className="block text-xs text-muted-foreground">Pay by {sessionWhen(row.deadline)}</span>
                )}
              </TableCell>
              <TableCell className="align-top">
                <span className="block font-medium">{row.name ?? "No name"}</span>
                <span className="block text-xs text-muted-foreground">
                  {[row.phone, row.email].filter(Boolean).join(" · ") || "No phone or email in Acuity"}
                </span>
              </TableCell>
              <TableCell className="align-top">
                {row.therapist ?? "–"}
                {row.type && <span className="block text-xs text-muted-foreground">{row.type}</span>}
              </TableCell>
              <TableCell className="text-right align-top tabular-nums">
                {row.priceCents === null ? "–" : euros(row.priceCents)}
              </TableCell>
              <TableCell className="align-top">
                <StatusBadge row={row} />
                {paidLine(row) && <span className="mt-1 block text-xs text-muted-foreground">{paidLine(row)}</span>}
                {row.labels.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {row.labels.map((l) => (
                      <Badge key={l} variant="secondary" className="font-normal">
                        {l}
                      </Badge>
                    ))}
                  </span>
                )}
                {row.note && <span className="mt-1 block text-xs text-muted-foreground">{row.note}</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
