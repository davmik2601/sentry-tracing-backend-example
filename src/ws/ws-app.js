import * as Sentry from '@sentry/node'
import uWS from 'uWebSockets.js'
import {wsClient} from './ws-client.js'
import {getTokenFromWsUpgrade, verifyWsToken} from './ws-auth.js'
import {startWsDeliveryConsumer} from './ws-bootstrap.js'
import {wsMessageHandler} from './ws-message.handler.js'
import {spanUwsHandlers} from '../utils/sentry/span-uws-handlers.js'

export class WsApp {
  /**
   * @param {{port: number}} options
   */
  constructor({port}) {
    this.port = Number(port)
    this.app = uWS.App()
  }

  async init() {
    // init uSocket / uWebSockets
    await this._initServer()

    // start ws-related rabbit consumers
    await startWsDeliveryConsumer()
  }

  _initServer() {
    this.app.get('/ws/health', (res) => {
      res.writeStatus('200 OK').end(JSON.stringify({ok: true, ...wsClient.stats()}))
    })

    this.app.ws('/ws/*', spanUwsHandlers({
          compression: 0,
          maxPayloadLength: 16 * 1024 * 1024,
          idleTimeout: 60,

          /**
           * WS upgrade handler
           * @param {import('uWebSockets.js').HttpResponse} res
           * @param {import('uWebSockets.js').HttpRequest} req
           * @param {import('uWebSockets.js').us_socket_context_t} ctx
           */
          upgrade: (res, req, ctx) => {
            let aborted = false
            res.onAborted(() => {
              aborted = true
            })

            const token = getTokenFromWsUpgrade(req)
            const user = token ? verifyWsToken(token) : null

            try {
              if (!user) {
                // if you want to see auth fails in Sentry:
                Sentry.captureMessage('ws unauthorized', 'warning')
                if (!aborted) res.writeStatus('401 Unauthorized').end('Unauthorized')
                return
              }
              if (aborted) return

              res.upgrade(
                {userId: user.id},
                req.getHeader('sec-websocket-key'),
                req.getHeader('sec-websocket-protocol'),
                req.getHeader('sec-websocket-extensions'),
                ctx,
              )
            } catch (err) {
              Sentry.captureException(err)
              if (!aborted) {
                res.writeStatus('500 Internal Server Error').end('ws upgrade error')
              }
            }
          },

          /**
           * WS open handler
           * @param {import('uWebSockets.js').WebSocket<any>} ws
           */
          open: (ws) => {
            const {userId} = ws.getUserData() || {}

            try {
              if (userId) wsClient.add(Number(userId), ws)
              // if you want only 1 tab per user:
              // if (userId) wsClient.kickOthers(Number(userId), ws)

              ws.send(JSON.stringify({type: 'hello', data: {userId}}))
            } catch (err) {
              Sentry.captureException(err)
            }
          },

          /**
           * WS message handler
           * @param {import('uWebSockets.js').WebSocket<any>} ws
           * @param {ArrayBuffer|SharedArrayBuffer} message
           * @param {boolean} isBinary
           */
          message: async (ws, message, isBinary) => {
            if (isBinary) return

            wsMessageHandler(ws, message).catch((err) => {
              Sentry.captureException(err)
              try {
                ws.send(JSON.stringify({type: 'error', error: String(err?.message || err)}))
              } catch {
              }
            })
          },

          /**
           * WS close handler
           * @param {import('uWebSockets.js').WebSocket<any>} ws
           */
          close: (ws) => {
            const {userId} = ws.getUserData() || {}

            try {
              if (userId) wsClient.remove(Number(userId), ws)
              else wsClient.removeEverywhere(ws)
            } catch (err) {
              Sentry.captureException(err)
            }
          },
        },
        {
          opPrefix: 'ws',
          namePrefix: 'ws',
          continueTrace: true,          // continueTrace if FE sends sentryTrace/baggage
          traceFromUpgradeQuery: true,  // ws://.../ws?sentryTrace=...&baggage=...
          traceFromMessageJson: true,   // allow msg._trace override
        },
      ),
    )

    return /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
      this.app.listen(this.port, (token) => {
        if (!token) return reject(new Error(`ws failed to listen on ${this.port}`))
        console.log(`ws listening on ws://localhost:${this.port}/ws`)
        resolve()
      })
    }))
  }
}
