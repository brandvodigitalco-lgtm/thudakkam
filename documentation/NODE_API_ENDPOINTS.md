# Endpoint inventory for the Node.js API port

Generated from the Django OpenAPI schema (`manage.py spectacular`). Status: to do / ported / verified.

## auth (21)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `auth/config/` | ported |
| `POST` | `auth/email/change/` | ported, tested |
| `POST` | `auth/login/` | ported, tested |
| `POST` | `auth/login/resend/` | ported, tested |
| `POST` | `auth/login/verify/` | ported, tested |
| `POST` | `auth/logout/` | ported, tested |
| `POST` | `auth/logout-all/` | ported, tested |
| `GET` | `auth/me/` | ported, tested |
| `PATCH` | `auth/me/` | ported, tested |
| `POST` | `auth/mfa/confirm/` | ported, tested |
| `POST` | `auth/mfa/setup/` | ported, tested |
| `POST` | `auth/mfa/verify/` | ported, tested |
| `POST` | `auth/password/` | ported, tested |
| `POST` | `auth/password/reset/` | ported, tested |
| `POST` | `auth/password/reset/request/` | ported, tested |
| `POST` | `auth/refresh/` | ported, tested |
| `POST` | `auth/register/` | ported, tested |
| `POST` | `auth/send-otp/` | ported, tested |
| `GET` | `auth/sessions/` | ported, tested |
| `DELETE` | `auth/sessions/{session_id}/` | ported, tested |
| `POST` | `auth/verify-otp/` | ported, tested |

## account (7)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `account/appeals/` | ported, tested |
| `POST` | `account/appeals/` | ported, tested |
| `GET` | `account/deletion-request/` | ported, tested |
| `POST` | `account/deletion-request/` | ported, tested |
| `DELETE` | `account/deletion-request/` | ported, tested |
| `POST` | `account/export/` | ported, tested |
| `GET` | `account/restrictions/` | ported, tested |

## devices (2)

| Method | Path | Status |
| --- | --- | --- |
| `POST` | `devices/` | ported, tested |
| `DELETE` | `devices/{device_id}/` | ported, tested |

## reference (8)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `reference/communities/` | ported, tested |
| `GET` | `reference/countries/` | ported, tested |
| `GET` | `reference/languages/` | ported, tested |
| `GET` | `reference/locations/` | ported, tested |
| `GET` | `reference/nakshatras/` | ported, tested |
| `GET` | `reference/rashis/` | ported, tested |
| `GET` | `reference/religions/` | ported, tested |
| `GET` | `reference/sub-communities/` | ported, tested |

## i18n (1)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `i18n/{namespace}/` | ported, tested |

## cms (1)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `cms/pages/{slug}/` | ported, tested |

## candidate (64)

| Method | Path | Status |
| --- | --- | --- |
| `POST` | `candidate/blocks/` | ported, tested |
| `GET` | `candidate/brokers/` | ported, tested |
| `PUT` | `candidate/brokers/{client_id}/permissions/` | ported, tested |
| `DELETE` | `candidate/brokers/{client_id}/permissions/{scope}/` | ported, tested |
| `POST` | `candidate/brokers/{client_id}/revoke/` | ported, tested |
| `GET` | `candidate/brokers/activity/` | ported, tested |
| `GET` | `candidate/brokers/invitations/` | ported, tested |
| `POST` | `candidate/brokers/invitations/{invitation_id}/{decision}/` | ported, tested |
| `POST` | `candidate/brokers/invitations/resolve/` | ported, tested |
| `POST` | `candidate/brokers/report/{broker_id}/` | ported, tested |
| `GET` | `candidate/brokers/suggestions/` | ported, tested |
| `POST` | `candidate/brokers/suggestions/{suggestion_id}/{decision}/` | ported, tested |
| `GET` | `candidate/compare/` | ported, tested |
| `GET` | `candidate/connections/` | ported, tested |
| `POST` | `candidate/connections/{connection_id}/end/` | ported, tested |
| `GET` | `candidate/conversations/` | ported, tested |
| `GET` | `candidate/conversations/{conversation_id}/` | ported, tested |
| `POST` | `candidate/conversations/{conversation_id}/block/` | ported, tested |
| `GET` | `candidate/conversations/{conversation_id}/messages/` | ported, tested |
| `POST` | `candidate/conversations/{conversation_id}/messages/` | ported, tested |
| `POST` | `candidate/conversations/{conversation_id}/read/` | ported, tested |
| `POST` | `candidate/conversations/{conversation_id}/report/` | ported, tested |
| `GET` | `candidate/family/activity/` | ported, tested |
| `GET` | `candidate/family/guardians/` | ported, tested |
| `GET` | `candidate/family/guardians/{rel_id}/` | ported, tested |
| `PUT` | `candidate/family/guardians/{rel_id}/permissions/` | ported, tested |
| `DELETE` | `candidate/family/guardians/{rel_id}/permissions/{scope}/` | ported, tested |
| `POST` | `candidate/family/guardians/{rel_id}/revoke/` | ported, tested |
| `GET` | `candidate/family/invitations/` | ported, tested |
| `POST` | `candidate/family/invitations/{invitation_id}/{decision}/` | ported, tested |
| `POST` | `candidate/family/invitations/resolve/` | ported, tested |
| `GET` | `candidate/family/match-suggestions/` | ported, tested |
| `POST` | `candidate/family/match-suggestions/{suggestion_id}/{decision}/` | ported, tested |
| `GET` | `candidate/family/notes/` | ported, tested |
| `POST` | `candidate/family/notes/` | ported, tested |
| `GET` | `candidate/family/suggestions/` | ported, tested |
| `POST` | `candidate/family/suggestions/{suggestion_id}/{decision}/` | ported, tested |
| `GET` | `candidate/interests/` | ported, tested |
| `POST` | `candidate/interests/` | ported, tested |
| `POST` | `candidate/interests/{interest_id}/{action}/` | ported, tested |
| `GET` | `candidate/photos/` | ported, tested |
| `POST` | `candidate/photos/` | ported, tested |
| `DELETE` | `candidate/photos/{photo_id}/` | ported, tested |
| `POST` | `candidate/photos/{photo_id}/primary/` | ported, tested |
| `GET` | `candidate/preferences/` | ported, tested |
| `PATCH` | `candidate/preferences/` | ported, tested |
| `GET` | `candidate/privacy/` | ported, tested |
| `PATCH` | `candidate/privacy/` | ported, tested |
| `GET` | `candidate/profile/` | ported, tested |
| `PATCH` | `candidate/profile/` | ported, tested |
| `POST` | `candidate/profile/{action}/` | ported, tested |
| `GET` | `candidate/profile/history/` | ported, tested |
| `POST` | `candidate/profile/submit/` | ported, tested |
| `GET` | `candidate/profiles/{profile_id}/` | ported, tested |
| `GET` | `candidate/recently-viewed/` | ported, tested |
| `DELETE` | `candidate/recently-viewed/` | ported, tested |
| `GET` | `candidate/recommendations/` | ported, tested |
| `GET` | `candidate/search/` | ported, tested |
| `GET` | `candidate/shortlist/` | ported, tested |
| `POST` | `candidate/shortlist/` | ported, tested |
| `DELETE` | `candidate/shortlist/{entry_id}/` | ported, tested |
| `GET` | `candidate/verification/` | ported, tested |
| `POST` | `candidate/verification/` | ported, tested |
| `POST` | `candidate/verification/{case_id}/withdraw/` | ported, tested |

## photos (1)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `photos/{photo_id}/` | ported, tested |

## notifications (6)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `notifications/` | ported, tested |
| `POST` | `notifications/{notification_id}/read/` | ported, tested |
| `GET` | `notifications/preferences/` | ported, tested |
| `PUT` | `notifications/preferences/` | ported, tested |
| `POST` | `notifications/read-all/` | ported, tested |
| `GET` | `notifications/unread-count/` | ported, tested |

## reports (4)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `reports/` | ported, tested |
| `POST` | `reports/` | ported, tested |
| `POST` | `appeal-link/check/` | ported, tested (public, signed link from the suspension notice) |
| `POST` | `appeal-link/` | ported, tested (public, signed link from the suspension notice) |

## support (5)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `support/cases/` | ported, tested |
| `POST` | `support/cases/` | ported, tested |
| `GET` | `support/cases/{id}/` | ported, tested |
| `POST` | `support/cases/{id}/close/` | ported, tested |
| `POST` | `support/cases/{id}/messages/` | ported, tested |

## guardians (34)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `guardians/candidates/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/family-notes/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/family-notes/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/interests/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/interests/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/leave/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/match-suggestions/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/match-suggestions/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/match-suggestions/{suggestion_id}/withdraw/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/photos/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/photos/` | ported, tested |
| `DELETE` | `guardians/candidates/{rel_id}/photos/{photo_id}/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/preferences/` | ported, tested |
| `PATCH` | `guardians/candidates/{rel_id}/preferences/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/profile/` | ported, tested |
| `PATCH` | `guardians/candidates/{rel_id}/profile/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/profiles/{profile_id}/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/search/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/shortlist/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/shortlist/` | ported, tested |
| `DELETE` | `guardians/candidates/{rel_id}/shortlist/{entry_id}/` | ported, tested |
| `GET` | `guardians/candidates/{rel_id}/suggestions/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/suggestions/` | ported, tested |
| `POST` | `guardians/candidates/{rel_id}/suggestions/{suggestion_id}/withdraw/` | ported, tested |
| `GET` | `guardians/invitations/` | ported, tested |
| `POST` | `guardians/invitations/` | ported, tested |
| `GET` | `guardians/invitations/{invitation_id}/` | ported, tested |
| `POST` | `guardians/invitations/{invitation_id}/cancel/` | ported, tested |
| `POST` | `guardians/invitations/{invitation_id}/resend/` | ported, tested |
| `GET` | `guardians/me/` | ported, tested |
| `PATCH` | `guardians/me/` | ported, tested |
| `GET` | `guardians/notifications/` | ported, tested |
| `GET` | `guardians/overview/` | ported, tested |

## brokers (27)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `brokers/clients/` | ported, tested |
| `GET` | `brokers/clients/{client_id}/` | ported, tested |
| `POST` | `brokers/clients/{client_id}/end/` | ported, tested |
| `GET` | `brokers/clients/{client_id}/interests/` | ported, tested |
| `POST` | `brokers/clients/{client_id}/interests/` | ported, tested |
| `GET` | `brokers/clients/{client_id}/profile/` | ported, tested |
| `PATCH` | `brokers/clients/{client_id}/profile/` | ported, tested |
| `GET` | `brokers/clients/{client_id}/profiles/{profile_id}/` | ported, tested |
| `GET` | `brokers/clients/{client_id}/search/` | ported, tested |
| `GET` | `brokers/clients/{client_id}/suggestions/` | ported, tested |
| `POST` | `brokers/clients/{client_id}/suggestions/` | ported, tested |
| `POST` | `brokers/clients/{client_id}/suggestions/{suggestion_id}/remove/` | ported, tested |
| `POST` | `brokers/clients/{client_id}/suggestions/{suggestion_id}/share/` | ported, tested |
| `GET` | `brokers/invitations/` | ported, tested |
| `POST` | `brokers/invitations/` | ported, tested |
| `POST` | `brokers/invitations/{invitation_id}/resend/` | ported, tested |
| `POST` | `brokers/invitations/{invitation_id}/revoke/` | ported, tested |
| `GET` | `brokers/me/` | ported, tested |
| `PATCH` | `brokers/me/` | ported, tested |
| `POST` | `brokers/me/submit/` | ported, tested |
| `GET` | `brokers/notifications/` | ported, tested |
| `GET` | `brokers/overview/` | ported, tested |
| `GET` | `brokers/subscription/` | ported, tested |
| `POST` | `brokers/subscription/cancel/` | ported, tested |
| `DELETE` | `brokers/subscription/cancel/` | ported, tested |
| `POST` | `brokers/subscription/checkout/` | ported, tested |
| `GET` | `brokers/subscription/orders/{order_id}/` | ported, tested |

## billing (11)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `billing/` | ported, tested |
| `POST` | `billing/cancel/` | ported, tested |
| `DELETE` | `billing/cancel/` | ported, tested |
| `POST` | `billing/checkout/` | ported, tested |
| `GET` | `billing/invoices/` | ported, tested |
| `GET` | `billing/invoices/{invoice_id}/` | ported, tested |
| `GET` | `billing/invoices/{invoice_id}/download/` | ported, tested |
| `GET` | `billing/orders/{order_id}/` | ported, tested |
| `POST` | `billing/orders/{order_id}/cancel/` | ported, tested |
| `GET` | `billing/payments/` | ported, tested |
| `GET` | `billing/subscriptions/` | ported, tested |

## payments (1)

| Method | Path | Status |
| --- | --- | --- |
| `POST` | `payments/webhooks/{provider}/` | ported, tested |

## admin (82)

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `admin/access-review/` | ported, tested |
| `POST` | `admin/access-review/` | ported, tested |
| `GET` | `admin/announcements/` | ported, tested |
| `POST` | `admin/announcements/` | ported, tested |
| `POST` | `admin/announcements/{announcement_id}/cancel/` | ported, tested |
| `POST` | `admin/announcements/preview/` | ported, tested |
| `GET` | `admin/appeals/` | ported, tested |
| `GET` | `admin/appeals/{id}/` | ported, tested |
| `POST` | `admin/appeals/{id}/decision/` | ported, tested |
| `GET` | `admin/audit-logs/` | ported, tested |
| `GET` | `admin/billing/members/{user_id}/` | ported, tested |
| `POST` | `admin/billing/members/{user_id}/adjust/` | ported, tested |
| `GET` | `admin/brokers/` | ported, tested |
| `GET` | `admin/brokers/{id}/` | ported, tested |
| `GET` | `admin/brokers/{id}/activity/` | ported, tested |
| `POST` | `admin/brokers/{id}/decision/` | ported, tested |
| `GET` | `admin/brokers/reports/` | ported, tested |
| `POST` | `admin/brokers/reports/{id}/` | ported, tested |
| `GET` | `admin/cms/pages/` | ported, tested |
| `POST` | `admin/cms/pages/` | ported, tested |
| `POST` | `admin/cms/pages/{id}/publish/` | ported, tested |
| `GET` | `admin/dashboard/` | ported, tested |
| `GET` | `admin/deletion-requests/` | ported, tested |
| `POST` | `admin/deletion-requests/{id}/decision/` | ported, tested |
| `GET` | `admin/moderation/actions/` | ported, tested |
| `POST` | `admin/moderation/actions/` | ported, tested |
| `POST` | `admin/moderation/actions/{id}/lift/` | ported, tested |
| `GET` | `admin/notifications/providers/` | ported, tested |
| `GET` | `admin/notifications/stats/` | ported, tested |
| `GET` | `admin/notifications/templates/` | ported, tested |
| `PUT` | `admin/notifications/templates/{key}/` | ported, tested |
| `GET` | `admin/payments/` | ported, tested |
| `GET` | `admin/payments/{id}/` | ported, tested |
| `POST` | `admin/payments/{id}/refund/` | ported, tested |
| `GET` | `admin/photos/` | ported, tested |
| `POST` | `admin/photos/{id}/decision/` | ported, tested |
| `GET` | `admin/photos/{id}/file/` | ported, tested |
| `GET` | `admin/plans/` | ported, tested |
| `POST` | `admin/plans/` | ported, tested |
| `GET` | `admin/plans/{id}/` | ported, tested |
| `PATCH` | `admin/plans/{id}/` | ported, tested |
| `POST` | `admin/plans/{id}/archive/` | ported, tested |
| `POST` | `admin/plans/{id}/prices/` | ported, tested |
| `POST` | `admin/plans/{id}/prices/{price_id}/deactivate/` | ported, tested |
| `GET` | `admin/profiles/` | ported, tested |
| `GET` | `admin/profiles/{id}/` | ported, tested |
| `POST` | `admin/profiles/{id}/decision/` | ported, tested |
| `GET` | `admin/reference/{kind}/` | ported, tested |
| `POST` | `admin/reference/{kind}/` | ported, tested |
| `PATCH` | `admin/reference/{kind}/{id}/` | ported, tested |
| `GET` | `admin/reports/` | ported, tested |
| `GET` | `admin/reports/{id}/` | ported, tested |
| `POST` | `admin/reports/{id}/close/` | ported, tested |
| `POST` | `admin/reports/{id}/take/` | ported, tested |
| `GET` | `admin/roles/` | ported, tested |
| `PUT` | `admin/roles/{role_code}/permissions/` | ported, tested |
| `GET` | `admin/settings/` | ported, tested |
| `PATCH` | `admin/settings/` | ported, tested |
| `GET` | `admin/settings/history/` | ported, tested |
| `POST` | `admin/settings/history/{id}/rollback/` | ported, tested |
| `GET` | `admin/subscriptions/` | ported, tested |
| `GET` | `admin/support/` | ported, tested |
| `GET` | `admin/support/{id}/` | ported, tested |
| `POST` | `admin/support/{id}/messages/` | ported, tested |
| `PATCH` | `admin/support/{id}/update/` | ported, tested |
| `GET` | `admin/translations/` | ported, tested |
| `POST` | `admin/translations/` | ported, tested |
| `PATCH` | `admin/translations/{id}/` | ported, tested |
| `GET` | `admin/users/` | ported, tested |
| `GET` | `admin/users/{user_id}/` | ported, tested |
| `POST` | `admin/users/{user_id}/deactivate/` | ported, tested |
| `GET` | `admin/users/{user_id}/history/` | ported, tested |
| `POST` | `admin/users/{user_id}/reactivate/` | ported, tested |
| `POST` | `admin/users/{user_id}/recovery/` | ported, tested |
| `POST` | `admin/users/{user_id}/roles/` | ported, tested |
| `DELETE` | `admin/users/{user_id}/roles/{role_code}/` | ported, tested |
| `POST` | `admin/users/{user_id}/suspend/` | ported, tested |
| `GET` | `admin/verification/` | ported, tested |
| `GET` | `admin/verification/{id}/` | ported, tested |
| `POST` | `admin/verification/{id}/assign/` | ported, tested |
| `POST` | `admin/verification/{id}/decision/` | ported, tested |
| `GET` | `admin/verification/{id}/documents/{document_id}/` | ported, tested |

## Scheduled jobs (replaces Celery worker and beat)

Hostinger cron runs `node --env-file=<app>/.env <app>/dist/jobs.js every-minute` once a minute (UTC), and
`... dist/jobs.js daily` once a day (retention purges; each is a no-op while its setting is 0, decision D-12).
The running API also drains the delivery queue every 5 seconds.

| Celery task | Node | Status |
| --- | --- | --- |
| `notifications.tasks.deliver_notification` | `api_delivery_queue` + `notifications/delivery.ts` (5 retries, 1-16 min backoff) | ported, tested |
| interest expiry (on read in Django) | `every-minute` also expires stale interests | ported, tested |
| rate-limit and nonce clean-up (Redis TTL in Django) | `every-minute` | ported, tested |
| `notifications.tasks.publish_due_announcements` | jobs.js every-minute | ported, tested |
| `verification` purge_verification_documents command | `daily` → `purgeDecidedDocuments` | ported, tested |
| `core.tasks.retention_purge` (messages, OTP records, sessions, recently viewed) | `daily` → `core/retention.ts` runRetention | ported, tested |
| `moderation.tasks.lift_expired_actions` | `every-minute` (and at sign-in) → `liftExpired` | ported, tested |
| `subscriptions.tasks.billing_jobs` | `every-minute` → expireStaleOrders, sync, sendRenewalReminders | ported, tested |

## matchmaking additions (Node only, migration 0008)

Not in the Django schema: added after the port. Tests in `api/src/test/matchmaking.test.ts`.

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `candidate/search/` (new filters: `height_min`, `height_max`, `diet`, `smoking`, `drinking`, `employer_type`, `work_country`, `state`, `district`, `native`, `willing_to_relocate`, `q`; `sort`) | new, tested |
| `GET` | `candidate/profiles/by-code/?code=` | new, tested |
| `GET` | `candidate/discover/{mutual,new,recently_joined,recently_updated}/` | new, tested |
| `DELETE` | `candidate/shortlist/by-profile/{profile_id}/` | new, tested |
| `GET` `POST` | `candidate/saved-searches/` | new, tested |
| `PATCH` `DELETE` | `candidate/saved-searches/{id}/` | new, tested |
| `GET` | `candidate/profile-views/` | new, tested |
| `GET` `POST` | `candidate/photo-requests/` | new, tested |
| `POST` | `candidate/photo-requests/{id}/{approve,decline,revoke,cancel}/` | new, tested |

Migration 0009 adds optional profile fields `current_district`, `native_place` (family's home district), `work_country`, `work_city`, `willing_to_relocate`, `smoking`, `drinking`.

Cron `dist/jobs.js daily` also sends saved-search alerts (`saved_search_alerts` in its output).
