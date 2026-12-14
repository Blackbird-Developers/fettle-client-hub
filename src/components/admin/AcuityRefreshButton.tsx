import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useRefreshAcuityData } from "@/hooks/useAdmin";

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IE", {
    timeZone: "Europe/Dublin",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * "Refresh from Acuity": copies the latest bookings into the data the admin
 * pages read, instead of waiting for the next scheduled update.
 */
export function AcuityRefreshButton() {
  const { toast } = useToast();
  const refresh = useRefreshAcuityData();

  const run = () =>
    refresh.mutate(undefined, {
      onSuccess: (result) => {
        if (result.skipped) {
          toast({
            title: "Already up to date",
            description: result.lastRefreshedAt
              ? `The bookings were copied from Acuity at ${time(result.lastRefreshedAt)}.`
              : "The bookings were copied from Acuity in the last 2 minutes.",
          });
        } else if (result.incompleteDates) {
          toast({
            title: "Updated from Acuity, with gaps",
            description: `${result.incompleteDates} busy day(s) couldn't be read in full. Try again in a few minutes.`,
          });
        } else {
          toast({
            title: "Updated from Acuity",
            description: "The list now shows the latest bookings.",
          });
        }
      },
      onError: (error) =>
        toast({
          title: "Couldn't refresh from Acuity",
          description: error.message,
          variant: "destructive",
        }),
    });

  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 px-2 text-xs"
      onClick={run}
      disabled={refresh.isPending}
    >
      {refresh.isPending ? (
        <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />
      ) : (
        <RefreshCw className="mr-1.5 h-3 w-3" aria-hidden />
      )}
      {refresh.isPending
        ? "Refreshing from Acuity (about 30 seconds)…"
        : "Refresh from Acuity"}
    </Button>
  );
}
