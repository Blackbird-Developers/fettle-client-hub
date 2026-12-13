import { Loader2, Mail, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useTherapistClient } from "@/hooks/useTherapist";
import { type TherapistSession, formatDateTime, hasNoShowLabel, sessionNumberLabel } from "@/lib/therapistArea";
import { JoinButton } from "./SessionRow";

interface SessionDetailsSheetProps {
  session: TherapistSession | null;
  now: number;
  onClose: () => void;
}

const HISTORY_SHOWN = 12;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function ClientHistory({ clientKey }: { clientKey: string }) {
  const history = useTherapistClient(clientKey);
  if (history.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading sessions together
      </p>
    );
  }
  if (history.isError || !history.data) {
    return <p className="text-sm text-muted-foreground">Couldn't load past sessions just now.</p>;
  }
  const { completed, upcoming, sessions } = history.data;
  return (
    <div className="space-y-2">
      <p className="text-sm">
        {completed} completed{upcoming > 0 ? `, ${upcoming} booked` : ""}
      </p>
      <ul className="space-y-1 text-sm">
        {sessions.slice(0, HISTORY_SHOWN).map((entry) => (
          <li key={entry.id} className="flex items-center justify-between gap-3">
            <span className={entry.canceled ? "text-muted-foreground line-through" : ""}>{formatDateTime(entry.start)}</span>
            <span className="truncate text-xs text-muted-foreground">{entry.canceled ? "Cancelled" : entry.type}</span>
          </li>
        ))}
      </ul>
      {sessions.length > HISTORY_SHOWN && (
        <p className="text-xs text-muted-foreground">Showing the latest {HISTORY_SHOWN} of {sessions.length}.</p>
      )}
    </div>
  );
}

export function SessionDetailsSheet({ session, now, onClose }: SessionDetailsSheetProps) {
  return (
    <Sheet open={Boolean(session)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {session && (
          <div className="space-y-6">
            <SheetHeader className="space-y-1 text-left">
              <SheetTitle className="font-heading text-xl">{session.client.name}</SheetTitle>
              <SheetDescription>
                {formatDateTime(session.start)}
                {session.durationMinutes ? `, ${session.durationMinutes} min` : ""} · {session.type}
              </SheetDescription>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {session.canceled ? (
                  <Badge variant="secondary">Cancelled</Badge>
                ) : (
                  <Badge variant="outline">{sessionNumberLabel(session.sessionNumber)}</Badge>
                )}
                {hasNoShowLabel(session.labels) && <Badge variant="destructive">No show</Badge>}
              </div>
            </SheetHeader>

            <JoinButton session={session} now={now} size="default" />

            <Section title="Contact">
              <div className="space-y-1.5 text-sm">
                {session.client.email ? (
                  <a className="flex items-center gap-2 text-primary hover:underline" href={`mailto:${session.client.email}`}>
                    <Mail className="h-4 w-4" />
                    {session.client.email}
                  </a>
                ) : (
                  <p className="text-muted-foreground">No email on the booking</p>
                )}
                {session.client.phone ? (
                  <a className="flex items-center gap-2 text-primary hover:underline" href={`tel:${session.client.phone.replace(/\s+/g, "")}`}>
                    <Phone className="h-4 w-4" />
                    {session.client.phone}
                  </a>
                ) : (
                  <p className="text-muted-foreground">No phone number on the booking</p>
                )}
              </div>
            </Section>

            {!session.canceled && (
              <Section title="Next session with you">
                <p className="text-sm">{session.nextSessionAt ? formatDateTime(session.nextSessionAt) : "Nothing booked yet"}</p>
              </Section>
            )}

            <Separator />

            <Section title="Booking form answers">
              {session.intake.length === 0 ? (
                <p className="text-sm text-muted-foreground">No answers on this booking.</p>
              ) : (
                <div className="space-y-4">
                  {session.intake.map((form) => (
                    <div key={form.name} className="space-y-2">
                      {session.intake.length > 1 && <p className="text-sm font-medium">{form.name}</p>}
                      <dl className="space-y-2">
                        {form.fields.map((field, index) => (
                          <div key={`${field.label}-${index}`}>
                            <dt className="text-xs text-muted-foreground">{field.label}</dt>
                            <dd className="whitespace-pre-wrap text-sm">{field.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <Separator />

            <Section title="Sessions together">
              <ClientHistory clientKey={session.client.key} />
            </Section>

            <p className="text-xs text-muted-foreground">
              Client details are confidential. Please don't copy or share them outside Fettle.
            </p>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
