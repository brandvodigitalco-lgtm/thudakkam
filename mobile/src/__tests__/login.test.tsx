import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { setFetch } from "../api/client";
import { readTokens } from "../api/tokens";
import Login from "../app/(auth)/login";
import { SessionProvider } from "../auth/session";
import { I18nProvider } from "../i18n";

jest.mock("expo-router", () => ({ router: { push: jest.fn(), replace: jest.fn() } }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, SafeAreaProvider: View };
});

type Call = { url: string; body: unknown };

function serve(routes: Record<string, (body: unknown) => [number, unknown]>): Call[] {
  const calls: Call[] = [];
  setFetch((async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v1/", "");
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url: path, body });
    const handler = routes[path];
    if (!handler) throw new Error(`unexpected ${path}`);
    const [status, payload] = handler(body);
    return { status, ok: status < 300, json: async () => payload } as Response;
  }) as unknown as typeof fetch);
  return calls;
}

const challenge = { otp_required: true, challenge: "C1", phone_hint: "+91 ••••• 001", expires_in: 300, resend_available_in: 30 };
const tokens = { access: "A1", refresh: "R1", access_expires_in: 900, session_id: "s1" };

async function renderLogin() {
  return render(
    <I18nProvider>
      <SessionProvider>
        <Login />
      </SessionProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  (jest.requireMock("expo-secure-store") as { __reset: () => void }).__reset();
});

it("signs in with password then SMS code and stores the tokens", async () => {
  const calls = serve({
    "auth/login/": () => [200, { success: true, data: challenge }],
    "auth/login/verify/": () => [200, { success: true, data: { tokens } }],
    "auth/me/": () => [200, { success: true, data: { full_name: "Anu", workspaces: ["candidate"] } }],
  });
  await renderLogin();
  await fireEvent.changeText(await screen.findByTestId("login-identifier"), "98765 43210");
  await fireEvent.changeText(screen.getByTestId("login-password"), "correct horse battery");
  await fireEvent.press(screen.getByTestId("login-submit"));

  await fireEvent.changeText(await screen.findByTestId("otp-code"), "12-34-56");
  await fireEvent.press(screen.getByTestId("otp-submit"));

  await waitFor(async () => expect(await readTokens()).toEqual({ access: "A1", refresh: "R1" }));
  expect(calls[0]).toEqual({ url: "auth/login/", body: { identifier: "+919876543210", password: "correct horse battery" } });
  expect(calls[1].body).toMatchObject({ challenge: "C1", code: "123456", platform: expect.any(String) });
});

it("shows the backend's message when the password is wrong", async () => {
  serve({
    "auth/login/": () => [401, { success: false, message: "Incorrect sign-in details.", error: { code: "invalid_credentials" } }],
  });
  await renderLogin();
  await fireEvent.changeText(await screen.findByTestId("login-identifier"), "anu@example.com");
  await fireEvent.changeText(screen.getByTestId("login-password"), "wrong");
  await fireEvent.press(screen.getByTestId("login-submit"));
  expect(await screen.findByText("Incorrect sign-in details.")).toBeTruthy();
});

it("does not keep a broker signed in on the app", async () => {
  const calls = serve({
    "auth/login/": () => [200, { success: true, data: challenge }],
    "auth/login/verify/": () => [200, { success: true, data: { tokens } }],
    "auth/me/": () => [200, { success: true, data: { full_name: "B", workspaces: ["broker"] } }],
    "auth/logout/": () => [200, { success: true, data: null }],
  });
  await renderLogin();
  await fireEvent.changeText(await screen.findByTestId("login-identifier"), "9876543210");
  await fireEvent.changeText(screen.getByTestId("login-password"), "pw");
  await fireEvent.press(screen.getByTestId("login-submit"));
  await fireEvent.changeText(await screen.findByTestId("otp-code"), "123456");
  await fireEvent.press(screen.getByTestId("otp-submit"));
  expect(await screen.findByText("This account type uses the website. Please sign in there.")).toBeTruthy();
  expect(await readTokens()).toBeNull();
  expect(calls.map((call) => call.url)).toContain("auth/logout/");
});

it("sends administrators to the admin dashboard", async () => {
  serve({
    "auth/login/": () => [200, { success: true, data: challenge }],
    "auth/login/verify/": () => [200, { success: true, data: { mfa_required: true, challenge: "M1" } }],
  });
  await renderLogin();
  await fireEvent.changeText(await screen.findByTestId("login-identifier"), "9876543210");
  await fireEvent.changeText(screen.getByTestId("login-password"), "pw");
  await fireEvent.press(screen.getByTestId("login-submit"));
  await fireEvent.changeText(await screen.findByTestId("otp-code"), "123456");
  await fireEvent.press(screen.getByTestId("otp-submit"));
  expect(await screen.findByText(/admin dashboard/)).toBeTruthy();
  expect(await readTokens()).toBeNull();
});
