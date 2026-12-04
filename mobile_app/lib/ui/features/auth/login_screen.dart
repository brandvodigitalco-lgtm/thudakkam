import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/router.dart';
import '../../core/widgets.dart';
import 'login_view_model.dart';

/// Sign-in (D-16): mobile number or email + password, then the code sent to
/// the registered mobile.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  LoginViewModel get _vm => ref.read(loginViewModelProvider.notifier);

  void _submitCredentials() {
    if (_formKey.currentState!.validate()) {
      _vm.submitCredentials(_identifier.text, _password.text);
    }
  }

  void _submitCode() {
    if (_formKey.currentState!.validate()) _vm.verify(_code.text);
  }

  void _startOver() {
    _code.clear();
    _password.clear();
    _vm.startOver();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(loginViewModelProvider);
    final onCode = state.step == LoginStep.code;

    // Back on the credentials step after a failed attempt: the password must
    // be typed again.
    ref.listen(loginViewModelProvider, (previous, next) {
      if (previous?.step == LoginStep.code &&
          next.step == LoginStep.credentials) {
        _code.clear();
        _password.clear();
      }
    });

    return AppPage(
      showBack: true,
      onBack: () => onCode ? _startOver() : context.go(Routes.welcome),
      children: [
        PageHeading(
          onCode ? l10n.codeLabel : l10n.signInTitle,
          subtitle: onCode ? null : l10n.signInSubtitle,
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
              children: [
                if (!onCode) ...[
                  TextFormField(
                    key: const ValueKey('identifier'),
                    controller: _identifier,
                    keyboardType: TextInputType.emailAddress,
                    autocorrect: false,
                    autofillHints: const [
                      AutofillHints.username,
                      AutofillHints.telephoneNumber,
                      AutofillHints.email,
                    ],
                    textInputAction: TextInputAction.next,
                    decoration: InputDecoration(
                      labelText: l10n.identifierLabel,
                      helperText: l10n.identifierHint,
                      helperMaxLines: 2,
                    ),
                    validator: (v) => (v ?? '').trim().isEmpty
                        ? l10n.identifierRequired
                        : null,
                  ),
                  const SizedBox(height: 16),
                  TextFormField(
                    key: const ValueKey('password'),
                    controller: _password,
                    obscureText: true,
                    autofillHints: const [AutofillHints.password],
                    decoration: InputDecoration(labelText: l10n.passwordLabel),
                    validator: (v) =>
                        (v ?? '').isEmpty ? l10n.passwordRequired : null,
                    onFieldSubmitted: (_) => _submitCredentials(),
                  ),
                  const SizedBox(height: 20),
                  BusyButton(
                    label: l10n.continueLabel,
                    busy: state.busy,
                    onPressed: _submitCredentials,
                  ),
                  TextButton(
                    onPressed: () => context.go(Routes.forgotPassword),
                    child: Text(l10n.forgotPassword),
                  ),
                ] else ...[
                  OtpField(
                    controller: _code,
                    helper: l10n.codeHint(state.phoneHint),
                  ),
                  const SizedBox(height: 20),
                  BusyButton(
                    label: l10n.signIn,
                    busy: state.busy,
                    onPressed: _submitCode,
                  ),
                  if (state.resendAvailableAt != null)
                    ResendButton(
                      availableAt: state.resendAvailableAt!,
                      onPressed: _vm.resend,
                    ),
                  TextButton(
                    onPressed: _startOver,
                    child: Text(l10n.startOver),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 24),
        Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(l10n.noAccount),
            TextButton(
              onPressed: () => context.go(Routes.register),
              child: Text(l10n.createAccount),
            ),
          ],
        ),
      ],
    );
  }
}
