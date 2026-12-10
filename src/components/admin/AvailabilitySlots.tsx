import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { slotName } from "@/lib/bookingTimes";
import type { SlotComparison } from "../../../supabase/functions/admin-availability/logic.ts";
import {
  type Balance,
  PARTS_OF_DAY,
  PART_HOURS,
  PART_LABELS,
  WEEKDAYS,
  dayTypeLabel,
  slotIndex,
} from "../../../supabase/functions/_shared/timeSlots.ts";
import { SERIES_COLORS } from "./analytics/chartStyle";

const show = (v: number | null) => (v === null ? "–" : `${v}%`);
/** Bookings' share minus open times' share, in points. */
const gap = (c: { demandShare: number | null; supplyShare: number | null }) => (c.demandShare ?? 0) - (c.supplyShare ?? 0);

const BALANCE: Record<Balance, { label: string; badge: string; cell: string }> = {
  short: {
    label: "Short of times",
    badge: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300",
    cell: "bg-red-50 dark:bg-red-950/60",
  },
  balanced: {
    label: "Balanced",
    badge: "border-border bg-muted text-muted-foreground",
    cell: "bg-muted/40",
  },
  plenty: {
    label: "Plenty of times",
    badge: "border-green-200 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-950 dark:text-green-300",
    cell: "bg-green-50 dark:bg-green-950/60",
  },
};

function BalanceBadge({ balance }: { balance: Balance | null }) {
  if (!balance) return null;
  return (
    <Badge variant="outline" className={BALANCE[balance].badge}>
      {BALANCE[balance].label}
    </Badge>
  );
}

/** Availability › Availability vs bookings: open times against the times clients book. */
export function AvailabilitySlots({ slots }: { slots: SlotComparison | null }) {
  if (!slots) {
    return (
      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg font-heading">Open times vs most-booked times</CardTitle>
          <CardDescription>
            Open times by day of the week and time of day are recorded from the next morning snapshot onwards. Overview ›
            Booking times already shows when sessions are booked for.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const ranked = [...slots.dayTypes].sort((a, b) => (b.demandShare ?? 0) - (a.demandShare ?? 0));
  const short = slots.cells
    .filter((c) => c.balance === "short")
    .sort((a, b) => gap(b) - gap(a));
  const plenty = slots.cells
    .filter((c) => c.balance === "plenty")
    .sort((a, b) => gap(a) - gap(b));

  return (
    <Card className="border-border/50">
      <CardHeader className="pb-2">
        <CardTitle className="text-lg font-heading">Open times vs most-booked times</CardTitle>
        <CardDescription>
          Each time slot's share of open times (next 14 days,{" "}
          {slots.fromLatestOnly
            ? "latest snapshot"
            : `summed over ${slots.snapshotDays} morning snapshot${slots.snapshotDays === 1 ? "" : "s"} in this period`}
          ) against its share of sessions booked in this period. Most booked first.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {slots.demandTotal === 0 ? (
          <p className="text-sm text-muted-foreground">No sessions were booked in this period to compare with.</p>
        ) : (
          <>
            <div className="space-y-3">
              {ranked.map((row) => (
                <div key={`${row.type}-${row.part}`} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{dayTypeLabel(row.type, row.part)}</p>
                    <span className="text-xs text-muted-foreground">{PART_HOURS[row.part]}</span>
                    <BalanceBadge balance={row.balance} />
                  </div>
                  {[
                    { label: "Booked", share: row.demandShare, n: row.demand, color: SERIES_COLORS[1] },
                    { label: "Open times", share: row.supplyShare, n: row.supply, color: SERIES_COLORS[0] },
                  ].map((bar) => (
                    <div key={bar.label} className="flex items-center gap-3 text-xs">
                      <span className="w-20 text-muted-foreground">{bar.label}</span>
                      <div className="h-2.5 flex-1 rounded-full bg-muted">
                        <div className="h-2.5 rounded-full" style={{ width: `${bar.share ?? 0}%`, backgroundColor: bar.color }} />
                      </div>
                      <span className="w-24 text-right tabular-nums">
                        {show(bar.share)} ({bar.n})
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>

            {(short.length > 0 || plenty.length > 0) && (
              <div className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
                {short.length > 0 && (
                  <p>
                    <span className="font-medium">Short of times:</span>{" "}
                    {short
                      .slice(0, 4)
                      .map((c) => `${slotName(c.day, c.part)} (${show(c.demandShare)} of bookings, ${show(c.supplyShare)} of open times)`)
                      .join("; ")}
                    . Adding hours here is most likely to turn into bookings.
                  </p>
                )}
                {plenty.length > 0 && (
                  <p>
                    <span className="font-medium">More open times than bookings:</span>{" "}
                    {plenty
                      .slice(0, 4)
                      .map((c) => slotName(c.day, c.part))
                      .join(", ")}
                    .
                  </p>
                )}
              </div>
            )}

            <details className="group">
              <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
                By day of the week
              </summary>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[680px] border-separate border-spacing-1 text-xs">
                  <caption className="sr-only">
                    Share of bookings and share of open times by day of the week and part of the day
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col" className="w-28" />
                      {WEEKDAYS.map((d) => (
                        <th key={d} scope="col" className="pb-1 text-center font-medium text-muted-foreground">
                          {d}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {PARTS_OF_DAY.map((part) => (
                      <tr key={part}>
                        <th scope="row" className="pr-2 text-left text-sm font-medium">
                          {PART_LABELS[part]}
                        </th>
                        {WEEKDAYS.map((d, day) => {
                          const cell = slots.cells[slotIndex(day, part)]!;
                          return (
                            <td
                              key={d}
                              className={`rounded-md px-1 py-2 text-center tabular-nums ${cell.balance ? BALANCE[cell.balance].cell : ""}`}
                              title={`${slotName(day, part)}: ${cell.demand} booked (${show(cell.demandShare)}), ${cell.supply} open times (${show(cell.supplyShare)})${cell.balance ? `. ${BALANCE[cell.balance].label}` : ""}`}
                            >
                              <span className="block font-semibold">{show(cell.demandShare)}</span>
                              <span className="block text-muted-foreground">{show(cell.supplyShare)} open</span>
                              {cell.balance && cell.balance !== "balanced" && (
                                <span className="sr-only">{BALANCE[cell.balance].label}</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-muted-foreground">
                  Top: share of bookings. Below: share of open times. Red = short of times, green = more open times than
                  bookings.
                </p>
              </div>
            </details>

            <p className="text-xs text-muted-foreground">
              "Short of times" means bookings take a clearly bigger share than open times: a quarter more, and at least 5
              points for the rows above or 2 points for a single day's slot.
              Bookings can only land on open times, so a slot that is often full can look less popular than it is: the
              real demand there is likely higher still.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
