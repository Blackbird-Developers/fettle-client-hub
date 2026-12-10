import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type AvailabilityInsightsResponse, useAvailabilityInsights } from "@/hooks/useAdmin";
import {
  PERIODS,
  type Period,
  bandSummary,
  daysAway,
  insightsQuery,
  noTimesRate,
  scarceParts,
  snapshotDays,
} from "@/lib/availabilityInsights";
import { dublinDateKey, formatShortDate } from "@/lib/booking/time";
import {
  type BandKey,
  type DayPoint,
  MIN_BAND_DAYS,
  NEAR_DAYS,
  SERVICES,
  SERVICE_LABELS,
  type ServiceFilter,
} from "../../../supabase/functions/admin-availability/logic.ts";
import { SERIES_COLORS } from "./analytics/chartStyle";
import { ToggleLegend, TooltipBox } from "./analytics/parts";
import { InsightsError, StatTile } from "./CustomerInsightsShared";

type View = "bookings" | "funnel";

interface SeriesDef {
  key: string;
  label: string;
  bar?: boolean;
  right?: boolean;
  percent?: boolean;
}

const VIEWS: Record<View, { label: string; series: SeriesDef[]; note: string }> = {
  bookings: {
    label: "Open times and bookings",
    series: [
      { key: "openSlots7", label: `Open times, next ${NEAR_DAYS} days` },
      { key: "bookedNext7", label: `Already booked, next ${NEAR_DAYS} days` },
      { key: "bookingsMade", label: "Bookings made that day", bar: true },
    ],
    note: "Lines are counted each morning: the open times clients could book in the next 7 days, and the sessions already booked in those days. Bars are sessions booked that day in Acuity, by any route (website, hub, phone, staff).",
  },
  funnel: {
    label: "Open times and the booking funnel",
    series: [
      { key: "openSlots7", label: `Open times, next ${NEAR_DAYS} days` },
      { key: "pickRate", label: "Picked a time", right: true, percent: true },
      { key: "noTimesRate", label: "Saw no open times", right: true, percent: true },
    ],
    note: "Of the visitors who reached Date & time on the booking form that day: the share who picked a time, and the share shown no open times for their therapist (right-hand axis).",
  },
};

const BAND_LABELS: Record<BandKey, string> = { low: "Low", normal: "Normal", high: "High" };
const PART_LABELS = { morning: "Mornings (before 12pm)", afternoon: "Afternoons (12pm to 5pm)", evening: "Evenings (from 5pm)" };

const show = (v: number | null | undefined, suffix = "") => (v === null || v === undefined ? "–" : `${v}${suffix}`);

type ChartRow = DayPoint & { label: string; noTimesRate: number | null };

function DayTooltip({ active, payload }: { active?: boolean; payload?: { payload: ChartRow }[] }) {
  const d = active ? payload?.[0]?.payload : undefined;
  if (!d) return null;
  const line = (label: string, value: string) => (
    <p className="flex justify-between gap-4 text-muted-foreground">
      <span>{label}</span>
      <span className="font-medium tabular-nums text-foreground">{value}</span>
    </p>
  );
  return (
    <TooltipBox title={formatShortDate(d.date)}>
      {d.openSlots7 === null ? (
        <p className="text-muted-foreground">No availability snapshot this day</p>
      ) : (
        <>
          {line("Open times, next 7 days", String(d.openSlots7))}
          {line("Therapists with a time", `${d.therapistsWithSlots7} of ${d.therapists}`)}
          {line("Already booked, next 7 days", show(d.bookedNext7))}
          {line("Fill rate", show(d.fillRate, "%"))}
        </>
      )}
      {line("Reached Date & time", String(d.slotViews))}
      {line("Picked a time", show(d.pickRate, "%"))}
      {line("Saw no open times", String(d.noTimes))}
      {line("Bookings made", String(d.bookingsMade))}
    </TooltipBox>
  );
}

/** The Availability page's second tab: availability over time next to bookings. */
export function AvailabilityInsights() {
  const [service, setService] = useState<ServiceFilter>("all");
  const [period, setPeriod] = useState<Period>(30);
  const today = dublinDateKey(new Date());
  const query = useAvailabilityInsights(insightsQuery(period, today, service));
  const { data, error, isPending, isFetching, refetch } = query;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="insights-service">Service</Label>
          <Select value={service} onValueChange={(v) => setService(v as ServiceFilter)}>
            <SelectTrigger id="insights-service" className="w-[230px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All services</SelectItem>
              {SERVICES.map((s) => (
                <SelectItem key={s} value={s}>
                  {SERVICE_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="insights-period">Period</Label>
          <Select value={String(period)} onValueChange={(v) => setPeriod(Number(v) as Period)}>
            <SelectTrigger id="insights-period" className="w-[170px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => (
                <SelectItem key={p} value={String(p)}>
                  Last {p} days
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>
          <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {error && !data ? (
        <InsightsError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading availability and bookings…
        </p>
      ) : (
        <InsightsBody data={data} />
      )}
    </div>
  );
}

function InsightsBody({ data }: { data: AvailabilityInsightsResponse }) {
  const [view, setView] = useState<View>("bookings");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const measured = snapshotDays(data);
  const now = Date.now();
  const config = VIEWS[view];
  const series = config.series;
  const chartConfig: ChartConfig = Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, color: SERIES_COLORS[i] }]));
  const rows: ChartRow[] = data.days.map((d) => ({ ...d, label: formatShortDate(d.date), noTimesRate: noTimesRate(d) }));
  const summary = bandSummary(data.bands);
  const scarce = scarceParts(data.timeOfDay);
  const latest = data.latest;

  return (
    <>
      {!data.trackingSince ? (
        <Card className="border-amber-200 bg-amber-50/50">
          <CardContent className="p-4 text-sm">
            Availability is recorded once a day, early each morning, and the first snapshot hasn't been taken yet. Until
            then the chart shows the booking funnel and bookings only. Acuity can't report past availability, so the
            history starts with the first snapshot.
          </CardContent>
        </Card>
      ) : (
        latest && (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <StatTile label={`Open times, next ${NEAR_DAYS} days`} value={String(latest.openSlots7)} hint={`${latest.openSlots14} in the next 14 days`} />
            <StatTile
              label={`Therapists with a time in ${NEAR_DAYS} days`}
              value={`${latest.therapistsWithSlots7} of ${latest.therapists}`}
            />
            <StatTile label="Fully booked for 14 days" value={String(latest.fullyBooked14)} hint="Therapists with no open time" />
            <StatTile
              label="Typical wait for a first time"
              value={latest.medianDaysToFirst === null ? "–" : `${latest.medianDaysToFirst} days`}
              hint="Median across therapists"
            />
            <StatTile
              label="Fill rate, next 7 days"
              value={show(data.days[data.days.length - 1]?.fillRate, "%")}
              hint="Booked ÷ (booked + open)"
            />
          </div>
        )
      )}

      <Card className="border-border/50">
        <CardHeader className="space-y-3 pb-2">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <CardTitle className="text-lg font-heading">Availability and bookings by day</CardTitle>
              <CardDescription>
                {data.trackingSince
                  ? `Availability recorded since ${formatShortDate(data.trackingSince)} (${measured} day${measured === 1 ? "" : "s"} in this period).`
                  : "No availability recorded yet."}
                {latest && latest.failed > 0 && ` ${latest.failed} therapist calendar(s) couldn't be read this morning and are left out.`}
              </CardDescription>
            </div>
            <ToggleGroup
              type="single"
              value={view}
              onValueChange={(v) => {
                if (!v) return;
                setView(v as View);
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
        <CardContent className="space-y-3">
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-72 w-full"
            role="img"
            aria-label={`Chart of ${config.label.toLowerCase()} by day. The figures by band and by therapist are in the tables below.`}
          >
            <ComposedChart data={rows} margin={{ top: 8, right: 0, bottom: 0, left: -12 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
              <YAxis yAxisId="left" allowDecimals={false} domain={[0, "auto"]} tickLine={false} axisLine={false} width={52} />
              {series.some((s) => s.right) && (
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                />
              )}
              <ChartTooltip cursor={{ fillOpacity: 0.3 }} content={<DayTooltip />} />
              {series
                .filter((s) => !hidden.has(s.key))
                .map((s) =>
                  s.bar ? (
                    <Bar
                      key={s.key}
                      yAxisId={s.right ? "right" : "left"}
                      dataKey={s.key}
                      fill={`var(--color-${s.key})`}
                      fillOpacity={0.45}
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                  ) : (
                    <Line
                      key={s.key}
                      yAxisId={s.right ? "right" : "left"}
                      dataKey={s.key}
                      stroke={`var(--color-${s.key})`}
                      strokeWidth={s.key === "openSlots7" ? 3 : 2}
                      dot={rows.length <= 45 ? { r: 2.5 } : false}
                      activeDot={{ r: 5 }}
                      connectNulls={s.key !== "openSlots7"}
                      isAnimationActive={false}
                    />
                  )
                )}
            </ComposedChart>
          </ChartContainer>
          <p className="text-xs text-muted-foreground">{config.note}</p>
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg font-heading">When availability is low, normal or high</CardTitle>
          <CardDescription>
            The days in this period with a snapshot, split into thirds by how many open times there were in the next{" "}
            {NEAR_DAYS} days, with how booking went on those days.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {!data.bands ? (
            <p className="rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">
              This needs at least {MIN_BAND_DAYS} days with a snapshot in the period ({measured} so far).
            </p>
          ) : (
            <>
              {summary && <p className="text-sm">{summary}</p>}
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Availability</TableHead>
                      <TableHead className="text-right">Open times, next 7 days</TableHead>
                      <TableHead className="text-right">Days</TableHead>
                      <TableHead className="text-right">Fill rate</TableHead>
                      <TableHead className="text-right">Reached Date & time</TableHead>
                      <TableHead className="text-right">Picked a time</TableHead>
                      <TableHead className="text-right">Saw no times</TableHead>
                      <TableHead className="text-right">Asked for help</TableHead>
                      <TableHead className="text-right">Bookings a day</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.bands.map((b) => (
                      <TableRow key={b.key}>
                        <TableCell className="font-medium">{BAND_LABELS[b.key]}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {b.minSlots === b.maxSlots ? b.minSlots : `${b.minSlots} to ${b.maxSlots}`}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{b.days}</TableCell>
                        <TableCell className="text-right tabular-nums">{show(b.avgFillRate, "%")}</TableCell>
                        <TableCell className="text-right tabular-nums">{b.slotViews}</TableCell>
                        <TableCell className="text-right tabular-nums">{show(b.pickRate, "%")}</TableCell>
                        <TableCell className="text-right tabular-nums">{show(b.noTimesRate, "%")}</TableCell>
                        <TableCell className="text-right tabular-nums">{show(b.helpRate, "%")}</TableCell>
                        <TableCell className="text-right tabular-nums">{b.bookingsPerDay}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                The bands are relative to this period, so "low" means the lowest third of days here. Other things move
                bookings too (ads, season, day of the week), so read this as a pattern to check, not proof.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg font-heading">Time of day</CardTitle>
          <CardDescription>
            Share of open times in the next 14 days (latest snapshot) against share of sessions booked in this period.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-3">
            {data.timeOfDay.map((t) => (
              <div key={t.part} className="space-y-1">
                <p className="text-sm font-medium">{PART_LABELS[t.part]}</p>
                {[
                  { label: "Open times", share: t.supplyShare, n: t.supply, color: SERIES_COLORS[0] },
                  { label: "Booked", share: t.bookedShare, n: t.booked, color: SERIES_COLORS[1] },
                ].map((bar) => (
                  <div key={bar.label} className="flex items-center gap-3 text-xs">
                    <span className="w-20 text-muted-foreground">{bar.label}</span>
                    <div className="h-2.5 flex-1 rounded-full bg-muted">
                      <div className="h-2.5 rounded-full" style={{ width: `${bar.share ?? 0}%`, backgroundColor: bar.color }} />
                    </div>
                    <span className="w-24 text-right tabular-nums">
                      {show(bar.share, "%")} ({bar.n})
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          {scarce.length > 0 && (
            <p className="text-sm">
              {scarce.map((t) => PART_LABELS[t.part].split(" (")[0]).join(" and ")} take a bigger share of bookings than
              of open times: adding hours there is most likely to turn into bookings.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg font-heading">By therapist</CardTitle>
          <CardDescription>
            Open times from the latest snapshot; the rest is for this period. "Short of times" = nothing open in 14 days,
            or 3+ visitors shown no times. "Spare capacity" = 10+ open times in the next 7 days.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.therapists.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No therapists recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Therapist</TableHead>
                    <TableHead className="text-right">Open, 7 days</TableHead>
                    <TableHead className="text-right">Open, 14 days</TableHead>
                    <TableHead>First open time</TableHead>
                    <TableHead className="text-right">Days fully booked</TableHead>
                    <TableHead className="text-right">Reached Date & time</TableHead>
                    <TableHead className="text-right">Saw no times</TableHead>
                    <TableHead className="text-right">Picked a time</TableHead>
                    <TableHead className="text-right">Bookings</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.therapists.map((t) => (
                    <TableRow key={t.therapistId}>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{t.therapist}</span>
                          {t.flag === "short" && (
                            <Badge variant="outline" className="border-red-200 bg-red-50 text-red-700">
                              Short of times
                            </Badge>
                          )}
                          {t.flag === "spare" && (
                            <Badge variant="outline" className="border-green-200 bg-green-50 text-green-700">
                              Spare capacity
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">{t.services.map((s) => SERVICE_LABELS[s]).join(", ")}</p>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{show(t.slots7)}</TableCell>
                      <TableCell className="text-right tabular-nums">{show(t.slots14)}</TableCell>
                      <TableCell className="whitespace-nowrap">{t.slots7 === null ? "–" : daysAway(t.firstSlotAt, now)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {t.snapshotDays ? `${t.daysFullyBooked} of ${t.snapshotDays}` : "–"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{t.slotViews}</TableCell>
                      <TableCell className="text-right tabular-nums">{t.noTimes}</TableCell>
                      <TableCell className="text-right tabular-nums">{show(t.pickRate, "%")}</TableCell>
                      <TableCell className="text-right tabular-nums">{t.bookingsMade}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
