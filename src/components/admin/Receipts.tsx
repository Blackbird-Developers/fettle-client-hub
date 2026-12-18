import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Download, FileText, Info, Loader2, RefreshCw, Search, Send } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MetricTile } from "@/components/admin/analytics/parts";
import { useToast } from "@/hooks/use-toast";
import {
  useAdminReceipts,
  useClientReceipts,
  useReceiptPdf,
  useResendReceipt,
  useSendReceipts,
  useSetReceiptSeries,
} from "@/hooks/useAdmin";
import { todayInDublin } from "@/lib/adminAnalytics";
import {
  type ExportLine,
  type IssuedReceipt,
  MAX_SEND,
  RECEIPT_REPLY_TO,
  type ReceiptRow,
  type ReceiptStatus,
  type ReceiptsResponse,
  type ReceiptsScope,
  SELECTABLE,
  SENDABLE,
  SOURCE_LABELS,
  STATUS_LABELS,
  type SendResult,
  clientEmail,
  isReceiptsResponse,
  nextReceiptNumber,
  numberAfter,
  parseAmount,
  receiptNumbers,
  receiptToolCsv,
  sessionDay,
  shiftDate,
} from "@/lib/adminReceipts";

const NEXT_NUMBER_KEY = "fettle-receipts-next-number";
type Show = "all" | ReceiptStatus;

const euro = (n: number) => `€${n.toFixed(2)}`;
const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

const STATUS_TONE: Record<ReceiptStatus, string> = {
  ready: "bg-emerald-100 text-emerald-900 hover:bg-emerald-100",
  check: "bg-amber-100 text-amber-900 hover:bg-amber-100",
  unpaid: "bg-rose-100 text-rose-900 hover:bg-rose-100",
  free: "bg-muted text-muted-foreground hover:bg-muted",
  insurer: "bg-sky-100 text-sky-900 hover:bg-sky-100",
};

const sentWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IE", {
    timeZone: "Europe/Dublin",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const nameOf = (row: ReceiptRow) => `${row.firstName} ${row.lastName}`.trim() || "No name";

function downloadPdf(filename: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function downloadCsv(filename: string, csv: string) {
  // BOM so Excel reads names with accents correctly.
  const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** Admin › Receipts: a day's sessions, or one client's from any year, and what each client paid, for insurance receipts. */
export function Receipts() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayInDublin();
  const byClient = searchParams.get("find") === "client";
  const requested = searchParams.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today ? requested : shiftDate(today, -1);
  // The client's email stays in the page, never in the address bar.
  const [typed, setTyped] = useState("");
  const [email, setEmail] = useState<string | null>(null);
  const [badEmail, setBadEmail] = useState(false);

  const setParam = (key: string, value: string | null) => {
    const search = new URLSearchParams(searchParams);
    if (value === null) search.delete(key);
    else search.set(key, value);
    setSearchParams(search, { replace: true });
  };
  const setDate = (next: string) => setParam("date", next);
  const find = (e: React.FormEvent) => {
    e.preventDefault();
    const tidy = clientEmail(typed);
    setBadEmail(tidy === null);
    if (tidy) setEmail(tidy);
  };

  return (
    <div className="space-y-4">
      <ToggleGroup
        type="single"
        value={byClient ? "client" : "day"}
        onValueChange={(v) => v && setParam("find", v === "client" ? "client" : null)}
        className="justify-start"
        aria-label="Find sessions"
      >
        <ToggleGroupItem value="day" size="sm">
          By day
        </ToggleGroupItem>
        <ToggleGroupItem value="client" size="sm">
          By client
        </ToggleGroupItem>
      </ToggleGroup>

      {byClient ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className="text-sm text-foreground">
            {email ? `All sessions for ${email}, up to today` : "Type a client's email to see all their sessions, from any year."}
          </p>
          <form onSubmit={find} className="flex items-end gap-2" noValidate>
            <div className="space-y-1">
              <Label htmlFor="receipts-client-email" className="text-xs">
                Client's email
              </Label>
              <Input
                id="receipts-client-email"
                type="email"
                className="h-9 w-72"
                placeholder="name@example.com"
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setBadEmail(false);
                }}
                aria-invalid={badEmail}
                aria-describedby={badEmail ? "receipts-client-email-error" : undefined}
                autoComplete="off"
              />
            </div>
            <Button type="submit" className="h-9">
              <Search className="mr-2 h-4 w-4" />
              Find sessions
            </Button>
          </form>
          {badEmail && (
            <p id="receipts-client-email-error" className="w-full text-right text-xs text-destructive">
              Type the client's full email address.
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className="text-sm text-foreground">Sessions on {longDate(date)}</p>
          <div className="flex items-end gap-2">
            <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <div className="space-y-1">
              <Label htmlFor="receipts-date" className="text-xs">
                Day
              </Label>
              <Input
                id="receipts-date"
                type="date"
                className="h-9 w-40"
                value={date}
                max={today}
                onChange={(e) => e.target.value && setDate(e.target.value)}
              />
            </div>
            <Button
              variant="outline"
              size="icon"
              className="h-9 w-9"
              onClick={() => setDate(shiftDate(date, 1))}
              disabled={date >= today}
              aria-label="Next day"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {byClient ? email ? <ClientReceipts email={email} /> : null : <DayReceipts date={date} />}
    </div>
  );
}

function DayReceipts({ date }: { date: string }) {
  const query = useAdminReceipts(date);
  return (
    <ReceiptsState
      scope={{ date }}
      data={query.data}
      error={query.error}
      retryable={query.error?.retryable === true}
      isPending={query.isPending}
      isFetching={query.isFetching}
      refetch={() => query.refetch()}
    />
  );
}

function ClientReceipts({ email }: { email: string }) {
  const query = useClientReceipts(email);
  return (
    <ReceiptsState
      scope={{ email }}
      data={query.data}
      error={query.error}
      retryable
      isPending={query.isPending}
      isFetching={query.isFetching}
      refetch={() => query.refetch()}
    />
  );
}

/** Loading, errors, or the list, for either scope. */
export function ReceiptsState({
  scope,
  data: raw,
  error,
  retryable,
  isPending,
  isFetching,
  refetch,
}: {
  scope: ReceiptsScope;
  data: ReceiptsResponse | undefined;
  error: { message: string } | null;
  retryable: boolean;
  isPending: boolean;
  isFetching: boolean;
  refetch: () => void;
}) {
  const outdated = raw !== undefined && !isReceiptsResponse(raw);
  // A client search needs the function that knows about clients.
  const tooOld = !outdated && raw !== undefined && "email" in scope && raw.email === undefined;
  const data = outdated || tooOld ? undefined : raw;

  return (
    <>
      <div className="flex min-h-4 items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
        {isFetching && (
          <span className="flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            Checking Acuity and Stripe…
          </span>
        )}
      </div>

      {outdated || tooOld ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>{tooOld ? "Finding a client isn't switched on yet" : "The Receipts page isn't switched on yet"}</AlertTitle>
          <AlertDescription>It will show sessions once the admin-receipts function is deployed.</AlertDescription>
        </Alert>
      ) : isPending ? (
        <div className="space-y-4" role="status" aria-label="Loading sessions">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : error && !data ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load the sessions</AlertTitle>
          <AlertDescription className="mt-2 space-y-3">
            <p>{error.message}</p>
            {retryable && (
              <Button variant="outline" size="sm" onClick={refetch}>
                <RefreshCw className="mr-2 h-3 w-3" />
                Try again
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : data ? (
        <ReceiptsBody key={"email" in scope ? `client:${scope.email}` : data.date} data={data} scope={scope} />
      ) : null}
    </>
  );
}

export function ReceiptsBody({ data, scope = { date: data.date } }: { data: ReceiptsResponse; scope?: ReceiptsScope }) {
  const byClient = "email" in scope;
  // Sending from the hub once the receipts migration is applied; the CSV for
  // the old tool until then.
  const sending = data.sending?.available ? data.sending : null;
  const issuedOf = (row: ReceiptRow): IssuedReceipt | null => sending?.issued[String(row.appointmentId)] ?? null;
  const pickable = (row: ReceiptRow) => (sending ? SENDABLE.has(row.status) && !issuedOf(row) : SELECTABLE.has(row.status));

  const [show, setShow] = useState<Show>("all");
  // A day's ready sessions start ticked; a client's history starts with none,
  // so nothing from past years goes out by accident.
  const [selected, setSelected] = useState<Set<number>>(
    () =>
      new Set(byClient ? [] : data.rows.filter((r) => r.status === "ready" && pickable(r)).map((r) => r.appointmentId)),
  );
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [firstNumber, setFirstNumber] = useState(() => {
    try {
      return localStorage.getItem(NEXT_NUMBER_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [exported, setExported] = useState<string | null>(null);

  useEffect(() => setExported(null), [selected, amounts, firstNumber]);

  const rows = show === "all" ? data.rows : data.rows.filter((r) => r.status === show);
  const amountOf = (row: ReceiptRow): number | null =>
    row.appointmentId in amounts ? parseAmount(amounts[row.appointmentId]) : row.amount;

  const chosen = data.rows.filter((r) => selected.has(r.appointmentId) && pickable(r));
  const missingAmount = chosen.filter((r) => {
    const a = amountOf(r);
    return a === null || a <= 0;
  });
  const numbers = receiptNumbers(firstNumber, chosen.length);
  const chosenTotal = chosen.reduce((sum, r) => sum + (amountOf(r) ?? 0), 0);
  const canExport = chosen.length > 0 && missingAmount.length === 0 && numbers !== null;

  const selectable = rows.filter(pickable);
  const allShownSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.appointmentId));

  const toggle = (id: number, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const exportCsv = () => {
    if (!canExport || !numbers) return;
    const lines: ExportLine[] = chosen.map((row, i) => ({ row, amount: amountOf(row)!, receiptNumber: numbers[i] }));
    downloadCsv(`fettle-receipts-${byClient ? "client" : data.date}.csv`, receiptToolCsv(lines));
    const next = nextReceiptNumber(firstNumber, chosen.length);
    if (next) {
      try {
        localStorage.setItem(NEXT_NUMBER_KEY, next);
      } catch {
        // Private mode: the number just isn't remembered.
      }
    }
    setExported(`${chosen.length} receipt${chosen.length === 1 ? "" : "s"}, ${numbers[0]} to ${numbers[numbers.length - 1]}.${next ? ` Next time start at ${next}.` : ""}`);
  };

  const left = data.skipped.cancelled + data.skipped.notSessions;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricTile label="Ready" value={String(data.counts.ready)} detail={`${euro(data.readyTotal)} paid`} />
        <MetricTile label="To check" value={String(data.counts.check)} detail="Amount needs a look" />
        <MetricTile label="Not paid" value={String(data.counts.unpaid)} detail="No payment found yet" />
        <MetricTile
          label="No receipt"
          value={String(data.counts.free + data.counts.insurer)}
          detail={`${data.counts.free} free, ${data.counts.insurer} insurer · ${left} left out`}
        />
      </div>

      <p className="text-xs text-muted-foreground">
        Left out: {data.skipped.notSessions} care team calls, free consultations and internal bookings, and{" "}
        {data.skipped.cancelled} cancelled.
      </p>

      {data.notices.length > 0 && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Some checks didn't finish</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {data.notices.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {sending ? (
        <SendPanel
          scope={scope}
          nextNumber={sending.nextNumber}
          chosen={chosen}
          amountOf={amountOf}
          missingAmount={missingAmount.length}
          total={chosenTotal}
          onSent={(results) =>
            setSelected((prev) => {
              const next = new Set(prev);
              for (const r of results) if (r.receiptNumber) next.delete(r.appointmentId);
              return next;
            })
          }
          names={new Map(data.rows.map((r) => [r.appointmentId, nameOf(r)]))}
        />
      ) : (
        <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-card p-3">
          <div className="space-y-1">
            <Label htmlFor="receipts-first-number" className="text-xs">
              First receipt number
            </Label>
            <Input
              id="receipts-first-number"
              className="h-9 w-48"
              placeholder="e.g. FE6016T"
              value={firstNumber}
              onChange={(e) => setFirstNumber(e.target.value)}
              aria-describedby="receipts-first-number-help"
            />
            <p id="receipts-first-number-help" className="text-xs text-muted-foreground">
              {firstNumber.trim() && !numbers
                ? "Use a receipt number like FE6016T."
                : "The ticked receipts are numbered from here, in time order."}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <Button onClick={exportCsv} disabled={!canExport}>
              <Download className="mr-2 h-4 w-4" />
              Download {chosen.length} for the receipt tool
            </Button>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {exported
                ? `Downloaded ${exported}`
                : chosen.length === 0
                  ? "Tick the sessions that need a receipt."
                  : missingAmount.length > 0
                    ? `${missingAmount.length} ticked session${missingAmount.length === 1 ? " has" : "s have"} no amount: type it in or untick.`
                    : !numbers
                      ? `${euro(chosenTotal)} in total. Add the first receipt number to download.`
                      : `${euro(chosenTotal)} in total.`}
            </p>
          </div>
        </div>
      )}

      <ToggleGroup
        type="single"
        value={show}
        onValueChange={(v) => v && setShow(v as Show)}
        className="flex-wrap justify-start"
        aria-label="Show"
      >
        <ToggleGroupItem value="all" size="sm">
          All ({data.rows.length})
        </ToggleGroupItem>
        {(Object.keys(STATUS_LABELS) as ReceiptStatus[]).map((s) => (
          <ToggleGroupItem key={s} value={s} size="sm">
            {STATUS_LABELS[s].label} ({data.counts[s]})
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {rows.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {byClient && data.rows.length === 0
            ? "No sessions found for this email. Check the spelling, or try another email the client may have booked with."
            : "No sessions here."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={allShownSelected}
                    onCheckedChange={(on) =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        for (const r of selectable) {
                          if (on) next.add(r.appointmentId);
                          else next.delete(r.appointmentId);
                        }
                        return next;
                      })
                    }
                    disabled={selectable.length === 0}
                    aria-label="Tick all shown"
                  />
                </TableHead>
                <TableHead>Client</TableHead>
                <TableHead>{byClient ? "When" : "Time"}</TableHead>
                <TableHead>Session</TableHead>
                <TableHead>Therapist</TableHead>
                <TableHead className="w-32">Amount</TableHead>
                <TableHead>How paid</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const issued = issuedOf(row);
                const canPick = pickable(row);
                const name = nameOf(row);
                const typed = amounts[row.appointmentId];
                const invalid = typed !== undefined && parseAmount(typed) === null;
                return (
                  <TableRow key={row.appointmentId} data-state={selected.has(row.appointmentId) ? "selected" : undefined}>
                    <TableCell>
                      {canPick && (
                        <Checkbox
                          checked={selected.has(row.appointmentId)}
                          onCheckedChange={(on) => toggle(row.appointmentId, on === true)}
                          aria-label={`Receipt for ${name}`}
                        />
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{name}</div>
                      <div className="text-xs text-muted-foreground">{row.email || "No email"}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {byClient ? (
                        <>
                          <div>{sessionDay(row.date)}</div>
                          <div className="text-xs text-muted-foreground">{row.time}</div>
                        </>
                      ) : (
                        row.time
                      )}
                    </TableCell>
                    <TableCell className="max-w-56 text-sm">{row.type}</TableCell>
                    <TableCell className="text-sm">
                      <div>{row.therapist}</div>
                      <div className="text-xs text-muted-foreground">{row.accreditation ?? "No accreditation on file"}</div>
                    </TableCell>
                    <TableCell>
                      {issued ? (
                        <span className="text-sm">{euro(issued.amount)}</span>
                      ) : canPick ? (
                        <>
                          <Input
                            className="h-8 w-24"
                            inputMode="decimal"
                            value={typed ?? (row.amount !== null ? row.amount.toFixed(2) : "")}
                            placeholder={row.listPrice ? row.listPrice.toFixed(2) : "0.00"}
                            onChange={(e) => setAmounts((prev) => ({ ...prev, [row.appointmentId]: e.target.value }))}
                            aria-label={`Amount for ${name}`}
                            aria-invalid={invalid}
                          />
                          {invalid && <p className="mt-1 text-xs text-destructive">Not an amount</p>}
                        </>
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {row.amount !== null ? euro(row.amount) : "–"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      <div>{SOURCE_LABELS[row.source]}</div>
                      {row.detail && <div className="text-xs text-muted-foreground">{row.detail}</div>}
                    </TableCell>
                    <TableCell className="max-w-64">
                      {issued ? (
                        <IssuedCell scope={scope} row={row} issued={issued} />
                      ) : (
                        <Badge className={STATUS_TONE[row.status]} title={STATUS_LABELS[row.status].description}>
                          {STATUS_LABELS[row.status].label}
                        </Badge>
                      )}
                      {!issued && row.warnings.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {row.warnings.map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

/** The number series, the Send button and what the last send did. */
function SendPanel({
  scope,
  nextNumber,
  chosen,
  amountOf,
  missingAmount,
  total,
  onSent,
  names,
}: {
  scope: ReceiptsScope;
  nextNumber: string | null;
  chosen: ReceiptRow[];
  amountOf: (row: ReceiptRow) => number | null;
  missingAmount: number;
  total: number;
  onSent: (results: SendResult[]) => void;
  names: Map<number, string>;
}) {
  const send = useSendReceipts(scope);
  const [outcome, setOutcome] = useState<{ sent: SendResult[]; failed: SendResult[] } | null>(null);
  const tooMany = chosen.length > MAX_SEND;
  const canSend = chosen.length > 0 && !tooMany && missingAmount === 0 && nextNumber !== null && !send.isPending;
  const toCheck = chosen.filter((r) => r.status === "check").length;
  const noAccreditation = chosen.filter((r) => !r.accreditation).length;

  const sendNow = () => {
    setOutcome(null);
    const items = chosen.map((row) => ({ appointmentId: row.appointmentId, amount: amountOf(row) ?? 0 }));
    send.mutate(items, {
      onSuccess: ({ results }) => {
        setOutcome({ sent: results.filter((r) => r.ok), failed: results.filter((r) => !r.ok) });
        onSent(results);
      },
    });
  };

  const status = send.isPending
    ? `Sending ${plural(chosen.length, "receipt")}. Keep this page open.`
    : chosen.length === 0
      ? "Tick the sessions that need a receipt."
      : tooMany
        ? `At most ${MAX_SEND} at a time: untick ${chosen.length - MAX_SEND}.`
        : missingAmount > 0
          ? `${plural(missingAmount, "ticked session")} ${missingAmount === 1 ? "has" : "have"} no amount: type it in or untick.`
          : !nextNumber
            ? `${euro(total)} in total. Set the receipt numbers to send.`
            : `${euro(total)} in total, numbered from ${nextNumber}.`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-card p-3">
        <ReceiptSeries nextNumber={nextNumber} />
        <div className="flex flex-col items-end gap-1">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button disabled={!canSend}>
                {send.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                {chosen.length === 0 ? "Send receipts" : `Send ${plural(chosen.length, "receipt")}`}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Send {plural(chosen.length, "receipt")}?</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2">
                    <p>
                      Each client gets an email from Fettle Operations Team with their receipt attached as a PDF. Replies go to{" "}
                      {RECEIPT_REPLY_TO}.
                    </p>
                    <p>
                      Numbered from {nextNumber}, in time order. {euro(total)} in total.
                    </p>
                    {toCheck > 0 && <p>{plural(toCheck, "session")} marked To check: make sure the amounts are right.</p>}
                    {noAccreditation > 0 && (
                      <p>
                        {plural(noAccreditation, "therapist")} {noAccreditation === 1 ? "has" : "have"} no accreditation on file, so{" "}
                        {noAccreditation === 1 ? "that receipt doesn't" : "those receipts don't"} show one.
                      </p>
                    )}
                    <p>A sent receipt keeps its number: this can't be undone.</p>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Not yet</AlertDialogCancel>
                <AlertDialogAction onClick={sendNow}>Send {plural(chosen.length, "receipt")}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {status}
          </p>
        </div>
      </div>

      {send.error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Nothing was sent</AlertTitle>
          <AlertDescription>{send.error.message}</AlertDescription>
        </Alert>
      )}
      {outcome && (
        <Alert variant={outcome.failed.length > 0 ? "destructive" : "default"}>
          {outcome.failed.length > 0 ? <AlertCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          <AlertTitle>
            {outcome.sent.length === 0
              ? "No receipts were sent."
              : outcome.failed.length > 0
                ? `Sent ${outcome.sent.length} of ${plural(outcome.sent.length + outcome.failed.length, "receipt")}.`
                : `Sent ${plural(outcome.sent.length, "receipt")}, ${outcome.sent[0].receiptNumber}${outcome.sent.length > 1 ? ` to ${outcome.sent[outcome.sent.length - 1].receiptNumber}` : ""}.`}
          </AlertTitle>
          {outcome.failed.length > 0 && (
            <AlertDescription>
              <ul className="mt-1 list-disc pl-4">
                {outcome.failed.map((r) => (
                  <li key={r.appointmentId}>
                    {names.get(r.appointmentId) ?? "A session"}: {r.error}
                  </li>
                ))}
              </ul>
            </AlertDescription>
          )}
        </Alert>
      )}
    </div>
  );
}

/** The next receipt number, or a box to set the series from the last number used. */
function ReceiptSeries({ nextNumber }: { nextNumber: string | null }) {
  const setSeries = useSetReceiptSeries();
  const [editing, setEditing] = useState(false);
  const [last, setLast] = useState("");
  const preview = last.trim() ? numberAfter(last) : null;

  if (nextNumber && !editing) {
    return (
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">Next receipt number</p>
        <div className="flex items-center gap-3">
          <span className="font-mono text-sm font-semibold">{nextNumber}</span>
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setEditing(true)}>
            Change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!preview) return;
        setSeries.mutate(last.trim(), {
          onSuccess: () => {
            setEditing(false);
            setLast("");
          },
        });
      }}
    >
      <Label htmlFor="receipts-last-number" className="text-xs">
        Last receipt number used
      </Label>
      <div className="flex gap-2">
        <Input
          id="receipts-last-number"
          className="h-9 w-40 font-mono"
          placeholder="e.g. FE6015T"
          value={last}
          onChange={(e) => setLast(e.target.value)}
          aria-describedby="receipts-last-number-help"
          aria-invalid={last.trim() !== "" && !preview}
        />
        <Button type="submit" className="h-9" disabled={!preview || setSeries.isPending}>
          {setSeries.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save
        </Button>
        {nextNumber && (
          <Button type="button" variant="ghost" className="h-9" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        )}
      </div>
      <p id="receipts-last-number-help" className="text-xs text-muted-foreground">
        {setSeries.error ? (
          <span className="text-destructive">{setSeries.error.message}</span>
        ) : last.trim() && !preview ? (
          "Letters, then digits, then letters, like FE6015T."
        ) : preview ? (
          `The next receipt will be ${preview}.`
        ) : nextNumber ? (
          "Only change this if receipts were sent from somewhere else since."
        ) : (
          "The last number the old receipt tool used. The hub carries on from the next one."
        )}
      </p>
    </form>
  );
}

/** An issued receipt: its number, whether the email went, and PDF and Resend. */
function IssuedCell({ scope, row, issued }: { scope: ReceiptsScope; row: ReceiptRow; issued: IssuedReceipt }) {
  const { toast } = useToast();
  const pdf = useReceiptPdf();
  const resend = useResendReceipt(scope);
  const name = nameOf(row);

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Badge
          className={
            issued.sentAt
              ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-100"
              : "bg-rose-100 text-rose-900 hover:bg-rose-100"
          }
        >
          {issued.sentAt ? "Sent" : "Not sent"}
        </Badge>
        <span className="font-mono text-xs">{issued.receiptNumber}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {issued.sentAt
          ? `Emailed ${sentWhen(issued.sentAt)}${issued.sendCount > 1 ? `, ${issued.sendCount} times` : ""}`
          : "Issued, but the email didn't go."}
      </p>
      <div className="flex gap-1">
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={pdf.isPending}
          onClick={() =>
            pdf.mutate(row.appointmentId, {
              onSuccess: ({ filename, content }) => downloadPdf(filename, content),
              onError: (e) => toast({ title: "Couldn't get the PDF", description: e.message, variant: "destructive" }),
            })
          }
          aria-label={`Download receipt ${issued.receiptNumber}`}
        >
          {pdf.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileText className="mr-1 h-3 w-3" />}
          PDF
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={resend.isPending}>
              {resend.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Send className="mr-1 h-3 w-3" />}
              Resend
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Send {issued.receiptNumber} again?</AlertDialogTitle>
              <AlertDialogDescription>
                {name} gets the same receipt, with the same number and amount, at {row.email}.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Not now</AlertDialogCancel>
              <AlertDialogAction
                onClick={() =>
                  resend.mutate(row.appointmentId, {
                    onSuccess: () => toast({ title: `${issued.receiptNumber} sent again` }),
                    onError: (e) => toast({ title: "Not sent", description: e.message, variant: "destructive" }),
                  })
                }
              >
                Send again
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
