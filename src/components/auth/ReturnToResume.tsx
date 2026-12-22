import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { readBundleFunnelIntent } from "@/lib/bundleFunnel";
import { hasRememberedReturnTo, takeRememberedReturnTo } from "@/lib/returnTo";
import { fillMissingAttributionFromUrl } from "@/lib/booking/attribution";

// Where Google sign-in (/dashboard) and the sign-up email link (/) land.
const LANDING_PATHS = ["/", "/dashboard"];

/**
 * Sends someone back to the page they opened before signing in with Google
 * or verifying their email (src/lib/returnTo.ts). Password sign-in goes
 * there directly from the login page, so this only covers the round trips
 * that leave the site.
 */
export function ReturnToResume() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading || !user) return;
    if (!LANDING_PATHS.includes(location.pathname)) return;
    if (!hasRememberedReturnTo()) return;
    // Never interrupt a payment redirect return.
    if (new URLSearchParams(location.search).has("payment_intent")) return;
    // A fettle.ie bundle link has its own resume (BundleFunnelResume).
    if (readBundleFunnelIntent()?.status === "pending-auth") return;

    const target = takeRememberedReturnTo();
    if (!target) return;
    // Back-up for a tab that lost the visit (e.g. remembered before visitHandoff
    // existed): the remembered link's own campaign, only if the visit has none.
    fillMissingAttributionFromUrl(window.location.origin + target);
    navigate(target, { replace: true });
  }, [user, loading, location.pathname, location.search, navigate]);

  return null;
}
