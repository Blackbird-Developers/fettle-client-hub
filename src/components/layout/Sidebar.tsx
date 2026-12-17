import { useState } from "react";
import {
  Calendar,
  Home,
  FileText,
  User,
  LogOut,
  LogIn,
  Plus,
  Menu,
  HelpCircle,
  Gift,
  ChevronDown,
  MessageSquare,
  type LucideIcon,
} from "lucide-react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import {
  useFollowUpsDueCount,
  useLiveToContactCount,
  useIsAdmin,
  useNewFeedbackCount,
  useNoAnswerDueCount,
} from "@/hooks/useAdmin";
import { useNewTherapistReviewCount } from "@/hooks/useAdminTherapistReviews";
import {
  ADMIN_NAV_GROUPS,
  ADMIN_NAV_TOP,
  adminNavGroupForPath,
  adminSectionsByIds,
  isAdminSectionActive,
  type AdminNavGroup,
  type AdminNavGroupId,
  type AdminSectionId,
} from "@/lib/adminNavigation";
import { useSalesTasksDueCount } from "@/hooks/useSalesTasks";
import { useChatUnreadCount } from "@/hooks/useChatInbox";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

interface NavItem {
  name: string;
  href: string;
  icon: LucideIcon;
}

const authenticatedNavigation: NavItem[] = [
  { name: "Dashboard", href: "/dashboard", icon: Home },
  { name: "My Sessions", href: "/sessions", icon: Calendar },
  { name: "Invoices", href: "/invoices", icon: FileText },
  { name: "Profile", href: "/profile", icon: User },
  { name: "Refer & Earn", href: "/referrals", icon: Gift },
  { name: "Help Center", href: "/help", icon: HelpCircle },
  { name: "Feedback", href: "/feedback", icon: MessageSquare },
];

const publicNavigation: NavItem[] = [
  { name: "Help Center", href: "/help", icon: HelpCircle },
];

const navItemClass =
  "flex items-center gap-2.5 2xl:gap-3 px-3 2xl:px-4 py-2.5 2xl:py-3 rounded-lg text-sm font-medium transition-all duration-200";
const activeNavItemClass = "bg-primary text-primary-foreground shadow-soft";
const inactiveNavItemClass =
  "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";

function NavBadge({ count, active }: { count: number; active?: boolean }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide leading-none",
        active ? "bg-primary-foreground/20 text-primary-foreground" : "bg-accent text-accent-foreground"
      )}
    >
      {count}
    </span>
  );
}

type AdminBadges = Partial<Record<AdminSectionId, number>>;

// Which admin groups are open is remembered on this device.
const OPEN_GROUPS_KEY = "fettle:admin-nav-open";

function readOpenGroups(): AdminNavGroupId[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(OPEN_GROUPS_KEY) ?? "[]");
    return Array.isArray(stored)
      ? ADMIN_NAV_GROUPS.map((group) => group.id).filter((id) => stored.includes(id))
      : [];
  } catch {
    return [];
  }
}

function writeOpenGroups(ids: AdminNavGroupId[]) {
  try {
    localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify(ids));
  } catch {
    // Private browsing: the groups just start folded next time.
  }
}

// A folding group of admin pages. Folded, it shows the total of its pages'
// counts; the group holding the current page stays open.
function AdminGroup({
  group,
  badges,
  open,
  holdsCurrentPage,
  onOpenChange,
  onNavigate,
}: {
  group: AdminNavGroup;
  badges: AdminBadges;
  open: boolean;
  holdsCurrentPage: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate?: () => void;
}) {
  const { pathname } = useLocation();
  const sections = adminSectionsByIds(group.sectionIds);
  const total = sections.reduce((sum, section) => sum + (badges[section.id] ?? 0), 0);

  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger
        className={cn(
          navItemClass,
          "w-full text-left",
          holdsCurrentPage ? "text-primary bg-primary/5" : inactiveNavItemClass
        )}
      >
        <group.icon className="h-4 w-4 2xl:h-5 2xl:w-5" />
        <span className="flex-1">{group.name}</span>
        {!open && total > 0 ? <NavBadge count={total} /> : null}
        <ChevronDown
          className={cn("h-4 w-4 transition-transform duration-200", open && "rotate-180")}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1 ml-5 2xl:ml-6 space-y-1 border-l border-sidebar-border pl-2">
        {sections.map((section) => {
          const isActive = isAdminSectionActive(section, pathname);
          const badge = badges[section.id];
          return (
            <NavLink
              key={section.id}
              to={section.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-200",
                isActive ? activeNavItemClass : inactiveNavItemClass
              )}
            >
              <span className="flex-1">{section.name}</span>
              {badge ? <NavBadge count={badge} active={isActive} /> : null}
            </NavLink>
          );
        })}
      </CollapsibleContent>
    </Collapsible>
  );
}

// Admins only get the admin area: no customer pages or booking. A few pages
// sit at the top; the rest fold into groups (see ADMIN_NAV_GROUPS).
function AdminNav({ badges, onNavigate }: { badges: AdminBadges; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const currentGroup = adminNavGroupForPath(pathname);
  const [openGroups, setOpenGroups] = useState<AdminNavGroupId[]>(readOpenGroups);

  const setGroupOpen = (id: AdminNavGroupId, open: boolean) => {
    if (!open && id === currentGroup) return;
    const next = open
      ? ADMIN_NAV_GROUPS.map((group) => group.id).filter((g) => g === id || openGroups.includes(g))
      : openGroups.filter((g) => g !== id);
    setOpenGroups(next);
    writeOpenGroups(next);
  };

  return (
    <>
      {adminSectionsByIds(ADMIN_NAV_TOP).map((section) => {
        const isActive = isAdminSectionActive(section, pathname);
        const badge = badges[section.id];
        return (
          <NavLink
            key={section.id}
            to={section.href}
            end={section.id === "overview"}
            onClick={onNavigate}
            className={cn(navItemClass, isActive ? activeNavItemClass : inactiveNavItemClass)}
          >
            <section.icon className="h-4 w-4 2xl:h-5 2xl:w-5" />
            <span className="flex-1">{section.name}</span>
            {badge ? <NavBadge count={badge} active={isActive} /> : null}
          </NavLink>
        );
      })}
      <div className="!my-3 border-t border-sidebar-border" aria-hidden="true" />
      {ADMIN_NAV_GROUPS.map((group) => (
        <AdminGroup
          key={group.id}
          group={group}
          badges={badges}
          open={group.id === currentGroup || openGroups.includes(group.id)}
          holdsCurrentPage={group.id === currentGroup}
          onOpenChange={(open) => setGroupOpen(group.id, open)}
          onNavigate={onNavigate}
        />
      ))}
    </>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, user, signOut } = useAuth();
  const { data: isAdmin } = useIsAdmin();
  const adminMode = !!user && isAdmin === true;
  const followUpsDue = useFollowUpsDueCount();
  const noAnswerDue = useNoAnswerDueCount();
  const newFeedback = useNewFeedbackCount();
  const newReviews = useNewTherapistReviewCount();
  const salesTasksDue = useSalesTasksDueCount();
  const unreadChats = useChatUnreadCount();
  const liveToContact = useLiveToContactCount();

  const handleSignOut = async () => {
    await signOut();
    navigate("/login");
  };

  const displayName = profile?.first_name
    ? `${profile.first_name} ${profile.last_name || ""}`.trim()
    : profile?.email || "User";

  // Clients to contact after a session that ended in the last day; live chats
  // with an unread visitor message; Sales tasks, Follow-ups and
  // No answer attempts due today or earlier; unread feedback and
  // therapist reviews.
  const adminBadges: AdminBadges = {
    live: liveToContact,
    inbox: unreadChats,
    "sales-tasks": salesTasksDue,
    followups: followUpsDue,
    "no-answer": noAnswerDue,
    feedback: newFeedback,
    reviews: newReviews,
  };

  const navigation = user ? authenticatedNavigation : publicNavigation;

  // Therapy is booked in the /book wizard; assessments are still in the
  // "Book New Session" menu on My Sessions.
  const bookSessionHref = user
    ? "/book"
    : `/login?returnTo=${encodeURIComponent("/book")}`;

  const currentReturnTo = encodeURIComponent(
    location.pathname + location.search
  );

  return (
    <div className="flex flex-col h-full">
      {/* Logo */}
      <div className="flex h-14 2xl:h-16 items-center px-4 2xl:px-6 border-b border-sidebar-border flex-shrink-0">
        <span className="font-heading text-xl 2xl:text-2xl font-bold text-primary">
          fettle
        </span>
        <span className="ml-1 text-xs text-muted-foreground">.ie</span>
      </div>

      {/* Navigation - scrollable */}
      <nav className="flex-1 px-3 2xl:px-4 py-4 2xl:py-6 space-y-1.5 2xl:space-y-2 overflow-y-auto">
        {adminMode ? (
          <AdminNav badges={adminBadges} onNavigate={onNavigate} />
        ) : (
          navigation.map((item) => {
            const isActive =
              item.href === "/help"
                ? location.pathname.startsWith("/help")
                : location.pathname === item.href;
            return (
              <NavLink
                key={item.name}
                to={item.href}
                // The Feedback page records which page the client was on.
                state={item.href === "/feedback" ? { from: location.pathname } : undefined}
                onClick={onNavigate}
                className={cn(navItemClass, isActive ? activeNavItemClass : inactiveNavItemClass)}
              >
                <item.icon className="h-4 w-4 2xl:h-5 2xl:w-5" />
                <span className="flex-1">{item.name}</span>
              </NavLink>
            );
          })
        )}
      </nav>

      {/* Sticky bottom section */}
      <div className="flex-shrink-0 bg-sidebar">
        {/* Book Session CTA (customers and visitors only) */}
        {!adminMode && (
          <div className="px-3 2xl:px-4 pb-3 2xl:pb-4">
            <Button
              className="w-full gap-2 shadow-soft text-sm"
              size="default"
              asChild
              onClick={onNavigate}
            >
              <NavLink to={bookSessionHref}>
                <Plus className="h-4 w-4" />
                Book Session
              </NavLink>
            </Button>
          </div>
        )}

        {/* User section OR Log in button */}
        <div className="border-t border-sidebar-border p-3 2xl:p-4">
          {user ? (
            <div className="flex items-center gap-2 2xl:gap-3">
              <div className="h-8 w-8 2xl:h-10 2xl:w-10 rounded-full bg-primary/10 flex items-center justify-center">
                <User className="h-4 w-4 2xl:h-5 2xl:w-5 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs 2xl:text-sm font-medium text-sidebar-foreground truncate">
                  {displayName}
                </p>
                <p className="text-[10px] 2xl:text-xs text-muted-foreground truncate">
                  {profile?.email}
                </p>
              </div>
              <button
                onClick={handleSignOut}
                className="p-1.5 2xl:p-2 rounded-lg hover:bg-sidebar-accent text-muted-foreground hover:text-sidebar-accent-foreground transition-colors"
                title="Sign out"
              >
                <LogOut className="h-3.5 w-3.5 2xl:h-4 2xl:w-4" />
              </button>
            </div>
          ) : (
            <Button
              variant="default"
              className="w-full gap-2 shadow-soft"
              asChild
              onClick={onNavigate}
            >
              <NavLink to={`/login?returnTo=${currentReturnTo}`}>
                <LogIn className="h-4 w-4" />
                Log in
              </NavLink>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function MobileHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="xl:hidden flex items-center justify-between h-14 sm:h-16 px-3 sm:px-4 border-b border-border bg-sidebar">
      <div className="flex items-center">
        <span className="font-heading text-lg sm:text-xl font-bold text-primary">
          fettle
        </span>
        <span className="ml-1 text-xs text-muted-foreground">.ie</span>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="xl:hidden h-9 w-9 sm:h-10 sm:w-10"
          >
            <Menu className="h-5 w-5 sm:h-6 sm:w-6" />
            <span className="sr-only">Toggle menu</span>
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-[280px] sm:w-72 p-0 bg-sidebar">
          <div className="flex h-full flex-col">
            <SidebarContent onNavigate={() => setOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </header>
  );
}

export function Sidebar() {
  return (
    <aside className="flex h-full w-56 2xl:w-64 flex-col bg-sidebar">
      <SidebarContent />
    </aside>
  );
}
