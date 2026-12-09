import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useSuggestReply } from "@/hooks/useChatSuggest";

/**
 * Asks Claude for a draft and hands it to `onSuggestion`, which puts it in
 * the reply box. It never sends anything: the draft is read, edited and sent
 * by hand, like a saved reply.
 */
export function SuggestReplyButton({
  conversationId,
  onSuggestion,
}: {
  conversationId: string;
  onSuggestion: (text: string) => void;
}) {
  const suggest = useSuggestReply();
  const { toast } = useToast();

  const ask = () =>
    suggest.mutate(
      { conversationId },
      {
        onSuccess: ({ suggestion, reason }) => {
          if (suggestion) return onSuggestion(suggestion);
          toast({
            title: reason === "nothing_to_answer" ? "Nothing to answer yet" : "No suggestion this time",
            description:
              reason === "nothing_to_answer"
                ? "The visitor hasn't written since the last reply."
                : "Try a saved reply, or write this one yourself.",
          });
        },
        onError: (error) => toast({ title: "Couldn't suggest a reply", description: error.message, variant: "destructive" }),
      }
    );

  return (
    <Button
      variant="outline"
      onClick={ask}
      disabled={suggest.isPending}
      aria-label="Suggest a reply"
      title="Suggest a reply (written by Claude, for you to check and edit)"
      className="h-11 shrink-0 px-3"
    >
      {suggest.isPending ? <Loader2 className="h-4 w-4 animate-spin lg:mr-1.5" /> : <Sparkles className="h-4 w-4 lg:mr-1.5" />}
      <span className="hidden lg:inline">{suggest.isPending ? "Writing…" : "Suggest"}</span>
    </Button>
  );
}
