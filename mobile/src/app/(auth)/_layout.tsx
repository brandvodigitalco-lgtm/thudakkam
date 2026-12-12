import { Stack } from "expo-router";

import { useI18n } from "../../i18n";
import { useTheme } from "../../theme";

export default function AuthLayout() {
  const { t } = useI18n();
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: theme.link,
        headerStyle: { backgroundColor: theme.bg },
        headerShadowVisible: false,
        headerTitle: "",
        headerBackTitle: t("common.back"),
        contentStyle: { backgroundColor: theme.bg },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
    </Stack>
  );
}
