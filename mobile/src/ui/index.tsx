import type { ReactNode } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors, radius, sizes, spacing, useTheme } from "../theme";

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const theme = useTheme();
  const body = <View style={styles.body}>{children}</View>;
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {scroll ? (
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            {body}
          </ScrollView>
        ) : (
          body
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
      {children}
    </Text>
  );
}

export function Body({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  const theme = useTheme();
  return <Text style={[styles.text, { color: muted ? theme.textMuted : theme.text }]}>{children}</Text>;
}

export function Card({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>{children}</View>;
}

type ButtonVariant = "primary" | "secondary" | "danger" | "link";

export function Button({
  label,
  onPress,
  variant = "primary",
  busy = false,
  disabled = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const inactive = disabled || busy;
  const palette: Record<ButtonVariant, { bg: string; fg: string; border: string }> = {
    primary: { bg: theme.primary, fg: theme.onPrimary, border: theme.primary },
    secondary: { bg: "transparent", fg: theme.link, border: theme.border },
    danger: { bg: "transparent", fg: theme.dark ? "#FFB4AB" : colors.danger, border: theme.border },
    link: { bg: "transparent", fg: theme.link, border: "transparent" },
  };
  const { bg, fg, border } = palette[variant];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        variant === "link" ? styles.link : styles.button,
        { backgroundColor: bg, borderColor: border, opacity: inactive ? 0.6 : pressed ? 0.85 : 1 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[styles.buttonText, { color: fg }, variant === "link" && styles.linkText]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  error,
  style,
  ...input
}: TextInputProps & { label: string; hint?: string; error?: string; testID?: string }) {
  const theme = useTheme();
  const danger = theme.dark ? "#FFB4AB" : colors.danger;
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={theme.textMuted}
        style={[
          styles.input,
          { color: theme.text, backgroundColor: theme.surface, borderColor: error ? danger : theme.border },
          style,
        ]}
        {...input}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[styles.small, { color: danger }]}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={[styles.small, { color: theme.textMuted }]}>{hint}</Text>
      ) : null}
    </View>
  );
}

export function Notice({ kind = "info", children }: { kind?: "info" | "error" | "success"; children: ReactNode }) {
  const theme = useTheme();
  const tone = {
    info: { bg: theme.accentSoft, fg: theme.text },
    error: { bg: theme.dark ? "#4A1C1A" : colors.dangerBg, fg: theme.dark ? "#FFDAD6" : colors.danger },
    success: { bg: theme.dark ? "#123824" : colors.successBg, fg: theme.dark ? "#B7F0CB" : colors.success },
  }[kind];
  return (
    <View
      accessibilityRole={kind === "error" ? "alert" : undefined}
      accessibilityLiveRegion="polite"
      style={[styles.notice, { backgroundColor: tone.bg }]}
    >
      <Text style={[styles.text, { color: tone.fg }]}>{children}</Text>
    </View>
  );
}

export function Choice({
  label,
  hint,
  selected,
  onPress,
  testID,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[
        styles.choice,
        { borderColor: selected ? theme.primary : theme.border, backgroundColor: selected ? theme.accentSoft : theme.surface },
      ]}
    >
      <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
      {hint ? <Text style={[styles.small, { color: theme.textMuted }]}>{hint}</Text> : null}
    </Pressable>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  testID,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={styles.checkRow}
    >
      <View
        style={[
          styles.box,
          { borderColor: checked ? theme.primary : theme.border, backgroundColor: checked ? theme.primary : theme.surface },
        ]}
      >
        {checked ? <Text style={{ color: theme.onPrimary, fontWeight: "700" }}>✓</Text> : null}
      </View>
      <Text style={[styles.text, styles.flex, { color: theme.text }]}>{label}</Text>
    </Pressable>
  );
}

export function Gap({ size = spacing.md }: { size?: number }) {
  return <View style={{ height: size }} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  scroll: { flexGrow: 1 },
  body: { flex: 1, padding: spacing.lg, gap: spacing.md, maxWidth: 560, width: "100%", alignSelf: "center" },
  title: { fontSize: 26, fontWeight: "700", lineHeight: 34 },
  text: { fontSize: sizes.minBodyText, lineHeight: 24 },
  small: { fontSize: 14, lineHeight: 20 },
  card: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  button: {
    minHeight: sizes.touchTarget + 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  link: { minHeight: sizes.touchTarget, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 16, fontWeight: "600" },
  linkText: { textDecorationLine: "underline" },
  field: { gap: spacing.xs },
  label: { fontSize: 15, fontWeight: "600" },
  input: {
    minHeight: sizes.touchTarget + 4,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 16,
  },
  notice: { borderRadius: radius.md, padding: spacing.md },
  choice: { borderWidth: 1.5, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
  checkRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start", minHeight: sizes.touchTarget },
  box: {
    width: 24,
    height: 24,
    borderWidth: 1.5,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
});
