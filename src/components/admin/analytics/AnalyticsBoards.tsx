import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, Info, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAdminAnalytics } from "@/hooks/useAdmin";
import { type DateRangeValue, DateRangePicker } from "@/components/admin/DateRangePicker";
import {
  type Board,
  type BoardSettings,
  BOARDS,
  CATEGORY_LABELS,
  BOARD_COMPARE_MIN,
  OVERVIEW_PRESETS,
  boardDateLimits,
  comparisonLabel,
  describeFilters,
  analyticsQuery,
  boardSettingsToSearch,
  formatFullDay,
  formatRange,
  readBoardSettings,
  todayInDublin,
  withSharedDates,
} from "@/lib/adminAnalytics";
import { useSharedAdminDates } from "@/hooks/useSharedAdminDates";
import {
  type SessionCategory,
  SESSION_CATEGORIES,
  TRACKING_START,
  defaultGroupBy,
} from "../../../../supabase/functions/admin-analytics/logic.ts";
import { BookingTimesBoard } from "./BookingTimesBoard";
import { ConsultationsBoard } from "./ConsultationsBoard";
import { CustomersBoard } from "./CustomersBoard";
import { FunnelBoard } from "./FunnelBoard";
import { MarketingBoard } from "./MarketingBoard";
import { FirstThirtyDaysBoard } from "./FirstThirtyDaysBoard";
import { ProgressionBoard } from "./ProgressionBoard";

const SETTINGS_KEYS = [
  "board",
  "range",
  "from",
  "to",
  "group",
  "compare",
  "cfrom",
  "cto",
  "window",
  "basis",
  "returning",
  "type",
  "calendar",
];
const ALL = "all";

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString("en-IE", {
    timeZone: "Europe/Dublin",
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  });
}

function BoardsSkeleton() {
  return (
    <Card className="border-border/50" aria-label="Loading analytics">
      <CardContent className="space-y-4 p-6">
        <Skeleton className="h-5 w-48" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
      </CardContent>
    </Card>
  );
}

/** The Overview's analytics: shared controls, then the Progression, Customers, Free consultations, Booking funnel, Booking times, Marketing and First 30 days boards. */
export function AnalyticsBoards() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayInDublin();
  // With no dates in the URL, the dates last picked on a report page.
  const [sharedDates, shareDates] = useSharedAdminDates(boardDateLimits(today));
  const settings = useMemo(
    () => readBoardSettings(withSharedDates(searchParams, sharedDates), today),
    [searchParams, sharedDates, today]
  );
  // The funnel tab has its own data and filters; only the date range is shared.
  const isFunnel = settings.board === "funnel";
  // The marketing tab has its own data too, and shares the range, grouping
  // and comparison, but not the session filters.
  const isMarketing = settings.board === "marketing";
  // Free consultations: own data, own Day / Week / Month choice; shares the
  // range, comparison and conversion window.
  const isConsultations = settings.board === "consultations";
  // Booking times: own data and filters; shares the date range only.
  const isTimes = settings.board === "times";
  // First 30 days: own data; shares the date range only (whole months).
  const isValue = settings.board === "value";
  const { data, error, isPending, isFetching, refetch } = useAdminAnalytics(
    analyticsQuery(settings),
    !isFunnel && !isMarketing && !isConsultations && !isTimes && !isValue
  );
  const calendars = [...(data?.data.calendars ?? [])];
  // A calendar from a shared link that the list no longer has still shows.
  if (settings.filters.calendarId !== null && !calendars.some((c) => c.id === settings.filters.calendarId)) {
    calendars.push({ id: settings.filters.calendarId, name: `Calendar ${settings.filters.calendarId}` });
  }

  const update = (patch: Partial<BoardSettings>) => {
    const next = { ...settings, ...patch };
    if (patch.range && !next.groupByChosen) next.groupBy = defaultGroupBy(next.range);
    const search = new URLSearchParams(searchParams);
    SETTINGS_KEYS.forEach((key) => search.delete(key));
    boardSettingsToSearch(next).forEach((value, key) => search.set(key, value));
    setSearchParams(search, { replace: true });
  };

  const pickerValue: DateRangeValue = { preset: settings.preset, range: settings.range, compare: settings.compare };
  const compareLabel = comparisonLabel(settings.compare);

  return (
    <section aria-labelledby="analytics-title" className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h3 id="analytics-title" className="text-sm font-medium uppercase tracking-wide text-muted-foreground">
            Analytics
          </h3>
          <p className="text-sm text-foreground">{formatRange(settings.range)}</p>
          {!isFunnel && settings.range.from === TRACKING_START && (
            <p className="text-xs text-muted-foreground">Figures start on {formatFullDay(TRACKING_START)}.</p>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="analytics-dates" className="text-xs">
              Dates
            </Label>
            <DateRangePicker
              id="analytics-dates"
              value={pickerValue}
              onChange={(value) => {
                shareDates(value);
                update({ preset: value.preset, range: value.range, compare: value.compare });
              }}
              today={today}
              min={TRACKING_START}
              compareMin={BOARD_COMPARE_MIN}
              presets={OVERVIEW_PRESETS}
              clampPresets
            />
          </div>
          {!isFunnel && !isConsultations && !isTimes && !isValue && (
            <>
              <div className="space-y-1">
                <span id="analytics-group" className="block text-xs font-medium">
                  Group by
                </span>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  value={settings.groupBy}
                  onValueChange={(value) => value && update({ groupBy: value as BoardSettings["groupBy"], groupByChosen: true })}
                  aria-labelledby="analytics-group"
                >
                  <ToggleGroupItem value="week" className="h-9 text-xs">
                    Week
                  </ToggleGroupItem>
                  <ToggleGroupItem value="month" className="h-9 text-xs">
                    Month
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              {!isMarketing && (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="analytics-type" className="text-xs">
                      Session type
                    </Label>
                    <Select
                      value={settings.filters.category ?? ALL}
                      onValueChange={(value) =>
                        update({
                          filters: { ...settings.filters, category: value === ALL ? null : (value as SessionCategory) },
                        })
                      }
                    >
                      <SelectTrigger id="analytics-type" className="h-9 w-36">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All types</SelectItem>
                        {SESSION_CATEGORIES.map((category) => (
                          <SelectItem key={category} value={category}>
                            {CATEGORY_LABELS[category]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="analytics-calendar" className="text-xs">
                      Calendar
                    </Label>
                    <Select
                      value={settings.filters.calendarId === null ? ALL : String(settings.filters.calendarId)}
                      onValueChange={(value) =>
                        update({ filters: { ...settings.filters, calendarId: value === ALL ? null : Number(value) } })
                      }
                      disabled={!data && settings.filters.calendarId === null}
                    >
                      <SelectTrigger id="analytics-calendar" className="h-9 w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All calendars</SelectItem>
                        {calendars.map((calendar) => (
                          <SelectItem key={calendar.id} value={String(calendar.id)}>
                            {calendar.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <Tabs value={settings.board} onValueChange={(value) => update({ board: value as Board })} className="space-y-4">
        <TabsList>
          {BOARDS.map((board) => (
            <TabsTrigger key={board.id} value={board.id}>
              {board.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {isConsultations ? (
          <TabsContent value="consultations" className="mt-0">
            <ConsultationsBoard
              range={settings.range}
              compare={settings.compare}
              windowDays={settings.windowDays}
              onWindowChange={(windowDays) => update({ windowDays })}
            />
          </TabsContent>
        ) : isValue ? (
          <TabsContent value="value" className="mt-0">
            <FirstThirtyDaysBoard range={settings.range} />
          </TabsContent>
        ) : isTimes ? (
          <TabsContent value="times" className="mt-0">
            <BookingTimesBoard range={settings.range} />
          </TabsContent>
        ) : isFunnel ? (
          <TabsContent value="funnel" className="mt-0">
            <FunnelBoard range={settings.range} compare={settings.compare} />
          </TabsContent>
        ) : isMarketing ? (
          <TabsContent value="marketing" className="mt-0">
            <MarketingBoard range={settings.range} groupBy={settings.groupBy} compare={settings.compare} />
          </TabsContent>
        ) : isPending ? (
          <BoardsSkeleton />
        ) : error && !data ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Couldn't load the analytics</AlertTitle>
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
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
              <span>Data last updated: {formatUpdated(data.data.lastRefreshedAt)}</span>
              {settings.compare && <span>Compared with {formatRange(data.params.compareRange)}</span>}
              {describeFilters(data.params.filters, calendars) && (
                <span>Only {describeFilters(data.params.filters, calendars)} sessions</span>
              )}
              {isFetching && (
                <span className="flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  Updating…
                </span>
              )}
            </div>
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  Couldn't load the new settings, so these are the previous numbers. {error.message}
                </AlertDescription>
              </Alert>
            )}
            {!data.data.historyComplete && (
              <Alert>
                <Info className="h-4 w-4" />
                <AlertTitle>Still copying older appointments from Acuity</AlertTitle>
                <AlertDescription>
                  History is in from {data.data.historyFrom ? formatFullDay(data.data.historyFrom) : "the last 60 days"}{" "}
                  onwards. Until the rest arrives, some returning clients look new and some session numbers are too low.
                </AlertDescription>
              </Alert>
            )}
            <TabsContent value="progression" className="mt-0">
              <ProgressionBoard data={data} compareLabel={compareLabel} onWindowChange={(windowDays) => update({ windowDays })} />
            </TabsContent>
            <TabsContent value="customers" className="mt-0">
              <CustomersBoard
                data={data}
                compareLabel={compareLabel}
                onBasisChange={(basis) => update({ basis })}
                onReturningChange={(returning) => update({ returning })}
              />
            </TabsContent>
          </div>
        ) : null}
      </Tabs>
    </section>
  );
}
