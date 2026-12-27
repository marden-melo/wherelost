// Each request has an id, and the log should show it.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createServer } from 'node:http'
import { findCustomer } from './batch.js'

const context = new AsyncLocalStorage()
const log = (message) => console.log(`[${context.getStore()?.requestId}] ${message}`)

function handle(request, response) {
  const id = request.url.slice(1)
  log(`asked for ${id}`)
  findCustomer(id, (customer) => {
    log(`found ${customer.name}`)
    response.end(customer.name)
  })
}

const server = createServer((request, response) => {
  context.run({ requestId: `req-${request.url.slice(1)}` }, handle, request, response)
})

server.listen(0, async () => {
  const { port } = server.address()
  await Promise.all(['ana', 'bia', 'caio'].map((id) => fetch(`http://localhost:${port}/${id}`)))
  server.close()
  server.closeAllConnections()
})
