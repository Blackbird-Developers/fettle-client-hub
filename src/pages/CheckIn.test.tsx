// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CheckIn from "./CheckIn";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));

const t = "D".repeat(32);

function BookPage() {
  const location = useLocation();
  return <p>Booking page {location.search}</p>;
}

function renderAt(query: string) {
  render(
    <MemoryRouter initialEntries={[`/check-in${query}`]}>
      <Routes>
        <Route path="/check-in" element={<CheckIn />} />
        <Route path="/book" element={<BookPage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => invoke.mockReset());

describe("Check-in page", () => {
  it("records book, then opens booking with the same therapist", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    renderAt(`?t=${t}&c=book&therapist=111&service=couples`);
    expect(await screen.findByText("Booking page ?therapist=111&service=couples")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("checkin-response", { body: { t, c: "book" } });
  });

  it("opens booking even when recording fails", async () => {
    // supabase-js reports a failed call in `error` rather than throwing.
    invoke.mockResolvedValue({ data: null, error: new Error("offline") });
    renderAt(`?t=${t}&c=times&service=individual`);
    expect(await screen.findByText("Booking page ?service=individual")).toBeInTheDocument();
  });

  it("opens booking without recording when the link is incomplete", async () => {
    renderAt("?c=times");
    expect(await screen.findByText("Booking page")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("records nothing for stop until a reason is picked, then thanks them", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    renderAt(`?t=${t}&c=stop&service=individual`);
    expect(screen.getByText("Stopping for now")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "The timing doesn't suit right now" }));
    expect(invoke).toHaveBeenCalledWith("checkin-response", { body: { t, c: "stop", reason: "timing" } });
    expect(await screen.findByText("Thanks for letting us know")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Book a session" })).toHaveAttribute("href", "/book?service=individual");
  });

  it("shows an error and keeps the reasons when saving fails", async () => {
    invoke.mockResolvedValue({ data: null, error: new Error("500") });
    renderAt(`?t=${t}&c=stop`);
    await userEvent.click(screen.getByRole("button", { name: "The cost" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't save that");
    expect(screen.getByRole("button", { name: "The cost" })).toBeEnabled();
  });

  it("says when the stop link is incomplete", () => {
    renderAt("?c=stop");
    expect(screen.getByText(/This link isn't complete/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
