# v6 parity closure (public API)

**Date:** 2026-11-28 · **Status:** approved by the owner (scope B) · **Priority:** P0 for the next cycle

## Problem

Teams moving from Sequelize v6 to postgrelize need every public v6 behaviour to work. The baseline of Sequelize v6's own test suite (`scripts/v6-suite/baseline.json`, 6.37.8) still lists about 590 failing tests. About 520 of them touch v6 internals (`queryGenerator.*`, `normalizeDataType`, `Model._*`, stubs of `sequelize.query`), but about 20 are public API gaps. Some test files do not load at all (for example the bulk-create file, because of the unmapped `aggregate-error` deep import), so their tests were never examined and may hide bugs. Four regressions reached the CHANGELOG in one week (1.8.0, 1.9.7, 1.9.17, CLS hooks).

## Target user

Node.js teams on Sequelize v6 + PostgreSQL who migrate without rewriting application code; the owner's production migration is the first of them.

## Owner decisions (2026-11-28)

- Next 1–2 months: stabilisation and debt, not new features.
- Main pain: remaining v6 parity.
- Parity boundary: **public API only**. v6 internals stay documented `harness` exceptions; other dialects are out of scope.
- Scope: **B** (below).

## Scope B

| # | Item | Baseline causes | Priority |
|---|---|---|---|
| 1 | Unhide tests: adapter mapping for `aggregate-error` and the remaining deep imports that are public in postgrelize, per-test cleanup hook for files directly in `test/integration`, `sequelize.models` reset by the test support | `B-harness-aggregate-error-map`, `C-adapter-no-deep-import`, `B-harness-no-cleanup-hook`, `C-models-reset-by-test-support` | P0 |
| 2 | v6 suite container with PostGIS, `citext`, `btree_gist` (as v6 CI has) | `B-unsupported-postgis`, `C-postgis-missing`, `B-harness-citext-extension`, `C-btree-gist-not-installed` | P0 |
| 3 | Triage the 3 unanalysed tests (incl. upsert with `Infinity` in a paranoid primary key); classify every test that items 1–2 reveal | `A-triage`, `B-triage-upsert-infinity-pk`, new | P0 |
| 4 | Association hooks `beforeAssociate` / `afterAssociate` (and the per-type variants v6 fires) | `D-assoc-hooks-missing` | P1 |
| 5 | Custom `parse` of data types and `connectionManager.refreshTypeParser` | `B-unsupported-refresh-type-parser` | P1 |
| 6 | Ratchet: CI fails when the baseline holds a cause outside `harness` / `divergence` / `out-of-scope`; other dialects reclassified as `out-of-scope` | `D-unsupported-dialects` | P0 |

Every bug found becomes its own branch, regression test and PR (AGENTS.md); v6 behaviour goes to `tests/compat`.

## User stories

- As a team on Sequelize v6, I want every public v6 behaviour covered by v6's own tests to pass on postgrelize, so that I can switch without auditing my code.
- As a team using association hooks, I want `beforeAssociate` / `afterAssociate` to fire as in v6, so that plugins that rely on them keep working.
- As a team with custom type parsing, I want `DataTypes.X.parse` / `refreshTypeParser` to work, so that my values read back as before.
- As a maintainer, I want CI to reject a new non-harness baseline entry, so that parity regressions cannot ship.

## Success criteria

- Baseline has 0 causes of class `bug`, `triage` and `unsupported`; enforced in CI.
- No hidden files: every v6 test either passes or is listed with a cause.
- No "Regression since" line in `CHANGELOG.md` over the next 5 releases.

## Out of scope (P3)

v6 private `_*` members, `queryGenerator` and stubs of v6 internals; other dialects; new PostgreSQL features; Sequelize v7; release cadence and LTS policy.

## Risks

- Items 1–2 reveal a new batch of bugs and the cycle grows. Known after items 1–3; re-estimate then.
- Association hooks change hook order: covered by differential tests before merge.
- Extensions in the v6 container differ from the CI image: pin the image.
