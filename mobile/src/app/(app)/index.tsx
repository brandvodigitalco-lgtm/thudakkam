import * as WebBrowser from "expo-web-browser";

import { useSession } from "../../auth/session";
import { config } from "../../config";
import { useI18n } from "../../i18n";
import { Body, Button, Card, Screen, Title } from "../../ui";

export default function Home() {
  const { t, language } = useI18n();
  const { me } = useSession();
  const firstName = me?.full_name.split(" ")[0] ?? "";
  return (
    <Screen>
      <Title>{t("mobile.homeGreeting", { name: firstName })}</Title>
      <Card>
        <Body>{t("mobile.homeIntro")}</Body>
        <Button
          variant="secondary"
          label={t("mobile.openWebsite")}
          onPress={() => WebBrowser.openBrowserAsync(`${config.portalUrl}/${language}`).catch(() => undefined)}
        />
      </Card>
    </Screen>
  );
}
