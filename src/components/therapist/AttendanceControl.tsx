import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useMarkAttendance } from "@/hooks/useTherapist";
import {
  type AttendanceOption,
  type SessionAttendance,
  type TherapistSession,
  ATTENDANCE_TEXT,
  attendanceOptions,
} from "@/lib/therapistArea";

/** Why some choices are greyed out, in one line. */
function availabilityNote(options: AttendanceOption[]): string | null {
  const blocked = options.filter((option) => option.blocked);
  if (blocked.length === 0) return null;
  if (blocked.length === options.length) {
    const tooOld = blocked.find((option) => option.blocked?.includes("days after"));
    return tooOld?.blocked ?? "You can mark attendance once the session starts, or a late cancellation from 24 hours before.";
  }
  if (blocked.length === 2) return "Attended and No-show open once the session starts.";
  return blocked[0].blocked;
}

/** What happened when it was saved, and where. */
function savedNote(attendance: SessionAttendance): string {
  if (attendance.source === "acuity") return "The care team marked this in Acuity.";
  const toldCareTeam = attendance.status === "attended" ? "" : " The care team has been told.";
  switch (attendance.acuitySync) {
    case "synced":
      return `Saved, and set in Acuity.${toldCareTeam}`;
    case "kept_label":
      return `Saved. The Acuity booking keeps its "${attendance.keptLabel ?? "other"}" label, so it wasn't changed there.${toldCareTeam}`;
    case "failed":
      return `Saved here. We couldn't set the label in Acuity.${toldCareTeam}`;
    default:
      return `Saved.${toldCareTeam}`;
  }
}

export function AttendanceControl({ session, now }: { session: TherapistSession; now: number }) {
  const mark = useMarkAttendance();
  const { toast } = useToast();
  // Show the saved answer straight away, before the schedule has reloaded.
  const justSaved = mark.isSuccess && mark.variables?.appointmentId === session.id ? mark.data.attendance : null;
  const current = justSaved ?? session.attendance;
  const options = attendanceOptions(session, now);
  const unavailable = availabilityNote(options);

  const choose = (option: AttendanceOption) => {
    if (current?.status === option.status || option.blocked) return;
    mark.mutate(
      { appointmentId: session.id, status: option.status },
      {
        onSuccess: () => toast({ title: `Marked as ${ATTENDANCE_TEXT[option.status].toLowerCase()}` }),
        onError: (error) => toast({ title: "Couldn't save attendance", description: error.message, variant: "destructive" }),
      },
    );
  };

  return (
    <div className="space-y-2">
      <div role="group" aria-label="Attendance" className="grid grid-cols-3 gap-2">
        {options.map((option) => {
          const selected = current?.status === option.status;
          const saving = mark.isPending && mark.variables?.status === option.status;
          return (
            <Button
              key={option.status}
              type="button"
              size="sm"
              variant={selected ? "default" : "outline"}
              aria-pressed={selected}
              disabled={Boolean(option.blocked) || mark.isPending}
              onClick={() => choose(option)}
              className="h-auto min-h-9 whitespace-normal px-2 py-1.5 leading-tight"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : selected ? <Check className="h-4 w-4" /> : null}
              {option.label}
            </Button>
          );
        })}
      </div>
      {current ? (
        <p className="text-xs text-muted-foreground">{savedNote(current)}</p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {unavailable ? `${unavailable} ` : ""}No-shows and late cancellations go to the care team so they can follow up.
        </p>
      )}
      {current && unavailable && <p className="text-xs text-muted-foreground">{unavailable}</p>}
    </div>
  );
}
