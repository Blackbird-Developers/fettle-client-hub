import { useEffect, useState } from "react";
import { CheckCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isEmailRateLimited, resendVerificationEmail } from "@/lib/auth/verificationEmail";

/** How long before the button comes back after sending (Supabase's own limit). */
export const RESEND_COOLDOWN_MS = 60_000;

type Status = "idle" | "sending" | "sent" | "wait" | "failed";

// "Send the email again" for an account that hasn't been verified yet.
export function ResendVerification({ email }: { email: string }) {
  const [status, setStatus] = useState<Status>("idle");

  // After sending, the button comes back once another email is allowed.
  useEffect(() => {
    if (status !== "sent") return;
    const timer = setTimeout(() => setStatus("idle"), RESEND_COOLDOWN_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const send = async () => {
    setStatus("sending");
    const { error } = await resendVerificationEmail(email);
    if (!error) setStatus("sent");
    else setStatus(isEmailRateLimited(error) ? "wait" : "failed");
  };

  if (status === "sent") {
    return (
      <p role="status" className="flex items-start gap-2 text-sm text-foreground">
        <CheckCircle className="h-4 w-4 mt-0.5 shrink-0 text-primary" />
        <span>Sent to {email.trim()}. It can take a minute to arrive.</span>
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2"
        onClick={send}
        disabled={status === "sending" || !email.trim()}
      >
        {status === "sending" && <Loader2 className="h-4 w-4 animate-spin" />}
        {status === "sending" ? "Sending..." : "Send the email again"}
      </Button>
      {status === "wait" && (
        <p role="status" className="text-sm text-muted-foreground">
          An email was sent very recently. Please wait a minute, then try again.
        </p>
      )}
      {status === "failed" && (
        <p role="status" className="text-sm text-destructive">
          We couldn't send it just now. Please try again in a minute.
        </p>
      )}
    </div>
  );
}
