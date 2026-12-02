# Querying

Finders, `where` operators, ordering, grouping, aggregates, scopes and raw queries follow Sequelize v6. This page shows the common patterns and the PostgreSQL-specific operators. For subqueries, CTEs and window functions see [Advanced queries](./advanced-queries).

The examples use this model:

```ts
const Item = sequelize.define('Item', {
  code: DataTypes.TEXT,
  qty: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  attrs: DataTypes.JSONB,
  tags: DataTypes.ARRAY(DataTypes.TEXT),
});
```

## Filtering

`where` takes attribute hashes, `Op` operators, `Op.and` / `Op.or` / `Op.not`, and nested JSON paths with dotted keys:

<<< @/examples/querying.ts#where{ts}

Supported operators are the v6 ones for PostgreSQL: comparison (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `between`, `notBetween`), lists (`in`, `notIn`, `any`, `all`), text (`like`, `iLike`, `startsWith`, `endsWith`, `substring`, `regexp`, `iRegexp` and their negations), `is` / `not`, arrays and ranges (`contains`, `contained`, `overlap`, `adjacent`, `strictLeft`, `strictRight`, `noExtendLeft`, `noExtendRight`), full-text `match`, and `col` for column comparisons.

PostgreSQL additions and fixes (<Ext /> marks what v6 does not have):

- <Ext /> `Op.isDistinctFrom` / `Op.isNotDistinctFrom` compare with `IS [NOT] DISTINCT FROM`, which treats `NULL` as a value.
- `Op.hasKey`, `Op.hasAnyKeys`, `Op.hasAllKeys` map to the jsonb `?`, `?|` and `?&` operators; they also work on nested JSON paths.
- <Ext /> `{ [Op.any]: [1, 3] }` is shorthand for `= ANY($1)` with one array parameter.
- `{ [Op.any]: col('tags') }` compares with the elements of an array column, as in v6.
- `IN` lists with more than 100 values are sent as `= ANY($1)` with a single array parameter instead of one parameter per value. Change the threshold with the `inAsAnyThreshold` constructor option.

<<< @/examples/querying.ts#any-list{ts}

## Operator and search helpers <Ext />

PostgreSQL operators that Sequelize v6 leaves to `literal()` have first-class `Op` entries and expression helpers. Every value is a bound parameter; regconfig names, weights and function kinds are validated.

**`SIMILAR TO`.** `Op.similarTo` / `Op.notSimilarTo` take an SQL regular expression. `%`, `_`, `|`, `*`, `+`, `?`, `{}`, `()`, `[]` and `\` are pattern syntax: escape them with `\` to match literally.

<<< @/examples/operator-helpers.ts#similar-to{ts}

**jsonpath.** `Op.jsonPathExists` is `@?`; `@@` for a jsonpath predicate is `where(col('attrs'), Op.match, '$.price > 10')` (use `where()` so the string is not serialized as a JSON value). `jsonbPath(kind, target, path, { vars, silent, tz })` calls `jsonb_path_exists`, `jsonb_path_match`, `jsonb_path_query`, `jsonb_path_query_first` or `jsonb_path_query_array`; `vars` are passed as one bound jsonb parameter.

<<< @/examples/operator-helpers.ts#jsonpath{ts}

**Network.** `Op.containedOrEqual` (`<<=`) and `Op.containsOrEqual` (`>>=`) are new; `<<`, `>>` and `&&` are `Op.strictLeft`, `Op.strictRight` and `Op.overlap`. `host()`, `network()` and the other functions go through `fn()`.

<<< @/examples/operator-helpers.ts#network{ts}

**Full-text search.** `toTsVector`, `toTsQuery`, `plainToTsQuery`, `phraseToTsQuery` and `websearchToTsQuery` take an optional text search configuration (`'english'`, `'pg_catalog.simple'`). `tsRank` (with `cd`, `weights`, `normalization`), `tsHeadline` and `setWeight` cover ranking and highlighting. Use `Op.match` for `@@`.

<<< @/examples/operator-helpers.ts#full-text{ts}

**Trigram similarity (`pg_trgm`).** Run `CREATE EXTENSION pg_trgm` first. `Op.trigramSimilar` (`%`), `Op.trigramWordSimilar` (`<%`), `Op.trigramStrictWordSimilar` (`<<%`) and the commutators `Op.trigramHasSimilarWord` (`%>`), `Op.trigramHasSimilarStrictWord` (`%>>`) filter; `trigramSimilarity`, `trigramWordSimilarity` and `trigramDistance` (`<->`) build expressions for `attributes` and `order`. The similarity threshold is the `pg_trgm.similarity_threshold` setting.

<<< @/examples/operator-helpers.ts#trigram{ts}

### Operator expressions <Ext />

`operation(operator, ...operands)` applies `||` (text, array, `tsvector` and `tsquery` concatenation), `+`, `-`, `*` or `/` left to right and wraps the result in parentheses: `operation('||', a, ' ', b)` is `(a || ' ' || b)`. Operands are expressions (`col()`, `fn()`, subqueries, aggregates, another `operation()`) or constants. String and number constants are written into the SQL as escaped literals, never as `$n` and never as attribute names, so the expression stays equal to the one of an expression index (`to_tsvector('english', …)`, `gin_trgm_ops`) and PostgreSQL can use the index; redundant parentheses do not prevent the match. Use it in `attributes`, `where(...)`, `order`, inside `fn()` and `caseWhen`, and as a `Model.update` value. `operation('-', x)` with one operand is the unary minus, `(- x)`, for `ORDER BY` or a negated amount. Other operators, `null` and objects throw. A `vectorDistance()` or `where(a, '<->', b)` used as an operand is wrapped in parentheses, so `operation('+', vectorDistance(...), 0)` adds to the distance and not to the vector.

<<< @/examples/operator-helpers.ts#operation{ts}

Arithmetic over `fn()` calls, columns, aggregates and subqueries nests with exact parentheses, and `timestamp + interval` takes a `cast('1 day', 'interval')`:

<<< @/examples/arrays-arithmetic.ts#arithmetic{ts}

### Array expressions <Ext /> {#array-expressions}

`arrayElement(array, index)` is `(array)[index]` for any array expression, an ordered `arrayAgg` included (`arraySlice` returns an array, this returns one element; an index outside the array gives `NULL`). `arrayOf(...items)` is `ARRAY[a, b, ...]` over columns, `fn()` calls and constants; it can be an argument of `fn()` and of a `function` source (`unnest(ARRAY[…])`). `arrayOfQuery(subquery)` is `ARRAY(SELECT …)`. Constants in `arrayOf` are escaped literals (an untyped `$n` inside `ARRAY[…]` is ambiguous), strings are never attribute names, and the index must be a safe integer.

<<< @/examples/arrays-arithmetic.ts#array-element{ts}

<<< @/examples/arrays-arithmetic.ts#array-constructor{ts}

### pgvector distance <Ext />

`vectorDistance(column, vector, metric)` is the pgvector distance `column <-> CAST($1 AS vector)`: `l2` (`<->`, the default), `cosine` (`<=>`), `innerProduct` (`<#>`, the negative inner product) or `l1` (`<+>`, pgvector 0.7+). The query vector is a number list (sent as its text form `[1,2,3]`), that text, or an expression; it is one bound parameter. In `order` with a `limit` the planner can use an HNSW or IVFFlat index built with the matching operator class (`vector_l2_ops`, `vector_cosine_ops`, …). Needs `CREATE EXTENSION vector`; `'attr::vector'` where keys are allowed too.

<<< @/examples/pgvector.ts#vector-distance{ts}

## Selecting, ordering and paginating

`attributes` selects columns (`['id', 'code']`, `{ exclude: [...] }`, `{ include: [...] }`, or `[expression, 'alias']` pairs). `order` takes `[attribute, direction]` pairs, expressions, and nested association paths. Directions are allow-listed: `ASC`, `DESC`, optionally with `NULLS FIRST` / `NULLS LAST`.

<<< @/examples/querying.ts#pagination{ts}

<Ext /> PostgreSQL sorts `NULL` last in `ASC` and first in `DESC` order. Add `NULLS FIRST` or `NULLS LAST` to the direction to choose where rows with `NULL` go; any other direction text is rejected.

<<< @/examples/querying.ts#nulls-order{ts}

`findOne`, `findByPk`, `findOrCreate`, `findOrBuild` and `findAndCountAll` behave as in v6. Pass `rejectOnEmpty: true` to throw `EmptyResultError` instead of returning `null`. `raw: true` returns plain objects, and `nest: true` turns dotted keys into nested objects.

The v6 `groupedLimit` option of `findAll` returns at most `limit` rows for each of `values` (grouped `on` a column or a `belongsToMany` association), and `tableAs` renames the alias of the main table.

### Group by position <Ext /> {#group-by-position}

`group` takes `{ position: n }` next to attribute names and expressions: `GROUP BY 1` names the n-th item of the select list (1-based, a positive integer). Use it when a select item holds a bound parameter: repeating the expression in `group` binds its values again under new numbers, and PostgreSQL does not match it to the select list. A select alias (`group: ['month']`) works too. Both finders and `sequelize.select` accept it.

<<< @/examples/arrays-arithmetic.ts#group-position{ts}

## Aggregates and expressions

<<< @/examples/querying.ts#aggregates{ts}

`count`, `sum`, `min`, `max` and `aggregate` accept the same `where` as finders; `aggregate` and the helpers convert the result to the type of the attribute (`FLOAT` for `'*'`), `dataType` overrides that, and `plain: false` returns the raw rows with the driver's strings (like v6); `count` also takes `distinct`, `col` and `group`. `increment` and `decrement` work on the model and on instances; on the model they need a `where` (or a scope that has one) and reject with an `AssertionError` otherwise, and `where: {}` changes every row.

Build SQL expressions with `fn`, `col`, `literal`, `cast`, `json` and `where`. Values compared through `where` are bound parameters and identifiers are quoted. String arguments of `fn` are written into the SQL text as escaped literals, as in v6 (see [Security](/security)). `literal` text is inserted unchanged: use it only with trusted SQL.

### Quoted function names <Ext /> {#quoted-function-names}

`fn` names a function as a plain or schema-qualified identifier. Double-quote a part to keep its case, which PostgreSQL needs for a function created as `"checkChannel"`: `fn('"checkChannel"', col('id'))`, `fn('app."checkChannel"', …)`. A quoted part holds only letters, digits and underscores, so the quotes cannot be left.

<<< @/examples/arrays-arithmetic.ts#quoted-function{ts}

## Scopes

Scopes are named sets of query options, defined with `scopes` and `defaultScope` in the model options or later with `addScope`:

<<< @/examples/querying.ts#scopes{ts}

As in v6, `scope()` merges scopes, `unscoped()` removes the default scope, and function scopes take arguments through `{ method: [name, ...args] }`.

By default, when two merged scopes filter the same attribute, the later one wins (the v6 behaviour). The model option `whereMergeStrategy: 'and'` combines them with `AND` instead:

```ts
sequelize.define('Person', attributes, {
  whereMergeStrategy: 'and',
  scopes: {
    adults: { where: { age: { [Op.gte]: 18 } } },
    young: { where: { age: { [Op.lt]: 30 } } },
  },
});
await Person.scope('adults', 'young').findAll(); // 18 <= age < 30
```

## Raw SQL

`sequelize.query` runs SQL with replacements (`:name` or `?`, escaped into the SQL text as in Sequelize v6) or bind parameters (`$1`, sent separately). `type: QueryTypes.SELECT` returns the rows only:

<<< @/examples/querying.ts#raw{ts}

`sequelize.query` returns `Promise<unknown>`; cast the result to the row type you expect. The result follows the query `type` like v6: `SELECT` rows, `INSERT` / `UPDATE` `[rows, rowCount]`, `DELETE` the statement rows (`[]` without `RETURNING`), `BULKUPDATE` / `BULKDELETE` the row count, `UPSERT` `[undefined, null]`. Other v6 options are supported: `plain`, `raw`, `nest` (nests `a.b` column names into objects), `model` / `mapToModel`, `transaction`, `logging`.

Because replacements are written into the SQL text, the query goes to PostgreSQL as one simple query and may hold several `;`-separated statements, as in v6 (bind parameters cannot: PostgreSQL rejects several commands in one prepared statement). Strings are quoted (`'` doubled, `E'...'` when they contain a backslash), numbers and booleans are written as is, `null` is `NULL`, dates are ISO strings, objects are JSON text and arrays in `IN (:ids)` expand to a list. A string with a NUL character throws (v6 writes `\0` and changes the value). Placeholders inside string literals, quoted identifiers, comments, dollar quotes and `::` casts are left alone. Never build the SQL text from user input; pass the values as replacements.

The finders take `replacements` as well, for placeholders inside `literal()`: `await User.findAll({ where: literal('"age" > :min AND "role" IN (:roles)'), replacements: { min: 18, roles: ['admin', 'editor'] } })`. Arrays expand to a list, `?` placeholders take an array, and every value is written into the SQL text as an escaped literal, exactly as in `sequelize.query` and Sequelize v6, so the same placeholder used twice (`SELECT` and `GROUP BY`) gives identical expressions. Values the finder builds itself (`where` values, `limit`, ...) stay bound parameters. A placeholder without a value throws.

## Locking

`lock: true` (or `Transaction.LOCK.UPDATE`, `SHARE`, `KEY_SHARE`, `NO_KEY_UPDATE`) adds `FOR UPDATE` and friends; `skipLocked: true` adds `SKIP LOCKED`, and `noWait: true` (a PostgreSQL extension) adds `NOWAIT`. Locks need a transaction, see [Transactions](./transactions#row-locks).

## API reference

- [`Model`](/api/classes/Model) — finders and aggregates
- [`FindOptions`](/api/type-aliases/FindOptions), [`WhereOptions`](/api/type-aliases/WhereOptions)
- [`Op`](/api/variables/Op), [`fn`](/api/functions/fn), [`col`](/api/functions/col), [`literal`](/api/functions/literal)
- [`Sequelize.query`](/api/classes/Sequelize)
