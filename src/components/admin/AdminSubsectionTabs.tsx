import { NavLink } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { AdminSection } from "@/lib/adminNavigation";

// Tabs for a section's pages, e.g. Churn rate, Cohorts and Lifetime value.
// The sidebar shows the section as one link, so these move between its pages.
export function AdminSubsectionTabs({ section }: { section: AdminSection }) {
  if (!section.children) return null;
  return (
    <nav
      aria-label={`${section.name} pages`}
      className="flex gap-1 overflow-x-auto border-b border-border"
    >
      {section.children.map((child) => (
        <NavLink
          key={child.id}
          to={child.href}
          end
          className={({ isActive }) =>
            cn(
              "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              isActive
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )
          }
        >
          {child.name}
        </NavLink>
      ))}
    </nav>
  );
}
