import { type RefObject, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AlertCircle,
  Check,
  History,
  Loader2,
  MoreHorizontal,
  Phone,
  PhoneOff,
  RotateCcw,
  StickyNote,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useRecordOutcome, useUpdateFollowup } from "@/hooks/useAdmin";
import {
  type AttemptSource,
  type ContactOutcome,
  type OutcomeInput,
  CONTACT_OUTCOMES,
  OUTCOME_LABELS,
  isContactOutcome,
} from "@/lib/contactOutcomes";
import { formatDate, formatDateTime } from "@/lib/customerInsights";
import {
  type CustomerFollowup,
  NOTE_MAX_LENGTH,
  followupErrorMessage,
  normalizeNote,
  noteChanged,
  validateNote,
} from "@/lib/customerFollowups";
import {
  ContactHistoryDialog,
  ContactSummary,
  NotContinuingDialog,
  OutcomeBadge,
} from "./ContactOutcomes";
import { OUTCOME_ICONS } from "./outcomeIcons";
import { WhatsAppMenuItem } from "./WhatsAppAction";
import type { WhatsAppContext } from "@/lib/whatsapp";

const byLine = (email: string | null, at: string | null) =>
  [email && `by ${email}`, at && `on ${formatDateTime(at)}`].filter(Boolean).join(" ");

/**
 * Follow-up cell on the Progression pages and the Follow-ups report: the
 * customer's outcome (or contacted status) with a short summary, a note icon
 * and a `…` menu with the four outcomes and the rest. Bulk changes go through the selection
 * bar. `unavailable` (follow-ups failed to load) disables everything with
 * the reason; `outcomesUnavailable` disables only the outcome actions.
 */
export function FollowupActions({
  customerKey,
  customerName,
  followup,
  unavailable,
  outcomesUnavailable,
  acuityBooked,
  customerPhone,
  source,
  whatsapp,
  contactedBefore = false,
}: {
  customerKey: string;
  customerName: string | null;
  followup: CustomerFollowup | undefined;
  unavailable: string | null;
  outcomesUnavailable: string | null;
  /** Acuity already shows their next session (hint on the Booked button). */
  acuityBooked?: boolean;
  /** Saved with the outcome, so the No answer page can show who to call. */
  customerPhone?: string | null;
  /** The page this is on; a No answer starts a sequence with this source. */
  source?: AttemptSource;
  /** Which WhatsApp message to start from; worked out from `source` when not given. */
  whatsapp?: WhatsAppContext;
  /**
   * They're marked contacted, but for something earlier than this page is
   * about, so `followup` shows them as not contacted (see contactSince).
   * Marking them again then saves a new time.
   */
  contactedBefore?: boolean;
}) {
  const { toast } = useToast();
  const contactMutation = useUpdateFollowup();
  const outcomeMutation = useRecordOutcome();
  const [noteOpen, setNoteOpen] = useState(false);
  const [reasonsOpen, setReasonsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const noteButtonRef = useRef<HTMLButtonElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  // Where focus goes back to when the note dialog closes.
  const [noteOpenedFrom, setNoteOpenedFrom] = useState<RefObject<HTMLButtonElement>>(noteButtonRef);

  const name = customerName ?? "customer";
  const contacted = followup?.contacted ?? false;
  const hasNote = Boolean(followup?.note);

  const toggleContacted = () => {
    if (contactMutation.isPending) return;
    contactMutation.mutate(
      { customerKey, patch: { contacted: !contacted }, contactedAgain: contactedBefore && !contacted },
      {
        onSuccess: (saved) =>
          toast({
            title: saved.contacted ? "Marked as contacted" : "Marked as not contacted",
            description: customerName ?? undefined,
          }),
        onError: (error) =>
          toast({
            title: "Couldn't update contact status",
            description: followupErrorMessage(error),
            variant: "destructive",
          }),
      }
    );
  };

  const outcomeBlocked = unavailable ?? outcomesUnavailable;
  const hasOutcome = isContactOutcome(followup?.outcome);

  // Resolves to an error message, or null once saved (the reasons popup
  // stays open on failure).
  const record = (input: OutcomeInput) =>
    new Promise<string | null>((resolve) => {
      outcomeMutation.mutate(
        {
          customerKey,
          customerName,
          input,
          // A No answer from these pages is a missed call.
          meta: { source, customerPhone, method: input.outcome === "no_answer" ? "call" : null },
        },
        {
          onSuccess: (saved) => {
            resolve(null);
            toast({
              title:
                input.outcome === "cleared"
                  ? "Outcome cleared"
                  : `Recorded: ${OUTCOME_LABELS[input.outcome].label}`,
              description:
                [customerName, saved.follow_up_due && `Follow up on ${formatDate(saved.follow_up_due)}`]
                  .filter(Boolean)
                  .join(" · ") || undefined,
            });
          },
          onError: (error) => {
            const message = followupErrorMessage(error);
            resolve(message);
            if (input.outcome !== "not_continuing") {
              toast({ title: "Couldn't save the outcome", description: message, variant: "destructive" });
            }
          },
        }
      );
    });

  const selectOutcome = (outcome: ContactOutcome) => {
    if (outcomeMutation.isPending || outcomeBlocked) return;
    if (outcome === "not_continuing") setReasonsOpen(true);
    else void record({ outcome });
  };

  const openNote = (from: RefObject<HTMLButtonElement>) => {
    setNoteOpenedFrom(from);
    setNoteOpen(true);
  };

  const contactedBy = byLine(followup?.contacted_by_email ?? null, followup?.contacted_at ?? null);

  return (
    <div className="flex min-w-[200px] items-start justify-between gap-2">
      <div className="min-w-0 space-y-1 pt-1">
        <div className="flex items-center gap-1.5">
          {hasOutcome && followup ? (
            <OutcomeBadge followup={followup} />
          ) : (
            <ContactedBadge
              contacted={contacted}
              saving={contactMutation.isPending}
              tooltip={
                unavailable ??
                (contacted ? `Contacted${contactedBy ? ` ${contactedBy}` : ""}` : "Not contacted yet")
              }
            />
          )}
          {outcomeMutation.isPending && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label="Saving" />
          )}
        </div>
        <ContactSummary followup={followup} />
      </div>

      <div className="flex shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            {/* span keeps the tooltip working while the button is disabled */}
            <span tabIndex={unavailable ? 0 : -1}>
              <Button
                ref={noteButtonRef}
                type="button"
                variant="ghost"
                size="icon"
                className={`h-8 w-8 ${hasNote ? "text-amber-700 hover:text-amber-800" : "text-muted-foreground"}`}
                aria-label={hasNote ? `Edit note for ${name}` : `Add note for ${name}`}
                disabled={Boolean(unavailable)}
                onClick={() => openNote(noteButtonRef)}
              >
                <StickyNote className="h-4 w-4" fill={hasNote ? "currentColor" : "none"} fillOpacity={0.2} />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs whitespace-pre-line">
            {unavailable ?? (hasNote ? followup?.note : "Add a note")}
          </TooltipContent>
        </Tooltip>

        {/* Non-modal so the note and reasons dialogs can open straight from a menu item. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={menuButtonRef}
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground"
              aria-label={`More actions for ${name}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {unavailable && (
              <>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  {unavailable}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuLabel className="text-xs text-muted-foreground">Record outcome</DropdownMenuLabel>
            {outcomesUnavailable && !unavailable && (
              <p className="px-2 pb-1.5 text-xs text-muted-foreground">{outcomesUnavailable}</p>
            )}
            {CONTACT_OUTCOMES.map((outcome) => {
              const Icon = OUTCOME_ICONS[outcome];
              const current = followup?.outcome === outcome;
              const hint =
                current && outcome === "no_answer"
                  ? "Log again"
                  : current
                    ? "Current"
                    : outcome === "booked" && acuityBooked
                      ? "In Acuity"
                      : null;
              return (
                <DropdownMenuItem
                  key={outcome}
                  className="gap-2"
                  disabled={Boolean(outcomeBlocked) || outcomeMutation.isPending}
                  onSelect={() => selectOutcome(outcome)}
                >
                  <Icon className="h-4 w-4" />
                  <span className="flex-1">{OUTCOME_LABELS[outcome].label}</span>
                  {current && <Check className="h-3.5 w-3.5 text-primary" aria-hidden />}
                  {hint && <span className="sr-only">({hint})</span>}
                  {hint && !current && (
                    <span className="text-xs text-green-700" aria-hidden>
                      {hint}
                    </span>
                  )}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <WhatsAppMenuItem
              phone={customerPhone}
              customerName={customerName}
              context={whatsapp ?? (source === "hot_lead" ? "hot_lead" : source === "progression" ? "progression" : "general")}
            />
            <DropdownMenuItem
              className="gap-2"
              disabled={Boolean(outcomeBlocked)}
              onSelect={() => setHistoryOpen(true)}
            >
              <History className="h-4 w-4" />
              Contact history
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-2"
              disabled={Boolean(unavailable) || contactMutation.isPending}
              onSelect={toggleContacted}
            >
              {contacted ? <PhoneOff className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
              {contacted ? "Mark as not contacted" : "Mark as contacted"}
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-2"
              disabled={Boolean(unavailable)}
              onSelect={() => openNote(menuButtonRef)}
            >
              <StickyNote className="h-4 w-4" />
              {hasNote ? "Edit note" : "Add note"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2"
              disabled={!hasOutcome || Boolean(outcomeBlocked) || outcomeMutation.isPending}
              onSelect={() => void record({ outcome: "cleared" })}
            >
              <RotateCcw className="h-4 w-4" />
              Clear outcome
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <NotContinuingDialog
        open={reasonsOpen}
        onOpenChange={setReasonsOpen}
        subject={customerName ?? "this customer"}
        initialReasons={followup?.not_continuing_reasons ?? []}
        initialOther={followup?.not_continuing_other}
        saving={outcomeMutation.isPending}
        onSubmit={(reasons, reasonOther) => record({ outcome: "not_continuing", reasons, reasonOther })}
      />

      <ContactHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        customerKey={customerKey}
        customerName={customerName}
        followup={followup}
      />

      <NoteDialog
        open={noteOpen}
        onOpenChange={setNoteOpen}
        returnFocusTo={noteOpenedFrom}
        customerKey={customerKey}
        customerName={customerName}
        followup={followup}
      />
    </div>
  );
}

/** Contacted / Not contacted, for customers with no outcome recorded. */
function ContactedBadge({
  contacted,
  saving,
  tooltip,
}: {
  contacted: boolean;
  saving: boolean;
  tooltip: string;
}) {
  return (
    <Tooltip>
      {/* Badge doesn't forward refs, so the span is the tooltip anchor. */}
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Badge
            variant="outline"
            className={`cursor-default whitespace-nowrap gap-1 ${
              contacted ? "bg-green-50 text-green-700 border-green-200" : "text-muted-foreground"
            }`}
          >
            {saving ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : contacted ? (
              <Check className="h-3 w-3" />
            ) : null}
            {contacted ? "Contacted" : "Not contacted"}
          </Badge>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function NoteDialog({
  open,
  onOpenChange,
  returnFocusTo,
  customerKey,
  customerName,
  followup,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: RefObject<HTMLButtonElement>;
  customerKey: string;
  customerName: string | null;
  followup: CustomerFollowup | undefined;
}) {
  const { toast } = useToast();
  const noteMutation = useUpdateFollowup();
  const [draft, setDraft] = useState("");
  const [wasOpen, setWasOpen] = useState(false);

  const saved = followup?.note ?? null;
  // Start each opening from the saved note.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft(saved ?? "");
      noteMutation.reset();
    }
  }

  const validation = validateNote(draft);
  const changed = noteChanged(saved, draft);
  const saving = noteMutation.isPending;

  const handleOpenChange = (next: boolean) => {
    // Keep the dialog open until an in-flight save finishes.
    if (!next && saving) return;
    onOpenChange(next);
  };

  const save = () => {
    if (saving || validation || !changed) return;
    noteMutation.mutate(
      { customerKey, patch: { note: normalizeNote(draft) } },
      {
        onSuccess: (row) => {
          onOpenChange(false);
          toast({
            title: row.note ? "Note saved" : "Note cleared",
            description: customerName ?? undefined,
          });
        },
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-lg"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>Note for {customerName ?? "this customer"}</DialogTitle>
            <DialogDescription>
              Only Fettle staff with admin access can see this.
              {followup?.note_updated_at &&
                ` Last edited ${byLine(followup.note_updated_by_email, followup.note_updated_at)}.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="e.g. Called 7 Oct, left a voicemail. Try again Friday."
              rows={6}
              disabled={saving}
              aria-label="Note"
              aria-invalid={Boolean(validation)}
              autoFocus
            />
            <div className="flex justify-between gap-2 text-xs">
              <span className="text-destructive">{validation}</span>
              <span
                className={
                  (normalizeNote(draft)?.length ?? 0) > NOTE_MAX_LENGTH
                    ? "text-destructive"
                    : "text-muted-foreground"
                }
              >
                {normalizeNote(draft)?.length ?? 0}/{NOTE_MAX_LENGTH}
              </span>
            </div>
          </div>

          {noteMutation.isError && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                Couldn't save the note: {followupErrorMessage(noteMutation.error)}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || Boolean(validation) || !changed}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
