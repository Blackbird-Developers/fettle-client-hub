// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatConversation, ChatMessage } from "@/lib/chat";
import { Inbox } from "./Inbox";

const state = vi.hoisted(() => ({
  conversations: [] as ChatConversation[],
  messages: [] as ChatMessage[],
  update: vi.fn(),
  suggestEnabled: false,
  suggest: vi.fn(),
}));

vi.mock("@/hooks/useChatInbox", () => ({
  chatMessagesQueryKey: (id: string | undefined) => ["chat-messages", id],
  desktopAlertsState: () => "unsupported",
  testDesktopAlert: vi.fn(),
  useChatConversations: () => ({ data: state.conversations, error: null, isLoading: false, refetch: vi.fn() }),
  useChatMessages: () => ({ data: state.messages, error: null, isLoading: false }),
  useConversationChannel: () => ({ visitorTyping: false, sendTyping: vi.fn(), pingVisitor: vi.fn() }),
  useSendChatMessage: () => ({ mutate: vi.fn() }),
  useUpdateChatConversation: () => ({ mutate: state.update }),
}));
vi.mock("@/hooks/useAdmin", () => ({ useAdminList: () => ({ data: [] }) }));
vi.mock("@/hooks/useChatSuggest", () => ({
  useChatSuggestEnabled: () => state.suggestEnabled,
  useSuggestReply: () => ({ mutate: state.suggest, isPending: false }),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me", email: "me@fettle.ie" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

function conversation(id: string, overrides: Partial<ChatConversation> = {}): ChatConversation {
  return {
    id,
    created_at: "2026-11-29T10:00:00.000Z",
    updated_at: "2026-11-29T10:00:00.000Z",
    status: "open",
    realtime_topic: `chat-${id}`,
    visitor_name: null,
    visitor_email: null,
    visitor_phone: null,
    visitor_type: null,
    visitor_has_account: false,
    started_offline: false,
    page_url: "https://fettle.ie/pricing/",
    page_title: "Pricing",
    referrer: null,
    user_agent: null,
    assigned_to: null,
    assigned_to_email: null,
    last_message_at: "2026-11-29T10:05:00.000Z",
    last_message_preview: "Hello",
    last_message_sender: "visitor",
    admin_unread_count: 0,
    visitor_last_read_at: null,
    visitor_notified_at: null,
    closed_at: null,
    closed_by_email: null,
    ...overrides,
  };
}

function message(sender: ChatMessage["sender"], minute: number): ChatMessage {
  return {
    id: `m${minute}`,
    conversation_id: "c1",
    created_at: `2026-11-29T10:${String(minute).padStart(2, "0")}:00.000Z`,
    sender,
    sender_user_id: null,
    sender_name: sender === "admin" ? "Alex" : null,
    body: `${sender} message ${minute}`,
    client_id: null,
  };
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderInbox(path: string) {
  const queryClient = new QueryClient();
  // What the open conversation has loaded; marking it unread counts from this.
  queryClient.setQueryData(["chat-messages", "c1"], state.messages);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Inbox />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { user };
}

beforeEach(() => {
  state.conversations = [];
  state.messages = [];
  state.update.mockReset();
  state.suggestEnabled = false;
  state.suggest.mockReset();
});

describe("Inbox read and unread", () => {
  it("marks the open conversation unread with the visitor's unanswered messages, and closes it", async () => {
    state.conversations = [conversation("c1", { visitor_name: "Lorelei" })];
    state.messages = [message("visitor", 1), message("admin", 2), message("visitor", 3), message("system", 4), message("visitor", 5)];
    const { user } = renderInbox("/admin/inbox?c=c1");
    expect(screen.getByTestId("search")).toHaveTextContent("?c=c1");

    await user.click(screen.getByRole("button", { name: "Mark as unread" }));

    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update).toHaveBeenCalledWith({ id: "c1", changes: { admin_unread_count: 2 } }, expect.anything());
    // Closed, so opening it doesn't straight away mark it read again.
    expect(screen.getByTestId("search")).toHaveTextContent(/^$/);
  });

  it("marks an unread conversation read from the list without opening it", async () => {
    state.conversations = [conversation("c1", { visitor_name: "Lorelei", admin_unread_count: 3 })];
    const { user } = renderInbox("/admin/inbox");

    await user.click(screen.getByRole("button", { name: "Mark Lorelei as read" }));

    expect(state.update).toHaveBeenCalledWith({ id: "c1", changes: { admin_unread_count: 0 } }, expect.anything());
    expect(screen.getByTestId("search")).toHaveTextContent(/^$/);
  });

  it("marks a read conversation unread from the list, as 1 when its messages aren't loaded", async () => {
    state.conversations = [conversation("c2", { visitor_name: "Kamylle" })];
    const { user } = renderInbox("/admin/inbox");

    await user.click(screen.getByRole("button", { name: "Mark Kamylle as unread" }));

    expect(state.update).toHaveBeenCalledWith({ id: "c2", changes: { admin_unread_count: 1 } }, expect.anything());
  });
});

describe("saved replies", () => {
  beforeEach(() => {
    state.conversations = [conversation("c1", { visitor_name: "aoife byrne" })];
    state.messages = [];
  });

  it("fills the reply box with the visitor's first name and does not send", async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/admin/inbox?c=c1"]}>
          <Inbox />
        </MemoryRouter>
      </QueryClientProvider>
    );
    await user.click(await screen.findByRole("button", { name: "Saved replies" }));
    await user.click(await screen.findByText("Online or face to face"));
    const box = screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
    expect(box.value).toMatch(/^Hi Aoife, all our sessions are online by video\./);
    expect(screen.getByRole("button", { name: "Send reply" })).toBeEnabled();
  });
});

describe("suggested replies", () => {
  beforeEach(() => {
    state.conversations = [conversation("c1", { visitor_name: "aoife byrne" })];
    state.messages = [message("visitor", 1)];
  });

  it("shows no button while the feature is switched off", () => {
    renderInbox("/admin/inbox?c=c1");
    expect(screen.getByRole("button", { name: "Saved replies" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest a reply" })).not.toBeInTheDocument();
  });

  it("puts the draft in the reply box and does not send it", async () => {
    state.suggestEnabled = true;
    state.suggest.mockImplementation((_vars, options) => options.onSuccess({ suggestion: "Hi Aoife, happy to help." }));
    const { user } = renderInbox("/admin/inbox?c=c1");

    await user.click(screen.getByRole("button", { name: "Suggest a reply" }));

    expect(state.suggest).toHaveBeenCalledWith({ conversationId: "c1" }, expect.anything());
    expect((screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement).value).toBe("Hi Aoife, happy to help.");
  });
});
