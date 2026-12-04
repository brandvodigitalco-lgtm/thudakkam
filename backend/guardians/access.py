"""Delegated-access check for guardians (SECURITY_ARCHITECTURE §5).

Every guardian request that touches candidate data calls `authorize()`. It re-reads the
relationship and the permission row from the database on every call — there is no cache — so
a revocation takes effect on the very next request. The five conditions:

1. the actor holds the guardian role and is active;
2. the relationship exists and belongs to the actor (otherwise 404: no existence leak);
3. the relationship is active and the candidate's account is active (`delegation_inactive`);
4. an active (unrevoked) grant exists for the requested scope (`permission_missing`);
5. for section-limited scopes, the requested sections are inside the grant (`action_out_of_scope`).

Candidate-only actions (accepting/declining interests, privacy settings, consent decisions,
credentials, verification, account deletion, contact sharing, private conversations) have
no scope at all, so no grant can ever enable them.
"""

from dataclasses import dataclass

from django.http import Http404
from django.utils.translation import gettext_lazy as _

from candidates.models import CandidateProfile
from core.exceptions import Forbidden
from guardians.models import CandidateGuardian, GuardianPermission

CANDIDATE_ONLY_ACTIONS = frozenset(
    {
        "respond_to_interest",
        "change_privacy_settings",
        "manage_consent",
        "change_credentials",
        "verification",
        "delete_account",
        "share_contact_details",
        "read_conversations",
    }
)


@dataclass
class Delegation:
    relationship: CandidateGuardian
    permission: GuardianPermission | None

    @property
    def profile(self) -> CandidateProfile:
        return self.relationship.candidate_profile


def active_scopes(relationship: CandidateGuardian) -> dict[str, GuardianPermission]:
    return {p.scope: p for p in relationship.permissions.filter(revoked_at__isnull=True)}


def authorize(user, relationship_id, scope: str | None = None, *, sections=None) -> Delegation:
    if scope in CANDIDATE_ONLY_ACTIONS:
        raise Forbidden(_("Only the candidate can do this."), code="candidate_only")
    if not (user and user.is_authenticated and user.status == "active" and user.has_role("guardian")):
        raise Forbidden(code="permission_denied")
    rel = (
        CandidateGuardian.objects.select_related("candidate_profile", "candidate_profile__owner_user")
        .filter(pk=relationship_id, guardian=user)
        .first()
    )
    if rel is None:
        raise Http404
    owner = rel.candidate_profile.owner_user
    if rel.status != CandidateGuardian.Status.ACTIVE or owner is None or owner.status != "active":
        raise Forbidden(_("This family link is no longer active."), code="delegation_inactive")
    if scope is None:
        return Delegation(rel, None)
    perm = GuardianPermission.objects.filter(relationship=rel, scope=scope, revoked_at__isnull=True).first()
    if perm is None:
        raise Forbidden(_("The candidate has not given you permission for this."), code="permission_missing")
    if sections is not None and perm.fields:
        outside = set(sections) - set(perm.fields)
        if outside:
            raise Forbidden(
                _("The candidate has not given you permission to edit these details."),
                code="action_out_of_scope",
                details={"sections": sorted(outside)},
            )
    return Delegation(rel, perm)
