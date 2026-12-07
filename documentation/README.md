# THUDAKKAM documentation index

Start with [CLAUDE.md](../CLAUDE.md) (short working context) and [THUDAKKAM_MASTER_PROJECT_BRIEF.md](../THUDAKKAM_MASTER_PROJECT_BRIEF.md) (full project record). This folder has the detailed documents.

## Map from the requested `docs/` structure to existing files

On 2026-12-07 the owner suggested a `docs/` and `assets/` layout. The repository already keeps its documents here in `documentation/`, so they were **not duplicated or moved**. Each suggested file maps to existing documents as follows.

| Suggested file | Where the information lives |
|---|---|
| `product-requirements.md` | [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md) (binding) · [PROJECT_PLAN.md](PROJECT_PLAN.md) §2–5 · brief §5 |
| `competitor-research.md` | **Not Yet Specified.** No research is in the repository; brief §4 and §12.3 list what to re-upload |
| `feature-specifications.md` | [PHASE_1_IMPLEMENTATION_PLAN.md](PHASE_1_IMPLEMENTATION_PLAN.md) · [PHASE_2_IMPLEMENTATION_PLAN.md](PHASE_2_IMPLEMENTATION_PLAN.md) · phase reports 1–8 · brief §6 |
| `user-flows.md` | [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) §5 · `tests/e2e/*` scripts · brief §7 |
| `technical-architecture.md` | [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) · [API_SPECIFICATION.md](API_SPECIFICATION.md) · [CLOUD_INFRASTRUCTURE.md](CLOUD_INFRASTRUCTURE.md) |
| `database-schema.md` | [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) · [DATABASE_SECURITY.md](DATABASE_SECURITY.md) |
| `design-system.md` | [brand/README.md](brand/README.md) · [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) §7 · `web/shared/brand/tokens.json` · brief §8 |
| `business-model.md` | [PHASE_6_REPORT.md](PHASE_6_REPORT.md) · PRODUCT_DECISIONS D-1, D-2, D-6 · brief §13 |
| `security-and-privacy.md` | [SECURITY.md](SECURITY.md) · [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) · [SECURITY_BACKLOG.md](SECURITY_BACKLOG.md) · [PRIVACY_AND_DATA_PROTECTION.md](PRIVACY_AND_DATA_PROTECTION.md) · [PAYMENT_SECURITY.md](PAYMENT_SECURITY.md) · [SECURITY_TEST_PLAN.md](SECURITY_TEST_PLAN.md) · [INCIDENT_RESPONSE_PLAN.md](INCIDENT_RESPONSE_PLAN.md) |
| `development-roadmap.md` | [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) (original plan; its phase numbering is out of date, see brief §18.3 C-2) · brief §20 (current priorities) |
| `assets/branding/` | [brand/](brand/) (logo PDF, SVG, PNG) · `mobile_app/assets/brand/` |
| `assets/design-references/`, `assets/research-files/` | [references/](references/README.md): a register of reference files, with most of them still to be re-uploaded |

## All documents

| Document | Contents |
|---|---|
| [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md) | Product-owner decision log (binding) |
| [PROJECT_PLAN.md](PROJECT_PLAN.md) | Requirements, gaps, PDF inconsistencies, open decisions, backlog with status |
| [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) | Original phases, milestones, definition of done, proposed defaults, security track |
| [PHASE_1_IMPLEMENTATION_PLAN.md](PHASE_1_IMPLEMENTATION_PLAN.md), [PHASE_2_IMPLEMENTATION_PLAN.md](PHASE_2_IMPLEMENTATION_PLAN.md) | Detailed phase plans |
| [PHASE_1_REPORT.md](PHASE_1_REPORT.md), [PHASE_1_2_AUDIT.md](PHASE_1_2_AUDIT.md), [PHASE_3_REPORT.md](PHASE_3_REPORT.md) … [PHASE_8_REPORT.md](PHASE_8_REPORT.md) | What each phase delivered, provisional choices, tests |
| [BACKEND_AUDIT.md](BACKEND_AUDIT.md) | Backend status per area with test evidence; blockers |
| `FRONTEND_AUDIT.md` | Web status per module (added by PR #12, not yet merged) |
| [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) | Architecture, stack, workflows, i18n, design system, auth and matching models |
| [API_SPECIFICATION.md](API_SPECIFICATION.md) | `/api/v1/` conventions and endpoints |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | ERD, tables, scopes, status models |
| [DEVELOPMENT_SETUP.md](DEVELOPMENT_SETUP.md), [TESTING.md](TESTING.md) | Local setup and tests |
| [DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md) | Launch blockers, deploy order, rollback (never executed) |
| Security and privacy set | See the `security-and-privacy.md` row above |
| [brand/](brand/README.md) | Logo files and measured colours |
| [references/](references/README.md) | Register of reference and research files |
