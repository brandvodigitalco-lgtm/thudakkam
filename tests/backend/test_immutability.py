"""Audit logs and consent records are append-only."""

import uuid

import pytest

from core.audit import audit
from core.models import AuditLog, ConsentRecord, ImmutableRecordError

from .conftest import make_user


def test_audit_log_cannot_be_updated_or_deleted():
    user = make_user()
    audit("test.event", actor=user, target=user)
    entry = AuditLog.objects.get(action="test.event")
    entry.action = "tampered"
    with pytest.raises(ImmutableRecordError):
        entry.save()
    with pytest.raises(ImmutableRecordError):
        entry.delete()
    with pytest.raises(ImmutableRecordError):
        AuditLog.objects.filter(id=entry.id).update(action="tampered")
    with pytest.raises(ImmutableRecordError):
        AuditLog.objects.filter(id=entry.id).delete()


def test_audit_redacts_secrets():
    user = make_user()
    audit("test.redact", actor=user, after={"password": "x", "code": "123456", "token": "t", "name": "ok"})
    after = AuditLog.objects.get(action="test.redact").after
    assert after["name"] == "ok"
    assert all(after[k] != v for k, v in {"password": "x", "code": "123456", "token": "t"}.items())


def test_consent_record_is_immutable():
    user = make_user()
    record = ConsentRecord.objects.create(
        candidate_profile_id=uuid.uuid4(),
        actor=user,
        grantee_type=ConsentRecord.GranteeType.choices[0][0],
        grantee_id=uuid.uuid4(),
        action=ConsentRecord.Action.choices[0][0],
        scopes=["basic"],
        policy_version="2026-12-01",
    )
    record.scopes = ["everything"]
    with pytest.raises(ImmutableRecordError):
        record.save()
    with pytest.raises(ImmutableRecordError):
        record.delete()
    with pytest.raises(ImmutableRecordError):
        ConsentRecord.objects.filter(id=record.id).update(scopes=[])
