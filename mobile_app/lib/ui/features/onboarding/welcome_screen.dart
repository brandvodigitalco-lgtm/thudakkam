import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/providers.dart';
import '../../../app/router.dart';
import '../../core/widgets.dart';

class WelcomeScreen extends ConsumerWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final expired = ref.watch(sessionProvider.select((s) => s.expired));
    return AppPage(
      children: [
        if (expired) MessageBanner(l10n.errorSessionExpired),
        Image.asset(
          'assets/brand/logo-stacked.png',
          height: 200,
          semanticLabel: l10n.appName,
        ),
        const SizedBox(height: 24),
        Semantics(
          header: true,
          child: Text(
            l10n.tagline,
            textAlign: TextAlign.center,
            style: theme.textTheme.titleLarge?.copyWith(
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        const SizedBox(height: 12),
        Text(
          l10n.welcomeIntro,
          textAlign: TextAlign.center,
          style: theme.textTheme.bodyLarge?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: 32),
        FilledButton(
          onPressed: () => context.go(Routes.register),
          child: Text(l10n.createAccount),
        ),
        const SizedBox(height: 12),
        OutlinedButton(
          onPressed: () => context.go(Routes.login),
          child: Text(l10n.signIn),
        ),
      ],
    );
  }
}
