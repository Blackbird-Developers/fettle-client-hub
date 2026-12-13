import { MessageSquare, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type TherapistSession,
  JOIN_OPENS_MINUTES,
  formatTime,
  joinState,
  needsAttendance,
  otherLabels,
  sessionNumberLabel,
  sessionStart,
  type AttendanceStatus,
  ATTENDANCE_TEXT,
} from "@/lib/therapistArea";

// Dark text on a light tint keeps the words readable; the dot carries the colour.
const ATTENDANCE_BADGE: Record<AttendanceStatus, { badge: string; dot: string }> = {
  attended: { badge: "border-success/40 bg-success/10", dot: "bg-success" },
  no_show: { badge: "border-destructive/40 bg-destructive/10", dot: "bg-destructive" },
  late_cancel: { badge: "border-warning/50 bg-warning/15", dot: "bg-warning" },
};

export function AttendanceBadge({ status }: { status: AttendanceStatus }) {
  const style = ATTENDANCE_BADGE[status];
  return (
    <Badge variant="outline" className={cn("gap-1.5 text-foreground", style.badge)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} aria-hidden="true" />
      {ATTENDANCE_TEXT[status]}
    </Badge>
  );
}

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
  const labels = otherLabels(session.labels);
  const unmarked = needsAttendance(session, now);
  const showBadges = session.canceled || session.attendance || unmarked || labels.length > 0 || session.commentCount > 0;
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
        {showBadges && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {session.canceled && <Badge variant="secondary">Cancelled</Badge>}
            {session.attendance && <AttendanceBadge status={session.attendance.status} />}
            {unmarked && (
              <Badge variant="outline" className="border-dashed font-normal text-muted-foreground">
                Attendance not marked
              </Badge>
            )}
            {labels.map((label) => (
              <Badge key={label} variant="outline">
                {label}
              </Badge>
            ))}
            {session.commentCount > 0 && (
              <span
                className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                title={`${session.commentCount} ${session.commentCount === 1 ? "note" : "notes"} for the care team`}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                {session.commentCount}
                <span className="sr-only">{session.commentCount === 1 ? "note" : "notes"} for the care team</span>
              </span>
            )}
          </div>
        )}
      </div>
      <div className="shrink-0">
        <JoinButton session={session} now={now} />
      </div>
    </div>
  );
}
