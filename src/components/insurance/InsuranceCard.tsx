import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { HeartHandshake } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useClientInsurance } from "@/hooks/useClientInsurance";
import { InsuranceForm } from "./InsuranceForm";

/** Profile › Health insurance (anchor #insurance, linked from the dashboard and booking). */
export function InsuranceCard() {
  const { data, isPending, error } = useClientInsurance();
  const { hash } = useLocation();
  const ref = useRef<HTMLDivElement>(null);

  // The router doesn't scroll to #insurance by itself; do it once the card has its height.
  useEffect(() => {
    if (hash === "#insurance" && !isPending) ref.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [hash, isPending]);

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
          <InsuranceForm initial={data} source="profile" showRemove />
        )}
      </CardContent>
    </Card>
  );
}
