import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useIsAdmin } from "@/hooks/useAdmin";
import { reloadContact } from "@/lib/contactSync";

/** Changes this close together (a bulk update, say) reload the page once. */
export const CONTACT_SYNC_DELAY_MS = 1500;

/**
 * Keeps contact status, no-answer sequences and sales tasks up to date while
 * an admin is anywhere in the admin area, when a colleague (or another tab)
 * changes them. The database sends only "something changed", never who, and
 * the page then reads the data again as usual.
 */
export function useContactSync() {
  const queryClient = useQueryClient();
  const { data: isAdmin } = useIsAdmin();

  useEffect(() => {
    if (isAdmin !== true) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      // Not restarted by later changes, so a steady stream can't hold it off.
      timer ??= setTimeout(() => {
        timer = undefined;
        reloadContact(queryClient);
      }, CONTACT_SYNC_DELAY_MS);
    };

    let connectedBefore = false;
    const channel = supabase
      .channel("admin-contact-sync")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "admin_contact_pings" }, changed)
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        // Back after a dropped connection: pick up what was missed.
        if (connectedBefore) changed();
        connectedBefore = true;
      });

    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [isAdmin, queryClient]);
}
