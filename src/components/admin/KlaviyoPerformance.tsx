import { Fragment, type ReactNode, useState } from "react";
import { AlertCircle, ChevronDown, ChevronRight, ExternalLink, Mail, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useKlaviyoBookings, useKlaviyoPerformance } from "@/hooks/useAdmin";
import { formatDate, formatDateTime } from "@/lib/customerInsights";
import {
  type BookedCount,
  DEFAULT_TIMEFRAME,
  type EmailStats,
  type KlaviyoBookingsResponse,
  NO_BOOKINGS,
  SERVICE_LABELS,
  type ServiceKey,
  type FlowRow,
  TIMEFRAMES,
  type TimeframeKey,
  formatRate,
} from "../../../supabase/functions/admin-klaviyo/logic.ts";
import { StatTile } from "./CustomerInsightsShared";

// The admin Klaviyo pages: Flows and Campaigns. Read-only numbers straight
// from Klaviyo's reports (admin-klaviyo); nothing here changes Klaviyo.
// "Booked after" is the hub's own count (people who opened or clicked, then
// booked), loaded separately because it is slower. Counts only reach here.

/** The hub's booked-after counts, or why there are none to show yet. */
type Bookings = KlaviyoBookingsResponse | "loading" | "unavailable";
type Booked = BookedCount | "loading" | "unavailable";

const bookedFor = (bookings: Bookings, find: (b: KlaviyoBookingsResponse) => BookedCount | undefined): Booked =>
  typeof bookings === "string" ? bookings : (find(bookings) ?? NO_BOOKINGS);

const STATUS_LABEL: Record<string, string> = {
  live: "Live",
  draft: "Draft",
  manual: "Manual",
  unknown: "Deleted",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={status === "live" ? "default" : "outline"} className="whitespace-nowrap">
      {STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

const count = (value: number) => value.toLocaleString("en-IE");

/** "45 (34%)", or just the rate's hyphen when nothing was delivered. */
function CountAndRate({ value, rate }: { value: number; rate: number | null }) {
  return (
    <>
      {formatRate(rate)}
      <span className="ml-1 text-xs text-muted-foreground">({count(value)})</span>
    </>
  );
}

const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`;

/** "10 sessions booked: 8 individual therapy, 2 free intro call"; empty when nothing was booked. */
type ServiceCounts = BookedCount["services"];

const sessionCount = (services: ServiceCounts | undefined) =>
  Object.values(services ?? {}).reduce((sum, n) => sum + (n ?? 0), 0);

/** "10 sessions: 8 individual therapy, 2 free intro call"; empty when nothing was booked. */
function servicesText(services: ServiceCounts | undefined): string {
  const list = (Object.entries(services ?? {}) as [ServiceKey, number][]).sort((a, b) => b[1] - a[1]);
  if (list.length === 0) return "";
  return `${plural(sessionCount(services), "session")}: ${list
    .map(([service, n]) => `${count(n)} ${SERVICE_LABELS[service].toLowerCase()}`)
    .join(", ")}`;
}

/** Muted lines under a row's name: what was booked after opening, and after a click. */
function ServicesLine({ booked, clicksOnly }: { booked: Booked; clicksOnly: boolean }) {
  if (typeof booked === "string") return null;
  const opened = clicksOnly ? "" : servicesText(booked.services);
  const clicked = servicesText(booked.clickServices);
  if (!opened && !clicked) return null;
  return (
    <div className="text-xs text-muted-foreground">
      {opened && <p>After opening: {opened}</p>}
      {clicked && <p>After a click: {clicked}</p>}
    </div>
  );
}

/** "23 people" with "31 sessions" beside it. */
function PeopleAndSessions({ people, services }: { people: number; services: ServiceCounts | undefined }) {
  return (
    <>
      {plural(people, "person").replace("persons", "people")}
      <span className="ml-1 text-xs text-muted-foreground">({plural(sessionCount(services), "session")})</span>
    </>
  );
}

function BookedCell({ booked, children }: { booked: Booked; children: (b: BookedCount) => ReactNode }) {
  return (
    <TableCell className="text-right tabular-nums whitespace-nowrap">
      {booked === "loading" ? (
        <span className="text-muted-foreground" aria-label="Counting bookings">
          …
        </span>
      ) : booked === "unavailable" ? (
        "-"
      ) : (
        children(booked)
      )}
    </TableCell>
  );
}

function StatCells({ stats, booked, clicksOnly }: { stats: EmailStats; booked: Booked; clicksOnly: boolean }) {
  return (
    <>
      <TableCell className="text-right tabular-nums">{count(stats.recipients)}</TableCell>
      <TableCell className="text-right tabular-nums whitespace-nowrap">
        <CountAndRate value={stats.opens} rate={stats.openRate} />
      </TableCell>
      <TableCell className="text-right tabular-nums whitespace-nowrap">
        <CountAndRate value={stats.clicks} rate={stats.clickRate} />
      </TableCell>
      <TableCell className="text-right tabular-nums whitespace-nowrap">
        <CountAndRate value={stats.unsubscribes} rate={stats.unsubscribeRate} />
      </TableCell>
      <BookedCell booked={booked}>
        {(b) => (clicksOnly ? "-" : <PeopleAndSessions people={b.people} services={b.services} />)}
      </BookedCell>
      <BookedCell booked={booked}>
        {(b) => <PeopleAndSessions people={b.afterClick} services={b.clickServices} />}
      </BookedCell>
    </>
  );
}

function StatHeads() {
  return (
    <>
      <TableHead className="text-right">Sent</TableHead>
      <TableHead className="text-right">Opened</TableHead>
      <TableHead className="text-right">Clicked</TableHead>
      <TableHead className="text-right">Unsubscribed</TableHead>
      <TableHead className="text-right">Booked after opening</TableHead>
      <TableHead className="text-right">Booked after a click</TableHead>
    </>
  );
}

function Totals({ stats, booked, clicksOnly }: { stats: EmailStats; booked: Booked; clicksOnly: boolean }) {
  const tile = (label: string, people: (b: BookedCount) => number, services: (b: BookedCount) => ServiceCounts, off = false) => (
    <StatTile
      label={label}
      value={booked === "loading" ? "…" : booked === "unavailable" || off ? "-" : count(people(booked))}
      hint={
        booked === "loading"
          ? "Counting from the hub's bookings"
          : booked === "unavailable"
            ? "Could not be counted"
            : off
              ? "Not counted over 12 months"
              : `people, ${plural(sessionCount(services(booked)), "session")}`
      }
    />
  );
  return (
    <div className="grid gap-4 grid-cols-2 lg:grid-cols-6">
      <StatTile label="Emails sent" value={count(stats.recipients)} hint={`${count(stats.delivered)} delivered`} />
      <StatTile label="Open rate" value={formatRate(stats.openRate)} hint={`${count(stats.opens)} people opened`} />
      <StatTile label="Click rate" value={formatRate(stats.clickRate)} hint={`${count(stats.clicks)} people clicked`} />
      <StatTile
        label="Unsubscribed"
        value={count(stats.unsubscribes)}
        hint={`${formatRate(stats.unsubscribeRate)} of delivered`}
      />
      {tile("Booked after opening", (b) => b.people, (b) => b.services, clicksOnly)}
      {tile("Booked after a click", (b) => b.afterClick, (b) => b.clickServices)}
    </div>
  );
}

function KlaviyoLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center text-muted-foreground hover:text-foreground"
      aria-label={label}
      title={label}
      onClick={(event) => event.stopPropagation()}
    >
      <ExternalLink className="h-3.5 w-3.5" />
    </a>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
      <Mail className="h-8 w-8" />
      <p className="text-sm">{text}</p>
    </div>
  );
}

function FlowsTable({ rows, bookings }: { rows: FlowRow[]; bookings: Bookings }) {
  const clicksOnly = typeof bookings !== "string" && bookings.basis === "clicked";
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (rows.length === 0) return <Empty text="Klaviyo has no flows yet." />;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Flow</TableHead>
          <TableHead>Status</TableHead>
          <StatHeads />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((flow) => {
          const expandable = flow.emails.length > 0;
          const isOpen = open.has(flow.id);
          return (
            <Fragment key={flow.id}>
              <TableRow
                className={expandable ? "cursor-pointer" : undefined}
                onClick={expandable ? () => toggle(flow.id) : undefined}
              >
                <TableCell>
                  <div className="flex items-center gap-2">
                    {expandable ? (
                      <button
                        type="button"
                        className="rounded text-muted-foreground hover:text-foreground"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? "Hide" : "Show"} the emails in ${flow.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggle(flow.id);
                        }}
                      >
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    ) : (
                      <span className="w-4" />
                    )}
                    <div>
                      <span className="font-medium">{flow.name}</span>
                      <ServicesLine clicksOnly={clicksOnly} booked={bookedFor(bookings, (b) => b.byFlow[flow.id])} />
                    </div>
                    {flow.status !== "unknown" && (
                      <KlaviyoLink
                        href={`https://www.klaviyo.com/flow/${flow.id}/edit`}
                        label={`Open ${flow.name} in Klaviyo`}
                      />
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <StatusBadge status={flow.status} />
                </TableCell>
                <StatCells clicksOnly={clicksOnly} stats={flow.stats} booked={bookedFor(bookings, (b) => b.byFlow[flow.id])} />
              </TableRow>
              {isOpen &&
                flow.emails.map((email) => (
                  <TableRow key={email.id} className="bg-muted/30">
                    <TableCell className="pl-12 text-sm">
                      {email.name}
                      <ServicesLine clicksOnly={clicksOnly} booked={bookedFor(bookings, (b) => b.byMessage[email.id])} />
                    </TableCell>
                    <TableCell />
                    <StatCells clicksOnly={clicksOnly} stats={email.stats} booked={bookedFor(bookings, (b) => b.byMessage[email.id])} />
                  </TableRow>
                ))}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function KlaviyoPerformance({ page }: { page: "flows" | "campaigns" }) {
  const [timeframe, setTimeframe] = useState<TimeframeKey>(DEFAULT_TIMEFRAME);
  const { data, error, isLoading, isFetching, refetch } = useKlaviyoPerformance(timeframe);
  const bookingsQuery = useKlaviyoBookings(timeframe);
  // An older copy of the function ignores `action=bookings` and answers with
  // the tables, so anything without the counts is treated as not available.
  const counted = bookingsQuery.data?.byMessage ? bookingsQuery.data : undefined;
  const bookings: Bookings =
    counted ?? (bookingsQuery.error || bookingsQuery.data ? "unavailable" : "loading");
  const clicksOnly = typeof bookings !== "string" && bookings.basis === "clicked";
  const periodLabel = TIMEFRAMES.find((t) => t.key === timeframe)!.label.toLowerCase();

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={timeframe} onValueChange={(value) => setTimeframe(value as TimeframeKey)}>
          <SelectTrigger className="w-48" aria-label="Period">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TIMEFRAMES.map((t) => (
              <SelectItem key={t.key} value={t.key}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            refetch();
            bookingsQuery.refetch();
          }}
          disabled={isFetching}
        >
          <RefreshCw className={`h-3 w-3 mr-2 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
        <p className="text-xs text-muted-foreground">
          {data ? `From Klaviyo, as of ${formatDateTime(data.generatedAt)}. ` : ""}
          Klaviyo's numbers update every 10 minutes at most. Nothing on this page changes Klaviyo.
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load Klaviyo's numbers</AlertTitle>
          <AlertDescription className="mt-2">{error.message}</AlertDescription>
        </Alert>
      )}

      {data && data.warnings?.length > 0 && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Some details are missing</AlertTitle>
          <AlertDescription className="mt-2 space-y-1">
            {data.warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
            <p>The numbers below are still correct. Flow statuses, flows that sent nothing or send dates may be missing.</p>
          </AlertDescription>
        </Alert>
      )}

      {data && (bookingsQuery.error || (counted?.warnings.length ?? 0) > 0) && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>"Booked after" {bookingsQuery.error ? "could not be counted" : "is not complete"}</AlertTitle>
          <AlertDescription className="mt-2 space-y-1">
            {bookingsQuery.error && <p>{bookingsQuery.error.message}</p>}
            {counted?.warnings.map((warning) => <p key={warning}>{warning}</p>)}
            <p>The other numbers are not affected.</p>
          </AlertDescription>
        </Alert>
      )}

      {isLoading && (
        <div className="space-y-4" aria-label="Loading Klaviyo's numbers">
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      )}

      {data && page === "flows" && (
        <>
          <Totals clicksOnly={clicksOnly} stats={data.flows.totals} booked={bookedFor(bookings, (b) => b.flows)} />
          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="text-lg font-heading">Flows</CardTitle>
              <CardDescription>
                Every flow in Klaviyo and what it sent in the {periodLabel}. Click a flow to see each of its emails.
                Draft flows send nothing, so they show zeros.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FlowsTable rows={data.flows.rows} bookings={bookings} />
            </CardContent>
          </Card>
        </>
      )}

      {data && page === "campaigns" && (
        <>
          <Totals clicksOnly={clicksOnly} stats={data.campaigns.totals} booked={bookedFor(bookings, (b) => b.campaigns)} />
          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="text-lg font-heading">Campaigns</CardTitle>
              <CardDescription>Email campaigns that sent in the {periodLabel}, newest first.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.campaigns.rows.length === 0 ? (
                <Empty text={`No email campaigns were sent in the ${periodLabel}.`} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Campaign</TableHead>
                      <TableHead>Sent on</TableHead>
                      <StatHeads />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.campaigns.rows.map((campaign) => (
                      <TableRow key={campaign.id}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <div>
                              <span className="font-medium">{campaign.name}</span>
                              <ServicesLine
                                clicksOnly={clicksOnly}
                                booked={bookedFor(bookings, (b) => b.byMessage[campaign.id] ?? b.byCampaign[campaign.id])}
                              />
                            </div>
                            <KlaviyoLink
                              href={`https://www.klaviyo.com/campaign/${campaign.id}/reports/overview`}
                              label={`Open ${campaign.name} in Klaviyo`}
                            />
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {campaign.sentAt ? formatDate(campaign.sentAt) : "-"}
                        </TableCell>
                        <StatCells
                          clicksOnly={clicksOnly}
                          stats={campaign.stats}
                          booked={bookedFor(bookings, (b) => b.byMessage[campaign.id] ?? b.byCampaign[campaign.id])}
                        />
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {data && (
        <p className="text-xs text-muted-foreground">
          Opened, clicked and unsubscribed are counted per person and shown as a share of delivered emails. Apple Mail
          opens some emails automatically, so open rates run a little high. The two "Booked after" columns are counted by the hub from
          its own bookings, not by Klaviyo, so the two can be compared. "After opening" is everyone who opened or
          clicked an email and then booked within {typeof bookings !== "string" ? bookings.windowDays : 5} days.
          "After a click" is only those who clicked, which is the stronger sign the email led to the booking; an open
          followed by a booking is often a regular client booking their usual session. Each booking counts for the last
          email that person opened or clicked, and automatic opens are left out. Sessions are the ones that followed
          directly from the email: each person's first booking after it, with anything else booked at the same time.
          {clicksOnly ? " Over 12 months only clicks are counted, because there are too many opens to read." : ""}
        </p>
      )}
    </div>
  );
}
