import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, ChevronLeft, ChevronRight, Download, Info, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MetricTile } from "@/components/admin/analytics/parts";
import { useAdminReceipts } from "@/hooks/useAdmin";
import { todayInDublin } from "@/lib/adminAnalytics";
import {
  type ExportLine,
  type ReceiptRow,
  type ReceiptStatus,
  type ReceiptsResponse,
  SELECTABLE,
  SOURCE_LABELS,
  STATUS_LABELS,
  isReceiptsResponse,
  nextReceiptNumber,
  parseAmount,
  receiptNumbers,
  receiptToolCsv,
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

/** Admin › Receipts: a day's sessions and what each client paid, for insurance receipts. */
export function Receipts() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayInDublin();
  const requested = searchParams.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today ? requested : shiftDate(today, -1);
  const query = useAdminReceipts(date);
  const { error, isPending, isFetching, refetch } = query;
  const outdated = query.data !== undefined && !isReceiptsResponse(query.data);
  const data = outdated ? undefined : query.data;

  const setDate = (next: string) => {
    const search = new URLSearchParams(searchParams);
    search.set("date", next);
    setSearchParams(search, { replace: true });
  };

  return (
    <div className="space-y-4">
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

      <div className="flex min-h-4 items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
        {isFetching && (
          <span className="flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            Checking Acuity and Stripe…
          </span>
        )}
      </div>

      {outdated ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>The Receipts page isn't switched on yet</AlertTitle>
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
            {error.retryable && (
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                <RefreshCw className="mr-2 h-3 w-3" />
                Try again
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : data ? (
        <ReceiptsBody key={data.date} data={data} />
      ) : null}
    </div>
  );
}

export function ReceiptsBody({ data }: { data: ReceiptsResponse }) {
  const [show, setShow] = useState<Show>("all");
  const [selected, setSelected] = useState<Set<number>>(
    () => new Set(data.rows.filter((r) => r.status === "ready").map((r) => r.appointmentId)),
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

  const chosen = data.rows.filter((r) => selected.has(r.appointmentId));
  const missingAmount = chosen.filter((r) => {
    const a = amountOf(r);
    return a === null || a <= 0;
  });
  const numbers = receiptNumbers(firstNumber, chosen.length);
  const chosenTotal = chosen.reduce((sum, r) => sum + (amountOf(r) ?? 0), 0);
  const canExport = chosen.length > 0 && missingAmount.length === 0 && numbers !== null;

  const selectable = rows.filter((r) => SELECTABLE.has(r.status));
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
    downloadCsv(`fettle-receipts-${data.date}.csv`, receiptToolCsv(lines));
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

      <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-card p-3">
        <div className="space-y-1">
          <Label htmlFor="receipts-first-number" className="text-xs">
            First receipt number
          </Label>
          <Input
            id="receipts-first-number"
            className="h-9 w-48"
            placeholder="e.g. FET-1043"
            value={firstNumber}
            onChange={(e) => setFirstNumber(e.target.value)}
            aria-describedby="receipts-first-number-help"
          />
          <p id="receipts-first-number-help" className="text-xs text-muted-foreground">
            {firstNumber.trim() && !numbers
              ? "End it with a number, e.g. FET-1043."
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
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">No sessions here.</p>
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
                <TableHead>Time</TableHead>
                <TableHead>Session</TableHead>
                <TableHead>Therapist</TableHead>
                <TableHead className="w-32">Amount</TableHead>
                <TableHead>How paid</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const canPick = SELECTABLE.has(row.status);
                const name = `${row.firstName} ${row.lastName}`.trim() || "No name";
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
                    <TableCell className="whitespace-nowrap">{row.time}</TableCell>
                    <TableCell className="max-w-56 text-sm">{row.type}</TableCell>
                    <TableCell className="text-sm">
                      <div>{row.therapist}</div>
                      <div className="text-xs text-muted-foreground">{row.accreditation ?? "No accreditation on file"}</div>
                    </TableCell>
                    <TableCell>
                      {canPick ? (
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
                      <Badge className={STATUS_TONE[row.status]} title={STATUS_LABELS[row.status].description}>
                        {STATUS_LABELS[row.status].label}
                      </Badge>
                      {row.warnings.length > 0 && (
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
