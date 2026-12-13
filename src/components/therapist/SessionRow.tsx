import { Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type TherapistSession,
  JOIN_OPENS_MINUTES,
  formatTime,
  hasNoShowLabel,
  joinState,
  sessionNumberLabel,
  sessionStart,
} from "@/lib/therapistArea";

/** How far ahead a not-yet-open Join call button is shown, greyed out. */
const SHOW_DISABLED_JOIN_HOURS = 12;

interface SessionRowProps {
  session: TherapistSession;
  now: number;
  onOpen: (session: TherapistSession) => void;
}

export function JoinButton({ session, now, size = "sm" }: { session: TherapistSession; now: number; size?: "sm" | "default" }) {
  const state = joinState(session, now);
  if (state === "cancelled" || state === "ended") return null;
  if (state === "no_link") {
    return (
      <span className="text-xs text-muted-foreground" title="No video link on this booking in Acuity">
        No video link
      </span>
    );
  }
  if (state === "too_early") {
    // A greyed-out button only on the day; further ahead it is just clutter.
    if (sessionStart(session) - now > SHOW_DISABLED_JOIN_HOURS * 3_600_000) return null;
    return (
      <Button variant="outline" size={size} disabled title={`Opens ${JOIN_OPENS_MINUTES} minutes before the start`}>
        <Video className="h-4 w-4" />
        Join call
      </Button>
    );
  }
  return (
    <Button asChild size={size} onClick={(event) => event.stopPropagation()}>
      <a href={session.joinUrl!} target="_blank" rel="noopener noreferrer">
        <Video className="h-4 w-4" />
        Join call
      </a>
    </Button>
  );
}

export function SessionRow({ session, now, onOpen }: SessionRowProps) {
  const noShow = hasNoShowLabel(session.labels);
  const otherLabels = session.labels.filter((label) => !hasNoShowLabel([label]));
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(session)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(session);
        }
      }}
      className={cn(
        "flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3 text-left transition-colors",
        "hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        session.canceled && "opacity-70",
      )}
      aria-label={`${formatTime(session.start)} ${session.client.name}, ${session.type}`}
    >
      <div className="w-14 shrink-0">
        <p className={cn("font-heading text-base font-semibold tabular-nums", session.canceled && "line-through")}>
          {formatTime(session.start)}
        </p>
        {session.durationMinutes && <p className="text-xs text-muted-foreground">{session.durationMinutes} min</p>}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-card-foreground">{session.client.name}</p>
        <p className="truncate text-sm text-muted-foreground">{session.type}</p>
        {!session.canceled && <p className="text-xs text-muted-foreground">{sessionNumberLabel(session.sessionNumber)}</p>}
        {(session.canceled || noShow || otherLabels.length > 0) && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {session.canceled && <Badge variant="secondary">Cancelled</Badge>}
            {noShow && <Badge variant="destructive">No show</Badge>}
            {otherLabels.map((label) => (
              <Badge key={label} variant="outline">
                {label}
              </Badge>
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0">
        <JoinButton session={session} now={now} />
      </div>
    </div>
  );
}
