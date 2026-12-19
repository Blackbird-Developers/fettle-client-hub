import { useMemo } from "react";
import { AlertCircle, CheckCircle2, CircleDashed, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type ReviewSmsData, useReviewSms } from "@/hooks/useReviewSms";
import { formatDateTime } from "@/lib/customerInsights";
import { textOutcome } from "@/lib/reviewSms";
import { REVIEW_SESSION_NUMBER, summariseReviewSms } from "../../../supabase/functions/review-sms/logic.ts";
import { StatTile } from "./CustomerInsightsShared";

const RECENT_ROWS = 10;
const STATS_DAYS = 30;

const ORDINAL: Record<number, string> = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth" };

function SetupItem({ done, label }: { done: boolean; label: string }) {
  const Icon = done ? CheckCircle2 : CircleDashed;
  return (
    <li className="flex items-center gap-2 text-sm">
      <Icon className={`h-4 w-4 shrink-0 ${done ? "text-success" : "text-muted-foreground"}`} aria-hidden="true" />
      <span className={done ? "text-card-foreground" : "text-muted-foreground"}>
        {label}
        <span className="sr-only">{done ? ": set" : ": not set yet"}</span>
      </span>
    </li>
  );
}

/**
 * Admin > Reviews: the Trustpilot texts. Whether they're live, who they go to,
 * what's still to set up, and what happened to the texts sent so far.
 */
export function TrustpilotTexts() {
  const { data, error, isLoading, isFetching, refetch } = useReviewSms();

  return (
    <Card className="border-border/50">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5 max-w-prose">
          <CardTitle className="text-lg font-heading">Trustpilot texts</CardTitle>
          <CardDescription>
            One text the day after a client's {ORDINAL[REVIEW_SESSION_NUMBER] ?? `number ${REVIEW_SESSION_NUMBER}`} paid
            session, asking them to review Fettle on Trustpilot. Everyone who gets that far is asked once, whatever they
            thought of their sessions, because Trustpilot doesn't allow choosing who to ask.
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-3 w-3 mr-2 ${isFetching ? "animate-spin" : ""}`} />
          {isFetching ? "Refreshing…" : "Refresh"}
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading Trustpilot texts">
            <Skeleton className="h-6 w-64" />
            <div className="grid gap-4 grid-cols-2 lg:grid-cols-5">
              {[1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-20 w-full" />
              ))}
            </div>
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Couldn't load the Trustpilot texts</AlertTitle>
            <AlertDescription className="mt-2">
              <p>{error.message}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>
                <RefreshCw className="h-3 w-3 mr-2" />
                Try Again
              </Button>
            </AlertDescription>
          </Alert>
        ) : data ? (
          <TrustpilotTextsBody data={data} />
        ) : null}
      </CardContent>
    </Card>
  );
}

export function TrustpilotTextsBody({ data, now = Date.now() }: { data: ReviewSmsData; now?: number }) {
  const { settings } = data;
  const stats = useMemo(() => summariseReviewSms(data.rows, now - STATS_DAYS * 86_400_000), [data.rows, now]);
  const setupDone = settings.sendmodeKeySet && settings.trustpilotUrlSet && settings.deliveryReportsSet;
  const recent = data.rows.slice(0, RECENT_ROWS);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        {settings.live ? (
          <Badge className="bg-green-50 text-green-700 border-green-200 hover:bg-green-50">Live</Badge>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">
            Dry run: nothing is sent
          </Badge>
        )}
        <span className="text-muted-foreground">
          Goes to{" "}
          <span className="text-card-foreground">
            {settings.audience === "everyone"
              ? "every client who gets that far, with an opt-out link"
              : "clients who agreed to marketing on My Fettle"}
          </span>
          , from <span className="text-card-foreground">{settings.senderId}</span>
        </span>
      </div>

      {!setupDone && (
        <div className="rounded-md border border-border/60 bg-muted/30 p-4">
          <p className="text-sm font-medium text-card-foreground mb-2">Still to set up before it can go live</p>
          <ul className="space-y-1.5">
            <SetupItem done={settings.sendmodeKeySet} label="Sendmode access key" />
            <SetupItem done={settings.trustpilotUrlSet} label="Fettle's Trustpilot review link" />
            <SetupItem done={settings.deliveryReportsSet} label="Delivery reports from Sendmode" />
          </ul>
        </div>
      )}

      {data.notSetUp ? (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Not set up yet</AlertTitle>
          <AlertDescription>The texts show here once the database update for them is applied.</AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-5">
            <StatTile label="Sent" value={String(stats.sent)} hint={`Last ${STATS_DAYS} days`} />
            <StatTile
              label="Delivered"
              value={String(stats.delivered)}
              hint={stats.waiting > 0 ? `${stats.waiting} waiting for a report` : undefined}
            />
            <StatTile
              label="Not delivered"
              value={String(stats.notDelivered + stats.failed)}
              hint={stats.failed > 0 ? `${stats.failed} couldn't be sent` : undefined}
            />
            <StatTile
              label="Opted out"
              value={String(stats.optedOut)}
              hint={`${data.optOutsTotal} ${data.optOutsTotal === 1 ? "number" : "numbers"} in all`}
            />
            <StatTile
              label="Sendmode credit"
              value={data.credits === null ? "–" : data.credits.toLocaleString("en-IE", { maximumFractionDigits: 2 })}
              hint={data.credits === null ? (settings.sendmodeKeySet ? "Sendmode didn't answer" : "Not set up") : undefined}
            />
          </div>

          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No texts yet.
              {!settings.live && " In a dry run each weekday's check only writes who would have been texted to the log."}
            </p>
          ) : (
            <div>
              <h3 className="text-sm font-medium text-card-foreground mb-2">Latest texts</h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sent</TableHead>
                    <TableHead>Therapy</TableHead>
                    <TableHead>What happened</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recent.map((row, i) => (
                    <TableRow key={`${row.createdAt}-${i}`}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(row.sentAt ?? row.createdAt)}</TableCell>
                      <TableCell className="capitalize">{row.service}</TableCell>
                      <TableCell>
                        {textOutcome(row)}
                        {row.optedOut && <span className="text-muted-foreground"> · opted out</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
