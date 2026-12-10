import { useState } from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useSetTherapistPay, useTherapistPay } from "@/hooks/useTherapistPay";
import {
  type TherapistPayRow,
  DEFAULT_THERAPIST_PAY,
  parsePayInput,
  sortTherapists,
} from "@/lib/therapistPay";

const lastSessionLabel = (ms: number | null) =>
  ms === null
    ? "–"
    : new Date(ms).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });

/** Admin › Therapist pay: what Fettle pays each therapist per session. */
export function TherapistPay() {
  const { data, error, isPending } = useTherapistPay();
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Couldn't load the therapists</AlertTitle>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
    );
  }
  if (isPending || !data) {
    return (
      <div className="space-y-2" role="status" aria-label="Loading therapists">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  }
  return <TherapistPayTable rows={data} />;
}

export function TherapistPayTable({ rows }: { rows: TherapistPayRow[] }) {
  const [showFormer, setShowFormer] = useState(false);
  const sorted = sortTherapists(rows);
  const active = sorted.filter((r) => r.recentSessions > 0);
  const shown = showFormer ? sorted : active;
  const unset = active.filter((r) => r.pay === null).length;

  return (
    <Card className="border-border/50">
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-lg">Pay per session</CardTitle>
          <CardDescription className="max-w-2xl">
            What Fettle pays each therapist for one session. The First 30 days board on the Overview takes this off new
            clients' cash to show gross profit. Anyone not set here counts as €{DEFAULT_THERAPIST_PAY}.
          </CardDescription>
          {unset > 0 && (
            <p className="text-xs text-muted-foreground">
              {unset} of {active.length} current therapists {unset === 1 ? "is" : "are"} still on the €
              {DEFAULT_THERAPIST_PAY} default.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Switch id="pay-former" checked={showFormer} onCheckedChange={setShowFormer} />
          <Label htmlFor="pay-former" className="text-xs">
            Show former therapists ({sorted.length - active.length})
          </Label>
        </div>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No therapists have had sessions in the last 90 days.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Therapist</TableHead>
                <TableHead className="text-right">Sessions, last 90 days</TableHead>
                <TableHead>Last session</TableHead>
                <TableHead className="w-[17rem]">Pay per session</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => (
                <PayRow key={row.calendarId} row={row} />
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function PayRow({ row }: { row: TherapistPayRow }) {
  const current = row.pay ?? DEFAULT_THERAPIST_PAY;
  const [text, setText] = useState(String(current));
  const [saved, setSaved] = useState(false);
  const [touched, setTouched] = useState(false);
  const setPay = useSetTherapistPay();
  const { toast } = useToast();
  const parsed = parsePayInput(text);
  const invalid = typeof parsed === "string";
  // A changed amount, or the default typed in on purpose (then it counts as set).
  const dirty = !invalid && (parsed !== current || (row.pay === null && touched));
  const inputId = `pay-${row.calendarId}`;

  const save = () => {
    if (invalid) return;
    setPay.mutate(
      { calendarId: row.calendarId, pay: parsed },
      {
        onSuccess: () => {
          setTouched(false);
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
        onError: () =>
          toast({ title: `Couldn't save ${row.name}'s pay`, description: "Please try again.", variant: "destructive" }),
      }
    );
  };

  return (
    <TableRow>
      <TableCell className="font-medium">
        {row.name}
        {row.recentSessions === 0 && <span className="ml-2 text-xs font-normal text-muted-foreground">Former</span>}
      </TableCell>
      <TableCell className="text-right tabular-nums">{row.recentSessions}</TableCell>
      <TableCell className="text-muted-foreground">{lastSessionLabel(row.lastSession)}</TableCell>
      <TableCell>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Label htmlFor={inputId} className="sr-only">
            Pay per session for {row.name}, in euros
          </Label>
          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
              €
            </span>
            <Input
              id={inputId}
              inputMode="decimal"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setTouched(true);
              }}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${inputId}-error` : undefined}
              className="h-9 w-24 pl-6 tabular-nums"
            />
          </div>
          {saved ? (
            <span className="flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
              <Check className="h-3 w-3" aria-hidden /> Saved
            </span>
          ) : dirty ? (
            <Button type="submit" size="sm" className="h-9" disabled={setPay.isPending}>
              {setPay.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}
              Save
            </Button>
          ) : null}
          {row.pay === null && !dirty && !saved && (
            <Badge variant="secondary" className="font-normal">
              Default
            </Badge>
          )}
        </form>
        {invalid && (
          <p id={`${inputId}-error`} className="mt-1 text-xs text-destructive">
            {parsed}
          </p>
        )}
      </TableCell>
    </TableRow>
  );
}
