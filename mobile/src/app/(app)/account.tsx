import { useCallback, useEffect, useState } from "react";
import { Alert, View } from "react-native";

import { api } from "../../api/client";
import { useSession } from "../../auth/session";
import { useI18n } from "../../i18n";
import { LANGUAGES } from "../../i18n/translate";
import { errorMessage, fieldError } from "../../lib/errors";
import { Body, Button, Card, Choice, Field, Notice, Screen, Title } from "../../ui";

interface DeviceSession {
  id: string;
  device_name: string;
  platform: string;
  last_used_at: string | null;
  created_at: string;
  current: boolean;
}

export default function Account() {
  const { t, language, setLanguage } = useI18n();
  const { me, refreshMe, signOut } = useSession();
  const [fullName, setFullName] = useState(me?.full_name ?? "");
  const [saved, setSaved] = useState(false);
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const loadSessions = useCallback(
    () =>
      api<DeviceSession[]>("auth/sessions/").then(
        ({ data }) => setSessions(data),
        (caught: unknown) => setError(caught),
      ),
    [],
  );

  useEffect(() => {
    let active = true;
    api<DeviceSession[]>("auth/sessions/").then(
      ({ data }) => active && setSessions(data),
      (caught: unknown) => active && setError(caught),
    );
    return () => {
      active = false;
    };
  }, []);

  async function run(key: string, task: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setSaved(false);
    try {
      await task();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(null);
    }
  }

  const saveDetails = () =>
    run("details", async () => {
      await api("auth/me/", { method: "PATCH", body: { full_name: fullName.trim(), preferred_language: language } });
      await refreshMe();
      setSaved(true);
    });

  const changeLanguage = (next: "en" | "ml") =>
    run("language", async () => {
      await setLanguage(next);
      await api("auth/me/", { method: "PATCH", body: { preferred_language: next } });
    });

  const revoke = (id: string) =>
    run(id, async () => {
      await api(`auth/sessions/${id}/`, { method: "DELETE" });
      await loadSessions();
    });

  const confirmSignOut = () =>
    Alert.alert(t("mobile.signOutConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.signOut"), style: "destructive", onPress: () => signOut() },
    ]);

  const signOutEverywhere = () =>
    run("all", async () => {
      await api("auth/logout-all/", { method: "POST" });
      await signOut();
    });

  if (!me) return null;
  return (
    <Screen>
      <Title>{t("account.title")}</Title>
      {error && !fieldError(error, "full_name") ? <Notice kind="error">{errorMessage(error, t)}</Notice> : null}

      <Card>
        <Body>{t("account.details")}</Body>
        <Field
          testID="account-name"
          label={t("auth.fullName")}
          value={fullName}
          onChangeText={setFullName}
          error={fieldError(error, "full_name")}
        />
        <Field label={t("account.phone")} value={me.phone} editable={false} hint={t("account.phoneFixed")} />
        <Field label={t("account.emailTitle")} value={me.email} editable={false} />
        {saved ? <Notice kind="success">{t("account.detailsSaved")}</Notice> : null}
        <Button label={t("common.save")} onPress={saveDetails} busy={busy === "details"} disabled={fullName.trim().length < 2} />
      </Card>

      <Card>
        <Body>{t("common.language")}</Body>
        <View style={{ flexDirection: "row", gap: 12 }}>
          {LANGUAGES.map((code) => (
            <View key={code} style={{ flex: 1 }}>
              <Choice
                label={code === "en" ? t("common.english") : t("common.malayalam")}
                selected={language === code}
                onPress={() => changeLanguage(code)}
              />
            </View>
          ))}
        </View>
      </Card>

      <Card>
        <Body>{t("account.sessionsTitle")}</Body>
        <Body muted>{t("account.sessionsIntro")}</Body>
        {(sessions ?? []).map((session) => (
          <View key={session.id} style={{ gap: 4, paddingVertical: 8 }}>
            <Body>
              {session.device_name || t("account.unknownDevice")}
              {session.current ? ` · ${t("account.thisDevice")}` : ""}
            </Body>
            {session.last_used_at ? (
              <Body muted>{t("account.lastActive", { when: new Date(session.last_used_at).toLocaleString(language === "ml" ? "ml-IN" : "en-IN") })}</Body>
            ) : null}
            {!session.current ? (
              <Button
                variant="secondary"
                label={t("account.signOutDevice")}
                onPress={() => revoke(session.id)}
                busy={busy === session.id}
              />
            ) : null}
          </View>
        ))}
        <Button variant="danger" label={t("account.signOutAll")} onPress={signOutEverywhere} busy={busy === "all"} />
      </Card>

      <Button testID="sign-out" variant="secondary" label={t("common.signOut")} onPress={confirmSignOut} />
    </Screen>
  );
}
