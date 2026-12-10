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
import { type TherapistPayRow, STANDARD_RATES, parsePayInput, sortTherapists, tierLabel } from "@/lib/therapistPay";

const lastSessionLabel = (ms: number | null) =>
  ms === null
    ? "–"
    : new Date(ms).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });

const money = (n: number) => `€${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** Admin › Therapist pay: the standard rates, and any therapist's own rate. */
export function TherapistPay() {
  const { data, error, isPending } = useTherapistPay();
  return (
    <div className="space-y-4">
      <StandardRates />
      {error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load the therapists</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : isPending || !data ? (
        <div className="space-y-2" role="status" aria-label="Loading therapists">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : (
        <TherapistPayTable rows={data} />
      )}
    </div>
  );
}

export function StandardRates() {
  return (
    <Card className="border-border/50">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Standard rates</CardTitle>
        <CardDescription className="max-w-2xl">
          What Fettle pays a therapist per session, by how many sessions the client has had with them. Every therapist is
          paid these unless they have their own rate below. The First 30 days board on the Overview takes this off new
          clients' cash to show gross profit.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 sm:grid-cols-3">
          {STANDARD_RATES.map((tier) => (
            <li key={tier.from} className="flex items-baseline justify-between rounded-lg border border-border/60 px-4 py-3">
              <span className="text-sm">{tierLabel(tier)}</span>
              <span>
                <span className="text-xl font-heading font-bold">{money(tier.pay)}</span>
                <span className="text-xs text-muted-foreground"> / session</span>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function TherapistPayTable({ rows }: { rows: TherapistPayRow[] }) {
  const [showFormer, setShowFormer] = useState(false);
  const sorted = sortTherapists(rows);
  const active = sorted.filter((r) => r.recentSessions > 0);
  const shown = showFormer ? sorted : active;
  const own = active.filter((r) => r.pay !== null).length;

  return (
    <Card className="border-border/50">
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-lg">Therapists</CardTitle>
          <CardDescription className="max-w-2xl">
            Leave blank for the standard rates. Enter an amount only for a therapist paid a flat rate for every session.
          </CardDescription>
          <p className="text-xs text-muted-foreground">
            {own === 0
              ? `All ${active.length} current therapists are on the standard rates.`
              : `${own} of ${active.length} current therapists ${own === 1 ? "has" : "have"} their own rate.`}
          </p>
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
                <TableHead className="w-[20rem]">Own rate per session</TableHead>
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
  const [text, setText] = useState(row.pay === null ? "" : String(row.pay));
  const [saved, setSaved] = useState(false);
  const setPay = useSetTherapistPay();
  const { toast } = useToast();
  const blank = text.trim() === "";
  const parsed = blank ? null : parsePayInput(text);
  const invalid = typeof parsed === "string";
  const dirty = !invalid && parsed !== null && parsed !== row.pay;
  const inputId = `pay-${row.calendarId}`;

  const save = (pay: number | null) => {
    setPay.mutate(
      { calendarId: row.calendarId, pay },
      {
        onSuccess: () => {
          if (pay === null) setText("");
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
        onError: () =>
          toast({ title: `Couldn't save ${row.name}'s rate`, description: "Please try again.", variant: "destructive" }),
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
            if (dirty) save(parsed as number);
          }}
        >
          <Label htmlFor={inputId} className="sr-only">
            Own rate per session for {row.name}, in euros. Leave blank for the standard rates.
          </Label>
          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
              €
            </span>
            <Input
              id={inputId}
              inputMode="decimal"
              value={text}
              placeholder="Standard"
              onChange={(e) => setText(e.target.value)}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${inputId}-error` : undefined}
              className="h-9 w-28 pl-6 tabular-nums"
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
          ) : row.pay !== null ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 text-xs"
              disabled={setPay.isPending}
              onClick={() => save(null)}
            >
              Use standard rates
            </Button>
          ) : (
            <Badge variant="secondary" className="font-normal">
              Standard rates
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
