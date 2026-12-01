# THUDAKKAM — Matrimony Platform

*A New Beginning. A Perfect Companion.* · by Brandvo Digital Co.

THUDAKKAM is a consent-led, adult-only matrimony platform for Kerala, the UAE/GCC and the worldwide diaspora, in English and Malayalam. It has four workspaces: candidates, parents/guardians, marriage brokers and platform administrators.

## Project status

**Phase 0 (analysis and planning) is complete and waiting for product-owner approval.** No application code has been written yet.

| Document | Contents |
|---|---|
| [documentation/PROJECT_PLAN.md](documentation/PROJECT_PLAN.md) | Requirements analysis, gaps, open decisions, integrations, prioritised backlog |
| [documentation/SYSTEM_ARCHITECTURE.md](documentation/SYSTEM_ARCHITECTURE.md) | Architecture, tech stack, folder structure, i18n, design system, environments |
| [documentation/DATABASE_SCHEMA.md](documentation/DATABASE_SCHEMA.md) | ERD, every table, permission scopes, status models |
| [documentation/API_SPECIFICATION.md](documentation/API_SPECIFICATION.md) | `/api/v1/` conventions and endpoints |
| [documentation/DEVELOPMENT_ROADMAP.md](documentation/DEVELOPMENT_ROADMAP.md) | Phases 0–7, Phase 1 detailed plan, milestones |
| [documentation/SECURITY.md](documentation/SECURITY.md) | Security controls, threat review, privacy and retention |

The product specification is the *THUDAKKAM Full Product and System Design Report v1.0* (23 November 2026).

## Planned stack

Flutter (mobile) · Next.js + TypeScript + Tailwind (web) · Django + DRF + Channels (backend) · PostgreSQL · Redis + Celery · AWS S3 · Docker · GitHub Actions.

## Planned structure

```
mobile_app/        Flutter app (candidate + guardian)
web/               public_website, individual_portal, broker_dashboard, admin_dashboard
backend/           Django: config, authentication, candidates, guardians, brokers,
                   matchmaking, messaging, verification, subscriptions, payments,
                   notifications, moderation
infrastructure/    docker, aws, deployment
documentation/     planning and design documents
tests/             integration, API, permission, security and e2e tests
```

Setup, run and test instructions will be added in Phase 1.
