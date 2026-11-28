# Tech debt audit of `src`

**Date:** 2026-11-28 · **Status:** approved by the owner · **Priority:** P1, after [v6-parity-closure](v6-parity-closure.md) and [query-observability-hooks](query-observability-hooks.md)

## Problem

About 40 releases in six days (1.9.x–1.15.0) were mostly fast v6 parity fixes. Each fix was local and tested, but nobody has looked at the result as a whole: duplicated logic, special-case branches and workarounds pile up in the modules that were changed most. Four regressions in one week (1.8.0, 1.9.7, 1.9.17, CLS hooks) came from such modules. Maintainers (people and agents) pay for it on every next fix.

## Target user

Maintainers of postgrelize; indirectly, users who get fewer regressions.

## Scope

1. Audit report in `.10x/reviews/`: duplicated logic, workarounds, dead code (coverage report plus a scan for unreferenced internal exports, without a new dependency), the modules with the most fix commits (`git log` since 1.0.0), size and complexity of those modules.
2. 3–5 refactor PRs from the report, the highest-value ones first. Each PR: `refactor:`, behaviour unchanged, full test suite, bench gate.

## Success criteria

- Fewer code lines in the modules the report names as hot (target set by the report).
- Bench gate within +10% for every refactor PR.
- No change to the public API: type parity, declaration diff and api-surface tests unchanged.

## Out of scope

Changes to the architecture of ADR-018/021; AGENTS.md and process rules (later); new features.

## Risks

- A refactor changes behaviour that no test covers → only refactor code with coverage; add a test first where it is missing.
- Starting before parity work ends means refactoring code that still changes → start after v6-parity-closure.
