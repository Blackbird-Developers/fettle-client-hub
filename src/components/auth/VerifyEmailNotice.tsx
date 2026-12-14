import { MailWarning } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ResendVerification } from "./ResendVerification";

// Shown on /login when someone signs in before clicking the link in their
// verification email, in place of Supabase's "Email not confirmed".
export function VerifyEmailNotice({ email }: { email: string }) {
  return (
    <Alert className="mb-4 border-primary/30 bg-primary/5">
      <MailWarning className="h-4 w-4 text-primary" />
      <AlertTitle>Verify your email to sign in</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>
          We sent a link to <span className="font-medium text-foreground">{email.trim()}</span> when you
          signed up. Click it to finish setting up your account, then sign in here. If you can't find
          it, check your spam folder or we can send it again.
        </p>
        <ResendVerification email={email} />
      </AlertDescription>
    </Alert>
  );
}
