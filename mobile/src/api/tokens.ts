import * as SecureStore from "expo-secure-store";

/** Session tokens live only in the platform keystore (Android Keystore / iOS Keychain). */
const KEY = "thudakkam.session";

export interface Tokens {
  access: string;
  refresh: string;
}

export async function readTokens(): Promise<Tokens | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Tokens>;
    return parsed.access && parsed.refresh ? { access: parsed.access, refresh: parsed.refresh } : null;
  } catch {
    return null;
  }
}

export async function saveTokens(tokens: Tokens): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify({ access: tokens.access, refresh: tokens.refresh }));
}

export async function clearTokens(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
