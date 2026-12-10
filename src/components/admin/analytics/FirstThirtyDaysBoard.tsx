import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { AlertCircle, ChevronDown, Info, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAdminValue } from "@/hooks/useAdmin";
import { describePeriod, formatFullDay } from "@/lib/adminAnalytics";
import { type ValueResponse, formatMoney, formatPayback, formatSynced, valueQuery } from "@/lib/adminMarketing";
import type { DateRange } from "../../../../supabase/functions/admin-analytics/logic.ts";
import type { ValueMonth } from "../../../../supabase/functions/admin-analytics/value.ts";
import { SERIES_COLORS } from "./chartStyle";
import { MetricTile, StaticLegend, TooltipBox } from "./parts";

const PARTIAL_OPACITY = 0.45;
const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–");
const monthLabel = (key: string) => describePeriod(key, "month");

const chartConfig = {
  gross: { label: "Gross profit per new client", color: SERIES_COLORS[0] },
  pay: { label: "Therapist pay", color: "hsl(var(--muted-foreground) / 0.35)" },
  cost: { label: "Ad cost per new client", color: SERIES_COLORS[1] },
} satisfies ChartConfig;

// Hormozi's test: 30-day gross profit covers the cost of a new client (good),
// or the cost of two (great: clients pay for the growth).
function paybackVerdict(payback: number | null): { text: string; tone: "up" | "down" | "neutral" } {
  if (payback === null) return { text: "Needs spend and new clients", tone: "neutral" };
  if (payback >= 2) return { text: "Pays for two or more new clients", tone: "up" };
  if (payback >= 1) return { text: "Covers the ad cost, short of 2×", tone: "up" };
  return { text: "Short of the ad cost", tone: "down" };
}

const perClient = (total: number, n: number) => (n > 0 ? Math.round((total / n) * 100) / 100 : null);

/** Overview › First 30 days: what new clients pay in their first 30 days, against what it cost to win them. */
export function FirstThirtyDaysBoard({ range }: { range: DateRange }) {
  const { data, error, isPending, isFetching, refetch } = useAdminValue(valueQuery(range));

  if (error && !data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Couldn't load the first 30 days</AlertTitle>
        <AlertDescription className="mt-2 space-y-3">
          <p>{error.message}</p>
          {error.retryable && (
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="mr-2 h-3 w-3" /> Try again
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }
  if (isPending || !data) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading the first 30 days">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }
  return <FirstThirtyDaysBody data={data} updating={isFetching} />;
}

export function FirstThirtyDaysBody({ data, updating = false }: { data: ValueResponse; updating?: boolean }) {
  const [showTable, setShowTable] = useState(false);
  const t = data.totals;
  const verdict = paybackVerdict(t.payback);
  const rows = data.months.map((m) => ({
    ...m,
    label: monthLabel(m.month).split(" ")[0]!.slice(0, 3),
    gross: m.grossProfitPerClient,
    pay: perClient(m.therapistPay, m.newClients),
    cost: m.costPerClient,
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
        <span>Payments last updated: {formatSynced(data.payments.lastRefreshedAt)}</span>
        {updating && (
          <span className="flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Updating…
          </span>
        )}
      </div>

      {data.payments.copiedFrom && data.payments.copiedFrom > data.range.from && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertDescription>
            Stripe payments before {formatFullDay(data.payments.copiedFrom)} are still being copied, so earlier months
            show less cash than they should. This fills in over the next few hourly updates.
          </AlertDescription>
        </Alert>
      )}

      {data.defaultPayTherapists > 0 && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertDescription>
            {data.defaultPayTherapists === 1 ? "1 therapist" : `${data.defaultPayTherapists} therapists`} in these figures{" "}
            {data.defaultPayTherapists === 1 ? "is" : "are"} counted at the €{data.defaultTherapistPay} default pay per
            session.{" "}
            <Link to="/admin/therapist-pay" className="font-medium underline underline-offset-2">
              Set therapist pay
            </Link>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <MetricTile label="New clients" value={String(t.newClients)} detail="First booking made in the range" />
        <MetricTile
          label="Gross profit per new client"
          value={formatMoney(t.grossProfitPerClient)}
          detail={`${formatMoney(t.cashPerClient)} paid in ${data.windowDays} days, less ${formatMoney(perClient(t.therapistPay, t.newClients))} therapist pay`}
        />
        <MetricTile label="Ad cost per new client" value={formatMoney(t.costPerClient)} detail="Ad spend plus VAT" />
        <MetricTile
          label="First-month payback"
          value={formatPayback(t.payback)}
          tone={verdict.tone}
          detail={verdict.text}
        />
        <MetricTile
          label="Bought a bundle"
          value={percent(t.bundleBuyers, t.newClients)}
          detail={`Within ${data.windowDays} days (${t.bundleBuyers} clients)`}
        />
      </div>

      <section aria-labelledby="value-chart-title" className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h4 id="value-chart-title" className="text-sm font-medium">
            Gross profit per new client against ad cost, by month they first booked
          </h4>
          <StaticLegend
            items={[
              { label: chartConfig.gross.label, color: chartConfig.gross.color },
              { label: chartConfig.pay.label, color: chartConfig.pay.color },
              { label: chartConfig.cost.label, color: chartConfig.cost.color },
            ]}
          />
        </div>
        {t.newClients > 0 ? (
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-64 w-full"
            role="img"
            aria-label="Bar chart by month: cash per new client in their first 30 days, split into gross profit and therapist pay, next to ad cost per new client. The same numbers are in the table below."
          >
            <BarChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 4 }} barGap={2}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
              <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v: number) => `€${Math.round(v)}`} />
              <ChartTooltip cursor={{ fillOpacity: 0.4 }} content={<ValueTooltip />} />
              {(["gross", "pay"] as const).map((key) => (
                <Bar
                  key={key}
                  dataKey={key}
                  stackId="cash"
                  fill={`var(--color-${key})`}
                  radius={key === "pay" ? [4, 4, 0, 0] : 0}
                  isAnimationActive={false}
                >
                  {rows.map((row) => (
                    <Cell key={row.month} fillOpacity={row.incomplete ? PARTIAL_OPACITY : 1} />
                  ))}
                </Bar>
              ))}
              <Bar dataKey="cost" fill="var(--color-cost)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ChartContainer>
        ) : (
          <Card className="border-border/50">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              No new clients booked for the first time in this range.
            </CardContent>
          </Card>
        )}
        {t.incomplete && (
          <p className="text-xs text-muted-foreground">
            Faded bars: some of that month's clients are still inside their first {data.windowDays} days, so their
            figures will grow.
          </p>
        )}
        <Collapsible open={showTable} onOpenChange={setShowTable}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 px-2 text-xs">
              <ChevronDown className={`mr-1 h-3 w-3 transition-transform ${showTable ? "rotate-180" : ""}`} aria-hidden />
              {showTable ? "Hide" : "Show"} the numbers as a table
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month first booked</TableHead>
                  <TableHead className="text-right">New clients</TableHead>
                  <TableHead className="text-right">Paid anything</TableHead>
                  <TableHead className="text-right">Bought a bundle</TableHead>
                  <TableHead className="text-right">Cash, first 30 days</TableHead>
                  <TableHead className="text-right">Cash per client</TableHead>
                  <TableHead className="text-right">Therapist pay</TableHead>
                  <TableHead className="text-right">Gross profit per client</TableHead>
                  <TableHead className="text-right">Ad spend inc. VAT</TableHead>
                  <TableHead className="text-right">Cost per client</TableHead>
                  <TableHead className="text-right">Payback</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.months.map((m) => (
                  <ValueRow key={m.month} label={monthLabel(m.month) + (m.incomplete ? " (so far)" : "")} m={m} />
                ))}
              </TableBody>
              <TableFooter>
                <ValueRow label="All months" m={t} />
              </TableFooter>
            </Table>
          </CollapsibleContent>
        </Collapsible>
      </section>

      <p className="text-xs text-muted-foreground">
        A new client is someone whose first-ever booking (a free call included) was made in the month, as on the
        Marketing board. Cash is what Stripe took from their email address from that booking to {data.windowDays} days
        later{data.payments.refundsIncluded ? ", less refunds" : " (refunds aren't taken off yet)"}: sessions, bundles
        and assessments booked on the website or in the hub. Payments taken outside Stripe and clients without an email
        aren't counted. Gross profit takes off what Fettle pays the therapist for each session held in those{" "}
        {data.windowDays} days (set on the Therapist pay page). Payback is gross profit per client ÷ ad cost per client: 1×
        means the first month pays for winning the client, 2× that it pays for winning two.
      </p>
    </div>
  );
}

function ValueRow({ label, m }: { label: string; m: Omit<ValueMonth, "month"> }) {
  return (
    <TableRow>
      <TableCell>{label}</TableCell>
      <TableCell className="text-right tabular-nums">{m.newClients}</TableCell>
      <TableCell className="text-right tabular-nums">{percent(m.paying, m.newClients)}</TableCell>
      <TableCell className="text-right tabular-nums">{percent(m.bundleBuyers, m.newClients)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatMoney(m.cash)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatMoney(m.cashPerClient)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatMoney(m.therapistPay)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatMoney(m.grossProfitPerClient)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatMoney(m.spendIncVat)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatMoney(m.costPerClient)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatPayback(m.payback)}</TableCell>
    </TableRow>
  );
}

function ValueTooltip({ active, payload }: { active?: boolean; payload?: { payload: ValueMonth }[] }) {
  const m = active ? payload?.[0]?.payload : undefined;
  if (!m) return null;
  return (
    <TooltipBox title={monthLabel(m.month)}>
      <p>
        {m.newClients} new clients{m.incomplete ? " (still in their first 30 days)" : ""}
      </p>
      <p>Cash per client: {formatMoney(m.cashPerClient)}</p>
      <p>Gross profit per client: {formatMoney(m.grossProfitPerClient)}</p>
      <p>Ad cost per client: {formatMoney(m.costPerClient)}</p>
      <p>Payback: {formatPayback(m.payback)}</p>
      <p>Bought a bundle: {percent(m.bundleBuyers, m.newClients)}</p>
    </TooltipBox>
  );
}
