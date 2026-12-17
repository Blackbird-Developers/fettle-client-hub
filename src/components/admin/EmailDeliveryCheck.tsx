import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEmailDeliveryChecks, useRunDeliveryCheck } from "@/hooks/useEmailDeliveryCheck";
import {
  ALERT_RECIPIENTS,
  CHECK_LABELS,
  type CheckResult,
  type CheckStatus,
  type DeliveryCheckRun,
  ISSUE_ADVICE,
  STATUS_LABELS,
  failingChecks,
  problemLine,
  sendFigures,
} from "@/lib/emailDeliveryCheck";
import { cn } from "@/lib/utils";

// Admin > Email > Delivery check: the latest run of the daily email delivery
// check, what each part found and what to do, "Run check now", and the last
// 30 runs. Counts only: the check stores no addresses or names.

const dublin = new Intl.DateTimeFormat("en-IE", {
  timeZone: "Europe/Dublin",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const when = (iso: string) => dublin.format(new Date(iso));
const ALERT_LIST = ALERT_RECIPIENTS.join(" and ");

const STATUS_STYLE: Record<CheckStatus, { icon: typeof CheckCircle2; text: string; bg: string }> = {
  pass: { icon: CheckCircle2, text: "text-emerald-700", bg: "bg-emerald-50 border-emerald-200" },
  warn: { icon: AlertTriangle, text: "text-amber-700", bg: "bg-amber-50 border-amber-200" },
  fail: { icon: XCircle, text: "text-red-700", bg: "bg-red-50 border-red-200" },
};

function StatusIcon({ status, className }: { status: CheckStatus; className?: string }) {
  const { icon: Icon, text } = STATUS_STYLE[status];
  return <Icon className={cn("h-5 w-5 shrink-0", text, className)} aria-hidden />;
}

function CheckRow({ check }: { check: CheckResult }) {
  const label = CHECK_LABELS[check.id];
  const lines = check.problems
    .map((problem) => ({ problem, line: problemLine(problem) }))
    .filter((p): p is { problem: typeof p.problem; line: string } => p.line !== null);
  const advice = [...new Set(check.problems.map((p) => ISSUE_ADVICE[p.issue]).filter((a): a is string => !!a))];
  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0">
      <StatusIcon status={check.status} className="mt-0.5" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">
          {label.title} <span className="sr-only">({STATUS_LABELS[check.status]})</span>
        </p>
        <p className="text-sm">{check.summary}</p>
        {lines.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {lines.map(({ problem, line }) => (
              <li key={`${problem.issue}-${problem.subject ?? ""}`}>{line}</li>
            ))}
          </ul>
        )}
        {check.status !== "pass" && advice.length > 0 && (
          <p className="text-sm text-muted-foreground">{advice.join(" ")}</p>
        )}
        {check.status === "pass" && <p className="text-xs text-muted-foreground">{label.what}</p>}
      </div>
    </li>
  );
}

function Latest({ run, running, onRun }: { run: DeliveryCheckRun | undefined; running: boolean; onRun: () => void }) {
  const runButton = (
    <Button onClick={onRun} disabled={running} variant="outline" size="sm">
      {running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
      {running ? "Checking…" : "Run check now"}
    </Button>
  );
  if (!run) {
    return (
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-6">
          <p className="text-sm text-muted-foreground">
            No check has run yet. The first runs at 10:30 UTC, or run one now.
          </p>
          {runButton}
        </CardContent>
      </Card>
    );
  }
  const style = STATUS_STYLE[run.status];
  return (
    <Card>
      <CardHeader className={cn("flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b", style.bg)}>
        <div className="flex items-center gap-3">
          <StatusIcon status={run.status} className="h-7 w-7" />
          <div>
            <CardTitle className={cn("text-lg", style.text)}>{STATUS_LABELS[run.status]}</CardTitle>
            <p className="text-sm text-muted-foreground">
              Checked {when(run.ranAt)}
              {run.trigger === "manual" ? " (run by hand)" : ""}
              {run.alerted ? " · alert emailed" : ""}
            </p>
          </div>
        </div>
        {runButton}
      </CardHeader>
      <CardContent className="p-6">
        <ul className="divide-y">
          {run.checks.map((check) => (
            <CheckRow key={check.id} check={check} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function History({ runs }: { runs: DeliveryCheckRun[] }) {
  if (runs.length < 2) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Recent checks</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Emails sent</TableHead>
              <TableHead className="text-right">Delivered</TableHead>
              <TableHead>Needs a look</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => {
              const figures = sendFigures(run);
              return (
                <TableRow key={run.id}>
                  <TableCell className="whitespace-nowrap">
                    {when(run.ranAt)}
                    {run.trigger === "manual" && <span className="ml-1 text-xs text-muted-foreground">(by hand)</span>}
                  </TableCell>
                  <TableCell>
                    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", STATUS_STYLE[run.status].text)}>
                      <StatusIcon status={run.status} className="h-4 w-4" />
                      {STATUS_LABELS[run.status]}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{figures ? figures.sent : "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">{figures ? figures.delivered : "–"}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{failingChecks(run).join(", ") || "–"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function EmailDeliveryCheck() {
  const checks = useEmailDeliveryChecks();
  const run = useRunDeliveryCheck();
  const runs = checks.data ?? [];

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Every morning at 10:30 UTC the hub checks that the emails it sent in the last 24 hours were delivered, that its
        email jobs ran, and that Resend is sending. If it finds a problem, it emails {ALERT_LIST}. Klaviyo and Acuity send
        their own emails, which this doesn't cover.
      </p>

      {run.isError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          The check couldn't run: {run.error.message}
        </p>
      )}

      {checks.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : checks.isError ? (
        <p role="alert" className="text-sm text-red-700">
          Couldn't load the checks: {checks.error.message}
        </p>
      ) : (
        <>
          <Latest run={runs[0]} running={run.isPending} onRun={() => run.mutate()} />
          <History runs={runs} />
        </>
      )}
    </div>
  );
}
