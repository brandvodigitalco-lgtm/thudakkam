# Reference and research files register

This register tracks every external file or reference known to matter for THUDAKKAM. It records whether each file is in the repository and whether its contents have been inspected and documented.

Last checked: 2026-12-07.

## In the repository (inspected)

| File | Location | Documented in |
|---|---|---|
| Primary logo (PDF, SVG, 1024 px PNG), supplied 2026-12-04 | `documentation/brand/` | brand/README.md; brief §8 |
| Derived app logo and mark | `mobile_app/assets/brand/` | brief §8 |
| Brand tokens | `web/shared/brand/tokens.json` | brief §8 |

## Referenced in the documents but not in the repository

| File | Cited as | Status |
|---|---|---|
| *THUDAKKAM Full Product and System Design Report v1.0* (PDF, 23 Nov 2026) | "PRD", "PDF §…" across all plans | **Missing.** Please upload. The docs summarise parts of it, but the original is needed for §15 KPIs, the cover-graphic pricing and the roadmap graphic |
| *Master Project Development Prompt* | PROJECT_PLAN, DEVELOPMENT_ROADMAP ("rule 9", "rule 18") | **Missing.** Please upload |

## Shared in an earlier conversation: not accessible, needs re-uploading

The owner said these were shared in the earlier conversation where much of the planning happened. That conversation and its uploads cannot be read from this project, so **none of these has been inspected**, and nothing about their contents is recorded anywhere in this repository.

| File | Expected use |
|---|---|
| Arike app ZIP files (all) | Design and/or code reference |
| Screenshots | UI references, competitor screens |
| Research documents on matrimony apps | Competitor analysis (brief §4) |
| Logo concepts and naming notes, if any | Branding history (brief §8) |
| Business model, marketing or launch notes, if any | Brief §13–14 |

## How to add a file

1. Upload it to the project, or commit it here under `documentation/references/` with a clear name. For large archives such as ZIPs, keep the archive outside git and commit a markdown summary instead.
2. Add a row to the right table above.
3. Record its relevant contents in the matching section of the master brief. Mark what was inspected, and never describe a file that was not opened.
