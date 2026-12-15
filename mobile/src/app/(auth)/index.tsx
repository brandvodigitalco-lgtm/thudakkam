import { Image } from "expo-image";
import { router } from "expo-router";
import { StyleSheet, View } from "react-native";

import { useSession } from "../../auth/session";
import { LANGUAGES } from "../../i18n/translate";
import { useI18n } from "../../i18n";
import { Body, Button, Choice, Notice, Screen, Title } from "../../ui";

const logo = require("../../../assets/images/logo.png");

export default function Welcome() {
  const { t, language, setLanguage } = useI18n();
  const { notice } = useSession();
  return (
    <Screen>
      <View style={styles.hero}>
        <Image source={logo} style={styles.logo} contentFit="contain" accessibilityLabel="Thudakkam" />
      </View>
      {notice ? <Notice kind="info">{t(notice)}</Notice> : null}
      <Title>{t("mobile.welcomeTitle")}</Title>
      <Body muted>{t("mobile.welcomeBody")}</Body>
      <View accessibilityRole="radiogroup" accessibilityLabel={t("mobile.chooseLanguage")} style={styles.languages}>
        {LANGUAGES.map((code) => (
          <View key={code} style={styles.flex}>
            <Choice
              testID={`language-${code}`}
              label={code === "en" ? t("common.english") : t("common.malayalam")}
              selected={language === code}
              onPress={() => setLanguage(code)}
            />
          </View>
        ))}
      </View>
      <View style={styles.actions}>
        <Button testID="go-register" label={t("common.register")} onPress={() => router.push("/register")} />
        <Button testID="go-login" variant="secondary" label={t("common.signIn")} onPress={() => router.push("/login")} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignSelf: "center", backgroundColor: "#FFFFFF", borderRadius: 24, padding: 12 },
  logo: { width: 150, height: 172 },
  languages: { flexDirection: "row", gap: 12 },
  flex: { flex: 1 },
  actions: { gap: 12, marginTop: "auto" },
});
