import 'package:material_ui/material_ui.dart';

import 'brand_tokens.g.dart';

/// Material theme built from the generated brand tokens (D-14: maroon + crimson + gold).
/// Change colours in `web/shared/brand/tokens.json`, then regenerate.
abstract final class AppTheme {
  static ThemeData light() => _build(
    brightness: Brightness.light,
    bg: BrandLightTheme.bg,
    surface: BrandLightTheme.surface,
    text: BrandLightTheme.text,
    muted: BrandLightTheme.textMuted,
    border: BrandLightTheme.border,
    primary: BrandLightTheme.primary,
    onPrimary: BrandLightTheme.onPrimary,
    accent: BrandLightTheme.accent,
    accentSoft: BrandLightTheme.accentSoft,
    link: BrandLightTheme.link,
    focus: BrandLightTheme.focus,
    header: BrandLightTheme.header,
    onHeader: BrandLightTheme.onHeader,
  );

  static ThemeData dark() => _build(
    brightness: Brightness.dark,
    bg: BrandDarkTheme.bg,
    surface: BrandDarkTheme.surface,
    text: BrandDarkTheme.text,
    muted: BrandDarkTheme.textMuted,
    border: BrandDarkTheme.border,
    primary: BrandDarkTheme.primary,
    onPrimary: BrandDarkTheme.onPrimary,
    accent: BrandDarkTheme.accent,
    accentSoft: BrandDarkTheme.accentSoft,
    link: BrandDarkTheme.link,
    focus: BrandDarkTheme.focus,
    header: BrandDarkTheme.header,
    onHeader: BrandDarkTheme.onHeader,
  );

  static ThemeData _build({
    required Brightness brightness,
    required Color bg,
    required Color surface,
    required Color text,
    required Color muted,
    required Color border,
    required Color primary,
    required Color onPrimary,
    required Color accent,
    required Color accentSoft,
    required Color link,
    required Color focus,
    required Color header,
    required Color onHeader,
  }) {
    final scheme = ColorScheme(
      brightness: brightness,
      primary: primary,
      onPrimary: onPrimary,
      secondary: accent,
      onSecondary: BrandColors.maroon900,
      secondaryContainer: accentSoft,
      onSecondaryContainer: text,
      error: BrandColors.danger,
      onError: Colors.white,
      surface: surface,
      onSurface: text,
      onSurfaceVariant: muted,
      outline: border,
      outlineVariant: border,
      tertiary: link,
    );
    const minSize = Size(BrandSizes.touchTarget, 48);
    final radius = BorderRadius.circular(BrandRadius.md);
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: bg,
      focusColor: focus.withValues(alpha: 0.24),
      textTheme: Typography.material2021(platform: TargetPlatform.android).black
          .apply(bodyColor: text, displayColor: text)
          .copyWith(
            bodyLarge: const TextStyle(
              fontSize: BrandSizes.minBodyText,
              height: 1.5,
            ),
          ),
      appBarTheme: AppBarTheme(
        backgroundColor: header,
        foregroundColor: onHeader,
        elevation: 0,
        centerTitle: false,
      ),
      cardTheme: CardThemeData(
        color: surface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(BrandRadius.lg),
          side: BorderSide(color: border),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: minSize,
          shape: RoundedRectangleBorder(borderRadius: radius),
          textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: minSize,
          foregroundColor: text,
          side: BorderSide(color: border),
          shape: RoundedRectangleBorder(borderRadius: radius),
          textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: minSize,
          foregroundColor: link,
          textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surface,
        border: OutlineInputBorder(
          borderRadius: radius,
          borderSide: BorderSide(color: border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: radius,
          borderSide: BorderSide(color: border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: radius,
          borderSide: BorderSide(color: focus, width: 2),
        ),
        helperMaxLines: 3,
        errorMaxLines: 3,
      ),
    );
  }
}
