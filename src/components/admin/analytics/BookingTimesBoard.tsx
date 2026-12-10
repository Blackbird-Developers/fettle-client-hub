import { useState } from "react";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdminDemand } from "@/hooks/useAdmin";
import { CATEGORY_LABELS } from "@/lib/adminAnalytics";
import { dayName, demandQuery, heat, slotName, topSlots } from "@/lib/bookingTimes";
import { type DateRange, type SessionCategory, SESSION_CATEGORIES } from "../../../../supabase/functions/admin-analytics/logic.ts";
import type { DemandReport, DemandWho } from "../../../../supabase/functions/admin-analytics/demand.ts";
import {
  DAY_TYPES,
  PARTS_OF_DAY,
  PART_HOURS,
  PART_LABELS,
  WEEKDAYS,
  dayTypeLabel,
  slotIndex,
} from "../../../../supabase/functions/_shared/timeSlots.ts";
import { SERIES_COLORS } from "./chartStyle";
import { MetricTile } from "./parts";

const ALL = "all";
const show = (v: number | null, suffix = "%") => (v === null ? "–" : `${v}${suffix}`);

/** Overview › Booking times: when people book, by day of the week and part of the day. */
export function BookingTimesBoard({ range }: { range: DateRange }) {
  const [category, setCategory] = useState<SessionCategory | "all">("all");
  const [who, setWho] = useState<DemandWho>("all");
  const { data, error, isPending, isFetching, refetch } = useAdminDemand(demandQuery(range, category, who));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="times-type" className="text-xs">
            Session type
          </Label>
          <Select value={category} onValueChange={(v) => setCategory(v as SessionCategory | "all")}>
            <SelectTrigger id="times-type" className="h-9 w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All types</SelectItem>
              {SESSION_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="times-who" className="text-xs">
            Booked by
          </Label>
          <Select value={who} onValueChange={(v) => setWho(v as DemandWho)}>
            <SelectTrigger id="times-who" className="h-9 w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Anyone (clients and team)</SelectItem>
              <SelectItem value="clients">Clients themselves</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {isFetching && !isPending && (
          <span className="flex items-center gap-1 pb-2 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Updating…
          </span>
        )}
      </div>

      {error && !data ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load the booking times</AlertTitle>
          <AlertDescription className="mt-2 space-y-3">
            <p>{error.message}</p>
            {error.retryable && (
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                <RefreshCw className="mr-2 h-3 w-3" /> Try again
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : isPending || !data ? (
        <div className="space-y-4" role="status" aria-label="Loading booking times">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : data.demand.total === 0 ? (
        <Card className="border-border/50">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No sessions were booked in this period{who === "clients" ? " by clients themselves" : ""}.
          </CardContent>
        </Card>
      ) : (
        <BookingTimesBody demand={data.demand} />
      )}
    </div>
  );
}

export function BookingTimesBody({ demand }: { demand: DemandReport }) {
  const top = topSlots(demand.cells, 3);
  const busiestDay = [...demand.byDay].sort((a, b) => b.bookings - a.bookings)[0]!;
  const evening = demand.byPart.find((p) => p.part === "evening")!;
  const max = Math.max(...demand.cells.map((c) => c.bookings));
  const typeMax = Math.max(...demand.dayTypes.map((d) => d.perDay));
  const ranked = [...demand.dayTypes].sort((a, b) => b.perDay - a.perDay);

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricTile
          label="Most booked time"
          value={top[0] ? slotName(top[0].day, top[0].part) : "–"}
          detail={top[0] ? `${show(top[0].share)} of bookings` : undefined}
        />
        <MetricTile label="Busiest day" value={dayName(busiestDay.day)} detail={`${show(busiestDay.share)} of bookings`} />
        <MetricTile label="Evenings (from 5pm)" value={show(evening.share)} detail={`${evening.bookings} sessions`} />
        <MetricTile
          label="Weekends"
          value={show(demand.weekendShare)}
          detail={`${demand.total} sessions booked in all`}
        />
      </div>

      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg font-heading">When sessions are booked for</CardTitle>
          <CardDescription>
            Sessions booked in this period, by the day and time they take place (Irish time). Darker means more bookings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-1 text-sm">
              <caption className="sr-only">Sessions booked by day of the week and part of the day</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-36" />
                  {WEEKDAYS.map((d, day) => (
                    <th key={d} scope="col" className="pb-1 text-center text-xs font-medium text-muted-foreground">
                      {d}
                      {day >= 5 && <span className="sr-only"> (weekend)</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PARTS_OF_DAY.map((part) => (
                  <tr key={part}>
                    <th scope="row" className="pr-2 text-left align-middle font-normal">
                      <span className="block text-sm font-medium">{PART_LABELS[part]}</span>
                      <span className="block text-xs text-muted-foreground">{PART_HOURS[part]}</span>
                    </th>
                    {WEEKDAYS.map((d, day) => {
                      const cell = demand.cells[slotIndex(day, part)]!;
                      const h = heat(cell.bookings, max);
                      return (
                        <td
                          key={d}
                          className="h-14 rounded-md text-center align-middle tabular-nums"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${SERIES_COLORS[0]} ${Math.round(8 + h * 82)}%, transparent)`,
                            color: h > 0.55 ? "white" : undefined,
                          }}
                          title={`${slotName(day, part)}: ${cell.bookings} sessions (${show(cell.share)})`}
                        >
                          <span className="block font-semibold">{cell.bookings}</span>
                          <span className="block text-[11px] opacity-80">{show(cell.share)}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {top.length > 0 && (
            <p className="text-sm">
              Most booked: {top.map((c) => `${slotName(c.day, c.part)} (${show(c.share)})`).join(", ")}.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg font-heading">Weekdays and weekends</CardTitle>
          <CardDescription>
            Sessions per calendar day, so the 5 weekdays and 2 weekend days compare fairly. Busiest first.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {ranked.map((d) => (
            <div key={`${d.type}-${d.part}`} className="flex items-center gap-3 text-sm">
              <span className="w-44 shrink-0">{dayTypeLabel(d.type, d.part)}</span>
              <div className="h-3 flex-1 rounded-full bg-muted">
                <div
                  className="h-3 rounded-full"
                  style={{
                    width: `${heat(d.perDay, typeMax) * 100}%`,
                    backgroundColor: SERIES_COLORS[DAY_TYPES.indexOf(d.type)],
                  }}
                />
              </div>
              <span className="w-40 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">{d.perDay} a day</span> · {d.bookings} ({show(d.share)})
              </span>
            </div>
          ))}
          <p className="pt-2 text-xs text-muted-foreground">
            Bookings can only land where a therapist had an open time, so quiet slots may be short of availability
            rather than unpopular. Availability › Availability vs bookings sets these against open times. Therapy and
            assessments only; free consultations and cancelled sessions are left out
            {demand.undated > 0 ? `, as are ${demand.undated} session(s) with no booking date in Acuity` : ""}.
          </p>
        </CardContent>
      </Card>
    </>
  );
}
