import { useState } from "react";
import { Link } from "react-router-dom";
import { HeartHandshake } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import {
  useClientInsurance,
  useInsurancePromptSnooze,
  useSaveClientInsurance,
  useSnoozeInsurancePrompt,
} from "@/hooks/useClientInsurance";
import { InsuranceForm } from "@/components/insurance/InsuranceForm";
import { type InsurerId, coverSentence, insurerById, isPromptSnoozed, isSnoozedUntil, snoozePrompt } from "@/lib/insurance";

const QUICK: { id: InsurerId; label: string }[] = [
  { id: "laya", label: "Laya" },
  { id: "vhi", label: "Vhi" },
  { id: "irish_life", label: "Irish Life" },
  { id: "other", label: "Another insurer" },
];

/**
 * Dashboard: asks members who haven't told us about their health insurance
 * (once; "Not now" waits 30 days on every device, "No insurance" is an
 * answer), and once they have, shows what their plan pays back.
 */
export function InsurancePrompt() {
  const { user } = useAuth();
  const { data: answer, isPending, error } = useClientInsurance();
  const save = useSaveClientInsurance();
  const { data: snoozedUntil, isPending: snoozeLoading } = useInsurancePromptSnooze();
  const snoozeOnProfile = useSnoozeInsurancePrompt();
  const [snoozedHere, setSnoozedHere] = useState(() => (user?.id ? isPromptSnoozed(user.id) : false));
  const [picked, setPicked] = useState<InsurerId | null>(null);
  const [failed, setFailed] = useState(false);

  if (!user?.id || isPending || error) return null;

  if (answer) {
    const cover = coverSentence(answer);
    const insurer = insurerById(answer.insurer);
    // Told us the insurer (e.g. after booking) but not the plan, for an insurer whose plans we hold.
    if (!cover && !answer.planName && insurer && insurer.plans.length > 0) {
      return (
        <Card className="border-border/50 animate-fade-in">
          <CardContent className="p-4 space-y-2">
            <p className="flex items-center gap-2 font-semibold text-foreground">
              <HeartHandshake className="h-4 w-4 text-primary" />
              Which {insurer.short} plan are you on?
            </p>
            <p className="text-sm text-muted-foreground">Add it to see what it pays back towards your sessions.</p>
            <Link to="/profile#insurance" className="text-sm font-medium text-primary hover:underline">
              Add your plan
            </Link>
          </CardContent>
        </Card>
      );
    }
    if (!cover) return null;
    return (
      <Card className="border-border/50 animate-fade-in">
        <CardContent className="p-4 space-y-2">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <HeartHandshake className="h-4 w-4 text-primary" />
            Your health insurance
          </p>
          <p className="text-sm text-muted-foreground">{cover}</p>
          <Link to="/profile#insurance" className="text-sm font-medium text-primary hover:underline">
            Change your insurance details
          </Link>
        </CardContent>
      </Card>
    );
  }

  // Wait for the profile's snooze so the question doesn't flash on another device.
  if (snoozeLoading || snoozedHere || isSnoozedUntil(snoozedUntil)) return null;

  const notNow = () => {
    snoozePrompt(user.id);
    setSnoozedHere(true);
    // Saved to the profile too, for their other devices. If that fails, this browser still remembers.
    snoozeOnProfile.mutate();
  };

  return (
    <Card className="border-primary/20 bg-primary/5 animate-fade-in">
      <CardContent className="p-4 space-y-3">
        <div className="space-y-1">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <HeartHandshake className="h-4 w-4 text-primary" />
            Do you have health insurance?
          </p>
          <p className="text-sm text-muted-foreground">
            Many plans pay back part of each session. Tell us yours and we'll show what it covers.
          </p>
        </div>
        {picked ? (
          <InsuranceForm presetInsurer={picked} source="dashboard" idPrefix="dashboard-insurance" onCancel={() => setPicked(null)} />
        ) : (
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Your health insurer">
              {QUICK.map((q) => (
                <Button key={q.id} type="button" variant="outline" size="sm" className="bg-background" onClick={() => setPicked(q.id)}>
                  {q.label}
                </Button>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="bg-background"
                disabled={save.isPending}
                onClick={() => {
                  setFailed(false);
                  save.mutate(
                    { answer: { insurer: "none", insurerOther: null, planName: null, planListed: false, mainPolicyHolder: null, renewalMonth: null }, source: "dashboard" },
                    { onError: () => setFailed(true) }
                  );
                }}
              >
                No insurance
              </Button>
            </div>
            {failed && (
              <p role="alert" className="text-sm text-destructive">
                We couldn't save that. Please try again.
              </p>
            )}
            <Button type="button" variant="link" size="sm" className="h-auto px-0 text-muted-foreground" onClick={notNow}>
              Not now
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
