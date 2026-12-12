import { useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import { HeartHandshake } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useClientInsurance } from "@/hooks/useClientInsurance";
import { answerFromCalculatorLink } from "@/lib/insurance";
import { InsuranceForm } from "./InsuranceForm";

/**
 * Profile › Health insurance (anchor #insurance, linked from the dashboard and
 * booking). A link from the fettle.ie calculator (?insurer=laya&plan=Prime)
 * fills the form in for members who haven't told us yet; they still save it.
 */
export function InsuranceCard() {
  const { data, isPending, error } = useClientInsurance();
  const { hash, search } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  const fromCalculator = useMemo(() => answerFromCalculatorLink(search), [search]);
  // Sign-in keeps the link's query but not its #insurance, so the calculator's link scrolls here too.
  const wantsCard = hash === "#insurance" || !!fromCalculator;
  const prefill = !data && fromCalculator ? fromCalculator : null;

  // The router doesn't scroll to #insurance by itself; do it once the card has its height.
  useEffect(() => {
    if (wantsCard && !isPending) ref.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [wantsCard, isPending]);

  return (
    <Card ref={ref} id="insurance" className="border-border/50 animate-fade-in scroll-mt-24" style={{ animationDelay: "0.12s" }}>
      <CardHeader>
        <CardTitle className="font-heading flex items-center gap-2">
          <HeartHandshake className="h-5 w-5 text-primary" />
          Health insurance
        </CardTitle>
        <CardDescription>
          Tell us your insurer and plan so we can show what it pays back towards your sessions. We don't need your
          policy number.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            We couldn't load your insurance details. Please refresh the page.
          </p>
        ) : isPending ? (
          <div className="space-y-3" role="status" aria-label="Loading your insurance details">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : (
          // Mounted once the answer has loaded, so the form starts from it; it keeps its own state after saving.
          <>
            {prefill && (
              <p className="mb-4 rounded-md bg-muted px-3 py-2 text-sm">
                We've filled this in from the insurance calculator. Check it and save it to your account.
              </p>
            )}
            <InsuranceForm initial={data ?? prefill} source={prefill ? "calculator" : "profile"} showRemove={!!data} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
