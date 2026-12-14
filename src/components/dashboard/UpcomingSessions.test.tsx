// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { AcuityAppointment } from "@/hooks/useAcuity";
import { CompactSessionCard } from "./UpcomingSessions";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

// A fixed local time, so the test doesn't depend on the machine's time zone.
const local = new Date(2026, 11, 13, 14, 0);
const pad = (n: number) => String(n).padStart(2, "0");
const offset = -local.getTimezoneOffset();
const iso = `2026-12-13T14:00:00${offset >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;

const appointment = {
  id: 1,
  datetime: iso,
  endTime: "",
  duration: "50",
  type: "Individual Therapy Session",
  calendar: "Sam Example",
  calendarID: 7,
  firstName: "Alex",
  lastName: "Example",
  email: "alex@example.test",
  phone: "",
  canceled: false,
  canClientCancel: true,
  canClientReschedule: true,
  location: "",
} as AcuityAppointment;

describe("CompactSessionCard", () => {
  it("shows the date and time the Irish way", () => {
    render(
      <MemoryRouter>
        <CompactSessionCard appointment={appointment} />
      </MemoryRouter>,
    );

    expect(screen.getByText("13 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("2:00pm")).toBeInTheDocument();
    expect(screen.queryByText(/Dec 13, 2026|PM/)).not.toBeInTheDocument();
  });
});
