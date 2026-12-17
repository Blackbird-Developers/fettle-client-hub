import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CalendarX, Search } from "lucide-react";
import {
  useBulkUpdateFollowups,
  useContactOutcomesAvailable,
  useCustomerFollowups,
  useCustomerInsights,
  useProgressionPeriod,
} from "@/hooks/useAdmin";
import { rowKey, useContactTab } from "@/hooks/useContactTab";
import { ContactTabs } from "./ContactTabs";
import { contactEmptyMessage } from "@/lib/contactOutcomes";
import { headerCheckboxState, pruneSelection, toggleAllVisible, toggleSelected } from "@/lib/bulkFollowups";
import { followupsSince, wasContactedBefore } from "@/lib/contactSince";
import { indexFollowups, isMissingTableError } from "@/lib/customerFollowups";
import { todayInDublin } from "@/lib/adminAnalytics";
import { type DatePresetId, addDays, presetValue } from "@/lib/datePresets";
import { useSharedAdminDates } from "@/hooks/useSharedAdminDates";
import { BulkActionBar } from "./BulkActionBar";
import { DateRangePicker, type DateRangeValue } from "./DateRangePicker";
import { FollowupActions } from "./FollowupActions";
import { daysAgoLabel, formatDate, formatDateTime, matchesSearch } from "@/lib/customerInsights";
import { initialSearchFromUrl } from "@/lib/salesTasks";
import {
  type ProgressionRow,
  GRADE_ORDER,
  sessionOrdinal,
} from "../../../supabase/functions/admin-customer-insights/logic.ts";
import {
  CustomerCell,
  DataIssuesPanel,
  GradeBadge,
  GradeLegend,
  InsightsError,
  InsightsHeader,
  InsightsLoading,
  PortalStatusBadge,
  SortableHead,
  type SortDirection,
  StatTile,
} from "./CustomerInsightsShared";

type SortKey = "grade" | "name" | "fromSession";

// The live window is 30 days, so the presets stop there.
const PROGRESSION_PRESETS: readonly DatePresetId[] = ["today", "yesterday", "thisWeek", "lastWeek", "last7", "last14", "last28", "last30"];
/** Comparisons can reach back before the live window. */
const COMPARE_MIN = "2010-01-01";

// Unverified rows have no grade and always sort after graded ones.
const gradeRank = (row: ProgressionRow) => (row.grade ? GRADE_ORDER[row.grade] : 99);

const COMPARATORS: Record<SortKey, (a: ProgressionRow, b: ProgressionRow) => number> = {
  grade: (a, b) => gradeRank(a) - gradeRank(b) || b.daysSinceFromSession - a.daysSinceFromSession,
  name: (a, b) => (a.name ?? "").localeCompare(b.name ?? ""),
  fromSession: (a, b) => a.daysSinceFromSession - b.daysSinceFromSession,
};

/** Acuity appointment type; long names wrap rather than stretch the table. */
function SessionTypeLabel({ type }: { type: string | null }) {
  if (!type) return null;
  return (
    <p className="max-w-[220px] whitespace-normal break-words text-xs leading-snug text-muted-foreground">
      {type}
    </p>
  );
}

function NextSessionCell({ row }: { row: ProgressionRow }) {
  switch (row.nextSessionStatus) {
    case "completed":
      return (
        <div className="whitespace-nowrap">
          <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">
            Completed
          </Badge>
          <p className="mt-1 text-xs text-muted-foreground">{formatDate(row.nextSessionAt)}</p>
          <SessionTypeLabel type={row.nextSessionType} />
        </div>
      );
    case "booked":
      return (
        <div className="whitespace-nowrap">
          <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200">
            Booked
          </Badge>
          <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(row.nextSessionAt)}</p>
          <SessionTypeLabel type={row.nextSessionType} />
        </div>
      );
    default:
      return (
        <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">
          Not booked
        </Badge>
      );
  }
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Session N → N+1" progression; `fromSession` = N (1 = first to second). */
export function SessionProgression({ fromSession }: { fromSession: number }) {
  const { data, error, isLoading, isFetching, refetch } = useCustomerInsights();
  const followups = useCustomerFollowups();
  const savedFollowups = useMemo(() => indexFollowups(followups.data ?? []), [followups.data]);
  // Why the Actions buttons are disabled, if they are.
  const followupsUnavailable = followups.isPending
    ? "Loading follow-ups…"
    : followups.isError
      ? isMissingTableError(followups.error)
        ? "Available once the follow-ups database update is deployed"
        : "Couldn't load follow-ups. Refresh the page to try again."
      : null;
  const outcomesCheck = useContactOutcomesAvailable();
  const outcomesUnavailable = outcomesCheck.isPending
    ? "Loading…"
    : outcomesCheck.isError
      ? isMissingTableError(outcomesCheck.error)
        ? "Outcomes are available once the contact-outcomes database update is deployed"
        : "Couldn't load contact outcomes. Refresh the page to try again."
      : null;
  const today = todayInDublin();
  const earliestDay = addDays(today, -(data?.activeWindowDays ?? 30) + 1);
  // The dates (and comparison) are shared with the other tabs and report pages.
  const [sharedDates, setDateRange] = useSharedAdminDates({ today, min: earliestDay, presets: PROGRESSION_PRESETS });
  const dateRange: DateRangeValue = sharedDates ?? presetValue("last30", today, earliestDay);
  const [search, setSearch] = useState(initialSearchFromUrl);
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: "grade",
    direction: "asc",
  });

  const view = data?.progression.find((v) => v.fromSession === fromSession);
  const from = sessionOrdinal(fromSession);
  const next = sessionOrdinal(fromSession + 1);
  const fromLabel = fromSession === 1 ? "first-ever" : from;

  // The server currently supplies the latest active window, so the picker is
  // constrained to dates for which this view has complete data.
  const inPeriod = useMemo(() => {
    const all = view?.rows ?? [];
    return all.filter((row) => {
      // The server calculates this in the same reporting clock as its active
      // window, avoiding UTC-midnight shifts in the appointment timestamp.
      const day = addDays(today, -row.daysSinceFromSession);
      return day >= dateRange.range.from && day <= dateRange.range.to;
    });
  }, [view, today, dateRange.range.from, dateRange.range.to]);

  // Only contact since the session each row is about.
  const followupsByKey = useMemo(
    () => followupsSince(view?.rows ?? [], rowKey, (row) => ({ at: row.fromSessionAt }), savedFollowups),
    [view, savedFollowups]
  );

  const searched = useMemo(() => {
    const compare = COMPARATORS[sort.key];
    return inPeriod
      .filter((row) => matchesSearch(row, search))
      .sort((a, b) => (sort.direction === "asc" ? compare(a, b) : compare(b, a)));
  }, [inPeriod, search, sort]);
  const contact = useContactTab(searched, rowKey, followupsByKey, !followups.isPending);
  const rows = contact.rows;

  // Selected customer keys. Only ever rows currently shown: anything a search,
  // period change or refresh hides is dropped. Sorting keeps the selection.
  const bulk = useBulkUpdateFollowups();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const headerCheckboxRef = useRef<HTMLButtonElement>(null);
  const visibleKeys = useMemo(() => rows.map((row) => row.key), [rows]);
  useEffect(() => {
    setSelected((current) => pruneSelection(current, visibleKeys));
  }, [visibleKeys]);
  const selectedKeys = visibleKeys.filter((key) => selected.has(key));
  const nameByKey = useMemo(() => new Map(rows.map((row) => [row.key, row.name])), [rows]);
  const phoneByKey = useMemo(() => new Map(rows.map((row) => [row.key, row.phone])), [rows]);

  // When everything saves, the bar (and the button that opened any dialog)
  // goes away with the selection, so focus moves to the header checkbox once
  // it's enabled again.
  const [refocusHeader, setRefocusHeader] = useState(false);
  useEffect(() => {
    if (refocusHeader && !bulk.isPending) {
      headerCheckboxRef.current?.focus();
      setRefocusHeader(false);
    }
  }, [refocusHeader, bulk.isPending]);

  const onBulkFinished = (failedKeys: string[]) => {
    setSelected(new Set(failedKeys));
    if (failedKeys.length === 0) setRefocusHeader(true);
  };

  const onSort = (key: SortKey) =>
    setSort((current) => ({
      key,
      direction: current.key === key && current.direction === "asc" ? "desc" : "asc",
    }));

  const comparison = useProgressionPeriod(dateRange.compare?.range ?? null, fromSession);

  if (isLoading) return <InsightsLoading source="admin-customer-insights" />;
  if (error || !data) {
    return error ? <InsightsError error={error} onRetry={() => refetch()} /> : null;
  }

  // An older insights function only returns Session 1–2.
  if (!view) {
    return (
      <div className="space-y-6 animate-fade-in">
        <InsightsHeader data={data} isFetching={isFetching} onRefresh={() => refetch()} />
        <Card className="border-border/50">
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
            <CalendarX className="h-8 w-8" />
            <p className="text-sm">
              This view will appear once the latest data update is deployed.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Headline figures count customers whose session number is confirmed.
  const verified = inPeriod.filter((row) => row.historyStatus === "verified");
  const progressed = verified.filter((row) => row.nextSessionStatus !== "none").length;
  const notBooked = verified.length - progressed;
  const unverified = inPeriod.length - verified.length;
  const conversion = verified.length > 0 ? Math.round((progressed / verified.length) * 100) : 0;
  const compared = comparison.data?.totals;
  // No comparison picked: nothing to load (a switched-off query still counts as pending).
  const comparisonHint = !dateRange.compare
    ? null
    : comparison.isPending
      ? "Loading comparison…"
      : comparison.error
        ? "Comparison unavailable"
        : null;

  const headerState = headerCheckboxState(visibleKeys, selected);

  return (
    // Extra bottom space while the selection bar is up, so it never covers the last rows.
    <div className={`space-y-6 animate-fade-in ${selectedKeys.length > 0 ? "pb-24" : ""}`}>
      <InsightsHeader data={data} isFetching={isFetching} onRefresh={() => refetch()} />

      <DateRangePicker
        id={`progression-${fromSession}-dates`}
        value={dateRange}
        onChange={setDateRange}
        today={today}
        min={earliestDay}
        compareMin={COMPARE_MIN}
        presets={PROGRESSION_PRESETS}
      />

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <StatTile
          label={
            fromSession === 1
              ? "First-time customers"
              : `Had their ${from} session`
          }
          value={String(verified.length)}
          hint={compared ? `${compared.cohort} in comparison period` : comparisonHint ?? undefined}
        />
        <StatTile
          label={`Progressed to a ${next} session`}
          value={`${conversion}%`}
          hint={
            compared
              ? `${progressed} completed or booked · comparison ${Math.round((compared.rate ?? 0) * 100)}%`
              : comparisonHint ?? `${progressed} completed or booked`
          }
        />
        <StatTile
          label={`No ${next} session booked`}
          value={String(notBooked)}
          hint={compared ? `${compared.notBooked} in comparison period` : comparisonHint ?? undefined}
        />
        <StatTile
          label="Unable to verify"
          value={String(unverified)}
          hint={compared ? `${compared.unverified} in comparison period; not included in rates` : "Not included in the rates"}
        />
      </div>

      <DataIssuesPanel data={data} />

      <Card className="border-border/50">
        <CardHeader className="space-y-3">
          <div>
            <CardTitle className="text-lg font-heading">
              {capitalize(from)}-to-{next}-session progression
            </CardTitle>
            <CardDescription>
              Customers whose {fromLabel} session was in the selected date range, and whether
              they've completed or booked a {next} one. Intro calls, therapy, assessments and
              psychiatry all count as sessions; free consultations don't.
            </CardDescription>
          </div>
          <GradeLegend legend={view?.legend ?? []} />
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email or phone"
                className="pl-8"
                aria-label="Search customers"
              />
            </div>
          </div>
          <ContactTabs tab={contact.tab} counts={contact.counts} onChange={contact.setTab} moved={contact.moved} />
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
              <CalendarX className="h-8 w-8" />
              <p className="text-sm">
                {searched.length > 0
                  ? contactEmptyMessage(contact.tab)
                  : search
                  ? "No customers match your search."
                  : fromSession === 1
                    ? "No first-time customers in the selected date range."
                    : `No customers had their ${from} session in the selected date range.`}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 pr-0">
                    <Checkbox
                      ref={headerCheckboxRef}
                      checked={headerState}
                      onCheckedChange={() => setSelected(toggleAllVisible(visibleKeys, selected))}
                      disabled={bulk.isPending}
                      aria-label={
                        headerState === true
                          ? `Deselect all ${rows.length} shown customers`
                          : `Select all ${rows.length} shown customers`
                      }
                    />
                  </TableHead>
                  <SortableHead label="Priority" sortKey="grade" sort={sort} onSort={onSort} />
                  <SortableHead label="Customer" sortKey="name" sort={sort} onSort={onSort} />
                  <SortableHead
                    label={`${capitalize(from)} session`}
                    sortKey="fromSession"
                    sort={sort}
                    onSort={onSort}
                  />
                  <TableHead>{capitalize(next)} session</TableHead>
                  <TableHead>Portal account</TableHead>
                  <TableHead>Follow-up</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.key}
                    data-state={selected.has(row.key) ? "selected" : undefined}
                    className="data-[state=selected]:bg-primary/5"
                  >
                    <TableCell className="w-10 pr-0">
                      <Checkbox
                        checked={selected.has(row.key)}
                        onCheckedChange={() => setSelected(toggleSelected(selected, row.key))}
                        disabled={bulk.isPending}
                        aria-label={`Select ${row.name ?? "unnamed customer"}`}
                      />
                    </TableCell>
                    <TableCell>
                      <GradeBadge grade={row.grade} reason={row.gradeReason} />
                    </TableCell>
                    <TableCell>
                      <CustomerCell name={row.name} email={row.email} phone={row.phone} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <p>{formatDate(row.fromSessionAt)}</p>
                      <p className="text-xs text-muted-foreground">
                        {daysAgoLabel(row.daysSinceFromSession)}
                      </p>
                      <SessionTypeLabel type={row.fromSessionType} />
                      {row.historyStatus === "unverified" && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge
                              variant="outline"
                              className="mt-1 cursor-help bg-amber-50 text-amber-700 border-amber-200"
                            >
                              Unable to verify
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent>
                            {row.historyNote} — this may not be their {fromLabel} session.
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </TableCell>
                    <TableCell>
                      <NextSessionCell row={row} />
                    </TableCell>
                    <TableCell>
                      <PortalStatusBadge status={row.portalStatus} />
                    </TableCell>
                    <TableCell>
                      <FollowupActions
                        customerKey={row.key}
                        customerName={row.name}
                        followup={followupsByKey.get(row.key)}
                        contactedBefore={wasContactedBefore(savedFollowups.get(row.key), followupsByKey.get(row.key))}
                        unavailable={followupsUnavailable}
                        outcomesUnavailable={outcomesUnavailable}
                        acuityBooked={row.nextSessionStatus !== "none"}
                        customerPhone={row.phone}
                        source="progression"
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {rows.length > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing {rows.length} of {inPeriod.length} customers
              {selectedKeys.length > 0 && ` · ${selectedKeys.length} selected`}
            </p>
          )}
        </CardContent>
      </Card>

      {selectedKeys.length > 0 && (
        <BulkActionBar
          selectedKeys={selectedKeys}
          visibleCount={rows.length}
          followupsByKey={followupsByKey}
          contactedBefore={(key) => wasContactedBefore(savedFollowups.get(key), followupsByKey.get(key))}
          nameByKey={nameByKey}
          phoneByKey={phoneByKey}
          source="progression"
          unavailable={followupsUnavailable}
          outcomesUnavailable={outcomesUnavailable}
          bulk={bulk}
          onClear={() => {
            setSelected(new Set());
            headerCheckboxRef.current?.focus();
          }}
          onFinished={onBulkFinished}
        />
      )}
    </div>
  );
}
