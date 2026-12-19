import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { ActivityLog } from "@/components/admin/ActivityLog";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { AdminInvite } from "@/components/admin/AdminInvite";
import { TherapistAccess } from "@/components/admin/TherapistAccess";
import { AdminNotificationsBell } from "@/components/admin/AdminNotificationsBell";
import { AdminSubsectionTabs } from "@/components/admin/AdminSubsectionTabs";
import { AssessmentPipeline } from "@/components/admin/AssessmentPipeline";
import { Availability } from "@/components/admin/Availability";
import { ChurnSection } from "@/components/admin/analytics/ChurnSection";
import { Bundles } from "@/components/admin/Bundles";
import { Feedback } from "@/components/admin/Feedback";
import { FollowUpsReport } from "@/components/admin/FollowUpsReport";
import { HotLeads } from "@/components/admin/HotLeads";
import { ChatAlerts } from "@/components/admin/inbox/ChatAlerts";
import { Inbox } from "@/components/admin/inbox/Inbox";
import { HubEmails } from "@/components/admin/HubEmails";
import { EmailDeliveryCheck } from "@/components/admin/EmailDeliveryCheck";
import { LiveSessionAlerts } from "@/components/admin/LiveSessionAlerts";
import { LiveSessions } from "@/components/admin/LiveSessions";
import { KlaviyoPerformance } from "@/components/admin/KlaviyoPerformance";
import { NoAnswer } from "@/components/admin/NoAnswer";
import { NotificationsPage } from "@/components/admin/NotificationsPage";
import { PortalAdoption } from "@/components/admin/PortalAdoption";
import { PsychiatryFollowUps } from "@/components/admin/PsychiatryFollowUps";
import { SalesTasks } from "@/components/admin/SalesTasks";
import { SessionProgression } from "@/components/admin/SessionProgression";
import { TherapistPay } from "@/components/admin/TherapistPay";
import { ReviewsSection } from "@/components/admin/ReviewsSection";
import { TherapistStats } from "@/components/admin/TherapistStats";
import { NotBookedBack } from "@/components/admin/NotBookedBack";
import { MemberInsurance } from "@/components/admin/MemberInsurance";
import { Receipts } from "@/components/admin/Receipts";
import { Reconciliation } from "@/components/admin/Reconciliation";
import { Revenue } from "@/components/admin/Revenue";
import { Changes } from "@/components/admin/Changes";
import { useIsAdmin, usePreloadAdminData } from "@/hooks/useAdmin";
import { useContactSync } from "@/hooks/useContactSync";
import {
  type AdminSectionId,
  parseProgressionRange,
  resolveAdminRoute,
} from "@/lib/adminNavigation";
import { Navigate, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";

// `subsectionId` is set for sections with children (resolveAdminRoute has
// already checked it's valid). Keyed by it, so each child page starts fresh.
const SECTION_CONTENT: Record<AdminSectionId, (props: { subsectionId?: string }) => JSX.Element> = {
  overview: AdminDashboard,
  live: LiveSessions,
  churn: ({ subsectionId }) => (
    <ChurnSection page={subsectionId === "cohorts" || subsectionId === "ltv" ? subsectionId : "overview"} />
  ),
  therapists: TherapistStats,
  "not-booked": NotBookedBack,
  insurance: MemberInsurance,
  receipts: Receipts,
  reconciliation: Reconciliation,
  revenue: Revenue,
  changes: Changes,
  inbox: Inbox,
  availability: Availability,
  "therapist-pay": TherapistPay,
  "sales-tasks": SalesTasks,
  leads: HotLeads,
  "no-answer": NoAnswer,
  adoption: PortalAdoption,
  bundles: Bundles,
  email: ({ subsectionId }) =>
    subsectionId === "hub" ? (
      <HubEmails />
    ) : subsectionId === "delivery" ? (
      <EmailDeliveryCheck />
    ) : (
      <KlaviyoPerformance page={subsectionId === "campaigns" ? "campaigns" : "flows"} />
    ),
  psychiatry: PsychiatryFollowUps,
  assessments: AssessmentPipeline,
  progression: ({ subsectionId }) => (
    <SessionProgression fromSession={parseProgressionRange(subsectionId)!} />
  ),
  followups: FollowUpsReport,
  feedback: Feedback,
  reviews: ReviewsSection,
  activity: ActivityLog,
  team: AdminInvite,
  "therapist-access": TherapistAccess,
  notifications: NotificationsPage,
};

export default function Admin() {
  const { section: sectionId, subsection: subsectionId } = useParams();
  const { data: isAdmin, isLoading } = useIsAdmin();
  usePreloadAdminData(isAdmin === true);
  useContactSync();

  // Full-screen loader (no layout) so the sidebar never renders before we
  // know whether to show the admin or customer menu.
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  const route = resolveAdminRoute(sectionId, subsectionId);
  if ("redirect" in route) {
    return <Navigate to={route.redirect} replace />;
  }
  const { section, subsection } = route;
  const Content = SECTION_CONTENT[section.id];

  return (
    <DashboardLayout>
      {/* Live chat alerts on every admin page, not just the Inbox. */}
      <ChatAlerts onInbox={section.id === "inbox"} />
      {/* Likewise when a session ends with nothing booked next. */}
      <LiveSessionAlerts onLivePage={section.id === "live"} />
      <div className="space-y-6 w-full">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-heading font-bold">
              {section.name}
              {subsection && (
                <span className="text-muted-foreground font-normal"> · {subsection.name}</span>
              )}
            </h1>
            <p className="text-muted-foreground text-sm">
              {subsection?.description ?? section.description}
            </p>
          </div>
          <AdminNotificationsBell />
        </div>
        <AdminSubsectionTabs section={section} />
        <Content key={subsection?.id} subsectionId={subsection?.id} />
      </div>
    </DashboardLayout>
  );
}
