# ADR-045: Arithmetic and unary operators, array expressions, quoted function names, group by position

Status: Accepted (2026-12-02)

Extends [ADR-044](044-operator-expressions-inlined-constants.md) (`operation()` with inlined constants).

## Context

NumicaTech/ddt (issue #24010) still keeps nine statement shapes as raw SQL after 1.16.0:

- `*`, `/` and unary `-` over columns, function calls, subqueries and aggregates
  (`ORDER BY -"amount"`, `ABS(x) - LEAST(t, ABS(x) * r)`).
- `(array_agg(x ORDER BY y))[1]`: one element of an array expression (`arraySlice` returns an array).
- `ARRAY[a, b]` over columns, calls and constants, as a `function` source argument and in `fn()`;
  `ARRAY(SELECT ...)`.
- A `CASE` as a value of `Model.update`.
- SQL functions named in mixed case, which PostgreSQL only finds quoted: `"checkChannelOfDescription"`.
- A SELECT without FROM (`SELECT 1`).
- `vectorDistance(...)` renders an unbracketed `<->`, so `operation('+', vectorDistance(...), 0)` is
  `a <-> b + 0`, which PostgreSQL reads as `a <-> (b + 0)`.
- `GROUP BY` a select-list item that holds bound parameters: the group expression binds its values again
  under new numbers, so PostgreSQL cannot match it to the select list.

## Decision

1. `operation()` takes two more operators, `*` and `/`, and `-` with one operand is the unary minus:
   `operation('-', col('amount'))` is `(- "amount")`. The operator allowlist is still fixed, constants
   are still escaped literals, the result is still parenthesized. `timestamp + interval` needs no change:
   `cast('1 day', 'interval')` is a bound parameter cast.
2. `arrayElement(array, index)` builds `(array)[index]` (`ArrayElement`). The array is an expression or an
   attribute name (as `arraySlice`), the index a safe integer written into the SQL. The array operand is
   always parenthesized, so aggregates and operators subscript correctly.
3. `arrayOf(...items)` builds `ARRAY[a, b]` and `arrayOfQuery(subquery)` builds `ARRAY(SELECT ...)`
   (`ArrayConstructor`). Items are expressions or constants (strings, finite numbers, bigints, booleans);
   constants are escaped literals as in `operation()` (a bound `$1` would be an untyped parameter inside
   `ARRAY[...]`), strings are never attribute names. At least one item.
4. A value of `Model.update` may be any expression (`caseWhen()`, `operation()`, `cast()`, ...); the types
   said only `fn`, `col`, `literal` and a subquery. The compiler already accepted them.
5. `fn()` accepts a double-quoted function name: `"checkChannelOfDescription"` or
   `schema."Name"`, each part `[A-Za-z_][A-Za-z0-9_]*`. The text is rendered as given; the pattern
   admits no `"` inside, so the quotes cannot be left.
6. `from` of `sequelize.select()` / `sequelize.subquery()` is optional. Without it the statement has no
   FROM clause. An empty `from` object still throws.
7. A `Where` expression (the type `vectorDistance()` returns, and `where(a, '<->', b)`) is wrapped in
   parentheses when it is an operand of `operation()` or of the left or right side of another `where()`.
   Standalone it renders as before, so no existing statement text changes.
8. `group` takes `{ position: n }` (a positive safe integer) next to attribute names and expressions: it
   renders `GROUP BY 1`, so PostgreSQL groups by the select-list item with its own bound parameters.
   Supported in finders (`group`) and `sequelize.select` / `subquery`. An alias already worked
   (`group: ['alias']`).
9. `ARRAY(SELECT ...)` and a correlated `string_agg(DISTINCT ...)` subquery in `ORDER BY` of the outer
   query need nothing beyond 3: a `Subquery` is already an `order` item.

## Rejected

- **A free-form operator in `operation()`**: still unneeded. `%`, `^`, `||`-like operators can be added
  one at a time.
- **`ArraySlice` with a single index**: its result type is an array, an element is not.
- **Reusing the same bound parameters for an expression object found in both `attributes` and `group`**:
  the compiler numbers parameters per occurrence by design; sharing would need identity tracking across
  the whole statement. Group by position is explicit and cheaper.
- **Parenthesizing every `Where` at the top level**: it would change the text of every existing condition.
- **Free quoted identifiers as function names**: `"` or spaces inside a name would leave the quoting.

## Consequences

- New literal surfaces: constants of `arrayOf()`, the index of `arrayElement()`, the position of
  `group`, quoted function names. Rows on the Security page, payload tests in
  `tests/integration/security/sql-expressibility.test.ts`.
- `ArrayElement` and `ArrayConstructor` are new expression classes (visitor methods, kind tags).
