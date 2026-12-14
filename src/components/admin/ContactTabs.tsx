import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type ContactTab, CONTACT_TABS } from "@/lib/contactOutcomes";

/** Tabs by contact status (Not contacted, No answer, Continue later, …) above an admin table. */
export function ContactTabs({
  tab,
  counts,
  onChange,
  moved = 0,
}: {
  tab: ContactTab;
  counts: Record<ContactTab, number>;
  /** Also called with the current tab when it's clicked again, to tidy the list. */
  onChange: (tab: ContactTab) => void;
  /** Rows still shown although their status changed (see useContactTab). */
  moved?: number;
}) {
  // "Contacted, no outcome" only matters when someone used the old contacted toggle.
  const tabs = CONTACT_TABS.filter(
    (t) => t.id !== "contacted" || counts.contacted > 0 || tab === "contacted",
  );
  return (
    <div className="space-y-1">
      <ToggleGroup
        type="single"
        value={tab}
        // Clicking the selected tab gives "": treat it as that tab again.
        onValueChange={(next) => onChange((next || tab) as ContactTab)}
        className="flex-wrap justify-start"
        aria-label="Contact status"
      >
        {tabs.map((t) => (
          <ToggleGroupItem key={t.id} value={t.id} variant="outline" size="sm">
            {t.label} ({counts[t.id]})
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {moved > 0 && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {moved === 1
            ? "1 person you've updated stays"
            : `${moved} people you've updated stay`}{" "}
          in this list until you switch tabs or click this one again.
        </p>
      )}
    </div>
  );
}
