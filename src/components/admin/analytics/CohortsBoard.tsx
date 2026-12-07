import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { AlertCircle, Info, Loader2, RefreshCw, Users } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAdminCohorts } from "@/hooks/useAdmin";
import { formatRate } from "@/lib/adminAnalytics";
import { SERVICE_LABELS } from "@/lib/adminChurn";
import {
  BEHAVIOUR_LABELS,
  cohortSettingsToSearch,
  cohortsQuery,
  formatCohortMonth,
  isCohortsResponse,
  readCohortSettings,
} from "@/lib/adminCohorts";
import { cn } from "@/lib/utils";
import {
  type Behaviour,
  type CohortCell,
  type CohortParams,
  BEHAVIOURS,
  COHORT_COUNTS,
  COHORT_MONTHS,
  SMALL_COHORT,
} from "../../../../supabase/functions/admin-analytics/cohorts.ts";
import { CHURN_SERVICES } from "../../../../supabase/functions/admin-analytics/churn.ts";
import { NEUTRAL_COLOR, SERIES_COLORS } from "./chartStyle";
import { MetricTile, StaticLegend, TooltipBox } from "./parts";

const ALL = "all";
const MONTHS = Array.from({ length: COHORT_MONTHS + 1 }, (_, i) => i);

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString("en-IE", { timeZone: "Europe/Dublin", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
}

const cellAt = (cells: CohortCell[], month: number) => cells.find((c) => c.month === month);

/** "48%" with the counts in a tooltip. */
function rateTitle(cell: CohortCell): string {
  return `${cell.retained} of ${cell.eligible} clients${cell.partial ? " so far (month not finished)" : ""}`;
}

/** A heat-map cell: darker for more clients back. */
function HeatCell({ cell }: { cell: CohortCell | undefined }) {
  if (!cell || cell.rate === null) return <TableCell className="p-1" />;
  // White text only on the darkest cells, where it has enough contrast.
  const strong = cell.rate >= 0.8;
  return (
    <TableCell className="p-1">
      <div
        title={rateTitle(cell)}
        className={cn(
          "rounded px-1.5 py-1 text-center text-xs tabular-nums",
          strong ? "text-primary-foreground" : "text-foreground",
          cell.partial && "italic"
        )}
        style={{ backgroundColor: `hsl(var(--primary) / ${(0.08 + cell.rate * 0.82).toFixed(2)})` }}
      >
        {formatRate(cell.rate)}
        {cell.partial && "*"}
      </div>
    </TableCell>
  );
}

type CurveRow = { month: string; did: number | null; didNot: number | null; all: number | null; cells: Record<string, CohortCell | undefined> };

function CurveTooltip({ active, payload, labels }: { active?: boolean; payload?: { payload: CurveRow }[]; labels: Record<string, string> }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <TooltipBox title={row.month === "0" ? "Starting month" : `Month ${row.month}`}>
      {Object.entries(row.cells)
        .filter(([, cell]) => cell)
        .map(([key, cell]) => (
          <div key={key} className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{labels[key]}</span>
            <span className="tabular-nums">
              {formatRate(cell!.rate)} ({cell!.retained} of {cell!.eligible})
            </span>
          </div>
        ))}
    </TooltipBox>
  );
}

/** The Churn section's Cohorts page: acquisition cohorts and behavioural comparisons. */
export function CohortsBoard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useMemo(() => readCohortSettings(searchParams), [searchParams]);
  const query = useAdminCohorts(cohortsQuery(settings));
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isCohortsResponse(query.data);
  const data = outdated ? undefined : query.data;
  const [behaviour, setBehaviour] = useState<Behaviour>("second_soon");

  const update = (patch: { count?: number; filters?: Partial<CohortParams["filters"]> }) => {
    const next = { ...settings, ...patch, filters: { ...settings.filters, ...patch.filters } };
    const search = new URLSearchParams(searchParams);
    ["count", "service", "calendar"].forEach((key) => search.delete(key));
    cohortSettingsToSearch(next).forEach((value, key) => search.set(key, value));
    setSearchParams(search, { replace: true });
  };

  const comparison = data?.behaviours.find((b) => b.behaviour === behaviour);
  const labels = BEHAVIOUR_LABELS[behaviour];
  const curveRows = useMemo<CurveRow[]>(() => {
    if (!data || !comparison) return [];
    return MONTHS.filter((m) => m > 0 && cellAt(data.average, m)).map((m) => {
      const did = cellAt(comparison.did.curve, m);
      const didNot = cellAt(comparison.didNot.curve, m);
      const all = cellAt(data.average, m);
      const pct = (c: CohortCell | undefined) => (c?.rate == null ? null : Math.round(c.rate * 1000) / 10);
      return { month: String(m), did: pct(did), didNot: pct(didNot), all: pct(all), cells: { did, didNot, all } };
    });
  }, [data, comparison]);

  const lineLabels = { did: labels.did, didNot: labels.didNot, all: "All clients" };
  const chartConfig: ChartConfig = {
    did: { label: labels.did, color: SERIES_COLORS[0] },
    didNot: { label: labels.didNot, color: SERIES_COLORS[1] },
    all: { label: "All clients", color: NEUTRAL_COLOR },
  };
  const avg = (month: number) => (data ? cellAt(data.average, month) : undefined);
  const therapists = [...(data?.therapists ?? [])];
  if (settings.filters.calendarId !== null && !therapists.some((t) => t.id === settings.filters.calendarId)) {
    therapists.push({ id: settings.filters.calendarId, name: `Calendar ${settings.filters.calendarId}` });
  }

  return (
    <Card className="border-border/50">
      <CardHeader className="flex flex-col gap-3 pb-2 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-primary" aria-hidden />
            Cohorts
          </CardTitle>
          <CardDescription>
            Clients grouped by the month of their first paid therapy session, and the share who had a session in each
            month after. Individual, couples and youth; assessments are left out.
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="cohort-count" className="text-xs">
              Cohorts
            </Label>
            <Select value={String(settings.count)} onValueChange={(v) => update({ count: Number(v) })}>
              <SelectTrigger id="cohort-count" className="h-9 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COHORT_COUNTS.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    Last {n} months
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="cohort-service" className="text-xs">
              First service
            </Label>
            <Select
              value={settings.filters.service ?? ALL}
              onValueChange={(v) => update({ filters: { service: v === ALL ? null : (v as (typeof CHURN_SERVICES)[number]) } })}
            >
              <SelectTrigger id="cohort-service" className="h-9 w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All services</SelectItem>
                {CHURN_SERVICES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {SERVICE_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="cohort-therapist" className="text-xs">
              First therapist
            </Label>
            <Select
              value={settings.filters.calendarId === null ? ALL : String(settings.filters.calendarId)}
              onValueChange={(v) => update({ filters: { calendarId: v === ALL ? null : Number(v) } })}
              disabled={!data && settings.filters.calendarId === null}
            >
              <SelectTrigger id="cohort-therapist" className="h-9 w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All therapists</SelectItem>
                {therapists.map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
          {data && <span>Data last updated: {formatUpdated(data.data.lastRefreshedAt)}</span>}
          {isFetching && !isPending && (
            <span className="flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Updating…
            </span>
          )}
        </div>

        {outdated ? (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertTitle>The Cohorts page isn't switched on yet</AlertTitle>
            <AlertDescription>It will show figures once the latest admin-analytics function is deployed.</AlertDescription>
          </Alert>
        ) : isPending ? (
          <div className="space-y-4" aria-label="Loading cohorts">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-24 w-full" />
              ))}
            </div>
            <Skeleton className="h-72 w-full" />
          </div>
        ) : error && !data ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Couldn't load the cohorts</AlertTitle>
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
          <>
            {!data.data.historyComplete && (
              <Alert>
                <Info className="h-4 w-4" />
                <AlertTitle>Still copying older appointments from Acuity</AlertTitle>
                <AlertDescription>Until the rest arrives, some returning clients look new.</AlertDescription>
              </Alert>
            )}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricTile label="Clients in these cohorts" value={String(data.clients)} detail={`First paid session in the last ${settings.count} months`} />
              {[1, 3, 6].map((m) => {
                const cell = avg(m);
                return (
                  <MetricTile
                    key={m}
                    label={`Back in month ${m}`}
                    value={formatRate(cell?.rate ?? null)}
                    detail={cell ? `${cell.retained} of ${cell.eligible} clients${cell.partial ? ", month not finished" : ""}` : "No cohort is that old yet"}
                  />
                );
              })}
            </div>

            <section aria-labelledby="cohort-grid-title" className="space-y-3">
              <h4 id="cohort-grid-title" className="text-sm font-medium">
                Retention by starting month
              </h4>
              <div className="overflow-x-auto rounded-md border border-border/50">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col" className="whitespace-nowrap">Started</TableHead>
                      <TableHead scope="col">Clients</TableHead>
                      {MONTHS.map((m) => (
                        <TableHead key={m} scope="col" className="whitespace-nowrap px-1 text-center text-xs">
                          {m === 0 ? "Start" : `M${m}`}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow className="bg-muted/40 font-medium">
                      <TableCell className="whitespace-nowrap">All cohorts</TableCell>
                      <TableCell className="tabular-nums">{data.clients}</TableCell>
                      {MONTHS.map((m) => (
                        <HeatCell key={m} cell={cellAt(data.average, m)} />
                      ))}
                    </TableRow>
                    {data.rows.map((row) => (
                      <TableRow key={row.start}>
                        <TableCell className="whitespace-nowrap">{formatCohortMonth(row.start)}</TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {row.clients}
                          {row.smallSample && row.clients > 0 && (
                            <span className="ml-1 text-xs text-muted-foreground" title={`Fewer than ${SMALL_COHORT} clients`}>
                              small
                            </span>
                          )}
                        </TableCell>
                        {MONTHS.map((m) => (
                          <HeatCell key={m} cell={row.clients ? cellAt(row.cells, m) : undefined} />
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                Read across a row to follow one month's new clients; read down a column to compare months at the same age.
                "M3" is the third calendar month after they started. A client counts in a month if they had a paid session
                in it, so someone who skips a month and comes back counts again. * = the month isn't over yet, so it can
                still go up; the "All cohorts" row and the comparison below use finished months only. Hover a cell for the
                counts. Clients without an email are left out.
              </p>
            </section>

            <section aria-labelledby="cohort-behaviour-title" className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h4 id="cohort-behaviour-title" className="text-sm font-medium">
                    What goes with coming back
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    The same clients, split by something they did. A gap shows what goes with staying, not what causes it.
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cohort-behaviour" className="text-xs">
                    Compare
                  </Label>
                  <Select value={behaviour} onValueChange={(v) => setBehaviour(v as Behaviour)}>
                    <SelectTrigger id="cohort-behaviour" className="h-9 w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BEHAVIOURS.map((b) => (
                        <SelectItem key={b} value={b}>
                          {BEHAVIOUR_LABELS[b].title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {comparison && (
                <>
                  <StaticLegend
                    items={[
                      { label: `${labels.did} (${comparison.did.clients})`, color: SERIES_COLORS[0] },
                      { label: `${labels.didNot} (${comparison.didNot.clients})`, color: SERIES_COLORS[1] },
                      { label: "All clients", color: NEUTRAL_COLOR },
                    ]}
                  />
                  {curveRows.length ? (
                    <ChartContainer
                      config={chartConfig}
                      className="aspect-auto h-64 w-full"
                      role="img"
                      aria-label={`Line chart of the share of clients back each month: ${labels.did} against ${labels.didNot}. The same numbers are in the table below.`}
                    >
                      <LineChart data={curveRows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
                        <CartesianGrid vertical={false} />
                        <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={(m) => `M${m}`} />
                        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} tickLine={false} axisLine={false} width={52} />
                        <ChartTooltip content={<CurveTooltip labels={lineLabels} />} />
                        <Line dataKey="all" stroke="var(--color-all)" strokeWidth={2} strokeDasharray="4 4" dot={false} isAnimationActive={false} connectNulls />
                        <Line dataKey="didNot" stroke="var(--color-didNot)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} connectNulls />
                        <Line dataKey="did" stroke="var(--color-did)" strokeWidth={3} dot={{ r: 3 }} isAnimationActive={false} connectNulls />
                      </LineChart>
                    </ChartContainer>
                  ) : (
                    <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
                      No cohort is a month old yet.
                    </p>
                  )}
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">Group</TableHead>
                          <TableHead scope="col">Clients</TableHead>
                          {[1, 2, 3, 6, 12].map((m) => (
                            <TableHead key={m} scope="col">
                              Month {m}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[
                          { name: labels.did, group: comparison.did },
                          { name: labels.didNot, group: comparison.didNot },
                        ].map(({ name, group }) => (
                          <TableRow key={name}>
                            <TableCell>{name}</TableCell>
                            <TableCell className="tabular-nums">{group.clients}</TableCell>
                            {[1, 2, 3, 6, 12].map((m) => {
                              const cell = cellAt(group.curve, m);
                              return (
                                <TableCell key={m} className="whitespace-nowrap tabular-nums" title={cell ? rateTitle(cell) : undefined}>
                                  {cell ? `${formatRate(cell.rate)}${cell.partial ? "*" : ""}` : "–"}
                                </TableCell>
                              );
                            })}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {labels.note}
                    {comparison.unknown > 0 && ` ${comparison.unknown} clients can't be told yet and are left out.`}
                    {(comparison.did.clients < SMALL_COHORT || comparison.didNot.clients < SMALL_COHORT) &&
                      ` One group has fewer than ${SMALL_COHORT} clients, so treat its rates with care.`}
                  </p>
                </>
              )}
            </section>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
