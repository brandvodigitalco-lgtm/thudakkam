import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/providers.dart';
import '../../../app/theme/brand_tokens.g.dart';

/// First launch: choose English or Malayalam. Both languages are shown at once
/// because the user has not chosen yet.
class LanguageScreen extends ConsumerWidget {
  const LanguageScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    Widget option(String code, String label, String hint) => Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: OutlinedButton(
        key: ValueKey('language-$code'),
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(72),
          alignment: Alignment.centerLeft,
          padding: const EdgeInsets.symmetric(horizontal: 20),
        ),
        onPressed: () => ref.read(localeProvider.notifier).select(code),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w600),
            ),
            Text(
              hint,
              style: TextStyle(
                fontSize: 14,
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 480),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Image.asset(
                    'assets/brand/logo-stacked.png',
                    height: 180,
                    semanticLabel: 'THUDAKKAM',
                  ),
                  const SizedBox(height: 32),
                  Semantics(
                    header: true,
                    child: Text(
                      'Choose your language\nനിങ്ങളുടെ ഭാഷ തിരഞ്ഞെടുക്കുക',
                      textAlign: TextAlign.center,
                      style: theme.textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: theme.brightness == Brightness.light
                            ? BrandColors.maroon900
                            : null,
                        height: 1.6,
                      ),
                    ),
                  ),
                  const SizedBox(height: 24),
                  option('en', 'English', 'Continue in English'),
                  option('ml', 'മലയാളം', 'മലയാളത്തിൽ തുടരുക'),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
