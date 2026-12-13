import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, LogOut, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SessionDetailsSheet } from "@/components/therapist/SessionDetailsSheet";
import { SessionRow } from "@/components/therapist/SessionRow";
import { useAuth } from "@/contexts/AuthContext";
import { useTherapistAccount, useTherapistSchedule } from "@/hooks/useTherapist";
import {
  type TherapistSession,
  type TherapistTab,
  PAST_DAYS,
  UPCOMING_DAYS,
  groupByDay,
  needsAttendance,
  rangeFor,
  sessionsForTab,
} from "@/lib/therapistArea";

const EMPTY_TEXT: Record<TherapistTab, string> = {
  today: "No sessions today.",
  upcoming: `Nothing booked in the next ${UPCOMING_DAYS} days.`,
  past: `No sessions in the last ${PAST_DAYS} days.`,
};

/** Re-renders every minute so Join call opens on time. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export default function Therapist() {
  const { signOut } = useAuth();
  const { data: account } = useTherapistAccount();
  const now = useNow();
  const [tab, setTab] = useState<TherapistTab>("today");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const lastSelected = useRef<TherapistSession | null>(null);

  // The range only changes when the day does, so the query isn't refetched every minute.
  const today = rangeFor("today", now).from;
  const range = useMemo(() => rangeFor(tab, Date.parse(`${today}T12:00:00Z`)), [tab, today]);
  const schedule = useTherapistSchedule(range);
  const sessions = useMemo(
    () => (schedule.data ? sessionsForTab(schedule.data.sessions, tab, now) : []),
    [schedule.data, tab, now],
  );
  const groups = useMemo(() => groupByDay(sessions, now), [sessions, now]);
  const unmarked = sessions.filter((session) => needsAttendance(session, now)).length;
  // The open session follows the latest data, so marking attendance shows straight away.
  const selected = useMemo(() => {
    if (selectedId === null) return null;
    const fresh = schedule.data?.sessions.find((session) => session.id === selectedId);
    if (fresh) return fresh;
    return lastSelected.current?.id === selectedId ? lastSelected.current : null;
  }, [selectedId, schedule.data]);
  useEffect(() => {
    if (selected) lastSelected.current = selected;
  }, [selected]);
  const calendarName = schedule.data?.calendarName ?? account?.calendar_name ?? null;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          <div className="flex items-baseline gap-3">
            <span className="font-heading text-xl font-bold text-primary">fettle</span>
            <span className="text-sm text-muted-foreground">Therapist area</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => signOut()}>
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <div className="space-y-1">
          <h1 className="font-heading text-2xl font-bold text-foreground sm:text-3xl">Your sessions</h1>
          <p className="text-sm text-muted-foreground">
            {calendarName ? `${calendarName}. ` : ""}Times are Irish time.
          </p>
        </div>

        <div className="flex items-center justify-between gap-3">
          <Tabs value={tab} onValueChange={(value) => setTab(value as TherapistTab)}>
            <TabsList>
              <TabsTrigger value="today">Today</TabsTrigger>
              <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
              <TabsTrigger value="past">Past</TabsTrigger>
            </TabsList>
          </Tabs>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => schedule.refetch()}
            disabled={schedule.isFetching}
            aria-label="Refresh sessions"
          >
            <RefreshCw className={schedule.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
          </Button>
        </div>

        {schedule.isLoading ? (
          <div className="space-y-3" aria-label="Loading sessions">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[72px] w-full rounded-lg" />
            ))}
          </div>
        ) : schedule.isError ? (
          <Card>
            <CardContent className="space-y-3 py-6 text-center">
              <p className="text-sm text-muted-foreground">{(schedule.error as Error).message}</p>
              <Button variant="outline" size="sm" onClick={() => schedule.refetch()}>
                Try again
              </Button>
            </CardContent>
          </Card>
        ) : groups.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
              <CalendarDays className="h-6 w-6 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">{EMPTY_TEXT[tab]}</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {unmarked > 0 && (
              <p className="text-sm text-muted-foreground">
                {unmarked === 1 ? "1 session still needs attendance." : `${unmarked} sessions still need attendance.`} Open a
                session to mark it.
              </p>
            )}
            {groups.map((group) => (
              <section key={group.date} className="space-y-2">
                {(tab !== "today" || groups.length > 1) && (
                  <h2 className="text-sm font-semibold text-muted-foreground">{group.label}</h2>
                )}
                <div className="space-y-2">
                  {group.sessions.map((session) => (
                    <SessionRow key={session.id} session={session} now={now} onOpen={(s) => setSelectedId(s.id)} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      <SessionDetailsSheet session={selected} now={now} onClose={() => setSelectedId(null)} />
    </div>
  );
}
