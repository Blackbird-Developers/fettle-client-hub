import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { AlertCircle, Info, Loader2, RefreshCw, UserMinus } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAdminChurn } from "@/hooks/useAdmin";
import {
  type BoardComparison,
  comparisonLabel,
  describePeriod,
  formatFullDay,
  formatPeriod,
  formatPoints,
  formatRange,
  formatRate,
  pointsChange,
} from "@/lib/adminAnalytics";
import {
  type ChurnListFilter,
  REASON_LABELS,
  SERVICE_LABELS,
  churnQuery,
  isChurnResponse,
} from "@/lib/adminChurn";
import {
  type ChurnCounts,
  type ChurnPoint,
  CHURN_DAYS,
  CHURN_SERVICES,
  SMALL_SAMPLE,
} from "../../../../supabase/functions/admin-analytics/churn.ts";
import type { DateRange } from "../../../../supabase/functions/admin-analytics/logic.ts";
import { SERIES_COLORS, toneOf } from "./chartStyle";
import { type ChurnListRequest, ChurnListDialog } from "./ChurnListDialog";
import { MetricTile, ToggleLegend, TooltipBox } from "./parts";

const LINES = [
  { key: "all", label: "All clients", color: SERIES_COLORS[0] },
  ...CHURN_SERVICES.map((s, i) => ({ key: s, label: SERVICE_LABELS[s], color: SERIES_COLORS[i + 1] })),
];
const chartConfig: ChartConfig = Object.fromEntries(LINES.map((l) => [l.key, { label: l.label, color: l.color }]));

const pct = (rate: number | null) => (rate === null ? null : Math.round(rate * 1000) / 10);

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString("en-IE", {
    timeZone: "Europe/Dublin",
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  });
}

/** "25% (3 of 12)", or "–" with nothing decided. */
function rateCell(counts: ChurnCounts): string {
  return counts.rate === null ? "–" : `${formatRate(counts.rate)} (${counts.churned} of ${counts.churned + counts.kept})`;
}

type ChartRow = { label: string; point: ChurnPoint } & Record<string, number | null | string | ChurnPoint>;

function ChurnTooltip({ active, payload, hidden }: { active?: boolean; payload?: { payload: ChartRow }[]; hidden: Set<string> }) {
  if (!active || !payload?.length) return null;
  const { point } = payload[0].payload;
  const rows = [{ key: "all", label: "All clients", counts: point.counts }, ...CHURN_SERVICES.map((s) => ({ key: s, label: SERVICE_LABELS[s], counts: point.byService[s] }))];
  return (
    <TooltipBox title={describePeriod(point.key, "month")}>
      {rows
        .filter((r) => !hidden.has(r.key))
        .map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{r.label}</span>
            <span className="tabular-nums">{rateCell(r.counts)}</span>
          </div>
        ))}
      {!point.final && <p className="text-muted-foreground">Still maturing: final figure on {formatFullDay(point.finalOn)}</p>}
    </TooltipBox>
  );
}

/** A dot: solid once the month is final, hollow while it's still maturing. */
function MonthDot(props: { cx?: number; cy?: number; stroke?: string; payload?: ChartRow; value?: number | null }) {
  const { cx, cy, stroke, payload, value } = props;
  if (cx === undefined || cy === undefined || value === null || value === undefined) return null;
  return <circle cx={cx} cy={cy} r={4} stroke={stroke} strokeWidth={2} fill={payload?.point.final ? stroke : "hsl(var(--card))"} />;
}

/** The Overview's Churn tab: paid therapy clients who went 30 days with nothing booked. */
export function ChurnBoard({ range, compare }: { range: DateRange; compare: BoardComparison }) {
  const query = useAdminChurn(churnQuery(range, compare));
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isChurnResponse(query.data);
  const data = outdated ? undefined : query.data;
  const compareLabel = comparisonLabel(compare);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [list, setList] = useState<ChurnListRequest | null>(null);
  const open = (filter: ChurnListFilter) => setList({ range, filter });

  const rows = useMemo<ChartRow[]>(
    () =>
      (data?.series ?? []).map((point) => ({
        label: formatPeriod(point.key, "month"),
        point,
        all: pct(point.counts.rate),
        ...Object.fromEntries(CHURN_SERVICES.map((s) => [s, pct(point.byService[s].rate)])),
      })),
    [data?.series]
  );

  return (
    <Card className="border-border/50">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <UserMinus className="h-4 w-4 text-primary" aria-hidden />
          Churn
        </CardTitle>
        <CardDescription>
          Clients who had a paid therapy session and then went {CHURN_DAYS} days with nothing booked. Individual, couples
          and youth sessions; assessments are left out.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
          {data && <span>Data last updated: {formatUpdated(data.data.lastRefreshedAt)}</span>}
          {data?.compare && <span>Compared with {formatRange(data.params.compareRange)}</span>}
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
            <AlertTitle>The Churn tab isn't switched on yet</AlertTitle>
            <AlertDescription>It will show figures once the latest admin-analytics function is deployed.</AlertDescription>
          </Alert>
        ) : isPending ? (
          <div className="space-y-4" aria-label="Loading churn">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-24 w-full" />
              ))}
            </div>
            <Skeleton className="h-64 w-full" />
          </div>
        ) : error && !data ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Couldn't load churn</AlertTitle>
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
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>Couldn't load the new settings, so these are the previous numbers. {error.message}</AlertDescription>
              </Alert>
            )}
            {!data.data.historyComplete && (
              <Alert>
                <Info className="h-4 w-4" />
                <AlertTitle>Still copying older appointments from Acuity</AlertTitle>
                <AlertDescription>Until the rest arrives, some session numbers are too low.</AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricTile
                label="Churn rate, whole period"
                value={formatRate(data.totals.rate)}
                change={(() => {
                  const change = pointsChange(data.totals.rate, data.compare?.rate ?? null);
                  return change === null ? null : `${formatPoints(change)} vs ${compareLabel}`;
                })()}
                // Lower churn is good, so a fall is shown as good news.
                tone={toneOf(-(pointsChange(data.totals.rate, data.compare?.rate ?? null) ?? 0) || null)}
                detail={`${data.totals.churned} of ${data.totals.churned + data.totals.kept} clients seen in the period have since left`}
              />
              <MetricTile
                label="Clients lost"
                value={String(data.totals.churned)}
                detail={`${data.totals.switched} moved to another therapist instead`}
                onClick={() => open({ kind: "all" })}
                actionLabel="Show the clients who churned"
              />
              <MetricTile
                label="Left after their first session"
                value={formatRate(data.totals.byStage.first.rate)}
                detail={`${data.totals.byStage.first.churned} of ${data.totals.byStage.first.churned + data.totals.byStage.first.kept} first-session clients`}
                onClick={() => open({ kind: "stage", stage: "first" })}
                actionLabel="Show them"
              />
              <MetricTile
                label="Left after 2+ sessions"
                value={formatRate(data.totals.byStage.later.rate)}
                detail={`${data.totals.byStage.later.churned} of ${data.totals.byStage.later.churned + data.totals.byStage.later.kept} ongoing clients`}
                onClick={() => open({ kind: "stage", stage: "later" })}
                actionLabel="Show them"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {data.totals.active} clients had a paid session in this period. {data.totals.open} still have days left in
              their {CHURN_DAYS} and aren't counted yet
              {data.totals.paused > 0 && (
                <>
                  ;{" "}
                  <button type="button" className="underline underline-offset-2" onClick={() => open({ kind: "paused" })}>
                    {data.totals.paused} said they'd continue later
                  </button>{" "}
                  and aren't counted until their follow-up date passes
                </>
              )}
              . Figures for this period are final on {formatFullDay(data.totals.finalOn)}.
              {data.totals.unverified > 0 && ` ${data.totals.unverified} clients without an email are left out.`}
            </p>

            <section aria-labelledby="churn-trend-title" className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <h4 id="churn-trend-title" className="text-sm font-medium">
                  Churn rate by month
                </h4>
                <ToggleLegend
                  items={LINES}
                  hidden={hidden}
                  onToggle={(key) =>
                    setHidden((prev) => {
                      const next = new Set(prev);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })
                  }
                />
              </div>
              <ChartContainer
                config={chartConfig}
                className="aspect-auto h-64 w-full"
                role="img"
                aria-label="Line chart of the monthly churn rate, overall and by service. The same numbers are in the table below."
              >
                <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
                  <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} tickLine={false} axisLine={false} width={52} />
                  <ChartTooltip content={<ChurnTooltip hidden={hidden} />} />
                  {LINES.filter((l) => !hidden.has(l.key)).map((l) => (
                    <Line
                      key={l.key}
                      dataKey={l.key}
                      stroke={`var(--color-${l.key})`}
                      strokeWidth={l.key === "all" ? 3 : 2}
                      dot={<MonthDot />}
                      activeDot={{ r: 5 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ChartContainer>
              <p className="text-xs text-muted-foreground">
                Each month counts the clients whose last paid session that month was followed by {CHURN_DAYS} days with
                nothing booked. A client only counts once their {CHURN_DAYS} days are up, whether they stayed or left, so
                hollow points (still maturing) are based on the clients decided so far. The whole-period rate above is higher than most months, because a client who stayed one month and
                left a later one counts as lost for the period.
              </p>
              <div className="overflow-x-auto rounded-md border border-border/50">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Month</TableHead>
                      <TableHead scope="col">Clients</TableHead>
                      <TableHead scope="col">All clients</TableHead>
                      {CHURN_SERVICES.map((s) => (
                        <TableHead key={s} scope="col">
                          {SERVICE_LABELS[s]}
                        </TableHead>
                      ))}
                      <TableHead scope="col">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...data.series].reverse().map((p) => (
                      <TableRow key={p.key}>
                        <TableCell className="whitespace-nowrap">{describePeriod(p.key, "month")}</TableCell>
                        <TableCell className="tabular-nums">{p.counts.active}</TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {rateCell(p.counts)}
                          {!p.final && p.counts.rate !== null && <span className="text-xs text-muted-foreground"> so far</span>}
                        </TableCell>
                        {CHURN_SERVICES.map((s) => (
                          <TableCell key={s} className="whitespace-nowrap tabular-nums">
                            {rateCell(p.byService[s])}
                          </TableCell>
                        ))}
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {p.final ? "Final" : `Maturing, final ${formatFullDay(p.finalOn)}`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>

            <section aria-labelledby="churn-service-title" className="space-y-3">
              <h4 id="churn-service-title" className="text-sm font-medium">
                By service
              </h4>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Service</TableHead>
                      <TableHead scope="col">Clients</TableHead>
                      <TableHead scope="col">Lost</TableHead>
                      <TableHead scope="col">Churn rate</TableHead>
                      {data.compare && <TableHead scope="col">Change</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.totals.byService.map(({ service, counts }) => {
                      const before = data.compare?.byService.find((x) => x.service === service)?.counts.rate ?? null;
                      const change = pointsChange(counts.rate, before);
                      return (
                        <TableRow key={service}>
                          <TableCell>{SERVICE_LABELS[service]}</TableCell>
                          <TableCell className="tabular-nums">{counts.active}</TableCell>
                          <TableCell className="tabular-nums">
                            {counts.churned > 0 ? (
                              <Button variant="link" className="h-auto p-0" onClick={() => open({ kind: "service", service })}>
                                {counts.churned}
                              </Button>
                            ) : (
                              0
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">{rateCell(counts)}</TableCell>
                          {data.compare && (
                            <TableCell className="whitespace-nowrap tabular-nums">{change === null ? "–" : formatPoints(change)}</TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </section>

            <section aria-labelledby="churn-therapist-title" className="space-y-3">
              <h4 id="churn-therapist-title" className="text-sm font-medium">
                By therapist
              </h4>
              <div className="max-h-[28rem] overflow-auto rounded-md border border-border/50">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Therapist</TableHead>
                      <TableHead scope="col">Clients</TableHead>
                      <TableHead scope="col">Left Fettle</TableHead>
                      <TableHead scope="col">Moved to another therapist</TableHead>
                      <TableHead scope="col">Churn rate</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.byTherapist.map((t) => (
                      <TableRow key={`${t.calendarId}-${t.therapist}`}>
                        <TableCell>{t.therapist}</TableCell>
                        <TableCell className="tabular-nums">{t.counts.active}</TableCell>
                        <TableCell className="tabular-nums">
                          {t.counts.churned > 0 ? (
                            <Button
                              variant="link"
                              className="h-auto p-0"
                              onClick={() => open({ kind: "therapist", calendarId: t.calendarId, therapist: t.therapist })}
                            >
                              {t.counts.churned}
                            </Button>
                          ) : (
                            0
                          )}
                        </TableCell>
                        <TableCell className="tabular-nums">{t.counts.switched}</TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {rateCell(t.counts)}
                          {t.smallSample && <span className="ml-2 text-xs text-muted-foreground">small sample</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                Clients count against the therapist of their last paid session in the period. "Left Fettle" is churn;
                clients who moved to another Fettle therapist within {CHURN_DAYS} days are shown separately and aren't
                churn. Rates based on fewer than {SMALL_SAMPLE} clients are marked as a small sample.
              </p>
            </section>

            <section aria-labelledby="churn-reason-title" className="space-y-3">
              <h4 id="churn-reason-title" className="text-sm font-medium">
                Why clients left
              </h4>
              {!data.data.reasonsAvailable ? (
                <p className="text-sm text-muted-foreground">Reasons appear once the contact-outcomes database update is deployed.</p>
              ) : data.totals.byReason.length === 0 ? (
                <p className="text-sm text-muted-foreground">No clients churned in this period.</p>
              ) : (
                <ul className="space-y-2">
                  {data.totals.byReason.map(({ reason, clients }) => (
                    <li key={reason} className="flex items-center justify-between gap-4 text-sm">
                      <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => open({ kind: "reason", reason })}>
                        {REASON_LABELS[reason]}
                      </button>
                      <span className="tabular-nums">{clients}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">
                From the latest outcome staff recorded after the client's last session (Not continuing, Continue later, No
                answer). A client with two reasons counts under both.
              </p>
            </section>
          </>
        ) : null}
      </CardContent>
      <ChurnListDialog request={list} onClose={() => setList(null)} />
    </Card>
  );
}
