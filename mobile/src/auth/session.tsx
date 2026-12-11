import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform } from "react-native";

import { api, ApiError, setSessionExpiredHandler } from "../api/client";
import { clearTokens, readTokens, saveTokens } from "../api/tokens";
import { canUseApp, type IssuedTokens, type Me } from "./types";

type Status = "loading" | "signedOut" | "signedIn";

interface Session {
  status: Status;
  me: Me | null;
  /** Shown once on the sign-in screen, e.g. after the session expired. */
  notice: string | null;
  clearNotice: () => void;
  /** Store tokens from sign-in or registration and load the account. Throws for accounts the app can't serve. */
  signIn: (tokens: IssuedTokens) => Promise<Me>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

/** Sent with sign-in so the "signed-in devices" list names this phone. */
export const deviceInfo = { device_name: `Thudakkam app (${Platform.OS})`, platform: Platform.OS === "ios" ? "ios" : "android" } as const;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reset = useCallback(async (reason: string | null) => {
    await clearTokens();
    setMe(null);
    setNotice(reason);
    setStatus("signedOut");
  }, []);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      setMe(null);
      setNotice("errors.sessionExpired");
      setStatus("signedOut");
    });
    (async () => {
      // A keystore failure must not leave the app stuck on the splash screen.
      if (!(await readTokens().catch(() => null))) {
        setStatus("signedOut");
        return;
      }
      try {
        const { data } = await api<Me>("auth/me/");
        if (!canUseApp(data)) return reset("mobile.workspaceNotInApp");
        setMe(data);
        setStatus("signedIn");
      } catch (error) {
        // Offline at start-up: keep the tokens and let the person retry from the sign-in screen.
        if (error instanceof ApiError && error.code === "network_error") setNotice("errors.network");
        else await clearTokens();
        setStatus("signedOut");
      }
    })();
    return () => setSessionExpiredHandler(null);
  }, [reset]);

  const signIn = useCallback(async (tokens: IssuedTokens) => {
    await saveTokens(tokens);
    const { data } = await api<Me>("auth/me/");
    if (!canUseApp(data)) {
      await api("auth/logout/", { method: "POST", body: { refresh: tokens.refresh } }).catch(() => undefined);
      await clearTokens();
      throw new ApiError(403, "workspace_forbidden");
    }
    setMe(data);
    setNotice(null);
    setStatus("signedIn");
    return data;
  }, []);

  const signOut = useCallback(async () => {
    const stored = await readTokens();
    if (stored) await api("auth/logout/", { method: "POST", body: { refresh: stored.refresh } }).catch(() => undefined);
    await reset(null);
  }, [reset]);

  const refreshMe = useCallback(async () => {
    const { data } = await api<Me>("auth/me/");
    setMe(data);
  }, []);

  const value = useMemo<Session>(
    () => ({ status, me, notice, clearNotice: () => setNotice(null), signIn, signOut, refreshMe }),
    [status, me, notice, signIn, signOut, refreshMe],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}
