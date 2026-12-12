import { useMemo, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useRemoveClientInsurance, useSaveClientInsurance } from "@/hooks/useClientInsurance";
import {
  INSURERS,
  MONTHS,
  type InsuranceAnswer,
  type InsuranceSource,
  type InsurerId,
  coverSentence,
  insurerById,
  isInsurerId,
} from "@/lib/insurance";

const UNLISTED = "__unlisted__";

export const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

interface Props {
  /** The saved answer, to edit. */
  initial?: InsuranceAnswer | null;
  /** Insurer to start on when there's no saved answer. */
  presetInsurer?: InsurerId;
  source: InsuranceSource;
  onSaved?: (answer: InsuranceAnswer | null) => void;
  onCancel?: () => void;
  /** Offer "Remove my insurance details" (Profile). */
  showRemove?: boolean;
  /** Keeps ids unique when the form shows twice on a page. */
  idPrefix?: string;
}

/** Insurer, plan, main policy holder and renewal month. Members claim themselves, so no policy numbers. */
export function InsuranceForm({ initial, presetInsurer, source, onSaved, onCancel, showRemove, idPrefix = "insurance" }: Props) {
  const save = useSaveClientInsurance();
  const remove = useRemoveClientInsurance();

  const start = initial ?? null;
  const [insurer, setInsurer] = useState<InsurerId | "">(start?.insurer ?? presetInsurer ?? "");
  const [insurerOther, setInsurerOther] = useState(start?.insurerOther ?? "");
  const [planChoice, setPlanChoice] = useState(
    start?.planListed && start.planName ? start.planName : start?.planName ? UNLISTED : ""
  );
  const [planTyped, setPlanTyped] = useState(start && !start.planListed ? start.planName ?? "" : "");
  const [holder, setHolder] = useState(start?.mainPolicyHolder === true ? "yes" : start?.mainPolicyHolder === false ? "no" : "");
  const [month, setMonth] = useState(start?.renewalMonth ? String(start.renewalMonth) : "");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const details = insurerById(insurer);
  const hasPlans = !!details && details.plans.length > 0;
  const none = insurer === "none";
  const showTypedPlan = !!insurer && !none && (!hasPlans || planChoice === UNLISTED);
  const planName = hasPlans && planChoice && planChoice !== UNLISTED ? planChoice : planTyped;

  const answer: InsuranceAnswer | null = useMemo(() => {
    if (!isInsurerId(insurer)) return null;
    return {
      insurer,
      insurerOther: insurer === "other" ? insurerOther : null,
      planName: none ? null : planName || null,
      planListed: hasPlans && !!planChoice && planChoice !== UNLISTED,
      mainPolicyHolder: none || !holder ? null : holder === "yes",
      renewalMonth: none || !month ? null : Number(month),
    };
  }, [insurer, insurerOther, planName, planChoice, hasPlans, holder, month, none]);

  const cover = coverSentence(answer);
  const busy = save.isPending || remove.isPending;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (!answer) {
      setMessage({ tone: "error", text: "Choose your insurer, or No health insurance." });
      return;
    }
    if (answer.insurer === "other" && !insurerOther.trim()) {
      setMessage({ tone: "error", text: "Add your insurer's name." });
      return;
    }
    save.mutate(
      { answer, source },
      {
        onSuccess: (saved) => {
          setMessage({ tone: "ok", text: "Saved." });
          onSaved?.(saved);
        },
        onError: () => setMessage({ tone: "error", text: "We couldn't save that. Please try again." }),
      }
    );
  };

  const onRemove = () => {
    setMessage(null);
    remove.mutate(undefined, {
      onSuccess: () => {
        setInsurer("");
        setInsurerOther("");
        setPlanChoice("");
        setPlanTyped("");
        setHolder("");
        setMonth("");
        setMessage({ tone: "ok", text: "Your insurance details are removed." });
        onSaved?.(null);
      },
      onError: () => setMessage({ tone: "error", text: "We couldn't remove them. Please try again." }),
    });
  };

  const id = (name: string) => `${idPrefix}-${name}`;

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor={id("insurer")}>Your health insurer</Label>
        <select
          id={id("insurer")}
          className={selectClass}
          value={insurer}
          onChange={(e) => {
            setInsurer(e.target.value as InsurerId | "");
            setPlanChoice("");
            setPlanTyped("");
            setMessage(null);
          }}
        >
          <option value="" disabled>
            Choose your insurer
          </option>
          {INSURERS.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
      </div>

      {insurer === "other" && (
        <div className="space-y-2">
          <Label htmlFor={id("other")}>Insurer's name</Label>
          <Input id={id("other")} value={insurerOther} maxLength={80} onChange={(e) => setInsurerOther(e.target.value)} />
        </div>
      )}

      {hasPlans && !none && (
        <div className="space-y-2">
          <Label htmlFor={id("plan")}>Your plan</Label>
          <select id={id("plan")} className={selectClass} value={planChoice} onChange={(e) => setPlanChoice(e.target.value)}>
            <option value="">Choose your plan</option>
            {details!.plans.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
            <option value={UNLISTED}>My plan isn't listed</option>
          </select>
          <p className="text-xs text-muted-foreground">It's on your membership card or in your insurer's app.</p>
        </div>
      )}

      {showTypedPlan && (
        <div className="space-y-2">
          <Label htmlFor={id("plan-name")}>{hasPlans ? "Your plan's name" : "Your plan (optional)"}</Label>
          <Input id={id("plan-name")} value={planTyped} maxLength={120} onChange={(e) => setPlanTyped(e.target.value)} />
        </div>
      )}

      {cover && (
        <p className="rounded-md bg-primary/5 px-3 py-2 text-sm text-foreground" data-testid="insurance-cover">
          {cover} Insurers decide each claim, so it's worth checking your cover with {details?.short}
          {details?.phone ? ` on ${details.phone}` : ""}.
        </p>
      )}

      {insurer && !none && (
        <>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium leading-none">Are you the main policy holder? (optional)</legend>
            <div className="flex flex-wrap gap-2 pt-1">
              {[
                ["yes", "Yes"],
                ["no", "No, someone else is"],
              ].map(([value, label]) => (
                <label
                  key={value}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm",
                    holder === value ? "border-primary bg-primary/5" : "border-input"
                  )}
                >
                  <input
                    type="radio"
                    name={id("holder")}
                    value={value}
                    checked={holder === value}
                    onChange={() => setHolder(value)}
                    className="accent-[hsl(var(--primary))]"
                  />
                  {label}
                </label>
              ))}
            </div>
            {holder === "no" && (
              <p className="text-xs text-muted-foreground">
                With some insurers only the main policy holder can claim for other people on the policy.
              </p>
            )}
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor={id("month")}>When does your policy renew? (optional)</Label>
            <select id={id("month")} className={selectClass} value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="">Choose a month</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={String(i + 1)}>
                  {m}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">Your plan's yearly sessions start again then.</p>
          </div>
        </>
      )}

      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={cn("text-sm", message.tone === "error" ? "text-destructive" : "text-primary")}
        >
          {message.text}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button type="submit" className="shadow-soft" disabled={busy}>
          {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save insurance details
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Not now
          </Button>
        )}
        {showRemove && initial && (
          <Button type="button" variant="link" className="px-0 text-muted-foreground" onClick={onRemove} disabled={busy}>
            Remove my insurance details
          </Button>
        )}
      </div>
    </form>
  );
}
