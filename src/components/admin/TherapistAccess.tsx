import { useMemo, useState } from "react";
import { format } from "date-fns";
import { Loader2, Stethoscope, Trash2, UserPlus } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { type LinkedTherapist, useLinkTherapist, useTherapistAccess, useUnlinkTherapist } from "@/hooks/useTherapist";
import { acuityCalendarEmails } from "@/lib/therapistArea";

function RemoveButton({ therapist }: { therapist: LinkedTherapist }) {
  const unlink = useUnlinkTherapist();
  const { toast } = useToast();
  const who = therapist.name || therapist.email || "this account";
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Remove therapist access for ${who}`} disabled={unlink.isPending}>
          {unlink.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove therapist access?</AlertDialogTitle>
          <AlertDialogDescription>
            {who} will no longer see {therapist.calendarName ?? "this calendar"}'s sessions. Their account stays, so you can link it
            again later.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep access</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              unlink.mutate(therapist.userId, {
                onSuccess: () => toast({ title: "Access removed" }),
                onError: (error) => toast({ title: "Couldn't remove access", description: error.message, variant: "destructive" }),
              })
            }
          >
            Remove access
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function TherapistAccess() {
  const access = useTherapistAccess();
  const link = useLinkTherapist();
  const { toast } = useToast();
  const [calendarId, setCalendarId] = useState<string>("");
  const [email, setEmail] = useState("");
  const [sendSetupEmail, setSendSetupEmail] = useState(true);

  const linkedCalendars = useMemo(
    () => new Set((access.data?.therapists ?? []).map((t) => t.calendarId)),
    [access.data],
  );
  const freeCalendars = (access.data?.calendars ?? []).filter((cal) => !linkedCalendars.has(cal.id));
  const chosen = freeCalendars.find((cal) => String(cal.id) === calendarId);
  const calendarEmails = acuityCalendarEmails(chosen?.email);

  const onCalendarChange = (value: string) => {
    setCalendarId(value);
    const calendar = freeCalendars.find((cal) => String(cal.id) === value);
    // Fill in the email Acuity holds for that calendar. When it holds several,
    // staff pick one, because only one can be the therapist's sign-in.
    const emails = acuityCalendarEmails(calendar?.email);
    setEmail(emails.length === 1 ? emails[0] : "");
  };

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!chosen || !email.trim()) return;
    link.mutate(
      { email: email.trim(), calendarId: chosen.id, calendarName: chosen.name, sendSetupEmail },
      {
        onSuccess: (result) => {
          toast({
            title: "Therapist access given",
            description: result.emailSent
              ? `We've emailed ${email.trim()} a link to set their password.`
              : result.created
                ? "The account was created but the set-up email didn't send. Ask them to use Forgot password."
                : "They can sign in with their existing password.",
          });
          setCalendarId("");
          setEmail("");
          setSendSetupEmail(true);
        },
        onError: (error) => toast({ title: "Couldn't give access", description: error.message, variant: "destructive" }),
      },
    );
  };

  return (
    <div className="space-y-6">
      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <UserPlus className="h-4 w-4" />
            Give access
          </CardTitle>
        </CardHeader>
        <CardContent>
          {access.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="therapist-calendar">Acuity calendar</Label>
                  <Select value={calendarId} onValueChange={onCalendarChange}>
                    <SelectTrigger id="therapist-calendar">
                      <SelectValue placeholder="Choose a calendar" />
                    </SelectTrigger>
                    <SelectContent>
                      {freeCalendars.map((cal) => (
                        <SelectItem key={cal.id} value={String(cal.id)}>
                          {cal.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {access.data?.calendarsError && (
                    <p className="text-xs text-destructive">Couldn't load calendars from Acuity. Try again shortly.</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="therapist-email">Their email</Label>
                  <Input
                    id="therapist-email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    autoComplete="off"
                  />
                  {calendarEmails.length > 1 && (
                    <div className="space-y-1.5">
                      <p className="text-xs text-muted-foreground">
                        Acuity has {calendarEmails.length} addresses for this calendar. Choose the therapist's own, not a shared
                        inbox:
                      </p>
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Addresses from Acuity">
                        {calendarEmails.map((address) => (
                          <Button
                            key={address}
                            type="button"
                            size="sm"
                            variant={email.trim().toLowerCase() === address ? "default" : "outline"}
                            aria-pressed={email.trim().toLowerCase() === address}
                            className="h-auto max-w-full whitespace-normal break-all px-2 py-1 text-xs"
                            onClick={() => setEmail(address)}
                          >
                            {address}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="therapist-setup-email"
                  checked={sendSetupEmail}
                  onCheckedChange={(checked) => setSendSetupEmail(checked === true)}
                />
                <Label htmlFor="therapist-setup-email" className="text-sm font-normal leading-snug">
                  Email them a link to set their password. New accounts always get this email.
                </Label>
              </div>
              <p className="text-xs text-muted-foreground">
                If the email already belongs to a client account, that account moves to the therapist area and stops seeing client
                pages.
              </p>
              <Button type="submit" disabled={!chosen || !email.trim() || link.isPending}>
                {link.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Give access
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/50">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Stethoscope className="h-4 w-4" />
            Therapists with access
          </CardTitle>
        </CardHeader>
        <CardContent>
          {access.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : access.isError ? (
            <p className="text-sm text-destructive">{(access.error as Error).message}</p>
          ) : access.data && access.data.therapists.length > 0 ? (
            <ul className="divide-y divide-border">
              {access.data.therapists.map((therapist) => (
                <li key={therapist.userId} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{therapist.calendarName ?? `Calendar ${therapist.calendarId}`}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {therapist.email ?? "No email"} · since {format(new Date(therapist.linkedAt), "d MMM yyyy")}
                    </p>
                  </div>
                  <RemoveButton therapist={therapist} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No therapists have access yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
