import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import { useCustomerFollowups, useLiveSessions } from "@/hooks/useAdmin";
import { showDesktopAlert } from "@/hooks/useChatInbox";
import { useNow } from "@/hooks/useNow";
import { indexFollowups } from "@/lib/customerFollowups";
import { type LiveSession, liveStatus, sessionsEndedBetween } from "@/lib/liveSessions";

/**
 * On every admin page: when a session ends and the client has nothing booked
 * next, shows a toast that opens Live sessions, and a desktop notification
 * (if allowed) when the hub isn't the window in front. The notification names
 * no one, as it can show on a shared or locked screen. Renders nothing.
 */
export function LiveSessionAlerts({ onLivePage }: { onLivePage: boolean }) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { data, refetch } = useLiveSessions();
  const { refetch: refetchFollowups } = useCustomerFollowups();
  const now = useNow(10_000);
  const checkedTo = useRef(now);
  const onPage = useRef(onLivePage);
  onPage.current = onLivePage;

  useEffect(() => {
    if (!data) return;
    const justEnded = sessionsEndedBetween(data.sessions, checkedTo.current, now);
    checkedTo.current = now;
    if (justEnded.length === 0) return;

    const alert = (sessions: LiveSession[]) => {
      const title = sessions.length === 1 ? "A session just ended" : `${sessions.length} sessions just ended`;
      if (document.visibilityState !== "visible" || !document.hasFocus()) {
        showDesktopAlert(
          `Fettle: ${title.charAt(0).toLowerCase()}${title.slice(1)}`,
          "Nothing booked next. Open Live sessions to get in touch.",
          "fettle-live-session",
          "/admin/live"
        );
      }
      // On the page itself they're already at the top of the list.
      if (onPage.current) return;
      const [first] = sessions;
      toast({
        title: sessions.length === 1 && first.name ? `${first.name}'s session just ended` : title,
        description:
          sessions.length === 1
            ? `Nothing booked next${first.therapist ? `. They were with ${first.therapist}` : ""}.`
            : "None of them has a next session booked.",
        action: (
          <ToastAction altText="Open Live sessions" onClick={() => navigate("/admin/live")}>
            Open
          </ToastAction>
        ),
      });
    };

    // Ask again first: the client may have booked, cancelled or been contacted in the last minute.
    void Promise.all([refetch(), refetchFollowups()]).then(([sessions, followups]) => {
      const byKey = indexFollowups(followups.data ?? []);
      const ids = new Set(justEnded.map((s) => s.id));
      const toContact = (sessions.data?.sessions ?? []).filter(
        (s) => ids.has(s.id) && s.endsAt <= Date.now() && liveStatus(s, byKey.get(s.customerKey)) === "to_contact"
      );
      if (toContact.length > 0) alert(toContact);
    });
  }, [data, now, refetch, refetchFollowups, navigate, toast]);

  return null;
}
