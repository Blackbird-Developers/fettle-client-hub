import { useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AlertTriangle, Mail, Package, Phone, Search } from "lucide-react";
import { useBundles, useContactOutcomesAvailable, useCustomerFollowups } from "@/hooks/useAdmin";
import { rowKey, useContactTab } from "@/hooks/useContactTab";
import { followupsSince, wasContactedBefore } from "@/lib/contactSince";
import { indexFollowups, isMissingTableError } from "@/lib/customerFollowups";
import { daysAgoLabel, formatDate, formatDateTime, matchesSearch } from "@/lib/customerInsights";
import { initialSearchFromUrl } from "@/lib/salesTasks";
import {
  type BundleRow,
  type BundleSegment,
  SEGMENT_LABELS,
  SEGMENT_ORDER,
} from "../../../supabase/functions/admin-bundles/logic.ts";
import { ContactTabs } from "./ContactTabs";
import { contactEmptyMessage } from "@/lib/contactOutcomes";
import { FollowupActions } from "./FollowupActions";
import { BundleTrendsChart } from "./BundleTrendsChart";
import { comparisonLabel, countChangeHint } from "@/lib/adminAnalytics";
import { LIST_PRESETS, type DayRange, dayInRange, formatDayRange, localDay, presetValue } from "@/lib/datePresets";
import { DateRangePicker } from "./DateRangePicker";
import { useSharedAdminDates } from "@/hooks/useSharedAdminDates";
import {
  InsightsError,
  InsightsHeader,
  InsightsLoading,
  PortalStatusBadge,
  StatTile,
} from "./CustomerInsightsShared";

const SEGMENT_STYLES: Record<BundleSegment, string> = {
  expiring: "bg-red-50 text-red-700 border-red-200",
  not_started: "bg-orange-50 text-orange-700 border-orange-200",
  stalled: "bg-amber-50 text-amber-700 border-amber-200",
  nearly_done: "bg-violet-50 text-violet-700 border-violet-200",
  on_track: "bg-green-50 text-green-700 border-green-200",
  used_up: "bg-muted text-muted-foreground border-border",
  expired: "bg-muted text-muted-foreground border-border",
};

/**
 * Bundles page: every session bundle (Acuity certificate) with credits used
 * and left, split into segments by what needs doing. Utilisation alone is
 * misleading (a bundle bought last week is at 0%), so the tabs come first.
 */
export function Bundles() {
  const { data, error, isLoading, isFetching, refetch } = useBundles();
  const followups = useCustomerFollowups();
  const savedFollowups = useMemo(() => indexFollowups(followups.data ?? []), [followups.data]);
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

  const [segment, setSegment] = useState<BundleSegment>("expiring");
  const [search, setSearch] = useState(initialSearchFromUrl);
  const today = localDay(new Date().toISOString());

  const allRows = useMemo(() => data?.bundles.rows ?? [], [data]);
  const firstDay = useMemo(
    () =>
      allRows.reduce((first, row) => {
        const day = row.purchasedAt ? localDay(row.purchasedAt) : first;
        return day < first ? day : first;
      }, today),
    [allRows, today]
  );
  // Bundles bought in this period; null = every bundle. The dates are shared
  // with the other report pages; "All time" means every bundle.
  const [sharedDates, setDates] = useSharedAdminDates({ today, min: firstDay, presets: LIST_PRESETS, clampPresets: true });
  const dates = sharedDates && sharedDates.preset !== "allTime" ? sharedDates : null;
  // Only contact since their last session (or buying the bundle, if none yet).
  const followupsByKey = useMemo(
    () => followupsSince(allRows, rowKey, (row) => ({ at: row.lastSessionAt ?? row.purchasedAt }), savedFollowups),
    [allRows, savedFollowups]
  );
  const boughtIn = (range: DayRange) =>
    allRows.filter((row) => dayInRange(row.purchasedAt && localDay(row.purchasedAt), range));
  const periodRows = useMemo(
    () => (dates ? allRows.filter((row) => dayInRange(row.purchasedAt && localDay(row.purchasedAt), dates.range)) : allRows),
    [allRows, dates]
  );
  const segmentRows = useMemo(
    () =>
      periodRows
        .filter((row) => row.segment === segment)
        .filter((row) => matchesSearch(row, search) || row.code.toLowerCase().includes(search.trim().toLowerCase())),
    [periodRows, segment, search]
  );
  const contact = useContactTab(segmentRows, rowKey, followupsByKey, !followups.isPending);
  const rows = contact.rows;

  if (isLoading) return <InsightsLoading source="admin-bundles" />;
  if (error || !data) {
    return error ? <InsightsError error={error} onRetry={() => refetch()} /> : null;
  }

  const { totals, skipped } = data.bundles;
  // Segment counts follow the period when one is picked.
  const counts = dates
    ? Object.fromEntries(SEGMENT_ORDER.map((id) => [id, periodRows.filter((row) => row.segment === id).length]))
    : data.bundles.counts;
  const compareLabel = comparisonLabel(dates?.compare ?? null);
  const boughtBefore = dates?.compare ? boughtIn(dates.compare.range).length : null;
  const issues = data.dataIssues;
  const notes: string[] = [];
  if (issues.incompleteDates.length > 0) {
    notes.push(
      `Acuity returned too many appointments to fetch completely on ${issues.incompleteDates.join(", ")}. Last and next sessions may be missing for those days.`
    );
  }
  if (skipped.unknownProducts > 0) {
    notes.push(
      `${skipped.unknownProducts} bundle(s) aren't one of the known 3/5/6/9-session products, so their total (and utilisation) is unknown; only credits left are shown.`
    );
  }
  if (issues.matchedByEmailOnly > 0) {
    notes.push(
      `${issues.matchedByEmailOnly} bundle(s) had no sessions booked with their code, so their sessions come from the customer's email instead.`
    );
  }
  if (issues.bundlesWithoutEmail > 0) {
    notes.push(`${issues.bundlesWithoutEmail} bundle(s) have no email in Acuity and no customer could be found for them; they show as "Unidentified customer". Adding the email to the bundle in Acuity fixes them on the next hourly rebuild.`);
  }

  const meta = SEGMENT_LABELS[segment];

  return (
    <div className="space-y-6 animate-fade-in">
      <InsightsHeader data={data} isFetching={isFetching} onRefresh={() => refetch()} />

      <div className="flex flex-wrap items-center gap-3">
        <DateRangePicker
          id="bundles-dates"
          value={dates ?? presetValue("allTime", today, firstDay)}
          // "All time" shows every bundle (and no comparison).
          onChange={setDates}
          today={today}
          min={firstDay}
          presets={LIST_PRESETS}
          clampPresets
        />
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {dates
            ? `${periodRows.length} bundle${periodRows.length === 1 ? "" : "s"} bought ${formatDayRange(dates.range)}${
                countChangeHint(periodRows.length, boughtBefore, compareLabel)
                  ? ` · ${countChangeHint(periodRows.length, boughtBefore, compareLabel)}`
                  : ""
              }. The list below shows only these. Bundles used up over 90 days ago or expired over 180 days ago aren't kept, so older periods count fewer.`
            : "The dates pick bundles by when they were bought. The figures below are always as of now."}
        </p>
      </div>

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-5">
        <StatTile label="Active bundles" value={String(totals.activeBundles)} hint="Credits left, not expired" />
        <StatTile label="Unused sessions" value={String(totals.unusedCredits)} hint="Across active bundles" />
        <StatTile label="Expiring within 30 days" value={String(totals.expiringSoon)} />
        <StatTile label="Stalled" value={String(totals.stalled)} hint="No session in 30+ days" />
        <StatTile
          label="Average utilisation"
          value={totals.averageUtilisation === null ? "–" : `${totals.averageUtilisation}%`}
          hint="Of active bundles with a known size"
        />
      </div>

      <BundleTrendsChart trends={data.trends} />

      {notes.length > 0 && (
        <Alert className="border-amber-200 bg-amber-50/50">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <AlertTitle>Data to be aware of</AlertTitle>
          <AlertDescription>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <Card className="border-border/50">
        <CardHeader className="space-y-3">
          <div>
            <CardTitle className="text-lg font-heading">Session bundles</CardTitle>
            <CardDescription>
              Every bundle in Acuity, whether or not the customer has a hub account. Sessions are the
              ones booked with the bundle's code over the last {Math.round(data.lookbackDays / 30)} months.
            </CardDescription>
          </div>
          <ToggleGroup
            type="single"
            value={segment}
            onValueChange={(value) => value && setSegment(value as BundleSegment)}
            className="flex-wrap justify-start"
            aria-label="Bundle segment"
          >
            {SEGMENT_ORDER.map((id) => (
              <ToggleGroupItem key={id} value={id} variant="outline" size="sm">
                {SEGMENT_LABELS[id].label} ({counts[id]})
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{meta.rule}.</span> Suggested: {meta.action}.
          </p>
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, phone or code"
              className="pl-8"
              aria-label="Search bundles"
            />
          </div>
          <ContactTabs tab={contact.tab} counts={contact.counts} onChange={contact.setTab} moved={contact.moved} />
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
              <Package className="h-8 w-8" />
              <p className="text-sm">
                {segmentRows.length > 0
                  ? contactEmptyMessage(contact.tab)
                  : search
                    ? "No bundles match your search."
                    : "No bundles in this group."}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Bundle</TableHead>
                  <TableHead>Credits</TableHead>
                  <TableHead>Bought · expires</TableHead>
                  <TableHead>Sessions</TableHead>
                  <TableHead>Portal account</TableHead>
                  <TableHead>Follow-up</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} className="[&>td]:py-5 [&>td]:align-top">
                    <TableCell>
                      <BundleCustomerCell row={row} />
                    </TableCell>
                    <TableCell>
                      <BundleCell row={row} />
                    </TableCell>
                    <TableCell>
                      <CreditsCell row={row} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <DatesCell row={row} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <SessionsCell row={row} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <PortalStatusBadge status={row.portalStatus} />
                    </TableCell>
                    <TableCell>
                      <FollowupActions
                        whatsapp="bundles"
                        customerKey={row.key}
                        customerName={row.name}
                        followup={followupsByKey.get(row.key)}
                        contactedBefore={wasContactedBefore(savedFollowups.get(row.key), followupsByKey.get(row.key))}
                        unavailable={followupsUnavailable}
                        outcomesUnavailable={outcomesUnavailable}
                        acuityBooked={row.nextSessionAt !== null}
                        customerPhone={row.phone}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {rows.length > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing {rows.length} of {counts[segment]} bundles
            </p>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Not shown: {skipped.notSessionBundles} discount or gift codes, {skipped.oldUsedUp} bundles used up
        more than 90 days ago, and {skipped.oldExpired} that expired more than 180 days ago.
      </p>
    </div>
  );
}

/** A muted tag for a contact detail Acuity doesn't have. */
// Customer and Bundle cells share one rhythm so their lines sit level: a
// primary line (leading-5), secondary metadata 4px below it (text-xs,
// leading-4), and anything extra (chips, status) set apart 10px lower.
// Both are width-capped so long names, emails and titles truncate (full
// text in the tooltip) instead of pushing into the next column.

/** One contact line: a muted icon and the value, or quiet "No …" text. */
function ContactLine({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Mail;
  label: string;
  value: string | null;
}) {
  return (
    <p className="flex min-w-0 items-center gap-2">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="sr-only">{label}: </span>
      {value ? (
        <span className="truncate" title={value}>
          {value}
        </span>
      ) : (
        <span className="italic">No {label.toLowerCase()}</span>
      )}
    </p>
  );
}

function BundleCustomerCell({ row }: { row: BundleRow }) {
  if (!row.name && !row.email) {
    return (
      <div className="min-w-[180px] max-w-[240px]">
        <p className="font-medium leading-5 text-muted-foreground">Unidentified customer</p>
        <p className="mt-1 text-xs leading-4 text-muted-foreground">
          No email on this bundle in Acuity. Search Acuity for code{" "}
          <span className="font-mono">{row.code}</span> to find who bought it.
        </p>
      </div>
    );
  }
  return (
    <div className="min-w-[180px] max-w-[240px]">
      {row.name ? (
        <p className="truncate font-medium leading-5" title={row.name}>
          {row.name}
        </p>
      ) : (
        <p className="font-medium leading-5 text-muted-foreground">Name not in Acuity</p>
      )}
      <div className="mt-1 space-y-1 text-xs leading-4 text-muted-foreground">
        <ContactLine icon={Mail} label="Email" value={row.email} />
        <ContactLine icon={Phone} label="Phone" value={row.phone} />
      </div>
      {row.otherBundles > 0 && (
        <Badge variant="outline" className="mt-2.5 px-2 py-0 text-[11px] font-normal leading-5">
          {row.otherBundles + 1} bundles
        </Badge>
      )}
    </div>
  );
}

function BundleCell({ row }: { row: BundleRow }) {
  return (
    <div className="min-w-[140px] max-w-[200px]">
      <p
        className={`truncate font-medium leading-5 ${row.knownProduct ? "" : "text-amber-700"}`}
        title={row.bundleName}
      >
        {row.bundleName}
      </p>
      <p className="mt-1 font-mono text-xs leading-4 tracking-wide text-muted-foreground">
        <span className="sr-only">Code </span>
        {row.code}
      </p>
      <Badge
        variant="outline"
        className={`mt-2.5 whitespace-nowrap px-2 py-0 text-[11px] font-medium leading-5 ${SEGMENT_STYLES[row.segment]}`}
      >
        {SEGMENT_LABELS[row.segment].label}
      </Badge>
    </div>
  );
}

function CreditsCell({ row }: { row: BundleRow }) {
  if (row.totalCredits === null) {
    return (
      <div className="space-y-1.5">
        <p>{row.remainingCredits} left</p>
        <p className="text-xs text-muted-foreground">Total unknown</p>
      </div>
    );
  }
  return (
    <div className="min-w-[140px] space-y-1.5">
      <div
        className="h-2 w-full rounded-full bg-muted"
        role="img"
        aria-label={`${row.usedCredits} of ${row.totalCredits} used`}
      >
        <div className="h-2 rounded-full bg-primary" style={{ width: `${row.utilisation}%` }} />
      </div>
      <p className="text-sm">
        {row.usedCredits} of {row.totalCredits} used · <span className="font-medium">{row.remainingCredits} left</span>
      </p>
      <p className="text-xs text-muted-foreground">{row.utilisation}% used</p>
    </div>
  );
}

function DatesCell({ row }: { row: BundleRow }) {
  const expiryLabel =
    row.daysToExpiry === null
      ? "No expiry"
      : row.daysToExpiry < 0
        ? `Expired ${daysAgoLabel(-row.daysToExpiry)}`
        : row.daysToExpiry === 0
          ? "Expires today"
          : `${row.daysToExpiry} day${row.daysToExpiry === 1 ? "" : "s"} left`;
  return (
    <div className="space-y-1.5">
      <p>
        {row.purchasedAt ? formatDate(row.purchasedAt) : <span className="text-muted-foreground">Unknown</span>}
        {row.purchasedSource === "first_session" && (
          <span className="text-xs text-muted-foreground"> (first session)</span>
        )}
      </p>
      <p className={`text-xs ${row.daysToExpiry !== null && row.daysToExpiry <= 30 ? "font-medium text-red-700" : "text-muted-foreground"}`}>
        {row.expiresAt ? `${formatDate(row.expiresAt)} · ` : ""}
        {expiryLabel}
      </p>
    </div>
  );
}

function SessionsCell({ row }: { row: BundleRow }) {
  return (
    <div className="space-y-1.5">
      <p>
        Last:{" "}
        {row.lastSessionAt ? (
          <>
            {formatDate(row.lastSessionAt)}
            <span className="text-xs text-muted-foreground"> · {daysAgoLabel(row.daysSinceLastSession!)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">none</span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        Next: {row.nextSessionAt ? formatDateTime(row.nextSessionAt) : "nothing booked"}
      </p>
      {row.sessionsMatchedBy === "email" && (
        <p className="text-xs text-amber-700">From their email, not the bundle code</p>
      )}
    </div>
  );
}
