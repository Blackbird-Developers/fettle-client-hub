import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { AlertCircle, Info, Loader2, PiggyBank, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAdminLtv } from "@/hooks/useAdmin";
import { formatRate } from "@/lib/adminAnalytics";
import { formatCohortMonth } from "@/lib/adminCohorts";
import { bucketLabel, formatSessions, formatTimes, isLtvResponse, ltvQuery, readLtvSettings, type LtvResponse } from "@/lib/adminLtv";
import { formatMoney } from "@/lib/adminMarketing";
import { cn } from "@/lib/utils";
import {
  type LtvCell,
  type LtvHorizon,
  LTV_COHORT_COUNTS,
  LTV_HORIZONS,
  SMALL_LTV_COHORT,
} from "../../../../supabase/functions/admin-analytics/ltv.ts";
import { NEUTRAL_COLOR, SERIES_COLORS } from "./chartStyle";
import { MetricTile, StaticLegend, TooltipBox } from "./parts";

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString("en-IE", { timeZone: "Europe/Dublin", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
}

/** Whole euros on the chart's axis. */
const axisEuro = (v: number) => `€${Math.round(v)}`;

type CurveRow = { month: number; gross: number | null; cash: number | null; sessions: number | null; clients: number };

function CurveTooltip({ active, payload, cost }: { active?: boolean; payload?: { payload: CurveRow }[]; cost: number | null }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  const line = (label: string, value: string) => (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
  return (
    <TooltipBox title={`${row.month} ${row.month === 1 ? "month" : "months"} in`}>
      {line("Gross profit per client", formatMoney(row.gross))}
      {line("Cash per client", formatMoney(row.cash))}
      {line("Sessions per client", formatSessions(row.sessions))}
      {cost !== null && line("Ad cost per client", formatMoney(cost))}
      <p className="text-muted-foreground">{row.clients} clients have had this long</p>
    </TooltipBox>
  );
}

/** A figure that may be "so far" (the horizon isn't over for every client). */
function Figure({ value, cell }: { value: string; cell: LtvCell }) {
  return (
    <span className={cn("tabular-nums", !cell.complete && "italic text-muted-foreground")}>
      {value}
      {!cell.complete && value !== "–" && "*"}
    </span>
  );
}

/** The Churn section's Lifetime value page. */
export function LtvBoard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useMemo(() => readLtvSettings(searchParams), [searchParams]);
  const query = useAdminLtv(ltvQuery(settings));
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isLtvResponse(query.data);
  const data = outdated ? undefined : query.data;

  const setCount = (count: number) => {
    const search = new URLSearchParams(searchParams);
    search.set("count", String(count));
    setSearchParams(search, { replace: true });
  };

  return (
    <Card className="border-border/50">
      <CardHeader className="flex flex-col gap-3 pb-2 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <PiggyBank className="h-4 w-4 text-primary" aria-hidden />
            Lifetime value
          </CardTitle>
          <CardDescription className="max-w-3xl">
            What each month's new clients are worth 6, 12 and 24 months after their first booking: sessions, cash and
            gross profit per client. Read from clients who have had the time, so new clients don't pull the average down.
          </CardDescription>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ltv-count" className="text-xs">
            Starting months
          </Label>
          <Select value={String(settings.count)} onValueChange={(v) => setCount(Number(v))}>
            <SelectTrigger id="ltv-count" className="h-9 w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LTV_COHORT_COUNTS.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  Last {n} months
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
            <AlertTitle>The Lifetime value page isn't switched on yet</AlertTitle>
            <AlertDescription>It will show figures once the latest admin-analytics function is deployed.</AlertDescription>
          </Alert>
        ) : isPending ? (
          <div className="space-y-4" role="status" aria-label="Loading lifetime value">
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
            <AlertTitle>Couldn't load lifetime value</AlertTitle>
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
          <LtvBody data={data} />
        ) : null}
      </CardContent>
    </Card>
  );
}

export function LtvBody({ data }: { data: LtvResponse }) {
  const [horizon, setHorizon] = useState<LtvHorizon>(12);
  const cost = data.average[6].costPerClient;
  const curveRows: CurveRow[] = data.curve.map((p) => ({
    month: p.month,
    gross: p.grossProfitPerClient,
    cash: p.cashPerClient,
    sessions: p.sessionsPerClient,
    clients: p.clients,
  }));
  const chartConfig: ChartConfig = {
    gross: { label: "Gross profit per client", color: SERIES_COLORS[0] },
    cash: { label: "Cash per client", color: NEUTRAL_COLOR },
    cost: { label: "Ad cost per client", color: SERIES_COLORS[1] },
  };
  const avg = data.average[horizon];
  const twelve = data.average[12];
  const shown = data.cohorts.filter((c) => c.newClients > 0).reverse();

  return (
    <>
      {!data.data.historyComplete && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Still copying older appointments from Acuity</AlertTitle>
          <AlertDescription>Until the rest arrives, some returning clients look new.</AlertDescription>
        </Alert>
      )}
      {!data.data.paymentsReady ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Stripe payments haven't been copied yet</AlertTitle>
          <AlertDescription>Sessions per client are shown; cash and gross profit will follow once they are.</AlertDescription>
        </Alert>
      ) : (
        data.data.paymentsFrom && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertTitle>Stripe payments are copied from {formatCohortMonth(data.data.paymentsFrom)} on</AlertTitle>
            <AlertDescription>Months before that show sessions only, and are left out of the cash averages.</AlertDescription>
          </Alert>
        )
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {LTV_HORIZONS.map((h) => {
          const a = data.average[h];
          return (
            <MetricTile
              key={h}
              label={`Gross profit per client, ${h} months`}
              value={a.cohorts ? formatMoney(a.grossProfitPerClient) : "–"}
              detail={
                a.cohorts
                  ? `${formatMoney(a.cashPerClient)} paid, ${formatSessions(a.sessionsPerClient)} sessions${
                      a.ltvToCac !== null ? `, ${formatTimes(a.ltvToCac)} ad cost` : ""
                    }`
                  : `No starting month is ${h} months old yet`
              }
            />
          );
        })}
        <MetricTile
          label={`Sessions per client who started, ${data.spreadHorizon} months`}
          value={twelve.cohorts ? formatSessions(twelve.sessionsPerStarter) : "–"}
          detail={
            twelve.cohorts
              ? `${formatRate(twelve.clients ? twelve.withSession / twelve.clients : null)} of new clients had a paid session`
              : "Needs a starting month 12 months old"
          }
        />
      </div>

      <section aria-labelledby="ltv-curve-title" className="space-y-3">
        <div>
          <h4 id="ltv-curve-title" className="text-sm font-medium">
            Value per client by months since their first booking
          </h4>
          <p className="text-xs text-muted-foreground">
            Each point averages every client who has had that long, so later points come from fewer, older starting
            months and the line can dip. Where gross profit crosses the ad cost line, a new client has paid back what it
            cost to win them.
          </p>
        </div>
        <StaticLegend
          items={[
            { label: "Gross profit per client", color: SERIES_COLORS[0] },
            { label: "Cash per client", color: NEUTRAL_COLOR },
            ...(cost !== null ? [{ label: `Ad cost per client (${formatMoney(cost)})`, color: SERIES_COLORS[1] }] : []),
          ]}
        />
        {curveRows.length ? (
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-64 w-full"
            role="img"
            aria-label="Line chart of cumulative gross profit and cash per client by months since the first booking, against the ad cost per client. The figures by starting month are in the table below."
          >
            <LineChart data={curveRows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={(m) => `M${m}`} />
              <YAxis tickFormatter={axisEuro} tickLine={false} axisLine={false} width={56} />
              <ChartTooltip content={<CurveTooltip cost={cost} />} />
              {cost !== null && (
                <ReferenceLine y={cost} stroke="var(--color-cost)" strokeWidth={2} strokeDasharray="6 4" ifOverflow="extendDomain" />
              )}
              <Line dataKey="cash" stroke="var(--color-cash)" strokeWidth={2} strokeDasharray="4 4" dot={false} isAnimationActive={false} connectNulls />
              <Line dataKey="gross" stroke="var(--color-gross)" strokeWidth={3} dot={{ r: 2 }} isAnimationActive={false} connectNulls />
            </LineChart>
          </ChartContainer>
        ) : (
          <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">No client is a month in yet.</p>
        )}
      </section>

      <section aria-labelledby="ltv-table-title" className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <h4 id="ltv-table-title" className="text-sm font-medium">
            By starting month, {horizon} months on
          </h4>
          <ToggleGroup
            type="single"
            value={String(horizon)}
            onValueChange={(v) => v && setHorizon(Number(v) as LtvHorizon)}
            aria-label="Months after the first booking"
            className="justify-start"
          >
            {LTV_HORIZONS.map((h) => (
              <ToggleGroupItem key={h} value={String(h)} className="h-8 px-3 text-xs">
                {h} months
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="overflow-x-auto rounded-md border border-border/50">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="whitespace-nowrap">Started</TableHead>
                <TableHead scope="col" className="text-right">New clients</TableHead>
                <TableHead scope="col" className="text-right">Sessions per client</TableHead>
                <TableHead scope="col" className="text-right">Per client who started</TableHead>
                <TableHead scope="col" className="text-right">Cash per client</TableHead>
                <TableHead scope="col" className="text-right">Therapist pay</TableHead>
                <TableHead scope="col" className="text-right">Gross profit per client</TableHead>
                <TableHead scope="col" className="text-right">Ad cost per client</TableHead>
                <TableHead scope="col" className="text-right">Gross profit ÷ ad cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="bg-muted/40 font-medium">
                <TableCell className="whitespace-nowrap">
                  Average{avg.cohorts ? ` (${avg.cohorts} months)` : ""}
                </TableCell>
                <TableCell className="text-right tabular-nums">{avg.clients || "–"}</TableCell>
                <TableCell className="text-right tabular-nums">{formatSessions(avg.sessionsPerClient)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatSessions(avg.sessionsPerStarter)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(avg.cashPerClient)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(avg.therapistPayPerClient)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(avg.grossProfitPerClient)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(avg.costPerClient)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatTimes(avg.ltvToCac)}</TableCell>
              </TableRow>
              {shown.map((c) => {
                const cell = c.horizons[horizon];
                return (
                  <TableRow key={c.month}>
                    <TableCell className="whitespace-nowrap">{formatCohortMonth(c.month)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {c.newClients}
                      {c.smallSample && (
                        <span className="ml-1 text-xs text-muted-foreground" title={`Fewer than ${SMALL_LTV_COHORT} clients`}>
                          small
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right"><Figure cell={cell} value={formatSessions(cell.sessionsPerClient)} /></TableCell>
                    <TableCell className="text-right"><Figure cell={cell} value={formatSessions(cell.sessionsPerStarter)} /></TableCell>
                    <TableCell className="text-right"><Figure cell={cell} value={formatMoney(cell.cashPerClient)} /></TableCell>
                    <TableCell className="text-right"><Figure cell={cell} value={formatMoney(cell.therapistPayPerClient)} /></TableCell>
                    <TableCell className="text-right"><Figure cell={cell} value={formatMoney(cell.grossProfitPerClient)} /></TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(c.costPerClient)}</TableCell>
                    <TableCell className="text-right"><Figure cell={cell} value={formatTimes(cell.ltvToCac)} /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">
          * = so far: not every client in that month has had {horizon} months yet, so the figure will still grow. The
          average uses finished months only.
        </p>
      </section>

      <section aria-labelledby="ltv-spread-title" className="space-y-3">
        <div>
          <h4 id="ltv-spread-title" className="text-sm font-medium">
            How many sessions new clients had in their first {data.spreadHorizon} months
          </h4>
          <p className="text-xs text-muted-foreground">
            An average of about four can hide a few long courses and many short ones. Finished months only.
          </p>
        </div>
        <ul className="space-y-2">
          {data.spread.map((b) => (
            <li key={b.from} className="grid grid-cols-[6rem_1fr_7rem] items-center gap-3 text-sm">
              <span className="text-muted-foreground">
                {b.from === 0 ? "No session" : `${bucketLabel(b)} ${b.from === 1 && b.to === 1 ? "session" : "sessions"}`}
              </span>
              <span className="h-3 rounded-sm bg-muted" aria-hidden>
                <span
                  className="block h-3 rounded-sm"
                  style={{ width: `${Math.round((b.share ?? 0) * 100)}%`, backgroundColor: SERIES_COLORS[0] }}
                />
              </span>
              <span className="text-right tabular-nums">
                {formatRate(b.share)} ({b.clients})
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-xs text-muted-foreground">
        A new client is someone whose first-ever booking (a free call included) was made in the month, as on the
        Marketing and First 30 days boards. Sessions are paid therapy and assessment sessions held; "per client who
        started" leaves out clients who never had one. Cash is what Stripe took from the client's email (less refunds);
        payments taken outside Stripe aren't counted. Gross profit takes off therapist pay at the standard rates (
        {data.standardRates.map((t) => `sessions ${t.to === null ? `${t.from}+` : `${t.from}–${t.to}`} €${t.pay}`).join(", ")})
        or a therapist's own rate. Ad cost is the month's ad spend plus VAT ÷ its new clients. Clients without an email
        are left out ({data.unverified}).
      </p>
    </>
  );
}
