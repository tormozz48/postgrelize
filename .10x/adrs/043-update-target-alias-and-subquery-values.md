# ADR-043: Naming the UPDATE target and subquery values in `update`

Status: Accepted (2026-11-29)

## Context

A correlated subquery in `Model.update` (in `SET` or in `where`) must name the row being updated. The
target is rendered as an unaliased table, so `col('Task.id')` fails with "missing FROM-clause entry".
A subquery as a new value already compiles, but `UpdateValues` rejects it.

## Decision

- `Model.update` gets the `as` option: `UPDATE "tasks" AS "<as>"`. Columns in `where` and `RETURNING`
  are qualified with it. The name matches the `as` of `Model.subquery`. With `from`, `as` replaces the
  default alias (the model name). `as` with `individualHooks` is an error: the rows are loaded by a
  `findAll` that does not know the alias.
- `UpdateValues` accepts a `Subquery`. PostgreSQL checks that it returns one column and at most one
  row; the library does not.

## Rejected

- Aliasing the target with the model name by default: changes the SQL of every existing `update`.
- `tableAs`: a second name for what `subquery` already calls `as`.

## Consequences

A subquery on the same model aliases itself with the model name and hides an equal `as` of the target,
so a self-correlated update needs different names. `updateStatement` is unchanged.
