import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { AlertCircle, ArrowLeft, Info, Loader2, RefreshCw, Stethoscope } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MetricTile, StaticLegend, TooltipBox } from "@/components/admin/analytics/parts";
import { NEUTRAL_COLOR, SERIES_COLORS } from "@/components/admin/analytics/chartStyle";
import { useAdminTherapistStats } from "@/hooks/useAdmin";
import { formatRange, formatRate, todayInDublin } from "@/lib/adminAnalytics";
import { formatCohortMonth } from "@/lib/adminCohorts";
import { bucketLabel, formatSessions } from "@/lib/adminLtv";
import { formatMoney } from "@/lib/adminMarketing";
import {
  type TherapistStatsResponse,
  type TherapistStatsSettings,
  THERAPIST_PERIODS,
  isTherapistStatsResponse,
  periodRange,
  pointsAgainst,
  readTherapistStatsSettings,
  therapistStatsQuery,
  therapistStatsToSearch,
} from "@/lib/adminTherapistStats";
import type { TherapistFigures } from "../../../supabase/functions/admin-analytics/therapistStats.ts";
import { SMALL_SAMPLE } from "../../../supabase/functions/admin-analytics/churn.ts";

const ALL = "all";

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString("en-IE", { timeZone: "Europe/Dublin", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
}

/** Admin › Therapists: every therapist's retention and sessions per client, or one therapist's page. */
export function TherapistStats() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayInDublin();
  const settings = useMemo(() => readTherapistStatsSettings(searchParams), [searchParams]);
  const query = useAdminTherapistStats(therapistStatsQuery(settings, today));
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isTherapistStatsResponse(query.data);
  const data = outdated ? undefined : query.data;

  const update = (patch: Partial<TherapistStatsSettings>) => {
    const search = new URLSearchParams(searchParams);
    ["months", "therapist"].forEach((k) => search.delete(k));
    therapistStatsToSearch({ ...settings, ...patch }).forEach((v, k) => search.set(k, v));
    setSearchParams(search);
  };

  const options = (data?.therapists ?? [])
    .map((t) => ({ calendarId: t.calendarId, therapist: t.therapist }))
    .sort((a, b) => a.therapist.localeCompare(b.therapist));
  if (settings.calendarId !== null && !options.some((t) => t.calendarId === settings.calendarId)) {
    options.push({ calendarId: settings.calendarId, therapist: `Calendar ${settings.calendarId}` });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-foreground">{formatRange(periodRange(settings.months, today))}</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="therapist-pick" className="text-xs">
              Therapist
            </Label>
            <Select
              value={settings.calendarId === null ? ALL : String(settings.calendarId)}
              onValueChange={(v) => update({ calendarId: v === ALL ? null : Number(v) })}
              disabled={!data && settings.calendarId === null}
            >
              <SelectTrigger id="therapist-pick" className="h-9 w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All therapists</SelectItem>
                {options.map((t) => (
                  <SelectItem key={t.calendarId} value={String(t.calendarId)}>
                    {t.therapist}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="therapist-period" className="text-xs">
              Dates
            </Label>
            <Select value={String(settings.months)} onValueChange={(v) => update({ months: Number(v) as TherapistStatsSettings["months"] })}>
              <SelectTrigger id="therapist-period" className="h-9 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {THERAPIST_PERIODS.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    Last {n} months
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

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
          <AlertTitle>The Therapists page isn't switched on yet</AlertTitle>
          <AlertDescription>It will show figures once the latest admin-analytics function is deployed.</AlertDescription>
        </Alert>
      ) : isPending ? (
        <div className="space-y-4" role="status" aria-label="Loading therapist figures">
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
          <AlertTitle>Couldn't load the therapist figures</AlertTitle>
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
        settings.calendarId === null ? (
          <TherapistsTable data={data} onPick={(id) => update({ calendarId: id })} />
        ) : (
          <TherapistPage data={data} calendarId={settings.calendarId} onBack={() => update({ calendarId: null })} />
        )
      ) : null}
    </div>
  );
}

function Definitions({ data }: { data: TherapistStatsResponse }) {
  return (
    <p className="text-xs text-muted-foreground">
      Paid therapy sessions only (individual, couples and youth). Each client counts once for each therapist they saw.
      Retention is counted month by month, as on the Churn page: each client the therapist saw in a month, from their
      last session with them that month (so a client seen in three months counts three times).
      <strong className="font-medium text-foreground"> Retained</strong>: came back to the same therapist within{" "}
      {data.churnDays} days.
      <strong className="font-medium text-foreground"> Moved</strong>: came back to Fettle with another therapist.
      <strong className="font-medium text-foreground"> Churned</strong>: nothing booked within {data.churnDays} days.
      Clients whose {data.churnDays} days aren't up yet, or who said they'd continue later, are left out until they are.
      <strong className="font-medium text-foreground"> Sessions per client</strong>: clients who first saw the therapist
      in the dates and have since finished with them, and how many sessions they had with them in all. Therapist pay is
      at the standard rates or the therapist's own rate. Figures can still change until {data.finalOn}. Clients without
      an email are left out.
    </p>
  );
}

const pct = (r: number | null) => formatRate(r);

/** Every therapist side by side, with the Fettle average on top. */
export function TherapistsTable({ data, onPick }: { data: TherapistStatsResponse; onPick: (id: number) => void }) {
  const f = data.fettle;
  const row = (name: string, x: TherapistFigures) => (
    <>
      <TableCell className="text-right tabular-nums">{x.clients}</TableCell>
      <TableCell className="text-right tabular-nums">{x.sessions}</TableCell>
      <TableCell className="text-right tabular-nums">
        {pct(x.retentionRate)}
        {x.smallSample && x.retained + x.moved + x.churned > 0 && (
          <span className="ml-1 text-xs text-muted-foreground" title={`Fewer than ${SMALL_SAMPLE} clients decided`}>
            small
          </span>
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">{pct(x.churnRate)}</TableCell>
      <TableCell className="text-right tabular-nums">{pct(x.movedRate)}</TableCell>
      <TableCell className="text-right tabular-nums">{pct(x.secondSessionRate)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatSessions(x.sessionsPerClient)}</TableCell>
      <TableCell className="text-right tabular-nums" aria-label={`${x.ongoing} of ${name}'s new clients still seeing them`}>
        {x.ongoing}
      </TableCell>
    </>
  );
  return (
    <Card className="border-border/50">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Stethoscope className="h-4 w-4 text-primary" aria-hidden />
          All therapists
        </CardTitle>
        <CardDescription>Pick a therapist for their own page, with month by month figures against the Fettle average.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.therapists.length === 0 ? (
          <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">No therapy sessions in these dates.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border/50">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Therapist</TableHead>
                  <TableHead scope="col" className="text-right">Clients seen</TableHead>
                  <TableHead scope="col" className="text-right">Sessions</TableHead>
                  <TableHead scope="col" className="text-right">Retained</TableHead>
                  <TableHead scope="col" className="text-right">Churned</TableHead>
                  <TableHead scope="col" className="text-right">Moved therapist</TableHead>
                  <TableHead scope="col" className="text-right">Came back after session 1</TableHead>
                  <TableHead scope="col" className="text-right">Sessions per client</TableHead>
                  <TableHead scope="col" className="text-right">Still seeing</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow className="bg-muted/40 font-medium">
                  <TableCell className="whitespace-nowrap">Fettle average</TableCell>
                  {row("Fettle", f)}
                </TableRow>
                {data.therapists.map((t) => (
                  <TableRow key={t.calendarId}>
                    <TableCell className="whitespace-nowrap">
                      <button
                        type="button"
                        className="text-left font-medium text-primary underline-offset-2 hover:underline focus-visible:underline"
                        onClick={() => onPick(t.calendarId)}
                      >
                        {t.therapist}
                      </button>
                    </TableCell>
                    {row(t.therapist, t.figures)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Definitions data={data} />
      </CardContent>
    </Card>
  );
}

type MonthRow = { month: string; therapist: number | null; fettle: number | null; decided: number; final: boolean };

function MonthTooltip({ active, payload, name }: { active?: boolean; payload?: { payload: MonthRow }[]; name: string }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <TooltipBox title={`${formatCohortMonth(r.month)}${r.final ? "" : " (not final)"}`}>
      <div className="flex justify-between gap-4">
        <span className="text-muted-foreground">{name}</span>
        <span className="tabular-nums">{r.therapist === null ? "–" : `${r.therapist}%`} ({r.decided} clients)</span>
      </div>
      <div className="flex justify-between gap-4">
        <span className="text-muted-foreground">Fettle average</span>
        <span className="tabular-nums">{r.fettle === null ? "–" : `${r.fettle}%`}</span>
      </div>
    </TooltipBox>
  );
}

/** One therapist's page. */
export function TherapistPage({ data, calendarId, onBack }: { data: TherapistStatsResponse; calendarId: number; onBack: () => void }) {
  const t = data.therapists.find((x) => x.calendarId === calendarId);
  const f = data.fettle;
  const name = t?.therapist ?? "This therapist";
  const toPct = (r: number | null) => (r === null ? null : Math.round(r * 1000) / 10);
  const rows: MonthRow[] = data.series.map((m) => ({
    month: m.key,
    // Months whose windows are still open would read low, so the chart leaves them out.
    therapist: m.final ? toPct(m.figures.retentionRate) : null,
    fettle: m.final ? toPct(m.fettle.retentionRate) : null,
    decided: m.figures.retained + m.figures.moved + m.figures.churned,
    final: m.final,
  }));
  const chartConfig: ChartConfig = {
    therapist: { label: name, color: SERIES_COLORS[0] },
    fettle: { label: "Fettle average", color: NEUTRAL_COLOR },
  };

  return (
    <Card className="border-border/50">
      <CardHeader className="gap-2 pb-2">
        <Button variant="ghost" size="sm" className="-ml-2 w-fit text-xs" onClick={onBack}>
          <ArrowLeft className="mr-1 h-3 w-3" aria-hidden /> All therapists
        </Button>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Stethoscope className="h-4 w-4 text-primary" aria-hidden />
          {name}
        </CardTitle>
        <CardDescription>Retention, churn and sessions per client, against the Fettle average for the same dates.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!t ? (
          <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            No therapy sessions with this therapist in these dates.
          </p>
        ) : (
          <>
            {t.figures.smallSample && (
              <Alert>
                <Info className="h-4 w-4" />
                <AlertDescription>
                  Fewer than {SMALL_SAMPLE} of {name}'s clients have a known outcome in these dates, so treat the rates with
                  care. Longer dates give a steadier figure.
                </AlertDescription>
              </Alert>
            )}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricTile
                label="Retention rate"
                value={pct(t.figures.retentionRate)}
                detail={
                  <>
                    {t.figures.retained} of {t.figures.retained + t.figures.moved + t.figures.churned} client-months came back to them.{" "}
                    {pointsAgainst(t.figures.retentionRate, f.retentionRate)} ({pct(f.retentionRate)}).
                  </>
                }
              />
              <MetricTile
                label="Churn rate"
                value={pct(t.figures.churnRate)}
                detail={
                  <>
                    {t.figures.churned} left Fettle; {t.figures.moved} moved to another therapist ({pct(t.figures.movedRate)}). Fettle:{" "}
                    {pct(f.churnRate)} churned, {pct(f.movedRate)} moved.
                  </>
                }
              />
              <MetricTile
                label="Average sessions per client"
                value={formatSessions(t.figures.sessionsPerClient)}
                detail={`${t.figures.finished} finished clients; ${t.figures.ongoing} still seeing them. Fettle: ${formatSessions(f.sessionsPerClient)}.`}
              />
              <MetricTile
                label="Came back after session 1"
                value={pct(t.figures.secondSessionRate)}
                detail={`${t.figures.newClients} new clients. ${pointsAgainst(t.figures.secondSessionRate, f.secondSessionRate) ?? ""} (${pct(f.secondSessionRate)}).`}
              />
              <MetricTile label="Clients seen" value={String(t.figures.clients)} detail={`${t.figures.newClients} new to them`} />
              <MetricTile label="Sessions held" value={String(t.figures.sessions)} detail={`${formatSessions(t.figures.clients ? t.figures.sessions / t.figures.clients : null)} per client seen in these dates`} />
              <MetricTile
                label="Therapist pay"
                value={formatMoney(t.figures.therapistPay)}
                detail={`${formatMoney(t.figures.sessions ? t.figures.therapistPay / t.figures.sessions : null)} per session on average`}
              />
              <MetricTile
                label="Share of Fettle's sessions"
                value={formatRate(f.sessions ? t.figures.sessions / f.sessions : null)}
                detail={`${t.figures.sessions} of ${f.sessions}`}
              />
            </div>

            <section aria-labelledby="therapist-months-title" className="space-y-3">
              <div>
                <h4 id="therapist-months-title" className="text-sm font-medium">
                  Retention by month
                </h4>
                <p className="text-xs text-muted-foreground">
                  The chart shows finished months only; the last month's clients still have {data.churnDays} days to come back.
                </p>
              </div>
              <StaticLegend
                items={[
                  { label: name, color: SERIES_COLORS[0] },
                  { label: "Fettle average", color: NEUTRAL_COLOR },
                ]}
              />
              <ChartContainer
                config={chartConfig}
                className="aspect-auto h-60 w-full"
                role="img"
                aria-label={`Line chart of ${name}'s retention rate by month against the Fettle average. The same numbers are in the table below.`}
              >
                <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={(m) => formatCohortMonth(m).split(" ")[0]} />
                  <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} tickLine={false} axisLine={false} width={52} />
                  <ChartTooltip content={<MonthTooltip name={name} />} />
                  <Line dataKey="fettle" stroke="var(--color-fettle)" strokeWidth={2} strokeDasharray="4 4" dot={false} isAnimationActive={false} connectNulls />
                  <Line dataKey="therapist" stroke="var(--color-therapist)" strokeWidth={3} dot={{ r: 3 }} isAnimationActive={false} connectNulls />
                </LineChart>
              </ChartContainer>
              <div className="overflow-x-auto rounded-md border border-border/50">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Month</TableHead>
                      <TableHead scope="col" className="text-right">Clients seen</TableHead>
                      <TableHead scope="col" className="text-right">Sessions</TableHead>
                      <TableHead scope="col" className="text-right">New clients</TableHead>
                      <TableHead scope="col" className="text-right">Retained</TableHead>
                      <TableHead scope="col" className="text-right">Churned</TableHead>
                      <TableHead scope="col" className="text-right">Moved</TableHead>
                      <TableHead scope="col" className="text-right">Fettle retained</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.series.map((m) => (
                      <TableRow key={m.key}>
                        <TableCell className="whitespace-nowrap">
                          {formatCohortMonth(m.key)}
                          {!m.final && <span className="ml-1 text-xs text-muted-foreground">not final</span>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{m.figures.clients}</TableCell>
                        <TableCell className="text-right tabular-nums">{m.figures.sessions}</TableCell>
                        <TableCell className="text-right tabular-nums">{m.figures.newClients}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(m.figures.retentionRate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(m.figures.churnRate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(m.figures.movedRate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(m.fettle.retentionRate)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>

            <section aria-labelledby="therapist-courses-title" className="space-y-3">
              <h4 id="therapist-courses-title" className="text-sm font-medium">
                How many sessions finished clients had with {name}
              </h4>
              <StaticLegend
                items={[
                  { label: name, color: SERIES_COLORS[0] },
                  { label: "Fettle average", color: NEUTRAL_COLOR },
                ]}
              />
              <ul className="space-y-2">
                {t.figures.courses.map((b, i) => {
                  const fb = f.courses[i];
                  return (
                    <li key={b.from} className="grid grid-cols-[6rem_1fr_9rem] items-center gap-3 text-sm">
                      <span className="text-muted-foreground">
                        {bucketLabel(b)} {b.from === 1 && b.to === 1 ? "session" : "sessions"}
                      </span>
                      <span className="space-y-1" aria-hidden>
                        <span className="block h-2.5 rounded-sm bg-muted">
                          <span className="block h-2.5 rounded-sm" style={{ width: `${Math.round((b.share ?? 0) * 100)}%`, backgroundColor: SERIES_COLORS[0] }} />
                        </span>
                        <span className="block h-1.5 rounded-sm bg-muted">
                          <span className="block h-1.5 rounded-sm" style={{ width: `${Math.round((fb.share ?? 0) * 100)}%`, backgroundColor: NEUTRAL_COLOR }} />
                        </span>
                      </span>
                      <span className="text-right tabular-nums">
                        {formatRate(b.share)} ({b.clients}) · {formatRate(fb.share)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
        <Definitions data={data} />
      </CardContent>
    </Card>
  );
}
