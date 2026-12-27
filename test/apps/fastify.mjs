import { fastifyRequestContext, requestContext } from '@fastify/request-context'
import Fastify from 'fastify'

const app = Fastify({
  logger: { stream: { write() {} }, mixin: () => ({ id: requestContext.get('id') }) },
})
app.register(fastifyRequestContext, { hook: 'onRequest' })
app.addHook('onRequest', async (request) => requestContext.set('id', request.headers['x-id']))
app.post('/', async (request) => {
  request.log.info('hello')
  return { id: requestContext.get('id') }
})
await app.listen({ port: 0 })
const { port } = app.server.address()
const answers = await Promise.all(
  Array.from({ length: 40 }, async (_, index) => {
    const headers = { 'x-id': String(index), 'content-type': 'application/json' }
    const body = JSON.stringify({ text: 'x'.repeat(index * 10_000) })
    const answer = await fetch(`http://localhost:${port}/`, { method: 'POST', headers, body })
    return (await answer.json()).id === String(index)
  }),
)
await app.close()
console.log(JSON.stringify({ wrong: answers.filter((isRight) => !isRight).length }))
