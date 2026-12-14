import { Link } from "react-router-dom";
import { HeartHandshake } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAfterBookingInsurance } from "@/hooks/useClientInsurance";
import { AFTER_BOOKING_INSURERS } from "@/lib/insurance";

/**
 * The booking pop-up's version of the /book wizard's after-booking question:
 * which health insurer, if any. Shown only until the member has told us.
 */
export function AfterBookingInsurance({ onNavigate }: { onNavigate?: () => void }) {
  const { visible, saved, failed, saving, choose } = useAfterBookingInsurance();
  if (!visible) return null;

  return (
    <div className="w-full rounded-xl border border-border/60 p-4 space-y-3" data-testid="after-booking-insurance">
      <div className="space-y-1">
        <p className="flex items-center gap-2 font-medium text-foreground">
          <HeartHandshake className="h-4 w-4 text-primary" />
          {saved ? "Thanks!" : "Do you have health insurance? (optional)"}
        </p>
        {!saved && <p className="text-sm text-muted-foreground">Many plans pay back part of each session.</p>}
      </div>
      {saved ? (
        saved !== "none" && (
          <p className="text-sm text-muted-foreground">
            <Link to="/profile#insurance" onClick={onNavigate} className="font-medium text-primary hover:underline">
              Add your plan in your profile
            </Link>{" "}
            to see what it pays back towards your sessions.
          </p>
        )
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Do you have health insurance?">
          {AFTER_BOOKING_INSURERS.map((c) => (
            <Button key={c.id} type="button" variant="outline" size="sm" disabled={saving} onClick={() => choose(c.id)}>
              {c.label}
            </Button>
          ))}
        </div>
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          We couldn't save that. You can add it in your profile.
        </p>
      )}
    </div>
  );
}
