import { useEffect, useState } from "react";
import { Loader2, Send, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useAddComment, useDeleteComment, useTherapistComments } from "@/hooks/useTherapist";
import { type TherapistComment, type TherapistSession, COMMENT_MAX, formatDateTime } from "@/lib/therapistArea";

function DeleteNote({ comment }: { comment: TherapistComment }) {
  const remove = useDeleteComment();
  const { toast } = useToast();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Delete this note" disabled={remove.isPending}>
          {remove.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this note?</AlertDialogTitle>
          <AlertDialogDescription>The care team's copy is deleted too.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              remove.mutate(comment.id, {
                onError: (error) => toast({ title: "Couldn't delete the note", description: error.message, variant: "destructive" }),
              })
            }
          >
            Delete note
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function CareTeamNotes({ session }: { session: TherapistSession }) {
  const comments = useTherapistComments(session.id);
  const add = useAddComment();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const fieldId = `care-team-note-${session.id}`;

  useEffect(() => setText(""), [session.id]);

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    add.mutate(
      { appointmentId: session.id, body },
      {
        onSuccess: () => {
          setText("");
          toast({ title: "Sent to the care team" });
        },
        onError: (error) => toast({ title: "Couldn't send the note", description: error.message, variant: "destructive" }),
      },
    );
  };

  const list = comments.data?.comments ?? [];

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Practical updates for the care team, such as scheduling, payment or a call they should make. Please keep clinical details out
        of these notes.
      </p>
      <form onSubmit={onSubmit} className="space-y-2">
        <Label htmlFor={fieldId} className="sr-only">
          Note for the care team
        </Label>
        <Textarea
          id={fieldId}
          rows={3}
          maxLength={COMMENT_MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="For example: would like to move to fortnightly sessions from January."
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs tabular-nums text-muted-foreground">
            {text.length}/{COMMENT_MAX}
          </span>
          <Button type="submit" size="sm" disabled={!text.trim() || add.isPending}>
            {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Send to care team
          </Button>
        </div>
      </form>

      {comments.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading notes
        </p>
      ) : comments.isError ? (
        <p className="text-sm text-muted-foreground">Couldn't load earlier notes just now.</p>
      ) : list.length > 0 ? (
        <ul className="space-y-2">
          {list.map((comment) => (
            <li key={comment.id} className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="whitespace-pre-wrap break-words text-sm">{comment.body}</p>
                <p className="text-xs text-muted-foreground">
                  Sent {formatDateTime(comment.createdAt)}
                  {comment.sessionStart && comment.appointmentId !== session.id
                    ? ` · from the ${formatDateTime(comment.sessionStart)} session`
                    : ""}
                </p>
              </div>
              {comment.mine && <DeleteNote comment={comment} />}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
