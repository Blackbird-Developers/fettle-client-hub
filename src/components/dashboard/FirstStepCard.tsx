import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarPlus, ChevronDown, Ticket } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AddBundleCode } from "@/components/bundles/AddBundleCode";
import { useActivePackages } from "@/hooks/useUserPackages";
import { cn } from "@/lib/utils";

/**
 * A new client's first step on the dashboard, shown until they've booked time
 * with a therapist (hooks/useFirstVisit). It takes the place of the empty
 * "Upcoming Sessions" list and gives one button into the /book wizard. The
 * "Have a bundle code?" link lives here for them instead of in its own card,
 * so someone who bought a bundle on fettle.ie can add it before booking.
 */
export function FirstStepCard() {
  const { totalRemainingSessions } = useActivePackages();
  const [codeOpen, setCodeOpen] = useState(false);
  const credits = totalRemainingSessions ?? 0;

  return (
    <section aria-labelledby="first-step-title" className="animate-fade-in">
      <Card className="border-primary/30 bg-gradient-to-br from-primary/10 via-primary/5 to-background">
        <CardContent className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 shrink-0">
              <CalendarPlus className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Your first step</p>
              <h2 id="first-step-title" className="font-heading text-xl font-semibold text-foreground">
                Book your first session
              </h2>
              <p className="text-sm text-muted-foreground">
                Answer a few short questions and we'll show you accredited therapists who are a good fit.
                Then pick one and a time that suits you. All sessions are online.
              </p>
              {credits > 0 && (
                <p className="text-sm text-foreground pt-1">
                  You have <strong>{credits} {credits === 1 ? "session" : "sessions"}</strong> in your bundle,
                  ready to use when you book.
                </p>
              )}
            </div>
          </div>

          <Button asChild size="lg" className="w-full sm:w-auto gap-2 shadow-soft">
            <Link to="/book">
              <CalendarPlus className="h-4 w-4" />
              Book your first session
            </Link>
          </Button>

          <div className="border-t border-border/50 pt-3 space-y-2 text-sm">
            <Button
              variant="ghost"
              onClick={() => setCodeOpen((open) => !open)}
              aria-expanded={codeOpen}
              className="w-full justify-start gap-2 px-0 h-auto hover:bg-transparent font-medium"
            >
              <Ticket className="h-4 w-4 text-primary" />
              Have a bundle code? Add it
              <ChevronDown className={cn("h-4 w-4 ml-auto transition-transform", codeOpen && "rotate-180")} />
            </Button>
            {codeOpen && <AddBundleCode inputId="firstStepBundleCode" />}
            <p className="text-muted-foreground">
              Booking an assessment?{" "}
              <Link to="/sessions" className="text-primary font-medium underline-offset-4 hover:underline">
                Go to My Sessions
              </Link>{" "}
              and choose Assessments.
            </p>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
