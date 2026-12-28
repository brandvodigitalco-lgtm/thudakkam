import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { Providers, RegisterFlow } from "@thudakkam/shared/components";

/* Synthetic data only: every request is answered here. */

type Answer = { status?: number; body: unknown };
const calls: { path: string; body: Record<string, unknown> }[] = [];
let answers: Record<string, Answer[]>;

beforeEach(() => {
  calls.length = 0;
  answers = {
    "/api/auth/config": [{ body: { data: { terms_version: "1", code_channel: "email" } } }],
    "/api/auth/send-otp": [{ body: { data: { resend_available_in: 30 } } }],
    "/api/auth/verify-otp": [{ body: { data: {} } }],
    "/api/auth/register": [{ status: 201, body: { data: { me: { full_name: "Synthetic Person" } } } }],
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/\/$/, "");
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
    const queue = answers[path]!;
    const { status = 200, body } = queue.length > 1 ? queue.shift()! : queue[0]!;
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function fillIn(onRegistered = vi.fn()) {
  render(
    <Providers locale="en">
      <RegisterFlow accountTypes={["candidate", "guardian"]} termsHref="/terms" privacyHref="/privacy" onRegistered={onRegistered} />
    </Providers>,
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "Register free" })).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Synthetic Person" } });
  fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "9800000000" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "person@example.test" } });
  fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "Correct-Horse-2026" } });
  fireEvent.click(screen.getByRole("checkbox"));
  return onRegistered;
}
const send = () => fireEvent.click(screen.getByRole("button", { name: "Register free" }));
async function enterCode() {
  fireEvent.change(await screen.findByLabelText("Verification code"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm and continue" }));
}
const count = (path: string) => calls.filter((c) => c.path === path).length;

describe("RegisterFlow", () => {
  it("asks everything once, then the code finishes the sign-up", async () => {
    const onRegistered = await fillIn();
    send();
    await enterCode();
    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    expect(calls.find((c) => c.path === "/api/auth/register")!.body).toMatchObject({
      full_name: "Synthetic Person", email: "person@example.test", account_type: "candidate", is_adult_confirmed: true, terms_version: "1",
    });
  });

  it("points at what is missing without sending a code", async () => {
    await fillIn();
    fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("checkbox"));
    send();
    expect(await screen.findByText("Use at least 10 characters.")).toBeInTheDocument();
    expect(screen.getByText("Tick this box to continue.")).toBeInTheDocument();
    expect(count("/api/auth/send-otp")).toBe(0);
  });

  it("doesn't ask for a second code when only the password was refused", async () => {
    answers["/api/auth/register"] = [
      { status: 400, body: { error: { code: "validation_error", message: "Check the details.", details: { password: ["This password is too common."] } } } },
      { status: 201, body: { data: { me: { full_name: "Synthetic Person" } } } },
    ];
    const onRegistered = await fillIn();
    send();
    await enterCode();
    expect(await screen.findByLabelText("Create a password")).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "Another-Horse-2026" } });
    send();
    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    expect(count("/api/auth/send-otp")).toBe(1);
  });
});
