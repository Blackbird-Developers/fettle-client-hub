import type { ReactNode } from "react";

interface LastUsedFrameProps {
  /** Show the frame and badge; otherwise the children render as they are. */
  active: boolean;
  /** Id for the badge, so the framed button can point to it with aria-describedby. */
  badgeId: string;
  children: ReactNode;
}

/**
 * Marks the sign-in button this browser used last: a light frame around the
 * button and a "Last used" pill on its top edge. The frame sits outside the
 * button (negative margin), so the button keeps its width and lines up with
 * the others.
 */
export function LastUsedFrame({ active, badgeId, children }: LastUsedFrameProps) {
  if (!active) return <>{children}</>;
  return (
    <div className="relative -m-1.5 rounded-lg border border-border p-1.5" data-testid="last-used-frame">
      {children}
      <span
        id={badgeId}
        className="pointer-events-none absolute -top-2.5 right-4 rounded-full border border-green-600/40 bg-card px-2 py-px text-[10px] font-semibold uppercase leading-4 tracking-wider text-green-700"
      >
        Last used
      </span>
    </div>
  );
}
