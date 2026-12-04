import 'package:shared_preferences/shared_preferences.dart';

/// Remembers the language chosen on first launch. Not sensitive, so it uses
/// plain preferences rather than secure storage.
abstract interface class LanguageStore {
  /// The saved language code ('en' or 'ml'), or null before the first choice.
  String? get current;
  Future<void> save(String code);
}

class PrefsLanguageStore implements LanguageStore {
  PrefsLanguageStore._(this._prefs);

  static const _key = 'th.language';
  final SharedPreferencesWithCache _prefs;

  static Future<PrefsLanguageStore> load() async {
    final prefs = await SharedPreferencesWithCache.create(
      cacheOptions: const SharedPreferencesWithCacheOptions(allowList: {_key}),
    );
    return PrefsLanguageStore._(prefs);
  }

  @override
  String? get current => _prefs.getString(_key);

  @override
  Future<void> save(String code) => _prefs.setString(_key, code);
}

class MemoryLanguageStore implements LanguageStore {
  MemoryLanguageStore([this.current]);

  @override
  String? current;

  @override
  Future<void> save(String code) async => current = code;
}
