import { type ReactNode, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  type HubEmailCoverage,
  useFirstSessionBookings,
  useHubEmailCoverage,
  useHubEmailImpact,
  useHubEmailStats,
  useHubEmailSwitches,
  useImportHubEmails,
} from "@/hooks/useHubEmailStats";
import {
  type HubEmailImpact,
  NOT_MEASURED,
  impactByType,
  impactGoal,
  impactLines,
  impactRate,
  isMeasured,
} from "@/lib/hubEmailImpact";
import { formatDate } from "@/lib/customerInsights";
import { type FirstSessionBookings, bookingFigures, bookingLines } from "@/lib/firstSessionBookings";
import {
  EMPTY_STATS,
  type HubEmailStats,
  STATS_PERIODS,
  type StatsPeriod,
  formatCount,
  percent,
  statsByType,
  sumStats,
} from "@/lib/hubEmailStats";
import { cn } from "@/lib/utils";
import {
  AUDIENCE_LABELS,
  type AudienceFilter,
  GROUP_LABELS,
  GROUP_ORDER,
  HUB_EMAILS,
  type HubEmail,
  type HubEmailGroup,
  STATUS_LABELS,
  applySwitches,
  filterHubEmails,
  sortedHubEmails,
} from "@/lib/hubEmails";

// Admin > Email > Hub emails: every email the hub sends itself, who gets it,
// what sends it, how many went out and what happened to them, and its wording
// rendered with made-up sample data (the catalogue and sample data are in
// src/lib/hubEmails.ts; figures from admin_hub_email_stats, impact from
// admin_hub_email_impact). Whether each email is on comes from its setting in
// Supabase (admin-hub-emails, "switches"), falling back to the catalogue if
// that can't be read. Read-only, apart from bringing in Resend's last 30 days
// once.
// The chosen email and view are kept in the URL (?email=<id>&view=compare), so
// a link can point at one.

const FILTERS: { key: AudienceFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "client", label: AUDIENCE_LABELS.client },
  { key: "visitor", label: AUDIENCE_LABELS.visitor },
  { key: "staff", label: AUDIENCE_LABELS.staff },
  { key: "therapist", label: AUDIENCE_LABELS.therapist },
  { key: "not-sent", label: "Not sent" },
];

function StatusBadge({ email }: { email: HubEmail }) {
  if (email.status === "live") return null;
  return (
    <Badge variant="outline" className="whitespace-nowrap font-medium text-muted-foreground">
      {STATUS_LABELS[email.status]}
    </Badge>
  );
}

/** Emails that go out today, from the hub or from Supabase. */
const goesOut = (email: HubEmail) => email.status === "live" || email.status === "supabase";

/** Emails the hub sends (or can send) itself, so it has figures for them. */
const hasFigures = (email: HubEmail) => email.status === "live" || email.status === "off";

function EmailList({
  emails,
  selectedId,
  onSelect,
  sentCounts,
}: {
  emails: HubEmail[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  /** Sends in the chosen period, by email id; null while there are no figures. */
  sentCounts: Map<string, number> | null;
}) {
  // By topic, then everything that doesn't go out in a group of its own.
  type ListGroup = { key: HubEmailGroup | "not-sent"; label: string; items: HubEmail[] };
  const groups = [
    ...GROUP_ORDER.map(
      (group): ListGroup => ({
        key: group,
        label: GROUP_LABELS[group],
        items: emails.filter((email) => goesOut(email) && email.group === group),
      })
    ),
    { key: "not-sent", label: "Not sent", items: emails.filter((email) => !goesOut(email)) } satisfies ListGroup,
  ].filter((g) => g.items.length > 0);

  if (emails.length === 0) {
    return <p className="text-sm text-muted-foreground">No emails here.</p>;
  }

  return (
    <nav aria-label="Hub emails" className="space-y-5">
      {groups.map(({ key, label, items }) => (
        <div key={key}>
          <h2 className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</h2>
          <ul className="space-y-0.5">
            {items.map((email) => {
              const selected = email.id === selectedId;
              return (
                <li key={email.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(email.id)}
                    aria-current={selected ? "true" : undefined}
                    className={cn(
                      "w-full rounded-md px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "bg-primary/10" : "hover:bg-muted"
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn("text-sm font-medium", selected && "text-primary")}>{email.name}</span>
                      {/* In the Not sent group, only "Switched off" needs saying. */}
                      {email.status !== "unused" && <StatusBadge email={email} />}
                      {email.status === "live" && sentCounts?.has(email.id) && (
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {formatCount(sentCounts.get(email.id) ?? 0)} sent
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {AUDIENCE_LABELS[email.audience]} · {email.subjectPattern}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[9rem_1fr] sm:gap-3">
      <dt className="text-xs font-medium text-muted-foreground sm:pt-0.5">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2">
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export type ImpactState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; byType: Map<string, HubEmailImpact> };

const dublinTime = new Intl.DateTimeFormat("en-IE", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Dublin",
});

function ImpactBlock({ email, state }: { email: HubEmail; state: ImpactState }) {
  if (NOT_MEASURED[email.id]) return <p className="text-xs text-muted-foreground">{NOT_MEASURED[email.id]}</p>;
  if (!isMeasured(email.id)) return null;
  if (state.kind === "loading") return <p className="text-xs text-muted-foreground">Working out impact…</p>;
  if (state.kind === "error") return <p className="text-xs text-muted-foreground">Impact isn't available yet.</p>;
  const impact = state.byType.get(email.id);
  return (
    <div className="space-y-1 rounded-md border bg-muted/30 px-3 py-2" aria-label="Impact" role="group">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <p className="text-lg font-semibold tabular-nums">{impact ? impactRate(impact) : "n/a"}</p>
        <p className="text-xs text-muted-foreground">Impact: {impactGoal(email.id, impact)}</p>
      </div>
      {(impact ? impactLines(email.id, impact) : ["No one to count yet."]).map((line) => (
        <p key={line} className="text-xs text-muted-foreground">
          {line}
        </p>
      ))}
    </div>
  );
}

export type FirstSessionState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; bookings: FirstSessionBookings };

/** The email that comes with this block of booking figures. */
const FIRST_SESSION = "first_session";

/** "After a first session": who booked again, and the group that got no email. */
function FirstSessionBlock({ state }: { state: FirstSessionState }) {
  if (state.kind === "loading") return <p className="text-xs text-muted-foreground">Counting bookings…</p>;
  if (state.kind === "error") return <p className="text-xs text-muted-foreground">Bookings aren't available right now.</p>;
  const b = state.bookings;
  return (
    <section aria-label="Bookings after this email" className="space-y-2">
      <h4 className="text-sm font-medium">Bookings after this email</h4>
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {bookingFigures(b).map((figure) => (
          <Figure key={figure.label} label={figure.label} value={figure.value} hint={figure.hint} />
        ))}
      </div>
      <ul className="space-y-1 text-xs text-muted-foreground">
        {bookingLines(b).map((line) => (
          <li key={line}>{line}</li>
        ))}
        {b.dataAsOf && (
          <li>
            Bookings count up to {dublinTime.format(new Date(b.dataAsOf))}, when the hub last copied them from Acuity.
          </li>
        )}
      </ul>
    </section>
  );
}

export type FiguresState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; stats: HubEmailStats | undefined; started: boolean };

function EmailFigures({
  email,
  periodLabel,
  state,
  impact,
  firstSession,
  coverage,
}: {
  email: HubEmail;
  periodLabel: string;
  state: FiguresState;
  impact: ImpactState;
  firstSession: FirstSessionState;
  coverage: HubEmailCoverage | undefined;
}) {
  if (email.status === "supabase") {
    return <p className="text-sm text-muted-foreground">Supabase sends this one, so the hub has no figures for it.</p>;
  }
  if (!hasFigures(email)) return null;
  if (state.kind === "loading") return <p className="text-sm text-muted-foreground">Loading figures…</p>;
  if (state.kind === "error") return <p className="text-sm text-muted-foreground">Figures aren't available yet.</p>;

  const portalInvite = email.id.startsWith("portal_invite_");
  const s = state.stats ?? EMPTY_STATS;
  if (!portalInvite && !state.started && s.sent === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No figures yet. Each send is counted from the day recording starts.
      </p>
    );
  }

  return (
    <section aria-label="Figures" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">{periodLabel}</h3>
        {s.lastSent && <p className="text-xs text-muted-foreground">Last sent {formatDate(s.lastSent)}</p>}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Figure
          label="Sent"
          value={formatCount(s.sent)}
          hint={s.recipients > 0 ? `to ${formatCount(s.recipients)} ${s.recipients === 1 ? "person" : "people"}` : undefined}
        />
        <Figure label="Delivered" value={percent(s.delivered, s.sent)} hint={formatCount(s.delivered)} />
        <Figure label="Opened" value={percent(s.opened, s.delivered)} hint={formatCount(s.opened)} />
        <Figure label="Clicked" value={percent(s.clicked, s.delivered)} hint={formatCount(s.clicked)} />
        <Figure label="Bounced" value={formatCount(s.bounced)} />
        <Figure label="Marked as spam" value={formatCount(s.complained)} />
      </div>
      {email.id === FIRST_SESSION ? (
        <FirstSessionBlock state={firstSession} />
      ) : (
        <ImpactBlock email={email} state={impact} />
      )}
      <ul className="space-y-1 text-xs text-muted-foreground">
        <li>
          Opened and clicked are shares of delivered emails. Opens are a guide only: some email apps load images by
          themselves, and others block them.
        </li>
        {s.failed > 0 && (
          <li>
            {s.failed === 1
              ? "1 more wasn't sent: Resend refused it or couldn't be reached."
              : `${formatCount(s.failed)} more weren't sent: Resend refused them or couldn't be reached.`}
          </li>
        )}
        {s.imported > 0 && (
          <li>
            {formatCount(s.imported)} of these came from Resend's history, which keeps only each email's last status.
          </li>
        )}
        {s.imported > 0 && email.id === "booking_confirmed_card" && (
          <li>Booking confirmations from Resend's history all count here, as card and referral credit ones share a subject.</li>
        )}
        {portalInvite && coverage?.portalSince && <li>Counted since {formatDate(coverage.portalSince)}.</li>}
        {isMeasured(email.id) && (
          <li>Impact counts what people did after the email, not what it caused: some would have done it anyway.</li>
        )}
        {isMeasured(email.id) && impact.kind === "ready" && impact.byType.get(email.id)?.dataAsOf && (
          <li>
            Payments and bookings count up to {dublinTime.format(new Date(impact.byType.get(email.id)!.dataAsOf!))},
            when the hub last copied them from Stripe and Acuity.
          </li>
        )}
      </ul>
    </section>
  );
}

type PreviewMode = "email" | "phone" | "text";

/** The email's HTML in a sandboxed frame (no scripts), sized to its content, with links switched off. */
function EmailFrame({ html, width, title }: { html: string; width: "full" | "phone"; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(560);
  const onLoad = () => {
    const doc = ref.current?.contentDocument;
    if (!doc) return;
    // A preview, so following its links would only open the hub inside the frame.
    doc.addEventListener("click", (event) => {
      if ((event.target as Element | null)?.closest?.("a")) event.preventDefault();
    });
    setHeight(Math.max(doc.documentElement.scrollHeight, 200) + 8);
  };
  return (
    <div className="overflow-x-auto rounded-md border bg-[#f5f3f0]">
      <iframe
        ref={ref}
        title={title}
        srcDoc={html}
        sandbox="allow-same-origin"
        onLoad={onLoad}
        className={cn("mx-auto block border-0 bg-white", width === "phone" ? "w-[375px]" : "w-full")}
        style={{ height }}
      />
    </div>
  );
}

type SwitchesState = "loading" | "error" | "ready";

/** What the email's setting in Supabase says, in a sentence. */
function switchText(email: HubEmail, state: SwitchesState): string | null {
  if (!email.switch) return null;
  if (email.switchOn !== undefined) return email.switchOn ? email.switch.on : email.switch.off;
  return state === "loading"
    ? "Checking the setting in Supabase."
    : "Couldn't read the setting in Supabase just now, so this shows what the page was last told.";
}

function EmailDetail({
  email,
  periodLabel,
  figures,
  impact,
  firstSession,
  coverage,
  switches,
}: {
  email: HubEmail;
  periodLabel: string;
  figures: FiguresState;
  impact: ImpactState;
  firstSession: FirstSessionState;
  coverage: HubEmailCoverage | undefined;
  switches: SwitchesState;
}) {
  const onOff = switchText(email, switches);
  const rendered = useMemo(() => email.render?.(), [email]);
  const [mode, setMode] = useState<PreviewMode>("email");
  const showMode = mode === "text" && !rendered?.text ? "email" : mode;

  return (
    <Card>
      <CardHeader className="space-y-1 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-lg">{email.name}</CardTitle>
          <Badge variant="secondary" className="font-medium">
            {AUDIENCE_LABELS[email.audience]}
          </Badge>
          <StatusBadge email={email} />
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <EmailFigures
          email={email}
          periodLabel={periodLabel}
          state={figures}
          impact={impact}
          firstSession={firstSession}
          coverage={coverage}
        />
        <dl className="space-y-3">
          <Fact label="Subject">{rendered ? rendered.subject : email.subjectPattern}</Fact>
          {rendered && rendered.subject !== email.subjectPattern && (
            <Fact label="Subject pattern">
              <span className="text-muted-foreground">{email.subjectPattern}</span>
            </Fact>
          )}
          <Fact label="When it's sent">{email.trigger}</Fact>
          {onOff && <Fact label="On or off">{onOff}</Fact>}
          {email.to && <Fact label="To">{email.to}</Fact>}
          <Fact label="From">{email.from}</Fact>
          {email.replyTo && <Fact label="Replies go to">{email.replyTo}</Fact>}
          <Fact label="Sent by">
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{email.sentBy}</code>
          </Fact>
          <Fact label="Wording in">
            <code className="break-all rounded bg-muted px-1.5 py-0.5 text-xs">{email.templatePath}</code>
          </Fact>
          <Fact label="Record of sends">{email.record}</Fact>
          {email.notes?.map((note) => (
            <Fact key={note} label="Good to know">
              {note}
            </Fact>
          ))}
        </dl>

        {rendered ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">Preview with made-up sample data</p>
              <ToggleGroup
                type="single"
                value={showMode}
                onValueChange={(value) => value && setMode(value as PreviewMode)}
                variant="outline"
                size="sm"
                aria-label="Preview"
              >
                <ToggleGroupItem value="email" className="text-xs">
                  Email
                </ToggleGroupItem>
                <ToggleGroupItem value="phone" className="text-xs">
                  Phone width
                </ToggleGroupItem>
                {rendered.text && (
                  <ToggleGroupItem value="text" className="text-xs">
                    Plain text
                  </ToggleGroupItem>
                )}
              </ToggleGroup>
            </div>
            {showMode === "text" ? (
              <pre className="max-h-[640px] overflow-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-4 font-sans text-sm">
                {rendered.text}
              </pre>
            ) : (
              <EmailFrame
                key={`${email.id}-${showMode}`}
                html={rendered.html}
                width={showMode === "phone" ? "phone" : "full"}
                title={`Preview of ${email.name}`}
              />
            )}
          </div>
        ) : (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            {email.status === "supabase"
              ? "Supabase sends this one, and its wording is kept in the Supabase dashboard, so there's no preview here."
              : "Nothing sends this email, so there's no preview."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** What the figures cover, in a sentence. */
function coverageText(coverage: HubEmailCoverage): string {
  const { hubSince, liveSince, imported } = coverage;
  if (!hubSince) return "Each hub email is counted from the day recording starts.";
  if (imported > 0 && liveSince && liveSince > hubSince) {
    return `Counting since ${formatDate(hubSince)}. Until ${formatDate(liveSince)} the figures come from Resend's history, which keeps only each email's last status.`;
  }
  return `Counting since ${formatDate(hubSince)}.`;
}

type View = "emails" | "compare";

function CompareTable({
  emails,
  byType,
  statsState,
  impact,
  firstSession,
  onOpen,
}: {
  emails: HubEmail[];
  byType: Map<string, HubEmailStats>;
  statsState: "loading" | "error" | "ready";
  impact: ImpactState;
  firstSession: FirstSessionState;
  onOpen: (id: string) => void;
}) {
  const rows = emails.filter(hasFigures);
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing here is sent by the hub, so there are no figures.</p>;
  }
  const dash = statsState === "loading" ? "…" : "n/a";
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Email</TableHead>
            <TableHead className="text-right">Sent</TableHead>
            <TableHead className="text-right">Opened</TableHead>
            <TableHead className="text-right">Clicked</TableHead>
            <TableHead className="text-right">Impact</TableHead>
            <TableHead>Counts as impact</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((email) => {
            const s = statsState === "ready" ? (byType.get(email.id) ?? EMPTY_STATS) : null;
            const measured = isMeasured(email.id);
            const result = impact.kind === "ready" ? impact.byType.get(email.id) : undefined;
            let rate = "n/a";
            let pending = result?.waiting ?? 0;
            let goal = measured ? impactGoal(email.id, result) : "Not measured (staff alert)";
            if (measured && impact.kind === "loading") rate = "…";
            else if (result) rate = impactRate(result);
            if (email.id === FIRST_SESSION) {
              const b = firstSession.kind === "ready" ? firstSession.bookings : null;
              rate = firstSession.kind === "loading" ? "…" : b ? percent(b.email.booked, b.email.clients) : "n/a";
              pending = b?.email.waiting ?? 0;
              goal = `booked again within ${b?.outcomeDays ?? 30} days (see the email for the group without it)`;
            } else if (NOT_MEASURED[email.id] && email.audience !== "staff") {
              goal = "Not measured here";
            }
            return (
              <TableRow key={email.id}>
                <TableCell>
                  <button
                    type="button"
                    onClick={() => onOpen(email.id)}
                    className="text-left text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {email.name}
                  </button>
                  <span className="block text-xs text-muted-foreground">{AUDIENCE_LABELS[email.audience]}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{s ? formatCount(s.sent) : dash}</TableCell>
                <TableCell className="text-right tabular-nums">{s ? percent(s.opened, s.delivered) : dash}</TableCell>
                <TableCell className="text-right tabular-nums">{s ? percent(s.clicked, s.delivered) : dash}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {rate}
                  {pending > 0 && (
                    <span className="block text-xs text-muted-foreground">{formatCount(pending)} still counting</span>
                  )}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{goal}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        Opened and clicked are shares of delivered emails. Impact counts what people did after the email, not what it
        caused, and leaves out anyone still inside their time.
      </p>
    </div>
  );
}

function FiguresBar({
  period,
  onPeriod,
  view,
  onView,
  emails,
  byType,
  statsState,
  coverage,
}: {
  period: StatsPeriod;
  onPeriod: (period: StatsPeriod) => void;
  view: View;
  onView: (view: View) => void;
  emails: HubEmail[];
  byType: Map<string, HubEmailStats>;
  statsState: "loading" | "error" | "ready";
  coverage: HubEmailCoverage | undefined;
}) {
  const importer = useImportHubEmails();
  const label = STATS_PERIODS.find((p) => p.key === period)?.label ?? "";
  const total = sumStats(emails.filter(hasFigures).map((email) => byType.get(email.id) ?? EMPTY_STATS));
  // Only once live recording has started, so the import and the live figures meet.
  const canImport = statsState === "ready" && !!coverage?.liveSince && coverage.imported === 0;

  let summary: string;
  if (statsState === "loading") summary = "Loading figures…";
  else if (statsState === "error") summary = "Figures aren't available yet.";
  else if (!emails.some(hasFigures)) summary = "Nothing here is sent by the hub, so there are no figures.";
  else
    summary = `${label}: ${formatCount(total.sent)} sent, ${percent(total.delivered, total.sent)} delivered, ${percent(
      total.opened,
      total.delivered
    )} opened, ${percent(total.clicked, total.delivered)} clicked.`;

  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border bg-muted/20 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{summary}</p>
        {coverage && statsState === "ready" && <p className="text-xs text-muted-foreground">{coverageText(coverage)}</p>}
        {importer.isSuccess && (
          <p className="text-xs text-muted-foreground" role="status">
            Brought in {formatCount(importer.data.recorded)} emails from Resend.
            {importer.data.unrecognised > 0 &&
              ` ${formatCount(importer.data.unrecognised)} from the hub's address didn't match an email on this page.`}
          </p>
        )}
        {importer.isError && (
          <p className="text-xs text-destructive" role="alert">
            Couldn't bring them in: {importer.error.message}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canImport && (
          <Button variant="outline" size="sm" onClick={() => importer.mutate()} disabled={importer.isPending}>
            {importer.isPending ? "Bringing them in…" : "Bring in Resend's last 30 days"}
          </Button>
        )}
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(value) => value && onView(value as View)}
          variant="outline"
          size="sm"
          aria-label="View"
        >
          <ToggleGroupItem value="emails" className="text-xs">
            Each email
          </ToggleGroupItem>
          <ToggleGroupItem value="compare" className="text-xs">
            Compare all
          </ToggleGroupItem>
        </ToggleGroup>
        <Select value={period} onValueChange={(value) => onPeriod(value as StatsPeriod)}>
          <SelectTrigger className="h-9 w-40" aria-label="Period">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATS_PERIODS.map((p) => (
              <SelectItem key={p.key} value={p.key}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

export function HubEmails() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<AudienceFilter>("all");
  const [period, setPeriod] = useState<StatsPeriod>("30d");
  const switches = useHubEmailSwitches();
  const switchesState: SwitchesState = switches.isError ? "error" : switches.data ? "ready" : "loading";
  // Each email's real state from its setting in Supabase, once read.
  const all = useMemo(() => sortedHubEmails(applySwitches(HUB_EMAILS, switches.data)), [switches.data]);
  const shown = filterHubEmails(filter, all);
  const chosenId = params.get("email");
  const chosen = all.find((email) => email.id === chosenId);
  const selected = chosen && shown.includes(chosen) ? chosen : shown[0];
  const sending = all.filter((email) => email.status === "live").length;

  const view: View = params.get("view") === "compare" ? "compare" : "emails";
  const stats = useHubEmailStats(period);
  const impactQuery = useHubEmailImpact(period);
  const showsFirstSession =
    view === "compare" ? shown.some((email) => email.id === FIRST_SESSION) : selected?.id === FIRST_SESSION;
  const firstSessionQuery = useFirstSessionBookings(period, showsFirstSession);
  const coverage = useHubEmailCoverage();
  const byType = useMemo(() => statsByType(stats.data ?? []), [stats.data]);
  const statsState: "loading" | "error" | "ready" = stats.isError ? "error" : stats.data ? "ready" : "loading";
  const started = !!coverage.data?.hubSince;
  const sentCounts = useMemo(() => {
    if (statsState !== "ready") return null;
    const counts = new Map<string, number>();
    for (const email of all) {
      const sent = byType.get(email.id)?.sent ?? 0;
      // Before recording starts, a row of zeros would only mislead.
      if (sent > 0 || started || email.id.startsWith("portal_invite_")) counts.set(email.id, sent);
    }
    return counts;
  }, [all, byType, started, statsState]);
  const periodLabel = STATS_PERIODS.find((p) => p.key === period)?.label ?? "";
  const figures: FiguresState =
    statsState === "ready"
      ? { kind: "ready", stats: selected ? byType.get(selected.id) : undefined, started }
      : { kind: statsState };

  const impact: ImpactState = useMemo(() => {
    if (impactQuery.isError) return { kind: "error" };
    if (!impactQuery.data) return { kind: "loading" };
    return { kind: "ready", byType: impactByType(impactQuery.data) };
  }, [impactQuery.data, impactQuery.isError]);

  const firstSession: FirstSessionState = firstSessionQuery.isError
    ? { kind: "error" }
    : firstSessionQuery.data
      ? { kind: "ready", bookings: firstSessionQuery.data }
      : { kind: "loading" };

  const select = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("email", id);
    next.delete("view");
    setParams(next, { replace: true });
  };
  const changeView = (value: View) => {
    const next = new URLSearchParams(params);
    if (value === "compare") next.set("view", "compare");
    else next.delete("view");
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {sending} emails go out from the hub today. Klaviyo and Acuity send their own emails, which aren't listed
          here.
        </p>
        <ToggleGroup
          type="single"
          value={filter}
          onValueChange={(value) => value && setFilter(value as AudienceFilter)}
          variant="outline"
          size="sm"
          aria-label="Show emails for"
          className="flex-wrap justify-start"
        >
          {FILTERS.map(({ key, label }) => (
            <ToggleGroupItem key={key} value={key} className="text-xs">
              {label} <span className="ml-1 text-muted-foreground">{filterHubEmails(key, all).length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <FiguresBar
        period={period}
        onPeriod={setPeriod}
        view={view}
        onView={changeView}
        emails={shown}
        byType={byType}
        statsState={statsState}
        coverage={coverage.data}
      />

      {view === "compare" ? (
        <CompareTable
          emails={shown}
          byType={byType}
          statsState={statsState}
          impact={impact}
          firstSession={firstSession}
          onOpen={select}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr] xl:grid-cols-[20rem_1fr]">
          <div className="lg:sticky lg:top-4 lg:self-start">
            <EmailList
              emails={shown}
              selectedId={selected?.id}
              onSelect={select}
              sentCounts={sentCounts}
            />
          </div>
          {selected && (
            <EmailDetail
              key={selected.id}
              email={selected}
              periodLabel={periodLabel}
              figures={figures}
              impact={impact}
              firstSession={firstSession}
              coverage={coverage.data}
              switches={switchesState}
            />
          )}
        </div>
      )}
    </div>
  );
}
