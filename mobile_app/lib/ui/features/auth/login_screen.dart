import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/router.dart';
import '../../../domain/phone.dart';
import '../../core/widgets.dart';
import 'login_view_model.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _password = TextEditingController();

  @override
  void dispose() {
    _phone.dispose();
    _code.dispose();
    _password.dispose();
    super.dispose();
  }

  LoginViewModel get _vm => ref.read(loginViewModelProvider.notifier);

  void _submitPhone() {
    if (_formKey.currentState!.validate()) _vm.sendCode(_phone.text);
  }

  void _submitCode() {
    if (_formKey.currentState!.validate()) {
      _vm.verify(_code.text, password: _password.text);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(loginViewModelProvider);
    final onCode = state.step == LoginStep.code;

    return AppPage(
      showBack: true,
      onBack: () {
        if (onCode) {
          _code.clear();
          _password.clear();
          _vm.changeNumber();
        } else {
          context.go(Routes.welcome);
        }
      },
      children: [
        PageHeading(l10n.signInTitle, subtitle: l10n.signInSubtitle),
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
                  PhoneField(
                    controller: _phone,
                    onSubmitted: (_) => _submitPhone(),
                  ),
                  const SizedBox(height: 20),
                  BusyButton(
                    label: l10n.sendCode,
                    busy: state.busy,
                    onPressed: _submitPhone,
                  ),
                ] else ...[
                  OtpField(
                    controller: _code,
                    helper: l10n.codeHint(formatIndianPhone(state.phone)),
                  ),
                  if (state.passwordNeeded) ...[
                    const SizedBox(height: 16),
                    TextFormField(
                      key: const ValueKey('password'),
                      controller: _password,
                      obscureText: true,
                      autofillHints: const [AutofillHints.password],
                      decoration: InputDecoration(
                        labelText: l10n.passwordLabel,
                        helperText: l10n.passwordHint,
                      ),
                      validator: (v) =>
                          (v ?? '').isEmpty ? l10n.passwordRequired : null,
                    ),
                  ],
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
                    onPressed: () {
                      _code.clear();
                      _password.clear();
                      _vm.changeNumber();
                    },
                    child: Text(l10n.changeNumber),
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
