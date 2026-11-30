import { Fn } from './call-expressions.ts';

/**
 * `hashtext(text)`: PostgreSQL's 32-bit hash of a text value (an `integer`). A string is bound as a
 * parameter. As an advisory lock key it names the same lock as `pg_advisory_xact_lock(hashtext(...))`
 * in raw SQL, alone or as either key of the two-key form. PostgreSQL extension.
 *
 * @postgrelize
 * @param text - Text value (bound) or expression such as `col('name')`.
 * @returns Function call expression; also accepted as an advisory lock key when `text` is a string.
 * @example
 * ```ts
 * await sequelize.transaction(async (t) => {
 *   await t.advisoryLock(hashtext(`invoice:${42}`));
 *   await t.advisoryLock(hashtext('imports'), 7);
 * });
 * ```
 */
export const hashtext = (text: unknown): Fn => new Fn('hashtext', [text]);

/**
 * `hashtextextended(text, seed)`: PostgreSQL's 64-bit hash of a text value (a `bigint`). The text and
 * the seed are bound as parameters. As an advisory lock key it names the same lock as
 * `pg_advisory_xact_lock(hashtextextended(..., seed))` in raw SQL; a plain string key is
 * `hashtextextended(key, 0)`. PostgreSQL extension.
 *
 * @postgrelize
 * @param text - Text value (bound) or expression such as `col('name')`.
 * @param seed - Integer seed of the hash.
 * @returns Function call expression; also accepted as a one-key advisory lock key when `text` is a
 *   string.
 * @example
 * ```ts
 * await sequelize.withAdvisoryLock(hashtextextended('nightly-report', 1), async (t) => {
 *   await Invoice.update({ status: 'sent' }, { where: { status: 'ready' }, transaction: t });
 * });
 * ```
 */
export const hashtextextended = (text: unknown, seed: number | bigint = 0): Fn =>
  new Fn('hashtextextended', [text, seed]);
