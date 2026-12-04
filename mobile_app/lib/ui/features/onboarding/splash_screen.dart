import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/providers.dart';
import '../../core/widgets.dart';

/// Shown while the stored session is restored. The router moves on as soon as
/// the session state is known; if the server cannot be reached, offers a retry
/// (stored tokens are kept, so the user is not signed out by being offline).
class SplashScreen extends ConsumerWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final failed = ref.watch(
      sessionProvider.select((s) => s.status == SessionStatus.restoreFailed),
    );
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Image.asset(
                  'assets/brand/logo-stacked.png',
                  width: 220,
                  semanticLabel: context.l10n.appName,
                ),
                const SizedBox(height: 32),
                if (failed) ...[
                  MessageBanner(
                    context.l10n.errorNetwork,
                    tone: BannerTone.error,
                  ),
                  FilledButton(
                    onPressed: () =>
                        ref.read(sessionProvider.notifier).restore(),
                    child: Text(context.l10n.retry),
                  ),
                ] else
                  Semantics(
                    label: context.l10n.loading,
                    child: const CircularProgressIndicator(),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
