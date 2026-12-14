import { useState, type ChangeEvent, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import {
  PASSWORD_PROBLEM_MESSAGES,
  type PasswordProblem,
  changePassword,
  checkNewPassword,
  hasPasswordSignIn,
  sendPasswordLink,
} from "@/lib/auth/changePassword";

type LinkStatus = "idle" | "sending" | "sent" | "failed";

// The email that sets or resets the password, for clients who sign in with
// Google only or who have forgotten their current password.
function PasswordLink({ email, prompt, action }: { email: string; prompt: string; action: string }) {
  const [status, setStatus] = useState<LinkStatus>("idle");

  const send = async () => {
    setStatus("sending");
    setStatus((await sendPasswordLink(email)) ? "sent" : "failed");
  };

  if (status === "sent") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Sent to {email}. Open the link in the email to choose a new password.
      </p>
    );
  }

  return (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">
        {prompt}{" "}
        <button
          type="button"
          onClick={send}
          disabled={status === "sending"}
          className="text-primary hover:underline disabled:opacity-50"
        >
          {status === "sending" ? "Sending..." : action}
        </button>
      </p>
      {status === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          We couldn't send the email just now. Please try again in a minute.
        </p>
      )}
    </div>
  );
}

// Sits under the "Password" heading in the Profile page's Security card.
export function ChangePasswordForm() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  if (!user?.email) return null;
  const email = user.email;

  if (!hasPasswordSignIn(user)) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          You sign in with Google, so there's no password to change here.
        </p>
        <PasswordLink
          email={email}
          prompt="Would you like to sign in with a password as well?"
          action="Email me a link to set one"
        />
      </div>
    );
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const found = checkNewPassword({ current, next, confirm });
    setProblem(found);
    if (found) return;

    setIsSaving(true);
    const result = await changePassword(email, current, next);
    setIsSaving(false);

    if ("problem" in result) {
      setProblem(result.problem);
      return;
    }

    setCurrent("");
    setNext("");
    setConfirm("");
    toast({
      title: "Password changed",
      description: "Use your new password next time you sign in.",
    });
  };

  const field = (setter: (value: string) => void) => (event: ChangeEvent<HTMLInputElement>) => {
    setter(event.target.value);
    if (problem) setProblem(null);
  };

  return (
    <form className="space-y-4" onSubmit={handleSubmit} noValidate>
      <div className="space-y-2">
        <Label htmlFor="currentPassword">Current Password</Label>
        <Input
          id="currentPassword"
          type="password"
          autoComplete="current-password"
          placeholder="Enter current password"
          value={current}
          onChange={field(setCurrent)}
        />
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="newPassword">New Password</Label>
          <Input
            id="newPassword"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={next}
            onChange={field(setNext)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirmPassword">Confirm Password</Label>
          <Input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            placeholder="Confirm new password"
            value={confirm}
            onChange={field(setConfirm)}
          />
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {PASSWORD_PROBLEM_MESSAGES[problem]}
        </p>
      )}
      <Button type="submit" variant="outline" disabled={isSaving}>
        {isSaving ? "Updating..." : "Update Password"}
      </Button>
      <PasswordLink
        email={email}
        prompt="Forgotten your current password?"
        action="Email me a link to reset it"
      />
    </form>
  );
}
