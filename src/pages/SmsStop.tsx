import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckCircle, MessageSquareOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { isOptOutToken } from "../../supabase/functions/review-sms/logic.ts";

type State = "idle" | "saving" | "done" | "error";

// Landing page for the opt-out link in the hub's texts (the Trustpilot
// review text today). Nothing happens until the person presses the button,
// because link previews in messaging apps open every link in a text.
export default function SmsStop() {
  const { token } = useParams();
  const [state, setState] = useState<State>("idle");
  const linkBroken = !isOptOutToken(token);

  const stop = async () => {
    setState("saving");
    const { data, error } = await supabase.functions.invoke("sms-optout", { body: { token } });
    setState(error || !data?.ok ? "error" : "done");
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md animate-fade-in">
        <div className="text-center mb-8">
          <Link to="/" className="inline-block">
            <span className="font-heading text-4xl font-bold text-primary">fettle</span>
            <span className="text-sm text-muted-foreground">.ie</span>
          </Link>
        </div>

        <Card className="border-border/50 shadow-elevated">
          {state === "done" ? (
            <CardContent className="pt-8 pb-8 text-center">
              <div className="mx-auto w-12 h-12 rounded-full bg-success/10 flex items-center justify-center mb-4">
                <CheckCircle className="h-6 w-6 text-success" />
              </div>
              <h2 className="font-heading text-xl font-semibold mb-2">You won't get these texts again</h2>
              <p className="text-muted-foreground text-sm">
                We've taken your number off our list for texts like this one. You'll still get reminders about
                your appointments.
              </p>
            </CardContent>
          ) : (
            <>
              <CardHeader className="text-center">
                <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-2">
                  <MessageSquareOff className="h-6 w-6 text-muted-foreground" />
                </div>
                <CardTitle className="font-heading text-2xl">Stop texts from Fettle</CardTitle>
                <CardDescription>
                  {linkBroken
                    ? "This link isn't complete. Please use the link from the text again."
                    : "Stop getting texts like this one from Fettle?"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {!linkBroken && (
                  <Button className="w-full shadow-soft" onClick={stop} disabled={state === "saving"}>
                    {state === "saving" ? "Saving..." : "Stop these texts"}
                  </Button>
                )}
                {state === "error" && (
                  <p className="text-sm text-destructive text-center" role="alert">
                    We couldn't save that. Please try again, or email{" "}
                    <a href="mailto:hello@fettle.ie" className="underline">
                      hello@fettle.ie
                    </a>
                    .
                  </p>
                )}
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
