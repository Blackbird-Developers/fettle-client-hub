import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CheckCircle, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { STOP_REASON_LABELS } from "@/lib/checkin";
import {
  type StopReason,
  bookingTarget,
  isCheckinChoice,
  isCheckinToken,
} from "../../supabase/functions/checkin-emails/logic.ts";

// Landing page for the links in the day-7 check-in email
// (supabase/functions/checkin-emails). ?t = the email's token, ?c = the
// choice:
//   book, times  records the choice (checkin-response), then opens the
//                booking wizard: with the same therapist for book. Booking
//                opens even if recording fails or the link is incomplete.
//   stop         asks why they're stopping for now. Nothing is recorded
//                until they pick a reason, because link scanners in inboxes
//                open every link in an email.
// No sign-in needed here; the booking wizard asks for it as usual.

/** How long booking waits for the choice to be recorded before opening anyway. */
const RECORD_WAIT_MS = 1500;

type StopState = "asking" | "saving" | "done" | "error";

export default function CheckIn() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const t = searchParams.get("t");
  const c = searchParams.get("c");
  const service = searchParams.get("service");
  const therapist = searchParams.get("therapist");
  const goesToBooking = c === "book" || c === "times";
  const [state, setState] = useState<StopState>("asking");

  useEffect(() => {
    if (!goesToBooking || !isCheckinChoice(c)) return;
    let cancelled = false;
    const record = (async () => {
      if (!isCheckinToken(t)) return;
      try {
        await supabase.functions.invoke("checkin-response", { body: { t, c } });
      } catch {
        // Booking still opens; only the choice goes unrecorded.
      }
    })();
    const wait = new Promise((resolve) => setTimeout(resolve, RECORD_WAIT_MS));
    void Promise.race([record, wait]).then(() => {
      if (!cancelled) navigate(bookingTarget(c, therapist, service), { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [goesToBooking, c, t, therapist, service, navigate]);

  const saveReason = async (reason: StopReason) => {
    setState("saving");
    const { data, error } = await supabase.functions.invoke("checkin-response", { body: { t, c: "stop", reason } });
    setState(error || !data?.ok ? "error" : "done");
  };

  const bookAgain = bookingTarget("times", null, service);
  const linkBroken = !isCheckinToken(t);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md animate-fade-in">
        <div className="text-center mb-8">
          <Link to="/" className="inline-block">
            <span className="font-heading text-4xl font-bold text-primary">fettle</span>
            <span className="text-sm text-muted-foreground">.ie</span>
          </Link>
        </div>

        <Card className="border-border/50 shadow-elevated">
          {goesToBooking ? (
            <CardContent className="pt-8 pb-8 text-center" role="status">
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary mb-3" aria-hidden />
              <p className="text-muted-foreground text-sm">Opening booking...</p>
            </CardContent>
          ) : state === "done" ? (
            <CardContent className="pt-8 pb-8 text-center">
              <div className="mx-auto w-12 h-12 rounded-full bg-success/10 flex items-center justify-center mb-4">
                <CheckCircle className="h-6 w-6 text-success" aria-hidden />
              </div>
              <h2 className="font-heading text-xl font-semibold mb-2">Thanks for letting us know</h2>
              <p className="text-muted-foreground text-sm mb-6">
                If you'd like to come back, you can book a session any time, or call us on{" "}
                <a href="tel:+35319131090" className="underline">01 913 1090</a>.
              </p>
              <Button asChild variant="outline" className="w-full">
                <Link to={bookAgain}>Book a session</Link>
              </Button>
            </CardContent>
          ) : (
            <>
              <CardHeader className="text-center">
                <CardTitle className="font-heading text-2xl">Stopping for now</CardTitle>
                <CardDescription>
                  {linkBroken
                    ? "This link isn't complete. Please use the link from the email again."
                    : "Thanks for letting us know. Would you tell us why? It helps us improve the service."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {!linkBroken &&
                  (Object.keys(STOP_REASON_LABELS) as StopReason[]).map((reason) => (
                    <Button
                      key={reason}
                      variant="outline"
                      className="w-full justify-start"
                      disabled={state === "saving"}
                      onClick={() => saveReason(reason)}
                    >
                      {STOP_REASON_LABELS[reason]}
                    </Button>
                  ))}
                {state === "error" && (
                  <p className="text-sm text-destructive text-center" role="alert">
                    We couldn't save that. Please try again, or email{" "}
                    <a href="mailto:hello@fettle.ie" className="underline">hello@fettle.ie</a>.
                  </p>
                )}
                <p className="pt-2 text-center text-sm text-muted-foreground">
                  Changed your mind?{" "}
                  <Link to={bookAgain} className="underline">
                    Book a session
                  </Link>
                </p>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
