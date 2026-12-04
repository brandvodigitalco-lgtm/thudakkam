import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../app/config.dart';
import '../../../app/providers.dart';
import '../../../app/router.dart';
import '../../../domain/models.dart';
import '../../../domain/phone.dart';
import '../../core/widgets.dart';
import 'register_view_model.dart';

final _emailPattern = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

class RegisterScreen extends ConsumerStatefulWidget {
  const RegisterScreen({super.key});

  @override
  ConsumerState<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends ConsumerState<RegisterScreen> {
  final _formKey = GlobalKey<FormState>();
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  AccountType? _accountType;
  String? _language;
  bool _adult = false;
  bool _terms = false;
  bool _showConsentErrors = false;

  @override
  void dispose() {
    for (final c in [_phone, _code, _name, _email, _password, _confirm]) {
      c.dispose();
    }
    super.dispose();
  }

  RegisterViewModel get _vm => ref.read(registerViewModelProvider.notifier);

  void _restart() {
    _code.clear();
    _vm.changeNumber();
  }

  void _submit(RegisterStep step) {
    final valid = _formKey.currentState!.validate();
    switch (step) {
      case RegisterStep.phone:
        if (valid) _vm.sendCode(_phone.text);
      case RegisterStep.code:
        if (valid) _vm.verifyCode(_code.text);
      case RegisterStep.details:
        setState(() => _showConsentErrors = true);
        if (!valid || !_adult || !_terms) return;
        _vm.submit(
          fullName: _name.text,
          email: _email.text,
          password: _password.text,
          accountType: _accountType!,
          preferredLanguage:
              _language ?? ref.read(localeProvider)?.languageCode ?? 'en',
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(registerViewModelProvider);
    final languageCode = ref.watch(localeProvider)?.languageCode ?? 'en';

    final body = switch (state.step) {
      RegisterStep.phone => <Widget>[
        PhoneField(
          controller: _phone,
          onSubmitted: (_) => _submit(RegisterStep.phone),
        ),
        const SizedBox(height: 20),
        BusyButton(
          label: l10n.sendCode,
          busy: state.busy,
          onPressed: () => _submit(RegisterStep.phone),
        ),
      ],
      RegisterStep.code => <Widget>[
        OtpField(
          controller: _code,
          helper: l10n.codeHint(formatIndianPhone(state.phone)),
        ),
        const SizedBox(height: 20),
        BusyButton(
          label: l10n.verify,
          busy: state.busy,
          onPressed: () => _submit(RegisterStep.code),
        ),
        if (state.resendAvailableAt != null)
          ResendButton(
            availableAt: state.resendAvailableAt!,
            onPressed: _vm.resend,
          ),
        TextButton(onPressed: _restart, child: Text(l10n.changeNumber)),
      ],
      RegisterStep.details => _details(context, state, languageCode),
    };

    return AppPage(
      showBack: true,
      onBack: state.step == RegisterStep.phone
          ? () => context.go(Routes.welcome)
          : _restart,
      children: [
        PageHeading(
          state.step == RegisterStep.details
              ? l10n.detailsTitle
              : l10n.registerTitle,
          subtitle: state.step == RegisterStep.details
              ? null
              : l10n.registerSubtitle,
        ),
        if (state.step == RegisterStep.details && state.error == null)
          MessageBanner(l10n.verified, tone: BannerTone.success),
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
        if (state.step != RegisterStep.details) ...[
          const SizedBox(height: 24),
          Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(l10n.haveAccount),
              TextButton(
                onPressed: () => context.go(Routes.login),
                child: Text(l10n.signIn),
              ),
            ],
          ),
        ],
      ],
    );
  }

  List<Widget> _details(
    BuildContext context,
    RegisterState state,
    String languageCode,
  ) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final errorStyle = TextStyle(color: theme.colorScheme.error, fontSize: 13);
    return [
      TextFormField(
        controller: _name,
        textCapitalization: TextCapitalization.words,
        autofillHints: const [AutofillHints.name],
        decoration: InputDecoration(
          labelText: l10n.fullName,
          errorText: state.fieldErrors['full_name'],
        ),
        validator: (v) =>
            (v ?? '').trim().length < 2 ? l10n.fullNameInvalid : null,
      ),
      const SizedBox(height: 16),
      TextFormField(
        controller: _email,
        keyboardType: TextInputType.emailAddress,
        autofillHints: const [AutofillHints.email],
        decoration: InputDecoration(
          labelText: l10n.email,
          helperText: l10n.emailHint,
          errorText: state.fieldErrors['email'],
        ),
        validator: (v) =>
            _emailPattern.hasMatch((v ?? '').trim()) ? null : l10n.emailInvalid,
      ),
      const SizedBox(height: 16),
      NewPasswordFields(
        password: _password,
        confirm: _confirm,
        label: l10n.createPassword,
        minLength: state.passwordMinLength,
        errorText: state.fieldErrors['password'],
      ),
      const SizedBox(height: 20),
      FormField<AccountType>(
        initialValue: _accountType,
        validator: (v) => v == null ? l10n.accountTypeRequired : null,
        builder: (field) => Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child: Text(l10n.accountType, style: theme.textTheme.titleSmall),
            ),
            RadioGroup<AccountType>(
              groupValue: _accountType,
              onChanged: (value) {
                setState(() => _accountType = value);
                field.didChange(value);
              },
              child: Column(
                children: [
                  RadioListTile<AccountType>(
                    value: AccountType.candidate,
                    contentPadding: EdgeInsets.zero,
                    title: Text(l10n.accountTypeCandidate),
                    subtitle: Text(l10n.accountTypeCandidateHint),
                  ),
                  RadioListTile<AccountType>(
                    value: AccountType.guardian,
                    contentPadding: EdgeInsets.zero,
                    title: Text(l10n.accountTypeGuardian),
                    subtitle: Text(l10n.accountTypeGuardianHint),
                  ),
                ],
              ),
            ),
            if (field.hasError) Text(field.errorText!, style: errorStyle),
            Text(l10n.brokerOnWeb, style: theme.textTheme.bodySmall),
          ],
        ),
      ),
      const SizedBox(height: 20),
      DropdownButtonFormField<String>(
        initialValue: _language ?? languageCode,
        decoration: InputDecoration(labelText: l10n.preferredLanguage),
        items: [
          DropdownMenuItem(value: 'en', child: Text(l10n.languageEnglish)),
          DropdownMenuItem(value: 'ml', child: Text(l10n.languageMalayalam)),
        ],
        onChanged: (v) => setState(() => _language = v),
      ),
      const SizedBox(height: 12),
      CheckboxListTile(
        value: _adult,
        contentPadding: EdgeInsets.zero,
        controlAffinity: ListTileControlAffinity.leading,
        title: Text(l10n.adultConfirm),
        subtitle: _showConsentErrors && !_adult
            ? Text(l10n.adultRequired, style: errorStyle)
            : null,
        onChanged: (v) => setState(() => _adult = v ?? false),
      ),
      CheckboxListTile(
        value: _terms,
        contentPadding: EdgeInsets.zero,
        controlAffinity: ListTileControlAffinity.leading,
        title: Text(l10n.termsAccept(state.termsVersion ?? '')),
        subtitle: _showConsentErrors && !_terms
            ? Text(
                state.fieldErrors['terms_version'] ?? l10n.termsRequired,
                style: errorStyle,
              )
            : null,
        onChanged: (v) => setState(() => _terms = v ?? false),
      ),
      Wrap(
        children: [
          TextButton(
            onPressed: () => openExternal(
              context,
              '${AppConfig.publicSiteUrl}/$languageCode/legal/terms',
            ),
            child: Text(l10n.readTerms),
          ),
          TextButton(
            onPressed: () => openExternal(
              context,
              '${AppConfig.publicSiteUrl}/$languageCode/legal/privacy',
            ),
            child: Text(l10n.readPrivacy),
          ),
        ],
      ),
      const SizedBox(height: 16),
      BusyButton(
        label: l10n.createAccount,
        busy: state.busy,
        onPressed: () => _submit(RegisterStep.details),
      ),
    ];
  }
}
