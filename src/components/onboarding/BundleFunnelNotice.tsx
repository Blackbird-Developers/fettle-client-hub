import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeBundleFunnel, readBundleFunnelIntent } from "@/lib/bundleFunnel";
import { hasPackagesIntent } from "@/lib/packagesIntent";

interface BundleFunnelNoticeProps {
  mode: "login" | "signup" | "verify";
  /** Shown instead when the client didn't come from a bundle link. */
  fallback?: ReactNode;
}

const FUNNEL_TEXT = {
  login: "Sign in to continue, or create a free account if you're new to Fettle.",
  signup: "Create your free account to continue. Already registered? Sign in instead.",
  verify: "Once you verify your email, you'll be taken straight to your bundle.",
};

// A plain my.fettle.ie/packages link (fettle.ie's booking form, therapist
// popup and pricing page) carries no bundle size or therapy.
const PACKAGES_TEXT = {
  login: "Sign in to choose your bundle, or create a free account if you're new to Fettle.",
  signup: "Create your free account, then choose your bundle. Already registered? Sign in instead.",
  verify: "Once you verify your email, the bundles will open on your dashboard.",
};

/**
 * Context on the sign-in pages for a client who came from a fettle.ie bundle
 * link, so they know why they're being asked to sign in and what happens next.
 */
export function BundleFunnelNotice({ mode, fallback = null }: BundleFunnelNoticeProps) {
  const [intent] = useState(() => readBundleFunnelIntent());
  const [packages] = useState(() => !intent && hasPackagesIntent());
  if (!intent && !packages) return <>{fallback}</>;

  const heading = intent ? `Your ${describeBundleFunnel(intent)}` : "Your session bundle";
  const text = (intent ? FUNNEL_TEXT : PACKAGES_TEXT)[mode];

  return (
    <div className="mb-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm animate-fade-in">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-primary/10 shrink-0">
          <Gift className="h-4 w-4 text-primary" />
        </div>
        <div className="min-w-0">
          <p className="font-medium text-foreground">{heading}</p>
          <p className="text-muted-foreground mt-0.5">{text}</p>
        </div>
      </div>
      {mode === "login" && (
        <Button asChild size="sm" variant="outline" className="mt-3 w-full bg-background/80">
          <Link to="/signup">I'm new to Fettle, create an account</Link>
        </Button>
      )}
    </div>
  );
}
