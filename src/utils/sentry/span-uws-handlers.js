import * as Sentry from '@sentry/node'

/**
 * Wrap uWS ws handlers (upgrade/open/message/close) with Sentry span + optional continueTrace.
 *
 * @param {Record<string, any>} wsOpts - the object you pass to app.ws(path, wsOpts)
 * @param {{
 *   opPrefix?: string,
 *   namePrefix?: string,
 *   continueTrace?: boolean,
 *   traceFromUpgradeQuery?: boolean,
 *   traceFromMessageJson?: boolean,
 *   getTrace?: (ctx: any) => { sentryTrace?: string, baggage?: string }
 * }} [opts]
 */
export function spanUwsHandlers(wsOpts, opts = {}) {
  const {
    opPrefix = 'ws',
    namePrefix = 'ws',
    continueTrace = true,
    traceFromUpgradeQuery = true,
    traceFromMessageJson = true,
    getTrace,
  } = opts

  /** helper: choose trace source
   * @param {any} ctx
   */
  function resolveTrace(ctx) {
    if (getTrace) return getTrace(ctx) || {}

    // 1) per-message JSON override: { _trace: { sentryTrace, baggage } }
    if (traceFromMessageJson && ctx?.msg && typeof ctx.msg === 'object') {
      const t = ctx.msg?._trace
      if (t?.sentryTrace || t?.baggage) return {sentryTrace: t.sentryTrace, baggage: t.baggage}
    }

    // 2) from ws user data set during upgrade
    if (ctx?.ws?.getUserData) {
      const ud = ctx.ws.getUserData() || {}
      if (ud.sentryTrace || ud.baggage) return {sentryTrace: ud.sentryTrace, baggage: ud.baggage}
    }

    // 3) from upgrade query string
    if (traceFromUpgradeQuery && ctx?.req?.getQuery) {
      const q = parseQuery(ctx.req.getQuery())
      if (q.sentryTrace || q.baggage) return {sentryTrace: q.sentryTrace, baggage: q.baggage}
    }

    return {}
  }

  /**
   * Wrap a specific handler
   * @param {'upgrade'|'open'|'message'|'close'} key
   */
  function wrap(key) {
    const original = wsOpts[key]
    if (typeof original !== 'function') return

    /** @param  {...any} args */
    wsOpts[key] = function (...args) {
      // Build a context object that works for each handler signature
      const ctx =
        key === 'upgrade'
          ? {res: args[0], req: args[1], ws: null, msg: null, args}
          : key === 'message'
            ? {ws: args[0], res: null, req: null, msg: null, args}
            : {ws: args[0], res: null, req: null, msg: null, args}

      // parse JSON only for message if enabled (so we can read _trace)
      if (key === 'message' && traceFromMessageJson) {
        try {
          const message = args[1]
          const isBinary = args[2]
          if (!isBinary) {
            const text = Buffer.from(message).toString('utf8')
            ctx.msg = JSON.parse(text)
          }
        } catch {
          // ignore parse errors here; your handler can handle/capture if needed
        }
      }

      const {sentryTrace = '', baggage = ''} = resolveTrace(ctx)

      /**
       * @param {boolean} force
       */
      const run = (force = false) =>
        Sentry.startSpan(
          {
            name: `${namePrefix}.${key}`,
            op: `${opPrefix}.${key}`,
            ...(force ? {forceTransaction: true} : {}),
          },
          () => original.apply(this, args),
        )

      // If there’s no incoming trace, still create a span attached to current context (if any)
      if (!continueTrace || (!sentryTrace && !baggage)) return run(true)

      // continue trace from FE / message
      return Sentry.continueTrace({sentryTrace, baggage}, () => run(false))
    }
  }

  wrap('upgrade')
  wrap('open')
  wrap('message')
  wrap('close')

  return wsOpts
}

/**
 * Parse query string into object.
 * @param {string} qs
 * @return {*}
 */
function parseQuery(qs) {
  /** @type {Record<string, string>} */
  const out = {}
  if (!qs) return out
  for (const part of qs.split('&')) {
    if (!part) continue
    const [k, v = ''] = part.split('=')
    out[decodeURIComponent(k)] = decodeURIComponent(v)
  }

  return out
}
