import type { QueryClient } from "@tanstack/react-query";

// Everything that shows whether a client has been contacted: the follow-up
// record, its history, no-answer sequences and sales tasks. The database
// changes them together (one save can close a task and end a sequence), so
// after any save they're all read again together.

export const FOLLOWUPS_QUERY_KEY = ["customer-followups"];
export const CONTACT_HISTORY_QUERY_KEY = ["customer-contact-history"];
export const NO_ANSWER_QUERY_KEY = ["no-answer-sequences"];
export const SALES_TASKS_QUERY_KEY = ["sales-tasks"];

/** Put on every mutation that changes any of them. */
export const CONTACT_MUTATION_KEY = ["customer-contact"];

const QUERY_KEYS = [FOLLOWUPS_QUERY_KEY, CONTACT_HISTORY_QUERY_KEY, NO_ANSWER_QUERY_KEY, SALES_TASKS_QUERY_KEY];

const savesInFlight = (queryClient: QueryClient) => queryClient.isMutating({ mutationKey: CONTACT_MUTATION_KEY });

function reload(queryClient: QueryClient) {
  for (const queryKey of QUERY_KEYS) {
    void queryClient.invalidateQueries({
      queryKey,
      // Whether outcomes are set up at all; that doesn't change with a save.
      predicate: (query) => query.queryKey[1] !== "available",
    });
  }
}

/**
 * Call when a save finishes (onSettled). With several at once only the last
 * one reloads, so a reload never shows a save that's still on its way as undone.
 */
export function reloadContactAfterSave(queryClient: QueryClient) {
  if (savesInFlight(queryClient) <= 1) reload(queryClient);
}

/** Call when someone else changed something. A save in progress reloads by itself. */
export function reloadContact(queryClient: QueryClient) {
  if (savesInFlight(queryClient) === 0) reload(queryClient);
}
