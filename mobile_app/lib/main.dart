import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'app/app.dart';
import 'app/config.dart';
import 'app/providers.dart';
import 'data/services/language_store.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  AppConfig.validate();
  final languageStore = await PrefsLanguageStore.load();
  runApp(
    ProviderScope(
      // Failures are shown to the user with a retry button instead of being
      // retried silently in the background.
      retry: (_, _) => null,
      overrides: [languageStoreProvider.overrideWithValue(languageStore)],
      child: const ThudakkamApp(),
    ),
  );
}
