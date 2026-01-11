import {postService} from '../services/post.service.js'

/**
 * WS message handler
 * @param {import('uWebSockets.js').WebSocket<any>} ws
 * @param {ArrayBuffer|SharedArrayBuffer} message
 */
export async function wsMessageHandler(ws, message) {
  const text = Buffer.from(message).toString('utf8')

  let data

  try {
    data = JSON.parse(text)
  } catch {
    // not JSON, maybe plain string
    data = text
    ws.send(JSON.stringify({type: 'echo', data}))
    return
  }

  if (data && typeof data === 'object') {
    delete data._trace // remove the trace info before echoing back
  }

  const {userId} = ws.getUserData() || {}

  switch (data.type) {
    case 'ping': {
      ws.send(JSON.stringify({type: 'pong'}))
      return
    }
    case 'post.create': {
      const post = await postService.createPost(userId, data.payload)
      ws.send(JSON.stringify({type: 'post.created', data: post}))
      return
    }

    default: {
      // unknown message type
    }
  }

  ws.send(JSON.stringify({type: 'echo', message: 'Your message was received'}))
}
