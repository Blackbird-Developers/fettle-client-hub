import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorklistPeriods } from "@/hooks/useAdmin";
import type { BoardComparison } from "@/lib/adminAnalytics";
import { type JoinsBar, isPeriodsResponse, joinsBars, periodsQuery } from "@/lib/adminWorklists";
import { type DayRange, formatDayRange } from "@/lib/datePresets";
import { SERIES_COLORS } from "./analytics/chartStyle";
import { TooltipBox } from "./analytics/parts";

const chartConfig: ChartConfig = { count: { label: "New accounts", color: SERIES_COLORS[0] } };

function JoinsTooltip({ active, payload }: { active?: boolean; payload?: { payload: JoinsBar }[] }) {
  const bar = active ? payload?.[0]?.payload : undefined;
  if (!bar) return null;
  return (
    <TooltipBox title={bar.title}>
      <p className="text-muted-foreground">
        <span className="font-medium tabular-nums text-foreground">{bar.count}</span> new{" "}
        {bar.count === 1 ? "account" : "accounts"}
      </p>
    </TooltipBox>
  );
}

/**
 * New My Fettle Hub accounts per day in the picked period (per week when the
 * period is long). Shares PeriodFigures' query, so it costs no extra request.
 */
export function PortalJoinsChart({ range, compare }: { range: DayRange; compare: BoardComparison }) {
  const query = useWorklistPeriods(periodsQuery("adoption", range, compare));
  const response = isPeriodsResponse(query.data) ? query.data : null;
  const joins = response?.joins;
  // An admin-analytics deployed before the chart has no `joins`: leave the
  // page as it was instead of showing an empty card.
  if (query.data !== undefined && !joins) return null;
  if (query.error && !query.data) return null;

  const chart = joins ? joinsBars(joins, range) : null;

  return (
    <Card className="border-border/50">
      <CardHeader className="pb-2">
        <CardTitle className="text-lg font-heading">New portal accounts</CardTitle>
        <CardDescription>
          {joins && chart
            ? `${joins.total} ${joins.total === 1 ? "account" : "accounts"} created, ${formatDayRange(range)}, by ${chart.groupBy}`
            : "Accounts created in this period"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!chart ? (
          <Skeleton className="h-48 w-full" aria-label="Loading new portal accounts" />
        ) : joins!.total === 0 ? (
          <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            No accounts were created in this period.
          </p>
        ) : (
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-48 w-full"
            role="img"
            aria-label={`Bar chart of new portal accounts by ${chart.groupBy}: ${joins!.total} in ${formatDayRange(range)}.`}
          >
            <BarChart data={chart.bars} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={44} />
              <ChartTooltip cursor={{ fillOpacity: 0.4 }} content={<JoinsTooltip />} />
              <Bar dataKey="count" fill="var(--color-count)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
