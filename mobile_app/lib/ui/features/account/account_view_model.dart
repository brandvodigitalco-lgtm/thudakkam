import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models.dart';

/// Signed-in devices for the current user.
class SessionsViewModel extends AsyncNotifier<List<DeviceSession>> {
  @override
  Future<List<DeviceSession>> build() =>
      ref.read(authRepositoryProvider).sessions();

  /// Signs out another device. Returns the server's confirmation message.
  Future<String> revoke(String id) async {
    final message = await ref.read(authRepositoryProvider).revokeSession(id);
    final current = state.value ?? const [];
    state = AsyncData([
      for (final s in current)
        if (s.id != id) s,
    ]);
    return message;
  }

  Future<void> signOutEverywhere() =>
      ref.read(sessionProvider.notifier).signOutEverywhere();
}

final sessionsViewModelProvider =
    AsyncNotifierProvider.autoDispose<SessionsViewModel, List<DeviceSession>>(
      SessionsViewModel.new,
    );

class DetailsState {
  const DetailsState({
    this.busy = false,
    this.error,
    this.nameError,
    this.saved = false,
  });

  final bool busy;
  final Object? error;
  final String? nameError;
  final bool saved;
}

/// Edits the name and preferred language shown on the account screen.
class DetailsViewModel extends Notifier<DetailsState> {
  @override
  DetailsState build() => const DetailsState();

  Future<void> save({
    required String fullName,
    required String preferredLanguage,
  }) async {
    if (state.busy) return;
    state = const DetailsState(busy: true);
    try {
      final me = await ref
          .read(authRepositoryProvider)
          .updateDetails(
            fullName: fullName.trim(),
            preferredLanguage: preferredLanguage,
          );
      ref.read(sessionProvider.notifier).updated(me);
      // The preferred language also becomes the app language on this device.
      await ref.read(localeProvider.notifier).select(me.preferredLanguage);
      state = const DetailsState(saved: true);
    } on ApiException catch (e) {
      state = DetailsState(error: e, nameError: e.field('full_name'));
    } catch (e) {
      state = DetailsState(error: e);
    }
  }
}

final detailsViewModelProvider =
    NotifierProvider.autoDispose<DetailsViewModel, DetailsState>(
      DetailsViewModel.new,
    );
