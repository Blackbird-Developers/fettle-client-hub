import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { BundleTrendMonth, BundleTrends } from "../../../supabase/functions/admin-bundles/trends.ts";
import { SERIES_COLORS } from "./analytics/chartStyle";
import { ToggleLegend, TooltipBox } from "./analytics/parts";

type Key = keyof Pick<
  BundleTrendMonth,
  | "active"
  | "stalled"
  | "notStarted"
  | "unusedCredits"
  | "utilisation"
  | "sessionsPerMember"
  | "members"
  | "sessions"
  | "bought"
  | "repeatBought"
  | "usedUp"
  | "expiredWithCredits"
>;

/** Bundles that ended in the month: last credit used, or expired with credits left. */
type SeriesKey = Key | "finished";

interface Series {
  key: SeriesKey;
  label: string;
  /** Drawn as bars (month totals) rather than a line (month-end figures). */
  bar?: boolean;
  /** Plotted against the right-hand axis. */
  right?: boolean;
  format?: (value: number) => string;
  /** Extra line in the tooltip under this series' value. */
  detail?: (row: Row) => string;
}

type View = "health" | "usage" | "flow";

const percent = (v: number) => `${v}%`;

const VIEWS: Record<View, { label: string; series: Series[]; left: string; right?: string; note: string }> = {
  health: {
    label: "Active and stalled",
    left: "Bundles",
    series: [
      { key: "active", label: "Active" },
      { key: "stalled", label: "Stalled" },
      { key: "notStarted", label: "Not started" },
      { key: "bought", label: "Bought", bar: true },
      {
        key: "finished",
        label: "Finished",
        bar: true,
        detail: (row) => `${row.usedUp} used up, ${row.expiredWithCredits} expired with credits`,
      },
    ],
    note:
      "Lines are taken at the end of each month: active = credits left and not expired; stalled = used at least once, no session in 30+ days and nothing booked; not started = nothing used or booked 14+ days after purchase. Bars are bundles bought in the month and bundles that finished in it (last credit used, or expired with credits left).",
  },
  usage: {
    label: "Utilisation and usage",
    left: "Utilisation",
    right: "Sessions per member",
    series: [
      { key: "utilisation", label: "Utilisation", format: percent },
      { key: "sessionsPerMember", label: "Sessions per member", right: true },
    ],
    note:
      "Utilisation is the average share of credits used across active bundles at the end of the month. Sessions per member is bundle sessions held in the month divided by the customers who held an active bundle in it (right-hand axis). The member counts are in the table.",
  },
  flow: {
    label: "Bought and finished",
    left: "Bundles",
    series: [
      { key: "bought", label: "Bought", bar: true },
      { key: "repeatBought", label: "Repeat purchases", bar: true },
      { key: "usedUp", label: "Used up", bar: true },
      { key: "expiredWithCredits", label: "Expired with credits", bar: true },
    ],
    note:
      "Bundles bought in the month (repeat = the customer had a bundle before), bundles whose last credit was used, and bundles that expired with credits left.",
  },
};

const TABLE_COLUMNS: { key: SeriesKey | "creditsLost"; label: string; format?: (v: number) => string }[] = [
  { key: "active", label: "Active" },
  { key: "stalled", label: "Stalled" },
  { key: "notStarted", label: "Not started" },
  { key: "utilisation", label: "Utilisation", format: percent },
  { key: "unusedCredits", label: "Unused sessions" },
  { key: "members", label: "Members" },
  { key: "sessions", label: "Sessions" },
  { key: "sessionsPerMember", label: "Sessions / member" },
  { key: "bought", label: "Bought" },
  { key: "repeatBought", label: "Repeat" },
  { key: "finished", label: "Finished" },
  { key: "usedUp", label: "Used up" },
  { key: "expiredWithCredits", label: "Expired w/ credits" },
  { key: "creditsLost", label: "Credits lost" },
];

function monthLabel(month: string, partial = false, long = false): string {
  const [year, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year!, m! - 1, 1));
  const name = date.toLocaleString("en-IE", { month: long ? "long" : "short", year: long ? "numeric" : "2-digit", timeZone: "UTC" });
  return partial ? `${name} (so far)` : name;
}

const show = (value: number | null | undefined, format?: (v: number) => string) =>
  value === null || value === undefined ? "–" : format ? format(value) : String(value);

type Row = BundleTrendMonth & { label: string; finished: number };

const toRow = (m: BundleTrendMonth): Row => ({
  ...m,
  label: monthLabel(m.month, false),
  finished: m.usedUp + m.expiredWithCredits,
});

function TrendTooltip({
  active,
  payload,
  series,
}: {
  active?: boolean;
  payload?: { payload: Row }[];
  series: Series[];
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <TooltipBox title={monthLabel(row.month, row.partial, true)}>
      {series.map((s, i) => (
        <div key={s.key}>
          <p className="flex items-center justify-between gap-4 text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: SERIES_COLORS[i] }} aria-hidden />
              {s.label}
            </span>
            <span className="font-medium tabular-nums text-foreground">{show(row[s.key], s.format)}</span>
          </p>
          {s.detail && <p className="pl-3.5 text-muted-foreground">{s.detail(row)}</p>}
        </div>
      ))}
      {row.partial && <p className="text-muted-foreground">Month still in progress</p>}
    </TooltipBox>
  );
}

/**
 * Bundles over time: month by month, active and stalled bundles,
 * utilisation, sessions per member, and bundles bought and finished.
 * Built by the hourly rebuild (admin-bundles/trends.ts); a snapshot saved
 * before the chart existed has no `trends`.
 */
export function BundleTrendsChart({ trends }: { trends: BundleTrends | null | undefined }) {
  const [view, setView] = useState<View>("health");
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  if (!trends) {
    return (
      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg font-heading">Bundles over time</CardTitle>
          <CardDescription>
            The month-by-month figures appear after the next hourly rebuild of the Bundles data.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const config = VIEWS[view];
  const series = config.series;
  const shown = series.filter((s) => !hidden.has(s.key));
  const chartConfig: ChartConfig = Object.fromEntries(
    series.map((s, i) => [s.key, { label: s.label, color: SERIES_COLORS[i] }])
  );
  const rows: Row[] = trends.months.map(toRow);
  const hasRight = series.some((s) => s.right);
  const leftIsPercent = series.some((s) => !s.right && s.format === percent);

  return (
    <Card className="border-border/50">
      <CardHeader className="space-y-3 pb-2">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <CardTitle className="text-lg font-heading">Bundles over time</CardTitle>
            <CardDescription>Last {rows.length} months. The current month is still in progress.</CardDescription>
          </div>
          <ToggleGroup
            type="single"
            value={view}
            onValueChange={(value) => {
              if (!value) return;
              setView(value as View);
              setHidden(new Set());
            }}
            variant="outline"
            size="sm"
            aria-label="Chart view"
          >
            {(Object.keys(VIEWS) as View[]).map((key) => (
              <ToggleGroupItem key={key} value={key} className="text-xs">
                {VIEWS[key].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <ToggleLegend
          items={series.map((s, i) => ({ key: s.key, label: s.label, color: SERIES_COLORS[i] }))}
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
      </CardHeader>
      <CardContent className="space-y-4">
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-72 w-full"
          role="img"
          aria-label={`Chart of ${config.label.toLowerCase()} by month for the last ${rows.length} months. The same numbers are in the table below.`}
        >
          <ComposedChart data={rows} margin={{ top: 8, right: hasRight ? 0 : 12, bottom: 0, left: -12 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} />
            <YAxis
              yAxisId="left"
              allowDecimals={false}
              domain={leftIsPercent ? [0, 100] : [0, "auto"]}
              tickFormatter={leftIsPercent ? percent : undefined}
              tickLine={false}
              axisLine={false}
              width={52}
            />
            {hasRight && (
              <YAxis yAxisId="right" orientation="right" domain={[0, "auto"]} tickLine={false} axisLine={false} width={40} />
            )}
            <ChartTooltip cursor={{ fillOpacity: 0.3 }} content={<TrendTooltip series={series} />} />
            {shown.map((s) => {
              const axis = s.right ? "right" : "left";
              return s.bar ? (
                <Bar
                  key={s.key}
                  yAxisId={axis}
                  dataKey={s.key}
                  fill={`var(--color-${s.key})`}
                  fillOpacity={series.every((x) => x.bar) ? 1 : 0.5}
                  radius={[3, 3, 0, 0]}
                  isAnimationActive={false}
                />
              ) : (
                <Line
                  key={s.key}
                  yAxisId={axis}
                  dataKey={s.key}
                  stroke={`var(--color-${s.key})`}
                  strokeWidth={s.key === "active" || s.key === "utilisation" ? 3 : 2}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                  connectNulls
                  isAnimationActive={false}
                />
              );
            })}
          </ComposedChart>
        </ChartContainer>
        <p className="text-xs text-muted-foreground">
          {config.note} History is rebuilt from today's bundles and their sessions, so a bundle's expiry date is today's
          one{trends.undated > 0 ? `, and ${trends.undated} bundle(s) with no purchase date or session are left out` : ""}.
        </p>

        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
            Show the numbers
          </summary>
          <div className="mt-3 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  {TABLE_COLUMNS.map((c) => (
                    <TableHead key={c.key} className="text-right whitespace-nowrap">
                      {c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...rows].reverse().map((m) => (
                  <TableRow key={m.month}>
                    <TableCell className="whitespace-nowrap">{monthLabel(m.month, m.partial, true)}</TableCell>
                    {TABLE_COLUMNS.map((c) => (
                      <TableCell key={c.key} className="text-right tabular-nums">
                        {show(m[c.key], c.format)}
                      </TableCell>
                    ))}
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
