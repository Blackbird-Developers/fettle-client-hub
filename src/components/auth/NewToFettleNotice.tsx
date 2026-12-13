import { Link } from "react-router-dom";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { withReturnTo } from "@/lib/returnTo";

interface NewToFettleNoticeProps {
  /** The page they were sent from (a booking or insurance link), kept through sign-up. */
  returnTo: string;
}

/**
 * On /login when a link sent someone there (ProtectedRoute adds returnTo).
 * The page says "Welcome back", but many of these visitors are new, so the
 * way to create an account is offered up front rather than at the bottom.
 */
export function NewToFettleNotice({ returnTo }: NewToFettleNoticeProps) {
  const purpose = returnTo.startsWith("/book") ? "to book your session" : "to carry on";

  return (
    <div className="mb-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm animate-fade-in">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-primary/10 shrink-0">
          <UserPlus className="h-4 w-4 text-primary" />
        </div>
        <div className="min-w-0">
          <p className="font-medium text-foreground">New to Fettle?</p>
          <p className="text-muted-foreground mt-0.5">
            Create a free account {purpose}. Already registered? Sign in below.
          </p>
        </div>
      </div>
      <Button asChild size="sm" variant="outline" className="mt-3 w-full bg-background/80">
        <Link to={withReturnTo("/signup", returnTo)}>Create a free account</Link>
      </Button>
    </div>
  );
}
