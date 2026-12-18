import { useEffect, useMemo, useState } from "react";
import { AlertCircle, BellRing, CalendarCheck, Clock, Phone, Radio, RefreshCw, X } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FollowupActions } from "@/components/admin/FollowupActions";
import { WhatsAppButton } from "@/components/admin/WhatsAppAction";
import { PaymentBadge, UnpaidSoonCard } from "@/components/admin/UnpaidSessions";
import { MetricTile } from "@/components/admin/analytics/parts";
import { useFollowupsForPage, useLiveSessions, useReloadFollowups } from "@/hooks/useAdmin";
import { desktopAlertsState } from "@/hooks/useChatInbox";
import { useNow } from "@/hooks/useNow";
import { followupSince, wasContactedBefore } from "@/lib/contactSince";
import { indexFollowups } from "@/lib/customerFollowups";
import {
  type LiveSession,
  type LiveSessionsResponse,
  type LiveStatus,
  type NextBookedStep,
  ENDED_HOURS,
  LIVE_STATUSES,
  durationText,
  endedRows,
  liveStatusCounts,
  nextBookedBySession,
  nextBookedStepId,
  progressPercent,
  sessionLabel,
  splitLiveSessions,
} from "@/lib/liveSessions";
import { cn } from "@/lib/utils";
import type { WhatsAppContext } from "@/lib/whatsapp";

const TIME_ZONE = "Europe/Dublin";
const dayOf = (ms: number) => new Date(ms).toLocaleDateString("en-IE", { timeZone: TIME_ZONE });
const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IE", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const dayAndTime = (ms: number) =>
  `${new Date(ms).toLocaleDateString("en-IE", { timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short" })}, ${clock(ms)}`;

// The "last therapy session" message only suits therapy.
const whatsappContext = (s: LiveSession): WhatsAppContext => (s.kind === "therapy" ? "progression" : "general");

/** Admin › Live sessions: who's in a session now, and who to contact as each one ends. */
export function LiveSessions() {
  const { data, error, isPending, isFetching, refetch, dataUpdatedAt } = useLiveSessions();
  const reloadFollowups = useReloadFollowups();
  const now = useNow(5_000);

  // With each refresh, pick up what colleagues have logged, so two people
  // don't call the same client.
  useEffect(() => {
    if (dataUpdatedAt) void reloadFollowups();
  }, [dataUpdatedAt, reloadFollowups]);

  if (isPending) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading live sessions">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (!data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Couldn't load the live sessions</AlertTitle>
        <AlertDescription className="mt-2 space-y-3">
          <p>{error?.message}</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className="mr-2 h-3 w-3" />
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className={`h-2 w-2 rounded-full ${error ? "bg-amber-500" : "bg-green-600"}`} aria-hidden />
          {error
            ? `Can't reach Acuity right now. Showing what we had ${durationText(now - dataUpdatedAt)} ago.`
            : `Live from Acuity, checked every minute. Last checked ${clock(dataUpdatedAt)}.`}
        </p>
        <div className="flex items-center gap-2">
          <DesktopAlertsButton />
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`mr-2 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden />
            Check now
          </Button>
        </div>
      </div>
      <LiveSessionsBody data={data} now={now} />
    </div>
  );
}

/** Offered until the browser has been asked; the Inbox covers the blocked and on states. */
function DesktopAlertsButton() {
  const [state, setState] = useState(desktopAlertsState);
  if (state !== "default") return null;
  return (
    <Button variant="ghost" size="sm" onClick={() => void Notification.requestPermission().then(setState)}>
      <BellRing className="mr-2 h-3.5 w-3.5" aria-hidden />
      Turn on desktop alerts
    </Button>
  );
}

export function LiveSessionsBody({ data, now }: { data: LiveSessionsResponse; now: number }) {
  const { followups, unavailable, outcomesUnavailable, ready } = useFollowupsForPage();
  const [status, setStatus] = useState<LiveStatus>("to_contact");
  const [step, setStep] = useState<string | null>(null);
  const byKey = useMemo(() => indexFollowups(followups ?? []), [followups]);
  const { inSession, ended, upcoming } = splitLiveSessions(data.sessions, now);
  const counts = liveStatusCounts(ended, byKey);
  const steps = nextBookedBySession(ended);
  // A box picked from "Next one booked, by session" narrows the list and its
  // tab counts; the tiles above always count everyone.
  const activeStep = steps.find((x) => x.id === step && x.clients > 0) ?? null;
  const shown = activeStep ? ended.filter((s) => nextBookedStepId(s) === activeStep.id) : ended;
  const tabCounts = activeStep ? liveStatusCounts(shown, byKey) : counts;
  const rows = endedRows(shown, byKey, status, now);
  const count = (n: number) => (ready ? String(n) : "–");
  // The tiles count everyone, so clicking one shows everyone again.
  const showEveryone = (next: LiveStatus) => {
    setStatus(next);
    setStep(null);
  };

  return (
    <>
      {data.incompleteDates.length > 0 && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Some bookings may be missing</AlertTitle>
          <AlertDescription>
            Acuity couldn't list every booking, so check a client's next session in Acuity before you call.
          </AlertDescription>
        </Alert>
      )}

      <UnpaidSoonCard sessions={upcoming} paymentCheck={data.paymentCheck} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricTile
          label="In session now"
          value={String(inSession.length)}
          detail={inSession.length > 0 ? `Next one ends at ${clock(inSession[0].endsAt)}` : "No sessions at the moment"}
        />
        <MetricTile
          label="To contact"
          value={count(counts.to_contact)}
          detail={`Ended in the last ${ENDED_HOURS} hours, nothing booked next`}
          onClick={() => showEveryone("to_contact")}
          actionLabel="Show these clients"
        />
        <MetricTile
          label="Contacted"
          value={count(counts.contacted)}
          detail="Since their session, still nothing booked"
          onClick={() => showEveryone("contacted")}
          actionLabel="Show these clients"
        />
        <MetricTile
          label="Next one booked"
          value={count(counts.booked)}
          detail={`Of ${ended.length} clients whose session ended`}
          onClick={() => showEveryone("booked")}
          actionLabel="Show these clients"
        />
      </div>

      <NextBookedBySession
        steps={steps}
        selected={activeStep?.id ?? null}
        onSelect={(id) => setStep((current) => (current === id ? null : id))}
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="border-border/50">
          <CardHeader className="space-y-3 pb-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Phone className="h-4 w-4 text-primary" aria-hidden />
                Session ended
              </CardTitle>
              <CardDescription>
                Latest first, by booked end time. A session that runs over still shows as ended.
              </CardDescription>
            </div>
            <ToggleGroup
              type="single"
              value={status}
              onValueChange={(v) => v && setStatus(v as LiveStatus)}
              aria-label="Which clients to show"
              className="flex-wrap justify-start"
            >
              {LIVE_STATUSES.map((s) => (
                <ToggleGroupItem key={s.id} value={s.id} className="h-8 px-3 text-xs">
                  {s.label} ({count(tabCounts[s.id])})
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {activeStep && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">Only showing</span>
                <Badge variant="secondary" className="font-normal">
                  {activeStep.label}
                </Badge>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setStep(null)}>
                  <X className="mr-1 h-3.5 w-3.5" aria-hidden />
                  Show everyone
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? (
              <p className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
                {activeStep
                  ? `No clients from ${activeStep.label} here. Try another tab, or show everyone.`
                  : LIVE_STATUSES.find((s) => s.id === status)?.empty}
              </p>
            ) : (
              <ul className="divide-y divide-border/60" aria-label="Clients whose session ended">
                {rows.map((s) => {
                  const raw = byKey.get(s.customerKey);
                  const followup = followupSince(raw, s.startsAt);
                  return (
                    <li
                      key={s.id}
                      className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-start lg:justify-between xl:flex-col 2xl:flex-row"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{s.name ?? "No name"}</span>
                          <SessionBadge session={s} />
                          {s.onBundle && (
                            <Badge variant="secondary" className="font-normal">
                              On a bundle
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm text-foreground">
                          Ended {durationText(now - s.endsAt)} ago, at{" "}
                          {dayOf(s.endsAt) === dayOf(now) ? clock(s.endsAt) : dayAndTime(s.endsAt)}
                          {s.therapist && <span className="text-muted-foreground"> · {s.therapist}</span>}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {s.nextAt !== null
                            ? `Next session ${dayAndTime(s.nextAt)}`
                            : [s.phone, s.email].filter(Boolean).join(" · ") || "No phone or email in Acuity"}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-start gap-2">
                        {s.nextAt === null && s.phone && (
                          <Button size="sm" asChild>
                            <a href={`tel:${s.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call ${s.name ?? "client"}`}>
                              <Phone className="mr-1.5 h-4 w-4" aria-hidden />
                              Call
                            </a>
                          </Button>
                        )}
                        {s.nextAt === null && (
                          <WhatsAppButton phone={s.phone} customerName={s.name} context={whatsappContext(s)} />
                        )}
                        <div className="w-56">
                          <FollowupActions
                            customerKey={s.customerKey}
                            customerName={s.name}
                            followup={followup}
                            unavailable={unavailable}
                            outcomesUnavailable={outcomesUnavailable}
                            acuityBooked={s.nextAt !== null}
                            customerPhone={s.phone}
                            whatsapp={whatsappContext(s)}
                            contactedBefore={wasContactedBefore(raw, followup)}
                          />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="border-border/50">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Radio className="h-4 w-4 text-primary" aria-hidden />
                In session now
              </CardTitle>
            </CardHeader>
            <CardContent>
              {inSession.length === 0 ? (
                <p className="text-sm text-muted-foreground">No sessions at the moment.</p>
              ) : (
                <ul className="space-y-4" aria-label="In session now">
                  {inSession.map((s) => (
                    <li key={s.id} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate text-sm font-medium">{s.name ?? "No name"}</span>
                        <span className="shrink-0 text-xs tabular-nums text-foreground">
                          {durationText(s.endsAt - now)} left
                        </span>
                      </div>
                      <Progress
                        value={progressPercent(s, now)}
                        className="h-1.5"
                        aria-label={`${s.name ?? "Session"}, ends at ${clock(s.endsAt)}`}
                      />
                      <p className="text-xs text-muted-foreground">
                        {[`Ends ${clock(s.endsAt)}`, sessionLabel(s), s.therapist].filter(Boolean).join(" · ")}
                      </p>
                      <NextLine session={s} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Clock className="h-4 w-4 text-primary" aria-hidden />
                Starting soon
              </CardTitle>
              <CardDescription>In the next three hours</CardDescription>
            </CardHeader>
            <CardContent>
              {upcoming.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing booked.</p>
              ) : (
                <ul className="space-y-3" aria-label="Starting soon">
                  {upcoming.map((s) => (
                    <li key={s.id} className="flex gap-3 text-sm">
                      <span className="w-11 shrink-0 tabular-nums">{clock(s.startsAt)}</span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{s.name ?? "No name"}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[sessionLabel(s), s.therapist].filter(Boolean).join(" · ")}
                        </span>
                        <PaymentBadge session={s} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

/** Of the clients whose session ended, how many have the next one booked, by the session they just had. */
function NextBookedBySession({
  steps,
  selected,
  onSelect,
}: {
  steps: NextBookedStep[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <Card className="border-border/50">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarCheck className="h-4 w-4 text-primary" aria-hidden />
          Next one booked, by session
        </CardTitle>
        <CardDescription>
          Clients whose session ended in the last {ENDED_HOURS} hours, by the session they just had. Pick one to see
          those clients in the list below.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul
          className="-mx-2 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-5"
          aria-label="Next one booked, by session"
        >
          {steps.map((step) => {
            const label = <p className="text-xs text-muted-foreground">{step.label}</p>;
            if (step.clients === 0) {
              return (
                <li key={step.id} className="min-w-0 px-2 py-2">
                  {label}
                  <p className="mt-1 text-sm text-muted-foreground">No one</p>
                </li>
              );
            }
            const pressed = selected === step.id;
            return (
              <li key={step.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onSelect(step.id)}
                  aria-pressed={pressed}
                  aria-label={`${step.label.replace("→", "to")}: ${step.booked} of ${step.clients} booked`}
                  className={cn(
                    "w-full rounded-lg border px-2 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    pressed ? "border-primary bg-primary/5" : "border-transparent"
                  )}
                >
                  {label}
                  <p className="mt-0.5 text-sm text-foreground">
                    <span className="font-heading text-xl font-bold tabular-nums">{step.booked}</span> of{" "}
                    {step.clients} booked
                  </p>
                  <Progress value={(step.booked / step.clients) * 100} className="mt-2 h-1.5" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

function SessionBadge({ session }: { session: LiveSession }) {
  const first = session.sessionNumber === 1;
  return (
    <Badge variant={first ? "default" : "outline"} className="font-normal">
      {sessionLabel(session)}
    </Badge>
  );
}

function NextLine({ session }: { session: LiveSession }) {
  return session.nextAt === null ? (
    <p className="text-xs font-medium text-amber-700 dark:text-amber-500">Nothing booked next</p>
  ) : (
    <p className="flex items-center gap-1 text-xs text-muted-foreground">
      <CalendarCheck className="h-3 w-3" aria-hidden />
      Next {dayAndTime(session.nextAt)}
    </p>
  );
}
