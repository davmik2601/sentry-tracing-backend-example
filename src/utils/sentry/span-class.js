import * as Sentry from '@sentry/node'

/**
 * @param {Function} ClassCtor
 * @param {{
 *   prefix?: string,
 *   op?: string,
 *   ignore?: string[],
 *   ignorePrefix?: string,
 *   attributes?: Record<string, any>
 * }} opts
 * @return {Function}
 */
export function spanClass(ClassCtor, opts = {}) {
  const {
    prefix = ClassCtor.name,
    op = 'unknown',
    ignore = ['constructor'],
    ignorePrefix = '_',
    attributes = {},
  } = opts

  const proto = ClassCtor.prototype

  for (const key of Object.getOwnPropertyNames(proto)) {
    if (ignore.includes(key)) continue
    if (ignorePrefix && key.startsWith(ignorePrefix)) continue

    const desc = Object.getOwnPropertyDescriptor(proto, key)
    if (!desc || typeof desc.value !== 'function') continue

    const original = desc.value

    Object.defineProperty(proto, key, {
      ...desc,
      value: function (/** @type any */ ...args) {
        return Sentry.startSpan(
          {
            name: `${prefix}.${key}`,
            op,
            attributes,
          },
          () => original.apply(this, args),
        )
      },
    })
  }

  return ClassCtor
}
