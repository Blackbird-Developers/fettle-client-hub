import { useEffect, useState } from "react";
import { AlertCircle, CalendarClock, CalendarX, Loader2, Mail, Phone, Stethoscope } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WhatsAppButton } from "@/components/admin/WhatsAppAction";
import { fetchRescheduleSlots, useSessionActions } from "@/hooks/useAdmin";
import { STATUS_LABELS, euros, isUnpaidSoon, statusLabel } from "@/lib/adminReconciliation";
import type { LiveSession } from "@/lib/liveSessions";
import { cn } from "@/lib/utils";

const TIME_ZONE = "Europe/Dublin";
const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IE", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const longDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" });
const dayAndTime = (ms: number) =>
  `${new Date(ms).toLocaleDateString("en-IE", { timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short" })} at ${clock(ms)}`;
const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || null;

/** The small payment badge on a "Starting soon" row. */
export function PaymentBadge({ session }: { session: LiveSession }) {
  const p = session.payment;
  if (!p) return null;
  if (p.status === "paid" && p.check) return <span className="block text-xs text-amber-700">Paid, check</span>;
  if (p.status === "paid") return <span className="block text-xs text-green-700">{statusLabel(p)}</span>;
  if (isUnpaidSoon(session)) return <span className="block text-xs font-medium text-red-700">Not paid</span>;
  if (p.status === "no_charge" || p.status === "insurer") return <span className="block text-xs text-muted-foreground">{STATUS_LABELS[p.status]}</span>;
  return null;
}

function clientEmailLink(s: LiveSession): string | null {
  if (!s.email) return null;
  const subject = `Your Fettle session at ${clock(s.startsAt)}`;
  const body = [
    `Hi ${firstName(s.name) ?? "there"},`,
    "",
    `Just a quick note that payment for your session at ${clock(s.startsAt)} hasn't come through yet. You can pay in My Fettle at https://my.fettle.ie, or reply to this email and we'll help.`,
    "",
    "Thanks,",
    "The Fettle team",
  ].join("\n");
  return `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function therapistEmailLink(s: LiveSession): string | null {
  if (!s.therapistEmail) return null;
  const subject = `Your ${clock(s.startsAt)} session: payment not received yet`;
  const body = [
    `Hi ${firstName(s.therapist) ?? "there"},`,
    "",
    `A heads-up that your ${clock(s.startsAt)} session with ${firstName(s.name) ?? "your client"} hasn't been paid yet. We're contacting them and will let you know if the session is moved or cancelled.`,
    "",
    "Thanks,",
    "The Fettle team",
  ].join("\n");
  return `mailto:${encodeURIComponent(s.therapistEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Live page: sessions in the next three hours that haven't been paid, with what to do about each. */
export function UnpaidSoonCard({ sessions, paymentCheck }: { sessions: LiveSession[]; paymentCheck?: "ok" | "unavailable" }) {
  const unpaid = sessions.filter(isUnpaidSoon);
  const [moving, setMoving] = useState<LiveSession | null>(null);
  const [cancelling, setCancelling] = useState<LiveSession | null>(null);

  if (paymentCheck === "unavailable") {
    return (
      <Alert>
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>
          Payments for the next three hours couldn't be checked just now, so nobody is shown as unpaid. It tries again every
          minute.
        </AlertDescription>
      </Alert>
    );
  }
  if (unpaid.length === 0) return null;

  return (
    <Card className="border-red-200">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <AlertCircle className="h-4 w-4 text-red-600" aria-hidden />
          Not paid, starting in the next three hours
        </CardTitle>
        <CardDescription>
          Checked against Stripe, bundles and Acuity just now. Fettle's terms ask for payment 48 hours before a session.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y" aria-label="Not paid, starting soon">
          {unpaid.map((s) => {
            const p = s.payment!;
            const emailClient = clientEmailLink(s);
            const emailTherapist = therapistEmailLink(s);
            return (
              <li key={s.id} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm">
                    <span className="tabular-nums font-medium">{clock(s.startsAt)}</span>{" "}
                    <span className="font-medium">{s.name ?? "No name"}</span>
                    {s.therapist && <span className="text-muted-foreground"> with {s.therapist}</span>}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Badge
                      variant="outline"
                      className={cn(
                        "font-normal",
                        p.colour === "red" ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-700"
                      )}
                    >
                      {STATUS_LABELS[p.status]}
                    </Badge>
                    {p.priceCents !== null && <span className="text-muted-foreground">{euros(p.priceCents)} due</span>}
                    {p.labels.map((l) => (
                      <Badge key={l} variant="secondary" className="font-normal">
                        {l}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[s.phone, s.email].filter(Boolean).join(" · ") || "No phone or email in Acuity"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 lg:max-w-[28rem] lg:justify-end">
                  {s.phone && (
                    <Button size="sm" variant="outline" asChild>
                      <a href={`tel:${s.phone.replace(/[^\d+]/g, "")}`}>
                        <Phone className="mr-1.5 h-4 w-4" aria-hidden />
                        Call
                      </a>
                    </Button>
                  )}
                  <WhatsAppButton phone={s.phone} customerName={s.name} context="payment" />
                  {emailClient && (
                    <Button size="sm" variant="outline" asChild>
                      <a href={emailClient}>
                        <Mail className="mr-1.5 h-4 w-4" aria-hidden />
                        Email client
                      </a>
                    </Button>
                  )}
                  {emailTherapist && (
                    <Button size="sm" variant="outline" asChild>
                      <a href={emailTherapist}>
                        <Stethoscope className="mr-1.5 h-4 w-4" aria-hidden />
                        Email therapist
                      </a>
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setMoving(s)}>
                    <CalendarClock className="mr-1.5 h-4 w-4" aria-hidden />
                    Reschedule
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
                    onClick={() => setCancelling(s)}
                  >
                    <CalendarX className="mr-1.5 h-4 w-4" aria-hidden />
                    Cancel
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
      {moving && <RescheduleDialog session={moving} onClose={() => setMoving(null)} />}
      {cancelling && <CancelDialog session={cancelling} onClose={() => setCancelling(null)} />}
    </Card>
  );
}

function RescheduleDialog({ session, onClose }: { session: LiveSession; onClose: () => void }) {
  const { reschedule } = useSessionActions();
  const [dates, setDates] = useState<string[] | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [times, setTimes] = useState<string[] | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [emailClient, setEmailClient] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetchRescheduleSlots(session.id)
      .then((r) => live && setDates(r.dates ?? []))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [session.id]);

  useEffect(() => {
    if (!date) return;
    let live = true;
    setTimes(null);
    setTime(null);
    fetchRescheduleSlots(session.id, date)
      .then((r) => live && setTimes(r.times ?? []))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [session.id, date]);

  const save = async () => {
    if (!time) return;
    setError(null);
    try {
      await reschedule.mutateAsync({ appointmentId: session.id, datetime: time, emailClient });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't move the session.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Move {firstName(session.name) ?? "this client"}'s session</DialogTitle>
          <DialogDescription>
            {dayAndTime(session.startsAt)}
            {session.therapist ? ` with ${session.therapist}` : ""}. Times shown are this therapist's open slots in Acuity for the
            next four weeks.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-sm font-medium">Day</p>
            {dates === null && !error ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Checking Acuity…
              </p>
            ) : dates && dates.length === 0 ? (
              <p className="text-sm text-muted-foreground">No open days in the next four weeks. Move it in Acuity instead.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Day">
                {(dates ?? []).map((d) => (
                  <Button key={d} size="sm" variant={d === date ? "default" : "outline"} onClick={() => setDate(d)}>
                    {longDay(d)}
                  </Button>
                ))}
              </div>
            )}
          </div>
          {date && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Time</p>
              {times === null ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Checking Acuity…
                </p>
              ) : times.length === 0 ? (
                <p className="text-sm text-muted-foreground">No open times that day.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Time">
                  {times.map((t) => (
                    <Button key={t} size="sm" variant={t === time ? "default" : "outline"} onClick={() => setTime(t)}>
                      {clock(Date.parse(t))}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Checkbox id="move-email" checked={emailClient} onCheckedChange={(v) => setEmailClient(v === true)} />
            <Label htmlFor="move-email" className="text-sm font-normal">
              Let Acuity email the client the new time
            </Label>
          </div>
          {error && <p className="text-sm text-red-700">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep as it is
          </Button>
          <Button onClick={save} disabled={!time || reschedule.isPending}>
            {reschedule.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
            {time ? `Move to ${longDay(date!)} at ${clock(Date.parse(time))}` : "Move session"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ session, onClose }: { session: LiveSession; onClose: () => void }) {
  const { cancel } = useSessionActions();
  const [reason, setReason] = useState("Not paid");
  const [emailClient, setEmailClient] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setError(null);
    try {
      await cancel.mutateAsync({ appointmentId: session.id, emailClient, reason: reason.trim() || undefined });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't cancel the session.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Cancel {firstName(session.name) ?? "this client"}'s session?</DialogTitle>
          <DialogDescription>
            {dayAndTime(session.startsAt)}
            {session.therapist ? ` with ${session.therapist}` : ""}. This cancels it in Acuity and frees the slot. It can't be
            undone from here.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">Note in Acuity</Label>
            <Textarea id="cancel-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} rows={2} />
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="cancel-email" checked={emailClient} onCheckedChange={(v) => setEmailClient(v === true)} />
            <Label htmlFor="cancel-email" className="text-sm font-normal">
              Let Acuity email the client that it's cancelled
            </Label>
          </div>
          {error && <p className="text-sm text-red-700">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep the session
          </Button>
          <Button variant="destructive" onClick={save} disabled={cancel.isPending}>
            {cancel.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
            Cancel session
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
