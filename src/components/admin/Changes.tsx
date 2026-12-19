import { Fragment, useMemo, useState } from "react";
import { CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis, Bar } from "recharts";
import { AlertCircle, ChevronDown, ChevronRight, ExternalLink, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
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
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { TooltipBox } from "@/components/admin/analytics/parts";
import { SERIES_COLORS } from "@/components/admin/analytics/chartStyle";
import { useToast } from "@/hooks/use-toast";
import { useAdminChanges, useLogChange, useRemoveChange } from "@/hooks/useAdmin";
import { todayInDublin } from "@/lib/adminAnalytics";
import {
  type TrendRow,
  axisValue,
  changesByDate,
  formatChange,
  formatDay,
  formatRelative,
  formatShortDay,
  formatValue,
  formatWindow,
  tooltipValue,
  trendRows,
  verdictHelp,
  verdictLabel,
} from "@/lib/adminChanges";
import {
  type ChangeArea,
  type ChangesResponse,
  type MetricId,
  type Readout,
  type SiteChange,
  AREA_LABELS,
  CHANGE_AREAS,
  DETAILS_MAX,
  LINK_MAX,
  METRICS,
  PAGE_MAX,
  TITLE_MAX,
  WINDOW_DAYS,
  changeWindows,
  isChangesResponse,
  metricDef,
  overlapping,
  parseNewChange,
  readout,
  touchesChristmas,
} from "../../../supabase/functions/admin-changes/readout.ts";
import { cn } from "@/lib/utils";

const RANGES = [30, 90, 180, 365] as const;
type RangeDays = (typeof RANGES)[number];
const DEFAULT_METRIC: MetricId = "new_clients";
/** Other changes listed before "Show all". */
const OTHERS_SHOWN = 6;

/** Admin › Changes: every website and My Fettle change, and how key figures moved around it. */
export function Changes() {
  const query = useAdminChanges();
  const { error, isPending, refetch } = query;
  const outdated = query.data !== undefined && !isChangesResponse(query.data);
  const data = outdated ? undefined : query.data;

  if (outdated) {
    return (
      <Alert>
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>The Changes page isn't switched on yet</AlertTitle>
        <AlertDescription>It will show once the admin-changes function is deployed.</AlertDescription>
      </Alert>
    );
  }
  if (isPending) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading changes">
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (error && !data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Couldn't load the changes</AlertTitle>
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
    );
  }
  return data ? <ChangesBody data={data} /> : null;
}

export function ChangesBody({ data }: { data: ChangesResponse }) {
  const [area, setArea] = useState<ChangeArea | "all">("all");
  const [metric, setMetric] = useState<MetricId>(DEFAULT_METRIC);
  const [logging, setLogging] = useState(false);
  const shown = area === "all" ? data.changes : data.changes.filter((c) => c.area === area);
  const areasUsed = CHANGE_AREAS.filter((a) => data.changes.some((c) => c.area === a));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Every change to the website, My Fettle, emails and ads, with how the key figures moved in the {WINDOW_DAYS} days
          after it against the {WINDOW_DAYS} days before. Figures run to yesterday.
        </p>
        <Button onClick={() => setLogging(true)} className="shrink-0">
          <Plus className="mr-2 h-4 w-4" />
          Log a change
        </Button>
      </div>

      <TrendCard data={data} changes={shown} metric={metric} onMetric={setMetric} />

      <Card>
        <CardHeader className="gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
          <div className="space-y-1.5">
            <CardTitle className="text-base">The log</CardTitle>
            <CardDescription>
              {shown.length === 1 ? "1 change" : `${shown.length} changes`}, newest first. Open one to see every figure around it.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show changes made to">
            {(["all", ...areasUsed] as const).map((a) => (
              <Button
                key={a}
                size="sm"
                variant={area === a ? "default" : "outline"}
                aria-pressed={area === a}
                onClick={() => setArea(a)}
              >
                {a === "all" ? "All" : AREA_LABELS[a]}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nothing logged here yet. Use Log a change on the day a change goes live.
            </p>
          ) : (
            <ChangeTable data={data} changes={shown} />
          )}
        </CardContent>
      </Card>

      <HowItWorks />
      <LogChangeDialog open={logging} onOpenChange={setLogging} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trend chart with a line on each change
// ---------------------------------------------------------------------------

const chartConfig = {
  value: { label: "That day", color: SERIES_COLORS[0] },
  average: { label: "7-day average", color: SERIES_COLORS[1] },
} satisfies ChartConfig;

function TrendCard({
  data,
  changes,
  metric,
  onMetric,
}: {
  data: ChangesResponse;
  changes: SiteChange[];
  metric: MetricId;
  onMetric: (m: MetricId) => void;
}) {
  const [days, setDays] = useState<RangeDays>(90);
  const def = metricDef(metric);
  const rows = useMemo(() => trendRows(data.series, metric, days), [data.series, metric, days]);
  const markers = useMemo(
    () => changesByDate(changes, rows[0]?.date ?? data.series.to, data.series.to),
    [changes, rows, data.series.to]
  );
  const hasFigures = rows.some((r) => r.value !== null);

  return (
    <Card>
      <CardHeader className="gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-base">{def.label}</CardTitle>
          <CardDescription>
            {def.description} Each dashed line is a change; hover over the chart for what changed that day.
          </CardDescription>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Select value={metric} onValueChange={(v) => onMetric(v as MetricId)}>
            <SelectTrigger className="w-60" aria-label="Figure">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {METRICS.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={String(days)} onValueChange={(v) => setDays(Number(v) as RangeDays)}>
            <SelectTrigger className="w-36" aria-label="Days shown">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGES.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  Last {d} days
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {hasFigures ? (
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-72 w-full"
            role="img"
            aria-label={`${def.label} each day for the last ${days} days, with its 7-day average and a dashed line on each change. The log below has the figures around each change.`}
          >
            <ComposedChart data={rows} margin={{ top: 16, right: 12, bottom: 0, left: 4 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="date" tickFormatter={(v: string) => formatShortDay(v)} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => axisValue(def, v)} />
              <ChartTooltip
                cursor={{ fillOpacity: 0.2 }}
                content={({ active, payload }) => {
                  const r = active ? (payload?.[0]?.payload as TrendRow | undefined) : undefined;
                  if (!r) return null;
                  const onDay = markers.get(r.date) ?? [];
                  return (
                    <TooltipBox title={formatDay(r.date)}>
                      <div className="flex justify-between gap-4">
                        <span>That day</span>
                        <span className="tabular-nums">{r.value === null ? "No figures" : tooltipValue(def, r.value)}</span>
                      </div>
                      {r.average !== null && (
                        <div className="flex justify-between gap-4">
                          <span>7-day average</span>
                          <span className="tabular-nums">{tooltipValue(def, r.average)}</span>
                        </div>
                      )}
                      {onDay.map((c) => (
                        <p key={c.id} className="max-w-[16rem] border-t pt-1 font-medium">
                          {AREA_LABELS[c.area]}: {c.title}
                        </p>
                      ))}
                    </TooltipBox>
                  );
                }}
              />
              <Bar dataKey="value" fill="var(--color-value)" fillOpacity={0.35} radius={[2, 2, 0, 0]} isAnimationActive={false} />
              <Line dataKey="average" stroke="var(--color-average)" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
              {[...markers.keys()].map((date) => (
                <ReferenceLine key={date} x={date} stroke="hsl(var(--foreground))" strokeOpacity={0.45} strokeDasharray="3 3" />
              ))}
            </ComposedChart>
          </ChartContainer>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">No figures for these days yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

const VERDICT_STYLES: Record<Readout["verdict"], string> = {
  up: "border-emerald-600/30 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300",
  down: "border-rose-600/30 bg-rose-600/10 text-rose-800 dark:text-rose-300",
  no_clear_change: "border-border bg-muted text-muted-foreground",
  too_early: "border-amber-600/30 bg-amber-500/10 text-amber-900 dark:text-amber-300",
  no_data: "border-border bg-muted text-muted-foreground",
};

function VerdictBadge({ r }: { r: Readout }) {
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap font-normal", VERDICT_STYLES[r.verdict])} title={verdictHelp(r)}>
      {verdictLabel(r)}
    </Badge>
  );
}

function ChangeTable({ data, changes }: { data: ChangesResponse; changes: SiteChange[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8">
              <span className="sr-only">Open</span>
            </TableHead>
            <TableHead className="whitespace-nowrap">Went live</TableHead>
            <TableHead>Change</TableHead>
            <TableHead>Should move</TableHead>
            <TableHead className="whitespace-nowrap">Before → after</TableHead>
            <TableHead>Result</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {changes.map((c) => {
            const isOpen = open === c.id;
            const r = c.metric ? readout(data.series, c.metric, c.changedOn) : null;
            const def = c.metric ? metricDef(c.metric) : null;
            return (
              <Fragment key={c.id}>
                <TableRow className="cursor-pointer" onClick={() => setOpen(isOpen ? null : c.id)}>
                  <TableCell className="align-top">
                    <button
                      type="button"
                      className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? "Close" : "Open"} ${c.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(isOpen ? null : c.id);
                      }}
                    >
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </TableCell>
                  <TableCell className="whitespace-nowrap align-top tabular-nums">{formatDay(c.changedOn)}</TableCell>
                  <TableCell className="min-w-[16rem] align-top">
                    <p className="font-medium">{c.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {AREA_LABELS[c.area]}
                      {c.page && ` · ${c.page}`}
                    </p>
                  </TableCell>
                  <TableCell className="align-top">{def ? def.label : <span className="text-muted-foreground">None picked</span>}</TableCell>
                  <TableCell className="whitespace-nowrap align-top tabular-nums">
                    {r && def && r.before ? (
                      <>
                        {formatValue(def, r.before.value)}
                        {" → "}
                        {r.after ? formatValue(def, r.after.value) : "not yet"}
                        {formatChange(r) && <span className="ml-1 text-muted-foreground">({formatChange(r)})</span>}
                      </>
                    ) : r ? (
                      <span className="text-muted-foreground">No figures yet</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="align-top">{r ? <VerdictBadge r={r} /> : null}</TableCell>
                </TableRow>
                {isOpen && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6} className="bg-muted/30 p-4">
                      <ChangeDetails data={data} change={c} />
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function ChangeDetails({ data, change }: { data: ChangesResponse; change: SiteChange }) {
  const { toast } = useToast();
  const remove = useRemoveChange();
  const [confirming, setConfirming] = useState(false);
  const [showAllOthers, setShowAllOthers] = useState(false);
  const { before, after } = changeWindows(change.changedOn);
  const others = overlapping(data.changes, change);
  const christmas = touchesChristmas({ from: before.from, to: after.to });
  const readouts = METRICS.map((m) => readout(data.series, m.id, change.changedOn));

  return (
    <div className="space-y-4 text-sm">
      {(change.details || change.link || change.addedBy) && (
        <div className="space-y-1">
          {change.details && <p className="whitespace-pre-line">{change.details}</p>}
          {change.link && (
            <a
              href={change.link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
            >
              {change.link.replace(/^https:\/\//, "")}
              <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          )}
          {change.addedBy && <p className="text-xs text-muted-foreground">Logged by {change.addedBy}</p>}
        </div>
      )}

      <p className="text-muted-foreground">
        Before: {formatDay(before.from)} to {formatDay(before.to)}. After: {formatDay(after.from)} to {formatDay(after.to)}. The
        day itself is left out.
      </p>

      {(others.length > 0 || christmas) && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Other things moved figures in these weeks too</AlertTitle>
          <AlertDescription className="space-y-1">
            {christmas && <p>These weeks include Christmas, when bookings run unlike other weeks.</p>}
            {others.length > 0 && (
              <>
                <p>{others.length === 1 ? "1 other change" : `${others.length} other changes`} went live in them:</p>
                <ul className="list-disc pl-5">
                  {(showAllOthers ? others : others.slice(0, OTHERS_SHOWN)).map((o) => (
                    <li key={o.id}>
                      {formatDay(o.changedOn)}: {o.title}
                    </li>
                  ))}
                </ul>
                {others.length > OTHERS_SHOWN && (
                  <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setShowAllOthers((v) => !v)}>
                    {showAllOthers ? "Show fewer" : `Show all ${others.length}`}
                  </Button>
                )}
              </>
            )}
          </AlertDescription>
        </Alert>
      )}

      <div className="overflow-x-auto rounded-md border bg-background">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Figure</TableHead>
              <TableHead>{WINDOW_DAYS} days before</TableHead>
              <TableHead>After</TableHead>
              <TableHead>Change</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="whitespace-nowrap">Same weeks last year</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {readouts.map((r) => {
              const def = metricDef(r.metric);
              return (
                <TableRow key={r.metric} className={cn(r.metric === change.metric && "bg-primary/5 font-medium")}>
                  <TableCell>{def.label}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{r.before ? formatWindow(def, r.before) : "No figures"}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {r.after ? formatWindow(def, r.after) : r.daysAfter === 0 ? "Not yet" : "No figures"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatChange(r) ?? ""}</TableCell>
                  <TableCell>
                    <VerdictBadge r={r} />
                  </TableCell>
                  <TableCell className="tabular-nums">{formatRelative(r.lastYearChange) ?? "No figures"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <div className="flex justify-end">
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setConfirming(true)}>
          <Trash2 className="mr-2 h-3.5 w-3.5" />
          Remove from the log
        </Button>
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this change from the log?</AlertDialogTitle>
            <AlertDialogDescription>
              "{change.title}" ({formatDay(change.changedOn)}) will no longer show here or on the chart. Use this for a mistake or
              a duplicate, not for a change that was undone: log the undo as its own change instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                remove.mutate(change.id, {
                  onError: (e) =>
                    toast({ title: "Couldn't remove the change", description: e instanceof Error ? e.message : undefined, variant: "destructive" }),
                })
              }
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function HowItWorks() {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">How the results work</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm text-muted-foreground">
        <p>
          Each change is judged on the {WINDOW_DAYS} days after it against the {WINDOW_DAYS} days before. The day it went live is
          left out, as it is part before and part after. Until the {WINDOW_DAYS} days after are over, the figures are so far and
          the result says too early.
        </p>
        <p>
          Went up or went down means the difference is bigger than the figure's normal day-to-day ups and downs explain. It
          doesn't show the change caused it: other changes in the same weeks, ad spend and the time of year move figures too, so
          each change lists the others made around it, and the same weeks a year earlier.
        </p>
        <p>
          When a change needs a firm answer, a split test (half the visitors see each version) is the reliable way. Spacing big
          changes a week or two apart also helps tell them apart here.
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Logging a change
// ---------------------------------------------------------------------------

const NO_METRIC = "none";

interface Draft {
  changedOn: string;
  area: ChangeArea | "";
  title: string;
  page: string;
  details: string;
  metric: MetricId | typeof NO_METRIC;
  link: string;
}

const emptyDraft = (today: string): Draft => ({
  changedOn: today,
  area: "",
  title: "",
  page: "",
  details: "",
  metric: NO_METRIC,
  link: "",
});

export function LogChangeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const today = todayInDublin();
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(today));
  const [problem, setProblem] = useState<string | null>(null);
  const log = useLogChange();
  const { toast } = useToast();
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const close = (next: boolean) => {
    if (!next) {
      setDraft(emptyDraft(today));
      setProblem(null);
    }
    onOpenChange(next);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const change = parseNewChange({ ...draft, metric: draft.metric === NO_METRIC ? null : draft.metric }, today);
    if (typeof change === "string") {
      setProblem(change);
      return;
    }
    setProblem(null);
    log.mutate(change, {
      onSuccess: () => {
        toast({ title: "Change logged", description: change.title });
        close(false);
      },
      onError: (error) => setProblem(error instanceof Error ? error.message : "Couldn't log the change. Try again."),
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>Log a change</DialogTitle>
            <DialogDescription>
              Log it on the day it goes live, so the figures before and after it line up.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="change-date">Went live on</Label>
              <Input id="change-date" type="date" max={today} value={draft.changedOn} onChange={(e) => set("changedOn", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="change-area">Where</Label>
              <Select value={draft.area} onValueChange={(v) => set("area", v as ChangeArea)}>
                <SelectTrigger id="change-area">
                  <SelectValue placeholder="Pick one" />
                </SelectTrigger>
                <SelectContent>
                  {CHANGE_AREAS.map((a) => (
                    <SelectItem key={a} value={a}>
                      {AREA_LABELS[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="change-title">What changed</Label>
            <Input
              id="change-title"
              maxLength={TITLE_MAX}
              placeholder="e.g. New pricing page layout"
              value={draft.title}
              onChange={(e) => set("title", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="change-page">Page or screen (optional)</Label>
            <Input
              id="change-page"
              maxLength={PAGE_MAX}
              placeholder="e.g. /pricing/ (page 644)"
              value={draft.page}
              onChange={(e) => set("page", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="change-metric">The figure it should move</Label>
            <Select value={draft.metric} onValueChange={(v) => set("metric", v as Draft["metric"])}>
              <SelectTrigger id="change-metric">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_METRIC}>None in particular</SelectItem>
                {METRICS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="change-details">Details (optional)</Label>
            <Textarea
              id="change-details"
              rows={3}
              maxLength={DETAILS_MAX}
              placeholder="Why it was made, what to expect, how to undo it"
              value={draft.details}
              onChange={(e) => set("details", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="change-link">Link (optional)</Label>
            <Input
              id="change-link"
              type="url"
              maxLength={LINK_MAX}
              placeholder="https://"
              value={draft.link}
              onChange={(e) => set("link", e.target.value)}
            />
          </div>
          {problem && (
            <p className="text-sm text-destructive" role="alert">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={log.isPending}>
              {log.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Log the change
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
