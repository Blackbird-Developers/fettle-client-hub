// Pure rules for the admin "Klaviyo" pages: which period was asked for, what
// to ask Klaviyo's reporting API, and how its rows become the flow and
// campaign tables. No network or secrets here, so the browser can import the
// types and the tests can run everything.
//
// PRIVACY: only totals leave Klaviyo. Nothing here reads or returns a profile.

export const TIMEFRAMES = [
  { key: "last_7_days", label: "Last 7 days" },
  { key: "last_30_days", label: "Last 30 days" },
  { key: "last_90_days", label: "Last 90 days" },
  { key: "last_12_months", label: "Last 12 months" },
] as const;

export type TimeframeKey = (typeof TIMEFRAMES)[number]["key"];

export const DEFAULT_TIMEFRAME: TimeframeKey = "last_30_days";

/** The period from the request's `timeframe` parameter, or the default. */
export function parseTimeframe(value: string | null | undefined): TimeframeKey {
  return TIMEFRAMES.find((t) => t.key === value)?.key ?? DEFAULT_TIMEFRAME;
}

/** Counts asked of Klaviyo. Rates are worked out here so totals add up. */
export const STATISTICS = [
  "recipients",
  "delivered",
  "opens_unique",
  "clicks_unique",
  "unsubscribes",
  "bounced",
  "conversion_uniques",
] as const;

export type ReportKind = "flow" | "campaign";

const GROUP_BY: Record<ReportKind, string[]> = {
  flow: ["flow_id", "flow_name", "flow_message_id", "flow_message_name", "send_channel"],
  campaign: ["campaign_id", "campaign_message_id", "campaign_message_name", "send_channel"],
};

/** Body of POST /flow-values-reports or /campaign-values-reports. */
export function reportBody(kind: ReportKind, timeframe: TimeframeKey, conversionMetricId: string) {
  return {
    data: {
      type: `${kind}-values-report`,
      attributes: {
        statistics: [...STATISTICS],
        timeframe: { key: timeframe },
        conversion_metric_id: conversionMetricId,
        group_by: GROUP_BY[kind],
        filter: 'equals(send_channel,"email")',
      },
    },
  };
}

export interface ReportRow {
  groupings?: Record<string, string | null | undefined>;
  statistics?: Record<string, number | null | undefined>;
}

export interface EmailStats {
  recipients: number;
  delivered: number;
  opens: number;
  clicks: number;
  unsubscribes: number;
  bounced: number;
  /** People who did the conversion action (booked a session) after the email. */
  conversions: number;
  /** Share of delivered emails, 0 to 1; null when nothing was delivered. */
  openRate: number | null;
  clickRate: number | null;
  unsubscribeRate: number | null;
  conversionRate: number | null;
  /** Share of emails sent, 0 to 1; null when nothing was sent. */
  bounceRate: number | null;
}

const count = (row: ReportRow, key: string): number => {
  const value = row.statistics?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
};

const rate = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

/** Adds report rows up into one set of figures. */
export function sumStats(rows: ReportRow[]): EmailStats {
  const total = (key: string) => rows.reduce((sum, row) => sum + count(row, key), 0);
  const recipients = total("recipients");
  const delivered = total("delivered");
  const opens = total("opens_unique");
  const clicks = total("clicks_unique");
  const unsubscribes = total("unsubscribes");
  const bounced = total("bounced");
  const conversions = total("conversion_uniques");
  return {
    recipients,
    delivered,
    opens,
    clicks,
    unsubscribes,
    bounced,
    conversions,
    openRate: rate(opens, delivered),
    clickRate: rate(clicks, delivered),
    unsubscribeRate: rate(unsubscribes, delivered),
    conversionRate: rate(conversions, delivered),
    bounceRate: rate(bounced, recipients),
  };
}

export interface KlaviyoFlow {
  id: string;
  name: string;
  /** "live", "draft" or "manual", as Klaviyo reports it. */
  status: string;
  archived: boolean;
}

export interface FlowEmailRow {
  id: string;
  name: string;
  stats: EmailStats;
}

export interface FlowRow {
  id: string;
  name: string;
  /** "unknown" for a flow Klaviyo reports on but no longer lists. */
  status: string;
  stats: EmailStats;
  emails: FlowEmailRow[];
}

const STATUS_ORDER: Record<string, number> = { live: 0, manual: 1, draft: 2 };

function groupBy(rows: ReportRow[], key: string): Map<string, ReportRow[]> {
  const groups = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const id = row.groupings?.[key];
    if (!id) continue;
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

/**
 * One row per flow, with its emails. Every flow Klaviyo lists is included,
 * so drafts show with zeros. Flows that sent come first, most sent on top.
 */
export function buildFlowRows(flows: KlaviyoFlow[], report: ReportRow[], flowsListed = true): FlowRow[] {
  const byFlow = groupBy(report, "flow_id");
  const rows: FlowRow[] = [];

  const emailsOf = (flowReport: ReportRow[]): FlowEmailRow[] =>
    [...groupBy(flowReport, "flow_message_id")]
      .map(([id, messageRows]) => ({
        id,
        name: messageRows[0].groupings?.flow_message_name || "Untitled email",
        stats: sumStats(messageRows),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

  for (const flow of flows) {
    const flowReport = byFlow.get(flow.id) ?? [];
    byFlow.delete(flow.id);
    if (flow.archived && flowReport.length === 0) continue;
    rows.push({
      id: flow.id,
      name: flow.name,
      status: flow.status,
      stats: sumStats(flowReport),
      emails: emailsOf(flowReport),
    });
  }
  // Sent in the period but no longer listed (deleted since).
  for (const [id, flowReport] of byFlow) {
    rows.push({
      id,
      name: flowReport[0].groupings?.flow_name || "Deleted flow",
      // Without Klaviyo's list of flows, a flow that sent is taken as live.
      status: flowsListed ? "unknown" : "live",
      stats: sumStats(flowReport),
      emails: emailsOf(flowReport),
    });
  }

  return rows.sort(
    (a, b) =>
      b.stats.recipients - a.stats.recipients ||
      (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
      a.name.localeCompare(b.name)
  );
}

export interface KlaviyoCampaign {
  id: string;
  name: string;
  /** When it was sent (ISO), or null. */
  sentAt: string | null;
}

export interface CampaignRow {
  id: string;
  name: string;
  sentAt: string | null;
  stats: EmailStats;
}

/** One row per campaign that sent in the period, newest first. */
export function buildCampaignRows(campaigns: KlaviyoCampaign[], report: ReportRow[]): CampaignRow[] {
  const known = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  return [...groupBy(report, "campaign_id")]
    .map(([id, rows]) => ({
      id,
      name: known.get(id)?.name || rows[0].groupings?.campaign_message_name || "Untitled campaign",
      sentAt: known.get(id)?.sentAt ?? null,
      stats: sumStats(rows),
    }))
    .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? "") || a.name.localeCompare(b.name));
}

/** What the admin-klaviyo function returns. */
export interface KlaviyoPerformanceResponse {
  generatedAt: string;
  timeframe: TimeframeKey;
  /** Name of the Klaviyo metric counted as "booked after". */
  conversionMetric: string;
  /** Parts Klaviyo refused; the tables are still shown without them. */
  warnings: string[];
  flows: { totals: EmailStats; rows: FlowRow[] };
  campaigns: { totals: EmailStats; rows: CampaignRow[] };
}

/** "34%", "0.4%" or a hyphen when there is nothing to divide by. */
export function formatRate(value: number | null): string {
  if (value === null) return "-";
  const percent = value * 100;
  if (percent === 0) return "0%";
  return percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`;
}

/**
 * What to tell the admin when Klaviyo refuses a request: which request, and
 * Klaviyo's own reason when it gave one (it describes the request, never a person).
 */
export function klaviyoErrorMessage(status: number, step = "the request", detail = ""): string {
  if (status === 429) return "Klaviyo only allows a couple of report requests a minute. Wait a minute and try again.";
  if (status === 401 || status === 403) {
    return "The hub's Klaviyo key is not allowed to read reports. Set KLAVIYO_READ_KEY to a read-only key with access to flows, campaigns and metrics.";
  }
  if (status === 400) {
    return `Klaviyo did not accept ${step} (400).${detail ? ` Its reason: ${detail}` : ""}`;
  }
  return `Klaviyo answered with an error on ${step} (${status}). Try again in a few minutes.`;
}
