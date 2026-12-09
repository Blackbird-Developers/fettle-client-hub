// "Suggest a reply" in the Inbox: asks the chat-suggest-reply function for a
// draft written by Claude. The feature is switched off on the server unless
// the team turns it on (docs/CHAT_AI.md); while it's off, or the function
// isn't deployed, `useChatSuggestEnabled` is false and the Inbox shows nothing.

import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { CHAT_MACROS } from "@/lib/chatMacros";
import { useIsAdmin } from "@/hooks/useAdmin";

export type SuggestMiss = "nothing_to_answer" | "declined" | "empty";

export interface SuggestResult {
  suggestion: string | null;
  reason?: SuggestMiss;
}

export function useChatSuggestEnabled(): boolean {
  const { data: isAdmin } = useIsAdmin();
  const query = useQuery<boolean>({
    queryKey: ["chat-suggest-enabled"],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.functions.invoke("chat-suggest-reply", { body: { status: true } });
        return !error && data?.enabled === true;
      } catch {
        return false;
      }
    },
    enabled: isAdmin === true,
    staleTime: 1000 * 60 * 10,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return query.data === true;
}

// The saved replies go along as the approved wording and facts to draw on.
const SAVED_REPLIES = CHAT_MACROS.map((macro) => ({ title: `${macro.group}: ${macro.title}`, body: macro.body }));

export function useSuggestReply() {
  return useMutation<SuggestResult, Error, { conversationId: string }>({
    mutationFn: async ({ conversationId }) => {
      const { data, error } = await supabase.functions.invoke("chat-suggest-reply", {
        body: { conversationId, savedReplies: SAVED_REPLIES },
      });
      if (error) {
        // The function's own message, when it sent one.
        const detail = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error(detail?.error ?? "Couldn't get a suggestion just now.");
      }
      if (data?.enabled !== true) throw new Error("Suggested replies are switched off.");
      return { suggestion: data.suggestion ?? null, reason: data.reason };
    },
  });
}
