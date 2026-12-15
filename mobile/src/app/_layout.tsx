import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { SessionProvider, useSession } from "../auth/session";
import { assertSecureConfig } from "../config";
import { I18nProvider, useI18n } from "../i18n";
import { useTheme } from "../theme";

assertSecureConfig(__DEV__);
SplashScreen.preventAutoHideAsync().catch(() => undefined);

function Navigator() {
  const { status } = useSession();
  const { chosen } = useI18n();
  const theme = useTheme();
  const ready = status !== "loading" && chosen !== null;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  if (!ready) return null;
  return (
    <>
      <StatusBar style={theme.dark ? "light" : "dark"} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        <Stack.Protected guard={status === "signedIn"}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={status === "signedOut"}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <SessionProvider>
          <Navigator />
        </SessionProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
