import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/providers.dart';
import '../../../app/router.dart';
import '../../core/widgets.dart';
import 'reset_password_view_model.dart';

class ResetPasswordScreen extends ConsumerStatefulWidget {
  const ResetPasswordScreen({super.key});

  @override
  ConsumerState<ResetPasswordScreen> createState() =>
      _ResetPasswordScreenState();
}

class _ResetPasswordScreenState extends ConsumerState<ResetPasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  final _identifier = TextEditingController();
  final _smsCode = TextEditingController();
  final _emailCode = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();

  @override
  void dispose() {
    for (final c in [_identifier, _smsCode, _emailCode, _password, _confirm]) {
      c.dispose();
    }
    super.dispose();
  }

  ResetPasswordViewModel get _vm =>
      ref.read(resetPasswordViewModelProvider.notifier);

  void _submit(ResetStep step) {
    if (!_formKey.currentState!.validate()) return;
    switch (step) {
      case ResetStep.identifier:
        _vm.requestCodes(_identifier.text);
      case ResetStep.codes:
        _vm.reset(
          smsCode: _smsCode.text,
          emailCode: _emailCode.text,
          newPassword: _password.text,
        );
      case ResetStep.done:
        break;
    }
  }

  void _startOver() {
    for (final c in [_smsCode, _emailCode, _password, _confirm]) {
      c.clear();
    }
    _vm.startOver();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(resetPasswordViewModelProvider);
    final minLength =
        ref.watch(authConfigProvider).value?.passwordMinLength ?? 10;

    final body = switch (state.step) {
      ResetStep.identifier => <Widget>[
        TextFormField(
          key: const ValueKey('identifier'),
          controller: _identifier,
          keyboardType: TextInputType.emailAddress,
          autocorrect: false,
          autofillHints: const [AutofillHints.username],
          decoration: InputDecoration(
            labelText: l10n.identifierLabel,
            helperText: l10n.identifierHint,
            helperMaxLines: 2,
          ),
          validator: (v) =>
              (v ?? '').trim().isEmpty ? l10n.identifierRequired : null,
          onFieldSubmitted: (_) => _submit(ResetStep.identifier),
        ),
        const SizedBox(height: 20),
        BusyButton(
          label: l10n.resetSendCodes,
          busy: state.busy,
          onPressed: () => _submit(ResetStep.identifier),
        ),
      ],
      ResetStep.codes => <Widget>[
        OtpField(
          key: const ValueKey('sms-code'),
          controller: _smsCode,
          label: l10n.smsCodeLabel,
          helper: l10n.smsCodeHint,
        ),
        const SizedBox(height: 16),
        OtpField(
          key: const ValueKey('email-code'),
          controller: _emailCode,
          label: l10n.emailCodeLabel,
          helper: l10n.emailCodeHint,
        ),
        const SizedBox(height: 16),
        NewPasswordFields(
          password: _password,
          confirm: _confirm,
          label: l10n.newPassword,
          minLength: minLength,
          errorText: state.passwordError,
        ),
        const SizedBox(height: 20),
        BusyButton(
          label: l10n.resetSubmit,
          busy: state.busy,
          onPressed: () => _submit(ResetStep.codes),
        ),
        if (state.resendAvailableAt != null)
          ResendButton(
            availableAt: state.resendAvailableAt!,
            onPressed: _vm.resend,
            label: l10n.resendCodes,
          ),
        TextButton(onPressed: _startOver, child: Text(l10n.startOver)),
      ],
      ResetStep.done => <Widget>[
        MessageBanner(
          state.message.isNotEmpty ? state.message : l10n.resetDone,
          tone: BannerTone.success,
        ),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: () => context.go(Routes.login),
          child: Text(l10n.backToSignIn),
        ),
      ],
    };

    return AppPage(
      showBack: true,
      onBack: () => state.step == ResetStep.codes
          ? _startOver()
          : context.go(Routes.login),
      children: [
        PageHeading(
          l10n.resetTitle,
          subtitle: switch (state.step) {
            ResetStep.identifier => l10n.resetIntro,
            ResetStep.codes => l10n.resetCodesIntro,
            ResetStep.done => null,
          },
        ),
        if (state.error != null)
          MessageBanner(
            errorMessage(context, state.error!),
            tone: BannerTone.error,
          ),
        Form(
          key: _formKey,
          child: AutofillGroup(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: body,
            ),
          ),
        ),
      ],
    );
  }
}
