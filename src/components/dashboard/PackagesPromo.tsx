import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Gift, TrendingUp, Sparkles, ArrowRight } from "lucide-react";
import {
  bundlesInCategory,
  formatEuro,
  lowestPerSessionPrice,
  maxBundleSaving,
} from "@/lib/sessionBundles";
import { useState, useEffect } from "react";
import { PackageBookingModal } from "@/components/booking/PackageBookingModal";
import { getAndClearPackagesIntent } from "@/lib/packagesIntent";

// The card shows the individual bundles, so its figures come from those,
// worked out from the bundle prices rather than typed in.
const INDIVIDUAL_BUNDLES = bundlesInCategory("individual");

interface PackagesPromoProps {
  /**
   * Show the promo card. Without it only the bundle list is mounted, so a
   * /packages link still opens it (the dashboard hides the card until a new
   * client's first booking).
   */
  showCard?: boolean;
}

export function PackagesPromo({ showCard = true }: PackagesPromoProps) {
  const [bookingOpen, setBookingOpen] = useState(false);

  // Check for packages intent (from /packages redirect)
  useEffect(() => {
    if (getAndClearPackagesIntent()) {
      setBookingOpen(true);
    }
  }, []);

  if (!showCard) return <PackageBookingModal open={bookingOpen} onOpenChange={setBookingOpen} />;

  return (
    <Card className="border-primary/30 bg-gradient-to-br from-primary/10 via-primary/5 to-background animate-fade-in overflow-hidden relative" style={{ animationDelay: "0.3s" }}>
      {/* Decorative elements */}
      <div className="absolute top-0 right-0 w-40 h-40 bg-primary/10 rounded-full -translate-y-1/2 translate-x-1/2" />
      <div className="absolute bottom-0 left-0 w-24 h-24 bg-success/10 rounded-full translate-y-1/2 -translate-x-1/2" />
      
      <CardHeader className="pb-2 relative">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-primary to-primary/80 shadow-lg shrink-0">
              <Gift className="h-5 w-5 text-primary-foreground" />
            </div>
            <div className="min-w-0">
              <CardTitle className="font-heading text-lg break-words">Session Packages</CardTitle>
              <p className="text-xs text-muted-foreground break-words">The smarter way to therapy</p>
            </div>
          </div>
          <Badge className="bg-success text-success-foreground border-0 shadow-sm shrink-0 self-start sm:self-auto">
            <Sparkles className="h-3 w-3 mr-1" />
            Save up to {formatEuro(maxBundleSaving(INDIVIDUAL_BUNDLES))}
          </Badge>
        </div>
      </CardHeader>
      
      <CardContent className="space-y-4 relative">
        <div className="bg-background/80 backdrop-blur-sm rounded-xl p-4 border border-border/50 space-y-3">
          <div className="flex items-start gap-3">
            <div className="p-1.5 rounded-lg bg-success/10 mt-0.5">
              <TrendingUp className="h-4 w-4 text-success" />
            </div>
            <div className="flex-1">
              <p className="font-medium text-foreground text-sm">Commit to your journey & save</p>
              <p className="text-xs text-muted-foreground mt-1">
                Book multiple sessions upfront and pay less per session. Perfect for ongoing support.
              </p>
            </div>
          </div>
          
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2 pt-1">
            {INDIVIDUAL_BUNDLES.map((bundle) => (
              <div
                key={bundle.id}
                className={
                  bundle.popular
                    ? "text-center p-1.5 sm:p-2 rounded-lg bg-primary/10 border border-primary/20"
                    : "text-center p-1.5 sm:p-2 rounded-lg bg-accent/50"
                }
              >
                <p className={`text-sm sm:text-lg font-bold ${bundle.popular ? "text-primary" : "text-foreground"}`}>
                  {bundle.sessions}
                </p>
                <p className="text-[10px] sm:text-xs text-muted-foreground">Sessions</p>
                <p className="text-[10px] sm:text-xs text-success font-medium">Save {formatEuro(bundle.savings)}</p>
              </div>
            ))}
          </div>
        </div>

        <Button 
          onClick={() => setBookingOpen(true)} 
          className="w-full gap-2 bg-gradient-to-r from-primary to-primary/90 hover:from-primary/90 hover:to-primary shadow-lg"
          size="lg"
        >
          <Gift className="h-4 w-4" />
          View Package Deals
          <ArrowRight className="h-4 w-4 ml-auto" />
        </Button>
        
        <p className="text-xs text-center text-muted-foreground">
          Individual sessions: {formatEuro(INDIVIDUAL_BUNDLES[0].individualPrice)} each • Packages: from{" "}
          {formatEuro(lowestPerSessionPrice(INDIVIDUAL_BUNDLES))}/session
        </p>
      </CardContent>
      
      <PackageBookingModal open={bookingOpen} onOpenChange={setBookingOpen} />
    </Card>
  );
}
