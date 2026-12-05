"""Delegated-access check for brokers (SECURITY_ARCHITECTURE §5, SEC-08.01).

Every broker request that touches candidate data calls `authorize()`. It re-reads the broker
profile, the client link and the permission row from the database on every call (no cache),
so suspension or revocation applies on the very next request. Conditions:

1. the actor holds the broker_owner role and the account is active;
2. the broker profile is approved (`broker_not_approved` otherwise — pending, rejected,
   suspended and deactivated brokers are refused);
3. the client link exists and belongs to this broker (otherwise 404: no existence leak, and
   no broker can reach another broker's clients);
4. the link is active and the candidate's account is active (`delegation_inactive`);
5. an unrevoked grant exists for the requested scope (`permission_missing`), and for
   section-limited edits the sections are inside the grant (`action_out_of_scope`).

Candidate-only actions have no scope, so no grant can ever enable them for a broker.
"""

from dataclasses import dataclass

from django.http import Http404
from django.utils.translation import gettext_lazy as _

from brokers.models import BrokerClient, BrokerPermission, BrokerProfile
from candidates.models import CandidateProfile
from core.exceptions import Forbidden

CANDIDATE_ONLY_ACTIONS = frozenset(
    {
        "respond_to_interest",
        "change_privacy_settings",
        "manage_consent",
        "change_credentials",
        "verification",
        "approve_profile",
        "delete_account",
        "share_contact_details",
        "read_conversations",
    }
)


@dataclass
class BrokerDelegation:
    client: BrokerClient
    permission: BrokerPermission | None

    @property
    def profile(self) -> CandidateProfile:
        return self.client.candidate_profile


def require_broker_account(user) -> None:
    if not (user and user.is_authenticated and user.status == "active" and user.has_role("broker_owner")):
        raise Forbidden(code="permission_denied")


def require_approved_broker(user) -> BrokerProfile:
    require_broker_account(user)
    bp = BrokerProfile.objects.filter(user=user).first()
    if bp is None or bp.status != BrokerProfile.Status.APPROVED:
        raise Forbidden(
            _("Your broker account is not approved for this."),
            code="broker_not_approved",
            details={"status": bp.status if bp else BrokerProfile.Status.PENDING},
        )
    return bp


def active_scopes(client: BrokerClient) -> dict[str, BrokerPermission]:
    return {p.scope: p for p in client.permissions.filter(revoked_at__isnull=True)}


def authorize(user, client_id, scope: str | None = None, *, sections=None) -> BrokerDelegation:
    if scope in CANDIDATE_ONLY_ACTIONS:
        raise Forbidden(_("Only the candidate can do this."), code="candidate_only")
    require_approved_broker(user)
    client = (
        BrokerClient.objects.select_related("candidate_profile", "candidate_profile__owner_user")
        .filter(pk=client_id, broker=user)
        .first()
    )
    if client is None:
        raise Http404
    owner = client.candidate_profile.owner_user
    if client.status != BrokerClient.Status.ACTIVE or owner is None or owner.status != "active":
        raise Forbidden(_("This client link is no longer active."), code="delegation_inactive")
    if scope is None:
        return BrokerDelegation(client, None)
    perm = BrokerPermission.objects.filter(client=client, scope=scope, revoked_at__isnull=True).first()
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
    return BrokerDelegation(client, perm)
