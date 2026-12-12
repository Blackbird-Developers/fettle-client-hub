import { useMemo, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/admin/TablePagination";
import { selectClass } from "@/components/insurance/InsuranceForm";
import { useAdminClientInsurance } from "@/hooks/useClientInsurance";
import { useTherapistRows } from "@/hooks/useTherapistDirectory";
import { accreditationLabel, calendarIdOf } from "@/lib/booking/therapists";
import {
  type AdminInsuranceRow,
  type Recognition,
  MONTHS,
  benefitText,
  countByInsurer,
  coverFor,
  findPlan,
  insurerName,
  recognitionFor,
} from "@/lib/insurance";

const PAGE_SIZE = 50;

const SOURCE_LABELS: Record<string, string> = {
  profile: "Profile",
  dashboard: "Dashboard",
  booking: "After booking",
  calculator: "Calculator",
};

const dateLabel = (ms: number | null) =>
  ms === null
    ? "–"
    : new Date(ms).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });

/** Admin › Insurance: what members told us about their health insurance. */
export function MemberInsurance() {
  const { data, error, isPending } = useAdminClientInsurance();
  const { data: therapistRows } = useTherapistRows();

  const accreditation = useMemo(() => {
    const map = new Map<number, string | null>();
    for (const row of therapistRows ?? []) {
      const id = calendarIdOf(row);
      if (id !== null) map.set(id, row.Accreditation ?? null);
    }
    return map;
  }, [therapistRows]);

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Couldn't load members' insurance</AlertTitle>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
    );
  }
  if (isPending || !data) {
    return (
      <div className="space-y-2" role="status" aria-label="Loading members' insurance">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  }
  return <MemberInsuranceView rows={data} accreditation={accreditation} />;
}

export function MemberInsuranceView({
  rows,
  accreditation,
}: {
  rows: AdminInsuranceRow[];
  accreditation: ReadonlyMap<number, string | null>;
}) {
  const [insurer, setInsurer] = useState("all");
  const [onlyNotRefunded, setOnlyNotRefunded] = useState(false);
  const [page, setPage] = useState(1);

  const withRecognition = useMemo(
    () => rows.map((row) => ({ row, recognition: recognitionFor(row, accreditation) })),
    [rows, accreditation]
  );
  const counts = countByInsurer(rows);
  const notRefunded = withRecognition.filter((r) => r.recognition === "no").length;
  const insured = rows.filter((r) => r.insurer !== "none").length;

  const shown = withRecognition.filter(
    (r) => (insurer === "all" || r.row.insurer === insurer) && (!onlyNotRefunded || r.recognition === "no")
  );
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const pageRows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  return (
    <div className="space-y-4">
      <Card className="border-border/50">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Members who told us</CardTitle>
          <CardDescription className="max-w-2xl">
            Members tell us on their Profile, on the dashboard or after booking. "Insurer refunds therapist" compares
            their latest therapist's accreditation in the therapist table with the bodies each insurer lists. Check with
            the insurer before telling a client a session won't be refunded.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No members have told us about their insurance yet.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm">
                <span className="font-heading text-2xl font-bold">{rows.length}</span>{" "}
                <span className="text-muted-foreground">
                  {rows.length === 1 ? "member has" : "members have"} answered: {insured} insured
                  {notRefunded > 0 && `, ${notRefunded} whose insurer may not refund their therapist`}.
                </span>
              </p>
              <ul className="flex flex-wrap gap-2" aria-label="Members by insurer">
                {counts.map((c) => (
                  <li key={c.insurer}>
                    <Badge variant="secondary" className="font-normal">
                      {insurerName(c.insurer, null, false)}: {c.count}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {rows.length > 0 && (
        <Card className="border-border/50">
          <CardHeader className="gap-3 sm:flex-row sm:items-end sm:justify-between sm:space-y-0">
            <div className="space-y-1.5 sm:w-64">
              <Label htmlFor="insurance-filter">Insurer</Label>
              <select
                id="insurance-filter"
                className={selectClass}
                value={insurer}
                onChange={(e) => {
                  setInsurer(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All insurers</option>
                {counts.map((c) => (
                  <option key={c.insurer} value={c.insurer}>
                    {insurerName(c.insurer, null, false)} ({c.count})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="insurance-not-refunded"
                checked={onlyNotRefunded}
                onCheckedChange={(v) => {
                  setOnlyNotRefunded(v);
                  setPage(1);
                }}
              />
              <Label htmlFor="insurance-not-refunded" className="text-xs">
                Only where the insurer may not refund their therapist ({notRefunded})
              </Label>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {shown.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No members match.</p>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Member</TableHead>
                      <TableHead>Insurer and plan</TableHead>
                      <TableHead>Main policy holder</TableHead>
                      <TableHead>Renews</TableHead>
                      <TableHead>Latest therapist</TableHead>
                      <TableHead>Insurer refunds therapist</TableHead>
                      <TableHead>Told us</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageRows.map(({ row, recognition }) => (
                      <InsuranceRow key={row.email || `${row.name}-${row.updatedAt}`} row={row} recognition={recognition} accreditation={accreditation} />
                    ))}
                  </TableBody>
                </Table>
                <TablePagination page={current} pageCount={pageCount} onPageChange={setPage} />
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function InsuranceRow({
  row,
  recognition,
  accreditation,
}: {
  row: AdminInsuranceRow;
  recognition: Recognition;
  accreditation: ReadonlyMap<number, string | null>;
}) {
  const plan = row.planListed ? findPlan(row.insurer, row.planName) : null;
  const cover = plan ? coverFor(plan) : null;
  const acc = row.calendarId !== null ? accreditationLabel(accreditation.get(row.calendarId)) : null;

  return (
    <TableRow>
      <TableCell>
        <div className="font-medium">{row.name || "–"}</div>
        <div className="text-xs text-muted-foreground">{row.email}</div>
      </TableCell>
      <TableCell>
        <div>{insurerName(row.insurer, row.insurerOther, false)}</div>
        {row.insurer !== "none" && (
          <div className="text-xs text-muted-foreground">
            {row.planName ? `${row.planName}${row.planListed ? "" : " (typed)"}` : "Plan not given"}
            {cover ? `: ${benefitText(cover)}` : ""}
          </div>
        )}
      </TableCell>
      <TableCell>{row.mainPolicyHolder === null ? "–" : row.mainPolicyHolder ? "Yes" : "No"}</TableCell>
      <TableCell>{row.renewalMonth ? MONTHS[row.renewalMonth - 1] : "–"}</TableCell>
      <TableCell>
        {row.therapist ? (
          <>
            <div>{row.therapist}</div>
            <div className="text-xs text-muted-foreground">
              {acc ?? "Accreditation not on file"} · {dateLabel(row.lastSession)}
            </div>
          </>
        ) : (
          <span className="text-muted-foreground">No therapy booking</span>
        )}
      </TableCell>
      <TableCell>
        <RecognitionBadge recognition={recognition} />
      </TableCell>
      <TableCell>
        <div>{dateLabel(row.updatedAt)}</div>
        <div className="text-xs text-muted-foreground">{SOURCE_LABELS[row.source] ?? row.source}</div>
      </TableCell>
    </TableRow>
  );
}

function RecognitionBadge({ recognition }: { recognition: Recognition }) {
  switch (recognition) {
    case "yes":
      return <Badge variant="secondary">Yes</Badge>;
    case "no":
      return <Badge variant="destructive">May not</Badge>;
    case "unknown":
      return <span className="text-xs text-muted-foreground">Can't tell</span>;
    default:
      return <span className="text-muted-foreground">–</span>;
  }
}
