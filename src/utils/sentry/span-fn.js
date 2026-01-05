import * as Sentry from '@sentry/node'

/**
 * Wrap function execution inside a Sentry span.
 * @param {Function} fn
 * @param {{
 *   name?: string,
 *   op?: string,
 *   attributes?: Record<string, any>
 * }} opts
 * @return {*} -- Function wrapped with Sentry span
 */
export function spanFn(fn, opts = {}) {
  const {
    name = fn.name || 'unknown',
    op = 'handler',
    attributes = {},
  } = opts

  /** @this {any} */
  return function (/** @type any */ ...args) {
    return Sentry.startSpan(
      { name, op, attributes },
      () => fn.apply( this, args),
    )
  }
}
