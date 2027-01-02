import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

import { Providers } from "@thudakkam/shared/components";
import { AppealForm, AppealLinkPage, ProfileVisibilityCard, RestrictionsAndAppeals } from "@thudakkam/shared/profile";

/* Synthetic data only. Each test stubs fetch with the backend envelope the BFF passes through. */

type Handler = (url: string, init: RequestInit) => { status?: number; body: unknown };

function stubFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const { status = 200, body } = handler(url, init);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

const ok = (data: unknown, extra: Record<string, unknown> = {}) => ({ body: { success: true, message: "", data, ...extra } });
const fail = (status: number, code: string, message: string) => ({ status, body: { success: false, message, error: { code, details: {} } } });

function wrap(children: ReactNode, locale: "en" | "ml" = "en") {
  return render(<Providers locale={locale}>{children}</Providers>);
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "th-csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("ProfileVisibilityCard", () => {
  it("asks for confirmation, then pauses through the BFF with the CSRF token", async () => {
    document.cookie = "th-csrf=tok123";
    const calls = stubFetch(() => ok({ status: "paused", version: 4 }));
    const onChange = vi.fn();
    wrap(<ProfileVisibilityCard profile={{ status: "approved", version: 3 }} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Pause my profile" }));
    expect(calls).toHaveLength(0);
    expect(screen.getByText("Pause your profile?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause profile" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ status: "paused", version: 4 }));
    expect(calls[0]!.url).toBe("/api/backend/candidate/profile/pause");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>)["x-csrf-token"]).toBe("tok123");
  });

  it("cancelling the confirmation sends nothing", () => {
    const calls = stubFetch(() => ok({}));
    wrap(<ProfileVisibilityCard profile={{ status: "approved" }} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause my profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Pause my profile" })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("resumes a paused profile, in Malayalam", async () => {
    const calls = stubFetch(() => ok({ status: "approved" }));
    const onChange = vi.fn();
    wrap(<ProfileVisibilityCard profile={{ status: "paused" }} onChange={onChange} />, "ml");
    expect(screen.getByText("പ്രൊഫൈൽ ആർക്കൊക്കെ കാണാം")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "പ്രൊഫൈൽ വീണ്ടും കാണിക്കൂ" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ status: "approved" }));
    expect(calls[0]!.url).toBe("/api/backend/candidate/profile/resume");
  });

  it("is not offered for a profile that is not approved or paused", () => {
    for (const status of ["draft", "submitted", "changes_required", "rejected"]) {
      const { unmount } = wrap(<ProfileVisibilityCard profile={{ status }} onChange={() => {}} />);
      expect(screen.queryByText("Who can see your profile")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      unmount();
    }
  });

  it("keeps the profile unchanged and reports the backend error when the state is invalid", async () => {
    stubFetch(() => fail(400, "invalid_state", "Only an approved profile can be paused."));
    const onChange = vi.fn();
    wrap(<ProfileVisibilityCard profile={{ status: "approved" }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause my profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause profile" }));
    expect(await screen.findByText("Only an approved profile can be paused.")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("AppealForm", () => {
  it("refuses a statement under 20 characters without calling the backend", () => {
    const calls = stubFetch(() => ok({}));
    wrap(<AppealForm kind="profile_rejection" onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText("Why should we review this decision?"), { target: { value: "too short" } });
    fireEvent.click(screen.getByRole("button", { name: "Send appeal" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Please write at least 20 characters.");
    expect(calls).toHaveLength(0);
  });

  it("sends a moderation-action appeal with the action id", async () => {
    const calls = stubFetch(() => ({ status: 201, body: { success: true, message: "We've got your appeal.", data: { id: "a1", status: "open" } } }));
    const onDone = vi.fn();
    wrap(<AppealForm kind="moderation_action" moderationActionId="act-1" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText("Why should we review this decision?"), { target: { value: "  The report was about a different member entirely.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send appeal" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls[0]!.url).toBe("/api/backend/account/appeals");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      kind: "moderation_action",
      moderation_action_id: "act-1",
      statement: "The report was about a different member entirely.",
    });
  });

  it("shows the backend's message when the decision was already appealed", async () => {
    stubFetch(() => fail(409, "already_appealed", "You have already appealed this decision."));
    const onDone = vi.fn();
    wrap(<AppealForm kind="profile_rejection" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText("Why should we review this decision?"), { target: { value: "My photos follow the guidelines as written." } });
    fireEvent.click(screen.getByRole("button", { name: "Send appeal" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You have already appealed this decision.");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("shows a network message when the request cannot be sent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    wrap(<AppealForm kind="profile_rejection" onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText("Why should we review this decision?"), { target: { value: "My photos follow the guidelines as written." } });
    fireEvent.click(screen.getByRole("button", { name: "Send appeal" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("RestrictionsAndAppeals", () => {
  const restrictions = [
    { id: "r1", action: "restrict_interests", created_at: "2026-11-30T10:00:00Z", ends_at: null, appealed: false, can_appeal: true },
    { id: "r2", action: "warning", created_at: "2026-09-01T10:00:00Z", ends_at: null, appealed: false, can_appeal: false },
  ];
  const appeals = [
    { id: "a1", kind: "profile_rejection", moderation_action_id: null, status: "upheld", statement: "Please look again.", decision_reason: "The photo shows another person.", created_at: "2026-11-01T10:00:00Z", decided_at: "2026-11-03T10:00:00Z" },
  ];

  it("lists restrictions, which can be appealed, and past appeal outcomes", async () => {
    stubFetch((url) => (url.includes("restrictions") ? ok(restrictions) : ok(appeals, { meta: { page: 1, total_pages: 1, page_size: 20, total: 1 } })));
    wrap(<RestrictionsAndAppeals />);
    expect(await screen.findByText("Can't send interests")).toBeInTheDocument();
    expect(screen.getByText(/The time to appeal this decision has passed/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Appeal" })).toHaveLength(1);
    expect(await screen.findByText("Decision kept")).toBeInTheDocument();
    expect(screen.getByText("The photo shows another person.")).toBeInTheDocument();
  });

  it("shows empty states", async () => {
    stubFetch((url) => (url.includes("restrictions") ? ok([]) : ok([], { meta: { page: 1, total_pages: 1, page_size: 20, total: 0 } })));
    wrap(<RestrictionsAndAppeals />, "ml");
    expect(await screen.findByText("നിങ്ങളുടെ അക്കൗണ്ടിൽ നിയന്ത്രണങ്ങളൊന്നുമില്ല.")).toBeInTheDocument();
    expect(await screen.findByText("നിങ്ങൾ ഇതുവരെ അപ്പീൽ ഒന്നും നൽകിയിട്ടില്ല.")).toBeInTheDocument();
  });

  it("offers a retry when loading fails", async () => {
    let fails = true;
    stubFetch((url) => {
      if (url.includes("restrictions") && fails) return fail(500, "server_error", "error");
      return url.includes("restrictions") ? ok([]) : ok([], { meta: { page: 1, total_pages: 1, page_size: 20, total: 0 } });
    });
    wrap(<RestrictionsAndAppeals />);
    const retry = await screen.findByRole("button", { name: /try again/i });
    fails = false;
    fireEvent.click(retry);
    expect(await screen.findByText("Your account has no limits.")).toBeInTheDocument();
  });
});

describe("AppealLinkPage (signed link for suspended members)", () => {
  const suspension = { action: "temporary_suspension", created_at: "2026-12-01T10:00:00Z", ends_at: "2026-12-15T10:00:00Z", appealed: false };
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("reads the token once, removes it from the address bar and sends it only in POST bodies", async () => {
    window.history.replaceState(null, "", "/en/appeal?token=signed-token-1");
    const calls = stubFetch((url) => (url.endsWith("/check") ? ok(suspension) : { status: 201, body: { success: true, message: "We've got your appeal.", data: { id: "a9", status: "open" } } }));
    wrap(<AppealLinkPage helpHref="/help" />);
    expect(await screen.findByText("Temporary suspension")).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(calls[0]!.url).toBe("/api/backend/appeal-link/check");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ token: "signed-token-1" });

    fireEvent.change(screen.getByLabelText("Why should we review this decision?"), { target: { value: "I did not send the messages that were reported." } });
    fireEvent.click(screen.getByRole("button", { name: "Send appeal" }));
    expect(await screen.findByText("Your appeal has been sent. We will email you the outcome.")).toBeInTheDocument();
    expect(calls[1]!.url).toBe("/api/backend/appeal-link");
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ token: "signed-token-1", statement: "I did not send the messages that were reported." });
    expect(calls.every((c) => !c.url.includes("signed-token-1"))).toBe(true);
  });

  it("explains an invalid or expired link, with a help link", async () => {
    window.history.replaceState(null, "", "/en/appeal?token=bad");
    stubFetch(() => fail(400, "appeal_link_invalid", "This appeal link is not valid or has expired."));
    wrap(<AppealLinkPage helpHref="/help" />);
    expect(await screen.findByText("This link cannot be used")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Get help" })).toHaveAttribute("href", "/help");
  });

  it("treats a missing token as invalid without calling the backend", async () => {
    window.history.replaceState(null, "", "/en/appeal");
    const calls = stubFetch(() => ok(suspension));
    wrap(<AppealLinkPage />, "ml");
    expect(await screen.findByText("ഈ ലിങ്ക് ഉപയോഗിക്കാനാകില്ല")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("shows that an appeal was already sent instead of the form", async () => {
    window.history.replaceState(null, "", "/en/appeal?token=t2");
    stubFetch(() => ok({ ...suspension, appealed: true }));
    wrap(<AppealLinkPage />);
    expect(await screen.findByText("Appeal sent")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send appeal" })).toBeNull();
  });
});
