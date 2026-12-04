import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/config.dart';
import '../../../app/providers.dart';
import '../../../app/theme/brand_tokens.g.dart';
import '../../../domain/models.dart';
import '../../../domain/phone.dart';
import '../../core/widgets.dart';
import 'account_view_model.dart';

class AccountScreen extends ConsumerWidget {
  const AccountScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(sessionProvider.select((s) => s.me));
    if (me == null) {
      return const SizedBox.shrink(); // the router is about to leave
    }
    final l10n = context.l10n;
    final theme = Theme.of(context);

    return AppPage(
      title: l10n.accountTitle,
      children: [
        PageHeading(l10n.welcomeName(me.fullName)),
        Wrap(
          spacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              '${l10n.accountTypeLabel}:',
              style: TextStyle(color: theme.colorScheme.onSurfaceVariant),
            ),
            if (me.isCandidate) _Chip(l10n.roleCandidate),
            if (me.isGuardian) _Chip(l10n.roleGuardian),
          ],
        ),
        const SizedBox(height: 16),
        MessageBanner(
          me.isGuardian
              ? '${l10n.nextRelease}\n${l10n.guardianNote}'
              : l10n.nextRelease,
        ),
        _DetailsCard(me: me),
        const SizedBox(height: 16),
        _ContactCard(me: me),
        const SizedBox(height: 16),
        const _SessionsCard(),
        const SizedBox(height: 24),
        OutlinedButton.icon(
          icon: const Icon(Icons.logout),
          onPressed: () => ref.read(sessionProvider.notifier).signOut(),
          label: Text(l10n.signOut),
        ),
      ],
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip(this.label);

  final String label;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
    decoration: BoxDecoration(
      color: BrandColors.gold50,
      border: Border.all(color: BrandColors.gold200),
      borderRadius: BorderRadius.circular(BrandRadius.pill),
    ),
    child: Text(
      label,
      style: const TextStyle(
        color: BrandColors.ink,
        fontSize: 14,
        fontWeight: FontWeight.w600,
      ),
    ),
  );
}

class _DetailsCard extends ConsumerStatefulWidget {
  const _DetailsCard({required this.me});

  final Me me;

  @override
  ConsumerState<_DetailsCard> createState() => _DetailsCardState();
}

class _DetailsCardState extends ConsumerState<_DetailsCard> {
  final _formKey = GlobalKey<FormState>();
  late final _name = TextEditingController(text: widget.me.fullName);
  late String _language = widget.me.preferredLanguage;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(detailsViewModelProvider);
    return SectionCard(
      title: l10n.details,
      children: [
        if (state.saved)
          MessageBanner(l10n.detailsSaved, tone: BannerTone.success),
        if (state.error != null && state.nameError == null)
          MessageBanner(
            errorMessage(context, state.error!),
            tone: BannerTone.error,
          ),
        Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextFormField(
                controller: _name,
                textCapitalization: TextCapitalization.words,
                decoration: InputDecoration(
                  labelText: l10n.fullName,
                  errorText: state.nameError,
                ),
                validator: (v) =>
                    (v ?? '').trim().length < 2 ? l10n.fullNameInvalid : null,
              ),
              const SizedBox(height: 16),
              DropdownButtonFormField<String>(
                initialValue: _language,
                decoration: InputDecoration(labelText: l10n.preferredLanguage),
                items: [
                  DropdownMenuItem(
                    value: 'en',
                    child: Text(l10n.languageEnglish),
                  ),
                  DropdownMenuItem(
                    value: 'ml',
                    child: Text(l10n.languageMalayalam),
                  ),
                ],
                onChanged: (v) => setState(() => _language = v ?? _language),
              ),
              const SizedBox(height: 16),
              Align(
                alignment: Alignment.centerLeft,
                child: BusyButton(
                  label: l10n.save,
                  busy: state.busy,
                  onPressed: () {
                    if (!_formKey.currentState!.validate()) return;
                    ref
                        .read(detailsViewModelProvider.notifier)
                        .save(
                          fullName: _name.text,
                          preferredLanguage: _language,
                        );
                  },
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _ContactCard extends ConsumerWidget {
  const _ContactCard({required this.me});

  final Me me;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final muted = TextStyle(
      color: theme.colorScheme.onSurfaceVariant,
      fontSize: 14,
    );
    final language = ref.watch(localeProvider)?.languageCode ?? 'en';
    return SectionCard(
      title: l10n.phoneLabel,
      children: [
        Text(formatIndianPhone(me.phone), style: theme.textTheme.bodyLarge),
        Text(l10n.phoneFixed, style: muted),
        const SizedBox(height: 16),
        Semantics(
          header: true,
          child: Text(l10n.email, style: theme.textTheme.titleSmall),
        ),
        const SizedBox(height: 4),
        Wrap(
          spacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(me.email, style: theme.textTheme.bodyLarge),
            if (!me.emailVerified)
              Text(
                l10n.emailUnverified,
                style: const TextStyle(
                  color: BrandColors.warning,
                  fontSize: 14,
                ),
              ),
          ],
        ),
        const SizedBox(height: 12),
        Text(l10n.manageOnWeb, style: muted),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            icon: const Icon(Icons.open_in_new, size: 18),
            onPressed: () => openExternal(
              context,
              '${AppConfig.portalUrl}/$language/account',
            ),
            label: Text(l10n.openWebPortal),
          ),
        ),
      ],
    );
  }
}

class _SessionsCard extends ConsumerWidget {
  const _SessionsCard();

  Future<void> _confirmSignOutAll(BuildContext context, WidgetRef ref) async {
    final l10n = context.l10n;
    final ok = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.signOutAll),
        content: Text(l10n.signOutAllConfirm),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(l10n.cancel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(l10n.confirm),
          ),
        ],
      ),
    );
    if (ok == true) {
      await ref.read(sessionsViewModelProvider.notifier).signOutEverywhere();
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final sessions = ref.watch(sessionsViewModelProvider);
    final locale = Localizations.localeOf(context).toLanguageTag();
    final format = DateFormat.yMMMd(locale).add_jm();

    return SectionCard(
      title: l10n.sessionsTitle,
      children: [
        Text(
          l10n.sessionsIntro,
          style: TextStyle(color: theme.colorScheme.onSurfaceVariant),
        ),
        const SizedBox(height: 8),
        switch (sessions) {
          AsyncData(:final value) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final s in value)
                _SessionRow(
                  session: s,
                  lastActive: l10n.lastActive(
                    format.format(s.lastUsedAt.toLocal()),
                  ),
                ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton(
                  onPressed: () => _confirmSignOutAll(context, ref),
                  child: Text(l10n.signOutAll),
                ),
              ),
            ],
          ),
          AsyncError(:final error) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              MessageBanner(
                errorMessage(context, error),
                tone: BannerTone.error,
              ),
              OutlinedButton(
                onPressed: () => ref.invalidate(sessionsViewModelProvider),
                child: Text(l10n.retry),
              ),
            ],
          ),
          _ => Padding(
            padding: const EdgeInsets.all(16),
            child: Center(
              child: Semantics(
                label: l10n.loading,
                child: const CircularProgressIndicator(),
              ),
            ),
          ),
        },
      ],
    );
  }
}

/// One signed-in device. The sign-out button sits under the details so long
/// labels (Malayalam) never squeeze the device name on narrow phones.
class _SessionRow extends ConsumerWidget {
  const _SessionRow({required this.session, required this.lastActive});

  final DeviceSession session;
  final String lastActive;

  Future<void> _revoke(BuildContext context, WidgetRef ref) async {
    final messenger = ScaffoldMessenger.of(context);
    final fallback = context.l10n.deviceSignedOut;
    try {
      final message = await ref
          .read(sessionsViewModelProvider.notifier)
          .revoke(session.id);
      messenger.showSnackBar(
        SnackBar(content: Text(message.isEmpty ? fallback : message)),
      );
    } catch (e) {
      if (context.mounted) {
        messenger.showSnackBar(
          SnackBar(content: Text(errorMessage(context, e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 12),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: theme.colorScheme.outline)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                session.deviceName.isEmpty
                    ? l10n.unknownDevice
                    : session.deviceName,
                style: theme.textTheme.bodyLarge?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
              if (session.current) _Chip(l10n.thisDevice),
            ],
          ),
          const SizedBox(height: 2),
          Text(
            [lastActive, ?session.ip].join(' · '),
            style: TextStyle(
              color: theme.colorScheme.onSurfaceVariant,
              fontSize: 14,
            ),
          ),
          if (!session.current)
            TextButton(
              style: TextButton.styleFrom(padding: EdgeInsets.zero),
              onPressed: () => _revoke(context, ref),
              child: Text(l10n.signOutDevice),
            ),
        ],
      ),
    );
  }
}
