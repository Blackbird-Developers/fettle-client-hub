import { useAuth } from "@/contexts/AuthContext";
import { useAcuityAppointments } from "@/hooks/useAcuity";
import { therapistSessions } from "@/lib/booking/clientTherapists";

/** "loading" until we know; true while the client has never booked time with a therapist. */
export type FirstVisit = boolean | "loading";

/**
 * Whether the dashboard should show a brand-new client's first step. Free
 * consultations and care calls with the care team don't count as a booking
 * (lib/booking/clientTherapists), and cancelled ones are left out. If the
 * appointments can't be loaded, the full dashboard shows as before.
 */
export function useFirstVisit(): FirstVisit {
  const { user } = useAuth();
  // Booking in the /book wizard comes back to a freshly loaded dashboard, so a
  // slow refresh is enough here (the session cards keep their own 1-minute one).
  const { appointments, loading, error } = useAcuityAppointments(user?.email, 5 * 60_000);
  if (loading) return "loading";
  if (error) return false;
  return therapistSessions(appointments).length === 0;
}
