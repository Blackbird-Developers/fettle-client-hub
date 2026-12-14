import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { WelcomeHeader } from "@/components/dashboard/WelcomeHeader";
import { QuickStats } from "@/components/dashboard/QuickStats";
import { UpcomingSessions } from "@/components/dashboard/UpcomingSessions";
import { RecentActivity } from "@/components/dashboard/RecentActivity";
import { PackagesPromo } from "@/components/dashboard/PackagesPromo";
import { ProgressDashboard } from "@/components/dashboard/ProgressDashboard";
import { PackageSessionsCounter } from "@/components/dashboard/PackageSessionsCounter";
import { AddBundleCodeCard } from "@/components/dashboard/AddBundleCodeCard";
import { AchievementBadges } from "@/components/dashboard/AchievementBadges";
import { MyTherapist } from "@/components/dashboard/MyTherapist";
import { BookAgainPrompt } from "@/components/dashboard/BookAgainPrompt";
import { UnpaidSessionsBanner } from "@/components/dashboard/UnpaidSessionsBanner";
import { InsurancePrompt } from "@/components/dashboard/InsurancePrompt";
import { FirstStepCard } from "@/components/dashboard/FirstStepCard";
import { useFirstVisit } from "@/hooks/useFirstVisit";

export default function Dashboard() {
  // A client who hasn't booked with a therapist yet gets one clear first step
  // (FirstStepCard) instead of an empty session list, and the cards about
  // paying (bundle code, loyalty rewards, bundle deals) wait until after their
  // first booking. The insurance question stays. While appointments load, the
  // paying cards stay hidden so they don't flash up and vanish.
  const firstVisit = useFirstVisit();

  return (
    <DashboardLayout>
      <UnpaidSessionsBanner />
      <WelcomeHeader />
      <div className="mt-4 sm:mt-6">
        <QuickStats />
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 lg:gap-6 mt-4 sm:mt-6 min-w-0 max-w-full">
        <div className="md:col-span-2 xl:col-span-2 space-y-4 lg:space-y-6 min-w-0 w-full">
          {firstVisit === true ? (
            <FirstStepCard />
          ) : (
            <>
              <BookAgainPrompt />
              <UpcomingSessions />
            </>
          )}
          <ProgressDashboard />
        </div>
        <div className="md:col-span-2 xl:col-span-1 space-y-4 lg:space-y-6 min-w-0 w-full">
          <MyTherapist />
          <PackageSessionsCounter />
          <InsurancePrompt />
          {firstVisit === false && (
            <>
              <AddBundleCodeCard />
              <AchievementBadges />
            </>
          )}
          {/* Always mounted: a /packages link opens the bundle list from here, first visit or not. */}
          <PackagesPromo showCard={firstVisit === false} />
          <RecentActivity />
        </div>
      </div>
    </DashboardLayout>
  );
}
