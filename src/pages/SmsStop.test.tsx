// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SmsStop from "./SmsStop";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));

const TOKEN = "AbCdEfGhIjKlMn_-";

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/stop/:token" element={<SmsStop />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => invoke.mockReset());

describe("SmsStop page", () => {
  it("does nothing until the button is pressed, then confirms", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    renderAt(`/stop/${TOKEN}`);

    expect(invoke).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Stop these texts" }));
    expect(invoke).toHaveBeenCalledWith("sms-optout", { body: { token: TOKEN } });
    expect(await screen.findByText("You won't get these texts again")).toBeInTheDocument();
  });

  it("shows an error and keeps the button when saving fails", async () => {
    invoke.mockResolvedValue({ data: null, error: new Error("400") });
    renderAt(`/stop/${TOKEN}`);

    await userEvent.click(screen.getByRole("button", { name: "Stop these texts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't save that");
    expect(screen.getByRole("button", { name: "Stop these texts" })).toBeEnabled();
  });

  it("explains a broken link and offers no button", () => {
    renderAt("/stop/short");
    expect(screen.getByText(/isn't complete/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
