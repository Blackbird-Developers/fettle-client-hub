import { type ReactNode, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import {
  AUDIENCE_LABELS,
  type AudienceFilter,
  GROUP_LABELS,
  GROUP_ORDER,
  type HubEmail,
  type HubEmailGroup,
  STATUS_LABELS,
  filterHubEmails,
  findHubEmail,
  sortedHubEmails,
} from "@/lib/hubEmails";

// Admin > Email > Hub emails: every email the hub sends itself, who gets it,
// what sends it, and its wording rendered with made-up sample data (the
// catalogue and sample data are in src/lib/hubEmails.ts). Read-only.
// The chosen email is kept in the URL (?email=<id>), so a link can point at one.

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

function EmailList({
  emails,
  selectedId,
  onSelect,
}: {
  emails: HubEmail[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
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

function EmailDetail({ email }: { email: HubEmail }) {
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
        <dl className="space-y-3">
          <Fact label="Subject">{rendered ? rendered.subject : email.subjectPattern}</Fact>
          {rendered && rendered.subject !== email.subjectPattern && (
            <Fact label="Subject pattern">
              <span className="text-muted-foreground">{email.subjectPattern}</span>
            </Fact>
          )}
          <Fact label="When it's sent">{email.trigger}</Fact>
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

export function HubEmails() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<AudienceFilter>("all");
  const all = useMemo(() => sortedHubEmails(), []);
  const shown = filterHubEmails(filter, all);
  const chosen = findHubEmail(params.get("email"));
  const selected = chosen && shown.includes(chosen) ? chosen : shown[0];
  const sending = all.filter((email) => email.status === "live").length;

  const select = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("email", id);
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

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr] xl:grid-cols-[20rem_1fr]">
        <div className="lg:sticky lg:top-4 lg:self-start">
          <EmailList emails={shown} selectedId={selected?.id} onSelect={select} />
        </div>
        {selected && <EmailDetail key={selected.id} email={selected} />}
      </div>
    </div>
  );
}
