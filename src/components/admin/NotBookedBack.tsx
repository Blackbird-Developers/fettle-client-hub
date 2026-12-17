import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CalendarX,
  Download,
  Info,
  Loader2,
  MailCheck,
  RefreshCw,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AcuityRefreshButton } from "@/components/admin/AcuityRefreshButton";
import { ContactTabs } from "@/components/admin/ContactTabs";
import { FollowupActions } from "@/components/admin/FollowupActions";
import { useContactTab } from "@/hooks/useContactTab";
import { contactEmptyMessage } from "@/lib/contactOutcomes";
import { MetricTile } from "@/components/admin/analytics/parts";
import { useAdminNotBooked, useFollowupsForPage } from "@/hooks/useAdmin";
import { formatRange, formatRate, todayInDublin } from "@/lib/adminAnalytics";
import { SERVICE_LABELS } from "@/lib/adminChurn";
import {
  type NotBookedClient,
  type NotBookedResponse,
  type NotBookedSettings,
  type NotBookedShow,
  BUNDLE_LABELS,
  NOT_BOOKED_PERIODS,
  STATUS_LABELS,
  checkinLabel,
  daysRange,
  isNotBookedResponse,
  notBookedCsv,
  notBookedQuery,
  notBookedToSearch,
  readNotBookedSettings,
} from "@/lib/adminNotBooked";
import { STOP_REASON_SHORT } from "@/lib/checkin";
import { followupsSince, wasContactedBefore } from "@/lib/contactSince";
import type { CheckinSummary } from "../../../supabase/functions/admin-analytics/notBooked.ts";
import { STOP_REASONS } from "../../../supabase/functions/checkin-emails/logic.ts";
import { indexFollowups } from "@/lib/customerFollowups";

const ALL = "all";
const clientKey = (r: NotBookedClient) => r.customerKey;

const when = (ms: number) =>
  new Date(ms).toLocaleString("en-IE", {
    timeZone: "Europe/Dublin",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const day = (ms: number) =>
  new Date(ms).toLocaleDateString("en-IE", {
    timeZone: "Europe/Dublin",
    day: "numeric",
    month: "short",
  });

function downloadCsv(filename: string, csv: string) {
  // BOM so Excel reads names with accents correctly.
  const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** Admin › Not booked back: clients who had a session and didn't book their next one within 24 hours. */
export function NotBookedBack() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayInDublin();
  const settings = useMemo(
    () => readNotBookedSettings(searchParams),
    [searchParams],
  );
  const query = useAdminNotBooked(notBookedQuery(settings, today));
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isNotBookedResponse(query.data);
  const data = outdated ? undefined : query.data;

  const update = (patch: Partial<NotBookedSettings>) => {
    const search = new URLSearchParams(searchParams);
    ["days", "therapist", "show"].forEach((k) => search.delete(k));
    notBookedToSearch({ ...settings, ...patch }).forEach((v, k) =>
      search.set(k, v),
    );
    setSearchParams(search, { replace: true });
  };

  const therapists = [...(data?.therapists ?? [])];
  if (
    settings.calendarId !== null &&
    !therapists.some((t) => t.id === settings.calendarId)
  ) {
    therapists.push({
      id: settings.calendarId,
      name: `Calendar ${settings.calendarId}`,
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-foreground">
          Last session {formatRange(daysRange(settings.days, today))}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="nb-therapist" className="text-xs">
              Therapist
            </Label>
            <Select
              value={
                settings.calendarId === null ? ALL : String(settings.calendarId)
              }
              onValueChange={(v) =>
                update({ calendarId: v === ALL ? null : Number(v) })
              }
              disabled={!data && settings.calendarId === null}
            >
              <SelectTrigger id="nb-therapist" className="h-9 w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All therapists</SelectItem>
                {therapists.map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="nb-days" className="text-xs">
              Last session in
            </Label>
            <Select
              value={String(settings.days)}
              onValueChange={(v) =>
                update({ days: Number(v) as NotBookedSettings["days"] })
              }
            >
              <SelectTrigger id="nb-days" className="h-9 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {NOT_BOOKED_PERIODS.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    Last {n} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
        aria-live="polite"
      >
        {data && (
          <span>
            Data last updated:{" "}
            {new Date(data.data.lastRefreshedAt).toLocaleString("en-IE", {
              timeZone: "Europe/Dublin",
              hour: "2-digit",
              minute: "2-digit",
              day: "numeric",
              month: "short",
            })}
          </span>
        )}
        {isFetching && !isPending && (
          <span className="flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            Updating…
          </span>
        )}
        {!outdated && <AcuityRefreshButton />}
      </div>

      {outdated ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>
            The Not booked back page isn't switched on yet
          </AlertTitle>
          <AlertDescription>
            It will show clients once the latest admin-analytics function is
            deployed.
          </AlertDescription>
        </Alert>
      ) : isPending ? (
        <div className="space-y-4" role="status" aria-label="Loading clients">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : error && !data ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load the clients</AlertTitle>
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
        <NotBookedBody
          data={data}
          show={settings.show}
          onShow={(show) => update({ show })}
        />
      ) : null}
    </div>
  );
}

export function NotBookedBody({
  data,
  show,
  onShow,
}: {
  data: NotBookedResponse;
  show: NotBookedShow;
  onShow: (show: NotBookedShow) => void;
}) {
  const { followups, unavailable, outcomesUnavailable, ready } =
    useFollowupsForPage();
  const savedByKey = useMemo(
    () => indexFollowups(followups ?? []),
    [followups],
  );
  // Only contact since the session they haven't booked after.
  const byKey = useMemo(
    () =>
      followupsSince(
        data.rows,
        clientKey,
        (r) => ({ at: r.sessionAt }),
        savedByKey,
      ),
    [data.rows, savedByKey],
  );
  const t = data.totals;
  const shown: NotBookedClient[] = useMemo(
    () =>
      show === "all" ? data.rows : data.rows.filter((r) => r.status === show),
    [data.rows, show],
  );
  const contact = useContactTab(shown, clientKey, byKey, ready);
  const rows = contact.rows;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricTile
          label={`Booked back within ${data.hours} hours`}
          value={formatRate(t.bookBackRate)}
          detail={`${t.bookedBack} of ${t.checked} clients`}
        />
        <MetricTile
          label="No booking yet"
          value={String(t.notBooked)}
          detail="Nothing booked since their last session"
          onClick={() => onShow("not_booked")}
          actionLabel="Show these clients"
        />
        <MetricTile
          label="Booked later"
          value={String(t.bookedLate)}
          detail={`Booked again, but after ${data.hours} hours`}
          onClick={() => onShow("booked_late")}
          actionLabel="Show these clients"
        />
        <MetricTile
          label="Still within 24 hours"
          value={String(t.waiting)}
          detail="Had a session in the last day; not listed yet"
        />
      </div>

      <Card className="border-border/50">
        <CardHeader className="flex flex-col gap-3 pb-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarX className="h-4 w-4 text-primary" aria-hidden />
              Clients who didn't book back
            </CardTitle>
            <CardDescription>
              Each client's latest paid therapy session, newest first, with
              their therapist, sessions so far and bundle.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="single"
              value={show}
              onValueChange={(v) => v && onShow(v as NotBookedShow)}
              aria-label="Which clients to show"
            >
              <ToggleGroupItem value="not_booked" className="h-8 px-3 text-xs">
                No booking yet ({t.notBooked})
              </ToggleGroupItem>
              <ToggleGroupItem value="booked_late" className="h-8 px-3 text-xs">
                Booked later ({t.bookedLate})
              </ToggleGroupItem>
              <ToggleGroupItem value="all" className="h-8 px-3 text-xs">
                Both
              </ToggleGroupItem>
            </ToggleGroup>
            <Button
              variant="outline"
              size="sm"
              disabled={rows.length === 0}
              onClick={() =>
                downloadCsv(
                  `fettle-not-booked-back-${data.range.from}-to-${data.range.to}.csv`,
                  notBookedCsv(shown),
                )
              }
            >
              <Download className="mr-2 h-3.5 w-3.5" aria-hidden />
              Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <ContactTabs
            tab={contact.tab}
            counts={contact.counts}
            onChange={contact.setTab}
            moved={contact.moved}
          />
          {rows.length === 0 ? (
            <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
              {shown.length > 0
                ? contactEmptyMessage(contact.tab)
                : show === "booked_late"
                  ? "No one booked late in these dates."
                  : "Everyone in these dates has booked back."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border/50">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Client</TableHead>
                    <TableHead scope="col">Last session</TableHead>
                    <TableHead scope="col">Therapist</TableHead>
                    <TableHead scope="col" className="text-right">
                      Sessions
                    </TableHead>
                    <TableHead scope="col">Bundle</TableHead>
                    <TableHead scope="col">Booking</TableHead>
                    <TableHead scope="col">Contact</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.customerKey}>
                      <TableCell>
                        <p className="font-medium">{r.name ?? "No name"}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.email ?? r.phone ?? "–"}
                        </p>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {when(r.sessionAt)}
                        <span className="block text-xs text-muted-foreground">
                          {SERVICE_LABELS[r.service]}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm">
                        {r.therapist ?? "–"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right text-sm tabular-nums">
                        {r.sessions}
                        {r.sessionsWithTherapist !== r.sessions && (
                          <span className="block text-xs text-muted-foreground">
                            {r.sessionsWithTherapist} with them
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            r.bundle === "using" ? "default" : "secondary"
                          }
                          className="whitespace-nowrap font-normal"
                        >
                          {BUNDLE_LABELS[r.bundle]}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {r.status === "booked_late" && r.bookedAt !== null ? (
                          <>
                            Booked {day(r.bookedAt)}
                            {r.nextSessionAt !== null && (
                              <span className="block text-xs text-muted-foreground">
                                for {day(r.nextSessionAt)}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-muted-foreground">
                            {STATUS_LABELS[r.status]}
                          </span>
                        )}
                        {checkinLabel(r.checkin) && (
                          <span className="block text-xs text-muted-foreground">
                            {checkinLabel(r.checkin)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <FollowupActions
                          whatsapp="progression"
                          customerKey={r.customerKey}
                          customerName={r.name}
                          followup={byKey.get(r.customerKey)}
                          contactedBefore={wasContactedBefore(
                            savedByKey.get(r.customerKey),
                            byKey.get(r.customerKey),
                          )}
                          unavailable={unavailable}
                          outcomesUnavailable={outcomesUnavailable}
                          acuityBooked={
                            r.nextSessionAt !== null &&
                            r.nextSessionAt > Date.now()
                          }
                          customerPhone={r.phone}
                          source="followups"
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Paid therapy sessions only (individual, couples and youth). A client
            is listed once, from their latest session that has taken place, when
            nothing was booked before it or within {data.hours} hours after it.
            "Sessions" is how many paid therapy sessions they've had in all. "On
            a bundle" means that session was paid with a bundle code; "Had a
            bundle" means an earlier one was. Outcomes you record are saved to
            the client's follow-up, as on the other admin pages. Clients without
            an email are left out ({t.unverified}).
          </p>
        </CardContent>
      </Card>

      {data.checkins && <CheckinComparison summary={data.checkins} />}
    </>
  );
}

/** The day-7 check-in groups side by side (supabase/functions/checkin-emails). */
export function CheckinComparison({ summary }: { summary: CheckinSummary }) {
  const reasons = STOP_REASONS.filter((r) => summary.reasons[r] > 0);
  const waiting = summary.email.waiting + summary.holdout.waiting;
  const group = (g: CheckinSummary["email"]) =>
    `${g.booked} of ${g.clients} clients${g.waiting ? `, ${g.waiting} still within ${summary.outcomeDays} days` : ""}`;
  return (
    <Card className="border-border/50">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <MailCheck className="h-4 w-4 text-primary" aria-hidden />
          Day-7 check-in
        </CardTitle>
        <CardDescription>
          Check-ins in these dates, and how many of each group booked a paid
          therapy session within {summary.outcomeDays} days.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <MetricTile
            label="Emailed: booked again"
            value={formatRate(summary.email.rate)}
            detail={group(summary.email)}
          />
          <MetricTile
            label="Comparison group (no email): booked again"
            value={formatRate(summary.holdout.rate)}
            detail={group(summary.holdout)}
          />
        </div>
        <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
          <dt className="text-muted-foreground">Clicked in the email</dt>
          <dd>
            Opened booking {summary.choices.book} · Looked at times{" "}
            {summary.choices.times} · Stopping for now {summary.choices.stop}
          </dd>
          {reasons.length > 0 && (
            <>
              <dt className="text-muted-foreground">Reasons for stopping</dt>
              <dd>
                {reasons
                  .map((r) => `${STOP_REASON_SHORT[r]} ${summary.reasons[r]}`)
                  .join(" · ")}
              </dd>
            </>
          )}
        </dl>
        <p className="text-xs text-muted-foreground">
          One client in five gets no check-in, always the same clients, so the
          two rates can be compared.
          {waiting > 0 &&
            ` Clients still within their ${summary.outcomeDays} days count as not booked yet, so the rates can rise.`}
          {summary.failed > 0 &&
            ` ${summary.failed} check-in${summary.failed === 1 ? "" : "s"} didn't send and ${summary.failed === 1 ? "is" : "are"} left out.`}
        </p>
      </CardContent>
    </Card>
  );
}
