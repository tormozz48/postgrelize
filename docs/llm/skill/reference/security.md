# Security

- Values are bound (`$1..$n`): `where`, `create`/`update`/`upsert`/`insert`/`merge`, `bind`, `NOTIFY` payloads, advisory keys, transaction `settings`. `replacements` (finders and `sequelize.query`), string arguments of `fn()` and `Op.is` values are escaped into the SQL text like v6, so pass user values there, never in the SQL text itself.
- Identifiers (columns, tables, aliases, schemas, channels) are quoted; operators, function names, cast types, lock strengths, isolation levels and order directions are allowlisted and throw otherwise.
- `literal()` and raw `sequelize.query` text are raw by design: only constants you wrote. A string `where` or string `order` throws.

<<< @/examples/security.ts#values{ts}

<<< @/examples/security.ts#raw-query{ts}

<<< @/examples/security.ts#identifiers{ts}

<<< @/examples/security.ts#literal{ts}

Full table: <https://tormozz48.github.io/postgrelize/security>.
