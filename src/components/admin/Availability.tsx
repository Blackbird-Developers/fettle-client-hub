import { useMemo, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AvailabilityInsights } from "./AvailabilityInsights";
import { useTherapistDirectory } from "@/hooks/useTherapistDirectory";
import { type StaffService, createLimiter, findOpenDays, therapistsForService } from "@/lib/booking/staffAvailability";
import {
  type TimeOfDayFilter,
  dublinDateKey,
  formatLongDate,
  formatShortDate,
  formatSlotTime,
  parseSlotTime,
} from "@/lib/booking/time";

const SERVICES: { id: StaffService; label: string }[] = [
  { id: "individual", label: "Individual" },
  { id: "couples", label: "Couples" },
  { id: "youth", label: "Youth" },
  { id: "psychologist", label: "Psychologist consultation" },
];

const TIMES_OF_DAY: { id: TimeOfDayFilter; label: string }[] = [
  { id: "any", label: "Any time" },
  { id: "morning", label: "Mornings (before 12pm)" },
  { id: "afternoon", label: "Afternoons (12pm–5pm)" },
  { id: "evening", label: "Evenings (from 5pm)" },
];

// Acuity limits how many calls we can make at once, and clients booking share that limit.
const limited = createLimiter(4);

/**
 * Admin Availability: who's free now (live from Acuity), and availability
 * over time next to bookings (recorded each morning).
 */
export function Availability() {
  return (
    <Tabs defaultValue="now" className="space-y-4">
      <TabsList>
        <TabsTrigger value="now">Who's free now</TabsTrigger>
        <TabsTrigger value="insights">Availability vs bookings</TabsTrigger>
      </TabsList>
      <TabsContent value="now">
        <AvailabilityLookup />
      </TabsContent>
      <TabsContent value="insights">
        <AvailabilityInsights />
      </TabsContent>
    </Tabs>
  );
}

/** Each therapist's next open times, without opening a booking page. */
function AvailabilityLookup() {
  const directory = useTherapistDirectory();
  const queryClient = useQueryClient();
  const [service, setService] = useState<StaffService>("individual");
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDayFilter>("any");
  const [date, setDate] = useState("");
  const [count, setCount] = useState(3);
  const [search, setSearch] = useState("");
  const today = dublinDateKey(new Date());

  const therapists = useMemo(() => {
    const q = search.trim().toLowerCase();
    return therapistsForService(directory.therapists, service, directory.publicTypeIds).filter((t) =>
      t.name.toLowerCase().includes(q)
    );
  }, [directory.therapists, directory.publicTypeIds, service, search]);

  const results = useQueries({
    queries: therapists.map(({ source }) => ({
      queryKey: ["staff-availability", String(source.typeId), source.calendarId, timeOfDay, date, date ? 1 : count],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        limited(() => findOpenDays(source, { count, filter: timeOfDay, date: date || null }), signal),
      staleTime: 2 * 60_000,
      retry: 1,
    })),
  });

  // Soonest first; then still loading, then nothing open.
  const rows = therapists
    .map((therapist, i) => {
      const first = results[i].data?.days[0]?.times[0];
      const rank = first ? parseSlotTime(first).getTime() : results[i].isLoading ? Number.MAX_VALUE : Infinity;
      return { therapist, result: results[i], rank };
    })
    .sort((a, b) => (a.rank === b.rank ? a.therapist.name.localeCompare(b.therapist.name) : a.rank < b.rank ? -1 : 1));
  const checked = results.filter((r) => !r.isLoading).length;
  const free = results.filter((r) => r.data?.days.length).length;
  const fetching = results.some((r) => r.isFetching);
  const checkedAt = results.reduce((min, r) => (r.dataUpdatedAt ? Math.min(min, r.dataUpdatedAt) : min), Infinity);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Therapist availability</CardTitle>
        <CardDescription>
          The same open times clients see when booking, in Irish time. Looking here isn't counted in the booking funnel.
          Therapists not taking new bookings aren't listed.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="availability-service">Service</Label>
            <Select value={service} onValueChange={(v) => setService(v as StaffService)}>
              <SelectTrigger id="availability-service" className="w-[210px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SERVICES.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="availability-time">Time of day</Label>
            <Select value={timeOfDay} onValueChange={(v) => setTimeOfDay(v as TimeOfDayFilter)}>
              <SelectTrigger id="availability-time" className="w-[210px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIMES_OF_DAY.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="availability-date">On a date (optional)</Label>
            <div className="flex items-center gap-1">
              <Input
                id="availability-date"
                type="date"
                min={today}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-[160px]"
              />
              {date && (
                <Button variant="ghost" size="icon" aria-label="Clear date" onClick={() => setDate("")}>
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
          {!date && (
            <div className="space-y-1">
              <Label htmlFor="availability-count">Show</Label>
              <Select value={String(count)} onValueChange={(v) => setCount(Number(v))}>
                <SelectTrigger id="availability-count" className="w-[170px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="3">Next 3 open days</SelectItem>
                  <SelectItem value="7">Next 7 open days</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search therapist"
              className="pl-8"
              aria-label="Search therapist"
            />
          </div>
        </div>

        {directory.error ? (
          <div className="flex items-center gap-3 text-sm" role="alert">
            <p>We couldn't load the therapists.</p>
            <Button variant="outline" size="sm" onClick={directory.refetch}>
              Try again
            </Button>
          </div>
        ) : directory.loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading therapists…
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground" role="status">
                {checked < therapists.length
                  ? `Checked ${checked} of ${therapists.length} therapists…`
                  : `${free} of ${therapists.length} therapists have times${date ? ` on ${formatLongDate(date)}` : ""}.`}
                {Number.isFinite(checkedAt) &&
                  ` Checked at ${new Date(checkedAt).toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit" })}.`}
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={fetching}
                onClick={() => void queryClient.invalidateQueries({ queryKey: ["staff-availability"] })}
              >
                <RefreshCw className={`mr-2 h-4 w-4 ${fetching ? "animate-spin" : ""}`} /> Refresh
              </Button>
            </div>
            {therapists.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">No therapists match.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Therapist</TableHead>
                      <TableHead>Open times</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(({ therapist, result }) => (
                      <TableRow key={therapist.id}>
                        <TableCell className="align-top font-medium">{therapist.name}</TableCell>
                        <TableCell>
                          {result.isLoading ? (
                            <span className="text-sm text-muted-foreground">Checking…</span>
                          ) : result.isError ? (
                            <span className="text-sm">
                              Couldn't load.{" "}
                              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => void result.refetch()}>
                                Try again
                              </Button>
                            </span>
                          ) : (
                            <div className="space-y-1 text-sm">
                              {result.data?.days.map((d) => (
                                <p key={d.date}>
                                  <span className="font-medium">{formatShortDate(d.date)}:</span>{" "}
                                  {d.times.map(formatSlotTime).join(", ")}
                                </p>
                              ))}
                              {result.data?.truncated ? (
                                <p className="text-muted-foreground">
                                  Only the first 10 open days were checked. Pick a date to look further ahead.
                                </p>
                              ) : (
                                !result.data?.days.length && <p className="text-muted-foreground">No open times</p>
                              )}
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
