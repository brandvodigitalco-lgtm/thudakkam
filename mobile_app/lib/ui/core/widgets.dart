import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/providers.dart';
import '../../app/theme/brand_tokens.g.dart';
import '../../data/services/api_client.dart';
import '../../domain/phone.dart';
import '../../l10n/generated/app_localizations.dart';

extension L10nX on BuildContext {
  AppLocalizations get l10n => AppLocalizations.of(this);
}

/// A user-facing message for any error thrown by a repository.
String errorMessage(BuildContext context, Object error) {
  final l10n = context.l10n;
  if (error is! ApiException) return l10n.errorGeneric;
  return switch (error.code) {
    'network_error' => l10n.errorNetwork,
    'workspace_forbidden' => l10n.errorWorkspace,
    'use_admin_dashboard' => l10n.errorAdminAccount,
    'server_error' || 'unknown' => l10n.errorGeneric,
    _ => error.message.isNotEmpty ? error.message : l10n.errorGeneric,
  };
}

Future<void> openExternal(BuildContext context, String url) async {
  final messenger = ScaffoldMessenger.of(context);
  final failed = context.l10n.errorOpenLink;
  final opened = await launchUrl(
    Uri.parse(url),
    mode: LaunchMode.externalApplication,
  );
  if (!opened) messenger.showSnackBar(SnackBar(content: Text(failed)));
}

/// Standard page: header bar with the language switch, scrollable centred body.
class AppPage extends StatelessWidget {
  const AppPage({
    super.key,
    required this.children,
    this.title,
    this.actions = const [],
    this.showBack = false,
    this.onBack,
  });

  final String? title;
  final List<Widget> children;
  final List<Widget> actions;
  final bool showBack;
  final VoidCallback? onBack;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: false,
        leading: showBack
            ? IconButton(
                tooltip: context.l10n.back,
                icon: const Icon(Icons.arrow_back),
                onPressed: onBack,
              )
            : null,
        title: Row(
          children: [
            Image.asset(
              'assets/brand/mark.png',
              height: 32,
              excludeFromSemantics: true,
            ),
            const SizedBox(width: 10),
            Flexible(
              child: Text(
                title ?? context.l10n.appName,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
        actions: [const LanguageToggle(), ...actions],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 24, 20, 32),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 560),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: children,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class LanguageToggle extends ConsumerWidget {
  const LanguageToggle({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isMl = ref.watch(localeProvider)?.languageCode == 'ml';
    final l10n = context.l10n;
    return Semantics(
      button: true,
      label: l10n.switchLanguage,
      excludeSemantics: true,
      child: TextButton(
        style: TextButton.styleFrom(
          foregroundColor: Theme.of(context).appBarTheme.foregroundColor,
        ),
        onPressed: () => ref.read(localeProvider.notifier).toggle(),
        child: Text(isMl ? l10n.languageEnglish : l10n.languageMalayalam),
      ),
    );
  }
}

class PageHeading extends StatelessWidget {
  const PageHeading(this.title, {super.key, this.subtitle});

  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text(
              title,
              style: theme.textTheme.headlineSmall?.copyWith(
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          if (subtitle != null) ...[
            const SizedBox(height: 6),
            Text(
              subtitle!,
              style: theme.textTheme.bodyLarge?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class SectionCard extends StatelessWidget {
  const SectionCard({
    super.key,
    required this.title,
    required this.children,
    this.trailing,
  });

  final String title;
  final List<Widget> children;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Card(
      // Keep each item separately reachable by screen readers (the default
      // merges the whole card into a single announcement).
      semanticContainer: false,
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      title,
                      style: Theme.of(context).textTheme.titleMedium
                          ?.copyWith(fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
                ?trailing,
              ],
            ),
            const SizedBox(height: 12),
            ...children,
          ],
        ),
      ),
    );
  }
}

enum BannerTone { info, error, success }

/// Inline message announced to screen readers when it appears.
class MessageBanner extends StatelessWidget {
  const MessageBanner(this.message, {super.key, this.tone = BannerTone.info});

  final String message;
  final BannerTone tone;

  @override
  Widget build(BuildContext context) {
    final (bg, fg, icon) = switch (tone) {
      BannerTone.error => (
        BrandColors.dangerBg,
        BrandColors.danger,
        Icons.error_outline,
      ),
      BannerTone.success => (
        BrandColors.successBg,
        BrandColors.success,
        Icons.check_circle_outline,
      ),
      BannerTone.info => (
        BrandColors.blue50,
        BrandColors.blue700,
        Icons.info_outline,
      ),
    };
    return Semantics(
      liveRegion: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 16),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(BrandRadius.md),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, color: fg, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                message,
                style: TextStyle(color: fg, fontSize: 15, height: 1.45),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Primary action with a spinner; disabled while [busy].
class BusyButton extends StatelessWidget {
  const BusyButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.busy = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: busy ? null : onPressed,
      child: busy
          ? Semantics(
              label: context.l10n.loading,
              child: const SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(strokeWidth: 2.5),
              ),
            )
          : Text(label),
    );
  }
}

class PhoneField extends StatelessWidget {
  const PhoneField({
    super.key,
    required this.controller,
    this.errorText,
    this.onSubmitted,
  });

  final TextEditingController controller;
  final String? errorText;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return TextFormField(
      controller: controller,
      keyboardType: TextInputType.phone,
      textInputAction: TextInputAction.done,
      autofillHints: const [AutofillHints.telephoneNumberNational],
      inputFormatters: [
        FilteringTextInputFormatter.digitsOnly,
        LengthLimitingTextInputFormatter(10),
      ],
      decoration: InputDecoration(
        labelText: l10n.phoneLabel,
        prefixText: '+91 ',
        helperText: l10n.phoneHint,
        errorText: errorText,
      ),
      validator: (value) =>
          toE164India(value ?? '') == null ? l10n.phoneInvalid : null,
      onFieldSubmitted: onSubmitted,
    );
  }
}

class OtpField extends StatelessWidget {
  const OtpField({
    super.key,
    required this.controller,
    required this.helper,
    this.errorText,
    this.label,
  });

  final TextEditingController controller;
  final String helper;
  final String? errorText;

  /// Defaults to "Verification code".
  final String? label;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return TextFormField(
      controller: controller,
      keyboardType: TextInputType.number,
      autofillHints: const [AutofillHints.oneTimeCode],
      inputFormatters: [
        FilteringTextInputFormatter.digitsOnly,
        LengthLimitingTextInputFormatter(6),
      ],
      style: const TextStyle(fontSize: 22, letterSpacing: 6),
      decoration: InputDecoration(
        labelText: label ?? l10n.codeLabel,
        helperText: helper,
        errorText: errorText,
      ),
      validator: (value) =>
          RegExp(r'^\d{6}$').hasMatch(value ?? '') ? null : l10n.codeInvalid,
    );
  }
}

/// "Resend code", enabled once the server's cool-down has passed.
class ResendButton extends StatefulWidget {
  const ResendButton({
    super.key,
    required this.availableAt,
    required this.onPressed,
    this.label,
  });

  final DateTime availableAt;
  final VoidCallback? onPressed;

  /// Defaults to "Resend code".
  final String? label;

  @override
  State<ResendButton> createState() => _ResendButtonState();
}

class _ResendButtonState extends State<ResendButton> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final remaining = widget.availableAt.difference(DateTime.now()).inSeconds;
    if (remaining > 0) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Text(
          context.l10n.resendIn(remaining),
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
      );
    }
    return TextButton(
      onPressed: widget.onPressed,
      child: Text(widget.label ?? context.l10n.resendCode),
    );
  }
}

/// A new password and its confirmation (D-16: every account has a password).
/// Length follows the server's `password_min_length`; the server still runs
/// its full password checks and reports problems through [errorText].
class NewPasswordFields extends StatelessWidget {
  const NewPasswordFields({
    super.key,
    required this.password,
    required this.confirm,
    required this.label,
    this.minLength = 10,
    this.errorText,
  });

  final TextEditingController password;
  final TextEditingController confirm;
  final String label;
  final int minLength;
  final String? errorText;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextFormField(
          key: const ValueKey('new-password'),
          controller: password,
          obscureText: true,
          autofillHints: const [AutofillHints.newPassword],
          decoration: InputDecoration(
            labelText: label,
            helperText: l10n.passwordRules(minLength),
            helperMaxLines: 3,
            errorText: errorText,
            errorMaxLines: 3,
          ),
          validator: (v) => (v ?? '').length < minLength
              ? l10n.passwordTooShort(minLength)
              : null,
        ),
        const SizedBox(height: 16),
        TextFormField(
          key: const ValueKey('confirm-password'),
          controller: confirm,
          obscureText: true,
          autofillHints: const [AutofillHints.newPassword],
          decoration: InputDecoration(labelText: l10n.confirmPassword),
          validator: (v) => v != password.text ? l10n.passwordMismatch : null,
        ),
      ],
    );
  }
}
