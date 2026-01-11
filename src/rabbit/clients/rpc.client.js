import {randomUUID} from 'node:crypto'
import * as Sentry from '@sentry/node'
import {getChannel} from '../amqp.connection.js'
import {requestContext} from '../../utils/request-context.js'

export class RpcClient {
  /**
   * @param {{queue: string, timeoutMs?: number}} options
   */
  constructor({queue, timeoutMs = 5000}) {
    this.queue = queue
    this.timeoutMs = timeoutMs
  }

  /**
   * Low-level RPC call.
   * @param {string} type
   * @param {any} data
   * @param {{timeoutMs?: number}} [options]
   * @returns {Promise<any>}
   */
  async call(type, data, options = {}) {
    const ch = await getChannel()

    const {queue: replyQueue} = await ch.assertQueue('', {exclusive: true})
    const correlationId = randomUUID()

    const timeoutMs = options.timeoutMs ?? this.timeoutMs

    const requestId = requestContext.getRequestId()
    const userId = requestContext.getUserId()

    return new Promise(async (resolve, reject) => {
      const timer = setTimeout(() => {
        Sentry.withScope((scope) => {
          this._makeRpcClientScope(
            scope,
            {type, data, correlationId, requestId, userId},
          )
          Sentry.captureException(new Error('RPC timeout'))
        })

        reject(new Error('RPC timeout'))
      }, timeoutMs)

      await ch.consume(
        replyQueue,

        /** @param {import('amqplib').ConsumeMessage | null} msg */
        ( msg) => {
          if (!msg) return
          if (msg.properties.correlationId !== correlationId) return

          clearTimeout(timer)

          try {
            const response = JSON.parse(msg.content.toString())
            resolve(response)
          } catch (err) {
            Sentry.withScope((scope) => {
              this._makeRpcClientScope(scope, {type, data, correlationId, requestId, userId})
              scope.setContext('rpc_reply_raw', {value: msg.content.toString()})
              Sentry.captureException(err)
            })
            reject(err)
          }
        },
        {noAck: true},
      )

      ch.sendToQueue(
        this.queue,
        Buffer.from(JSON.stringify({type, data})),
        {
          correlationId,
          replyTo: replyQueue,
          headers: {
            request_id: requestId,
            user_id: userId ? String(userId) : undefined,
          },
        },
      )
    })
  }

  /**
   * @param {import('@sentry/types').Scope} scope
   * @param {{
   *   type: string,
   *   data: any,
   *   correlationId: string,
   *   requestId?: string|number,
   *   userId?: string|number,
   * }} context
   */
  _makeRpcClientScope(scope, {type, data, correlationId, requestId, userId}) {
    scope.setTag('source', 'amqp')
    scope.setTag('kind', 'rpc-client')
    scope.setTag('queue', this.queue)
    scope.setTag('rpc_type', type)
    scope.setTag('correlation_id', correlationId)
    if (requestId) scope.setTag('request_id', String(requestId))
    if (userId) scope.setUser({id: String(userId)})
    scope.setContext('rpc_request', {type, data})
  }
}
