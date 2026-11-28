# Recognition: finalise the launch materials

**Date:** 2026-11-28 · **Status:** approved by the owner · **Priority:** P1, in parallel with [v6-parity-closure](v6-parity-closure.md)

## Problem

postgrelize has about 15 000 npm downloads a week (2026-11-21…27) but one GitHub star and no external issues; the downloads are likely the owner's own CI and projects. Teams on Sequelize v6 + PostgreSQL do not know the package exists. The owner has drafted launch materials (README suggestions, dev.to and Habr articles, Show HN / Reddit posts, social posts, a list of free submission places); they are not reviewed against the current release, and the README positioning branch is not merged.

## Target user

Node.js teams on Sequelize v6 + PostgreSQL who look for a maintained, faster, typed replacement.

## Owner decisions (2026-11-28)

- Success means recognition (stars, mentions, docs traffic), not a number of migrations.
- The gap is finalising the drafts; the owner publishes them personally.

## Scope

- Review the drafts in `promo/` (owner's local folder, not in the repository): language, accuracy against 1.15.0 (benchmarks from `docs/guide/performance.md`, feature counts, install command, links), no claims about planned features.
- Bring the README positioning work to a pull request (README, npm description and keywords).
- After v6-parity-closure: update the parity numbers in the drafts.
- The agent never publishes or posts; publishing is the owner's.

## Success criteria

- Every factual claim in the drafts matches `main` at review time.
- README positioning PR merged.
- One month after the owner's launch: GitHub stars, docs traffic and mentions recorded in this file.

## Out of scope

Paid promotion; a comparison page on the docs site (may follow if the launch shows interest); posting on the owner's behalf.

## Risks

- Claims go stale when B changes parity numbers → review again before publishing.
- Launch before parity is closed invites "does not work for me" reports → the owner chooses the date; B progress is in `status.md`.
