# ADR-044: Operator expressions with inlined constants, and four expression helpers

Status: Accepted (2026-11-30)

Extends [ADR-038](038-inlined-fn-string-arguments.md) (inlined `fn()` string arguments).

## Context

An application moving from raw SQL to the API (NumicaTech/ddt, issue #24010) still needs six forms
the API cannot express. Four are new expressions:

- `a || ' ' || b` over text, `tsvector` and `tsquery`, inside `to_tsvector('english', ...)` and in a
  trigram-indexed expression. PostgreSQL uses an expression index only when the query expression
  equals the indexed one. A separator sent as `$n` is a parameter, not a constant, so a generic plan
  cannot match the index. The separators must be constants in the SQL text.
- `sum(a) + sum(b)` and `x - 1`: arithmetic over expressions.
- `percentile_cont(0.5) WITHIN GROUP (ORDER BY x) FILTER (WHERE ...)`, `percentile_disc`, `mode()`.
- `e.value <-> CAST($1 AS vector)` (pgvector) in `order`, where the operator must stay visible to the
  planner so that an HNSW or IVFFlat index is used.

Two concern existing APIs: advisory locks keyed by `hashtext(text)`, alone or in the `(int4, int4)`
form, and `Model.update` with a subquery (ADR-043).

## Decision

1. `operation(operator, ...operands)` builds an `Operation` expression. The operator comes from a
   fixed list: `||`, `+`, `-`. Operands are expressions or constants (strings, finite numbers,
   bigints). Constants are written into the SQL as escaped literals through `SqlLiteral`, as the
   string arguments of `fn()` are (ADR-038); strings are never attribute names. Anything else
   (`null`, objects, arrays, `NaN`) throws. The operator is applied left to right and the whole
   expression is parenthesized: `(a || ' ' || b)`; a nested `operation()` is parenthesized too.
   PostgreSQL compares parsed expression trees when it matches an expression index, and redundant
   parentheses produce no node, so `(a || ' ' || b)` matches an index on `a || ' ' || b`.
2. Ordered-set aggregates are `Aggregate` instances with a `WITHIN GROUP (ORDER BY ...)` list:
   `percentileCont(fraction, orderBy, { desc })`, `percentileDisc(...)`, `mode(orderBy, { desc })`.
   The fraction is bound and cast to `double precision` (an untyped parameter is ambiguous between
   `percentile_cont(float8)` and `percentile_cont(float8[])`). They compose with `filter()` and
   `cast()` like the other aggregates.
3. `vectorDistance(column, vector, metric)` renders `column <op> CAST($1 AS vector)` with the
   operator chosen by `metric` (`l2` `<->`, `cosine` `<=>`, `innerProduct` `<#>`, `l1` `<+>`). A
   number list is validated (non-empty, finite) and bound as its text form `[1,2,3]`. `vector` joins
   the `'attr::type'` cast allowlist.
4. `hashtext(text)` and `hashtextextended(text, seed)` are `fn()` factories with bound arguments. The
   advisory lock methods accept them as keys when the text is a string: `hashtext` alone or as either
   key of the pair, `hashtextextended` alone. Any other function, argument or seed throws a
   `TypeError` before SQL is built.

## Rejected

- **A dedicated `concat()` helper**: it covers `||` only, and its name suggests the SQL function
  `concat()`, which treats `NULL` as an empty string while `||` returns `NULL`.
- **Binding the constants of `operation()`**: safe, but the expression no longer matches an
  expression index, which is the reason the form is needed.
- **Rendering `operation()` without parentheses**: the text would look like the index definition,
  but the operator would bind to a neighbour of another precedence (`x <-> a || b` is
  `(x <-> a) || b`).
- **A general operator allowlist (`*`, `/`, `%`, `<->`, ...) in `operation()`**: no application needs
  them yet; distance operators get a typed helper with a bound right operand instead.
- **Accepting any `Fn` as an advisory lock key**: the key would carry arbitrary function calls into
  the lock statement.

## Consequences

- A new literal surface: constants of `operation()`. It has a row on the Security page and payload
  and property tests in `tests/integration/security/sql-expressibility.test.ts`.
- `sequelize.select` / `subquery` accept every expression class in `attributes` and `group`.
- pgvector tests skip on servers without the extension; the CI job `pgvector` runs them on
  `pgvector/pgvector:pg17`.
