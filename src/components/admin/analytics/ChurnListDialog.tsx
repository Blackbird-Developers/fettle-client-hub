import { AlertCircle, Download } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEffect, useMemo } from "react";
import { ContactTabs } from "@/components/admin/ContactTabs";
import { FollowupActions } from "@/components/admin/FollowupActions";
import { useContactTab } from "@/hooks/useContactTab";
import { DEFAULT_CONTACT_TAB, contactEmptyMessage } from "@/lib/contactOutcomes";
import { useChurnCustomers, useFollowupsForPage } from "@/hooks/useAdmin";
import { formatFullDay, formatRange } from "@/lib/adminAnalytics";
import {
  type ChurnCustomer,
  type ChurnListFilter,
  REASON_LABELS,
  SERVICE_LABELS,
  churnCustomersCsv,
  churnCustomersQuery,
  churnListTitle,
  filterChurnCustomers,
} from "@/lib/adminChurn";
import { followupsSince, wasContactedBefore } from "@/lib/contactSince";
import { indexFollowups } from "@/lib/customerFollowups";
import { type DateRange, dublinDate } from "../../../../supabase/functions/admin-analytics/logic.ts";

export interface ChurnListRequest {
  range: DateRange;
  filter: ChurnListFilter;
}

const customerKeyOf = (c: ChurnCustomer) => c.customerKey;

const day = (iso: string | null) => (iso ? formatFullDay(dublinDate(Date.parse(iso))) : "–");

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

/** The clients behind a number on the Churn tab, with contact actions and CSV export. */
export function ChurnListDialog({ request, onClose }: { request: ChurnListRequest | null; onClose: () => void }) {
  const { data, error, isPending, refetch } = useChurnCustomers(request ? churnCustomersQuery(request.range) : null);
  const { followups, unavailable, outcomesUnavailable, ready } = useFollowupsForPage();
  const savedByKey = useMemo(() => indexFollowups(followups ?? []), [followups]);
  // Only contact since their last session.
  const byKey = useMemo(
    () => followupsSince(data?.customers ?? [], customerKeyOf, (c) => ({ at: c.lastSessionAt }), savedByKey),
    [data, savedByKey]
  );
  const listed = useMemo(
    () => (request && data ? filterChurnCustomers(data.customers, request.filter) : []),
    [request, data]
  );
  // The "continue later" list is one status already, so it has no contact tabs.
  const contactable = request?.filter.kind !== "paused";
  const contact = useContactTab(listed, customerKeyOf, byKey, ready);
  const { setTab } = contact;
  useEffect(() => setTab(DEFAULT_CONTACT_TAB), [request, setTab]);
  const customers = contactable ? contact.rows : listed;

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-6xl flex-col overflow-hidden">
        {request && (
          <>
            <DialogHeader>
              <DialogTitle>{churnListTitle(request.filter)}</DialogTitle>
              <DialogDescription>
                Last session {formatRange(request.range)}
                {data && ` · ${listed.length} client${listed.length === 1 ? "" : "s"}`}
              </DialogDescription>
            </DialogHeader>

            {isPending ? (
              <div className="space-y-2" aria-label="Loading clients">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : error ? (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription className="flex items-center justify-between gap-3">
                  <span>Couldn't load the clients. {error.message}</span>
                  <Button variant="outline" size="sm" onClick={() => refetch()}>
                    Try again
                  </Button>
                </AlertDescription>
              </Alert>
            ) : listed.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No clients for this number.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {contactable ? (
                    <ContactTabs tab={contact.tab} counts={contact.counts} onChange={setTab} moved={contact.moved} />
                  ) : (
                    <span />
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      downloadCsv(`fettle-churn-${request.range.from}-to-${request.range.to}.csv`, churnCustomersCsv(listed))
                    }
                  >
                    <Download className="mr-2 h-3.5 w-3.5" aria-hidden />
                    Export CSV
                  </Button>
                </div>
                {customers.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">{contactEmptyMessage(contact.tab)}</p>
                ) : (
                <div className="min-h-0 flex-1 overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">Client</TableHead>
                        <TableHead scope="col">Last session</TableHead>
                        <TableHead scope="col">Therapist</TableHead>
                        <TableHead scope="col">Sessions</TableHead>
                        <TableHead scope="col">{request.filter.kind === "paused" ? "Follow up" : "Reason"}</TableHead>
                        <TableHead scope="col">Next session</TableHead>
                        <TableHead scope="col">Contact</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {customers.map((c) => (
                        <TableRow key={c.customerKey}>
                          <TableCell>
                            <p className="font-medium">{c.name ?? "No name"}</p>
                            <p className="text-xs text-muted-foreground">{c.email ?? c.phone ?? "–"}</p>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm">
                            {day(c.lastSessionAt)}
                            <span className="block text-xs text-muted-foreground">{SERVICE_LABELS[c.service]}</span>
                          </TableCell>
                          <TableCell className="text-sm">{c.therapist ?? "–"}</TableCell>
                          <TableCell className="text-sm tabular-nums">{c.sessionNumber}</TableCell>
                          <TableCell className="text-sm">
                            {c.status === "paused"
                              ? `Due ${byKey.get(c.customerKey)?.follow_up_due ? formatFullDay(byKey.get(c.customerKey)!.follow_up_due!) : "later"}`
                              : c.reasons.map((r) => REASON_LABELS[r]).join(", ")}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm">
                            {c.nextSessionAt ? day(c.nextSessionAt) : <span className="text-muted-foreground">None</span>}
                          </TableCell>
                          <TableCell>
                            <FollowupActions
                              whatsapp="churn"
                              customerKey={c.customerKey}
                              customerName={c.name}
                              followup={byKey.get(c.customerKey)}
                              contactedBefore={wasContactedBefore(savedByKey.get(c.customerKey), byKey.get(c.customerKey))}
                              unavailable={unavailable}
                              outcomesUnavailable={outcomesUnavailable}
                              acuityBooked={c.nextSessionAt !== null && Date.parse(c.nextSessionAt) > Date.now()}
                              customerPhone={c.phone}
                              source="followups"
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                )}
                <p className="text-xs text-muted-foreground">
                  "Next session" is any later paid session, so a client who came back after their 30 days shows here.
                  Outcomes you record are saved to the client's follow-up, as on the other admin pages.
                </p>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
