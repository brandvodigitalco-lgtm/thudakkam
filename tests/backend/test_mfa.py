"""Privileged roles must complete TOTP MFA before any admin access."""

from authentication.models import MFADevice, UserSession

from .conftest import last_code, make_user, totp_now


def otp_login(api, user):
    api.post("/api/v1/auth/send-otp/", {"phone": user.phone, "purpose": "login"}, format="json")
    return api.post(
        "/api/v1/auth/login/", {"phone": user.phone, "code": last_code(user.phone)}, format="json"
    )


def enrol(api, user):
    challenge = otp_login(api, user).json()["data"]["challenge"]
    setup = api.post("/api/v1/auth/mfa/setup/", {"challenge": challenge}, format="json")
    assert setup.status_code == 200
    assert setup.json()["data"]["otpauth_uri"].startswith("otpauth://totp/THUDAKKAM")
    res = api.post(
        "/api/v1/auth/mfa/confirm/", {"challenge": challenge, "code": totp_now(user)}, format="json"
    )
    assert res.status_code == 200, res.json()
    return res.json()["data"]


def test_first_admin_login_requires_mfa_setup_and_issues_no_tokens(api):
    admin = make_user("moderator")
    res = otp_login(api, admin)
    data = res.json()["data"]
    assert data["mfa_setup_required"] is True and "tokens" not in data
    assert not UserSession.objects.filter(user=admin).exists()


def test_enrolment_issues_mfa_session_and_recovery_codes(api):
    admin = make_user("moderator")
    data = enrol(api, admin)
    assert len(data["recovery_codes"]) == 8
    session = UserSession.objects.get(id=data["tokens"]["session_id"])
    assert {"otp", "mfa", "totp"} <= set(session.amr)
    device = MFADevice.objects.get(user=admin)
    assert device.confirmed_at and data["recovery_codes"][0] not in str(device.recovery_code_hashes)


def test_challenge_cannot_be_reused_after_confirm(api):
    admin = make_user("moderator")
    challenge = otp_login(api, admin).json()["data"]["challenge"]
    api.post("/api/v1/auth/mfa/setup/", {"challenge": challenge}, format="json")
    api.post("/api/v1/auth/mfa/confirm/", {"challenge": challenge, "code": totp_now(admin)}, format="json")
    again = api.post(
        "/api/v1/auth/mfa/confirm/", {"challenge": challenge, "code": totp_now(admin, 1)}, format="json"
    )
    assert again.status_code == 401
    assert again.json()["error"]["code"] == "mfa_challenge_invalid"


def test_subsequent_login_requires_totp(api):
    admin = make_user("support_admin")
    enrol(api, admin)
    data = otp_login(api, admin).json()["data"]
    assert data["mfa_required"] is True
    wrong = api.post(
        "/api/v1/auth/mfa/verify/", {"challenge": data["challenge"], "code": "000000"}, format="json"
    )
    assert wrong.json()["error"]["code"] == "mfa_code_invalid"
    ok = api.post(
        "/api/v1/auth/mfa/verify/",
        {"challenge": data["challenge"], "code": totp_now(admin, 1)},
        format="json",
    )
    assert ok.status_code == 200


def test_totp_replay_rejected(api):
    admin = make_user("support_admin")
    enrol(api, admin)
    used = totp_now(admin)  # already used during enrolment
    data = otp_login(api, admin).json()["data"]
    res = api.post("/api/v1/auth/mfa/verify/", {"challenge": data["challenge"], "code": used}, format="json")
    assert res.status_code == 400


def test_recovery_code_is_single_use(api):
    admin = make_user("finance_admin")
    codes = enrol(api, admin)["recovery_codes"]
    for expected in (200, 400):
        data = otp_login(api, admin).json()["data"]
        res = api.post(
            "/api/v1/auth/mfa/verify/",
            {"challenge": data["challenge"], "recovery_code": codes[0]},
            format="json",
        )
        assert res.status_code == expected


def test_setup_challenge_cannot_be_used_for_verify(api):
    admin = make_user("moderator")
    challenge = otp_login(api, admin).json()["data"]["challenge"]
    res = api.post("/api/v1/auth/mfa/verify/", {"challenge": challenge, "code": "123456"}, format="json")
    assert res.status_code == 401


def test_admin_api_rejects_session_without_mfa():
    from .conftest import client_for

    admin = make_user("super_admin")
    res = client_for(admin, amr=("otp",)).get("/api/v1/admin/dashboard/")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "mfa_required"
